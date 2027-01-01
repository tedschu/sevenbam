-- Deleting a season would normally cascade into meetups and partnerships.
-- Lock the parent before checking all child tables, including canceled dates.
create function public.remove_empty_season(p_season uuid, p_name text, p_next uuid)
returns void language plpgsql security definer set search_path='' as $$
declare target public.seasons; next_id uuid;
begin
  select s.* into target from public.seasons s join public.leagues l on l.id=s.league_id
    where s.id=p_season and l.archived_at is null and public.is_league_organizer(l.id)
    for update of l,s;
  if not found or target.status<>'active' or target.name is distinct from p_name then
    raise exception 'This season is no longer available for removal. Refresh your league.';
  end if;
  select id into next_id from public.seasons where league_id=target.league_id
    and id<>target.id and status='active' order by created_at desc,id desc limit 1 for update;
  if next_id is null or next_id is distinct from p_next then
    raise exception 'The remaining seasons have changed. Refresh your league.';
  end if;
  if exists(select from public.league_sessions where season_id=target.id)
    or exists(select from public.shared_registrations where season_id=target.id) then
    raise exception 'This season has meetups or shared registrations and cannot be removed.';
  end if;
  -- Stripe can confirm a payment late, so even an abandoned attempt is kept.
  if exists(select from public.season_dues where season_id=target.id)
    or exists(select from public.dues_checkouts where season_id=target.id)
    or exists(select from public.dues_payments where season_id=target.id) then
    raise exception 'This season has dues or payment history and cannot be removed.';
  end if;
  delete from public.seasons where id=target.id;
end $$;
revoke all on function public.remove_empty_season(uuid,text,uuid) from public,anon;
grant execute on function public.remove_empty_season(uuid,text,uuid) to authenticated;
