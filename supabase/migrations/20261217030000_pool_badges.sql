-- Count meetups, not individual messages. The latest notice id is the
-- high-water mark for this particular reader and meetup.
create index pool_unread_by_recipient on sevenbam_private.pool_notices(recipient, session_id, id desc)
  where read_at is null;

-- Keep the actor's receipt in history without badging their own action.
create function sevenbam_private.read_own_receipt() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.recipient = auth.uid() then new.read_at := now(); end if;
  return new;
end $$;
create trigger pool_receipt before insert on sevenbam_private.pool_notices
  for each row execute function sevenbam_private.read_own_receipt();

-- A specific email link may reopen a previously read notice. Badge queries
-- omit the parameter and still see only unread meetups.
create function public.unread_pool_updates(p_linked_session uuid default null)
returns table (
  notice_id text, session_id uuid, season_id uuid, league_id uuid,
  league_name text, date_time timestamptz, message text
)
language sql stable security definer set search_path = '' as $$
  select latest.id::text, latest.session_id, latest.season_id, latest.league_id,
         latest.name, latest.date_time, latest.message
  from (
    select distinct on (n.session_id) n.id, n.session_id, ls.season_id,
           l.id as league_id, l.name, ls.date_time, n.message
    from sevenbam_private.visible_pool_notices n
    join public.league_sessions ls on ls.id=n.session_id
    join public.seasons s on s.id=ls.season_id
    join public.leagues l on l.id=s.league_id
    join public.league_members lm on lm.league_id=l.id and lm.profile_id=n.recipient
    where n.recipient=auth.uid()
      and ((p_linked_session is null and n.read_at is null) or n.session_id=p_linked_session)
      and ((lm.is_substitute and not n.organizer_only) or lm.role='organizer')
      and l.archived_at is null and ls.date_time>now()
    order by n.session_id, n.id desc
  ) latest order by latest.id desc;
$$;

create function public.read_pool_updates(p_session_id uuid, p_notice_id text)
returns void language sql security definer set search_path = '' as $$
  update sevenbam_private.pool_notices
  set read_at=now()
  where recipient=auth.uid() and session_id=p_session_id
    and read_at is null and visible_at<=now() and id <= p_notice_id::bigint;
$$;
revoke all on function public.unread_pool_updates(uuid), public.read_pool_updates(uuid,text) from public, anon;
grant execute on function public.unread_pool_updates(uuid), public.read_pool_updates(uuid,text) to authenticated;
