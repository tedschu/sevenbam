-- A league meetup owns its schedule. A player drawn as the table host must not
-- be able to move, cancel, or delete that table through the pick-up match API.
-- Tagged one-off matches (no session_id) remain editable by their own host.
alter table public.league_sessions add column canceled_at timestamptz;

drop policy if exists "Hosts can update their matches." on public.matches;
create policy "Hosts can update their one-off matches."
  on public.matches for update
  using (auth.uid() = host_id and session_id is null)
  with check (auth.uid() = host_id and session_id is null);

drop policy if exists "Hosts can delete their matches." on public.matches;
create policy "Hosts can delete their one-off matches."
  on public.matches for delete
  using (auth.uid() = host_id and session_id is null);

drop policy if exists "Authenticated users can create matches." on public.matches;
create policy "Authenticated hosts can create one-off matches."
  on public.matches for insert
  with check (auth.uid() = host_id and session_id is null);

-- Preserve the record of who was seated at a closed league table. Existing
-- security-definer attendance and account cleanup routines still work.
drop policy if exists "Users can leave matches." on public.match_players;
create policy "Users can leave open tables or one-off matches."
  on public.match_players for delete
  using ((select auth.uid()) = player_id and exists (
    select 1 from public.matches m where m.id = match_players.match_id
    and (m.session_id is null or m.status in ('open', 'full'))
  ));

-- The existing update_league_session RPC is the only client write path for a
-- schedule change. Keep inserts (including recurring series), but not raw
-- UPDATE/DELETE: a direct write would bypass synchronization or erase tables.
revoke update, delete on public.league_sessions from authenticated;
revoke delete on public.seasons from authenticated;

-- Repair current open/full tables from the authoritative meetup. Historical
-- completed/canceled tables retain their original date, venue, seats and scores.
update public.matches m
set date_time = ls.date_time, location = ls.location,
    location_detail = ls.location_detail, latitude = ls.latitude,
    longitude = ls.longitude, time_zone = ls.time_zone
from public.league_sessions ls
where m.session_id = ls.id and m.status in ('open', 'full')
  and (m.date_time, m.location, m.location_detail, m.latitude, m.longitude, m.time_zone)
      is distinct from
      (ls.date_time, ls.location, ls.location_detail, ls.latitude, ls.longitude, ls.time_zone);

-- Serialize schedule, cancellation, seating and attendance changes on the
-- meetup row. Existing RPCs keep their original permission and seating logic.
-- A canceled meetup remains visible for the historical record but is read-only.
create or replace function public.cancel_league_session(p_session_id uuid)
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  v_league uuid;
  v_canceled timestamptz;
  v_tables integer;
begin
  select s.league_id, ls.canceled_at into v_league, v_canceled
  from public.league_sessions ls
  join public.seasons s on s.id = ls.season_id
  join public.leagues l on l.id = s.league_id
  where ls.id = p_session_id and l.archived_at is null
  for update of ls;
  if v_league is null or not public.is_league_organizer(v_league) then
    raise exception 'Only an organizer of an active league can cancel a meetup.';
  end if;
  if v_canceled is not null then return 0; end if;
  if exists (select 1 from public.matches where session_id = p_session_id and status = 'completed')
    and not exists (select 1 from public.matches where session_id = p_session_id and status in ('open', 'full')) then
    raise exception 'This meetup has no unplayed tables to cancel.';
  end if;

  update public.league_sessions set canceled_at = now() where id = p_session_id;
  update public.matches
  set status = 'canceled', needs_sub = false
  where session_id = p_session_id and status in ('open', 'full');
  get diagnostics v_tables = row_count;
  update public.matches set needs_sub = false where session_id = p_session_id and needs_sub;
  return v_tables;
end;
$$;
revoke all on function public.cancel_league_session(uuid) from public, anon;
grant execute on function public.cancel_league_session(uuid) to authenticated;

