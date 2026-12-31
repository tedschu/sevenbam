-- Season dues, part three: players pay by card on Stripe's page.
--
-- The app never writes a card payment. The dues-checkout function asks for an
-- attempt here, which decides the amount. Only the stripe-webhook function, after
-- checking that a message really came from Stripe, turns an attempt into a payment.

create table public.dues_checkouts (
  id uuid primary key default gen_random_uuid(),
  season_id uuid not null references public.seasons(id) on delete cascade,
  profile_id uuid not null references public.profiles(id),
  kind text not null check (kind in ('regular', 'shared', 'substitute')),
  amount_cents integer not null check (amount_cents between 500 and 50000),
  fee_cents integer not null check (fee_cents > 0 and fee_cents < amount_cents),
  -- Where the money goes, kept even if the league later changes who receives it.
  stripe_account_id text not null,
  stripe_session_id text unique,
  stripe_payment_intent text,
  status text not null default 'open' check (status in ('open', 'closed', 'paid')),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  paid_at timestamptz
);
-- One attempt at a time, so two open tabs lead to the same Stripe page.
create unique index dues_checkouts_one_open
  on public.dues_checkouts (season_id, profile_id) where status = 'open';

alter table public.dues_checkouts enable row level security;
revoke all on public.dues_checkouts from public, anon, authenticated;

alter table public.dues_payments
  alter column recorded_by drop not null,
  add column checkout_id uuid unique references public.dues_checkouts(id),
  drop constraint dues_payments_status_check,
  add constraint dues_payments_status_check check (status in ('paid_directly', 'waived', 'paid_card')),
  add constraint dues_payments_source_check check (
    case when status = 'paid_card' then checkout_id is not null
      else checkout_id is null and recorded_by is not null end
  );

-- Deleting a league or season would erase the record of real card payments.
create function public.keep_card_payment_records()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.dues_checkouts where season_id = old.id and status = 'paid') then
    raise exception 'Someone has paid dues by card, so this cannot be deleted. Archive the league instead.';
  end if;
  return old;
end;
$$;
create trigger keep_card_payment_records before delete on public.seasons
  for each row execute function public.keep_card_payment_records();

-- What the caller owes, or has paid, in one league. Nobody else can ask.
create function public.my_season_dues(p_league uuid)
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
  order by s.name;
$$;

-- Starts or finds this person's attempt to pay. The server's price is the only
-- one used. `matches` is false when an open attempt no longer fits, for example
-- after the early price ends, and the caller must close it before asking again.
create function public.begin_dues_checkout(p_season uuid, p_profile uuid)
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
  if v_league.id is null or v_price is null or v_account is null then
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

create function public.save_dues_checkout(p_checkout uuid, p_session text)
returns void language sql security definer set search_path = '' as $$
  update public.dues_checkouts set stripe_session_id = p_session
  where id = p_checkout and stripe_session_id is null;
$$;

create function public.close_dues_checkout(p_checkout uuid)
returns void language sql security definer set search_path = '' as $$
  update public.dues_checkouts set status = 'closed' where id = p_checkout and status = 'open';
$$;

-- Called once Stripe says the money has been taken. Stripe can send the same
-- message more than once, so a repeat changes nothing. A closed attempt still
-- counts if it was paid, because the money has moved.
create function public.settle_dues_checkout(p_checkout uuid, p_account text, p_session text,
  p_payment_intent text, p_amount integer)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_checkout public.dues_checkouts;
begin
  perform 1 from public.season_dues d
    join public.dues_checkouts c on c.season_id = d.season_id where c.id = p_checkout for update of d;
  select * into v_checkout from public.dues_checkouts where id = p_checkout for update;
  if not found then return 'unknown'; end if;
  if v_checkout.stripe_account_id is distinct from p_account or v_checkout.amount_cents is distinct from p_amount
    or p_session is null or coalesce(v_checkout.stripe_session_id, p_session) <> p_session then
    raise exception 'This payment does not match the attempt.';
  end if;
  if v_checkout.status = 'paid' then return 'repeat'; end if;

  update public.dues_checkouts set status = 'paid', paid_at = now(),
    stripe_session_id = p_session, stripe_payment_intent = p_payment_intent
    where id = p_checkout;
  insert into public.dues_payments (season_id, profile_id, kind, status, amount_cents, checkout_id)
  values (v_checkout.season_id, v_checkout.profile_id, v_checkout.kind, 'paid_card', v_checkout.amount_cents, p_checkout)
  on conflict (season_id, profile_id) where undone_at is null do nothing;
  -- Already marked by an organizer, or paid on an earlier page. The roster says so.
  return case when found then 'paid' else 'paid_twice' end;
end;
$$;

