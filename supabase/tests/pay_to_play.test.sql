-- Unpaid players are kept out of tables and substitute seats until their dues are settled.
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
  select pg_temp.mk_user('Payee') payee, pg_temp.mk_user('Card') card, pg_temp.mk_user('Cash') cash,
  pg_temp.mk_user('Owes') owes, pg_temp.mk_user('Sub') sub, pg_temp.mk_user('Outsider') outsider,
  gen_random_uuid() league, gen_random_uuid() season, gen_random_uuid() meetup;
create function pg_temp.seated() returns text language sql security definer as $$
  select string_agg(p.name, ' ' order by p.name) from public.match_players mp
  join public.matches m on m.id = mp.match_id join public.profiles p on p.id = mp.player_id
  where m.session_id = (select meetup from pg_temp.fixture) $$;
create function pg_temp.unpaid() returns text language sql as $$
  select string_agg(name || case when would_play then '+' else '' end, ' ' order by name)
  from public.season_unpaid_players((select season from pg_temp.fixture)) $$;

grant select on fixture to authenticated;
insert into public.leagues(id,name,created_by,invite_token) select league,'Paid Club',payee,'pay-to-play' from fixture;
insert into public.league_members(league_id,profile_id,role,is_regular,is_substitute)
  select league,card,'member',true,false from fixture union all select league,cash,'member',true,false from fixture
  union all select league,owes,'member',true,false from fixture
  union all select league,sub,'member',false,true from fixture;
update public.league_members set is_regular = true where profile_id = (select payee from fixture);
insert into public.seasons(id,league_id,name) select season,league,'Winter' from fixture;
insert into public.league_sessions(id,season_id,sequence,date_time,location)
  select meetup,season,1,now()+interval '2 days','Hall' from fixture;
insert into public.league_payees select league,payee from fixture;
insert into public.payment_accounts(profile_id,stripe_account_id,status) select payee,'acct_play','ready' from fixture;

-- No dues, so everyone plays and nobody is listed.
set local role authenticated;
do $$ declare f record; begin
  select * into f from fixture;
  perform pg_temp.act_as(f.payee);
  perform pg_temp.expect(pg_temp.unpaid(), null);
  perform public.draw_session_with_rule(f.meetup, 'balanced');
  perform pg_temp.expect(pg_temp.seated(), 'Card Cash Owes Payee');
end $$;
reset role;

insert into public.season_dues(season_id,regular_cents,substitute_cents) select season,5000,2000 from fixture;
-- Prices outside a test league change nothing.
do $$ begin
  if sevenbam_private.owes_dues((select meetup from fixture), (select owes from fixture)) then raise exception 'not a test league'; end if;
end $$;
insert into public.dues_test_leagues select league from fixture;
with paid as (
  insert into public.dues_checkouts(season_id,profile_id,kind,amount_cents,fee_cents,stripe_account_id,stripe_session_id,status,expires_at,paid_at)
  select season,card,'regular',5000,250,'acct_play','cs_play','paid',now(),now() from fixture returning id)
insert into public.dues_payments(season_id,profile_id,kind,status,amount_cents,checkout_id)
  select season,card,'regular','paid_card',5000,paid.id from fixture, paid;

