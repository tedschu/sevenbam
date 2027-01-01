-- Lets the app say why an emailed invite is not showing. The id comes from the
-- email itself. The answer never includes the address, the league or the organizer.
create function public.email_invite_state(p_invite uuid)
returns text language sql stable security definer set search_path = '' as $$
  select coalesce((
    select case
      when public.is_league_member(i.league_id) then 'joined'
      when i.email is distinct from sevenbam_private.my_confirmed_email() then 'other_address'
      when i.declined_at is not null then 'gone'
      else 'waiting' end
    from public.league_invites i
    join public.leagues l on l.id = i.league_id and l.archived_at is null
    where i.id = p_invite and i.canceled_at is null), 'gone');
$$;
revoke all on function public.email_invite_state(uuid) from public, anon;
grant execute on function public.email_invite_state(uuid) to authenticated;
