-- Invites by email. An organizer names an address, and whoever signs in with that
-- confirmed address sees the invite. Nothing here tells an organizer whether an
-- address has an account, or that someone said no.
create table public.league_invites (
  id uuid primary key default gen_random_uuid(),
  league_id uuid not null references public.leagues(id) on delete cascade,
  email text not null check (email = lower(btrim(email)) and char_length(email) <= 254
    and email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'),
  invited_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  -- When the one email was sent, or deliberately not sent.
  email_handled_at timestamptz,
  declined_at timestamptz,
  canceled_at timestamptz,
  unique (league_id, email)
);
create index league_invites_email on public.league_invites(email);
create index league_invites_sender on public.league_invites(invited_by, created_at);
alter table public.league_invites enable row level security;
revoke all on public.league_invites from public, anon, authenticated;

-- The caller's own confirmed address, or null.
create function sevenbam_private.my_confirmed_email()
returns text language sql stable security definer set search_path = '' as $$
  select lower(btrim(u.email)) from auth.users u
  join public.profiles p on p.id = u.id and p.deleted_at is null
  where u.id = auth.uid() and u.email_confirmed_at is not null;
$$;

create function public.invite_to_league(p_league uuid, p_email text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_email text := lower(btrim(p_email));
  v_invite public.league_invites;
begin
  -- One at a time per organizer, so the daily limit holds.
  perform 1 from public.profiles where id = auth.uid() for update;
  if not public.is_league_organizer(p_league)
    or not exists (select from public.leagues where id = p_league and archived_at is null)
  then raise exception 'Only an organizer can invite players.'; end if;
  if v_email is null or char_length(v_email) > 254 or v_email !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'
  then raise exception 'Enter a valid email address.'; end if;
  -- Organizers can already see their members' addresses.
  if exists (select from public.league_members m join auth.users u on u.id = m.profile_id
    where m.league_id = p_league and lower(btrim(u.email)) = v_email)
  then raise exception 'That person is already in this league.'; end if;

  select * into v_invite from public.league_invites where league_id = p_league and email = v_email for update;
  if found then
    if v_invite.canceled_at is null and v_invite.email_handled_at is not null
    then raise exception 'You already invited that address.'; end if;
    -- Inviting again after a cancel shows the invite again, without a second email.
    if v_invite.canceled_at is not null then
      update public.league_invites set canceled_at = null, declined_at = null where id = v_invite.id;
    end if;
    return v_invite.id;
  end if;

  if (select count(*) from public.league_invites
    where invited_by = auth.uid() and created_at > now() - interval '1 day') >= 30
  then raise exception 'You can invite 30 people a day. Share the invite link for a bigger group.'; end if;
  insert into public.league_invites (league_id, email, invited_by) values (p_league, v_email, auth.uid())
    returning * into v_invite;
  return v_invite.id;
end $$;

-- For the server only. Takes the one email an invite gets, so two taps cannot send
-- two. No row means do not send, and the organizer is not told why.
create function public.claim_invite_email(p_invite uuid)
returns table (email text, league_name text, organizer_name text)
language plpgsql security definer set search_path = '' as $$
declare v public.league_invites;
begin
  update public.league_invites i set email_handled_at = now()
    where i.id = p_invite and i.email_handled_at is null and i.canceled_at is null returning * into v;
  if not found then return; end if;
  -- At most three invite emails a day to one address, from everyone together.
  if (select count(*) from public.league_invites i
    where i.email = v.email and i.id <> v.id and i.email_handled_at > now() - interval '1 day') >= 3
  then return; end if;
  -- Someone who turned off every email gets none of these either.
  if exists (select from auth.users u join public.notification_settings n on n.profile_id = u.id
    where lower(btrim(u.email)) = v.email and not n.game_is_on and not n.someone_drops_out)
  then return; end if;
  return query select v.email, l.name::text, p.name::text
    from public.leagues l left join public.profiles p on p.id = v.invited_by
    where l.id = v.league_id and l.archived_at is null;
end $$;

-- For the server only: the email did not go out, so the organizer can try again.
create function public.release_invite_email(p_invite uuid)
returns void language sql security definer set search_path = '' as $$
  update public.league_invites set email_handled_at = null where id = p_invite;
$$;

create function public.league_invite_list(p_league uuid)
returns table (id uuid, email text, invited_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select i.id, i.email, i.created_at from public.league_invites i
  where i.league_id = p_league and i.canceled_at is null and public.is_league_organizer(p_league)
  order by i.created_at desc, i.email;
$$;

create function public.cancel_league_invite(p_invite uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.league_invites i set canceled_at = now()
    where i.id = p_invite and i.canceled_at is null and public.is_league_organizer(i.league_id);
  if not found then raise exception 'That invite is no longer there.'; end if;
end $$;

-- What an invited person sees before joining. The date only, never the address.
create function public.my_league_invites()
returns table (id uuid, league_id uuid, league_name text, organizer_name text, next_meetup timestamptz, dues_cents integer)
language sql stable security definer set search_path = '' as $$
  select i.id, l.id, l.name::text, p.name::text,
    (select min(ls.date_time) from public.league_sessions ls join public.seasons s on s.id = ls.season_id
      where s.league_id = l.id and s.status = 'active' and ls.canceled_at is null and ls.date_time > now()),
    (select public.season_dues_price(s.id, 'regular') from public.seasons s
      join public.season_dues d on d.season_id = s.id
      join public.dues_test_leagues t on t.league_id = s.league_id
      where s.league_id = l.id and s.status = 'active' order by s.created_at desc limit 1)
  from public.league_invites i
  join public.leagues l on l.id = i.league_id and l.archived_at is null
  left join public.profiles p on p.id = i.invited_by and p.deleted_at is null
  where i.email = sevenbam_private.my_confirmed_email() and i.canceled_at is null and i.declined_at is null
    and not public.is_league_member(l.id)
  order by i.created_at desc;
$$;

create function public.answer_league_invite(p_invite uuid, p_join boolean)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_league uuid;
begin
  select i.league_id into v_league from public.league_invites i
    join public.leagues l on l.id = i.league_id and l.archived_at is null
    where i.id = p_invite and i.email = sevenbam_private.my_confirmed_email()
      and i.canceled_at is null and i.declined_at is null for update of i;
  if not found or p_join is null then raise exception 'This invite is no longer available.'; end if;
  if p_join then
    insert into public.league_members (league_id, profile_id, role) values (v_league, auth.uid(), 'member')
      on conflict (league_id, profile_id) do nothing;
  else
    update public.league_invites set declined_at = now() where id = p_invite;
  end if;
  return v_league;
end $$;

-- Joining any way, or closing an account, removes the address from here.
create function sevenbam_private.clear_league_invites()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_table_name = 'league_members' then
    delete from public.league_invites i using auth.users u
      where u.id = new.profile_id and i.league_id = new.league_id and i.email = lower(btrim(u.email));
  else
    delete from public.league_invites where email = lower(btrim(old.email));
  end if;
  return null;
end $$;
create trigger clear_invite_on_join after insert on public.league_members
  for each row execute function sevenbam_private.clear_league_invites();
create trigger clear_invites_on_close after delete on auth.users
  for each row execute function sevenbam_private.clear_league_invites();

revoke all on function sevenbam_private.my_confirmed_email(), sevenbam_private.clear_league_invites(),
  public.claim_invite_email(uuid), public.release_invite_email(uuid) from public, anon, authenticated;
grant execute on function public.claim_invite_email(uuid), public.release_invite_email(uuid) to service_role;
revoke all on function public.invite_to_league(uuid, text), public.league_invite_list(uuid),
  public.cancel_league_invite(uuid), public.my_league_invites(), public.answer_league_invite(uuid, boolean) from public, anon;
grant execute on function public.invite_to_league(uuid, text), public.league_invite_list(uuid),
  public.cancel_league_invite(uuid), public.my_league_invites(), public.answer_league_invite(uuid, boolean) to authenticated;
