-- The organizer who receives a league's dues does not pay them by card. They
-- would be paying themselves and losing the fees. They can mark themselves as
-- paid in Season dues instead. Both functions are otherwise unchanged.

create or replace function public.my_season_dues(p_league uuid)
returns table (season_id uuid, season_name text, kind text, amount_cents integer, regular_cents integer,
  early_bird_until timestamptz, covers text, status text, payee_name text, can_pay boolean)
language sql stable security definer set search_path = '' as $$
  select s.id, s.name, coalesce(pay.kind, k.kind), coalesce(pay.amount_cents, k.price), d.regular_cents,
    case when pay.id is null and k.kind = 'regular' and now() < d.early_bird_until then d.early_bird_until end,
    d.covers, coalesce(pay.status, 'unpaid'), payee.name,
    pay.id is null and coalesce(account.status = 'ready', false)
  from public.seasons s
  join public.leagues l on l.id = s.league_id and l.archived_at is null
  join public.dues_test_leagues t on t.league_id = l.id
  join public.league_members me on me.league_id = l.id and me.profile_id = (select auth.uid())
  join public.season_dues d on d.season_id = s.id
  cross join lateral (
    select x.kind, public.season_dues_price(s.id, x.kind) as price
    from (select public.season_dues_kind(s.id, me.profile_id) as kind) x
  ) k
  left join public.dues_payments pay
    on pay.season_id = s.id and pay.profile_id = me.profile_id and pay.undone_at is null
  left join public.payment_accounts account on account.profile_id = public.active_league_payee(l.id)
  left join public.profiles payee on payee.id = account.profile_id
  where s.league_id = p_league and s.status = 'active' and (pay.id is not null or k.price is not null)
    and me.profile_id is distinct from public.active_league_payee(l.id)
  order by s.name;
$$;

create or replace function public.begin_dues_checkout(p_season uuid, p_profile uuid)
returns table (outcome text, checkout uuid, account text, session text, matches boolean, kind text,
  amount_cents integer, fee_cents integer, expires_at timestamptz, league uuid, league_name text, season_name text)
language plpgsql security definer set search_path = '' as $$
declare
  v_league public.leagues;
  v_season_name text;
  v_kind text;
  v_price integer;
  v_account text;
  v_open public.dues_checkouts;
  v_matches boolean := true;
begin
  -- The same lock organizers take when they record cash or change prices.
  perform 1 from public.season_dues d where d.season_id = p_season for update;
  if not found then return query select 'not_available', null::uuid, null, null, null::boolean, null,
    null::integer, null::integer, null::timestamptz, null::uuid, null, null; return; end if;

  select l.* into v_league from public.seasons s
    join public.leagues l on l.id = s.league_id and l.archived_at is null
    join public.dues_test_leagues t on t.league_id = l.id
    where s.id = p_season and s.status = 'active';
  select s.name into v_season_name from public.seasons s where s.id = p_season;
  v_kind := public.season_dues_kind(p_season, p_profile);
  v_price := public.season_dues_price(p_season, v_kind);
  select a.stripe_account_id into v_account from public.payment_accounts a
    where a.profile_id = public.active_league_payee(v_league.id) and a.status = 'ready';

  if exists (select 1 from public.dues_payments p
    where p.season_id = p_season and p.profile_id = p_profile and p.undone_at is null) then
    return query select 'already_paid', null::uuid, null, null, null::boolean, null,
      null::integer, null::integer, null::timestamptz, v_league.id, null, null;
    return;
  end if;
  if v_league.id is null or v_price is null or v_account is null
    or p_profile = public.active_league_payee(v_league.id) then
    return query select 'not_available', null::uuid, null, null, null::boolean, null,
      null::integer, null::integer, null::timestamptz, v_league.id, null, null;
    return;
  end if;

  select * into v_open from public.dues_checkouts c
    where c.season_id = p_season and c.profile_id = p_profile and c.status = 'open';
  if v_open.id is not null then
    v_matches := v_open.kind = v_kind and v_open.amount_cents = v_price and v_open.stripe_account_id = v_account;
    -- Nobody was ever sent to a page for this one, so it can simply be dropped.
    if v_open.stripe_session_id is null and (not v_matches or v_open.expires_at < now()) then
      update public.dues_checkouts c set status = 'closed' where c.id = v_open.id;
      v_open := null;
      v_matches := true;
    end if;
  end if;
  if v_open.id is null then
    -- Stripe's shortest allowed page life is 30 minutes. The extra covers a retry.
    insert into public.dues_checkouts as c (season_id, profile_id, kind, amount_cents, fee_cents, stripe_account_id, expires_at)
    values (p_season, p_profile, v_kind, v_price, round(v_price * 0.05), v_account, now() + interval '35 minutes')
    returning c.* into v_open;
  end if;
  return query select 'pay', v_open.id, v_open.stripe_account_id, v_open.stripe_session_id, v_matches, v_open.kind,
    v_open.amount_cents, v_open.fee_cents, v_open.expires_at, v_league.id, v_league.name, v_season_name;
end;
$$;
