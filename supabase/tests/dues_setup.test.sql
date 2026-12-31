-- Who can see and set up season dues.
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

create temporary table fixture as
  select pg_temp.mk_user('First') org_a, pg_temp.mk_user('Second') org_b,
  pg_temp.mk_user('Member') member, pg_temp.mk_user('Outsider') outsider,
  gen_random_uuid() league, gen_random_uuid() hidden;
grant select on fixture to authenticated, service_role;
insert into public.leagues(id,name,created_by,invite_token)
  select league,'Dues Club',org_a,'dues-club-invite' from fixture
  union all select hidden,'Other Club',org_a,'other-club-invite' from fixture;
insert into public.league_members(league_id,profile_id,role)
  select league,org_b,'organizer' from fixture union all select league,member,'member' from fixture;
insert into public.dues_test_leagues select league from fixture;

-- Members and outsiders see nothing and can claim nothing.
set local role authenticated;
do $$ declare f record; who uuid; begin
  select * into f from fixture;
  foreach who in array array[f.member, f.outsider] loop
    perform pg_temp.act_as(who);
    if exists (select 1 from public.league_dues_setup(f.league)) then raise exception 'dues shown to a non-organizer'; end if;
    perform pg_temp.refused(format('select public.claim_league_dues(%L)', f.league), 'Only a league organizer%');
  end loop;
  perform pg_temp.act_as(f.org_a);
  -- A league that is not switched on stays hidden from its own organizer.
  if exists (select 1 from public.league_dues_setup(f.hidden)) then raise exception 'dues shown while off'; end if;
  perform pg_temp.refused(format('select public.claim_league_dues(%L)', f.hidden), 'Dues are not available%');
  if (select status from public.league_dues_setup(f.league)) <> 'not_started' then raise exception 'wrong first state'; end if;
  -- The tables and the internal helper are closed to the app.
  perform pg_temp.refused('select * from public.payment_accounts', 'permission denied%');
  perform pg_temp.refused('select * from public.league_payees', 'permission denied%');
  perform pg_temp.refused('select * from public.dues_test_leagues', 'permission denied%');
  perform pg_temp.refused(format('select public.active_league_payee(%L)', f.league), 'permission denied%');
  -- An abandoned start does not lock the other organizer out.
  perform public.claim_league_dues(f.league);
  perform pg_temp.act_as(f.org_b);
  perform public.claim_league_dues(f.league);
  perform pg_temp.act_as(f.org_a);
  perform public.claim_league_dues(f.league);
end $$;
reset role;

-- The server records the account, as the payments-setup function does.
set local role service_role;
insert into public.payment_accounts(profile_id,stripe_account_id,status)
  select org_a,'acct_first','reviewing' from fixture;
reset role;

set local role authenticated;
do $$ declare f record; s record; begin
  select * into f from fixture;
  perform pg_temp.act_as(f.org_a);
  select * into s from public.league_dues_setup(f.league);
  if s.status <> 'reviewing' or not s.is_payee then raise exception 'payee state wrong'; end if;
  perform pg_temp.act_as(f.org_b);
  select * into s from public.league_dues_setup(f.league);
  if s.is_payee or s.payee_name <> 'First' then raise exception 'other organizer state wrong'; end if;
  perform pg_temp.refused(format('select public.claim_league_dues(%L)', f.league), 'Another organizer%');
end $$;
reset role;

-- Stepping down ends it, and another organizer can then take over.
update public.league_members set role='member'
  where (league_id,profile_id) = (select league,org_a from fixture);
set local role authenticated;
do $$ declare f record; begin
  select * into f from fixture;
  perform pg_temp.act_as(f.org_b);
  if (select status from public.league_dues_setup(f.league)) <> 'not_started' then raise exception 'former organizer still paid'; end if;
  perform public.claim_league_dues(f.league);
end $$;
reset role;

update public.leagues set archived_at=now() where id=(select league from fixture);
set local role authenticated;
do $$ declare f record; begin
  select * into f from fixture;
  perform pg_temp.act_as(f.org_b);
  perform pg_temp.refused(format('select public.claim_league_dues(%L)', f.league), 'This league is archived%');
end $$;
reset role;
rollback;
