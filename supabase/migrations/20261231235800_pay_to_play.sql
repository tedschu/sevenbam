-- Season dues, part four: nobody takes a seat until their dues are settled.
--
-- Applies only where a season has dues and the person owes one. They are settled
-- once paid by card, marked as paid, or waived. Seats people already hold stay
-- theirs until the tables are drawn again.

-- The organizer who receives the dues never owes them, since they would only be
-- paying themselves.
create function sevenbam_private.owes_dues(p_session uuid, p_profile uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select from public.league_sessions ls
    join public.seasons s on s.id = ls.season_id and s.status = 'active'
    join public.dues_test_leagues t on t.league_id = s.league_id
    where ls.id = p_session
      and public.season_dues_price(s.id, public.season_dues_kind(s.id, p_profile)) is not null
      and p_profile is distinct from public.active_league_payee(s.league_id)
      and not exists (select from public.dues_payments pay
        where pay.season_id = s.id and pay.profile_id = p_profile and pay.undone_at is null)
  );
$$;
revoke all on function sevenbam_private.owes_dues(uuid, uuid) from public, anon, authenticated;

-- Every way into a seat ends in this insert, so older versions of the app follow
-- the rule too.
create function sevenbam_private.guard_unpaid_seating()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_session uuid;
begin
  select session_id into v_session from public.matches where id = new.match_id;
  if v_session is null or current_setting('sevenbam.moving_seats', true) = v_session::text then return new; end if;
  if sevenbam_private.owes_dues(v_session, new.player_id) then
    if new.player_id = (select auth.uid()) then
      raise exception 'Pay your season dues to take a seat.';
    end if;
    raise exception 'This player has not paid their season dues.';
  end if;
  return new;
end;
$$;
revoke all on function sevenbam_private.guard_unpaid_seating() from public, anon, authenticated;
create trigger guard_unpaid_seating before insert on public.match_players
  for each row execute function sevenbam_private.guard_unpaid_seating();

-- Organizers see everyone who owes. A player sees only their own row. Anyone else
-- gets nothing. would_play marks regulars the next draw would otherwise include.
create function public.season_unpaid_players(p_season uuid)
returns table (session_id uuid, profile_id uuid, name text, would_play boolean)
language sql stable security definer set search_path = '' as $$
  select ls.id, lm.profile_id, p.name, exists (
      select from public.effective_session_regulars r
      where r.session_id = ls.id and r.profile_id = lm.profile_id and r.status is distinct from 'out')
  from public.seasons s
  join public.league_sessions ls on ls.season_id = s.id and ls.canceled_at is null
  join public.league_members me on me.league_id = s.league_id and me.profile_id = (select auth.uid())
  join public.league_members lm on lm.league_id = s.league_id
    and (me.role = 'organizer' or lm.profile_id = me.profile_id)
  join public.profiles p on p.id = lm.profile_id and p.deleted_at is null
  where s.id = p_season and sevenbam_private.owes_dues(ls.id, lm.profile_id)
  order by ls.date_time, p.name;
$$;
revoke all on function public.season_unpaid_players(uuid) from public, anon;
grant execute on function public.season_unpaid_players(uuid) to authenticated;

-- Moving people between tables is not a new seat. Otherwise unchanged.
create or replace function public.save_table_moves(p_session_id uuid, p_before jsonb, p_tables jsonb)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  snapshot jsonb;
  rule text;
  v_tables integer;
begin
  select ls.table_rule into rule from public.league_sessions ls
  join public.seasons s on s.id=ls.season_id
  where ls.id=p_session_id and public.is_league_organizer(s.league_id)
  for update of ls;
  if not found then raise exception 'Only organizers can edit seating.'; end if;

  select jsonb_object_agg(m.id, jsonb_build_object(
    'host',m.host_id, 'public',m.needs_sub,
    'players',(select jsonb_agg(mp.player_id order by mp.player_id)
               from public.match_players mp where mp.match_id=m.id)))
  into snapshot from public.matches m where m.session_id=p_session_id;

  if snapshot is null or snapshot is distinct from p_before or
    (select array_agg(player::uuid order by player::uuid)
       from jsonb_array_elements(p_tables) t(seats),
            jsonb_array_elements_text(seats) p(player))
    is distinct from
    (select array_agg(mp.player_id order by mp.player_id)
       from public.matches m join public.match_players mp on mp.match_id=m.id
       where m.session_id=p_session_id) then
    raise exception 'Seating changed. Cancel editing and reopen the tables to see the latest seats.';
  end if;
  if rule='full' and exists(select from jsonb_array_elements(p_tables) t(seats)
                           where jsonb_array_length(seats) <> public.match_seat_limit()) then
    raise exception 'Fill every table or reshuffle with a different draw rule first.';
  end if;
  -- The same people, checked above, so nobody gains a seat here.
  perform set_config('sevenbam.moving_seats', p_session_id::text, true);
  v_tables := public.set_session_seating(p_session_id,p_tables);
  perform set_config('sevenbam.moving_seats', '', true);
  return v_tables;
end $$;

-- The draw leaves out anyone who owes dues. Otherwise unchanged.
create or replace function public.draw_session_with_rule(p_session_id uuid, p_rule text)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_rule text;
  v_league uuid;
  v_when timestamptz;
  v_location text;
  v_detail text;
  v_latitude double precision;
  v_longitude double precision;
  v_time_zone text;
  v_seats integer := public.match_seat_limit();
  v_roster uuid[];
  v_subs uuid[];
  v_was_open boolean;
  v_count integer;
  v_regulars integer;
  v_tables integer;
  v_seatmates uuid[];
  v_match uuid;
  i integer;
