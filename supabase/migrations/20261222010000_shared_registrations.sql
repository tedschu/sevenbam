-- Two regular members share a season registration, never an account or match score.
create table public.shared_registrations (
  id uuid primary key default gen_random_uuid(),
  season_id uuid not null references public.seasons(id) on delete cascade,
  first_player uuid not null references public.profiles(id),
  second_player uuid not null references public.profiles(id),
  check(first_player<>second_player),
  unique(id,season_id)
);
create table public.shared_registration_attendance (
  registration_id uuid not null references public.shared_registrations(id) on delete cascade,
  session_id uuid not null references public.league_sessions(id) on delete cascade,
  primary_player uuid references public.profiles(id),
  extra text not null check(extra in ('none','requested','approved')),
  primary key(registration_id,session_id),
  check(primary_player is not null or extra='none')
);
alter table public.shared_registrations enable row level security;
alter table public.shared_registration_attendance enable row level security;
create policy "Read shared registrations in your season" on public.shared_registrations for select to authenticated
  using (exists(select from public.seasons s where s.id=season_id and (public.is_league_member(s.league_id) or public.is_admin())));
create policy "Read shared attendance in your season" on public.shared_registration_attendance for select to authenticated
  using (exists(select from public.shared_registrations r where r.id=registration_id));
revoke all on public.shared_registrations,public.shared_registration_attendance from anon,authenticated;
grant select on public.shared_registrations,public.shared_registration_attendance to authenticated;

-- Default to alternating dates, including dates added to the season later.
create view public.shared_registration_schedule with(security_invoker=true) as
select r.id as registration_id,r.season_id,ls.id as session_id,r.first_player,r.second_player,
  case when a.registration_id is not null then a.primary_player
    when mod(ls.sequence,2)=1 then r.first_player else r.second_player end as primary_player,
  coalesce(a.extra,'none') as extra
from public.shared_registrations r join public.league_sessions ls on ls.season_id=r.season_id
left join public.shared_registration_attendance a on a.registration_id=r.id and a.session_id=ls.id;
grant select on public.shared_registration_schedule to authenticated;

-- One effective attendance roster for the summary, draw and eligibility checks.
-- A missing partner does not appear as an extra "out" when their partner plays.
create view public.effective_session_regulars with(security_invoker=true) as
select ls.id as session_id,lm.profile_id,
 case when sr.registration_id is null then a.status
      when sr.primary_player=lm.profile_id or sr.extra='approved' then 'in' else 'out' end as status,
 sr.registration_id is not null as shared,
 (sr.registration_id is null or sr.primary_player=lm.profile_id or sr.extra='approved'
   or (sr.primary_player is null and sr.first_player=lm.profile_id)) as counts_seat
from public.league_sessions ls join public.seasons s on s.id=ls.season_id
join public.league_members lm on lm.league_id=s.league_id and lm.is_regular
join public.profiles p on p.id=lm.profile_id and p.deleted_at is null
left join public.session_attendance a on a.session_id=ls.id and a.profile_id=lm.profile_id
left join public.shared_registration_schedule sr on sr.session_id=ls.id and lm.profile_id in(sr.first_player,sr.second_player);
grant select on public.effective_session_regulars to authenticated;

create or replace view public.session_attendance_summary with(security_invoker=true) as
select ls.id as session_id,count(r.profile_id) filter(where r.counts_seat)::int as roster,
 count(r.profile_id) filter(where r.counts_seat and r.status='out')::int as not_going,
 count(r.profile_id) filter(where r.status is distinct from 'out')::int as going,
 count(r.profile_id) filter(where r.status is null)::int as no_answer,
 ceil((count(r.profile_id) filter(where r.status is distinct from 'out'))::numeric / public.match_seat_limit())::int as expected_tables,
 count(r.profile_id) filter(where r.status='in')::int as confirmed,
 coalesce(bool_or(r.profile_id=auth.uid() and not r.shared),false) as is_regular
from public.league_sessions ls left join public.effective_session_regulars r on r.session_id=ls.id group by ls.id;

