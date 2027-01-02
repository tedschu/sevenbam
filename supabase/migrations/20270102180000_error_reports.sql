-- Errors from the app and the server functions, so they show on Site health instead
-- of waiting for somebody to tell us.
--
-- Nothing here says who it happened to. There is no account, address or device on a
-- row, and anything that could be personal is stripped from the text before it is
-- kept. The same error is one row with a count.
--
-- Most failures are not worth anybody's time, so a warning needs one of two things:
-- a screen that crashed, or the same failure three times within a day. The rest are
-- kept for looking into a problem later, and shown to nobody.
create table public.error_reports (
  id bigint generated always as identity primary key,
  source text not null check (source in ('web','iphone','android','server')),
  place text not null,
  problem text not null,
  version text not null,
  times int not null default 1,
  first_at timestamptz not null default now(),
  last_at timestamptz not null default now(),
  -- How many in the day that began at day_from, and when it became worth a warning.
  day_times int not null default 1,
  day_from timestamptz not null default now(),
  alert_at timestamptz,
  unique (source, place, problem, version)
);
create index error_reports_last_at on public.error_reports(last_at);
alter table public.error_reports enable row level security;
revoke all on public.error_reports from public, anon, authenticated;

-- Takes out links, emails, ids, quoted text and long numbers. The app does this
-- before sending. It is done again here because the app cannot be relied on for it.
create function sevenbam_private.scrub(p_text text, p_length int) returns text
language sql immutable set search_path = '' as $$
  select left(trim(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(
    regexp_replace(regexp_replace(left(coalesce(p_text,''),2000),
      '\(reading ''([A-Za-z0-9_$]+)''\)','(reading \1)','g'),
      'https?://\S+','[link]','g'),
      '[^\s@<>()"'']+@[^\s@<>()"'']+','[email]','g'),
      '[0-9a-fA-F]{8}-[0-9a-fA-F-]{27}','[id]','g'),
      '"[^"]*"|`[^`]*`','[text]','g'),
      '(^|[^A-Za-z0-9])''[^'']*''','\1[text]','g'),
      '[0-9]{4,}','[number]','g'),
      '\s+',' ','g')),p_length);
$$;

create function sevenbam_private.save_error(p_source text, p_place text, p_problem text, p_version text, p_crash boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_place text := sevenbam_private.scrub(p_place,60);
  v_problem text := sevenbam_private.scrub(p_problem,200);
  v_version text := case when p_version ~ '^[0-9.]{1,12}$' then p_version else '' end;
begin
  if v_problem='' then return; end if;
  -- The app can report without signing in, so a flood has to stop somewhere.
  if not exists(select from public.error_reports where source=p_source and place=v_place and problem=v_problem and version=v_version)
    and (select count(*) from public.error_reports where first_at>now()-interval '1 day')>=200 then return; end if;
  insert into public.error_reports as e(source,place,problem,version,alert_at)
    values(p_source,v_place,v_problem,v_version,case when p_crash then now() end)
  on conflict (source,place,problem,version) do update set times=e.times+1,last_at=now(),
    day_times=case when e.day_from>now()-interval '1 day' then e.day_times+1 else 1 end,
    day_from=case when e.day_from>now()-interval '1 day' then e.day_from else now() end,
    alert_at=coalesce(e.alert_at,case when p_crash or (e.day_from>now()-interval '1 day' and e.day_times>=2) then now() end);
end $$;
revoke all on function sevenbam_private.scrub(text,int), sevenbam_private.save_error(text,text,text,text,boolean) from public, anon, authenticated;

-- The app's way in. Open to signed-out visitors, because the sign-in page can break too.
create function public.report_error(p_source text, p_place text, p_problem text, p_version text, p_crash boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_source is null or p_source not in ('web','iphone','android') then return; end if;
  perform sevenbam_private.save_error(p_source,p_place,p_problem,p_version,coalesce(p_crash,false));
end $$;
revoke all on function public.report_error(text,text,text,text,boolean) from public;
grant execute on function public.report_error(text,text,text,text,boolean) to anon, authenticated;

-- The server functions' way in.
create function public.report_server_error(p_place text, p_problem text) returns void
language sql security definer set search_path = '' as $$
  select sevenbam_private.save_error('server',p_place,p_problem,'',false);
$$;
revoke all on function public.report_server_error(text,text) from public, anon, authenticated;
grant execute on function public.report_server_error(text,text) to service_role;

create function sevenbam_private.purge_error_reports() returns void
language sql security definer set search_path = '' as $$
  delete from public.error_reports where last_at<now()-interval '90 days';
$$;
revoke all on function sevenbam_private.purge_error_reports() from public, anon, authenticated;
do $$ begin
  -- The local test database has no scheduler.
  if to_regnamespace('cron') is not null then
    perform cron.schedule('purge-error-reports','17 9 * * *','select sevenbam_private.purge_error_reports()');
  end if;
end $$;

-- This week's five latest that are worth a warning, with the place in plain words.
create function sevenbam_private.recent_errors() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'source',case r.source when 'web' then 'Web' when 'iphone' then 'iPhone' when 'android' then 'Android' else 'Server' end,
    'place',coalesce(n.name,nullif(r.place,''),'Unknown'),'problem',r.problem,'version',r.version,
    'times',r.times,'last',r.last_at) order by r.last_at desc),'[]')
  from (select * from public.error_reports where alert_at is not null and last_at>now()-interval '7 days' order by last_at desc limit 5) r
  left join (values ('/','Home'),('/leagues','My Leagues'),('/matches','Schedule'),('/find-league','Find a League'),
    ('/leaderboard','Standings'),('/profile','Profile'),('/login','Sign in'),('/site-health','Site health'),
    ('dues-checkout','Paying dues'),('payments-setup','Stripe setup'),('stripe-webhook','Payment updates'),
    ('invite-player','League invites'),('notify-dropouts','Meetup emails'),('site-health-email','Friday email'),
    ('places-autocomplete','Address search'),('unsubscribe','Unsubscribe')) n(place,name) on n.place=r.place;
