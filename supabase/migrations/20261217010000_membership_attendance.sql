-- Organizer access stays independent of both playing roles. Preserve existing
-- participation, including founders who play, and the existing join flows.
alter table public.league_members
  add column is_regular boolean not null default true,
  add column is_substitute boolean not null default false,
  add constraint league_member_has_role check (role = 'organizer' or is_regular or is_substitute);

-- Keep a summary row even for a league with no regulars. Only regulars have
-- standing commitments. Old answers remain on file if participation changes.
create or replace view public.session_attendance_summary
with (security_invoker = true) as
select
  ls.id as session_id,
  count(p.id)::int as roster,
  count(*) filter (where sa.status = 'out')::int as not_going,
  count(p.id) filter (where sa.status is distinct from 'out')::int as going,
  count(p.id) filter (where sa.status is null)::int as no_answer,
  ceil((count(p.id) filter (where sa.status is distinct from 'out'))::numeric
       / public.match_seat_limit())::int as expected_tables,
  count(*) filter (where sa.status = 'in')::int as confirmed,
  coalesce(bool_or(p.id = (select auth.uid())), false) as is_regular
from public.league_sessions ls
join public.seasons s on s.id = ls.season_id
left join public.league_members lm on lm.league_id = s.league_id and lm.is_regular
left join public.profiles p on p.id = lm.profile_id and p.deleted_at is null
left join public.session_attendance sa on sa.session_id = ls.id and sa.profile_id = p.id
group by ls.id;

-- Keep the meetup lock, score protections and existing outside guests from
-- 20261216193000. Pool membership alone never grants a seat or a host slot.
create or replace function public.draw_league_session(p_session_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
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
  select se.league_id, ls.date_time, ls.location, ls.location_detail,
         ls.latitude, ls.longitude, ls.time_zone
    into v_league, v_when, v_location, v_detail,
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

  -- Preserve seated guests, including only people outside the league.
  select array_agg(s.player_id order by random())
    into v_subs
  from (
    select distinct mp.player_id
    from public.match_players mp
    join public.matches m on m.id = mp.match_id
    join public.profiles p on p.id = mp.player_id
    where m.session_id = p_session_id
      and p.deleted_at is null
      and not exists (
        select 1
        from public.league_members lm
        where lm.league_id = v_league
          and lm.profile_id = mp.player_id
      )
  ) s;

  select coalesce(bool_or(m.needs_sub), false)
    into v_was_open
  from public.matches m
  where m.session_id = p_session_id;

  delete from public.matches where session_id = p_session_id;

  -- A regular who also substitutes still has one standing commitment.
  select array_agg(lm.profile_id order by random())
    into v_roster
  from public.league_members lm
  join public.profiles p on p.id = lm.profile_id
  where lm.league_id = v_league and lm.is_regular
    and p.deleted_at is null
    and not exists (
      select 1 from public.session_attendance sa
      where sa.session_id = p_session_id
        and sa.profile_id = lm.profile_id
        and sa.status = 'out'
    );

  v_count := coalesce(array_length(v_roster, 1), 0);

  if v_count = 0 then
    select count(*) into v_regulars
    from public.league_members lm
    join public.profiles p on p.id = lm.profile_id
    where lm.league_id = v_league and lm.is_regular and p.deleted_at is null;

    if v_regulars = 0 then
      raise exception 'Add a regular player before drawing tables.';
    end if;

    raise exception 'Everybody has said they cannot make this meetup.';
  end if;

  -- Deal regulars first so they host when possible.
  v_roster := v_roster || coalesce(v_subs, '{}'::uuid[]);
  v_count := array_length(v_roster, 1);

  v_tables := ceil(v_count::numeric / v_seats);

  for i in 1..v_tables loop
    select array_agg(v_roster[j])
      into v_seatmates
    from generate_series(i, v_count, v_tables) as g(j);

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

  return v_tables;
end;
$$;

-- Route attendance changes through the RPC so dropping out releases the seat.
revoke insert, update, delete on public.session_attendance from authenticated;

create or replace function public.set_session_attendance(
  p_session_id uuid,
  p_status text
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_caller uuid := (select auth.uid());
  v_league uuid;
  v_regular boolean;
  v_left integer := 0;
  v_match record;
  v_heir uuid;
begin
  if v_caller is null then
    raise exception 'Sign in first.';
  end if;

  if p_status is null or p_status not in ('in', 'out') then
    raise exception 'Attendance must be in or out.';
  end if;

  select s.league_id
    into v_league
  from public.league_sessions ls
  join public.seasons s on s.id = ls.season_id
  where ls.id = p_session_id and ls.canceled_at is null
    and exists (select 1 from public.leagues l where l.id = s.league_id and l.archived_at is null)
  for update of ls;

  if v_league is null then
    raise exception 'That meetup no longer exists.';
  end if;

  -- Members only, and only for themselves. Both halves matter: this function
  -- writes past RLS, so the checks the policies would have made are made here.
  select is_regular into v_regular from public.league_members
  where league_id=v_league and profile_id=v_caller for share;
  if not found then
    raise exception 'Only members of this league can answer for its meetups.';
  end if;

  -- A seated substitute can still give up a chair. An explicit "in"
  -- cannot turn a substitute or organizer into a regular player.
  if not v_regular then
    if p_status = 'in' then
      raise exception 'Only regular players can confirm attendance.';
    end if;
    if not exists (
      select from public.matches m join public.match_players mp on mp.match_id=m.id
      where m.session_id=p_session_id and mp.player_id=v_caller and m.status in ('open','full')
    ) then
      raise exception 'Only regular players or seated substitutes can drop out.';
    end if;
    -- A substitute has no regular RSVP to change. Leave any earlier
    -- explicit answer intact and run the release side effects directly.
    perform sevenbam_private.handle_seat_release(p_session_id, v_caller, true);
  else
    insert into public.session_attendance (session_id, profile_id, status, updated_at)
    values (p_session_id, v_caller, p_status, timezone('utc'::text, now()))
    on conflict (session_id, profile_id)
    do update set status = excluded.status, updated_at = excluded.updated_at;

    if p_status = 'in' then
      -- Deliberately not re-seated. The draw decides who sits where, and quietly
      -- adding somebody back to a table of four would overfill it; coming back
      -- before the draw needs nothing, and after it the organizer redraws.
      return 0;
    end if;
  end if;

  for v_match in
    select m.id, m.host_id
    from public.matches m
    join public.match_players mp on mp.match_id = m.id
    where m.session_id = p_session_id
      and mp.player_id = v_caller
      and m.status in ('open', 'full')
  loop
    delete from public.match_players
    where match_id = v_match.id and player_id = v_caller;

    v_left := v_left + 1;

    if v_match.host_id = v_caller then
      -- The host of a drawn table is only whoever was dealt first, so handing it
      -- on is no demotion. Longest-seated of those left, matching how a closed
      -- account passes its matches on.
      select mp.player_id
        into v_heir
      from public.match_players mp
      where mp.match_id = v_match.id
      order by mp.joined_at
      limit 1;

      if v_heir is null then
        -- Nobody left to hand it to. An empty table is not a table.
        delete from public.matches where id = v_match.id;
      else
        update public.matches set host_id = v_heir where id = v_match.id;
      end if;
    end if;
  end loop;

  return v_left;
end;
$$;
