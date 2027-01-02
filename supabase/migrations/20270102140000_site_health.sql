-- One page of totals for the people who run Seven Bam: who is using it, leagues,
-- money, and anything that is stuck. Totals only. No names, emails or ids leave here.
--
-- Access is its own list, not app_admins. An admin can read every league and roster,
-- which is far more than this page needs. The list starts empty and no one can add
-- themselves: adding a person is done in the SQL editor.
create table public.site_health_viewers (
  profile_id uuid primary key references public.profiles(id) on delete cascade
);
-- What each viewer has dismissed. It names the exact problems, so a new one shows again.
create table public.site_health_dismissals (
  profile_id uuid not null references public.profiles(id) on delete cascade,
  check_key text not null check (check_key in ('emails','jobs','disputes','stripe')),
  items text[] not null,
  primary key (profile_id, check_key)
);
-- What changed in the app and when, to set beside a number that moved.
create table public.app_changes (
  id bigint generated always as identity primary key,
  changed_on date not null default current_date,
  note text not null check (char_length(note) between 1 and 120)
);
alter table public.site_health_viewers enable row level security;
alter table public.site_health_dismissals enable row level security;
alter table public.app_changes enable row level security;
revoke all on public.site_health_viewers, public.site_health_dismissals, public.app_changes from public, anon, authenticated;

insert into public.app_changes(changed_on, note) values
  ('2027-01-01', 'Organizers are emailed when a payment is disputed'),
  ('2027-01-01', 'Meetups show an address and a map link'),
  ('2027-01-01', 'Setup finishes once invites are sent'),
  ('2027-01-01', 'Substitute scores got its own line in League setup'),
  ('2027-01-01', 'Version 1.1.0 sent to Apple'),
  ('2027-01-02', 'Substitute replies are combined into one email'),
  ('2027-01-02', 'Meetup emails started sending');

create function public.is_site_health_viewer() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists(select from public.site_health_viewers v where v.profile_id=(select auth.uid()));
$$;
revoke all on function public.is_site_health_viewer() from public, anon;
grant execute on function public.is_site_health_viewer() to authenticated;

-- Every open problem, one row each, with when it started.
create function sevenbam_private.site_issues()
returns table(check_key text, item text, since timestamptz)
language plpgsql stable security definer set search_path = '' as $$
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
  -- A job whose latest run failed, counted from its first failure since it last worked.
  -- The local test database has no scheduler.
  if to_regclass('cron.job_run_details') is not null then
    return query execute $q$
      with runs as (select jobid,status,start_time from cron.job_run_details where status in ('succeeded','failed')),
      good as (select jobid,max(start_time) as at from runs where status='succeeded' group by jobid)
      select 'jobs',r.jobid||':'||extract(epoch from min(r.start_time)),min(r.start_time)
      from runs r left join good g on g.jobid=r.jobid
      where r.status='failed' and r.start_time>coalesce(g.at,'-infinity')
        and exists(select from cron.job j where j.jobid=r.jobid and j.active)
      group by r.jobid
    $q$;
  end if;
end $$;
revoke all on function sevenbam_private.site_issues() from public, anon, authenticated;

create function public.site_health() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  tz constant text := 'America/Chicago';
  v_now timestamp := now() at time zone tz;
  v_today date := v_now::date;
  v_start date;
  v_result jsonb;
begin
  if not public.is_site_health_viewer() then
    raise exception 'This page is only for the people who run Seven Bam.' using errcode='42501';
  end if;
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
        where d.profile_id=(select auth.uid()) and d.check_key=i.check_key),false)) order by i.check_key) as list
    from (select check_key,count(*) as n,min(since) as oldest,array_agg(item) as items from issues group by check_key) i
  )
  select jsonb_build_object(
    'start',v_start,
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
revoke all on function public.site_health() from public, anon;
grant execute on function public.site_health() to authenticated;

create function public.dismiss_site_check(p_check text, p_dismiss boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_site_health_viewer() then
    raise exception 'This page is only for the people who run Seven Bam.' using errcode='42501';
  end if;
  delete from public.site_health_dismissals where profile_id=auth.uid() and check_key=p_check;
  if p_dismiss then
    insert into public.site_health_dismissals(profile_id,check_key,items)
      select auth.uid(),p_check,array_agg(i.item) from sevenbam_private.site_issues() i
      where i.check_key=p_check having count(*)>0;
  end if;
end $$;
revoke all on function public.dismiss_site_check(text,boolean) from public, anon;
grant execute on function public.dismiss_site_check(text,boolean) to authenticated;
