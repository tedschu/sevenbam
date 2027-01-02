-- Site health: only the people on the list, totals only, and warnings that come back.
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

create function pg_temp.expect(p_ok boolean, p_what text) returns void language plpgsql as $$
begin if p_ok is not true then raise exception '%',p_what; end if; end $$;
-- Somebody using the app: a login, renewed at each of these times.
create function pg_temp.used(p_who uuid, p_agent text, variadic p_at timestamptz[]) returns void language plpgsql as $$
declare s uuid:=gen_random_uuid();
begin
  insert into auth.sessions(id,user_id,user_agent,created_at) values(s,p_who,p_agent,p_at[1]);
  insert into auth.refresh_tokens(user_id,session_id,created_at) select p_who::text,s,unnest(p_at);
end $$;
create temporary table fixture as select pg_temp.mk_user('Owner') as owner, pg_temp.mk_user('Second') as second,
  pg_temp.mk_user('Player') as player, pg_temp.mk_user('Sample') as demo,
  gen_random_uuid() as league, gen_random_uuid() as season, gen_random_uuid() as past, gen_random_uuid() as soon;
grant select on fixture to authenticated;
-- Other rows may exist, so compare with what was there before.
insert into public.site_health_viewers select unnest(array[owner,second]) from fixture;
select pg_temp.act_as(owner) from fixture;
create temporary table base as select public.site_health() as h;

update public.profiles set created_at=now()-interval '70 days' where id=(select owner from fixture);
update public.profiles set is_demo=true where id=(select demo from fixture);
insert into public.leagues(id,name,created_by) select league,'Health',owner from fixture;
insert into public.league_members(league_id,profile_id) select league,player from fixture;
insert into public.seasons(id,league_id,name) select season,league,'Winter' from fixture;
insert into public.league_sessions(id,season_id,sequence,date_time,location)
  select past,season,1,now()-interval '3 days','Hall' from fixture union all
  select soon,season,2,now()+interval '3 days','Hall' from fixture;
select pg_temp.used(owner,'Mozilla/5.0 Safari',now(),now()-interval '40 days'),
  pg_temp.used(player,'Mozilla/5.0 Safari',now()-interval '2 days'),
  pg_temp.used(player,'SevenBam/14 CFNetwork',now()-interval '2 days'),
  pg_temp.used(demo,'Mozilla/5.0 Safari',now()) from fixture;

do $$
declare f fixture%rowtype; b jsonb; h jsonb; old int;
begin
  select * into strict f from fixture; select base.h into strict b from base; h:=public.site_health();
  perform pg_temp.expect((h->'now'->'30'->>'active')::int=(b->'now'->'30'->>'active')::int+2,'Active should count two people once each, without the sample account');
  perform pg_temp.expect((h->'now'->'30'->>'web')::int=(b->'now'->'30'->>'web')::int+1
    and (h->'now'->'30'->>'both')::int=(b->'now'->'30'->>'both')::int+1,'Wrong web and iPhone split');
  perform pg_temp.expect((h->'before'->'30'->>'active')::int=1+coalesce((b->'before'->'30'->>'active')::int,0),'The 30 days before should count the owner');
  perform pg_temp.expect(not (h->'before' ? '90') or (h->>'start')::date<=current_date-179,'Compared with days before the app opened');
  perform pg_temp.expect((h->>'today')::int=(b->>'today')::int+1,'Wrong count for today');
  perform pg_temp.expect((h->'now'->'7'->>'held')::int=(b->'now'->'7'->>'held')::int+1
    and (h->>'next7')::int=(b->>'next7')::int+1,'Wrong meetup counts');
  perform pg_temp.expect(jsonb_array_length(h->'daily'->'active')=(now() at time zone 'America/Chicago')::date-(h->>'start')::date+1
    and jsonb_array_length(h->'weekly_active')=((now() at time zone 'America/Chicago')::date-(h->>'start')::date)/7+1,'The charts are missing days or weeks');
  perform pg_temp.expect(h::text not like '%'||f.player||'%' and h::text not like '%@test.local%' and h::text not like '%Player%','Personal details in the totals');

  -- A stuck email warns after 15 minutes. Ones held back on purpose never do.
  delete from public.notification_outbox;
  insert into public.notification_outbox(kind,recipient_id,subject_id,session_id,created_at) values('dropout',f.owner,f.player,f.soon,now()-interval '14 minutes');
  insert into public.notification_outbox(kind,recipient_id,subject_id,session_id,attempts,last_error) values('dropout',f.owner,f.player,f.soon,5,'Not sent: it waited more than a day.');
  perform pg_temp.expect(not exists(select from sevenbam_private.site_issues() where check_key='emails'),'Warned too early');
  update public.notification_outbox set created_at=now()-interval '16 minutes' where attempts=0;
  select (c->>'count')::int into old from jsonb_array_elements(public.site_health()->'checks') c where c->>'key'='emails' and not (c->>'dismissed')::boolean;
  perform pg_temp.expect(old=1,'A stuck email did not warn');

  -- Dismissing is personal, can be undone, and does not hide a new problem.
  perform public.dismiss_site_check('emails',true);
  perform pg_temp.expect(public.site_health()->'checks' @> '[{"key":"emails","dismissed":true}]','Dismiss did nothing');
  perform pg_temp.act_as(f.second);
  perform pg_temp.expect(public.site_health()->'checks' @> '[{"key":"emails","dismissed":false}]','Dismissed for somebody else too');
  perform pg_temp.act_as(f.owner);
  insert into public.notification_outbox(kind,recipient_id,subject_id,session_id,attempts,last_error) values('dropout',f.owner,f.player,f.soon,5,'Resend 500');
  perform pg_temp.expect(public.site_health()->'checks' @> '[{"key":"emails","dismissed":false,"count":2}]','A new failure stayed hidden');
  perform public.dismiss_site_check('emails',true); perform public.dismiss_site_check('emails',false);
  perform pg_temp.expect(public.site_health()->'checks' @> '[{"key":"emails","dismissed":false}]','Undo did nothing');
