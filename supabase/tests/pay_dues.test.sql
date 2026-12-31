-- Paying dues by card: attempts, confirmation, repeats and paying twice.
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
insert into public.leagues(id,name,created_by,invite_token) select league,'Card Club',payee,'pay-dues-invite' from fixture;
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
create function pg_temp.mine() returns text language sql as $$
  select concat_ws(' ', kind, amount_cents, status, can_pay) from public.my_season_dues((select league from fixture)) $$;
create function pg_temp.settle(p_id uuid, p_account text, p_session text, p_amount int) returns text language sql as $$
  select format('select public.settle_dues_checkout(%L,%L,%L,%L,%L)', p_id, p_account, p_session, 'pi_1', p_amount) $$;

-- The organizer who receives the money has no dues to pay by card. Another
-- organizer who plays still does.
set local role authenticated;
do $$ begin
  perform pg_temp.act_as((select payee from fixture));
  perform pg_temp.expect(pg_temp.mine(), null);
end $$;
reset role;
set local role service_role;
do $$ begin perform pg_temp.expect(pg_temp.begin_as((select payee from fixture)), 'not_available'); end $$;
reset role;
update public.league_members set role = 'organizer' where profile_id = (select late from fixture);
set local role service_role;
do $$ begin perform pg_temp.expect(pg_temp.begin_as((select late from fixture)), 'pay regular 8510 426 t'); end $$;
reset role;
update public.league_members set role = 'member' where profile_id = (select late from fixture);
delete from public.dues_checkouts;

-- Players see only their own dues, and cannot reach anything that moves money.
set local role authenticated;
do $$ declare f record; begin
  select * into f from fixture;
  perform pg_temp.act_as(f.reg);
  perform pg_temp.expect(pg_temp.mine(), 'regular 8510 unpaid t');
  perform pg_temp.act_as(f.sub);
  perform pg_temp.expect(pg_temp.mine(), null);
  perform pg_temp.act_as(f.outsider);
  perform pg_temp.expect(pg_temp.mine(), null);
  perform pg_temp.act_as(f.reg);
  perform pg_temp.refused('select * from public.dues_checkouts', 'permission denied%');
  perform pg_temp.refused(format('select * from public.begin_dues_checkout(%L,%L)', f.season, f.reg), 'permission denied%');
  perform pg_temp.refused(pg_temp.settle(gen_random_uuid(), 'acct_pay', 'cs_1', 8510), 'permission denied%');
  perform pg_temp.refused(format('select public.save_dues_checkout(%L,%L)', f.season, 'x'), 'permission denied%');
  perform pg_temp.refused(format('select public.close_dues_checkout(%L)', f.season), 'permission denied%');
end $$;
reset role;

set local role service_role;
do $$ declare f record; v_id uuid; begin
  select * into f from fixture;
  -- The price and our 5% are worked out here, rounded to a whole cent.
  perform pg_temp.expect(pg_temp.begin_as(f.reg), 'pay regular 8510 426 t');
  perform pg_temp.expect(pg_temp.begin_as(f.sub), 'not_available');
  perform pg_temp.expect(pg_temp.begin_as(f.outsider), 'not_available');
  -- A second tap finds the same attempt.
  select b.checkout into v_id from public.begin_dues_checkout(f.season, f.reg) b;
  perform public.save_dues_checkout(v_id, 'cs_reg');
  perform pg_temp.expect(pg_temp.begin_as(f.reg), 'pay regular 8510 426 cs_reg t');
  insert into tries values ('reg', v_id);
  select b.checkout into v_id from public.begin_dues_checkout(f.season, f.cash) b;
  perform public.save_dues_checkout(v_id, 'cs_cash');
  insert into tries values ('cash', v_id);
  if (select count(distinct id) from tries) <> 2 then raise exception 'attempts were shared'; end if;
end $$;
reset role;

-- An organizer cannot switch dues off under an open payment page.
set local role authenticated;
do $$ declare f record; begin
  select * into f from fixture;
  perform pg_temp.act_as(f.payee);
  perform pg_temp.refused(format('select public.turn_off_season_dues(%L)', f.season), 'Someone has a payment page open%');
end $$;
reset role;

