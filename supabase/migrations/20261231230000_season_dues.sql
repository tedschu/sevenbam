-- Season dues, part two: prices, who has paid, cash and waivers.
--
-- Nothing here charges a card or keeps anyone out of a game. The tables are
-- closed to the app. Organizers go through the functions below, which work out
-- every amount themselves, so the app cannot choose what a person owes.

create table public.season_dues (
  season_id uuid primary key references public.seasons(id) on delete cascade,
  regular_cents integer check (regular_cents between 500 and 50000),
  early_bird_cents integer check (early_bird_cents between 500 and 50000),
  -- The moment the early price ends. The app sends the end of the chosen day.
  early_bird_until timestamptz,
  shared_cents integer check (shared_cents between 500 and 50000),
  substitute_cents integer check (substitute_cents between 500 and 50000),
  covers text not null default '' check (length(covers) <= 200),
  check (coalesce(regular_cents, shared_cents, substitute_cents) is not null),
  check ((early_bird_cents is null) = (early_bird_until is null)),
  check (early_bird_cents is null or early_bird_cents < regular_cents and regular_cents is not null)
);

-- Undoing marks a row rather than deleting it, so there is always a record of
-- who changed what.
create table public.dues_payments (
  id uuid primary key default gen_random_uuid(),
  season_id uuid not null references public.seasons(id) on delete cascade,
  profile_id uuid not null references public.profiles(id),
  kind text not null check (kind in ('regular', 'shared', 'substitute')),
  status text not null check (status in ('paid_directly', 'waived')),
  amount_cents integer not null check (amount_cents >= 0),
  recorded_by uuid not null references public.profiles(id),
  recorded_at timestamptz not null default now(),
  undone_by uuid references public.profiles(id),
  undone_at timestamptz
);
create unique index dues_payments_one_per_season
  on public.dues_payments (season_id, profile_id) where undone_at is null;

alter table public.season_dues enable row level security;
alter table public.dues_payments enable row level security;
revoke all on public.season_dues, public.dues_payments from public, anon, authenticated;

-- Which price applies to someone. Null for an organizer who does not play.
create function public.season_dues_kind(p_season uuid, p_profile uuid)
returns text language sql stable security definer set search_path = '' as $$
  select case
    when exists (
      select 1 from public.shared_registrations r
      where r.season_id = p_season and r.ended_at is null
        and p_profile in (r.first_player, r.second_player)
    ) then 'shared'
    when lm.is_regular then 'regular'
    when lm.is_substitute then 'substitute'
  end
  from public.seasons s
  join public.league_members lm on lm.league_id = s.league_id and lm.profile_id = p_profile
  where s.id = p_season;
$$;

-- What that price is right now. Null means no fee for that kind of place.
create function public.season_dues_price(p_season uuid, p_kind text)
returns integer language sql stable security definer set search_path = '' as $$
  select case p_kind
    when 'regular' then case when now() < early_bird_until then early_bird_cents else regular_cents end
    when 'shared' then shared_cents
    when 'substitute' then substitute_cents
  end
  from public.season_dues where season_id = p_season;
$$;

create function public.require_dues_organizer(p_season uuid)
returns uuid language plpgsql stable security definer set search_path = '' as $$
declare v_league uuid;
begin
  select s.league_id into v_league
  from public.seasons s
  join public.leagues l on l.id = s.league_id and l.archived_at is null
  join public.dues_test_leagues t on t.league_id = l.id
  where s.id = p_season and s.status = 'active';
  if v_league is null or not public.is_league_organizer(v_league) then
    raise exception 'Only an organizer can manage dues for a current season.';
  end if;
  return v_league;
end;
$$;

create function public.season_has_started(p_season uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.league_sessions
    where season_id = p_season and canceled_at is null and date_time <= now()
  );
$$;

create function public.season_dues_settings(p_season uuid)
returns table (is_on boolean, has_started boolean, regular_cents integer, early_bird_cents integer,
  early_bird_until timestamptz, shared_cents integer, substitute_cents integer, covers text)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.require_dues_organizer(p_season);
  return query
    select d.season_id is not null, public.season_has_started(p_season), d.regular_cents,
      d.early_bird_cents, d.early_bird_until, d.shared_cents, d.substitute_cents, d.covers
    from (select 1) one left join public.season_dues d on d.season_id = p_season;
end;
$$;

