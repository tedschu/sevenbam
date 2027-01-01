-- One email to whoever receives the dues when a card payment is disputed, because
-- Stripe only waits so long for an answer.
alter table public.dues_checkouts add column dispute_emailed_at timestamptz;

-- For the server only. Takes the one email a disputed payment gets, so repeated
-- messages from Stripe cannot send two. No row means do not send.
create function public.claim_dispute_email(p_account text, p_payment_intent text)
returns table (checkout uuid, email text, player_name text, league_id uuid, league_name text, amount_cents integer)
language plpgsql security definer set search_path = '' as $$
declare v public.dues_checkouts;
begin
  update public.dues_checkouts c set dispute_emailed_at = now()
    where c.stripe_account_id = p_account and c.stripe_payment_intent = p_payment_intent
      and c.status = 'paid' and c.disputed and c.dispute_emailed_at is null returning * into v;
  if not found then return; end if;
  return query select v.id, u.email::text, p.name::text, l.id, l.name::text, v.amount_cents
    from public.payment_accounts a
    join auth.users u on u.id = a.profile_id
    join public.seasons s on s.id = v.season_id
    join public.leagues l on l.id = s.league_id
    left join public.profiles p on p.id = v.profile_id
    where a.stripe_account_id = p_account and u.email is not null;
end $$;

-- For the server only: the email did not go out, so the next message may try again.
create function public.release_dispute_email(p_checkout uuid)
returns void language sql security definer set search_path = '' as $$
  update public.dues_checkouts set dispute_emailed_at = null where id = p_checkout;
$$;

revoke all on function public.claim_dispute_email(text, text), public.release_dispute_email(uuid) from public, anon, authenticated;
grant execute on function public.claim_dispute_email(text, text), public.release_dispute_email(uuid) to service_role;
