/** What Stripe needs to open its setup page. It refuses any field it does not know. */
export function setupLinkRequest(account: string, back: string) {
  return {
    account,
    use_case: {
      type: 'account_onboarding',
      account_onboarding: {
        collection_options: { fields: 'eventually_due' },
        return_url: back,
        refresh_url: back,
      },
    },
  };
}