begin
  select coalesce(p_rule, ls.table_rule), se.league_id, ls.date_time, ls.location, ls.location_detail,
         ls.latitude, ls.longitude, ls.time_zone
    into v_rule, v_league, v_when, v_location, v_detail,
         v_latitude, v_longitude, v_time_zone
  from public.league_sessions ls
  join public.seasons se on se.id = ls.season_id
  where ls.id = p_session_id and ls.canceled_at is null
    and exists (select 1 from public.leagues l where l.id = se.league_id and l.archived_at is null)
  for update of ls;

  if v_league is null then
    raise exception 'Session not found.';
  end if;

  if not public.is_league_organizer(v_league) then
    raise exception 'Only a league organizer can draw the tables.';
  end if;

  if exists (
    select 1 from public.matches
    where session_id = p_session_id and status = 'completed'
  ) then
    raise exception 'A table in this session has already been played. Redrawing would erase its scores.';
  end if;

  -- Only previously seated, confirmed pool players survive a redraw.
  -- A regular returning to the draw is already included in v_roster.
  select array_agg(s.player_id order by random())
    into v_subs
  from (
    select distinct mp.player_id
    from public.match_players mp
    join public.matches m on m.id = mp.match_id
    join public.profiles p on p.id = mp.player_id
    where m.session_id = p_session_id
      and p.deleted_at is null
      and not sevenbam_private.owes_dues(p_session_id, p.id)
      and (exists (
        select from sevenbam_private.pool_members(p_session_id) pm
        join sevenbam_private.sub_replies r on r.session_id=p_session_id and r.profile_id=pm.id
        where pm.id=mp.player_id and r.status='confirmed'
      ) or not exists (
        select 1
        from public.league_members lm
        where lm.league_id = v_league
          and lm.profile_id = mp.player_id
      ))
  ) s;

  select coalesce(bool_or(m.needs_sub), false)
    into v_was_open
  from public.matches m
  where m.session_id = p_session_id;

  delete from public.matches where session_id = p_session_id;

  -- A regular who also substitutes still has one standing commitment.
  select array_agg(r.profile_id order by random()) into v_roster
  from public.effective_session_regulars r where r.session_id=p_session_id and r.status is distinct from 'out'
    and not sevenbam_private.owes_dues(p_session_id, r.profile_id);

  v_count := coalesce(array_length(v_roster, 1), 0);

  if v_count = 0 then
    select count(*) into v_regulars
    from public.league_members lm
    join public.profiles p on p.id = lm.profile_id
    where lm.league_id = v_league and lm.is_regular and p.deleted_at is null;

    if v_regulars = 0 then
      raise exception 'Add a regular player before drawing tables.';
    end if;

    if exists (select from public.effective_session_regulars r
      where r.session_id = p_session_id and r.status is distinct from 'out') then
      raise exception 'Nobody who can make this meetup has paid their season dues yet.';
    end if;

    raise exception 'Everybody has said they cannot make this meetup.';
  end if;

  -- Deal regulars first so they host when possible.
  v_roster := v_roster || coalesce(v_subs, '{}'::uuid[]);
  v_count := array_length(v_roster, 1);

  if v_rule = 'full' and v_count % v_seats <> 0 then
    raise exception 'Full tables need % more %. Choose another rule to seat everyone now.',
      v_seats - v_count % v_seats, case when v_seats - v_count % v_seats = 1 then 'player' else 'players' end;
  end if;
  update public.league_sessions set table_rule = v_rule where id = p_session_id;

  v_tables := ceil(v_count::numeric / v_seats);

  for i in 1..v_tables loop
    if v_rule = 'pack' then
      v_seatmates := v_roster[(i-1)*v_seats+1:i*v_seats];
    else
      select array_agg(v_roster[j] order by j)
        into v_seatmates
      from generate_series(i, v_count, v_tables) as g(j);
    end if;

    insert into public.matches (
      host_id, date_time, location, location_detail, latitude, longitude, time_zone,
      league_id, session_id, table_number, status
    )
    values (
      v_seatmates[1], v_when, v_location, v_detail, v_latitude, v_longitude, v_time_zone,
      v_league, p_session_id, i, 'open'
    )
    returning id into v_match;

    if array_length(v_seatmates, 1) > 1 then
      insert into public.match_players (match_id, player_id)
      select v_match, unnest(v_seatmates[2:]);
    end if;
  end loop;

  if v_was_open then
    update public.matches m
    set needs_sub = true
    where m.session_id = p_session_id
      and m.status in ('open', 'full')
      and (select count(*) from public.match_players mp where mp.match_id = m.id) < v_seats;
  end if;

  -- Supersede held confirmations for the old tables after a reshuffle.
  delete from sevenbam_private.pool_notices where session_id=p_session_id and visible_at>now()
    and subject_player in (
      select id from sevenbam_private.pool_members(p_session_id) where seated_at is not null);
  delete from public.notification_outbox where session_id=p_session_id and pool_receipt
    and sent_at is null and recipient_id in (
      select id from sevenbam_private.pool_members(p_session_id) where seated_at is not null);
  perform sevenbam_private.notify_pool(p_session_id, array[pm.id],
    'Tables were reshuffled. You are now at Table '||pm.seated_at||'.')
  from sevenbam_private.pool_members(p_session_id) pm where pm.seated_at is not null;
  return v_tables;
end;
$$;
