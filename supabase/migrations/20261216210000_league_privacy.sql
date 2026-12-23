-- A league tag controls the audience of an ad hoc game, never its scoring.
alter table public.matches add column open_to_guests boolean not null default false,
  add constraint guests_only_for_pickup check (not open_to_guests or session_id is null);

-- League visibility is a database rule, not just a Browse filter. A substitute
-- may read only the table they have actually joined; publishing an opening
-- never grants SELECT on the underlying match or its roster.
-- The match SELECT policy receives the row's fields directly so INSERT ... RETURNING
-- can see its new row, before a separate SELECT would see it.
create or replace function public.can_read_match_fields(p_match_id uuid, p_host_id uuid, p_league_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select (not public.is_demo_profile(p_host_id) or public.is_demo_profile(auth.uid()))
    and (
      p_league_id is null
      or p_host_id = auth.uid()
      or public.is_league_member(p_league_id)
      or public.is_admin()
      or exists (select 1 from public.match_players mp
                 where mp.match_id = p_match_id and mp.player_id = auth.uid())
    );
$$;
revoke all on function public.can_read_match_fields(uuid, uuid, uuid) from public;
grant execute on function public.can_read_match_fields(uuid, uuid, uuid) to anon, authenticated;

create or replace function public.can_read_match(p_match_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.matches m where m.id = p_match_id
      and public.can_read_match_fields(m.id, m.host_id, case when not m.open_to_guests then m.league_id end)
  );
$$;
revoke all on function public.can_read_match(uuid) from public;
grant execute on function public.can_read_match(uuid) to anon, authenticated;

drop policy if exists "Matches are viewable by everyone, demo games by demo profiles." on public.matches;
drop policy if exists "Matches are viewable by everyone." on public.matches;
create policy "Read public matches or your own league and table"
  on public.matches for select using (public.can_read_match_fields(id, host_id, case when not open_to_guests then league_id end));

drop policy if exists "Match players are viewable by everyone." on public.match_players;
create policy "Read players of a visible match"
  on public.match_players for select using (public.can_read_match(match_id));

-- A member may read the league, but its invitation is a credential, not a
-- display field. Column privileges also protect direct API requests for it.
revoke select on public.leagues from public, anon, authenticated;
grant select (id, name, color, created_by, created_at, is_public, max_members, archived_at)
  on public.leagues to authenticated;

create or replace function public.league_invite_token(p_league_id uuid)
returns text
language sql stable security definer set search_path = ''
as $$
  select l.invite_token from public.leagues l
  where l.id = p_league_id and l.archived_at is null
    and public.is_league_organizer(l.id);
$$;
revoke all on function public.league_invite_token(uuid) from public, anon;
grant execute on function public.league_invite_token(uuid) to authenticated;

-- Old invite links stop working when an organizer resets the link.
-- Only organizers can retrieve the new token.
create or replace function public.reset_league_invite(p_league_id uuid)
returns text
language plpgsql security definer set search_path = ''
as $$
declare v_token text;
begin
  update public.leagues l
  set invite_token = public.new_invite_token()
  where l.id = p_league_id and l.archived_at is null
    and public.is_league_organizer(l.id)
  returning l.invite_token into v_token;
  if v_token is null then raise exception 'Only an organizer can reset an active invite link.'; end if;
  return v_token;
end;
$$;
revoke all on function public.reset_league_invite(uuid) from public, anon;
grant execute on function public.reset_league_invite(uuid) to authenticated;

-- An organizer writes a public town/neighborhood, separately from the actual
-- venue. Never derive this from the private address, name, or coordinates.
-- Already published tables keep recruiting with a generic location if no
-- preview has been provided. Stop/reopen to add one.
alter table public.league_sessions add column sub_location_preview text
  check (sub_location_preview is null or length(btrim(sub_location_preview)) between 1 and 80);

create or replace function public.publish_session_subs(p_session_id uuid, p_location_preview text)
returns integer
language plpgsql security definer set search_path = ''
as $$
declare v_league uuid; v_published integer; v_preview text := btrim(p_location_preview);
begin
  if v_preview is null or length(v_preview) not between 1 and 80 then
    raise exception 'Enter a town or neighborhood for the public listing.';
  end if;
  select s.league_id into v_league
  from public.league_sessions ls
  join public.seasons s on s.id = ls.season_id
  join public.leagues l on l.id = s.league_id
  where ls.id = p_session_id and ls.canceled_at is null
    and l.archived_at is null and ls.date_time > now()
  for update of ls;
  if v_league is null or not public.is_league_organizer(v_league) then
    raise exception 'Only an organizer can publish an upcoming meetup.';
  end if;
  update public.league_sessions set sub_location_preview = v_preview where id = p_session_id;
  v_published := public.open_session_to_subs(p_session_id, true);
  return v_published;
end;
$$;
revoke all on function public.publish_session_subs(uuid, text) from public, anon;
grant execute on function public.publish_session_subs(uuid, text) to authenticated;

-- If the actual venue changes, the earlier public area may no longer be true.
-- Keep recruiting (PR1 preserves seating and flags), but redact that preview
-- until the organizer republishes/re-enters the new area.
create or replace function public.clear_stale_sub_location()
returns trigger
language plpgsql set search_path = ''
as $$
begin
  if (new.location, new.location_detail, new.latitude, new.longitude)
      is distinct from (old.location, old.location_detail, old.latitude, old.longitude) then
    new.sub_location_preview := null;
  end if;
  return new;
end;
$$;
revoke all on function public.clear_stale_sub_location() from public, anon, authenticated;
create trigger clear_stale_sub_location_before_update
before update on public.league_sessions for each row
execute function public.clear_stale_sub_location();

-- Deliberately a separate, narrow projection rather than a view of matches.
-- No league identity, roster, contact, private venue, coordinates, or notes.
create or replace function public.public_substitute_openings()
returns table (
  match_id uuid, date_time timestamptz, time_zone text,
  location_preview text, seats_left integer, supplies_provided boolean
)
language sql stable security definer set search_path = ''
as $$
  select m.id, m.date_time, m.time_zone, ls.sub_location_preview,
    (public.match_seat_limit() - seated.count)::integer, m.supplies_provided
  from public.matches m
  join public.league_sessions ls on ls.id = m.session_id
  join public.seasons s on s.id = ls.season_id
  join public.leagues l on l.id = s.league_id
  cross join lateral (
    select count(*) from public.match_players mp where mp.match_id = m.id
  ) seated
  where auth.uid() is not null
    and m.needs_sub and m.status = 'open' and m.date_time > now()
    and ls.canceled_at is null and l.archived_at is null
    and (not public.is_demo_profile(m.host_id) or public.is_demo_profile(auth.uid()))
    and seated.count < public.match_seat_limit()
    and not public.is_league_member(l.id)
    and not exists (
      select 1 from public.match_players mp join public.matches other on other.id = mp.match_id
      where other.session_id = ls.id and mp.player_id = auth.uid()
    )
  order by m.date_time, m.id;
$$;
revoke all on function public.public_substitute_openings() from public, anon;
grant execute on function public.public_substitute_openings() to authenticated;

-- Joining a published opening is the only outside path into a generated
-- table. Lock the session before its match, just as cancellation and drawing
-- do, so a stale card cannot join after recruitment stops or it is canceled.
create or replace function public.join_substitute_match(p_match_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare v_user uuid := auth.uid(); v_session uuid; v_match public.matches%rowtype;
begin
  if v_user is null then raise exception 'Sign in to take a seat.'; end if;
  select m.session_id into v_session from public.matches m
  where m.id = p_match_id and m.needs_sub;
  if v_session is null then raise exception 'This substitute opening is no longer available.'; end if;
  perform 1 from public.league_sessions ls
  join public.seasons s on s.id = ls.season_id
  join public.leagues l on l.id = s.league_id
  where ls.id = v_session and ls.canceled_at is null and l.archived_at is null
  for update of ls;
  if not found then raise exception 'This substitute opening is no longer available.'; end if;
  select m.* into v_match from public.matches m
  where m.id = p_match_id and m.session_id = v_session and m.needs_sub
    and m.status = 'open' and m.date_time > now()
    and (not public.is_demo_profile(m.host_id) or public.is_demo_profile(v_user))
  for update;
  if not found then raise exception 'This substitute opening is no longer available.'; end if;
  -- Existing capacity and one-seat-per-meetup triggers still run.
  insert into public.match_players (match_id, player_id) values (p_match_id, v_user);
end;
$$;
revoke all on function public.join_substitute_match(uuid) from public, anon;
grant execute on function public.join_substitute_match(uuid) to authenticated;

-- Even admins in read-only global view may not claim an unpublished league
-- table. Direct seat inserts remain possible for pickup games and members;
-- outsiders join only through the validated projection's RPC.
drop policy if exists "Users can take a seat they are entitled to." on public.match_players;
create policy "Users can take an ordinary or member seat"
  on public.match_players for insert
  with check (player_id = auth.uid() and exists (
    select 1 from public.matches m where m.id = match_players.match_id
      and ((m.session_id is null and (m.league_id is null or m.open_to_guests or public.is_league_member(m.league_id)))
        or (m.session_id is not null and public.is_league_member(m.league_id)
          and m.needs_sub and m.status='open' and m.date_time>now()))
  ));

-- Drawn table hosts are randomly assigned, not the league's contact person.
-- Keep the existing one-off match host behavior, route league-table questions
-- to an organizer, and limit league player email access to organizers.
create or replace function public.match_host_contact(p_match_id uuid)
returns table (name text, email text, phone text)
language sql stable security definer set search_path = ''
as $$
  select p.name, u.email::text, c.phone
  from public.matches m
  join public.profiles p on (
    (m.session_id is null and p.id = m.host_id)
    or (m.session_id is not null and exists (
      select 1 from public.league_members lm where lm.league_id = m.league_id
        and lm.role = 'organizer' and lm.profile_id = p.id
    ))
  )
  join auth.users u on u.id = p.id
  left join public.profile_contacts c on c.profile_id = p.id
  where m.id = p_match_id and public.can_read_match(m.id)
    and (m.host_id = auth.uid()
      or exists (select 1 from public.match_players mp
                 where mp.match_id = m.id and mp.player_id = auth.uid())
      or (m.session_id is not null and public.is_league_organizer(m.league_id)))
    and p.deleted_at is null
  order by p.name, p.id;
$$;

create or replace function public.match_player_contacts(p_match_id uuid)
returns table (name text, email text)
language sql stable security definer set search_path = ''
as $$
  select p.name, u.email::text
  from public.matches m
  join public.match_players mp on mp.match_id = m.id
  join public.profiles p on p.id = mp.player_id
  join auth.users u on u.id = mp.player_id
  where m.id = p_match_id and public.can_read_match(m.id)
    and ((m.session_id is null and m.host_id = auth.uid())
         or (m.session_id is not null and public.is_league_organizer(m.league_id)))
    and mp.player_id <> auth.uid() and p.deleted_at is null
  order by p.name;
$$;

-- Rank the entire pickup table before selecting the signed-in player's results.
create or replace view public.leaderboard
with (security_invoker = true) as
with scored as (
  select
    mp.match_id,
    mp.player_id,
    mp.score,
    mp.score_updated_at,
    mp.score_updated_by
  from public.match_players mp
  join public.matches m on m.id = mp.match_id
  where m.session_id is null
    and m.status = 'completed'
    and mp.score is not null
),
placed as (
  select
    scored.*,
    rank() over (partition by scored.match_id order by scored.score desc) as placement
  from scored
)
select
  p.id as player_id,
  p.name,
  count(placed.match_id)::int as games_played,
  coalesce(sum(placed.score), 0)::int as total_points,
  round(avg(placed.score), 1) as average_points,
  count(*) filter (where placed.placement = 1)::int as wins,
  round(avg(placed.placement), 2) as average_placement,
  (p.deleted_at is not null) as deleted,
  p.avatar_url,
  max(placed.score_updated_at) as score_updated_at,
  (array_agg(updater.name order by placed.score_updated_at desc nulls last))[1]
    as score_updated_by_name
from public.profiles p
left join placed on placed.player_id = p.id
left join public.profiles updater on updater.id = placed.score_updated_by
where p.id = (select auth.uid())
group by p.id, p.name, p.deleted_at, p.avatar_url
having p.deleted_at is null or count(placed.match_id) > 0;

-- League rankings include scheduled meetups only.
create or replace view public.league_standings
with (security_invoker = true) as
with scored as (
  select
    m.league_id,
    mp.match_id,
    mp.player_id,
    mp.score,
    mp.score_updated_at,
    mp.score_updated_by
  from public.match_players mp
  join public.matches m on m.id = mp.match_id
  where m.status = 'completed'
    and mp.score is not null
    and m.session_id is not null
),
placed as (
  select
    scored.*,
    rank() over (partition by scored.match_id order by scored.score desc) as placement
  from scored
)
select
  lm.league_id,
  p.id as player_id,
  p.name,
  p.avatar_url,
  count(placed.match_id)::int as games_played,
  coalesce(sum(placed.score), 0)::int as total_points,
  round(avg(placed.score), 1) as average_points,
  count(*) filter (where placed.placement = 1)::int as wins,
  round(avg(placed.placement), 2) as average_placement,
  (p.deleted_at is not null) as deleted,
  max(placed.score_updated_at) as score_updated_at,
  (array_agg(updater.name order by placed.score_updated_at desc nulls last))[1]
    as score_updated_by_name
from public.league_members lm
join public.profiles p on p.id = lm.profile_id
left join placed
  on placed.player_id = lm.profile_id
 and placed.league_id = lm.league_id
left join public.profiles updater on updater.id = placed.score_updated_by
group by lm.league_id, p.id, p.name, p.avatar_url, p.deleted_at
having p.deleted_at is null or count(placed.match_id) > 0;

alter policy "Authenticated hosts can create one-off matches." on public.matches
  with check (auth.uid()=host_id and session_id is null
    and (league_id is null or public.is_league_member(league_id)));
alter policy "Hosts can update their one-off matches." on public.matches
  with check (auth.uid()=host_id and session_id is null
    and (league_id is null or public.is_league_member(league_id)));
