const EveryMs = 5_000;
const MaxChecks = 24;

/**
 * How long to wait before asking Stripe again, or null to stop. Only a review
 * finishes by itself. After about two minutes the organizer can ask by hand.
 */
export function nextCheck(status: string | undefined, isPayee: boolean | undefined, checks: number) {
  return status === 'reviewing' && isPayee && checks < MaxChecks ? EveryMs : null;
}
