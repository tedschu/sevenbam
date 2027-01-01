-- Season dues, part five: refunds and disputes.
--
-- Organizers refund in Stripe. The stripe-webhook function then asks Stripe how a
-- payment stands now and records that here, so late, repeated or out of order
-- messages all end in the same place. A full refund means the fee is owed again.
-- A partial refund or a dispute leaves the person settled, and is shown.

alter table public.dues_checkouts
  add column refunded_cents integer not null default 0 check (refunded_cents between 0 and amount_cents),
  add column disputed boolean not null default false;

-- If nothing else settles this person's dues, a card payment that has not been
-- fully refunded does. Callers hold the season_dues lock.
create function public.restore_card_payment(p_season uuid, p_profile uuid)
returns void language sql security definer set search_path = '' as $$
  insert into public.dues_payments (season_id, profile_id, kind, status, amount_cents, checkout_id)
  select c.season_id, c.profile_id, c.kind, 'paid_card', c.amount_cents, c.id
  from public.dues_checkouts c
  where c.season_id = p_season and c.profile_id = p_profile and c.status = 'paid'
    and c.refunded_cents < c.amount_cents
    and not exists (select from public.dues_payments p
      where p.season_id = p_season and p.profile_id = p_profile and p.undone_at is null)
  order by c.paid_at limit 1
  on conflict (checkout_id) do update set undone_at = null, undone_by = null;
$$;

-- What Stripe says about a payment now. 'unknown' means it is not recorded yet.
create function public.sync_dues_charge(p_account text, p_payment_intent text, p_refunded integer, p_disputed boolean)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_checkout public.dues_checkouts;
begin
  perform 1 from public.season_dues d join public.dues_checkouts c on c.season_id = d.season_id
    where c.stripe_payment_intent = p_payment_intent and c.stripe_account_id = p_account for update of d;
  select * into v_checkout from public.dues_checkouts
    where stripe_payment_intent = p_payment_intent and stripe_account_id = p_account and status = 'paid' for update;
  if not found then return 'unknown'; end if;

  update public.dues_checkouts set refunded_cents = least(p_refunded, amount_cents), disputed = p_disputed
    where id = v_checkout.id;
  if p_refunded >= v_checkout.amount_cents then
    update public.dues_payments set undone_at = now()
      where checkout_id = v_checkout.id and undone_at is null;
  end if;
  -- Covers a second payment taking over, and a refund that failed after all.
  perform public.restore_card_payment(v_checkout.season_id, v_checkout.profile_id);
  return case when p_refunded >= v_checkout.amount_cents then 'refunded' else 'paid' end;
end;
$$;

-- The refund and dispute to show beside someone's status: those of the payment
-- that settles their dues, or of their last refunded one when nothing does.
create function public.dues_card_state(p_season uuid, p_profile uuid, p_payment uuid)
returns table (refunded_cents integer, disputed boolean)
language sql stable security definer set search_path = '' as $$
  select coalesce(max(x.refunded_cents), 0), coalesce(bool_or(x.disputed), false)
  from (
    select c.refunded_cents, c.disputed from public.dues_checkouts c
    where c.season_id = p_season and c.profile_id = p_profile and c.status = 'paid'
      and (c.id = (select checkout_id from public.dues_payments where id = p_payment)
        or p_payment is null and c.refunded_cents = c.amount_cents)
    order by c.paid_at desc limit 1
  ) x;
$$;

-- The functions below gain the two new columns, or stop counting a payment that
-- has been fully refunded. Otherwise unchanged.
drop function public.my_season_dues(uuid);
create function public.my_season_dues(p_league uuid)
returns table (season_id uuid, season_name text, kind text, amount_cents integer, regular_cents integer,
  early_bird_until timestamptz, covers text, status text, payee_name text, can_pay boolean,
  refunded_cents integer, disputed boolean)
language sql stable security definer set search_path = '' as $$
  select s.id, s.name, coalesce(pay.kind, k.kind), coalesce(pay.amount_cents, k.price), d.regular_cents,
    case when pay.id is null and k.kind = 'regular' and now() < d.early_bird_until then d.early_bird_until end,
    d.covers, coalesce(pay.status, 'unpaid'), payee.name,
    pay.id is null and coalesce(account.status = 'ready', false), card.refunded_cents, card.disputed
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
  cross join lateral public.dues_card_state(s.id, me.profile_id, pay.id) card
  left join public.payment_accounts account on account.profile_id = public.active_league_payee(l.id)
  left join public.profiles payee on payee.id = account.profile_id
  where s.league_id = p_league and s.status = 'active' and (pay.id is not null or k.price is not null)
    and me.profile_id is distinct from public.active_league_payee(l.id)
  order by s.name;
$$;

drop function public.season_dues_roster(uuid);
create function public.season_dues_roster(p_season uuid)
returns table (profile_id uuid, name text, kind text, amount_cents integer, status text, paid_twice boolean,
  refunded_cents integer, disputed boolean)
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
          and c.refunded_cents < c.amount_cents and c.id is distinct from pay.checkout_id),
      card.refunded_cents, card.disputed
    from public.profiles p
    left join public.league_members lm on lm.league_id = v_league and lm.profile_id = p.id
    left join public.dues_payments pay
      on pay.season_id = p_season and pay.profile_id = p.id and pay.undone_at is null
    cross join lateral public.dues_card_state(p_season, p.id, pay.id) card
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
    perform public.restore_card_payment(p_season, p_profile);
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

create or replace function public.turn_off_season_dues(p_season uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform public.require_dues_organizer(p_season);
  perform 1 from public.season_dues where season_id = p_season for update;
  if exists (select 1 from public.dues_payments where season_id = p_season and undone_at is null)
    or exists (select 1 from public.dues_checkouts where season_id = p_season and status = 'paid'
      and refunded_cents < amount_cents) then
    raise exception 'Someone has already paid or been waived. Undo or refund those first.';
  end if;
  if exists (select 1 from public.dues_checkouts
    where season_id = p_season and status = 'open' and expires_at > now()) then
    raise exception 'Someone has a payment page open. Try again in 35 minutes.';
  end if;
  delete from public.season_dues where season_id = p_season;
end;
$$;

revoke all on function public.restore_card_payment(uuid, uuid), public.dues_card_state(uuid, uuid, uuid),
  public.sync_dues_charge(text, text, integer, boolean) from public, anon, authenticated;
grant execute on function public.sync_dues_charge(text, text, integer, boolean) to service_role;
revoke all on function public.my_season_dues(uuid), public.season_dues_roster(uuid) from public, anon;
grant execute on function public.my_season_dues(uuid), public.season_dues_roster(uuid) to authenticated;
