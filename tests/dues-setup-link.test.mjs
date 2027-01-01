import test from 'node:test';
import assert from 'node:assert/strict';
import { accountRequest } from '../supabase/functions/payments-setup/account.ts';
import { dashboardLinkRequest, setupLinkRequest } from '../supabase/functions/payments-setup/link.ts';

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

test('a new account answers the business questions and needs no password', () => {
  const sent = accountRequest('dana@example.com', ['configuration.merchant']);
  assert.equal(sent.dashboard, 'express');
  assert.equal(sent.identity.entity_type, 'individual');
  assert.match(sent.defaults.profile.product_description, /mahjong league/);
  assert.equal(sent.defaults.profile.business_url, 'https://sevenbam.com');
  assert.equal(sent.defaults.profile.doing_business_as, 'Seven Bam League Dues');
  // Seven Bam must never become responsible for an organizer's losses or Stripe's fees.
  assert.deepEqual(sent.defaults.responsibilities, { fees_collector: 'stripe', losses_collector: 'stripe' });
  assert.deepEqual(dashboardLinkRequest('acct_1', 'https://example.com/back').use_case,
    { type: 'account_dashboard', account_dashboard: { refresh_url: 'https://example.com/back' } });
});
