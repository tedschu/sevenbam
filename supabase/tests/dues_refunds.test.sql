-- Refunds and disputes: who still counts as paid, and what each person sees.
\set ON_ERROR_STOP on
begin;

create function pg_temp.mk_user(p_name text) returns uuid
language plpgsql as $$
declare
  v_id uuid := gen_random_uuid();
begin
  insert into auth.users (
    instance_id, id, aud, role, email, encrypted_password,
    email_confirmed_at, created_at, updated_at,
    raw_app_meta_data, raw_user_meta_data,
    confirmation_token, recovery_token, email_change,
    email_change_token_new, email_change_token_current, reauthentication_token
  ) values (
    '00000000-0000-0000-0000-000000000000', v_id, 'authenticated', 'authenticated',
    p_name || '.' || replace(v_id::text, '-', '') || '@test.local', '',
    now(), now(), now(), '{"provider":"email","providers":["email"]}',
    jsonb_build_object('full_name', p_name),
    '', '', '', '', '', ''
  );
  return v_id;
end $$;
create function pg_temp.act_as(p_profile uuid) returns void
language plpgsql as $$
begin
  perform set_config('request.jwt.claims', jsonb_build_object('sub', p_profile)::text, true);
end $$;
create function pg_temp.refused(p_sql text, p_why text) returns void
language plpgsql as $$
begin
  begin
    execute p_sql;
  exception when others then
    if sqlerrm not like p_why then raise exception 'wrong refusal: %', sqlerrm; end if;
    return;
  end;
  raise exception 'accepted: %', p_sql;
end $$;
create function pg_temp.expect(p_got text, p_want text) returns void
language plpgsql as $$ begin if p_got is distinct from p_want then raise exception 'got %, wanted %', p_got, p_want; end if; end $$;

create temporary table fixture as
  select pg_temp.mk_user('Payee') payee, pg_temp.mk_user('Regular') reg, pg_temp.mk_user('Cash') cash, pg_temp.mk_user('Late') late,
  pg_temp.mk_user('Sub') sub, pg_temp.mk_user('Outsider') outsider,
  gen_random_uuid() league, gen_random_uuid() season;
create temporary table tries (label text primary key, id uuid);
grant select on fixture to authenticated, service_role;
grant all on tries to service_role;
insert into public.leagues(id,name,created_by,invite_token) select league,'Card Club',payee,'refund-invite' from fixture;
insert into public.league_members(league_id,profile_id,role,is_regular,is_substitute)
  select league,reg,'member',true,false from fixture union all select league,cash,'member',true,false from fixture
  union all select league,late,'member',true,false from fixture
  union all select league,sub,'member',false,true from fixture;
insert into public.seasons(id,league_id,name) select season,league,'Winter' from fixture;
insert into public.dues_test_leagues select league from fixture;
insert into public.league_payees select league,payee from fixture;
insert into public.payment_accounts(profile_id,stripe_account_id,status) select payee,'acct_pay','ready' from fixture;
insert into public.season_dues(season_id,regular_cents,early_bird_cents,early_bird_until,covers)
  select season,10000,8510,now()+interval '1 day','Venue' from fixture;

create function pg_temp.begin_as(p_profile uuid) returns text language sql as $$
  select concat_ws(' ', b.outcome, b.kind, b.amount_cents, b.fee_cents, b.session, b.matches)
  from public.begin_dues_checkout((select season from fixture), p_profile) b $$;
create function pg_temp.pay(p_profile uuid, p_intent text) returns void language plpgsql as $$
declare v record; begin
  select * into v from public.begin_dues_checkout((select season from fixture), p_profile);
  perform public.settle_dues_checkout(v.checkout, 'acct_pay', 'cs_'||p_intent, p_intent, v.amount_cents);
end $$;
create function pg_temp.sync(p_intent text, p_refunded int, p_disputed boolean default false) returns text language sql as $$
  select public.sync_dues_charge('acct_pay', p_intent, p_refunded, p_disputed) $$;
create function pg_temp.roster(p_profile uuid) returns text language sql as $$
  select concat_ws(' ', status, paid_twice, refunded_cents, disputed)
  from public.season_dues_roster((select season from fixture)) where profile_id = p_profile $$;
create function pg_temp.mine() returns text language sql as $$
  select concat_ws(' ', status, can_pay, refunded_cents, disputed) from public.my_season_dues((select league from fixture)) $$;
update public.season_dues set early_bird_cents = null, early_bird_until = null;
insert into public.league_sessions(season_id, sequence, date_time, location) select season, 1, now() + interval '2 days', 'Library' from fixture;
create function pg_temp.owes(p_profile uuid) returns boolean language sql as $$
  select sevenbam_private.owes_dues((select id from public.league_sessions where season_id = (select season from fixture)), p_profile) $$;

