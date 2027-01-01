/** What Stripe needs to open its setup page. It refuses any field it does not know. */
export function setupLinkRequest(account: string, back: string) {
  return {
    account,
    use_case: {
      type: 'account_onboarding',
      account_onboarding: {
        // Only what is needed now. Stripe asks for more later if a league takes enough to need it.
        collection_options: { fields: 'currently_due' },
        return_url: back,
        refresh_url: back,
      },
    },
  };
}

/** A single-use link to the organizer's own Stripe dashboard. */
export function dashboardLinkRequest(account: string, back: string) {
  return { account, use_case: { type: 'account_dashboard', account_dashboard: { refresh_url: back } } };
}
