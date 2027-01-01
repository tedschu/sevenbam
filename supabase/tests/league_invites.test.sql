-- Invites by email: who can send, who sees them, and what stays private.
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
create function pg_temp.act_as(p uuid) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', p, 'role', 'authenticated')::text, true),
    set_config('request.jwt.claim.sub', p::text, true); $$;
create function pg_temp.refused(p_sql text, p_like text) returns void language plpgsql as $$
begin
  execute p_sql;
  raise exception 'allowed: %', p_sql;
exception when others then
  if sqlerrm not like p_like then raise exception 'expected % got % from %', p_like, sqlerrm, p_sql; end if;
end $$;
create function pg_temp.expect(p_got anyelement, p_want anyelement) returns void language plpgsql as $$
begin if p_got is distinct from p_want then raise exception 'expected % got %', p_want, p_got; end if; end $$;
create function pg_temp.mail(p uuid) returns text language sql as $$ select email::text from auth.users where id = p $$;

create temp table f as select pg_temp.mk_user('org') org, pg_temp.mk_user('ann') ann, pg_temp.mk_user('bob') bob,
  pg_temp.mk_user('mem') mem, gen_random_uuid() league, gen_random_uuid() other;
grant select on f to authenticated;
insert into public.leagues(id, name, created_by, invite_token) select league, 'Prairie', org, 'invites-a' from f;
insert into public.leagues(id, name, created_by, invite_token) select other, 'Elsewhere', bob, 'invites-b' from f;
insert into public.league_members(league_id, profile_id, role) select league, mem, 'member' from f;

do $$ declare x record; v uuid; w uuid; begin
  select * into x from f;
  -- Only organizers of this league, with a real address, for someone new.
  perform pg_temp.act_as(x.mem);
  perform pg_temp.refused(format('select public.invite_to_league(%L,%L)', x.league, 'a@b.co'), 'Only an organizer%');
  perform pg_temp.act_as(x.bob);
  perform pg_temp.refused(format('select public.invite_to_league(%L,%L)', x.league, 'a@b.co'), 'Only an organizer%');
  perform pg_temp.act_as(x.org);
  perform pg_temp.refused(format('select public.invite_to_league(%L,%L)', x.league, 'nope'), 'Enter a valid%');
  perform pg_temp.refused(format('select public.invite_to_league(%L,%L)', x.league, pg_temp.mail(x.mem)), 'That person is already%');

  -- Capitals and spaces do not matter. An address with no account looks the same.
  v := public.invite_to_league(x.league, '  ' || upper(pg_temp.mail(x.ann)) || ' ');
  w := public.invite_to_league(x.league, 'nobody@test.local');
  perform pg_temp.expect((select count(*)::int from public.league_invite_list(x.league)), 2);

  -- One email each. A failed send can be tried again, a sent one cannot.
  perform pg_temp.expect((select league_name || ' ' || organizer_name from public.claim_invite_email(v)), 'Prairie org');
  perform pg_temp.expect((select count(*)::int from public.claim_invite_email(v)), 0);
  perform public.release_invite_email(v);
  perform pg_temp.expect(public.invite_to_league(x.league, pg_temp.mail(x.ann)), v);
  perform pg_temp.expect((select count(*)::int from public.claim_invite_email(v)), 1);
  perform pg_temp.refused(format('select public.invite_to_league(%L,%L)', x.league, pg_temp.mail(x.ann)), 'You already invited%');

  -- Only Ann sees it, and nobody else can answer it or list who was invited.
  perform pg_temp.act_as(x.bob);
  perform pg_temp.expect((select count(*)::int from public.my_league_invites()), 0);
  perform pg_temp.expect((select count(*)::int from public.league_invite_list(x.league)), 0);
  perform pg_temp.refused(format('select public.answer_league_invite(%L,true)', v), 'This invite is no longer%');
  perform pg_temp.refused(format('select public.cancel_league_invite(%L)', v), 'That invite is no longer%');
  perform pg_temp.act_as(x.ann);
  perform pg_temp.expect((select league_name || ' ' || organizer_name from public.my_league_invites()), 'Prairie org');

  -- An address nobody has confirmed proves nothing.
  update auth.users set email_confirmed_at = null where id = x.ann;
  perform pg_temp.expect((select count(*)::int from public.my_league_invites()), 0);
  perform pg_temp.refused(format('select public.answer_league_invite(%L,true)', v), 'This invite is no longer%');
  update auth.users set email_confirmed_at = now() where id = x.ann;

  -- No thanks: gone for Ann, and the organizer's list does not change.
  perform public.answer_league_invite(v, false);
  perform pg_temp.expect((select count(*)::int from public.my_league_invites()), 0);
  perform pg_temp.act_as(x.org);
  perform pg_temp.expect((select count(*)::int from public.league_invite_list(x.league)), 2);

  -- Cancel and invite again: shown again, with no second email.
  perform public.cancel_league_invite(v);
  perform pg_temp.expect((select count(*)::int from public.league_invite_list(x.league)), 1);
  perform pg_temp.expect(public.invite_to_league(x.league, pg_temp.mail(x.ann)), v);
  perform pg_temp.expect((select count(*)::int from public.claim_invite_email(v)), 0);

  -- Joining adds a regular member and removes the address.
  perform pg_temp.act_as(x.ann);
  perform pg_temp.expect(public.answer_league_invite(v, true), x.league);
  perform pg_temp.expect((select role::text from public.league_members where league_id = x.league and profile_id = x.ann), 'member');
  if exists (select from public.league_invites where id = v) then raise exception 'the address was kept after joining'; end if;
