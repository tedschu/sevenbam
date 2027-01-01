-- People choose how they will play when they accept an invite: regular or substitute.
-- Left out, the answer is regular, so app versions that do not ask keep working.
-- A league's member limit now counts its regulars. Substitutes are extra.

-- What joining costs each way. No row means the league is not collecting dues, and a
-- null price means that kind of place is free.
create function sevenbam_private.joining_dues(p_league uuid)
returns table (regular_cents integer, substitute_cents integer)
language sql stable security definer set search_path = '' as $$
  select public.season_dues_price(s.id, 'regular'), public.season_dues_price(s.id, 'substitute')
  from public.seasons s
  join public.season_dues d on d.season_id = s.id
  join public.dues_test_leagues t on t.league_id = s.league_id
  where s.league_id = p_league and s.status = 'active'
  order by s.created_at desc limit 1;
$$;

drop function public.my_league_invites();
create function public.my_league_invites()
returns table (id uuid, league_id uuid, league_name text, organizer_name text, next_meetup timestamptz,
  dues_cents integer, has_dues boolean, sub_dues_cents integer)
language sql stable security definer set search_path = '' as $$
  select i.id, l.id, l.name::text, p.name::text,
    (select min(ls.date_time) from public.league_sessions ls join public.seasons s on s.id = ls.season_id
      where s.league_id = l.id and s.status = 'active' and ls.canceled_at is null and ls.date_time > now()),
    d.regular_cents, d.charges is not null, d.substitute_cents
  from public.league_invites i
  join public.leagues l on l.id = i.league_id and l.archived_at is null
  left join public.profiles p on p.id = i.invited_by and p.deleted_at is null
  left join lateral (select true as charges, j.* from sevenbam_private.joining_dues(l.id) j) d on true
  where i.email = sevenbam_private.my_confirmed_email() and i.canceled_at is null and i.declined_at is null
    and not public.is_league_member(l.id)
  order by i.created_at desc;
$$;

drop function public.answer_league_invite(uuid, boolean);
create function public.answer_league_invite(p_invite uuid, p_join boolean, p_as_substitute boolean default false)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_league uuid; v_sub boolean := coalesce(p_as_substitute, false);
begin
  select i.league_id into v_league from public.league_invites i
    join public.leagues l on l.id = i.league_id and l.archived_at is null
    where i.id = p_invite and i.email = sevenbam_private.my_confirmed_email()
      and i.canceled_at is null and i.declined_at is null for update of i;
  if not found or p_join is null then raise exception 'This invite is no longer available.'; end if;
  if p_join then
    insert into public.league_members (league_id, profile_id, role, is_regular, is_substitute)
      values (v_league, auth.uid(), 'member', not v_sub, v_sub)
      on conflict (league_id, profile_id) do nothing;
  else
    update public.league_invites set declined_at = now() where id = p_invite;
  end if;
  return v_league;
end $$;

-- Someone holding the invite link now also sees what each way of playing costs.
create or replace function public.preview_league_invite(p_token text)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_id uuid; v_name text; v_archived timestamptz; v_dues record;
begin
  if auth.uid() is null then raise exception 'Sign in to view this invitation.'; end if;
  select id,name,archived_at into v_id,v_name,v_archived from public.leagues where invite_token=btrim(p_token);
  if not found then raise exception 'That invite link is not valid. Ask your organizer for a new link.'; end if;
  if v_archived is not null then raise exception 'That league has been archived.'; end if;
  select * into v_dues from sevenbam_private.joining_dues(v_id);
  return jsonb_build_object('name',v_name,'memberLeagueId',
    case when public.is_league_member(v_id) then v_id end,
    'hasDues',found,'regularCents',v_dues.regular_cents,'substituteCents',v_dues.substitute_cents);
end $$;

drop function public.join_league_with_token(text);
create function public.join_league_with_token(p_token text, p_as_substitute boolean default false)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  caller uuid := (select auth.uid());
  target uuid;
  archived timestamptz;
  v_sub boolean := coalesce(p_as_substitute, false);
