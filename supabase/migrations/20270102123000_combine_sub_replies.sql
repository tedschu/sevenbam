-- Organizers got one email per substitute, per meetup, for every reply, even with
-- no seat to fill. Combine those replies, and send them only when a seat is empty:
--   more than 3 days ahead: one email a morning, covering every such meetup
--   within 3 days: one email per meetup, 15 minutes after the first new reply
-- Replies still show in the app straight away. Nobody gains or loses access to them.

alter table sevenbam_private.sub_replies add column replied_at timestamptz not null default now();
create function sevenbam_private.stamp_sub_reply() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status is distinct from old.status then new.replied_at := now(); end if;
  return new;
end $$;
revoke all on function sevenbam_private.stamp_sub_reply() from public, anon, authenticated;
create trigger stamp_sub_reply before update on sevenbam_private.sub_replies
  for each row execute function sevenbam_private.stamp_sub_reply();

-- Which available substitutes each organizer has already been emailed about.
create table sevenbam_private.sub_replies_emailed (
  session_id uuid not null references public.league_sessions on delete cascade,
  recipient uuid not null references public.profiles on delete cascade,
  player uuid not null references public.profiles on delete cascade,
  primary key (session_id, recipient, player)
);

alter table public.notification_outbox
  drop constraint notification_outbox_kind_check,
  add constraint notification_outbox_kind_check
    check(kind in ('dropout','match_full','match_reopened','pool','availability','sub_replies')),
  -- {"morning": bool, "meetups": [{"id": uuid, "gone": [names]}]}
  add column sub_digest jsonb;

create or replace function sevenbam_private.notify_pool(p_session uuid, p_recipients uuid[], p_message text,
  p_kind text default 'pool', p_claimant uuid default null,
  p_release uuid default null, p_table int default null, p_available boolean default false,
  p_receipt boolean default false, p_notice_player uuid default null, p_change_name text default null)
returns void language sql security definer set search_path = '' as $$
  -- Only supersede a hidden update about this player for these readers.
  delete from sevenbam_private.pool_notices
  where session_id=p_session and subject_player=p_notice_player
    and recipient=any(p_recipients) and visible_at>now();

  -- Restart the organizer's pending claims and releases, independently of email settings.
  update sevenbam_private.pool_notices set visible_at=now()+interval '3 minutes'
  where p_change_name is not null and session_id=p_session and recipient=any(p_recipients)
    and change_name is not null and visible_at>now();

  -- Keep personal receipts separate from organizer batches for overlapping roles.
  delete from public.notification_outbox
  where p_receipt and session_id=p_session and recipient_id=any(p_recipients)
    and pool_receipt and sent_at is null and attempts=0
    and created_at>now()-interval '3 minutes';

  with notices as (
    insert into sevenbam_private.pool_notices(session_id,recipient,message,subject_player,
      change_name,change_table,is_release,remaining_posts,visible_at)
    select distinct p_session,p.id,p_message,p_notice_player,p_change_name,p_table,p_release is not null,
      case when p_change_name is not null then
        (select coalesce(sum(pool_slots),0) from public.matches where session_id=p_session and status='open') end,
      case when p_notice_player is null then now() else now()+interval '3 minutes' end
    from public.profiles p where p.id = any(p_recipients) and p.deleted_at is null
    returning recipient
  ), opted_in as (
    select recipient from notices where sevenbam_private.wants_pool_email(p_session,recipient,p_kind)
      -- A reply on its own is never an email. queue_sub_replies() combines them.
      and (p_notice_player is null or p_receipt or p_table is not null or p_change_name is not null)
  ), previous as (
    -- The meetup lock serializes claims. Only replace batches still within
    -- their quiet period, leaving older batches and retries independent.
    delete from public.notification_outbox
    where (p_claimant is not null or p_release is not null) and session_id=p_session
      and recipient_id in (select recipient from opted_in)
      and pool_claimants is not null and sent_at is null and attempts=0
      and created_at>now()-interval '3 minutes'
    returning recipient_id,pool_claimants,pool_releases
  )
  insert into public.notification_outbox(kind,session_id,recipient_id,subject_id,pool_message,pool_organizer_only,pool_available,pool_receipt,pool_claimants,pool_releases)
  select p_kind, p_session, recipient,
    case when coalesce(p_claimant,p_release) is not null then recipient else coalesce(auth.uid(),recipient) end,
    p_message,p_notice_player is not null and not p_receipt,p_available,p_receipt,
    -- A non-null claimant array identifies an organizer batch, even when
    -- it contains only releases. Capture the table before the chair is removed.
    case when p_claimant is not null then array_append(previous.pool_claimants,p_claimant)
         when p_release is not null then coalesce(previous.pool_claimants,'{}'::uuid[]) end,
    case when p_release is not null then coalesce(previous.pool_releases,'{}'::jsonb)
           || jsonb_build_object(p_release::text,p_table)
         when p_claimant is not null then previous.pool_releases - p_claimant::text end
  from opted_in left join previous on previous.recipient_id=recipient;
