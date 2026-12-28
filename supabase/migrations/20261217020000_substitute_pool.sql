-- A pool reply is per meetup. A posted chair is per drawn table and expires
-- with that table. Only the RPCs below can change these records.
create schema if not exists sevenbam_private;
revoke all on schema sevenbam_private from public, anon, authenticated;
create table sevenbam_private.sub_replies (
  session_id uuid references public.league_sessions on delete cascade,
  profile_id uuid references public.profiles on delete cascade,
  status text not null check (status in ('available','unavailable','confirmed')),
  claimed boolean not null default false,
  primary key (session_id, profile_id)
);
alter table public.matches add column pool_slots int not null default 0
  check (pool_slots between 0 and 4 and (pool_slots = 0 or (session_id is not null and not needs_sub)));

-- Store an in-app copy even when the recipient opted out of game emails.
create table sevenbam_private.pool_notices (
  id bigint generated always as identity primary key,
  session_id uuid not null references public.league_sessions on delete cascade,
  recipient uuid not null references public.profiles on delete cascade,
  message text not null,
  -- Null for pool-wide seat counts. Player updates have independent timers.
  subject_player uuid references public.profiles on delete cascade,
  change_name text,
  change_table int,
  is_release boolean not null default false,
  remaining_posts int,
  read_at timestamptz,
  visible_at timestamptz not null default now()
);
create index on sevenbam_private.pool_notices(session_id, recipient, id desc);
-- Keep each player's last change replaceable until the common deadline.
-- The latest id acknowledges the group. Snapshot names, tables and seat counts
-- so subsequent activity cannot rewrite already visible history.
create view sevenbam_private.visible_pool_notices as
  with changes as (
    select n.*,
      bool_or(is_release) over (partition by session_id,recipient,visible_at) as mixed,
      sum(case when is_release then -1 else 1 end)
        over (partition by session_id,recipient,visible_at,change_table) as table_balance
    from sevenbam_private.pool_notices n
    where change_name is not null and visible_at<=now()
  )
  select id,session_id,recipient,message,read_at,
    (subject_player is not null and subject_player<>recipient) as organizer_only
  from sevenbam_private.pool_notices where change_name is null and visible_at<=now()
  union all
  select max(id),session_id,recipient,
    case when count(*)=1 then max(message)
      else (case when bool_or(is_release) then 'Substitute update'
                 else count(*)||' substitutes claimed seats!' end)||E'\n'||
        string_agg(change_name||
          case when is_release then ' released a seat' when mixed then ' claimed a seat' else '' end||
          coalesce(' — Table '||change_table,''), E'\n'
          order by is_release,case when is_release then change_name end,id)||E'\n'||
        case max(remaining_posts)
          when 0 then case when bool_and(table_balance>=0 and change_table is not null)
            then 'All posted seats have been filled!' else 'No seats are currently posted.' end
          when 1 then '1 seat is still available.'
          else max(remaining_posts)||' seats are still available.' end
    end,
    case when bool_and(read_at is not null) then max(read_at) end,true as organizer_only
  from changes
  group by session_id,recipient,visible_at;
alter table public.notification_outbox
  drop constraint notification_outbox_kind_check,
  add constraint notification_outbox_kind_check check (kind in ('dropout','match_full','match_reopened','pool')),
  add column pool_message text,
  add column pool_organizer_only boolean not null default false,
  add column pool_available boolean not null default false,
  add column pool_receipt boolean not null default false,
  add column pool_claimants uuid[],
  add column pool_releases jsonb,
  add column pool_event text check (pool_event in ('posted','claimed','filled','reopened','closed'));
create unique index pending_pool_count on public.notification_outbox(session_id,recipient_id)
  where sent_at is null and pool_event is not null;

-- Keep in-app history. Suppress email only for the organizer performing
-- the action, including when they also appear among eligible substitutes.
-- Regular players and substitutes still receive their personal receipts.
create function sevenbam_private.wants_pool_email(p_session uuid, p_recipient uuid, p_kind text)
returns boolean language sql stable set search_path = '' as $$
  select public.wants_notice(p_recipient, p_kind) and (
    p_recipient is distinct from auth.uid() or not exists (
      select from public.league_sessions ls
      join public.seasons s on s.id=ls.season_id
      join public.league_members lm on lm.league_id=s.league_id
      where ls.id=p_session and lm.profile_id=p_recipient and lm.role='organizer'
    )
  );
$$;

