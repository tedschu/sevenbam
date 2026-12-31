-- Resolve recipients at draft time, even if the organizer left the screen open.
create function public.availability_reminder_contacts(p_session_id uuid)
returns table(name text, email text)
language sql stable security definer set search_path = '' as $$
  select p.name, u.email::text
  from public.league_sessions ls
  join public.seasons s on s.id=ls.season_id
  join public.leagues l on l.id=s.league_id
  join public.effective_session_regulars r on r.session_id=ls.id
  join public.profiles p on p.id=r.profile_id
  join auth.users u on u.id=p.id
  where ls.id=p_session_id and public.is_league_organizer(l.id)
    and ls.canceled_at is null and ls.date_time>now() and l.archived_at is null
    and r.status is null and not r.shared and p.id<>auth.uid() and u.email is not null
  order by p.name;
$$;
revoke all on function public.availability_reminder_contacts(uuid) from public, anon;
grant execute on function public.availability_reminder_contacts(uuid) to authenticated;
