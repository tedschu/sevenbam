-- One private inquiry per player and public league. Only the functions below
-- expose it. No membership, contact information or notifications are created.
create table public.league_interest (
  id uuid primary key default gen_random_uuid(),
  league_id uuid not null references public.leagues(id) on delete cascade,
  player_id uuid not null references public.profiles(id) on delete cascade,
  note text not null check (char_length(note) between 1 and 500 and note ~ '[^[:space:]]'),
  reply text check (char_length(reply) between 1 and 500 and reply ~ '[^[:space:]]'),
  created_at timestamptz not null default now(),
  -- Hides the note from every organizer. The player still sees it.
  dismissed_at timestamptz,
  unique (league_id, player_id)
);
create index league_interest_player on public.league_interest(player_id);
alter table public.league_interest enable row level security;
revoke all on public.league_interest from public, anon, authenticated;

create function public.send_league_interest(p_league uuid, p_note text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.leagues l where l.id=p_league and l.is_public
    and l.archived_at is null for update;
  if not found or public.is_league_member(p_league)
    or not exists (select 1 from public.profiles where id=auth.uid() and deleted_at is null)
  then raise exception 'Choose a public league you have not joined.'; end if;
  insert into public.league_interest(league_id,player_id,note)
  values (p_league,auth.uid(),btrim(p_note));
end $$;

create function public.league_interest_notes()
returns table (id uuid, league_id uuid, league_name text, player_name text, note text, reply text, sent boolean)
language sql stable security definer set search_path = '' as $$
  select n.id,n.league_id,l.name::text,p.name::text,n.note,n.reply,n.player_id=auth.uid()
  from public.league_interest n
  join public.leagues l on l.id=n.league_id
  join public.profiles p on p.id=n.player_id
  where (n.player_id=auth.uid() or (n.dismissed_at is null and public.is_league_organizer(n.league_id)))
    and p.deleted_at is null and l.archived_at is null and l.is_public
  order by n.created_at desc;
$$;

create function public.reply_league_interest(p_id uuid, p_reply text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.league_interest n set reply=btrim(p_reply)
  from public.leagues l where n.id=p_id and l.id=n.league_id
    and l.archived_at is null and l.is_public and public.is_league_organizer(l.id)
    and n.reply is null and p_reply is not null;
  if not found then raise exception 'This note is unavailable or already answered.'; end if;
end $$;

create function public.dismiss_league_interest(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.league_interest n set dismissed_at=coalesce(n.dismissed_at,now())
  where n.id=p_id and public.is_league_organizer(n.league_id);
  if not found then raise exception 'This note is unavailable.'; end if;
end $$;

create function public.withdraw_league_interest(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  delete from public.league_interest where id=p_id and player_id=auth.uid();
  if not found then raise exception 'This note is unavailable.'; end if;
end $$;

-- A note stops being relevant once its author joins. Clear private text
-- when a player closes their account or a listing leaves the directory.
create function public.clear_league_interest() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_table_name='league_members' then
    delete from public.league_interest where league_id=new.league_id and player_id=new.profile_id;
  elsif tg_table_name='profiles' then
    delete from public.league_interest where player_id=new.id;
  else
    delete from public.league_interest where league_id=new.id;
  end if;
  return new;
end $$;
create trigger clear_interest_on_join after insert on public.league_members
for each row execute function public.clear_league_interest();
create trigger clear_interest_on_close after update of deleted_at on public.profiles
for each row when (new.deleted_at is not null) execute function public.clear_league_interest();
create trigger clear_interest_on_unlist after update of is_public, archived_at on public.leagues
for each row when (not new.is_public or new.archived_at is not null) execute function public.clear_league_interest();

revoke all on function public.clear_league_interest() from public,anon,authenticated;
revoke all on function public.send_league_interest(uuid,text), public.league_interest_notes(),
  public.reply_league_interest(uuid,text), public.withdraw_league_interest(uuid),
  public.dismiss_league_interest(uuid) from public,anon;
grant execute on function public.send_league_interest(uuid,text), public.league_interest_notes(),
  public.reply_league_interest(uuid,text), public.withdraw_league_interest(uuid),
  public.dismiss_league_interest(uuid) to authenticated;
