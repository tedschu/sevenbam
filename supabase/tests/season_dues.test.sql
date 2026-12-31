-- Season prices, who has paid, cash and waivers.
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
  select pg_temp.mk_user('Payee') payee, pg_temp.mk_user('Helper') helper, pg_temp.mk_user('Regular') reg,
  pg_temp.mk_user('Shares A') share_a, pg_temp.mk_user('Shares B') share_b, pg_temp.mk_user('Sub') sub,
  pg_temp.mk_user('Outsider') outsider, gen_random_uuid() league, gen_random_uuid() season;
grant select on fixture to authenticated;
insert into public.leagues(id,name,created_by,invite_token) select league,'Dues Club',payee,'dues-prices-invite' from fixture;
insert into public.league_members(league_id,profile_id,role,is_regular,is_substitute)
  select league,helper,'organizer',false,false from fixture union all select league,reg,'member',true,false from fixture
  union all select league,share_a,'member',true,false from fixture union all select league,share_b,'member',true,false from fixture
  union all select league,sub,'member',false,true from fixture;
insert into public.seasons(id,league_id,name) select season,league,'Winter' from fixture;
insert into public.shared_registrations(season_id,first_player,second_player) select season,share_a,share_b from fixture;
insert into public.dues_test_leagues select league from fixture;
insert into public.league_payees select league,payee from fixture;
insert into public.payment_accounts(profile_id,stripe_account_id,status) select payee,'acct_prices','action_needed' from fixture;

create function pg_temp.prices(p_season uuid, p_regular int, p_early int, p_until timestamptz) returns text
language sql as $$ select format('select public.set_season_dues(%L,%L,%L,%L,6000,2500,%L)', p_season, p_regular, p_early, p_until, 'Venue') $$;
create function pg_temp.person(p_season uuid, p_profile uuid) returns text
language sql as $$ select concat_ws(' ', kind, amount_cents, status) from public.season_dues_roster(p_season) where profile_id = p_profile $$;
create function pg_temp.expect(p_got text, p_want text) returns void
language plpgsql as $$ begin if p_got is distinct from p_want then raise exception 'got %, wanted %', p_got, p_want; end if; end $$;

set local role authenticated;
do $$ declare f record; who uuid; begin
  select * into f from fixture;
  -- Only organizers, through every door.
  foreach who in array array[f.reg, f.outsider] loop
    perform pg_temp.act_as(who);
    perform pg_temp.refused(format('select * from public.season_dues_settings(%L)', f.season), 'Only an organizer%');
    perform pg_temp.refused(format('select * from public.season_dues_roster(%L)', f.season), 'Only an organizer%');
    perform pg_temp.refused(pg_temp.prices(f.season, 10000, null, null), 'Only an organizer%');
    perform pg_temp.refused(format('select public.turn_off_season_dues(%L)', f.season), 'Only an organizer%');
    perform pg_temp.refused(format('select public.record_season_dues(%L,%L,%L)', f.season, who, 'waived'), 'Only an organizer%');
  end loop;
  perform pg_temp.refused('select * from public.season_dues', 'permission denied%');
  perform pg_temp.refused('select * from public.dues_payments', 'permission denied%');
  perform pg_temp.refused(format('select public.season_dues_price(%L,%L)', f.season, 'regular'), 'permission denied%');
  perform pg_temp.act_as(f.helper);
  if (select is_on from public.season_dues_settings(f.season)) then raise exception 'on by default'; end if;
  perform pg_temp.refused(pg_temp.prices(f.season, 10000, null, null), 'Finish setting up Stripe%');
  perform pg_temp.refused(format('select public.record_season_dues(%L,%L,%L)', f.season, f.reg, 'waived'), 'Dues are not on%');
end $$;
reset role;
update public.payment_accounts set status='ready' where stripe_account_id='acct_prices';

