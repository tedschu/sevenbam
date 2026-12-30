-- Membership, attendance and automatic seating under authenticated RLS.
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
  select pg_temp.mk_user('Organizer') org, pg_temp.mk_user('Remove me') victim,
  pg_temp.mk_user('Keep me') member, pg_temp.mk_user('Outsider') outsider,
  gen_random_uuid() league, gen_random_uuid() season,
  gen_random_uuid() meetup, gen_random_uuid() past;
grant select on fixture to authenticated;
insert into public.leagues(id,name,created_by,invite_token)
  select league,'Test Club',org,'test-club-invite' from fixture;
insert into public.league_members(league_id,profile_id)
  select league,unnest(array[victim,member]) from fixture;
set local role authenticated;
select pg_temp.act_as(outsider) from fixture;
do $$ begin
  perform public.send_league_interest((select league from fixture),'private');
  raise exception 'private listing accepted';
exception when raise_exception then
  if sqlerrm='private listing accepted' then raise; end if;
end $$;
reset role;
update public.leagues set is_public=true,max_members=3 where id=(select league from fixture);
set local role authenticated;
select pg_temp.act_as(outsider) from fixture;
select public.send_league_interest(league,'Can I join next season?') from fixture;
create temp table inquiry as select id from public.league_interest_notes() where sent;
do $$ begin
  if (select count(*) from inquiry)<>1 or public.is_league_member((select league from fixture))
    then raise exception 'unexpected membership or note'; end if;
  begin
    perform public.send_league_interest((select league from fixture),'duplicate');
    raise exception 'duplicate accepted';
  exception when unique_violation then null; end;
end $$;
select pg_temp.act_as(member) from fixture;
do $$ begin
  if exists(select from public.league_interest_notes()) then raise exception 'private note leaked'; end if;
  begin
    perform public.reply_league_interest((select id from inquiry),'no');
    raise exception 'unauthorized reply';
  exception when raise_exception then if sqlerrm='unauthorized reply' then raise; end if; end;
  begin
    perform public.dismiss_league_interest((select id from inquiry));
    raise exception 'unauthorized dismissal';
  exception when raise_exception then if sqlerrm='unauthorized dismissal' then raise; end if; end;
end $$;
-- The author cannot dismiss either. Withdrawing is their way to remove a note.
select pg_temp.act_as(outsider) from fixture;
do $$ begin
  perform public.dismiss_league_interest((select id from inquiry));
  raise exception 'author dismissed a note';
exception when raise_exception then
  if sqlerrm='author dismissed a note' then raise; end if;
end $$;
select pg_temp.act_as(org) from fixture;
select public.reply_league_interest(id,'Yes, in March.') from public.league_interest_notes() where not sent;
select pg_temp.act_as(outsider) from fixture;
do $$ begin
  if not exists(select from public.league_interest_notes() where reply='Yes, in March.') then raise exception 'missing reply'; end if;
end $$;
-- Dismissing hides the note from every organizer and leaves the player's copy alone.
reset role;
update public.league_members set role='organizer'
  where league_id=(select league from fixture) and profile_id=(select member from fixture);
set local role authenticated;
select pg_temp.act_as(org) from fixture;
select public.dismiss_league_interest(id) from inquiry;
do $$ begin
  if exists(select from public.league_interest_notes()) then raise exception 'dismissed note still listed'; end if;
end $$;
select pg_temp.act_as(member) from fixture;
do $$ begin
  if exists(select from public.league_interest_notes()) then raise exception 'co-organizer still sees dismissed note'; end if;
end $$;
select pg_temp.act_as(outsider) from fixture;
do $$ begin
  if not exists(select from public.league_interest_notes() where sent and reply='Yes, in March.')
    then raise exception 'player lost a dismissed note'; end if;
end $$;
select public.withdraw_league_interest(id) from inquiry;
select public.send_league_interest(league,'Another question') from fixture;
reset role;
update public.leagues set max_members=null where id=(select league from fixture);
insert into public.league_members(league_id,profile_id) select league,outsider from fixture;
do $$ begin if exists(select from public.league_interest where league_id=(select league from fixture))
 then raise exception 'note remained after join'; end if; end $$;
rollback;
