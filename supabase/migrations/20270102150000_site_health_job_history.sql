-- Site health read the whole background job history on every visit, which is slow and
-- grows every minute. This reads only the recent part.
create or replace function sevenbam_private.site_issues()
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
  -- Only the newest 20,000 runs are read, about two weeks. The history is never
  -- trimmed, and reading all of it took seconds. If a job has not worked in that
  -- time, the start is left out rather than guessed.
  -- The local test database has no scheduler.
  if to_regclass('cron.job_run_details') is not null then
    return query execute $q$
      with runs as materialized (select jobid,status,start_time from cron.job_run_details
        where runid>(select max(runid) from cron.job_run_details)-20000 and status in ('succeeded','failed')),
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
