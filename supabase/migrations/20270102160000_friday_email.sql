-- Site health by email, every Friday at 8 AM Central, to the viewers who have it on.
-- It goes only to people already on the viewer list, and holds the same totals.
--
-- A date, not a switch, so turning it on does not count as missing last Friday's.
alter table public.site_health_viewers add column weekly_email_from date;

-- One row per person per Friday, so nobody gets it twice.
create table public.site_health_emails (
  profile_id uuid not null references public.profiles(id) on delete cascade,
  friday date not null,
  attempts int not null default 1,
  tried_at timestamptz not null default now(),
  sent_at timestamptz,
  last_error text,
  primary key (profile_id, friday)
);
alter table public.site_health_emails enable row level security;
revoke all on public.site_health_emails from public, anon, authenticated;

alter table public.site_health_dismissals drop constraint site_health_dismissals_check_key_check;
alter table public.site_health_dismissals add constraint site_health_dismissals_check_key_check
  check (check_key in ('emails','jobs','disputes','stripe','weekly'));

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

-- The page's totals, moved here unchanged so the email can use them too.
create function sevenbam_private.site_totals(p_viewer uuid, p_through date default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  tz constant text := 'America/Chicago';
  v_now timestamp := now() at time zone tz;
  -- The last day counted. The page runs to today, the email to the day before it.
  v_today date := coalesce(p_through,v_now::date);
  v_start date;
  v_result jsonb;
begin
  select coalesce(min((created_at at time zone tz)::date),v_today) into v_start
    from public.profiles where deleted_at is null and not is_demo;

  with people as materialized (
    select id,(created_at at time zone tz)::date as joined from public.profiles where deleted_at is null and not is_demo
  ), uses as materialized (
    -- A login is renewed about once an hour while somebody is using the app.
    select p.id,t.created_at at time zone tz as at,(t.created_at at time zone tz)::date as d,s.user_agent !~* 'mozilla' as app
    from auth.refresh_tokens t join people p on p.id::text=t.user_id::text join auth.sessions s on s.id=t.session_id
  ), leagues as materialized (
    select l.id,(l.created_at at time zone tz)::date as made from public.leagues l
    where l.archived_at is null and not exists(select from public.profiles x where x.id=l.created_by and x.is_demo)
  ), meetups as materialized (
    select ls.id,ls.date_time,(ls.date_time at time zone tz)::date as d from public.league_sessions ls
    join public.seasons s on s.id=ls.season_id join leagues l on l.id=s.league_id where ls.canceled_at is null
  ), scored as materialized (
    select distinct m.id,ms.d from public.matches m join meetups ms on ms.id=m.session_id
    join public.match_players mp on mp.match_id=m.id where mp.score is not null and ms.date_time<now()
  ), paid as materialized (
    -- Matching a live account leaves out payments made in Stripe's test mode.
    select c.amount_cents,c.fee_cents,c.refunded_cents,(c.paid_at at time zone tz)::date as d
    from public.dues_checkouts c join public.payment_accounts a on a.stripe_account_id=c.stripe_account_id where c.status='paid'
  ), spans(k,part,a,b) as (
    select n::text,'now',v_today-n+1,v_today from unnest(array[7,30,90]) n
    union all select n::text,'before',v_today-2*n+1,v_today-n from unnest(array[7,30,90]) n where v_today-2*n+1>=v_start
    union all select 'all','now',v_start,v_today
  ), totals as (
    select sp.k,sp.part,jsonb_build_object(
      'active',(select count(distinct u.id) from uses u where u.d between sp.a and sp.b),
      'web',(select count(*) from (select from uses u where u.d between sp.a and sp.b group by u.id having not bool_or(u.app)) x),
      'both',(select count(*) from (select from uses u where u.d between sp.a and sp.b group by u.id having bool_or(u.app) and not bool_and(u.app)) x),
      'app',(select count(*) from (select from uses u where u.d between sp.a and sp.b group by u.id having bool_and(u.app)) x),
      'new',(select count(*) from people p where p.joined between sp.a and sp.b),
      'new_leagues',(select count(*) from leagues l where l.made between sp.a and sp.b),
      'held',(select count(*) from meetups m where m.d between sp.a and sp.b and m.date_time<now()),
      'scored',(select count(*) from scored m where m.d between sp.a and sp.b),
      'paid',(select coalesce(sum(amount_cents),0) from paid c where c.d between sp.a and sp.b),
      'fee',(select coalesce(sum(fee_cents),0) from paid c where c.d between sp.a and sp.b),
      'refunded',(select coalesce(sum(refunded_cents),0) from paid c where c.d between sp.a and sp.b)) as t
    from spans sp
  ), days as (select g::date as d from generate_series(v_start,v_today,interval '1 day') g
  ), daily as (
    select jsonb_agg(x.active order by x.d) as active,jsonb_agg(x.fresh order by x.d) as fresh from (
      select d.d,(select count(distinct u.id) from uses u where u.d=d.d) as active,
        (select count(*) from people p where p.joined=d.d) as fresh from days d) x
  ), weekly as (
    select jsonb_agg(x.n order by x.w) as active from (
      select w,(select count(distinct u.id) from uses u where u.d between v_start+w*7 and v_start+w*7+6) as n
      from generate_series(0,(v_today-v_start)/7) w) x
  ), issues as materialized (select * from sevenbam_private.site_issues()
  ), checks as (
    select jsonb_agg(jsonb_build_object('key',i.check_key,'count',i.n,'oldest',i.oldest,
      'dismissed',coalesce((select i.items<@d.items from public.site_health_dismissals d
        where d.profile_id=p_viewer and d.check_key=i.check_key),false)) order by i.check_key) as list
    from (select check_key,count(*) as n,min(since) as oldest,array_agg(item) as items from issues group by check_key) i
  )
  select jsonb_build_object(
    'start',v_start,
    'through',v_today,
    'now',(select jsonb_object_agg(k,t) from totals where part='now'),
    'before',coalesce((select jsonb_object_agg(k,t) from totals where part='before'),'{}'),
    'daily',jsonb_build_object('active',daily.active,'new',daily.fresh),
    'weekly_active',weekly.active,
    'today',(select count(distinct id) from uses where d=v_today),
    'yesterday_by_now',(select count(distinct id) from uses where d=v_today-1 and at<=v_now-interval '1 day'),
    'accounts',(select count(*) from people),
    'leagues',(select count(*) from leagues),
    'league_people',(select count(distinct lm.profile_id) from public.league_members lm
      join leagues l on l.id=lm.league_id join people p on p.id=lm.profile_id),
    'next7',(select count(*) from meetups where date_time between now() and now()+interval '7 days'),
    'next30',(select count(*) from meetups where date_time between now() and now()+interval '30 days'),
    'disputes',(select count(*) from issues where check_key='disputes'),
    'stripe_ready',(select count(*) from public.payment_accounts where status='ready'),
    'stripe_total',(select count(*) from public.payment_accounts),
    'checks',coalesce(checks.list,'[]'),
    'changes',coalesce((select jsonb_agg(jsonb_build_object('on',c.changed_on,'note',c.note) order by c.changed_on desc,c.id desc)
      from (select * from public.app_changes order by changed_on desc,id desc limit 5) c),'[]'))
    into v_result from daily,weekly,checks;
  return v_result;
end $$;
revoke all on function sevenbam_private.site_totals(uuid,date) from public, anon, authenticated;

create or replace function public.site_health() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_site_health_viewer() then
    raise exception 'This page is only for the people who run Seven Bam.' using errcode='42501';
  end if;
  return sevenbam_private.site_totals(auth.uid());
end $$;

-- Who is due the email at a given moment: Fridays from 8 until noon, Central. The
-- hours after 8 are there to try again. Five tries, at least ten minutes apart.
create function sevenbam_private.site_emails_due(p_at timestamptz)
returns table(profile_id uuid, friday date, email text)
language sql stable security definer set search_path = '' as $$
  select v.profile_id,t.at::date,u.email::text
  from (select p_at at time zone 'America/Chicago' as at) t
  join public.site_health_viewers v on v.weekly_email_from<=t.at::date
  join public.profiles p on p.id=v.profile_id and p.deleted_at is null
  join auth.users u on u.id=v.profile_id and u.email is not null
  left join public.site_health_emails e on e.profile_id=v.profile_id and e.friday=t.at::date
  where extract(isodow from t.at)=5 and extract(hour from t.at) between 8 and 11
    and (e.friday is null or (e.sent_at is null and e.attempts<5 and e.tried_at<=p_at-interval '10 minutes'));
$$;
revoke all on function sevenbam_private.site_emails_due(timestamptz) from public, anon, authenticated;

create function sevenbam_private.claim_site_emails(p_at timestamptz)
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
  select d.profile_id,d.friday,d.email,sevenbam_private.site_totals(d.profile_id,d.friday-1)
  from due d join claimed c on c.profile_id=d.profile_id;
$$;
revoke all on function sevenbam_private.claim_site_emails(timestamptz) from public, anon, authenticated;

-- The sender's two calls. Neither takes an address, so it can only write to the list.
create function public.claim_site_health_emails()
returns table(profile_id uuid, friday date, email text, health jsonb)
language sql security definer set search_path = '' as $$
  select * from sevenbam_private.claim_site_emails(now());
$$;
create function public.finish_site_health_email(p_profile uuid, p_friday date, p_error text default null)
returns void language sql security definer set search_path = '' as $$
  update public.site_health_emails set sent_at=case when p_error is null then now() end,last_error=left(p_error,200)
  where profile_id=p_profile and friday=p_friday and sent_at is null;
$$;
revoke all on function public.claim_site_health_emails(), public.finish_site_health_email(uuid,date,text) from public, anon, authenticated;
grant execute on function public.claim_site_health_emails(), public.finish_site_health_email(uuid,date,text) to service_role;

-- Calls the sender with the key the meetup emails use. That key can only ask for
-- what is due to be sent.
create function sevenbam_private.dispatch_site_emails(p_at timestamptz default now()) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_url text := (select decrypted_secret from vault.decrypted_secrets where name='notify_dropouts_url');
  v_key text := (select decrypted_secret from vault.decrypted_secrets where name='notify_dropouts_key');
begin
  if not exists(select from sevenbam_private.site_emails_due(p_at)) then return; end if;
  if v_url is null or v_key is null then raise exception 'The sender address or key is not in the vault.'; end if;
  perform net.http_post(
    url := replace(v_url,'/notify-dropouts','/site-health-email'),
    headers := jsonb_build_object('Content-Type','application/json','x-outbox-key',v_key),
    body := '{}'::jsonb,
    timeout_milliseconds := 30000
  );
end $$;
revoke all on function sevenbam_private.dispatch_site_emails(timestamptz) from public, anon, authenticated;

-- The scheduler runs on UTC. These hours cover 8 to noon Central in winter and in
-- summer, and the function above picks the right ones.
do $$ begin
  if to_regnamespace('cron') is not null then
    perform cron.schedule('site-health-email','*/15 13-17 * * 5','select sevenbam_private.dispatch_site_emails()');
  end if;
end $$;