do $$ declare f record; begin
  select * into f from fixture;
  perform pg_temp.pay(f.reg, 'pi_reg');
  perform pg_temp.expect(pg_temp.sync('pi_nobody', 100), 'unknown');
  perform pg_temp.expect(public.sync_dues_charge('acct_other', 'pi_reg', 10000, false), 'unknown');

  -- Part of it back: still paid, and the amount shows.
  perform pg_temp.expect(pg_temp.sync('pi_reg', 2500), 'paid');
  perform pg_temp.act_as(f.payee);
  perform pg_temp.expect(pg_temp.roster(f.reg), 'paid_card f 2500 f');
  if pg_temp.owes(f.reg) then raise exception 'a partial refund locked someone out'; end if;

  -- A dispute shows, leaves them able to play, and clears if it is won.
  perform pg_temp.expect(pg_temp.sync('pi_reg', 2500, true), 'paid');
  perform pg_temp.expect(pg_temp.roster(f.reg), 'paid_card f 2500 t');
  if pg_temp.owes(f.reg) then raise exception 'a dispute locked someone out'; end if;
  perform pg_temp.sync('pi_reg', 2500, false);
  perform pg_temp.expect(pg_temp.roster(f.reg), 'paid_card f 2500 f');

  -- All of it back, told twice: they owe again and can pay again.
  perform pg_temp.expect(pg_temp.sync('pi_reg', 10000), 'refunded');
  perform pg_temp.expect(pg_temp.sync('pi_reg', 10000), 'refunded');
  perform pg_temp.expect(pg_temp.roster(f.reg), 'unpaid f 10000 f');
  if not pg_temp.owes(f.reg) then raise exception 'a refunded player can still play'; end if;
  perform pg_temp.act_as(f.reg);
  perform pg_temp.expect(pg_temp.mine(), 'unpaid t 10000 f');

  -- The refund bounced, so the payment counts again.
  perform pg_temp.expect(pg_temp.sync('pi_reg', 0), 'paid');
  perform pg_temp.expect(pg_temp.mine(), 'paid_card f 0 f');

  -- Refunded, then paid again with a new card payment.
  perform pg_temp.sync('pi_reg', 10000);
  perform pg_temp.pay(f.reg, 'pi_again');
  perform pg_temp.expect(pg_temp.mine(), 'paid_card f 0 f');
  perform pg_temp.act_as(f.payee);
  perform pg_temp.expect(pg_temp.roster(f.reg), 'paid_card f 0 f');
  perform pg_temp.sync('pi_again', 10000);

  -- Refunded, then waived. Undoing that leaves them unpaid, not paid by card.
  perform public.record_season_dues(f.season, f.reg, 'waived');
  if pg_temp.owes(f.reg) then raise exception 'a waived player was locked out'; end if;
  perform public.record_season_dues(f.season, f.reg, 'undo');
  perform pg_temp.expect(pg_temp.roster(f.reg), 'unpaid f 10000 f');
end $$;

-- Paid twice: refunding the one that counts leaves the other standing.
do $$ declare f record; v_first uuid; begin
  select * into f from fixture;
  perform pg_temp.act_as(f.payee);
  select b.checkout into v_first from public.begin_dues_checkout(f.season, f.cash) b;
  perform public.close_dues_checkout(v_first);
  perform pg_temp.pay(f.cash, 'pi_c2');
  perform pg_temp.expect(public.settle_dues_checkout(v_first, 'acct_pay', 'cs_c1', 'pi_c1', 10000), 'paid_twice');
  perform pg_temp.expect(pg_temp.roster(f.cash), 'paid_card t 0 f');
  perform pg_temp.sync('pi_c2', 10000);
  perform pg_temp.expect(pg_temp.roster(f.cash), 'paid_card f 0 f');
  perform pg_temp.refused(format('select public.turn_off_season_dues(%L)', f.season), 'Someone has already paid%');
  perform pg_temp.sync('pi_c1', 10000);
  perform pg_temp.expect(pg_temp.roster(f.cash), 'unpaid f 10000 f');
  -- The record of refunded payments outlives any attempt to delete the league.
  perform pg_temp.refused(format('select public.delete_league(%L)', f.league), 'Someone has paid dues by card%');
  perform public.turn_off_season_dues(f.season);
end $$;

-- Only the server can say a payment was refunded.
set local role authenticated;
do $$ begin
  perform pg_temp.refused('select public.sync_dues_charge(''a'',''b'',1,false)', 'permission denied%');
  perform pg_temp.refused('select public.restore_card_payment(gen_random_uuid(),gen_random_uuid())', 'permission denied%');
  perform pg_temp.refused('select * from public.dues_card_state(gen_random_uuid(),gen_random_uuid(),null)', 'permission denied%');
end $$;
reset role;
rollback;