set local role authenticated;
do $$ declare f record; begin
  select * into f from fixture;
  perform pg_temp.act_as(f.helper);
  perform pg_temp.refused(pg_temp.prices(f.season, 499, null, null), '%check constraint%');
  perform pg_temp.refused(pg_temp.prices(f.season, 50001, null, null), '%check constraint%');
  perform pg_temp.refused(pg_temp.prices(f.season, 10000, 10000, now() + interval '1 day'), '%check constraint%');
  perform pg_temp.refused(pg_temp.prices(f.season, 10000, 8500, null), '%check constraint%');
  perform pg_temp.refused(pg_temp.prices(f.season, null, 8500, now() + interval '1 day'), '%check constraint%');
  -- Each person gets the price for their own place.
  execute pg_temp.prices(f.season, 10000, 8500, now() + interval '1 day');
  perform pg_temp.expect(pg_temp.person(f.season, f.reg), 'regular 8500 unpaid');
  perform pg_temp.expect(pg_temp.person(f.season, f.share_a), 'shared 6000 unpaid');
  perform pg_temp.expect(pg_temp.person(f.season, f.share_b), 'shared 6000 unpaid');
  perform pg_temp.expect(pg_temp.person(f.season, f.sub), 'substitute 2500 unpaid');
  perform pg_temp.expect(pg_temp.person(f.season, f.helper), 'no_fee');
  -- A recorded payment keeps the price of that day. Everyone else moves on.
  perform public.record_season_dues(f.season, f.reg, 'paid_directly');
  perform public.record_season_dues(f.season, f.sub, 'waived');
  execute pg_temp.prices(f.season, 10000, 8500, now() - interval '1 day');
  perform pg_temp.expect(pg_temp.person(f.season, f.reg), 'regular 8500 paid_directly');
  perform pg_temp.expect(pg_temp.person(f.season, f.sub), 'substitute 0 waived');
  perform pg_temp.expect(pg_temp.person(f.season, f.payee), 'regular 10000 unpaid');
  perform pg_temp.refused(format('select public.record_season_dues(%L,%L,%L)', f.season, f.reg, 'waived'), 'This person is already marked%');
  perform pg_temp.refused(format('select public.record_season_dues(%L,%L,%L)', f.season, f.helper, 'waived'), 'This person does not owe%');
  perform pg_temp.refused(format('select public.record_season_dues(%L,%L,%L)', f.season, f.outsider, 'waived'), 'This person does not owe%');
  perform pg_temp.refused(format('select public.record_season_dues(%L,%L,%L)', f.season, f.payee, 'paid'), 'Unknown action%');
  perform pg_temp.refused(format('select public.turn_off_season_dues(%L)', f.season), 'Someone has already paid%');
  perform public.record_season_dues(f.season, f.sub, 'undo');
  perform pg_temp.expect(pg_temp.person(f.season, f.sub), 'substitute 2500 unpaid');
  perform pg_temp.refused(format('select public.record_season_dues(%L,%L,%L)', f.season, f.sub, 'undo'), 'There is nothing to undo%');
end $$;
reset role;
do $$ begin
  if (select count(*) from public.dues_payments where undone_at is not null and undone_by = (select helper from fixture)) <> 1
    then raise exception 'undo left no record'; end if;
end $$;

-- Someone who paid and left still shows. Someone who had not paid does not.
delete from public.league_members where profile_id in (select unnest(array[reg,sub]) from fixture);
insert into public.league_sessions(season_id,sequence,date_time,location,canceled_at)
  select season,1,now()-interval '1 day','Hall',now() from fixture;
set local role authenticated;
do $$ declare f record; begin
  select * into f from fixture;
  perform pg_temp.act_as(f.helper);
  perform pg_temp.expect(pg_temp.person(f.season, f.reg), 'regular 8500 paid_directly');
  perform pg_temp.expect(pg_temp.person(f.season, f.sub), null);
  -- A canceled meetup does not start the season.
  execute pg_temp.prices(f.season, 11000, null, null);
end $$;
reset role;
insert into public.league_sessions(season_id,sequence,date_time,location) select season,2,now()-interval '1 hour','Hall' from fixture;
set local role authenticated;
do $$ declare f record; begin
  select * into f from fixture;
  perform pg_temp.act_as(f.helper);
  perform pg_temp.refused(pg_temp.prices(f.season, 12000, null, null), 'Prices can only be changed before%');
  -- Cash can still be recorded after the season starts.
  perform public.record_season_dues(f.season, f.payee, 'paid_directly');
  perform pg_temp.expect(pg_temp.person(f.season, f.payee), 'regular 11000 paid_directly');
end $$;
reset role;
rollback;