-- Mistaken, undrawn meetups can still be removed. A drawn meetup must instead
-- be canceled, retaining the assignments and any recorded scores.
create or replace function public.remove_empty_league_session(p_session_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare v_league uuid;
begin
  select s.league_id into v_league
  from public.league_sessions ls
  join public.seasons s on s.id = ls.season_id
  join public.leagues l on l.id = s.league_id
  where ls.id = p_session_id and ls.canceled_at is null and l.archived_at is null
  for update of ls;
  if v_league is null or not public.is_league_organizer(v_league) then
    raise exception 'Only an organizer can remove an undrawn meetup.';
  end if;
  if exists (select 1 from public.matches where session_id = p_session_id) then
    raise exception 'Tables have been drawn. Cancel this meetup instead.';
  end if;
  delete from public.league_sessions where id = p_session_id;
end;
$$;
revoke all on function public.remove_empty_league_session(uuid) from public, anon;
grant execute on function public.remove_empty_league_session(uuid) to authenticated;

-- Email is offered, never sent automatically. Include the regular roster and
-- any seated outside substitutes (who would otherwise miss a change), once.
create or replace function public.meetup_recipient_contacts(p_session_id uuid)
returns table (name text, email text)
language sql stable security definer set search_path = ''
as $$
  with meetup as (
    select ls.id, s.league_id
    from public.league_sessions ls
    join public.seasons s on s.id = ls.season_id
    where ls.id = p_session_id and public.is_league_organizer(s.league_id)
  ), people as (
    select lm.profile_id from public.league_members lm
    join meetup on meetup.league_id = lm.league_id
    union
    select mp.player_id from public.match_players mp
    join public.matches m on m.id = mp.match_id
    join meetup on meetup.id = m.session_id
  )
  select p.name, u.email::text from people
  join public.profiles p on p.id = people.profile_id
  join auth.users u on u.id = p.id
  where p.deleted_at is null and p.id <> auth.uid() and u.email is not null;
$$;
revoke all on function public.meetup_recipient_contacts(uuid) from public, anon;
grant execute on function public.meetup_recipient_contacts(uuid) to authenticated;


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
  v_members integer;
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

  -- Read before the delete, because the delete is what destroys them.
  --
  -- "Sub" is not a stored role anywhere — it is simply somebody sitting at this
  -- meetup who is not a member of the league, which is precisely who the
  -- `needs_sub` insert policy lets through. So it is derived here rather than
  -- looked up, and derived per meetup: a stranger at last week's table is not a
  -- sub for this one.
  --
  -- `distinct` rather than a bare array_agg because the one-seat-per-meetup rule
  -- only arrived in 20260827160000, and a league that predates it can still hold
  -- a double booking that would otherwise be dealt in twice.
  --
  -- Nothing filters these on attendance. It would be dead code: the
  -- `session_attendance` policies are member-gated, so a sub has no way to answer
  -- and never has a row to find.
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

  -- Whether this meetup was open to subs, as one fact about the meetup rather
  -- than one per table. That is how `open_session_to_subs` sets it and how the
  -- organizer thinks about it — "we are short this week" — and table numbers do
  -- not survive a redraw in any meaningful sense anyway, so there is no per-table
  -- state worth carrying across.
  select coalesce(bool_or(m.needs_sub), false)
    into v_was_open
  from public.matches m
  where m.session_id = p_session_id;

  delete from public.matches where session_id = p_session_id;

  -- order by random() is the shuffle. Every draw is independent, so the same
  -- four people can land together twice running; that is what random means, and
  -- deliberately avoiding it would be a different feature.
  --
  -- Closed accounts are skipped. Their membership row survives so their results
  -- stay in the standings, but dealing them a seat would seat a tombstone — a
  -- table nobody can score, hosted by nobody if they were dealt first.
  --
  -- So are members who have said they are out for this meetup. Silence is not
  -- absence: somebody who has answered nothing is dealt in, which is what the
  -- summary's "no answer" count exists to qualify.
  select array_agg(lm.profile_id order by random())
    into v_roster
  from public.league_members lm
  join public.profiles p on p.id = lm.profile_id
  where lm.league_id = v_league
    and p.deleted_at is null
    and not exists (
      select 1 from public.session_attendance sa
      where sa.session_id = p_session_id
        and sa.profile_id = lm.profile_id
        and sa.status = 'out'
    );

  v_count := coalesce(array_length(v_roster, 1), 0);

  -- Counted on members alone, before the subs are added, so the two "there is
  -- nobody to seat" errors keep meaning what they meant. A meetup where every
  -- member is out is not rescued by the fact that a stranger had taken a chair:
  -- the evening is off, and drawing one table seating only that stranger would
  -- be a worse answer than saying so.
  if v_count = 0 then
    -- Told apart, because they need different things doing about them: an empty
    -- league needs members, a league where everybody is out needs another date.
    select count(*) into v_members
    from public.league_members lm
    join public.profiles p on p.id = lm.profile_id
    where lm.league_id = v_league and p.deleted_at is null;

    if v_members = 0 then
      raise exception 'This league has no members yet.';
    end if;

    raise exception 'Everybody has said they cannot make this meetup.';
  end if;

  -- Subs go on the end, and that position is doing one job: the deal below takes
  -- its hosts from v_roster[1..v_tables], so members first means members host.
  -- A sub hosting is not broken — they have a profile and the host policy is on
  -- host_id, not membership — it is just the wrong person to hand scorekeeping
  -- to when a member is available. If subs outnumber the seats members can fill
  -- the front of the array runs out and one will host, which is the right answer
  -- to that (very odd) league anyway.
  --
  -- Both halves are independently shuffled, so which table a sub lands at is
  -- still uniformly random. And they are counted into v_tables, so a sub gets a
  -- real chair rather than being squeezed into a table that is already full.
  v_roster := v_roster || coalesce(v_subs, '{}'::uuid[]);
  v_count := array_length(v_roster, 1);

  v_tables := ceil(v_count::numeric / v_seats);

  for i in 1..v_tables loop
    -- Dealt round-robin rather than in blocks, so sizes stay even: six members
    -- become two tables of three, not a four and a two.
    select array_agg(v_roster[j])
      into v_seatmates
    from generate_series(i, v_count, v_tables) as g(j);

    -- The first player dealt to a table hosts it. Someone has to, the host holds
    -- a seat anyway, and it spreads scorekeeping around instead of parking every
    -- table on the organizer.
    insert into public.matches (
      host_id, date_time, location, location_detail, latitude, longitude, time_zone,
      league_id, session_id, table_number, status
    )
    values (
      v_seatmates[1], v_when, v_location, v_detail, v_latitude, v_longitude, v_time_zone,
      v_league, p_session_id, i, 'open'
    )
    returning id into v_match;

    -- The host's own seat is taken by seat_host_on_match_insert.
    if array_length(v_seatmates, 1) > 1 then
      insert into public.match_players (match_id, player_id)
      select v_match, unnest(v_seatmates[2:]);
    end if;
  end loop;

  -- Reopening, if it was open. Re-run rather than restored, because the flag was
  -- never really per table: this is the same short-table rule
  -- `open_session_to_subs` applies, evaluated against the tables that now exist.
  -- Running it after the loop matters — `sync_match_status` has by then settled
  -- every table to open or full, and the seat counts are final.
  --
  -- Note that a redraw which seats the subs can legitimately close the meetup
  -- to further ones: four members and a sub used to be a table of four plus an
  -- orphan, and is now a table of three and a table of two, both still short. It
  -- is the count that decides, not the previous answer.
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


create or replace function public.update_league_session(
  p_session_id uuid,
  p_date_time timestamptz,
  p_location text,
  p_location_detail text,
  p_latitude double precision,
  p_longitude double precision,
  p_time_zone text
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_league uuid;
  v_tables integer;
begin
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

  -- The whole reason this function bypasses RLS, so it is the first thing it does.
  if not public.is_league_organizer(v_league) then
    raise exception 'Only an organizer can change a meetup.';
  end if;

  update public.league_sessions
  set date_time = p_date_time,
      location = p_location,
      location_detail = p_location_detail,
      latitude = p_latitude,
      longitude = p_longitude,
      time_zone = p_time_zone
  where id = p_session_id;

  -- Only tables still to be played. A completed table is a record of an evening
  -- that happened somewhere, and a canceled one is not going to happen at all;
  -- rewriting either would be falsifying it rather than rescheduling it.
  update public.matches
  set date_time = p_date_time,
      location = p_location,
      location_detail = p_location_detail,
      latitude = p_latitude,
      longitude = p_longitude,
      time_zone = p_time_zone
  where session_id = p_session_id
    and status in ('open', 'full');

  get diagnostics v_tables = row_count;
  return v_tables;
end;
$$;


create or replace function public.set_session_seating(p_session_id uuid, p_tables jsonb)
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
  v_existing uuid[];
  v_existing_count integer;
  v_wanted integer;
  v_players uuid[];
  v_everyone uuid[];
  v_match uuid;
  v_was_open boolean;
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
    raise exception 'That meetup no longer exists.';
  end if;

  -- The whole reason this bypasses RLS: seating other people is not something the
  -- `matches` update policy permits anybody to do, host included.
  if not public.is_league_organizer(v_league) then
    raise exception 'Only a league organizer can move players between tables.';
  end if;

  -- The same guard the redraw has, for the same reason. Once a table is scored,
  -- its four scores belong to the four people who were sitting at it; moving one
  -- of them elsewhere would leave a number attached to a seat nobody was in.
  if exists (
    select 1 from public.matches m
    where m.session_id = p_session_id and m.status = 'completed'
  ) then
    raise exception 'A table at this meetup has already been played. Moving players now would erase its scores.';
  end if;

  v_wanted := coalesce(jsonb_array_length(p_tables), 0);
  if v_wanted = 0 then
    raise exception 'A meetup needs at least one table.';
  end if;

  -- Everybody named, flattened, so the checks below are about the arrangement as
  -- a whole rather than about one table at a time.
  select array_agg((seat.value #>> '{}')::uuid)
    into v_everyone
  from jsonb_array_elements(p_tables) as t(tbl),
       jsonb_array_elements(t.tbl) as seat(value);

  if v_everyone is null then
    raise exception 'A meetup needs at least one player.';
  end if;

  -- The one-seat-per-meetup trigger would catch this on the way in, but only
  -- after some of the writes had happened and with a message about joining a
  -- table. Said here, it is about the arrangement the organizer is looking at.
  if array_length(v_everyone, 1) <> (select count(distinct x) from unnest(v_everyone) x) then
    raise exception 'Somebody is seated at two tables.';
  end if;

  -- On the roster, or already sitting here.
  --
  -- The second half is what keeps subs seatable. A sub is by definition not a
  -- member — that is the whole point of `needs_sub` — and an organizer tidying the
  -- tables must not have to choose between rearranging the room and keeping the
  -- stranger who came to fill a chair.
  --
  -- Read before anything is deleted, because "already sitting here" stops being
  -- true the moment the seats are cleared.
  if exists (
    select 1 from unnest(v_everyone) as x(id)
    where not exists (
      select 1
      from public.league_members lm
      join public.profiles p on p.id = lm.profile_id and p.deleted_at is null
      where lm.league_id = v_league and lm.profile_id = x.id
    )
    and not exists (
      select 1
      from public.matches m
      join public.match_players mp on mp.match_id = m.id
      join public.profiles p on p.id = mp.player_id and p.deleted_at is null
      where m.session_id = p_session_id and mp.player_id = x.id
    )
  ) then
    raise exception 'Somebody in this seating is not in the league and was not already playing.';
  end if;

  -- Whether the meetup was open to subs, as one fact about the meetup. Re-applied
  -- at the end rather than preserved per table, exactly as the redraw does it —
  -- table numbers do not survive a rearrangement in any meaningful sense.
  select coalesce(bool_or(m.needs_sub), false)
    into v_was_open
  from public.matches m where m.session_id = p_session_id;

  -- Existing tables are reused rather than replaced, in order.
  --
  -- The redraw deletes every match and makes new ones, which is right for a
  -- redraw: it is a new arrangement and nobody's old table means anything. This is
  -- the opposite — it is usually two people swapping — and a new match id would
  -- take the table out of everybody's My Matches and put a different one back,
  -- for a change that moved nobody.
  v_existing := array(
    select m.id from public.matches m
    where m.session_id = p_session_id
    order by m.table_number nulls last, m.id
  );
  v_existing_count := coalesce(array_length(v_existing, 1), 0);

  -- Seats first, and all of them, so the capacity and one-seat-per-meetup triggers
  -- see a clean slate rather than the arrangement being replaced. Half a swap is
  -- exactly what those triggers exist to refuse.
  --
  -- Silent: `notice_match_dropout` returns early for anything with a session, and
  -- the pick-up notices only fire for matches with no league. Nobody dropped out,
  -- the room was rearranged.
  delete from public.match_players mp
  using public.matches m
  where mp.match_id = m.id and m.session_id = p_session_id;

  -- Tables nobody is at any more.
  if v_existing_count > v_wanted then
    delete from public.matches where id = any(v_existing[v_wanted + 1:]);
  end if;

  for i in 1..v_wanted loop
    v_players := array(
      select (seat.value #>> '{}')::uuid
      from jsonb_array_elements(p_tables -> (i - 1)) as seat(value)
    );

    -- An empty table is not an arrangement, it is a heading. The editor drops them
    -- before sending, and this is the backstop.
    if v_players is null or array_length(v_players, 1) = 0 then
      raise exception 'A table needs at least one player.';
    end if;

    if array_length(v_players, 1) > v_seats then
      raise exception 'A table seats % players.', v_seats;
    end if;

    if i <= v_existing_count then
      v_match := v_existing[i];

      -- The first player at a table hosts it, the same rule the draw uses. What
      -- matters is that it is somebody actually sitting there: leave the old host
      -- in place and a table can end up scored by a person who moved away from it.
      --
      -- `status` is reset because a table that filled up is being re-seated and may
      -- not be full any more; `sync_match_status` puts it back to 'full' on the way
      -- in if it is. A table the organizer had called off is reopened by being
      -- given players, which is what giving it players means.
      update public.matches
      set table_number = i,
          host_id = v_players[1],
          status = 'open'
      where id = v_match;

      insert into public.match_players (match_id, player_id)
      select v_match, unnest(v_players);
    else
      insert into public.matches (
        host_id, date_time, location, location_detail, latitude, longitude, time_zone,
        league_id, session_id, table_number, status
      )
      values (
        v_players[1], v_when, v_location, v_detail, v_latitude, v_longitude, v_time_zone,
        v_league, p_session_id, i, 'open'
      )
      returning id into v_match;

      -- The host's own seat is taken by seat_host_on_match_insert.
      if array_length(v_players, 1) > 1 then
        insert into public.match_players (match_id, player_id)
        select v_match, unnest(v_players[2:]);
      end if;
    end if;
  end loop;

  if v_was_open then
    perform public.open_session_to_subs(p_session_id, true);
  end if;

  return v_wanted;
end;
$$;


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
  v_left integer := 0;
  v_match record;
  v_heir uuid;
begin
  if v_caller is null then
    raise exception 'Sign in first.';
  end if;

  if p_status not in ('in', 'out') then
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
  if not public.is_league_member(v_league) then
    raise exception 'Only members of this league can answer for its meetups.';
  end if;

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


create or replace function public.open_session_to_subs(
  p_session_id uuid,
  p_open boolean
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_league uuid;
  v_seats integer := public.match_seat_limit();
  v_flagged integer;
begin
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

  if not public.is_league_organizer(v_league) then
    raise exception 'Only an organizer can ask for subs.';
  end if;

  if p_open then
    update public.matches m
    set needs_sub = true
    where m.session_id = p_session_id
      and m.status in ('open', 'full')
      and (select count(*) from public.match_players mp where mp.match_id = m.id) < v_seats;
  else
    -- Closing clears every table in the meetup, including any that filled up in
    -- the meantime, so "we are covered" needs one tap rather than one per table.
    update public.matches m
    set needs_sub = false
    where m.session_id = p_session_id;
  end if;

  get diagnostics v_flagged = row_count;
  return v_flagged;
end;
$$;


create or replace function public.public_leagues()
returns table (
  id uuid,
  name text,
  color text,
  member_count integer,
  max_members integer,
  seats_left integer,
  is_member boolean,
  next_meetup timestamptz,
  next_location text,
  next_location_detail text,
  next_latitude double precision,
  next_longitude double precision,
  -- Appended, so the client's existing field order is untouched.
  created_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    l.id,
    l.name,
    l.color,
    counted.member_count::integer,
    l.max_members,
    case when l.max_members is null then null
         else greatest(0, l.max_members - counted.member_count)::integer end,
    exists (
      select 1 from public.league_members lm
      where lm.league_id = l.id and lm.profile_id = (select auth.uid())
    ),
    upcoming.date_time,
    upcoming.location,
    upcoming.location_detail,
    upcoming.latitude,
    upcoming.longitude,
    l.created_at
  from public.leagues l
  cross join lateral (
    select count(*) as member_count
    from public.league_members lm
    join public.profiles p on p.id = lm.profile_id
    where lm.league_id = l.id
      and p.deleted_at is null
  ) counted
  left join lateral (
    select ls.date_time, ls.location, ls.location_detail, ls.latitude, ls.longitude
    from public.league_sessions ls
    join public.seasons s on s.id = ls.season_id
    where s.league_id = l.id
      and ls.canceled_at is null
      and ls.date_time >= timezone('utc'::text, now())
    order by ls.date_time
    limit 1
  ) upcoming on true
  where l.is_public
    and l.archived_at is null
  and (select auth.uid()) is not null;
$$;