-- Prices are fixed once the season starts, so nobody is locked out partway through.
create function public.set_season_dues(p_season uuid, p_regular integer, p_early_bird integer,
  p_early_bird_until timestamptz, p_shared integer, p_substitute integer, p_covers text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_league uuid := public.require_dues_organizer(p_season);
begin
  if public.season_has_started(p_season) then
    raise exception 'Prices can only be changed before the first meetup.';
  end if;
  if not exists (
    select 1 from public.payment_accounts
    where profile_id = public.active_league_payee(v_league) and status = 'ready'
  ) then
    raise exception 'Finish setting up Stripe first.';
  end if;
  insert into public.season_dues
  values (p_season, p_regular, p_early_bird, p_early_bird_until, p_shared, p_substitute, btrim(coalesce(p_covers, '')))
  on conflict (season_id) do update set regular_cents = excluded.regular_cents,
    early_bird_cents = excluded.early_bird_cents, early_bird_until = excluded.early_bird_until,
    shared_cents = excluded.shared_cents, substitute_cents = excluded.substitute_cents,
    covers = excluded.covers;
end;
$$;

create function public.turn_off_season_dues(p_season uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform public.require_dues_organizer(p_season);
  perform 1 from public.season_dues where season_id = p_season for update;
  if exists (select 1 from public.dues_payments where season_id = p_season and undone_at is null) then
    raise exception 'Someone has already paid or been waived. Undo those first.';
  end if;
  delete from public.season_dues where season_id = p_season;
end;
$$;

-- Everyone in the league, plus anyone who paid and has since left.
create function public.season_dues_roster(p_season uuid)
returns table (profile_id uuid, name text, kind text, amount_cents integer, status text)
language plpgsql stable security definer set search_path = '' as $$
declare v_league uuid := public.require_dues_organizer(p_season);
begin
  if not exists (select 1 from public.season_dues d where d.season_id = p_season) then return; end if;
  return query
    select p.id, p.name, coalesce(pay.kind, k.kind),
      coalesce(pay.amount_cents, public.season_dues_price(p_season, k.kind)),
      case when pay.id is not null then pay.status
        when public.season_dues_price(p_season, k.kind) is null then 'no_fee'
        else 'unpaid' end
    from public.profiles p
    left join public.league_members lm on lm.league_id = v_league and lm.profile_id = p.id
    left join public.dues_payments pay
      on pay.season_id = p_season and pay.profile_id = p.id and pay.undone_at is null
    cross join lateral (select public.season_dues_kind(p_season, p.id) as kind) k
    where pay.id is not null or (lm.profile_id is not null and p.deleted_at is null)
    order by (pay.id is null and public.season_dues_price(p_season, k.kind) is not null) desc, p.name;
end;
$$;

create function public.record_season_dues(p_season uuid, p_profile uuid, p_action text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_kind text;
  v_price integer;
begin
  perform public.require_dues_organizer(p_season);
  -- Two organizers acting on the same person take turns here.
  perform 1 from public.season_dues where season_id = p_season for update;
  if not found then raise exception 'Dues are not on for this season.'; end if;

  if p_action = 'undo' then
    update public.dues_payments set undone_at = now(), undone_by = (select auth.uid())
    where season_id = p_season and profile_id = p_profile and undone_at is null;
    if not found then raise exception 'There is nothing to undo.'; end if;
    return;
  end if;

  if p_action is null or p_action not in ('paid_directly', 'waived') then
    raise exception 'Unknown action.';
  end if;
  v_kind := public.season_dues_kind(p_season, p_profile);
  v_price := public.season_dues_price(p_season, v_kind);
  if v_price is null then raise exception 'This person does not owe a fee.'; end if;
  if exists (select 1 from public.dues_payments
    where season_id = p_season and profile_id = p_profile and undone_at is null) then
    raise exception 'This person is already marked. Refresh to see the change.';
  end if;
  insert into public.dues_payments (season_id, profile_id, kind, status, amount_cents, recorded_by)
  values (p_season, p_profile, v_kind, p_action,
    case when p_action = 'waived' then 0 else v_price end, (select auth.uid()));
end;
$$;

revoke all on function public.season_dues_kind(uuid, uuid), public.season_dues_price(uuid, text),
  public.require_dues_organizer(uuid), public.season_has_started(uuid) from public, anon, authenticated;
revoke all on function public.season_dues_settings(uuid), public.turn_off_season_dues(uuid),
  public.set_season_dues(uuid, integer, integer, timestamptz, integer, integer, text),
  public.season_dues_roster(uuid), public.record_season_dues(uuid, uuid, text) from public, anon;
grant execute on function public.season_dues_settings(uuid), public.turn_off_season_dues(uuid),
  public.set_season_dues(uuid, integer, integer, timestamptz, integer, integer, text),
  public.season_dues_roster(uuid), public.record_season_dues(uuid, uuid, text) to authenticated;