end $$;

-- A failing background job. The local test database gets a stand-in scheduler.
do $$ begin
  if to_regclass('cron.job_run_details') is null then
    create schema cron;
    create table cron.job(jobid bigint generated always as identity primary key, jobname text, active boolean default true);
    create table cron.job_run_details(jobid bigint, runid bigint primary key, status text, start_time timestamptz);
    create function cron.schedule(p_name text, p_when text, p_what text) returns bigint language sql as
      'insert into cron.job(jobname) values(p_name) returning jobid';
  end if;
end $$;
do $$
declare j bigint:=cron.schedule('site-health-test','0 0 1 1 *','select 1'); top bigint; i record;
begin
  select coalesce(max(runid),0) into top from cron.job_run_details;
  insert into cron.job_run_details(jobid,runid,status,start_time) values
    (j,top+1,'failed',now()-interval '5 hours'),(j,top+2,'succeeded',now()-interval '4 hours'),
    (j,top+3,'failed',now()-interval '3 hours'),(j,top+4,'failed',now()-interval '2 hours');
  select * into i from sevenbam_private.site_issues() where check_key='jobs' and item like j||':%';
  perform pg_temp.expect(i.since=now()-interval '3 hours','A failing job should count from its first failure since it worked');
  -- Its last success is now further back than the page reads.
  insert into cron.job_run_details(jobid,runid,status,start_time)
    select j,top+4+n,'failed',now()-interval '1 hour' from generate_series(1,20010) n;
  select * into i from sevenbam_private.site_issues() where check_key='jobs' and item like j||':%';
  perform pg_temp.expect(i.item=j||':never' and i.since is null,'Read more history than it should, or lost the warning');
  insert into cron.job_run_details(jobid,runid,status,start_time) values(j,top+30000,'succeeded',now());
  perform pg_temp.expect(not exists(select from sevenbam_private.site_issues() where check_key='jobs' and item like j||':%'),'Warned about a job that works again');
end $$;

-- The Friday email: the right hours in winter and summer, once each, only to people who have it on.
do $$
declare f fixture%rowtype; fri timestamptz:='2027-01-08 08:00 America/Chicago'; jul timestamptz:='2027-07-09 08:00 America/Chicago';
  latest date:=date_trunc('week',now() at time zone 'America/Chicago'-interval '4 days 9 hours')::date+4; h jsonb; n int; r record;