-- Prices cannot be switched off under someone who is paying right now.
create or replace function public.turn_off_season_dues(p_season uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform public.require_dues_organizer(p_season);
  perform 1 from public.season_dues where season_id = p_season for update;
  if exists (select 1 from public.dues_payments where season_id = p_season and undone_at is null)
    or exists (select 1 from public.dues_checkouts where season_id = p_season and status = 'paid') then
    raise exception 'Someone has already paid or been waived. Undo those first.';
  end if;
  if exists (select 1 from public.dues_checkouts
    where season_id = p_season and status = 'open' and expires_at > now()) then
    raise exception 'Someone has a payment page open. Try again in 35 minutes.';
  end if;
  delete from public.season_dues where season_id = p_season;
end;
$$;

-- Adds card payments, and says when someone paid by card on top of another payment.
drop function public.season_dues_roster(uuid);
create function public.season_dues_roster(p_season uuid)
returns table (profile_id uuid, name text, kind text, amount_cents integer, status text, paid_twice boolean)
language plpgsql stable security definer set search_path = '' as $$
declare v_league uuid := public.require_dues_organizer(p_season);
begin
  if not exists (select 1 from public.season_dues d where d.season_id = p_season) then return; end if;
  return query
    select p.id, p.name, coalesce(pay.kind, k.kind),
      coalesce(pay.amount_cents, public.season_dues_price(p_season, k.kind)),
      case when pay.id is not null then pay.status
        when public.season_dues_price(p_season, k.kind) is null then 'no_fee'
        else 'unpaid' end,
      exists (select 1 from public.dues_checkouts c
        where c.season_id = p_season and c.profile_id = p.id and c.status = 'paid'
          and c.id is distinct from pay.checkout_id)
    from public.profiles p
    left join public.league_members lm on lm.league_id = v_league and lm.profile_id = p.id
    left join public.dues_payments pay
      on pay.season_id = p_season and pay.profile_id = p.id and pay.undone_at is null
    cross join lateral (select public.season_dues_kind(p_season, p.id) as kind) k
    where pay.id is not null or (lm.profile_id is not null and p.deleted_at is null)
    order by (pay.id is null and public.season_dues_price(p_season, k.kind) is not null) desc, p.name;
end;
$$;

create or replace function public.record_season_dues(p_season uuid, p_profile uuid, p_action text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_kind text;
  v_price integer;
  v_status text;
begin
  perform public.require_dues_organizer(p_season);
  -- Two organizers acting on the same person take turns here.
  perform 1 from public.season_dues where season_id = p_season for update;
  if not found then raise exception 'Dues are not on for this season.'; end if;
  select status into v_status from public.dues_payments
    where season_id = p_season and profile_id = p_profile and undone_at is null;

  if p_action = 'undo' then
    if v_status is null then raise exception 'There is nothing to undo.'; end if;
    if v_status = 'paid_card' then raise exception 'A card payment can only be refunded in Stripe.'; end if;
    update public.dues_payments set undone_at = now(), undone_by = (select auth.uid())
    where season_id = p_season and profile_id = p_profile and undone_at is null;
    -- If they had also paid by card, that payment now stands on its own.
    insert into public.dues_payments (season_id, profile_id, kind, status, amount_cents, checkout_id)
    select c.season_id, c.profile_id, c.kind, 'paid_card', c.amount_cents, c.id
    from public.dues_checkouts c
    where c.season_id = p_season and c.profile_id = p_profile and c.status = 'paid'
    order by c.paid_at limit 1;
    return;
  end if;

  if p_action is null or p_action not in ('paid_directly', 'waived') then
    raise exception 'Unknown action.';
  end if;
  if v_status is not null then raise exception 'This person is already marked. Refresh to see the change.'; end if;
  v_kind := public.season_dues_kind(p_season, p_profile);
  v_price := public.season_dues_price(p_season, v_kind);
  if v_price is null then raise exception 'This person does not owe a fee.'; end if;
  insert into public.dues_payments (season_id, profile_id, kind, status, amount_cents, recorded_by)
  values (p_season, p_profile, v_kind, p_action,
    case when p_action = 'waived' then 0 else v_price end, (select auth.uid()));
end;
$$;

revoke all on function public.keep_card_payment_records(), public.begin_dues_checkout(uuid, uuid),
  public.save_dues_checkout(uuid, text), public.close_dues_checkout(uuid),
  public.settle_dues_checkout(uuid, text, text, text, integer) from public, anon, authenticated;
grant execute on function public.begin_dues_checkout(uuid, uuid), public.save_dues_checkout(uuid, text),
  public.close_dues_checkout(uuid), public.settle_dues_checkout(uuid, text, text, text, integer) to service_role;
revoke all on function public.my_season_dues(uuid), public.season_dues_roster(uuid) from public, anon;
grant execute on function public.my_season_dues(uuid), public.season_dues_roster(uuid) to authenticated;
