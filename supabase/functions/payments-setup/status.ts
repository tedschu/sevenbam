export type SetupStatus = 'action_needed' | 'reviewing' | 'ready';

export type StripeAccount = {
  id: string;
  dashboard?: string | null;
  configuration?: {
    merchant?: { capabilities?: { card_payments?: { status?: string } | null } | null } | null;
  } | null;
};

/**
 * Reduces a Stripe account to the three states the app shows, following
 * https://docs.stripe.com/connect/track-account-onboarding
 *
 * Coming back from Stripe proves nothing, because "Save for later" returns the
 * same way as finishing. Only an active card capability counts as ready, and
 * only `pending` means Stripe needs nothing from the organizer. Anything else,
 * including a missing answer, sends them back to Stripe's page.
 */
export function setupStatus(account: StripeAccount): SetupStatus {
  const status = account.configuration?.merchant?.capabilities?.card_payments?.status;
  if (status === 'active') return 'ready';
  return status === 'pending' ? 'reviewing' : 'action_needed';
}
