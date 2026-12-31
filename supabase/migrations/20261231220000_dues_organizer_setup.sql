-- Season dues, part one: an organizer connects their own Stripe account.
--
-- Nothing here takes a payment. Every table is closed to the app, which reads
-- through the organizer-only function below. Only the payments-setup function,
-- using the service role, writes what Stripe says.

-- Dues stay hidden except in leagues listed here. Rows are added by hand.
create table public.dues_test_leagues (
  league_id uuid primary key references public.leagues(id) on delete cascade
);

-- One Stripe account per organizer, reusable across the leagues they run.
create table public.payment_accounts (
  profile_id uuid primary key references public.profiles(id) on delete cascade,
  stripe_account_id text not null unique,
  status text not null default 'action_needed'
    check (status in ('action_needed', 'reviewing', 'ready')),
  updated_at timestamptz not null default now()
);

-- Which organizer receives a league's dues.
create table public.league_payees (
  league_id uuid primary key references public.leagues(id) on delete cascade,
  profile_id uuid not null references public.profiles(id) on delete cascade
);

alter table public.dues_test_leagues enable row level security;
alter table public.payment_accounts enable row level security;
alter table public.league_payees enable row level security;
revoke all on public.dues_test_leagues, public.payment_accounts, public.league_payees
  from public, anon, authenticated;
grant select, insert, update on public.payment_accounts to service_role;

-- The receiving organizer, if they still run the league and have an account.
-- Someone who stepped down, left or deleted their account no longer counts.
create function public.active_league_payee(p_league uuid)
returns uuid language sql stable security definer set search_path = '' as $$
  select lp.profile_id
  from public.league_payees lp
  join public.payment_accounts pa on pa.profile_id = lp.profile_id
  join public.league_members lm
    on lm.league_id = lp.league_id and lm.profile_id = lp.profile_id and lm.role = 'organizer'
  join public.profiles p on p.id = lp.profile_id and p.deleted_at is null
  where lp.league_id = p_league;
$$;

-- No row means there is nothing to show: not an organizer, or dues are not on.
create function public.league_dues_setup(p_league uuid)
returns table (status text, payee_name text, is_payee boolean)
language sql stable security definer set search_path = '' as $$
  select coalesce(pa.status, 'not_started'), p.name,
    coalesce(pa.profile_id = (select auth.uid()), false)
  from public.dues_test_leagues t
  left join public.payment_accounts pa on pa.profile_id = public.active_league_payee(t.league_id)
  left join public.profiles p on p.id = pa.profile_id
  where t.league_id = p_league and public.is_league_organizer(p_league);
$$;

-- Makes the caller the organizer who receives this league's dues. Refuses while
-- another current organizer holds that place, so nobody can redirect the money.
create function public.claim_league_dues(p_league uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_caller uuid := (select auth.uid());
  v_payee uuid;
begin
  if v_caller is null or not public.is_league_organizer(p_league) then
    raise exception 'Only a league organizer can set up dues.';
  end if;
  -- Locks the league so two organizers cannot claim it at the same moment.
  perform 1 from public.leagues where id = p_league and archived_at is null for update;
  if not found then
    raise exception 'This league is archived.';
  end if;
  if not exists (select 1 from public.dues_test_leagues where league_id = p_league) then
    raise exception 'Dues are not available for this league yet.';
  end if;
  v_payee := public.active_league_payee(p_league);
  if v_payee is not null and v_payee <> v_caller then
    raise exception 'Another organizer already receives dues for this league.';
  end if;
  insert into public.league_payees (league_id, profile_id) values (p_league, v_caller)
  on conflict (league_id) do update set profile_id = excluded.profile_id;
end;
$$;

revoke all on function public.active_league_payee(uuid) from public, anon, authenticated;
revoke all on function public.league_dues_setup(uuid) from public, anon;
revoke all on function public.claim_league_dues(uuid) from public, anon;
grant execute on function public.league_dues_setup(uuid) to authenticated;
grant execute on function public.claim_league_dues(uuid) to authenticated;