-- The season row serializes creating/deleting registrations. Meetup locks
-- serialize those operations with draws and attendance changes.
create function public.create_shared_registration(p_season_id uuid,p_first_player uuid,p_second_player uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare v_league uuid; v_id uuid;
begin
 select s.league_id into v_league from public.seasons s join public.leagues l on l.id=s.league_id
 where s.id=p_season_id and s.status='active' and l.archived_at is null for update of s;
 if v_league is null or not public.is_league_organizer(v_league) then raise exception 'Only organizers of an active season can create shared registrations.'; end if;
 perform 1 from public.league_sessions where season_id=p_season_id order by id for update;
 if p_first_player is null or p_second_player is null or p_first_player=p_second_player then raise exception 'Choose two different regular players.'; end if;
 perform 1 from public.league_members lm where lm.league_id=v_league and lm.profile_id in(p_first_player,p_second_player) order by lm.profile_id for share;
 if (select count(*) from public.league_members lm join public.profiles p on p.id=lm.profile_id where lm.league_id=v_league and lm.is_regular and p.deleted_at is null and lm.profile_id in(p_first_player,p_second_player))<>2 then raise exception 'Both players must be current regular members.'; end if;
 if exists(select from public.shared_registrations where season_id=p_season_id and (first_player in(p_first_player,p_second_player) or second_player in(p_first_player,p_second_player))) then raise exception 'A player can only share one registration per season.'; end if;
 if exists(select from public.matches m join public.league_sessions ls on ls.id=m.session_id join public.match_players mp on mp.match_id=m.id where ls.season_id=p_season_id and mp.player_id in(p_first_player,p_second_player)) then raise exception 'These players already have tables or scores in this season. Create the shared registration before their first draw.'; end if;
 insert into public.shared_registrations(season_id,first_player,second_player) values(p_season_id,p_first_player,p_second_player) returning id into v_id;
 -- Persist the initial schedule so editing/removing other meetups never flips an assigned date.
 insert into public.shared_registration_attendance(registration_id,session_id,primary_player,extra)
 select v_id,id,case when mod(sequence,2)=1 then p_first_player else p_second_player end,'none' from public.league_sessions where season_id=p_season_id;
 return v_id;
end $$;
create function public.remove_shared_registration(p_registration_id uuid)
returns void language plpgsql security definer set search_path='' as $$
declare r public.shared_registrations; v_league uuid;
begin
 select * into r from public.shared_registrations where id=p_registration_id;
 select s.league_id into v_league from public.seasons s join public.leagues l on l.id=s.league_id where s.id=r.season_id and s.status='active' and l.archived_at is null for update of s;
 if v_league is null or not public.is_league_organizer(v_league) then raise exception 'Only organizers of an active season can remove a shared registration.'; end if;
 perform 1 from public.league_sessions where season_id=r.season_id order by id for update;
 if exists(select from public.matches m join public.league_sessions ls on ls.id=m.session_id join public.match_players mp on mp.match_id=m.id where ls.season_id=r.season_id and mp.player_id in(r.first_player,r.second_player)) then raise exception 'A shared registration cannot be removed after either player has been seated. Their history must stay intact.'; end if;
 delete from public.shared_registrations where id=r.id;
end $$;
-- Keep attendance changes atomic with seating. Release a departing chair now;
-- adding a player is deliberately left to the organizer's normal redraw.
create function public.set_shared_registration_attendance(p_registration_id uuid,p_session_id uuid,p_choice text)
returns void language plpgsql security definer set search_path='' as $$
declare r public.shared_registration_schedule; v_league uuid; v_org boolean; v_primary uuid; v_extra text; v_table record; v_heir uuid; v_recipients uuid[]; v_name text;
begin
 select s.league_id into v_league from public.league_sessions ls join public.seasons s on s.id=ls.season_id join public.leagues l on l.id=s.league_id
 where ls.id=p_session_id and ls.canceled_at is null and ls.date_time>now() and s.status='active' and l.archived_at is null for update of ls;
 if v_league is null then raise exception 'That meetup is no longer editable.'; end if;
 select * into r from public.shared_registration_schedule where registration_id=p_registration_id and session_id=p_session_id;
 v_org:=public.is_league_organizer(v_league);
 if r.registration_id is null or not public.is_league_member(v_league) or (not v_org and auth.uid() not in(r.first_player,r.second_player)) then raise exception 'Only the organizer or shared players can change this registration.'; end if;
 if exists(select from public.matches where session_id=p_session_id and status='completed') then raise exception 'This meetup has already been scored.'; end if;
 v_primary:=r.primary_player; v_extra:='none';
 case p_choice
 when 'first' then v_primary:=r.first_player;
 when 'second' then v_primary:=r.second_player;
 when 'neither' then v_primary:=null;
 when 'both' then v_primary:=coalesce(r.primary_player,r.first_player); v_extra:=case when v_org or r.extra='approved' then 'approved' else 'requested' end;
 when 'approve' then if not v_org or r.extra<>'requested' then raise exception 'Only an organizer can approve a pending extra seat.'; end if; v_extra:='approved';
 when 'decline' then if not v_org or r.extra<>'requested' then raise exception 'Only an organizer can decline a pending extra seat.'; end if;
 else raise exception 'Invalid attendance choice.'; end case;
 if v_primary is not null and not exists(select from public.league_members lm join public.profiles p on p.id=lm.profile_id where lm.league_id=v_league and lm.is_regular and lm.profile_id=v_primary and p.deleted_at is null) then raise exception 'The selected player is no longer a regular member.'; end if;
 if v_extra<>'none' and (select count(*) from public.league_members lm join public.profiles p on p.id=lm.profile_id where lm.league_id=v_league and lm.is_regular and lm.profile_id in(r.first_player,r.second_player) and p.deleted_at is null)<>2 then raise exception 'Both players must still be regular members.'; end if;
 if v_primary is not distinct from r.primary_player and v_extra=r.extra then return; end if;
 insert into public.shared_registration_attendance values(p_registration_id,p_session_id,v_primary,v_extra)
 on conflict(registration_id,session_id) do update set primary_player=excluded.primary_player,extra=excluded.extra;
 for v_table in select m.id,m.host_id from public.matches m
 where m.session_id=p_session_id and m.status in('open','full') and exists(select from public.match_players mp where mp.match_id=m.id and mp.player_id in(r.first_player,r.second_player) and v_extra<>'approved' and mp.player_id is distinct from v_primary) order by m.id loop
   delete from public.match_players where match_id=v_table.id and player_id in(r.first_player,r.second_player) and v_extra<>'approved' and player_id is distinct from v_primary;
   if not exists(select from public.match_players where match_id=v_table.id and player_id=v_table.host_id) then
     select player_id into v_heir from public.match_players where match_id=v_table.id order by joined_at,player_id limit 1;
     if v_heir is null then delete from public.matches where id=v_table.id;
     else update public.matches set host_id=v_heir where id=v_table.id; end if;
   end if;
 end loop;
 -- Reuse existing organizer notifications, preferences and in-app update links.
 select concat_ws(' & ',p1.name,p2.name) into v_name from public.profiles p1 cross join public.profiles p2 where p1.id=r.first_player and p2.id=r.second_player;
 if v_extra='requested' then
   select array_agg(profile_id) into v_recipients from public.league_members where league_id=v_league and role='organizer';
   perform sevenbam_private.notify_pool(p_session_id,v_recipients,v_name||' requested a second seat. Review shared attendance.');
 elsif r.extra='requested' and v_org then
   perform sevenbam_private.notify_pool(p_session_id,array[r.first_player,r.second_player],case when v_extra='approved' then 'Your shared registration extra seat was approved.' else 'Your shared registration extra seat was not approved.' end);
 elsif not v_org then
   select array_agg(profile_id) into v_recipients from public.league_members where league_id=v_league and role='organizer';
   perform sevenbam_private.notify_pool(p_session_id,v_recipients,v_name||' updated shared attendance.');
 end if;
end $$;
revoke all on function public.create_shared_registration(uuid,uuid,uuid),public.remove_shared_registration(uuid),public.set_shared_registration_attendance(uuid,uuid,text) from public,anon;
grant execute on function public.create_shared_registration(uuid,uuid,uuid),public.remove_shared_registration(uuid),public.set_shared_registration_attendance(uuid,uuid,text) to authenticated;

-- New dates also receive an immutable initial assignment; the members can edit it.
create function sevenbam_private.seed_shared_registration_attendance() returns trigger language plpgsql security definer set search_path='' as $$
begin
 insert into public.shared_registration_attendance(registration_id,session_id,primary_player,extra)
 select r.id,new.id,case when mod(new.sequence,2)=1 then r.first_player else r.second_player end,'none'
 from public.shared_registrations r where r.season_id=new.season_id
 on conflict(registration_id,session_id) do nothing;
 return new;
end $$;
create trigger seed_shared_registration_attendance after insert on public.league_sessions for each row execute function sevenbam_private.seed_shared_registration_attendance();

-- Legacy attendance and Browse/other direct seating paths cannot bypass the pair.
create function sevenbam_private.guard_shared_attendance() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if exists(select from public.shared_registration_schedule r where r.session_id=new.session_id and new.profile_id in(r.first_player,r.second_player)) then raise exception 'Use shared registration attendance for this meetup.'; end if;
 return new;
end $$;
create trigger guard_shared_attendance before insert or update on public.session_attendance for each row execute function sevenbam_private.guard_shared_attendance();
create function sevenbam_private.guard_shared_seating() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if exists(select from public.matches m join public.shared_registration_schedule r on r.session_id=m.session_id where m.id=new.match_id and new.player_id in(r.first_player,r.second_player) and ((r.extra<>'approved' and r.primary_player is distinct from new.player_id) or not exists(select from public.league_members lm join public.profiles p on p.id=lm.profile_id where lm.league_id=m.league_id and lm.profile_id=new.player_id and lm.is_regular and p.deleted_at is null))) then raise exception 'This shared registration has not approved that player for the meetup.'; end if;
 return new;
end $$;
create trigger guard_shared_seating before insert on public.match_players for each row execute function sevenbam_private.guard_shared_seating();

create or replace function sevenbam_private.pool_members(p_session uuid)
returns table (id uuid, name text, reply text, seated_at int)
language sql stable set search_path = '' as $$
  select lm.profile_id, coalesce(p.name,'Unnamed member'),
    case when chair.table_number is not null then 'confirmed'
         when r.status <> 'confirmed' then r.status end, chair.table_number
  from public.league_sessions ls
  join public.seasons s on s.id=ls.season_id
  join public.league_members lm on lm.league_id=s.league_id and lm.is_substitute
  join public.profiles p on p.id=lm.profile_id and p.deleted_at is null
  left join sevenbam_private.sub_replies r on r.session_id=ls.id and r.profile_id=lm.profile_id
  left join public.session_attendance a on a.session_id=ls.id and a.profile_id=lm.profile_id
  left join lateral (
    select m.table_number from public.matches m join public.match_players mp on mp.match_id=m.id
    where m.session_id=ls.id and mp.player_id=lm.profile_id and m.status in ('open','full')
    limit 1
  ) chair on true
  where ls.id=p_session and (not lm.is_regular or a.status='out')
    and not exists(select from public.shared_registration_schedule sr where sr.session_id=ls.id and lm.profile_id in(sr.first_player,sr.second_player));
$$;


create or replace function public.draw_session_with_rule(p_session_id uuid, p_rule text)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_rule text;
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
  select coalesce(p_rule, ls.table_rule), se.league_id, ls.date_time, ls.location, ls.location_detail,
         ls.latitude, ls.longitude, ls.time_zone
    into v_rule, v_league, v_when, v_location, v_detail,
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
  select array_agg(r.profile_id order by random()) into v_roster
  from public.effective_session_regulars r where r.session_id=p_session_id and r.status is distinct from 'out';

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

  if v_rule = 'full' and v_count % v_seats <> 0 then
    raise exception 'Full tables need % more players. Choose another rule to seat everyone now.', v_seats - v_count % v_seats;
  end if;
  update public.league_sessions set table_rule = v_rule where id = p_session_id;

  v_tables := ceil(v_count::numeric / v_seats);

  for i in 1..v_tables loop
    if v_rule = 'pack' then
      v_seatmates := v_roster[(i-1)*v_seats+1:i*v_seats];
    else
      select array_agg(v_roster[j] order by j)
        into v_seatmates
      from generate_series(i, v_count, v_tables) as g(j);
    end if;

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


-- No score cards are rewritten. Shared rows are season-specific; league-wide
-- and all-match history still show the real individuals who played.
create view public.season_competition_standings with(security_invoker=true) as
with placed as (
 select m.session_id,m.status,ls.season_id,mp.player_id,mp.score,mp.score_updated_at,mp.score_updated_by,
 rank() over(partition by m.id order by mp.score desc nulls last) as placement
 from public.matches m join public.league_sessions ls on ls.id=m.session_id join public.match_players mp on mp.match_id=m.id
 where m.status<>'canceled'
), paired_meetups as (
 select r.id,p.session_id,avg(p.score) as score,avg(p.placement) as placement,
 bool_or(p.placement=1) as won,max(p.score_updated_at) as updated_at,
 (array_agg(p.score_updated_by order by p.score_updated_at desc nulls last))[1] as updated_by
 from public.shared_registrations r join placed p on p.season_id=r.season_id and p.player_id in(r.first_player,r.second_player)
 group by r.id,p.session_id
 having bool_and(p.status='completed' and p.score is not null)
), paired as (
 select s.league_id,r.season_id,r.id as player_id,concat_ws(' & ',coalesce(p1.name,'Unnamed member'),coalesce(p2.name,'Unnamed member')) as name,
 null::text as avatar_url,count(pm.score)::int as games_played,coalesce(sum(pm.score),0)::numeric as total_points,
 round(avg(pm.score),1) as average_points,count(*) filter(where pm.won)::int as wins,round(avg(pm.placement),2) as average_placement,
 false as deleted,max(pm.updated_at) as score_updated_at,
 (array_agg(updater.name order by pm.updated_at desc nulls last) filter(where pm.score is not null))[1] as score_updated_by_name,
 array[r.first_player,r.second_player] as shared_player_ids
 from public.shared_registrations r join public.seasons s on s.id=r.season_id
 join public.profiles p1 on p1.id=r.first_player join public.profiles p2 on p2.id=r.second_player
 left join paired_meetups pm on pm.id=r.id left join public.profiles updater on updater.id=pm.updated_by
 group by s.league_id,r.season_id,r.id,p1.name,p2.name,r.first_player,r.second_player
 having count(pm.score)>0 or bool_or(s.status='active')
)
select ss.league_id,ss.season_id,ss.player_id,ss.name,ss.avatar_url,ss.games_played,ss.total_points::numeric,ss.average_points,ss.wins,ss.average_placement,ss.deleted,ss.score_updated_at,ss.score_updated_by_name,null::uuid[] as shared_player_ids
from public.season_standings ss where not exists(select from public.shared_registrations r where r.season_id=ss.season_id and ss.player_id in(r.first_player,r.second_player))
union all select * from paired;
grant select on public.season_competition_standings to authenticated;

-- Capture the actual regular capacity of either approved shared player even if
-- their individual availability had previously been set to out.
create or replace function sevenbam_private.is_sub_seat(p_match uuid,p_player uuid,backfill boolean)
returns boolean language sql stable security definer set search_path='' as $$
 select coalesce((select case when backfill then r.status='confirmed' or (lm.is_substitute and not lm.is_regular)
 when sr.registration_id is not null then not coalesce(lm.is_regular,false) or (sr.extra<>'approved' and sr.primary_player is distinct from p_player)
 else lm.is_regular is not true or a.status='out' end
 from public.matches m left join public.league_members lm on lm.league_id=m.league_id and lm.profile_id=p_player
 left join public.session_attendance a on a.session_id=m.session_id and a.profile_id=p_player
 left join sevenbam_private.sub_replies r on r.session_id=m.session_id and r.profile_id=p_player
 left join public.shared_registration_schedule sr on sr.session_id=m.session_id and p_player in(sr.first_player,sr.second_player)
 where m.id=p_match and m.session_id is not null),false);
$$;

-- Explain each combined total using the untouched individual scorecards.
create view public.shared_registration_score_history with(security_invoker=true) as
select r.id as registration_id,r.season_id,ls.id as session_id,ls.sequence,ls.date_time,
 max(mp.score) filter(where mp.player_id=r.first_player) as first_score,
 max(mp.score) filter(where mp.player_id=r.second_player) as second_score,
 avg(mp.score) as combined_score
from public.shared_registrations r join public.league_sessions ls on ls.season_id=r.season_id
join public.matches m on m.session_id=ls.id and m.status<>'canceled'
join public.match_players mp on mp.match_id=m.id and mp.player_id in(r.first_player,r.second_player)
group by r.id,r.season_id,ls.id,ls.sequence,ls.date_time
having bool_and(m.status='completed' and mp.score is not null);
grant select on public.shared_registration_score_history to authenticated;
