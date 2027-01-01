-- The one email about a disputed payment: who gets it, and only once.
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
insert into public.leagues(id,name,created_by,invite_token) select league,'Card Club',payee,'dispute-invite' from fixture;
insert into public.league_members(league_id,profile_id,role,is_regular,is_substitute)
  select league,reg,'member',true,false from fixture union all select league,cash,'member',true,false from fixture
  union all select league,late,'member',true,false from fixture
  union all select league,sub,'member',false,true from fixture;
insert into public.seasons(id,league_id,name) select season,league,'Winter' from fixture;
insert into public.dues_test_leagues select league from fixture;
insert into public.league_payees select league,payee from fixture;
insert into public.payment_accounts(profile_id,stripe_account_id,status) select payee,'acct_pay','ready' from fixture;
insert into public.season_dues(season_id,regular_cents,covers)
  select season,10000,'Venue' from fixture;

create function pg_temp.pay(p_profile uuid, p_intent text) returns void language plpgsql as $$
declare v record; begin
  select * into v from public.begin_dues_checkout((select season from fixture), p_profile);
  perform public.settle_dues_checkout(v.checkout, 'acct_pay', 'cs_'||p_intent, p_intent, v.amount_cents);
end $$;
create function pg_temp.sync(p_intent text, p_refunded int, p_disputed boolean default false) returns text language sql as $$
  select public.sync_dues_charge('acct_pay', p_intent, p_refunded, p_disputed) $$;
create function pg_temp.claim(p_account text default 'acct_pay') returns text language sql as $$
  select concat_ws(' ', email = (select u.email from auth.users u, fixture f where u.id = f.payee), player_name, league_name,
    league_id = (select league from fixture), amount_cents) from public.claim_dispute_email(p_account, 'pi_reg') $$;

do $$ declare f record; begin
  select * into f from fixture;
  perform pg_temp.pay(f.reg, 'pi_reg');
  perform pg_temp.expect(pg_temp.claim(), null);

  perform pg_temp.sync('pi_reg', 0, true);
  perform pg_temp.expect(pg_temp.claim('acct_other'), null);
  perform pg_temp.expect(pg_temp.claim(), 't Regular Card Club t 10000');
  perform pg_temp.expect(pg_temp.claim(), null);

  -- It did not go out, so it can be tried again, but not once the dispute is over.
  perform public.release_dispute_email((select id from public.dues_checkouts where stripe_payment_intent = 'pi_reg'));
  perform pg_temp.sync('pi_reg', 0, false);
  perform pg_temp.expect(pg_temp.claim(), null);
  perform pg_temp.sync('pi_reg', 0, true);
  perform pg_temp.expect(pg_temp.claim(), 't Regular Card Club t 10000');
end $$;

set local role authenticated;
select pg_temp.refused('select * from public.claim_dispute_email(''a'',''b'')', 'permission denied%');
select pg_temp.refused('select public.release_dispute_email(gen_random_uuid())', 'permission denied%');
reset role;
rollback;