set local role authenticated;
do $$ declare f record; v_before jsonb; v_table uuid; begin
  select * into f from fixture;
  -- Who can see what.
  perform pg_temp.act_as(f.payee);
  perform pg_temp.expect(pg_temp.unpaid(), 'Cash+ Owes+ Sub');
  perform pg_temp.act_as(f.owes);
  perform pg_temp.expect(pg_temp.unpaid(), 'Owes+');
  perform pg_temp.act_as(f.card);
  perform pg_temp.expect(pg_temp.unpaid(), null);
  perform pg_temp.act_as(f.outsider);
  perform pg_temp.expect(pg_temp.unpaid(), null);

  -- Seats drawn before dues were set can still be rearranged.
  perform pg_temp.act_as(f.payee);
  select jsonb_object_agg(m.id, jsonb_build_object('host',m.host_id,'public',m.needs_sub,
    'players',(select jsonb_agg(mp.player_id order by mp.player_id) from public.match_players mp where mp.match_id=m.id)))
    into v_before from public.matches m where m.session_id = f.meetup;
  perform public.save_table_moves(f.meetup, v_before,
    jsonb_build_array(jsonb_build_array(f.card, f.owes), jsonb_build_array(f.cash, f.payee)));
  perform pg_temp.expect(pg_temp.seated(), 'Card Cash Owes Payee');
  -- The allowance ends with the move.
  perform pg_temp.refused(format('select public.set_session_seating(%L,%L)', f.meetup,
    jsonb_build_array(jsonb_build_array(f.card, f.owes))), 'This player has not paid%');

  -- A redraw leaves out everyone who owes. The organizer who is paid does not owe.
  perform public.draw_session_with_rule(f.meetup, 'balanced');
  perform pg_temp.expect(pg_temp.seated(), 'Card Payee');

  -- Cash and waivers let people in.
  perform public.record_season_dues(f.season, f.cash, 'paid_directly');
  perform public.draw_session_with_rule(f.meetup, 'balanced');
  perform pg_temp.expect(pg_temp.seated(), 'Card Cash Payee');
  perform pg_temp.expect(pg_temp.unpaid(), 'Owes+ Sub');

  -- An unpaid substitute can say they are free, but not claim or be given a seat.
  select id into v_table from public.matches where session_id = f.meetup;
  perform public.change_sub_pool(f.meetup, 'post', v_table);
  perform pg_temp.act_as(f.sub);
  perform public.change_sub_pool(f.meetup, 'available');
  perform pg_temp.refused(format('select public.change_sub_pool(%L,%L,%L)', f.meetup, 'claim', v_table), 'Pay your season dues%');
  perform pg_temp.act_as(f.payee);
  perform pg_temp.refused(format('select public.change_sub_pool(%L,%L,%L,%L)', f.meetup, 'assign', v_table, f.sub), 'This player has not paid%');
  perform public.record_season_dues(f.season, f.sub, 'waived');
  perform pg_temp.act_as(f.sub);
  perform public.change_sub_pool(f.meetup, 'claim', v_table);
  perform pg_temp.expect(pg_temp.seated(), 'Card Cash Payee Sub');
  -- Undoing the waiver drops the substitute at the next draw.
  perform pg_temp.act_as(f.payee);
  perform public.record_season_dues(f.season, f.sub, 'undo');
  perform public.draw_session_with_rule(f.meetup, 'balanced');
  perform pg_temp.expect(pg_temp.seated(), 'Card Cash Payee');

  -- Publicly offered seats: a member who owes is refused, an outsider owes nothing.
  perform public.open_session_to_subs(f.meetup, true);
  select id into v_table from public.matches where session_id = f.meetup;
  perform pg_temp.act_as(f.owes);
  perform pg_temp.refused(format('select public.join_substitute_match(%L)', v_table), 'Pay your season dues%');
  perform pg_temp.refused(format('insert into public.match_players(match_id,player_id) values (%L,%L)', v_table, f.owes), 'Pay your season dues%');
  perform pg_temp.act_as(f.outsider);
  perform public.join_substitute_match(v_table);
  perform pg_temp.expect(pg_temp.seated(), 'Card Cash Outsider Payee');

  -- Nobody left who has paid.
  perform pg_temp.refused(format('select sevenbam_private.owes_dues(%L,%L)', f.meetup, f.owes), 'permission denied%');
end $$;
reset role;
update public.league_members set is_regular = false, is_substitute = true where profile_id in (select payee from fixture union select card from fixture union select cash from fixture);
delete from public.matches where session_id = (select meetup from fixture);
set local role authenticated;
do $$ declare f record; begin
  select * into f from fixture;
  perform pg_temp.act_as(f.payee);
  perform pg_temp.refused(format('select public.draw_session_with_rule(%L,%L)', f.meetup, 'balanced'), 'Nobody who can make%');
end $$;
reset role;
-- A finished season asks for nothing.
update public.seasons set status = 'complete' where id = (select season from fixture);
do $$ begin
  if sevenbam_private.owes_dues((select meetup from fixture), (select owes from fixture)) then raise exception 'finished season'; end if;
end $$;
rollback;
