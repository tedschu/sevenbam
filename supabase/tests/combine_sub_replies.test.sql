-- Substitute replies reach organizers combined, and only when a seat is empty.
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
  select pg_temp.mk_user('Organizer') as org, pg_temp.mk_user('Second') as org2, pg_temp.mk_user('Regular') as r1,
    pg_temp.mk_user('Lena') as lena, pg_temp.mk_user('June') as june,
    gen_random_uuid() as league, gen_random_uuid() as season,
    gen_random_uuid() as near, gen_random_uuid() as far1, gen_random_uuid() as far2,
    -- The next 8:30 am in Chicago that is at least a day away.
    ((date_trunc('day',now() at time zone 'America/Chicago')+interval '2 days 8 hours 30 minutes') at time zone 'America/Chicago') as morning;
insert into public.leagues(id,name,created_by) select league,'Combined',org from fixture;
insert into public.league_members(league_id,profile_id) select league,unnest(array[org2,r1,lena,june]) from fixture;
insert into public.seasons(id,league_id,name) select season,league,'Winter' from fixture;
-- Two regulars and organizer make three, so every meetup is one seat short.
update public.league_members set is_regular=false,is_substitute=true where profile_id in (select unnest(array[lena,june]) from fixture);
update public.league_members set role='organizer' where profile_id=(select org2 from fixture);
insert into public.league_sessions(id,season_id,sequence,date_time,location,time_zone)
  select near,season,1,now()+interval '2 days','Hall','America/Chicago' from fixture union all
  select far1,season,2,now()+interval '20 days','Hall','America/Chicago' from fixture union all
  select far2,season,3,now()+interval '27 days','Hall','Not/AZone' from fixture;

create function pg_temp.reply(p_who uuid, p_session uuid, p_action text) returns void language plpgsql as $$
begin perform pg_temp.act_as(p_who); perform public.change_sub_pool(p_session,p_action); end $$;
create function pg_temp.emails(p_to uuid) returns int language sql as $$
  select count(*)::int from public.notification_outbox where kind='sub_replies' and recipient_id=p_to $$;
create function pg_temp.expect(p_ok boolean, p_what text) returns void language plpgsql as $$
begin if p_ok is not true then raise exception '%',p_what; end if; end $$;

do $$
declare f fixture%rowtype; mail uuid; got record;
begin
  select * into strict f from fixture;
  perform pg_temp.expect(sevenbam_private.empty_seats(f.near)=1,'Three going should leave one empty seat');

  -- Close meetup: wait 15 minutes, then one email per organizer for both replies.
  perform pg_temp.reply(f.lena,f.near,'available');
  perform pg_temp.reply(f.june,f.near,'available');
  perform pg_temp.expect(not exists(select from public.notification_outbox where kind='pool'),'A reply alone queued its own email');
  perform sevenbam_private.queue_sub_replies(now()+interval '14 minutes');
  perform pg_temp.expect(pg_temp.emails(f.org)=0,'Sent before the 15 minutes were up');
  perform sevenbam_private.queue_sub_replies(now()+interval '15 minutes');
  perform sevenbam_private.queue_sub_replies(now()+interval '16 minutes');
  perform pg_temp.expect(pg_temp.emails(f.org)=1 and pg_temp.emails(f.org2)=1,'Expected exactly one email per organizer');
  select id into strict mail from public.notification_outbox where kind='sub_replies' and recipient_id=f.org;
  select * into strict got from public.pending_sub_replies(mail);
  perform pg_temp.expect(got.seats=1 and got.available=array['June','Lena'] and got.gone='{}','Wrong names or seats');
  perform pg_temp.expect(exists(select from public.pending_notifications where id=mail),'The sender cannot see the email');

  -- A no by itself is not an email. The next new yes carries it.
  update public.notification_outbox set sent_at=now() where kind='sub_replies';
  perform pg_temp.reply(f.june,f.near,'unavailable');
  perform sevenbam_private.queue_sub_replies(now()+interval '1 hour');
  perform pg_temp.expect(pg_temp.emails(f.org)=1,'A no by itself sent an email');
  delete from sevenbam_private.sub_replies_emailed where player=f.lena;
  perform sevenbam_private.queue_sub_replies(now()+interval '1 hour');
  select id into strict mail from public.notification_outbox where kind='sub_replies' and recipient_id=f.org and sent_at is null;
  select * into strict got from public.pending_sub_replies(mail);
  perform pg_temp.expect(got.available=array['Lena'] and got.gone=array['June'],'The change of mind is missing');

  -- Nothing to send once the seat is no longer empty.
  insert into public.league_members(league_id,profile_id) select f.league,pg_temp.mk_user('Fourth');
  perform pg_temp.expect(sevenbam_private.empty_seats(f.near)=0,'Four going should leave no empty seat');
  perform pg_temp.expect(not exists(select from public.pending_sub_replies(mail)),'Sent for a seat that has filled');
