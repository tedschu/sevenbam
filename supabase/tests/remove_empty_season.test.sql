-- An organizer can remove only a genuinely empty season.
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

create temporary table fixture as
  select pg_temp.mk_user('Organizer') as org, pg_temp.mk_user('Pool') as sub,
         pg_temp.mk_user('Regular') as player, pg_temp.mk_user('All roles') as overlap,
         pg_temp.mk_user('Away') as away,
         gen_random_uuid() as league, gen_random_uuid() as season, gen_random_uuid() as meetup;
grant select on fixture to authenticated;

insert into public.leagues(id, name, created_by) select league, 'Roles', org from fixture;
insert into public.league_members(league_id, profile_id)
  select league, unnest(array[sub, player, overlap, away]) from fixture;
insert into public.seasons(id, league_id, name) select season, league, 'Winter' from fixture;
insert into public.league_sessions(id, season_id, sequence, date_time, location)
  select meetup, season, 1, now() + interval '7 days', 'Hall' from fixture;
set local role authenticated;
do $$
declare f fixture%rowtype; third uuid; first_id uuid;
begin
  select * into strict f from fixture;
  perform pg_temp.act_as(f.org);
  insert into public.seasons(league_id,name,status) values(f.league,'Season 1','complete') returning id into first_id;
  update public.seasons set name='Season 2' where id=f.season;
  insert into public.seasons(league_id,name) values(f.league,'Season 3') returning id into third;
  perform pg_temp.act_as(f.player);
  begin
    perform public.remove_empty_season(third,'Season 3',f.season);
    raise exception 'Member removed season';
  exception when raise_exception then
    if sqlerrm not like 'This season is no longer%' then raise; end if;
  end;
  perform pg_temp.act_as(f.org);
  begin
    perform public.remove_empty_season(f.season,'Season 2',third);
    raise exception 'Lost scheduled season';
  exception when raise_exception then
    if sqlerrm not like 'This season has meetups%' then raise; end if;
  end;
  begin
    perform public.create_shared_registration(third,f.player,f.org);
    perform public.remove_empty_season(third,'Season 3',f.season);
    raise exception 'Lost partnership';
  exception when raise_exception then
    if sqlerrm not like 'This season has meetups%' then raise; end if;
  end;
  begin
    perform public.remove_empty_season(third,'Season 3',first_id);
    raise exception 'Stale confirmation accepted';
  exception when raise_exception then
    if sqlerrm not like 'The remaining seasons%' then raise; end if;
  end;
  perform public.remove_empty_season(third,'Season 3',f.season);
  if (select count(*) from public.seasons where league_id=f.league)<>2
    or (select id from public.seasons where league_id=f.league and status='active') is distinct from f.season
    or not exists(select from public.league_sessions where id=f.meetup)
    or not exists(select from public.seasons where id=first_id)
    then raise exception 'Wrong remaining seasons'; end if;
end $$;
reset role;
do $$
declare f fixture%rowtype; third uuid;
begin
  select * into strict f from fixture;
  perform pg_temp.act_as(f.org);
  insert into public.seasons(league_id,name) values(f.league,'Season 3') returning id into third;
  begin
    insert into public.season_dues(season_id,regular_cents) values(third,1000);
    perform public.remove_empty_season(third,'Season 3',f.season);
    raise exception 'Lost dues configuration';
  exception when raise_exception then
    if sqlerrm not like 'This season has dues%' then raise; end if;
  end;
  begin
    insert into public.dues_payments(season_id,profile_id,kind,status,amount_cents,recorded_by,undone_at,undone_by)
      values(third,f.player,'regular','waived',0,f.org,now(),f.org);
    perform public.remove_empty_season(third,'Season 3',f.season);
    raise exception 'Lost payment history';
  exception when raise_exception then
    if sqlerrm not like 'This season has dues%' then raise; end if;
  end;
  -- Dues are off again, but Stripe could still confirm this attempt.
  begin
    insert into public.dues_checkouts(season_id,profile_id,kind,amount_cents,fee_cents,stripe_account_id,status,expires_at)
      values(third,f.player,'regular',1000,50,'acct_test','open',now()-interval '1 hour');
    perform public.remove_empty_season(third,'Season 3',f.season);
    raise exception 'Lost a card payment attempt';
  exception when raise_exception then
    if sqlerrm not like 'This season has dues%' then raise; end if;
  end;
end $$;
rollback;
