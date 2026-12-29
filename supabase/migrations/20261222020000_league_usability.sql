-- Change the default for future seasons, never rewrite an existing season.
alter table public.seasons alter column count_substitutes set default false;

-- Remove a regular or substitute member without deleting played cards. Use
-- the same meetup lock as draws, seating, recruitment and attendance.
create function public.remove_league_member(p_league_id uuid, p_profile_id uuid)
returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_session uuid;
  confirmed_sessions uuid[];
  confirmed_partners uuid[];
  v_role text;
  v_released integer := 0;
begin
  if not public.is_league_organizer(p_league_id) or not exists (
    select from public.leagues where id=p_league_id and archived_at is null
  ) then
    raise exception 'Only organizers of an active league can remove members.';
  end if;

  -- Match the lock order used to create or end a shared registration.
  perform 1 from public.seasons where league_id=p_league_id order by id for update;
  perform 1 from public.league_sessions ls
  join public.seasons s on s.id=ls.season_id
  where s.league_id=p_league_id and ls.date_time>now()
  order by ls.id for update of ls;

  select role into v_role from public.league_members
    where league_id=p_league_id and profile_id=p_profile_id for update;
  if not found then raise exception 'This person is no longer a member.'; end if;
  if v_role='organizer' then
    raise exception 'Make this organizer a member before removing them.';
  end if;

  -- Release while the original chair, host and pool claim are still visible.
  -- Deleting membership then ends active pairs via end_shared_on_leave.
  for v_session in
    select distinct ls.id
    from public.matches m
    join public.league_sessions ls on ls.id=m.session_id
    join public.seasons s on s.id=ls.season_id
    join public.match_players mp on mp.match_id=m.id
    where s.league_id=p_league_id and ls.date_time>now()
      and ls.canceled_at is null and m.status in ('open','full')
      and mp.player_id=p_profile_id
    order by ls.id
  loop
    perform sevenbam_private.release_shared_seats(v_session,array[p_profile_id]);
    v_released := v_released+1;
  end loop;

  -- Capture confirmed partners before the membership trigger ends their pairs.
  -- An alternating assignment or a pending extra seat is not a confirmation.
  select array_agg(sr.session_id order by sr.session_id),
         array_agg(case when sr.first_player=p_profile_id then sr.second_player else sr.first_player end
                   order by sr.session_id)
    into confirmed_sessions,confirmed_partners
  from public.shared_registration_schedule sr
  join public.seasons s on s.id=sr.season_id
  join public.league_sessions ls on ls.id=sr.session_id
  where s.league_id=p_league_id and s.status='active' and ls.date_time>now()
    and ls.canceled_at is null and p_profile_id in (sr.first_player,sr.second_player)
    and sr.answered and (sr.extra='approved' or sr.primary_player<>p_profile_id)
    and not exists(select from public.matches where session_id=ls.id and status='completed');

  -- No lingering pool replies or pending notices for the removed member.
  delete from public.notification_outbox n using public.league_sessions ls,public.seasons s
    where n.session_id=ls.id and ls.season_id=s.id and s.league_id=p_league_id
      and n.recipient_id=p_profile_id and n.sent_at is null;
  delete from sevenbam_private.pool_notices n using public.league_sessions ls,public.seasons s
    where n.session_id=ls.id and ls.season_id=s.id and s.league_id=p_league_id
      and n.recipient=p_profile_id;
  delete from public.league_members where league_id=p_league_id and profile_id=p_profile_id;
  insert into public.session_attendance(session_id,profile_id,status)
    select session_id,partner,'in' from unnest(confirmed_sessions,confirmed_partners) as c(session_id,partner)
    on conflict(session_id,profile_id) do update set status='in',updated_at=now();
  return v_released;
end $$;
revoke all on function public.remove_league_member(uuid,uuid) from public,anon;
grant execute on function public.remove_league_member(uuid,uuid) to authenticated;

-- Possession of the valid token permits only a name and the caller’s own membership, not access
-- to the roster, venue, contacts or sessions. Invalid and archived links fail
-- in exactly the same way as redemption; the join rechecks the token.
create function public.preview_league_invite(p_token text)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_id uuid; v_name text; v_archived timestamptz;
begin
  if auth.uid() is null then raise exception 'Sign in to view this invitation.'; end if;
  select id,name,archived_at into v_id,v_name,v_archived from public.leagues where invite_token=btrim(p_token);
  if not found then raise exception 'That invite link is not valid. Ask your organizer for a new link.'; end if;
  if v_archived is not null then raise exception 'That league has been archived.'; end if;
  return jsonb_build_object('name',v_name,'memberLeagueId',
    case when public.is_league_member(v_id) then v_id end);
end $$;
revoke all on function public.preview_league_invite(text) from public,anon;
grant execute on function public.preview_league_invite(text) to authenticated;