end $$;

-- Limits, opted out people and archived leagues.
do $$ declare x record; v uuid; n int; begin
  select * into x from f;
  for n in 1..3 loop
    insert into public.leagues(name, created_by, invite_token) values ('L' || n, x.org, 'invites-l' || n) returning id into v;
    insert into public.league_invites(league_id, email, email_handled_at) values (v, 'busy@test.local', now());
  end loop;
  perform pg_temp.act_as(x.org);
  v := public.invite_to_league(x.league, 'busy@test.local');
  perform pg_temp.expect((select count(*)::int from public.claim_invite_email(v)), 0);

  insert into public.notification_settings(profile_id, game_is_on, someone_drops_out) values (x.bob, false, false)
    on conflict (profile_id) do update set game_is_on = false, someone_drops_out = false;
  v := public.invite_to_league(x.league, pg_temp.mail(x.bob));
  perform pg_temp.expect((select count(*)::int from public.claim_invite_email(v)), 0);
  perform pg_temp.act_as(x.bob);
  perform pg_temp.expect((select count(*)::int from public.my_league_invites()), 1);

  perform pg_temp.act_as(x.org);
  select count(*) into n from public.league_invites where invited_by = x.org;
  for n in n + 1..30 loop perform public.invite_to_league(x.league, 'p' || n || '@test.local'); end loop;
  perform pg_temp.refused(format('select public.invite_to_league(%L,%L)', x.league, 'one.more@test.local'), 'You can invite 30%');

  update public.leagues set archived_at = now() where id = x.league;
  perform pg_temp.refused(format('select public.invite_to_league(%L,%L)', x.league, 'z@test.local'), 'Only an organizer%');
  perform pg_temp.act_as(x.bob);
  perform pg_temp.expect((select count(*)::int from public.my_league_invites()), 0);
  perform pg_temp.refused(format('select public.answer_league_invite(%L,true)', v), 'This invite is no longer%');
end $$;

set local role authenticated;
do $$ begin
  perform pg_temp.refused('select * from public.league_invites', 'permission denied%');
  perform pg_temp.refused('select * from public.claim_invite_email(gen_random_uuid())', 'permission denied%');
  perform pg_temp.refused('select public.release_invite_email(gen_random_uuid())', 'permission denied%');
end $$;
reset role;
rollback;