begin
  select * into strict f from fixture;
  update public.site_health_viewers set weekly_email_from=null;
  perform pg_temp.expect(not exists(select from sevenbam_private.site_emails_due(fri)),'Emailed somebody who never turned it on');
  update public.site_health_viewers set weekly_email_from='2027-01-08' where profile_id=f.owner;
  for r in select * from (values(fri,1),(fri-interval '1 minute',0),(fri+interval '3 hours 59 minutes',1),(fri+interval '4 hours',0),
      (fri+interval '1 day',0),(fri-interval '7 days',0),(jul,1),(jul-interval '1 minute',0)) x(at,want) loop
    select count(*) into n from sevenbam_private.site_emails_due(r.at);
    perform pg_temp.expect(n=r.want,format('%s emails due at %s, expected %s',n,r.at,r.want));
  end loop;

  -- The schedule calls the sender only when something is due, with a key it accepts.
  delete from vault.secrets where name='notify_dropouts_url';
  perform vault.create_secret('http://127.0.0.1:9/functions/v1/notify-dropouts','notify_dropouts_url');
  select count(*) into n from net.http_request_queue;
  perform sevenbam_private.dispatch_site_emails(fri-interval '1 hour');
  perform pg_temp.expect((select count(*) from net.http_request_queue)=n,'Called the sender with nothing due');
  perform sevenbam_private.dispatch_site_emails(fri);
  select * into r from net.http_request_queue order by id desc limit 1;
  perform pg_temp.expect(r.url='http://127.0.0.1:9/functions/v1/site-health-email' and public.is_outbox_caller(r.headers->>'x-outbox-key'),'The sender would not get this call');

  -- Claimed once. A failure can be tried again ten minutes later, a success never.
  select c.health into h from sevenbam_private.claim_site_emails(fri) c where c.profile_id=f.owner;
  perform pg_temp.expect(h->>'through'='2027-01-07','The week should end on Thursday');
  perform pg_temp.expect(not exists(select from sevenbam_private.claim_site_emails(fri+interval '5 minutes')),'Claimed twice');
  perform public.finish_site_health_email(f.owner,'2027-01-08','Resend 500');
  select count(*) into n from sevenbam_private.claim_site_emails(fri+interval '15 minutes');
  perform pg_temp.expect(n=1,'A failed email was not tried again');
  perform public.finish_site_health_email(f.owner,'2027-01-08');
  perform pg_temp.expect(not exists(select from sevenbam_private.site_emails_due(fri+interval '1 hour')),'Would send a second copy');

  -- A Friday that went by without it warns. Turning it on later does not.
  update public.site_health_viewers set weekly_email_from=latest where profile_id=f.owner;
  delete from public.site_health_emails;
  perform pg_temp.expect((select count(*) from sevenbam_private.site_issues() where check_key='weekly')=1,'A missed Friday did not warn');
  perform public.dismiss_site_check('weekly',true);
  perform pg_temp.expect(public.site_health()->'checks' @> '[{"key":"weekly","dismissed":true}]','Could not dismiss it');
  update public.site_health_viewers set weekly_email_from=latest+1 where profile_id=f.owner;
  perform pg_temp.expect(not exists(select from sevenbam_private.site_issues() where check_key='weekly'),'Warned about a Friday before it was turned on');
end $$;
do $$ begin
  if has_function_privilege('authenticated','public.claim_site_health_emails()','execute')
    or has_function_privilege('authenticated','public.finish_site_health_email(uuid,date,text)','execute')
    or has_function_privilege('authenticated','sevenbam_private.site_totals(uuid,date)','execute')
    or has_table_privilege('authenticated','public.site_health_emails','select')
    or not has_function_privilege('service_role','public.claim_site_health_emails()','execute') then
    raise exception 'The wrong people can use the Friday email';
  end if;
end $$;

-- Nobody else gets in, and the lists cannot be read or changed from the app.
select pg_temp.act_as(player) from fixture;
set local role authenticated;
do $$
declare blocked int:=0; q text;
begin
  if public.is_site_health_viewer() then raise exception 'A player counts as a viewer'; end if;
  foreach q in array array['select public.site_health()','select public.dismiss_site_check(''emails'',true)',
    'select * from public.site_health_viewers','insert into public.site_health_viewers select player from fixture',
    'select * from public.app_changes','select * from sevenbam_private.site_issues()'] loop
    begin execute q; exception when insufficient_privilege then blocked:=blocked+1; end;
  end loop;
  if blocked<>6 then raise exception 'A player got through: % of 6 blocked',blocked; end if;
end $$;
reset role;
do $$ begin if has_function_privilege('anon','public.site_health()','execute') then raise exception 'Signed-out access'; end if; end $$;
rollback;