$$;

-- Empty chairs at drawn tables, or the chairs the draw would leave empty.
create function sevenbam_private.empty_seats(p_session uuid)
returns int language sql stable security definer set search_path = '' as $$
  select case
    when exists(select from public.matches where session_id=p_session and status='completed') then 0
    when exists(select from public.matches where session_id=p_session and status in ('open','full')) then
      (select coalesce(sum(greatest(0,public.match_seat_limit()-
         (select count(*) from public.match_players mp where mp.match_id=m.id))),0)::int
       from public.matches m where m.session_id=p_session and m.status in ('open','full'))
    else coalesce((select greatest(0,a.expected_tables*public.match_seat_limit()-a.going)
       from public.session_attendance_summary a where a.session_id=p_session),0)
  end;
$$;
revoke all on function sevenbam_private.empty_seats(uuid) from public, anon, authenticated;

-- A venue can carry a zone this database does not know. That must not stop the queue.
create function sevenbam_private.local_hour(p_at timestamptz, p_zone text)
returns int language plpgsql stable set search_path = '' as $$
begin
  return extract(hour from p_at at time zone coalesce(p_zone,'America/Chicago'));
exception when invalid_parameter_value then
  return extract(hour from p_at at time zone 'America/Chicago');
end $$;
revoke all on function sevenbam_private.local_hour(timestamptz,text) from public, anon, authenticated;

create function sevenbam_private.queue_sub_replies(p_now timestamptz default now())
returns void language plpgsql security definer set search_path = '' as $$
declare due record; digest jsonb;
begin
  for due in
    with meetups as materialized (
      select ls.id,s.league_id,ls.date_time,ls.time_zone,ls.date_time<=p_now+interval '3 days' as soon
      from public.league_sessions ls
      join public.seasons s on s.id=ls.season_id
      join public.leagues l on l.id=s.league_id
      where ls.canceled_at is null and ls.date_time>p_now and l.archived_at is null
        and exists(select from sevenbam_private.sub_replies r where r.session_id=ls.id and r.status='available')
    ), fresh as materialized (
      select m.*,lm.profile_id as recipient,r.replied_at
      from meetups m
      join public.league_members lm on lm.league_id=m.league_id and lm.role='organizer'
      cross join lateral sevenbam_private.pool_members(m.id) pm
      join sevenbam_private.sub_replies r on r.session_id=m.id and r.profile_id=pm.id
      where pm.reply='available' and pm.seated_at is null and pm.id<>lm.profile_id
        and public.wants_notice(lm.profile_id,'pool')
        and sevenbam_private.empty_seats(m.id)>0
        and not exists(select from sevenbam_private.sub_replies_emailed e
          where e.session_id=m.id and e.recipient=lm.profile_id and e.player=pm.id)
    )
    select f.recipient,false as morning,array[f.id] as sessions from fresh f
      where f.soon group by f.recipient,f.id having min(f.replied_at)<=p_now-interval '15 minutes'
    union all
    select g.recipient,true,array_agg(g.id order by g.date_time,g.id) from (
      select distinct f.recipient,f.id,f.date_time from fresh f
      where not f.soon and sevenbam_private.local_hour(p_now,f.time_zone)=8
    ) g
    where not exists(select from public.notification_outbox n where n.kind='sub_replies'
      and n.recipient_id=g.recipient and (n.sub_digest->>'morning')::boolean
      and n.created_at>p_now-interval '20 hours')
    group by g.recipient
  loop
    -- Anyone this organizer was told about who has since said no.
    select jsonb_build_object('morning',due.morning,'meetups',jsonb_agg(jsonb_build_object('id',x.id,
      'gone',coalesce((select jsonb_agg(coalesce(p.name,'Unnamed member') order by p.name)
        from sevenbam_private.sub_replies_emailed e
        join sevenbam_private.sub_replies r on r.session_id=e.session_id and r.profile_id=e.player and r.status='unavailable'
        join public.profiles p on p.id=e.player and p.deleted_at is null
        where e.session_id=x.id and e.recipient=due.recipient),'[]')) order by x.ord))
      into digest from unnest(due.sessions) with ordinality as x(id,ord);

    insert into public.notification_outbox(kind,session_id,recipient_id,subject_id,sub_digest,created_at)
      values('sub_replies',due.sessions[1],due.recipient,due.recipient,digest,p_now);

    delete from sevenbam_private.sub_replies_emailed e using sevenbam_private.sub_replies r
      where e.recipient=due.recipient and e.session_id=any(due.sessions)
        and r.session_id=e.session_id and r.profile_id=e.player and r.status='unavailable';
    insert into sevenbam_private.sub_replies_emailed(session_id,recipient,player)
      select s.id,due.recipient,pm.id from unnest(due.sessions) s(id)
      cross join lateral sevenbam_private.pool_members(s.id) pm
      where pm.reply='available' and pm.seated_at is null and pm.id<>due.recipient
      on conflict do nothing;
  end loop;