$$;
revoke all on function sevenbam_private.recent_errors() from public, anon, authenticated;

alter table public.site_health_dismissals drop constraint site_health_dismissals_check_key_check;
alter table public.site_health_dismissals add constraint site_health_dismissals_check_key_check
  check (check_key in ('emails','jobs','disputes','stripe','weekly','errors'));

-- The same checks as before, plus errors.
create or replace function sevenbam_private.site_issues()
returns table(check_key text, item text, since timestamptz)
language plpgsql stable security definer set search_path = '' as $$
declare
  -- The latest Friday whose 9 AM has passed.
  v_friday date := date_trunc('week',now() at time zone 'America/Chicago'-interval '4 days 9 hours')::date+4;
begin
  -- Emails that should have gone by now, and ones that were given up on this week.
  return query select 'emails',p.id::text,p.created_at from public.pending_notifications p
    where p.session_id is not null and p.created_at<now()-interval '15 minutes';
  return query select 'emails',n.id::text,n.created_at from public.notification_outbox n
    where n.sent_at is null and n.attempts>=5 and n.created_at>now()-interval '7 days'
      and coalesce(n.last_error,'') not like 'Not sent:%';
  return query select 'disputes',c.id::text,c.paid_at from public.dues_checkouts c
    join public.payment_accounts a on a.stripe_account_id=c.stripe_account_id where c.disputed;
  -- Only an account that has taken a payment. Anyone else is still setting up.
  return query select 'stripe',md5(a.stripe_account_id||a.updated_at),a.updated_at from public.payment_accounts a
    where a.status<>'ready' and exists(select from public.dues_checkouts c
      where c.stripe_account_id=a.stripe_account_id and c.status='paid');
  -- The Friday email, an hour after it was due. The scheduler cannot tell that an
  -- email failed, so this looks at what was actually sent.
  return query select 'weekly',v_friday||':'||v.profile_id,(v_friday+time '08:00') at time zone 'America/Chicago'
    from public.site_health_viewers v join public.profiles p on p.id=v.profile_id
    where v.weekly_email_from<=v_friday and p.deleted_at is null
      and not exists(select from public.site_health_emails e
        where e.profile_id=v.profile_id and e.friday=v_friday and e.sent_at is not null);
  -- Each broken thing seen this week. It clears a week after it last happened.
  return query select 'errors',r.id::text,r.first_at from public.error_reports r where r.alert_at is not null and r.last_at>now()-interval '7 days';
  -- A job whose latest run failed, counted from its first failure since it last worked.
  -- Only the newest 3,000 runs are read, about two days. The history is never
  -- trimmed, and reading two weeks of it could still take seconds from a cold start. If a job has not worked in that
  -- time, the start is left out rather than guessed.
  -- The local test database has no scheduler.
  if to_regclass('cron.job_run_details') is not null then
    return query execute $q$
      with runs as materialized (select jobid,status,start_time from cron.job_run_details
        where runid>(select max(runid) from cron.job_run_details)-3000 and status in ('succeeded','failed')),
      good as (select jobid,max(start_time) as at from runs where status='succeeded' group by jobid)
      select 'jobs',r.jobid||':'||coalesce(extract(epoch from g.at)::text,'never'),
        case when g.at is not null then min(r.start_time) end
      from runs r left join good g on g.jobid=r.jobid
      where r.status='failed' and r.start_time>coalesce(g.at,'-infinity')
        and exists(select from cron.job j where j.jobid=r.jobid and j.active)
      group by r.jobid,g.at
    $q$;
  end if;
end $$;

create or replace function public.site_health() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_site_health_viewer() then
    raise exception 'This page is only for the people who run Seven Bam.' using errcode='42501';
  end if;
  return sevenbam_private.site_totals(auth.uid())||jsonb_build_object('errors',sevenbam_private.recent_errors());
end $$;

-- The same email as before, plus errors.
create or replace function sevenbam_private.claim_site_emails(p_at timestamptz)
returns table(profile_id uuid, friday date, email text, health jsonb)
language sql security definer set search_path = '' as $$
  with due as materialized (select * from sevenbam_private.site_emails_due(p_at)),
  claimed as (
    insert into public.site_health_emails as e(profile_id,friday,tried_at) select d.profile_id,d.friday,p_at from due d
    on conflict on constraint site_health_emails_pkey do update set attempts=e.attempts+1,tried_at=p_at
      where e.sent_at is null and e.attempts<5 and e.tried_at<=p_at-interval '10 minutes'
    returning e.profile_id,e.friday
  )
  -- Seven full days, Friday to Thursday, against the seven before.
  select d.profile_id,d.friday,d.email,
    sevenbam_private.site_totals(d.profile_id,d.friday-1)||jsonb_build_object('errors',sevenbam_private.recent_errors())
  from due d join claimed c on c.profile_id=d.profile_id;
$$;
