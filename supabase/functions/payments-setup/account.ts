/**
 * The account Stripe opens for an organizer. Most run a friendly league, not a
 * business, so the business questions are answered here and they only confirm them.
 * They can change any answer on Stripe's page.
 *
 * Express means signing in with a code sent by text or email, with no password or
 * authenticator app. Stripe still collects its own fees and covers losses.
 */
export function accountRequest(email: string | undefined, include: string[]) {
  return {
    contact_email: email,
    dashboard: 'express',
    identity: { country: 'us', entity_type: 'individual' },
    configuration: {
      // 7999 is Stripe's code for recreation services.
      merchant: {
        mcc: '7999',
        // What players see on their card statement, so they recognize the charge.
        statement_descriptor: { descriptor: 'SEVEN BAM DUES' },
        capabilities: { card_payments: { requested: true } },
      },
    },
    defaults: {
      currency: 'usd',
      profile: {
        // Stripe asks for both, and most leagues have neither.
        business_url: 'https://sevenbam.com',
        doing_business_as: 'Seven Bam League Dues',
        product_description: 'Season dues for a recreational mahjong league. Each player pays a set fee per season toward running the league, such as the venue and supplies.',
      },
      responsibilities: { fees_collector: 'stripe', losses_collector: 'stripe' },
    },
    include,
  };
}