create function sevenbam_private.notify_pool(p_session uuid, p_recipients uuid[], p_message text,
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

-- A declined regular may take a posted seat without enrolling in pool alerts
-- or becoming available for organizer assignment.
create function sevenbam_private.can_claim_as_regular(p_session uuid, p_player uuid)
returns boolean language sql stable set search_path = '' as $$
  select exists (
    select from public.session_attendance r
    join public.league_sessions ls on ls.id=r.session_id
    join public.seasons s on s.id=ls.season_id
    join public.league_members lm on lm.league_id=s.league_id and lm.profile_id=r.profile_id
    where r.session_id=p_session and r.profile_id=p_player and r.status='out'
      and lm.is_regular and not lm.is_substitute
      and not exists (
        select from public.matches m join public.match_players mp on mp.match_id=m.id
        where m.session_id=p_session and mp.player_id=p_player
      )
  );
$$;

-- A regular already expected at a table cannot also fill a second seat.
-- Returning to regular attendance automatically takes them off the available list.
create function sevenbam_private.pool_members(p_session uuid)
returns table (id uuid, name text, reply text, seated_at int)
language sql stable set search_path = '' as $$
  select lm.profile_id, coalesce(p.name,'Unnamed member'),
    case when chair.table_number is not null then 'confirmed'
         when r.status <> 'confirmed' then r.status end, chair.table_number
  from public.league_sessions ls
  join public.seasons s on s.id=ls.season_id
  join public.league_members lm on lm.league_id=s.league_id
  join public.profiles p on p.id=lm.profile_id and p.deleted_at is null
  left join sevenbam_private.sub_replies r on r.session_id=ls.id and r.profile_id=lm.profile_id
  left join public.session_attendance a on a.session_id=ls.id and a.profile_id=lm.profile_id
  left join lateral (
    select m.table_number from public.matches m join public.match_players mp on mp.match_id=m.id
    where m.session_id=ls.id and mp.player_id=lm.profile_id and m.status in ('open','full')
    limit 1
  ) chair on true
  where ls.id=p_session and (not lm.is_regular or a.status='out')
    and (lm.is_substitute or (r.status='confirmed' and chair.table_number is not null));
$$;

-- One read per season. Replies are private to the member and organizers.
create function public.season_sub_pool(p_season_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_object_agg(ls.id,jsonb_build_object(
    'can_claim_as_regular', eligibility.can_claim,
    'people',coalesce((select jsonb_agg(to_jsonb(pm) order by pm.name)
      from sevenbam_private.pool_members(ls.id) pm
      where me.role='organizer' or pm.id=me.profile_id),'[]'),
    'tables',coalesce((select jsonb_agg(jsonb_build_object(
      'id',m.id,'number',m.table_number,'free',chairs.free,'posted',least(chairs.free,m.pool_slots)
    ) order by m.table_number)
      from public.matches m
      cross join lateral (select public.match_seat_limit()-count(*) as free
        from public.match_players mp where mp.match_id=m.id) chairs
      where m.session_id=ls.id and m.status='open' and chairs.free>0
        and (me.role='organizer' or m.pool_slots>0)),'[]'),
    'notices',coalesce((select jsonb_agg(n.message order by n.id desc) from (
      select id,message from sevenbam_private.visible_pool_notices
      where session_id=ls.id and recipient=me.profile_id
        and (not organizer_only or me.role='organizer') order by id desc limit 5
    ) n),'[]')
  )), '{}')
  from public.league_sessions ls join public.seasons s on s.id=ls.season_id
  join public.league_members me on me.league_id=s.league_id and me.profile_id=auth.uid()
  cross join lateral (
    select sevenbam_private.can_claim_as_regular(ls.id, me.profile_id) as can_claim
  ) eligibility
  where s.id=p_season_id and (me.role='organizer' or me.is_substitute
    or eligibility.can_claim
    or exists(select from sevenbam_private.pool_members(ls.id) pm where pm.id=me.profile_id))
    and ls.date_time>now();
$$;
revoke all on function public.season_sub_pool(uuid) from public, anon;
grant execute on function public.season_sub_pool(uuid) to authenticated;

-- Callers hold the meetup lock. Replace only hidden updates, preserving
-- history that readers could already have seen, regardless of email opt-in.
create function sevenbam_private.notify_availability(
  p_session uuid, p_recipients uuid[], p_event text, p_message text default null
) returns void language plpgsql security definer set search_path = '' as $$
declare posted int;
begin
  -- During release the chair is reposted before the player leaves a full table.
  select coalesce(sum(pool_slots),0) into posted
    from public.matches where session_id=p_session and status in ('open','full');
  if p_event='reopened' then
    p_message:=posted||case when posted=1 then ' seat just opened up!' else ' seats just opened up!' end;
  end if;
  update sevenbam_private.pool_notices set remaining_posts=posted
  where session_id=p_session and change_name is not null and visible_at>now();
  delete from sevenbam_private.pool_notices where session_id=p_session and subject_player is null and visible_at>now();
  delete from public.notification_outbox
    where session_id=p_session and pool_event is not null and sent_at is null;
  with notices as (
    insert into sevenbam_private.pool_notices(session_id,recipient,message,visible_at)
    select p_session,p.id,p_message,
      case when p_event in ('claimed','filled','reopened') then now()+interval '3 minutes' else now() end
    from public.profiles p
    where p.id=any(p_recipients) and p.deleted_at is null
    returning recipient
  )
  insert into public.notification_outbox(kind,session_id,recipient_id,subject_id,pool_message,pool_event)
  select 'pool',p_session,recipient,coalesce(auth.uid(),recipient),p_message,p_event
  from notices where sevenbam_private.wants_pool_email(p_session,recipient,'pool');
end $$;

create function public.change_sub_pool(p_session_id uuid, p_action text,
  p_match_id uuid default null, p_player_id uuid default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  player uuid := case when p_action='assign' then p_player_id else actor end;
  league uuid;
  organizers uuid[];
  candidates uuid[];
  person record;
  t public.matches%rowtype;
  free int;
  note text;
begin
  -- Same lock order as draw, cancel, public recruitment and attendance.
  select l.id into league from public.league_sessions ls
  join public.seasons s on s.id=ls.season_id join public.leagues l on l.id=s.league_id
  where ls.id=p_session_id and ls.canceled_at is null and ls.date_time>now() and l.archived_at is null
  for update of ls;
  if league is null or not public.is_league_member(league)
     or exists(select from public.matches where session_id=p_session_id and status='completed') then
    raise exception 'This meetup is no longer open.';
  end if;
  if p_action is null or p_action not in ('post','close','assign','claim','available','unavailable','release') then
    raise exception 'Unknown substitute action.';
  end if;
  if p_action in ('post','close','assign') and not public.is_league_organizer(league) then
    raise exception 'Only organizers can manage openings.';
  end if;
  select array_agg(profile_id) into organizers from public.league_members
  where league_id=league and role='organizer';

  if p_action not in ('post','close') then
    perform 1 from public.league_members where league_id=league and profile_id=player for share;
    select * into person from sevenbam_private.pool_members(p_session_id) where id=player;
    if not found then
      -- Only a self-claim may bypass substitute enrollment. The locked table
      -- below must still have a posted seat and remaining capacity.
      if p_action <> 'claim' or not sevenbam_private.can_claim_as_regular(p_session_id, actor) then
        raise exception 'This player is not eligible to substitute.';
      end if;
      select coalesce(p.name,'Unnamed member') as name, null::text as reply, null::int as seated_at
        into strict person from public.profiles p where p.id=actor;
    end if;
    if p_action='release' then
      if person.seated_at is null then raise exception 'There is no seat to release.'; end if;
      perform public.set_session_attendance(p_session_id,'out');
      return;
    end if;
    if person.seated_at is not null then raise exception 'This player already has a seat.'; end if;
    -- A seat or a withdrawn offer supersedes this player's held availability email.
    if p_action in ('claim','assign','unavailable') then
      delete from sevenbam_private.pool_notices
        where session_id=p_session_id and recipient=player and subject_player is null and visible_at>now();
      delete from public.notification_outbox
      where session_id=p_session_id and subject_id=player and pool_available
        and sent_at is null and created_at > now()-interval '3 minutes';
    end if;
    if p_action in ('available','unavailable') then
      if person.reply=p_action then return; end if;
      insert into sevenbam_private.sub_replies values (p_session_id,actor,p_action,false)
      on conflict (session_id,profile_id) do update set status=excluded.status,claimed=false;
      perform sevenbam_private.notify_pool(p_session_id,organizers,person.name||' is '||p_action||' to sub.',
        p_available => (p_action='available'), p_notice_player => player);
      return;
    end if;
    if p_action='assign' and person.reply is distinct from 'available' then
      raise exception 'Choose a substitute who marked themselves available.';
    end if;
  end if;

  select * into t from public.matches where id=p_match_id and session_id=p_session_id
    and league_id=league and status in ('open','full') for update;
  if not found then raise exception 'That table is no longer available.'; end if;
  select public.match_seat_limit()-count(*) into free from public.match_players where match_id=t.id;
  select array_agg(id) into candidates from sevenbam_private.pool_members(p_session_id)
    where seated_at is null and reply is distinct from 'unavailable';

  if p_action in ('post','close') then
    if p_action='post' then
      if exists(select from public.matches where session_id=p_session_id and needs_sub) then
        raise exception 'Stop public recruiting before posting to the pool.';
      end if;
      if free<=t.pool_slots then raise exception 'No more seats to post at this table.'; end if;
      update public.matches set pool_slots=pool_slots+1 where id=t.id;
      note := 'A seat was posted for Table '||t.table_number||'.';
    else
      if t.pool_slots=0 then return; end if;
      update public.matches set pool_slots=0 where id=t.id;
      note := 'Pool openings closed for Table '||t.table_number||'.';
    end if;
    perform sevenbam_private.notify_availability(p_session_id,candidates,
      case when p_action='post' then 'posted' else 'closed' end,note);
    perform sevenbam_private.notify_pool(p_session_id,array(
      select unnest(organizers) except select unnest(candidates)),note);
    return;
  end if;

  if free<=0 or (p_action='claim' and (t.pool_slots<=0 or person.reply='unavailable')) then
    raise exception 'That opening is no longer available. Refresh the meetup.';
  end if;
  insert into sevenbam_private.sub_replies values(p_session_id,player,'confirmed',p_action='claim')
    on conflict (session_id,profile_id) do update set status='confirmed',claimed=excluded.claimed;
  insert into public.match_players(match_id,player_id) values(t.id,player);
  update public.matches set pool_slots=greatest(0,pool_slots-1) where id=t.id;
  perform sevenbam_private.notify_pool(p_session_id,organizers,
    person.name||case when p_action='claim' then ' claimed' else ' was assigned' end||' a seat at Table '||t.table_number||'.',
    p_claimant => case when p_action='claim' then player end, p_notice_player => player,
    p_table => t.table_number, p_change_name => case when p_action='claim' then person.name end);
  perform sevenbam_private.notify_pool(p_session_id,array[player],
    'Your seat at Table '||t.table_number||' is confirmed.', p_receipt => true, p_notice_player => player);
  if t.pool_slots>0 then
    select sum(pool_slots)::int into free from public.matches where session_id=p_session_id;
    note := case free
      when 0 then 'All seats have been filled!'
      when 1 then 'Only 1 seat left!'
      else (case when t.pool_slots=1 then 'All posted seats at Table '||t.table_number||' have been filled. '
                 else '' end) ||
           free||' seats are still available.'
      end;
    perform sevenbam_private.notify_availability(p_session_id,array_remove(candidates,player),
      case when free=0 then 'filled' else 'claimed' end,note);
  end if;
end $$;
revoke all on function public.change_sub_pool(uuid,text,uuid,uuid) from public, anon;
grant execute on function public.change_sub_pool(uuid,text,uuid,uuid) to authenticated;

-- Keep the privacy migration's guest pickup and public recruitment rules.
-- Private posted seats must go through change_sub_pool.
alter policy "Users can take an ordinary or member seat" on public.match_players
  rename to "Take a pickup or publicly offered member seat";

-- Release a seat under the meetup lock, before removing the player. Both
-- regular declines and substitute releases need the same notices and reposts.
create function sevenbam_private.handle_seat_release(
  p_session uuid, p_player uuid, p_notify_dropout boolean
) returns void language plpgsql security definer set search_path = '' as $$
declare
  t public.matches%rowtype;
  recipients uuid[];
  candidates uuid[];
  who text;
  was_claimed boolean;
  reopened boolean := false;
  note text;
begin
  select m.* into t from public.matches m join public.match_players mp on mp.match_id=m.id
    where m.session_id=p_session and mp.player_id=p_player limit 1 for update of m;
  select claimed into was_claimed from sevenbam_private.sub_replies
    where session_id=p_session and profile_id=p_player and status='confirmed';

  if not found then
    if p_notify_dropout then
      perform public.enqueue_dropout(p_player,p_session,t.id);
    end if;
    return;
  end if;

  -- Withdraw the claim even if the recipient opted out of release alerts.
  update public.notification_outbox set pool_claimants=array_remove(pool_claimants,p_player)
    where session_id=p_session and sent_at is null and p_player=any(pool_claimants);
  update sevenbam_private.sub_replies set status='unavailable',claimed=false
    where session_id=p_session and profile_id=p_player;
  select array_agg(lm.profile_id) into recipients from public.league_sessions ls
    join public.seasons s on s.id=ls.season_id
    join public.league_members lm on lm.league_id=s.league_id and lm.role='organizer'
    where ls.id=p_session and lm.profile_id<>p_player;
  select coalesce(name,'A substitute') into who from public.profiles where id=p_player;

  -- Never advertise a table that will disappear, or overlap public recruiting.
  if was_claimed and t.status in ('open','full')
    and exists(select from public.league_sessions ls join public.seasons s on s.id=ls.season_id
      join public.leagues l on l.id=s.league_id where ls.id=p_session
      and ls.canceled_at is null and ls.date_time>now() and l.archived_at is null)
    and not exists(select from public.matches where session_id=p_session
      and (needs_sub or status='completed'))
    and exists(select from public.match_players where match_id=t.id and player_id<>p_player)
  then
    update public.matches set pool_slots=pool_slots+1 where id=t.id
      and pool_slots < public.match_seat_limit()+1-(select count(*) from public.match_players where match_id=t.id);
    reopened := found;
  end if;

  note := who||' released a seat at Table '||t.table_number||'.';
  if reopened then
    note := note||' The seat is back in the substitute pool.';
    select array_agg(id) into candidates from sevenbam_private.pool_members(p_session)
      where id<>p_player and seated_at is null and reply is distinct from 'unavailable';
    perform sevenbam_private.notify_availability(p_session,candidates,'reopened');
  end if;
  perform sevenbam_private.notify_pool(p_session,recipients,coalesce(note,who||' released a substitute seat.'),'dropout',
    p_release => p_player, p_table => t.table_number, p_notice_player => p_player, p_change_name => who);
  perform sevenbam_private.notify_pool(p_session,array[p_player],
    coalesce('You released your seat at Table '||t.table_number||'.','You released your substitute seat.'), p_receipt => true, p_notice_player => p_player);
  -- Keep the regular host alert when the host isn't an organizer.
  if t.host_id<>p_player and not (t.host_id=any(coalesce(recipients,'{}')))
     and public.wants_notice(t.host_id,'dropout') then
    insert into public.notification_outbox(kind,recipient_id,subject_id,session_id,match_id)
      values('dropout',t.host_id,p_player,p_session,t.id);
  end if;
  return;
end $$;
revoke all on function sevenbam_private.handle_seat_release(uuid,uuid,boolean) from public, anon, authenticated;

create or replace function public.notice_session_dropout() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status <> 'out' then
    -- A returning regular no longer needs a seat from the pool.
    delete from sevenbam_private.pool_notices where session_id=new.session_id and visible_at>now()
      and ((recipient=new.profile_id and subject_player is null)
        or (subject_player=new.profile_id and change_name is null and recipient<>new.profile_id));
    delete from public.notification_outbox where session_id=new.session_id and sent_at is null
      and ((recipient_id=new.profile_id and pool_event is not null)
        or (subject_id=new.profile_id and pool_available));
    delete from sevenbam_private.sub_replies where session_id=new.session_id and profile_id=new.profile_id;
    return null;
  end if;

  perform sevenbam_private.handle_seat_release(
    new.session_id, new.profile_id, tg_op='INSERT' or old.status is distinct from 'out'
  );
  return null;
end $$;

-- Posts refer to the exact table the organizer chose. Never move one to a
-- different table silently or sell the same chair through both channels.
create function sevenbam_private.expire_posts() returns trigger
language plpgsql security definer set search_path = '' as $$
declare recipients uuid[];
begin
  if old.pool_slots>0 and exists(select from public.league_sessions where id=old.session_id) then
    select array_agg(id) into recipients from sevenbam_private.pool_members(old.session_id)
    where seated_at is null and reply is distinct from 'unavailable';
    delete from sevenbam_private.pool_notices where session_id=old.session_id and subject_player is null and visible_at>now();
    perform sevenbam_private.notify_pool(old.session_id,recipients,
      'Openings at Table '||old.table_number||' closed when the seating changed.');
  end if;
  if tg_op='UPDATE' then
    new.pool_slots:=0;
    return new;
  end if;
  return old;
end $$;
-- Manual seating reuses match ids and writes table_number even when the
-- number stays the same. The old offer may no longer fit that table.
create trigger expire_pool_posts before delete or update of table_number on public.matches
  for each row when (old.pool_slots>0) execute function sevenbam_private.expire_posts();

create function sevenbam_private.cancel_pool() returns trigger
language plpgsql security definer set search_path = '' as $$
declare recipients uuid[];
begin
  select array_agg(id) into recipients from sevenbam_private.pool_members(new.id)
    where reply in ('confirmed','available') or exists (
      select from public.matches where session_id=new.id and pool_slots>0);
  delete from sevenbam_private.pool_notices where session_id=new.id and visible_at>now();
  delete from public.notification_outbox where session_id=new.id and sent_at is null
    and (pool_receipt or pool_available);
  perform sevenbam_private.notify_pool(new.id,recipients,'This meetup was canceled. No substitutes are needed.');
  update public.matches set pool_slots=0 where session_id=new.id and pool_slots>0;
  return new;
end $$;
create trigger cancel_pool_on_cancellation after update of canceled_at on public.league_sessions
  for each row when (old.canceled_at is null and new.canceled_at is not null)
  execute function sevenbam_private.cancel_pool();

-- Refresh existing procedures while preserving their locking and score guards.
create or replace function public.draw_league_session(p_session_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_league uuid;
  v_when timestamptz;
  v_location text;
  v_detail text;
  v_latitude double precision;
  v_longitude double precision;
  v_time_zone text;
  v_seats integer := public.match_seat_limit();
  v_roster uuid[];
  v_subs uuid[];
  v_was_open boolean;
  v_count integer;
  v_regulars integer;
  v_tables integer;
  v_seatmates uuid[];
  v_match uuid;
  i integer;
begin
  select se.league_id, ls.date_time, ls.location, ls.location_detail,
         ls.latitude, ls.longitude, ls.time_zone
    into v_league, v_when, v_location, v_detail,
         v_latitude, v_longitude, v_time_zone
  from public.league_sessions ls
  join public.seasons se on se.id = ls.season_id
  where ls.id = p_session_id and ls.canceled_at is null
    and exists (select 1 from public.leagues l where l.id = se.league_id and l.archived_at is null)
  for update of ls;

  if v_league is null then
    raise exception 'Session not found.';
  end if;

  if not public.is_league_organizer(v_league) then
    raise exception 'Only a league organizer can draw the tables.';
  end if;

  if exists (
    select 1 from public.matches
    where session_id = p_session_id and status = 'completed'
  ) then
    raise exception 'A table in this session has already been played. Redrawing would erase its scores.';
  end if;

  -- Only previously seated, confirmed pool players survive a redraw.
  -- A regular returning to the draw is already included in v_roster.
  select array_agg(s.player_id order by random())
    into v_subs
  from (
    select distinct mp.player_id
    from public.match_players mp
    join public.matches m on m.id = mp.match_id
    join public.profiles p on p.id = mp.player_id
    where m.session_id = p_session_id
      and p.deleted_at is null
      and (exists (
        select from sevenbam_private.pool_members(p_session_id) pm
        join sevenbam_private.sub_replies r on r.session_id=p_session_id and r.profile_id=pm.id
        where pm.id=mp.player_id and r.status='confirmed'
      ) or not exists (
        select 1
        from public.league_members lm
        where lm.league_id = v_league
          and lm.profile_id = mp.player_id
      ))
  ) s;

  select coalesce(bool_or(m.needs_sub), false)
    into v_was_open
  from public.matches m
  where m.session_id = p_session_id;

  delete from public.matches where session_id = p_session_id;

  -- A regular who also substitutes still has one standing commitment.
  select array_agg(lm.profile_id order by random())
    into v_roster
  from public.league_members lm
  join public.profiles p on p.id = lm.profile_id
  where lm.league_id = v_league and lm.is_regular
    and p.deleted_at is null
    and not exists (
      select 1 from public.session_attendance sa
      where sa.session_id = p_session_id
        and sa.profile_id = lm.profile_id
        and sa.status = 'out'
    );

  v_count := coalesce(array_length(v_roster, 1), 0);

  if v_count = 0 then
    select count(*) into v_regulars
    from public.league_members lm
    join public.profiles p on p.id = lm.profile_id
    where lm.league_id = v_league and lm.is_regular and p.deleted_at is null;

    if v_regulars = 0 then
      raise exception 'Add a regular player before drawing tables.';
    end if;

    raise exception 'Everybody has said they cannot make this meetup.';
  end if;

  -- Deal regulars first so they host when possible.
  v_roster := v_roster || coalesce(v_subs, '{}'::uuid[]);
  v_count := array_length(v_roster, 1);

  v_tables := ceil(v_count::numeric / v_seats);

  for i in 1..v_tables loop
    select array_agg(v_roster[j])
      into v_seatmates
    from generate_series(i, v_count, v_tables) as g(j);

    insert into public.matches (
      host_id, date_time, location, location_detail, latitude, longitude, time_zone,
      league_id, session_id, table_number, status
    )
    values (
      v_seatmates[1], v_when, v_location, v_detail, v_latitude, v_longitude, v_time_zone,
      v_league, p_session_id, i, 'open'
    )
    returning id into v_match;

    if array_length(v_seatmates, 1) > 1 then
      insert into public.match_players (match_id, player_id)
      select v_match, unnest(v_seatmates[2:]);
    end if;
  end loop;

  if v_was_open then
    update public.matches m
    set needs_sub = true
    where m.session_id = p_session_id
      and m.status in ('open', 'full')
      and (select count(*) from public.match_players mp where mp.match_id = m.id) < v_seats;
  end if;

  -- Supersede held confirmations for the old tables after a reshuffle.
  delete from sevenbam_private.pool_notices where session_id=p_session_id and visible_at>now()
    and subject_player in (
      select id from sevenbam_private.pool_members(p_session_id) where seated_at is not null);
  delete from public.notification_outbox where session_id=p_session_id and pool_receipt
    and sent_at is null and recipient_id in (
      select id from sevenbam_private.pool_members(p_session_id) where seated_at is not null);
  perform sevenbam_private.notify_pool(p_session_id, array[pm.id],
    'Tables were reshuffled. You are now at Table '||pm.seated_at||'.')
  from sevenbam_private.pool_members(p_session_id) pm where pm.seated_at is not null;
  return v_tables;
end;
$$;

create or replace function public.open_session_to_subs(
  p_session_id uuid,
  p_open boolean
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_league uuid;
  v_seats integer := public.match_seat_limit();
  v_flagged integer;
begin
  select s.league_id
    into v_league
  from public.league_sessions ls
  join public.seasons s on s.id = ls.season_id
  where ls.id = p_session_id and ls.canceled_at is null
    and exists (select 1 from public.leagues l where l.id = s.league_id and l.archived_at is null)
  for update of ls;

  if v_league is null then
    raise exception 'That meetup no longer exists.';
  end if;

  if not public.is_league_organizer(v_league) then
    raise exception 'Only an organizer can ask for subs.';
  end if;

  if p_open and exists(select from public.matches where session_id=p_session_id and pool_slots>0) then
    raise exception 'Close posted pool seats before publishing to Browse.';
  end if;
  if p_open then
    update public.matches m
    set needs_sub = true
    where m.session_id = p_session_id
      and m.status in ('open', 'full')
      and (select count(*) from public.match_players mp where mp.match_id = m.id) < v_seats;
  else
    -- Closing clears every table in the meetup, including any that filled up in
    -- the meantime, so "we are covered" needs one tap rather than one per table.
    update public.matches m
    set needs_sub = false
    where m.session_id = p_session_id;
  end if;

  get diagnostics v_flagged = row_count;
  return v_flagged;
end;
$$;


create or replace function public.wants_notice(p_profile uuid, p_kind text)
returns boolean
language sql
-- Reads a table whose RLS deliberately shows a member only their own row, and is
-- called from triggers running as whoever happened to press the button.
security definer
set search_path = ''
stable
as $$
  select coalesce(
    (
      select case
        when p_kind in ('match_full','pool') then ns.game_is_on
        when p_kind in ('dropout', 'match_reopened') then ns.someone_drops_out
        else true
      end
      from public.notification_settings ns
      where ns.profile_id = p_profile
    ),
    true
  );
$$;

-- The mail worker reads the view without access to private pool replies.
-- NULL means this recipient is no longer eligible. Count only posted
-- chairs still available at send time, never unposted vacancies.
create function sevenbam_private.available_pool_seats(p_session uuid, p_recipient uuid)
returns int language sql stable security definer set search_path = '' as $$
  select coalesce(sum(least(t.pool_slots, greatest(0,public.match_seat_limit()-
    (select count(*) from public.match_players mp where mp.match_id=t.id)))),0)::int
  from public.matches t where t.session_id=p_session and t.pool_slots>0 and t.status='open'
  having exists(select from sevenbam_private.pool_members(p_session) pm
    where pm.id=p_recipient and pm.seated_at is null and pm.reply is distinct from 'unavailable')
    and not exists(select from public.matches m where m.session_id=p_session and m.status='completed');
$$;
revoke all on function sevenbam_private.available_pool_seats(uuid,uuid) from public, anon, authenticated;
grant execute on function sevenbam_private.available_pool_seats(uuid,uuid) to service_role;

create or replace view public.pending_notifications
with (security_invoker = off) as
  select
    n.id,
    n.kind,
    n.created_at,
    n.attempts,
    recipient.name as recipient_name,
    recipient_user.email as recipient_email,
    subject.name as subject_name,
    l.name as league_name,
    coalesce(ls.date_time, m.date_time) as date_time,
    coalesce(ls.location, m.location) as location,
    coalesce(ls.location_detail, m.location_detail) as location_detail,
    n.session_id,
    tally.going,
    tally.expected_tables,
    host.name as host_name,
    settings.unsubscribe_token,
    coalesce(ls.time_zone, m.time_zone) as time_zone,
    n.pool_message,
    (n.pool_message is null or (
      ls.date_time > now() and l.archived_at is null
      and case when n.pool_claimants is null then public.wants_notice(n.recipient_id,n.kind)
        else ls.canceled_at is null and (claims.players is not null or releases.players is not null) end
      and (n.pool_event is null or (ls.canceled_at is null and availability.seats is not null
        and case when n.pool_event='filled' then availability.seats=0
          when n.pool_event='closed' then true else availability.seats>0 end))
      and exists(select from public.league_members lm where lm.league_id=l.id
        and lm.profile_id=n.recipient_id and ((lm.is_substitute and n.kind='pool' and not n.pool_organizer_only and n.pool_claimants is null) or lm.role='organizer'))
    )) as deliverable,
    coalesce(availability.seats>0,false) as pool_can_claim,
    n.pool_event,
    availability.seats as pool_seats,
    claims.players as organizer_claims,
    releases.players as organizer_releases,
    case when n.pool_claimants is not null then
      (select coalesce(sum(mt.pool_slots),0)::int from public.matches mt
       where mt.session_id=n.session_id and mt.status='open')
    end as remaining_posts
  from public.notification_outbox n
  left join lateral (
    select jsonb_agg(jsonb_build_object('name',coalesce(p.name,'A substitute'),'table',mt.table_number)
      order by c.position) as players
    from unnest(n.pool_claimants) with ordinality as c(player,position)
    join public.profiles p on p.id=c.player and p.deleted_at is null
    join public.match_players mp on mp.player_id=c.player
    join public.matches mt on mt.id=mp.match_id and mt.session_id=n.session_id and mt.status in ('open','full')
    where public.wants_notice(n.recipient_id,'pool')
  ) claims on n.pool_claimants is not null
  left join lateral (
    select jsonb_agg(jsonb_build_object('name',coalesce(p.name,'A substitute'),'table',r.value)
      order by p.name,p.id) as players
    from jsonb_each(n.pool_releases) r
    join public.profiles p on p.id=r.key::uuid and p.deleted_at is null
    where public.wants_notice(n.recipient_id,'dropout')
  ) releases on n.pool_releases is not null
  left join lateral (
    select sevenbam_private.available_pool_seats(n.session_id,n.recipient_id) as seats
    where n.pool_event is not null offset 0
  ) availability on true
  join public.profiles recipient on recipient.id = n.recipient_id
  join auth.users recipient_user on recipient_user.id = n.recipient_id
  join public.profiles subject on subject.id = n.subject_id
  left join public.notification_settings settings on settings.profile_id = n.recipient_id
  left join public.league_sessions ls on ls.id = n.session_id
  left join public.matches m on m.id = n.match_id
  left join public.profiles host on host.id = m.host_id
  left join public.seasons s on s.id = ls.season_id
  left join public.leagues l on l.id = coalesce(s.league_id, m.league_id)
  left join lateral (
    select
      (count(lm.profile_id) - count(*) filter (where sa.status = 'out'))::int as going,
      greatest(
        0,
        ceil((count(lm.profile_id) - count(*) filter (where sa.status = 'out'))::numeric
             / public.match_seat_limit())
      )::int as expected_tables
    from public.league_members lm
    join public.profiles p on p.id = lm.profile_id and p.deleted_at is null
    left join public.session_attendance sa
      on sa.session_id = n.session_id and sa.profile_id = lm.profile_id
    where lm.league_id = s.league_id and lm.is_regular
  ) tally on n.session_id is not null
  where n.sent_at is null
    -- Organizer summaries and each player's latest receipt have independent timers.
    and ((n.pool_claimants is null and not n.pool_available and not n.pool_receipt) or n.created_at <= now()-interval '3 minutes')
    and (n.pool_event is null or n.created_at <= now() - case
      when n.pool_event in ('claimed','filled','reopened') then interval '3 minutes'
      when n.pool_event='posted' then interval '1 minute' else interval '0 minutes' end)
    and n.attempts < 5
    and recipient_user.email is not null;

create function sevenbam_private.clear_pool_replies() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from sevenbam_private.sub_replies r
  using public.league_sessions ls, public.seasons s
  where r.profile_id=old.profile_id and r.session_id=ls.id
    and ls.season_id=s.id and s.league_id=old.league_id
    and (tg_op='DELETE' or r.status<>'confirmed' or not exists (
      select from public.matches m join public.match_players mp on mp.match_id=m.id
      where m.session_id=r.session_id and mp.player_id=r.profile_id and m.status in ('open','full')
    ));

  -- A public opening can be taken without writing a private pool reply.
  -- Preserve the original claimed flag on private posts for release.
  if tg_op='UPDATE' then
    insert into sevenbam_private.sub_replies(session_id,profile_id,status,claimed)
    select m.session_id,mp.player_id,'confirmed',false
    from public.matches m join public.match_players mp on mp.match_id=m.id
    where m.league_id=old.league_id and m.session_id is not null
      and mp.player_id=old.profile_id and (not old.is_regular or exists (
        select from public.session_attendance a where a.session_id=m.session_id
          and a.profile_id=old.profile_id and a.status='out'
      )) and m.status in ('open','full')
    on conflict (session_id,profile_id) do nothing;
  end if;
  return old;
end $$;
create trigger clear_pool_replies_after_leave after delete on public.league_members
  for each row execute function sevenbam_private.clear_pool_replies();
create trigger clear_pool_replies_after_role_change after update of is_substitute on public.league_members
  for each row when (old.is_substitute and not new.is_substitute)
  execute function sevenbam_private.clear_pool_replies();
