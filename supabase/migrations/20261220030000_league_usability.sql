-- Change the default for future seasons, never rewrite an existing season.
alter table public.seasons alter column count_substitutes set default false;

-- Remove a regular or substitute member without deleting played cards. Use
-- the same meetup lock as draws, seating, recruitment and attendance.
create function public.remove_league_member(p_league_id uuid, p_profile_id uuid)
returns integer
language plpgsql security definer set search_path = '' as $$
declare
  v_table record;
  v_heir uuid;
  v_role text;
  v_released integer := 0;
begin
  if not public.is_league_organizer(p_league_id) or not exists (
    select from public.leagues where id=p_league_id and archived_at is null
  ) then
    raise exception 'Only organizers of an active league can remove members.';
  end if;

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

  for v_table in
    select m.id,m.host_id
    from public.matches m
    join public.league_sessions ls on ls.id=m.session_id
    join public.seasons s on s.id=ls.season_id
    join public.match_players mp on mp.match_id=m.id
    where s.league_id=p_league_id and ls.date_time>now()
      and ls.canceled_at is null and m.status in ('open','full')
      and mp.player_id=p_profile_id
    order by m.id for update of m
  loop
    delete from public.match_players where match_id=v_table.id and player_id=p_profile_id;
    v_released := v_released+1;
    if v_table.host_id=p_profile_id then
      select player_id into v_heir from public.match_players
        where match_id=v_table.id order by joined_at,player_id limit 1;
      if v_heir is null then
        delete from public.matches where id=v_table.id;
      else
        update public.matches set host_id=v_heir where id=v_table.id;
      end if;
    end if;
  end loop;

  -- No lingering pool replies or pending notices for the removed member.
  delete from public.notification_outbox n using public.league_sessions ls,public.seasons s
    where n.session_id=ls.id and ls.season_id=s.id and s.league_id=p_league_id
      and n.recipient_id=p_profile_id and n.sent_at is null;
  delete from sevenbam_private.pool_notices n using public.league_sessions ls,public.seasons s
    where n.session_id=ls.id and ls.season_id=s.id and s.league_id=p_league_id
      and n.recipient=p_profile_id;
  delete from public.league_members where league_id=p_league_id and profile_id=p_profile_id;
  return v_released;
end $$;
revoke all on function public.remove_league_member(uuid,uuid) from public,anon;
grant execute on function public.remove_league_member(uuid,uuid) to authenticated;

-- Possession of the valid token permits only a league name preview, not access
-- to the roster, venue, contacts or sessions. Invalid and archived links fail
-- in exactly the same way as redemption; the join rechecks the token.
create function public.preview_league_invite(p_token text)
returns text
language plpgsql stable security definer set search_path = '' as $$
declare v_name text; v_archived timestamptz;
begin
  if auth.uid() is null then raise exception 'Sign in to view this invitation.'; end if;
  select name,archived_at into v_name,v_archived from public.leagues where invite_token=btrim(p_token);
  if not found then raise exception 'That invite link is not valid. Ask your organizer for a new link.'; end if;
  if v_archived is not null then raise exception 'That league has been archived.'; end if;
  return v_name;
end $$;
revoke all on function public.preview_league_invite(text) from public,anon;
grant execute on function public.preview_league_invite(text) to authenticated;