-- The early price ends while the page is open.
update public.season_dues set early_bird_until = now() - interval '1 minute';
set local role service_role;
do $$ declare f record; v_old uuid; v_new uuid; begin
  select * into f from fixture;
  select id into v_old from tries where label = 'reg';
  perform pg_temp.expect(pg_temp.begin_as(f.reg), 'pay regular 8510 426 cs_reg f');
  perform public.close_dues_checkout(v_old);
  perform pg_temp.expect(pg_temp.begin_as(f.reg), 'pay regular 10000 500 t');
  select b.checkout into v_new from public.begin_dues_checkout(f.season, f.reg) b;

  -- The message must match the attempt on every point.
  perform pg_temp.refused(pg_temp.settle(v_new, 'acct_other', 'cs_new', 10000), 'This payment does not match%');
  perform pg_temp.refused(pg_temp.settle(v_new, null, 'cs_new', 10000), 'This payment does not match%');
  perform pg_temp.refused(pg_temp.settle(v_new, 'acct_pay', 'cs_new', 9999), 'This payment does not match%');
  perform public.save_dues_checkout(v_new, 'cs_new');
  perform pg_temp.refused(pg_temp.settle(v_new, 'acct_pay', 'cs_reg', 10000), 'This payment does not match%');
  perform pg_temp.expect(public.settle_dues_checkout(gen_random_uuid(), 'acct_pay', 'cs_x', 'pi_x', 10000), 'unknown');

  perform pg_temp.expect(public.settle_dues_checkout(v_new, 'acct_pay', 'cs_new', 'pi_1', 10000), 'paid');
  perform pg_temp.expect(public.settle_dues_checkout(v_new, 'acct_pay', 'cs_new', 'pi_1', 10000), 'repeat');
  perform pg_temp.expect(pg_temp.begin_as(f.reg), 'already_paid');
end $$;
reset role;
do $$ begin
  if (select count(*) from public.dues_payments where status = 'paid_card') <> 1 then raise exception 'a repeat was recorded'; end if;
end $$;

-- Cash is recorded while a payment page is open, and then the card goes through.
set local role authenticated;
do $$ declare f record; begin
  select * into f from fixture;
  perform pg_temp.act_as(f.reg);
  perform pg_temp.expect(pg_temp.mine(), 'regular 10000 paid_card f');
  perform pg_temp.act_as(f.payee);
  perform public.record_season_dues(f.season, f.cash, 'paid_directly');
end $$;
reset role;
set local role service_role;
do $$ begin
  perform pg_temp.expect(public.settle_dues_checkout((select id from tries where label = 'cash'), 'acct_pay', 'cs_cash', 'pi_2', 8510), 'paid_twice');
end $$;
reset role;
set local role authenticated;
do $$ declare f record; begin
  select * into f from fixture;
  perform pg_temp.act_as(f.payee);
  perform pg_temp.expect((select concat_ws(' ', status, paid_twice) from public.season_dues_roster(f.season) where profile_id = f.cash), 'paid_directly t');
  perform pg_temp.expect((select concat_ws(' ', status, paid_twice) from public.season_dues_roster(f.season) where profile_id = f.reg), 'paid_card f');
  -- Taking back the cash mark leaves the card payment, not an unpaid player.
  perform public.record_season_dues(f.season, f.cash, 'undo');
  perform pg_temp.expect((select concat_ws(' ', status, amount_cents, paid_twice) from public.season_dues_roster(f.season) where profile_id = f.cash), 'paid_card 8510 f');
  perform pg_temp.refused(format('select public.record_season_dues(%L,%L,%L)', f.season, f.reg, 'undo'), 'A card payment can only be refunded%');
  perform pg_temp.refused(format('select public.record_season_dues(%L,%L,%L)', f.season, f.reg, 'waived'), 'This person is already marked%');
  perform pg_temp.refused(format('select public.turn_off_season_dues(%L)', f.season), 'Someone has already paid%');
  -- Card payment records outlive any attempt to delete the league.
  perform pg_temp.refused(format('select public.delete_league(%L)', f.league), 'Someone has paid dues by card%');
end $$;
reset role;

-- No new payments once Stripe pauses the account or the season ends.
update public.payment_accounts set status = 'action_needed';
set local role authenticated;
do $$ begin
  perform pg_temp.act_as((select late from fixture));
  perform pg_temp.expect(pg_temp.mine(), 'regular 10000 unpaid f');
end $$;
reset role;
set local role service_role;
do $$ begin perform pg_temp.expect(pg_temp.begin_as((select late from fixture)), 'not_available'); end $$;
reset role;
update public.payment_accounts set status = 'ready';
update public.seasons set status = 'complete' where id = (select season from fixture);
set local role service_role;
do $$ begin perform pg_temp.expect(pg_temp.begin_as((select late from fixture)), 'not_available'); end $$;
reset role;
rollback;
