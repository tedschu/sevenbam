import test from 'node:test';
import assert from 'node:assert/strict';
import { setupLinkRequest } from '../supabase/functions/payments-setup/link.ts';

// The fields Stripe documents for version 2026-12-16.endive. It answers any other
// field with "invalid_fields", which stopped organizers from opening setup.
test('the setup link sends only fields Stripe accepts', () => {
  const { account, use_case: useCase, ...rest } = setupLinkRequest('acct_test', 'https://example.com/back');
  assert.deepEqual(rest, {});
  assert.equal(account, 'acct_test');
  assert.deepEqual(Object.keys(useCase).sort(), ['account_onboarding', 'type']);
  const allowed = ['collection_options', 'refresh_url', 'return_url'];
  assert.deepEqual(Object.keys(useCase.account_onboarding).filter((k) => !allowed.includes(k)), []);
  assert.equal(useCase.account_onboarding.refresh_url, 'https://example.com/back');
});
