-- Version 1.0.2 of the iPhone app selects leagues.invite_token directly. Hiding
-- the column makes its Leagues and Leaderboard screens fail to load, and those
-- installs cannot be updated in step with the database. League members keep the
-- access they have today. Row level security still limits which leagues they can
-- read. Revoke this in a later migration once 1.0.2 is no longer in use.
grant select (invite_token) on public.leagues to authenticated;

-- The stored tag of a game the caller hosts. An update policy cannot see the row
-- as it was, but a stable function reads it from before the update.
create function public.host_keeps_league_tag(p_match_id uuid, p_league_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.matches m
    where m.id = p_match_id
      and m.host_id = (select auth.uid())
      and m.session_id is null
      and m.league_id = p_league_id
  );
$$;
revoke all on function public.host_keeps_league_tag(uuid, uuid) from public, anon;
grant execute on function public.host_keeps_league_tag(uuid, uuid) to authenticated;

-- A host who has left a league can still edit or cancel a game already tagged
-- with it. Tagging a game with a league still requires membership.
alter policy "Hosts can update their one-off matches." on public.matches
  with check (auth.uid() = host_id and session_id is null
    and (league_id is null or public.is_league_member(league_id)
      or public.host_keeps_league_tag(id, league_id)));
