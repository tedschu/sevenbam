-- The app cannot see an invite link being pasted into a group text, so the
-- organizer says so. It only decides whether the setup checklist is finished.
-- No column grant: members cannot read it, and organizers ask through the function.
alter table public.leagues add column link_shared_at timestamptz;

create function public.league_link_shared(p_league uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select from public.leagues l
    where l.id = p_league and l.link_shared_at is not null and public.is_league_organizer(p_league));
$$;

create function public.mark_league_link_shared(p_league uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.leagues set link_shared_at = coalesce(link_shared_at, now())
    where id = p_league and archived_at is null and public.is_league_organizer(p_league);
  if not found then raise exception 'Only an organizer can change this league.'; end if;
end $$;

revoke all on function public.league_link_shared(uuid), public.mark_league_link_shared(uuid) from public, anon;
grant execute on function public.league_link_shared(uuid), public.mark_league_link_shared(uuid) to authenticated;