end $$;
revoke all on function sevenbam_private.queue_sub_replies(timestamptz) from public, anon, authenticated;

-- Read again right before sending. A meetup whose seats have filled drops out of
-- the email, and no rows means there is nothing left worth sending.
create function public.pending_sub_replies(p_id uuid)
returns table(league text, date_time timestamptz, time_zone text, session_id uuid, seats int, available text[], gone text[])
language sql stable security definer set search_path = '' as $$
  select l.name,ls.date_time,ls.time_zone,ls.id,open.seats,subs.names,
    array(select jsonb_array_elements_text(d.value->'gone'))
  from public.notification_outbox n
  cross join lateral jsonb_array_elements(n.sub_digest->'meetups') d(value)
  join public.league_sessions ls on ls.id=(d.value->>'id')::uuid
  join public.seasons s on s.id=ls.season_id
  join public.leagues l on l.id=s.league_id
  join public.league_members lm on lm.league_id=l.id and lm.profile_id=n.recipient_id and lm.role='organizer'
  cross join lateral (select sevenbam_private.empty_seats(ls.id) as seats) open
  cross join lateral (select array_agg(pm.name order by pm.name) as names
    from sevenbam_private.pool_members(ls.id) pm
    where pm.reply='available' and pm.seated_at is null and pm.id<>n.recipient_id) subs
  where n.id=p_id and n.kind='sub_replies' and n.sent_at is null
    and public.wants_notice(n.recipient_id,'pool')
    and ls.canceled_at is null and ls.date_time>now() and l.archived_at is null
    and open.seats>0 and subs.names is not null
  order by ls.date_time,ls.id;
$$;
revoke all on function public.pending_sub_replies(uuid) from public, anon, authenticated;
grant execute on function public.pending_sub_replies(uuid) to service_role;

-- The same minute job. One failing queue must not hold up the others.
create or replace function public.drain_notification_outbox()
returns void language plpgsql security definer set search_path='' as $$
begin
  begin
    perform sevenbam_private.queue_availability();
  exception when others then
    raise warning 'Availability queue failed: %', sqlerrm;
  end;
  begin
    perform sevenbam_private.queue_sub_replies();
  exception when others then
    raise warning 'Substitute reply queue failed: %', sqlerrm;
  end;
  perform public.dispatch_notification_outbox();
end;
$$;
revoke all on function public.drain_notification_outbox() from public,anon,authenticated;

-- Retire the one-by-one emails still waiting. The combined email covers those replies.
update public.notification_outbox
  set attempts=5,last_error='Not sent: replaced by the combined substitute email.'
  where sent_at is null and attempts<5 and kind='pool'
    and (pool_available or (pool_organizer_only and pool_message like '% is unavailable to sub.'));
