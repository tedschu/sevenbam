-- Opt in once per league. Existing leagues send nothing until an organizer enables it.
create table public.league_reminders (
  league_id uuid primary key references public.leagues(id) on delete cascade,
  hours_before integer not null check (hours_before in (0,24,48,72))
);
alter table public.league_reminders enable row level security;
revoke all on public.league_reminders from public, anon, authenticated;
grant select, insert, update(league_id,hours_before) on public.league_reminders to authenticated;
create policy "Organizers manage availability reminders" on public.league_reminders
  for all to authenticated using (public.is_league_organizer(league_id))
  with check (public.is_league_organizer(league_id));

alter table public.notification_outbox
  drop constraint notification_outbox_kind_check,
  add constraint notification_outbox_kind_check
    check(kind in ('dropout','match_full','match_reopened','pool','availability'));
create unique index one_availability_email on public.notification_outbox(session_id,recipient_id)
  where kind='availability';

-- Keep one-click unsubscribe and the queue on the same profile preference.
create or replace function public.wants_notice(p_profile uuid, p_kind text)
returns boolean language sql security definer set search_path='' stable as $$
  select coalesce((select case
    when p_kind in ('match_full','pool','availability') then ns.game_is_on
    when p_kind in ('dropout','match_reopened') then ns.someone_drops_out
    else true end
    from public.notification_settings ns where ns.profile_id=p_profile),true);
$$;

-- Same eligibility at queue and delivery. Catch late scheduling or a missed tick,
-- but never start nudging players in the final hour.
create view sevenbam_private.due_availability as
  select ls.id as session_id, r.profile_id as recipient_id, r.reminder_role
  from public.league_reminders cfg
  join public.leagues l on l.id=cfg.league_id
  join public.seasons s on s.league_id=l.id
  join public.league_sessions ls on ls.season_id=s.id
  -- A dual-role regular gets one regular RSVP request. Declining that
  -- invitation must not produce a second request to substitute.
  cross join lateral (
    select er.profile_id, case when er.shared then 'shared' else 'regular' end as reminder_role
    from public.effective_session_regulars er
    where er.session_id=ls.id and (
      (not er.shared and er.status is null) or
      (er.shared and exists(select from public.shared_registration_schedule sr
        where sr.session_id=ls.id and er.profile_id in (sr.first_player,sr.second_player) and not sr.answered))
    )
    union all
    select pm.id,'substitute' from sevenbam_private.pool_members(ls.id) pm
    join public.league_members lm on lm.league_id=l.id and lm.profile_id=pm.id
    where lm.is_substitute and not lm.is_regular and pm.reply is null and pm.seated_at is null
  ) r
  join public.notification_settings ns on ns.profile_id=r.profile_id
  join auth.users u on u.id=r.profile_id
  where cfg.hours_before>0 and l.archived_at is null and s.status='active'
    and ls.canceled_at is null and ls.date_time>now()+interval '1 hour'
    and ls.date_time<=now()+make_interval(hours=>cfg.hours_before)
    and ns.game_is_on
    and nullif(trim(u.email),'') is not null;
revoke all on sevenbam_private.due_availability from public, anon, authenticated;

create function sevenbam_private.queue_availability()
returns void language sql security definer set search_path='' as $$
  delete from public.notification_outbox n
    where n.kind='availability' and n.sent_at is null and n.attempts<5
      and not exists(select from sevenbam_private.due_availability d
        where d.session_id=n.session_id and d.recipient_id=n.recipient_id);
  insert into public.notification_outbox(kind,session_id,recipient_id,subject_id)
    select 'availability',d.session_id,d.recipient_id,d.recipient_id
    from sevenbam_private.due_availability d
    where not exists(select from public.notification_outbox n where n.kind='availability'
      and n.session_id=d.session_id and n.recipient_id=d.recipient_id)
    on conflict do nothing;
$$;
revoke all on function sevenbam_private.queue_availability() from public,anon,authenticated;

-- Re-read the current address and meetup details right before delivery.
create function public.pending_availability(p_id uuid)
returns table(notification jsonb, reminder_role text) language sql stable security definer set search_path='' as $$
  select to_jsonb(p),d.reminder_role from public.pending_notifications p
  join public.notification_outbox n on n.id=p.id
  join sevenbam_private.due_availability d on d.session_id=n.session_id and d.recipient_id=n.recipient_id
  where p.id=p_id and p.kind='availability';
$$;
revoke all on function public.pending_availability(uuid) from public,anon,authenticated;
grant execute on function public.pending_availability(uuid) to service_role;

-- Keep the existing minute job and Vault configuration. Ensure a reminder
-- error doesn't block unrelated emails.
alter function public.drain_notification_outbox() rename to dispatch_notification_outbox;
create function public.drain_notification_outbox()
returns void language plpgsql security definer set search_path='' as $$
begin
  begin
    perform sevenbam_private.queue_availability();
  exception when others then
    raise warning 'Availability queue failed: %', sqlerrm;
  end;
  perform public.dispatch_notification_outbox();
end;
$$;
revoke all on function public.drain_notification_outbox() from public,anon,authenticated;