begin
  if caller is null then raise exception 'You must be signed in to join a league.'; end if;
  select id, archived_at into target, archived from public.leagues where invite_token = btrim(p_token);
  if target is null then raise exception 'That invite link is not valid.'; end if;
  if archived is not null then raise exception 'That league has been archived.'; end if;
  insert into public.league_members (league_id, profile_id, role, is_regular, is_substitute)
    values (target, caller, 'member', not v_sub, v_sub)
    on conflict (league_id, profile_id) do nothing;
  return target;
end $$;

revoke all on function sevenbam_private.joining_dues(uuid) from public, anon, authenticated;
revoke all on function public.my_league_invites(), public.answer_league_invite(uuid, boolean, boolean),
  public.join_league_with_token(text, boolean) from public, anon;
grant execute on function public.my_league_invites(), public.answer_league_invite(uuid, boolean, boolean),
  public.join_league_with_token(text, boolean) to authenticated;

-- The limit covers regulars only, in the listing and in the check that admits people.
-- member_count still counts everyone. The listing also says what each way of playing costs.
drop function public.public_leagues();
create function public.public_leagues()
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
  created_at timestamptz,
  has_dues boolean,
  regular_dues_cents integer,
  sub_dues_cents integer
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
         else greatest(0, l.max_members - counted.regular_count)::integer end,
    exists (
      select 1 from public.league_members lm
      where lm.league_id = l.id and lm.profile_id = (select auth.uid())
    ),
    upcoming.date_time,
    upcoming.location,
    upcoming.location_detail,
    upcoming.latitude,
    upcoming.longitude,
    l.created_at,
    d.charges is not null,
    d.regular_cents,
    d.substitute_cents
  from public.leagues l
  left join lateral (select true as charges, j.* from sevenbam_private.joining_dues(l.id) j) d on true
  cross join lateral (
    select count(*) as member_count, count(*) filter (where lm.is_regular) as regular_count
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

drop function public.join_public_league(uuid);
create function public.join_public_league(p_league_id uuid, p_as_substitute boolean default false)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_caller uuid := (select auth.uid());
  v_is_public boolean;
  v_archived timestamptz;
  v_max integer;
  v_count integer;
  v_sub boolean := coalesce(p_as_substitute, false);
begin
  if v_caller is null then
    raise exception 'You must be signed in to join a league.';
  end if;

  select l.is_public, l.archived_at, l.max_members
    into v_is_public, v_archived, v_max
  from public.leagues l
  where l.id = p_league_id;

  -- Same message for "no such league" and "not public", so this cannot be used
  -- to probe which private leagues exist.
  if v_is_public is not true then
    raise exception 'That league is not open to join.';
  end if;

  -- Said plainly, unlike the case above: an archived league is one the caller
  -- could legitimately have seen a moment ago, so "not open to join" would look
  -- like a bug rather than an answer.
  if v_archived is not null then
    raise exception 'That league has been archived.';
  end if;

  -- Already in: succeed quietly rather than erroring, so a double tap or a stale
  -- list does not produce a failure the member cannot act on.
  if exists (
    select 1 from public.league_members lm
    where lm.league_id = p_league_id and lm.profile_id = v_caller
  ) then
    return p_league_id;
  end if;

  if v_max is not null then
    -- Closed accounts do not count against the limit, matching public_leagues().
    select count(*) into v_count
    from public.league_members lm
    join public.profiles p on p.id = lm.profile_id
    where lm.league_id = p_league_id and lm.is_regular
      and p.deleted_at is null;

    if v_count >= v_max then
      raise exception 'That league is full.';
    end if;
  end if;

  insert into public.league_members (league_id, profile_id, role, is_regular, is_substitute)
  values (p_league_id, v_caller, 'member', not v_sub, v_sub)
  on conflict (league_id, profile_id) do nothing;

  return p_league_id;
end;
$$;

comment on column public.leagues.max_members is
  'The most regulars an open league takes from Find a League. Substitutes do not count. Null is no limit.';

revoke all on function public.public_leagues(), public.join_public_league(uuid, boolean) from public, anon;
grant execute on function public.public_leagues(), public.join_public_league(uuid, boolean) to authenticated;
