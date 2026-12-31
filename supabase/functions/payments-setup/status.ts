export type SetupStatus = 'action_needed' | 'reviewing' | 'ready';

export type StripeAccount = {
  id: string;
  configuration?: {
    merchant?: { capabilities?: { card_payments?: { status?: string } | null } | null } | null;
  } | null;
  requirements?: {
    entries?: {
      awaiting_action_from?: string;
      minimum_deadline?: { status?: string } | null;
    }[] | null;
  } | null;
};

/**
 * Reduces a Stripe account to the three states the app shows.
 *
 * Coming back from Stripe proves nothing, because "Save for later" returns the
 * same way as finishing. Only an active card capability counts as ready.
 */
export function setupStatus(account: StripeAccount): SetupStatus {
  if (account.configuration?.merchant?.capabilities?.card_payments?.status === 'active') {
    return 'ready';
  }
  const entries = account.requirements?.entries;
  // Missing details are not the same as an empty list. Ask again, do not assume.
  if (!entries) return 'action_needed';
  const waitingOnOrganizer = entries.some(
    (entry) =>
      entry.awaiting_action_from === 'user' &&
      entry.minimum_deadline?.status !== 'eventually_due'
  );
  return waitingOnOrganizer ? 'action_needed' : 'reviewing';
}