end $$;

do $$
declare f fixture%rowtype; mail uuid;
begin
  select * into strict f from fixture;
  -- All seats taken: no email, however long ago the reply was.
  delete from public.notification_outbox; delete from sevenbam_private.sub_replies_emailed;
  perform sevenbam_private.queue_sub_replies(now()+interval '5 hours');
  perform pg_temp.expect(pg_temp.emails(f.org)=0,'Emailed with no empty seat');

  -- Further out: one morning email covers both meetups, whatever zone the venue has.
  delete from public.league_members where profile_id=(select id from public.profiles where name='Fourth');
  perform pg_temp.reply(f.lena,f.near,'unavailable');
  perform pg_temp.reply(f.lena,f.far1,'available');
  perform pg_temp.reply(f.lena,f.far2,'available');
  perform sevenbam_private.queue_sub_replies(f.morning-interval '2 hours');
  perform pg_temp.expect(pg_temp.emails(f.org)=0,'Sent before the morning');
  perform sevenbam_private.queue_sub_replies(f.morning);
  perform pg_temp.expect(pg_temp.emails(f.org)=1,'Expected one morning email');
  select id into strict mail from public.notification_outbox where kind='sub_replies' and recipient_id=f.org;
  perform pg_temp.expect((select array_agg(session_id) from public.pending_sub_replies(mail))=array[f.far1,f.far2],'Expected both meetups in date order');

  -- A new reply that same morning waits for the next one.
  perform pg_temp.reply(f.june,f.far1,'available');
  perform sevenbam_private.queue_sub_replies(f.morning+interval '10 minutes');
  perform pg_temp.expect(pg_temp.emails(f.org)=1,'Two morning emails in one day');
  perform sevenbam_private.queue_sub_replies(f.morning+interval '1 day');
  perform pg_temp.expect(pg_temp.emails(f.org)=2,'The next morning missed a new reply');
  perform sevenbam_private.queue_sub_replies(f.morning+interval '2 days');
  perform pg_temp.expect(pg_temp.emails(f.org)=2,'Sent again with nothing new');

  -- Turning the emails off is respected, and players cannot read the queue.
  delete from public.notification_outbox; delete from sevenbam_private.sub_replies_emailed;
  insert into public.notification_settings(profile_id,game_is_on) values(f.org,false)
    on conflict(profile_id) do update set game_is_on=false;
  perform sevenbam_private.queue_sub_replies(f.morning);
  perform pg_temp.expect(pg_temp.emails(f.org)=0 and pg_temp.emails(f.org2)=1,'Ignored the email setting');
  perform pg_temp.expect(not has_function_privilege('authenticated','public.pending_sub_replies(uuid)','execute')
    and not has_function_privilege('anon','public.pending_sub_replies(uuid)','execute'),'Players can read organizer emails');
end $$;
rollback;
