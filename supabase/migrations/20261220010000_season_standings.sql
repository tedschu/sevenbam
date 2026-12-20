-- A change to the rule re-tallies that season, without editing any cards.
alter table public.seasons add column count_substitutes boolean not null default true;
alter table public.match_players add column substitute_seat boolean not null default false;

-- Capture the capacity in which someone took a seat. Dual-role regulars
-- substitute when they opted out of the draw, and guests have no membership.
-- For pre-migration cards, missing membership alone is ambiguous (a former
-- regular may have left), so retain the score unless we have positive evidence.
create function sevenbam_private.is_sub_seat(p_match uuid, p_player uuid, backfill boolean)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((
    select case when backfill then
      r.status = 'confirmed' or (lm.is_substitute and not lm.is_regular)
      else lm.is_regular is not true or a.status = 'out' end
    from public.matches m
    left join public.league_members lm on lm.league_id=m.league_id and lm.profile_id=p_player
    left join public.session_attendance a on a.session_id=m.session_id and a.profile_id=p_player
    left join sevenbam_private.sub_replies r on r.session_id=m.session_id and r.profile_id=p_player
    where m.id=p_match and m.session_id is not null
  ), false);
$$;

update public.match_players set substitute_seat=true
where sevenbam_private.is_sub_seat(match_id, player_id, true);

create function sevenbam_private.record_seat_role()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  new.substitute_seat := sevenbam_private.is_sub_seat(new.match_id, new.player_id, false);
  return new;
end $$;
create trigger record_seat_role before insert on public.match_players
  for each row execute function sevenbam_private.record_seat_role();

-- Only the scoring RPCs may write scores. Hosts previously had raw UPDATE.
drop policy "Hosts can score their own matches." on public.match_players;
revoke update, insert on public.match_players from authenticated, anon;
grant insert (match_id, player_id) on public.match_players to authenticated;

-- Keep the league-wide board (including one-offs) as the null season.
-- Rank the actual table first. An ineligible winner does not make second
-- place a win. Only then filter contributions and add unranked members.
create view public.season_standings with (security_invoker = true) as
with placed as (
  select m.league_id, ls.season_id, mp.player_id, mp.score,
    mp.score_updated_at, mp.score_updated_by,
    rank() over (partition by m.id order by mp.score desc) as placement,
    (not mp.substitute_seat or s.count_substitutes) as eligible
  from public.matches m
  join public.match_players mp on mp.match_id=m.id
  left join public.league_sessions ls on ls.id=m.session_id
  left join public.seasons s on s.id=ls.season_id
  where m.status='completed' and mp.score is not null and m.league_id is not null
    and (m.session_id is null or s.id is not null)
), scopes as (
  select league_id, id as season_id, count_substitutes, status='active' as show_roster
  from public.seasons
  union all
  select id, null::uuid, true, true from public.leagues
), entries as (
  select sc.league_id, sc.season_id, lm.profile_id as player_id,
    null::integer as score, null::bigint as placement,
    null::timestamptz as score_updated_at, null::uuid as score_updated_by
  from scopes sc join public.league_members lm on lm.league_id=sc.league_id
  where sc.show_roster and (lm.is_regular or (lm.is_substitute and sc.count_substitutes))
  union all
  select sc.league_id, sc.season_id, p.player_id, p.score, p.placement,
    p.score_updated_at, p.score_updated_by
  from placed p join scopes sc on sc.league_id=p.league_id
    and (sc.season_id is null or sc.season_id=p.season_id)
  where p.eligible
)
select e.league_id, e.season_id, p.id as player_id, p.name, p.avatar_url,
  count(e.score)::int as games_played, coalesce(sum(e.score),0)::int as total_points,
  round(avg(e.score),1) as average_points,
  count(*) filter (where e.placement=1)::int as wins,
  round(avg(e.placement),2) as average_placement,
  (p.deleted_at is not null) as deleted,
  max(e.score_updated_at) as score_updated_at,
  (array_agg(updater.name order by e.score_updated_at desc nulls last)
    filter (where e.score is not null))[1] as score_updated_by_name
from entries e join public.profiles p on p.id=e.player_id
left join public.profiles updater on updater.id=e.score_updated_by
group by e.league_id, e.season_id, p.id
having p.deleted_at is null or count(e.score)>0;
grant select on public.season_standings to authenticated;

create or replace view public.league_standings with (security_invoker = true) as
select league_id, player_id, name, avatar_url, games_played, total_points,
  average_points, wins, average_placement, deleted, score_updated_at, score_updated_by_name
from public.season_standings where season_id is null;

-- Shared by individual and bulk entry. Recheck the locked schedule even
-- when the caller is working from a stale card.
create or replace function public.apply_match_scores(p_match_id uuid, p_scores jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_caller uuid := (select auth.uid());
  v_status text;
  v_start timestamptz;
  v_seated integer;
  v_supplied integer;
  v_unmatched integer;
begin
  select m.status, m.date_time into v_status, v_start
    from public.matches m
    where m.id = p_match_id
    for update;

  if v_status is null then
    raise exception 'Match not found.';
  end if;

  if v_status = 'canceled' then
    raise exception 'This match was canceled.';
  end if;

  if v_start > now() then
    raise exception 'Scores open at the scheduled start time.';
  end if;

  select count(*) into v_seated
    from public.match_players mp
    where mp.match_id = p_match_id;

  select count(*) into v_supplied from jsonb_array_elements(p_scores);

  -- Every seat must be accounted for, so a partial card cannot close a match and
  -- quietly leave someone on zero in the standings.
  if v_seated = 0 or v_supplied <> v_seated then
    raise exception 'Expected % scores, got %.', v_seated, v_supplied;
  end if;

  select count(*) into v_unmatched
    from jsonb_array_elements(p_scores) as entry
    where not exists (
      select 1 from public.match_players mp
      where mp.match_id = p_match_id
        and mp.player_id = (entry ->> 'player_id')::uuid
    );

  if v_unmatched > 0 then
    raise exception 'Scores submitted for % players who are not seated.', v_unmatched;
  end if;

  if (select count(distinct (entry ->> 'player_id')::uuid)
      from jsonb_array_elements(p_scores) entry
      where entry ->> 'score' is not null) <> v_seated then
    raise exception 'Provide one score for each seated player.';
  end if;

  -- `is distinct from` is what keeps the stamp honest. Re-saving a card to correct
  -- one number would otherwise re-date all four, and the line on the standings
  -- would claim somebody revised a score they only looked at.
  -- `clock_timestamp()` rather than `now()`, which is the transaction's start and
  -- so is identical for every write inside one. That is the wrong reading of "when
  -- was this last changed" whenever two cards are entered back to back, and it
  -- makes the difference unobservable in a test, where the whole run is one
  -- transaction.
  update public.match_players mp
    set score = (entry ->> 'score')::integer,
        score_updated_at = clock_timestamp(),
        score_updated_by = v_caller
    from jsonb_array_elements(p_scores) as entry
    where mp.match_id = p_match_id
      and mp.player_id = (entry ->> 'player_id')::uuid
      and mp.score is distinct from (entry ->> 'score')::integer;

  update public.matches
    set status = 'completed'
    where id = p_match_id;
end;
$$;

revoke all on function public.apply_match_scores(uuid, jsonb) from public, anon, authenticated;
