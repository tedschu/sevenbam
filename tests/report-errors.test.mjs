import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reported } from '../supabase/functions/_shared/report-errors.ts';

const calls = [];
globalThis.Deno = { env: { get: (name) => (name === 'SUPABASE_URL' ? 'https://x.test' : 'key') } };
globalThis.fetch = async (_url, init) => { calls.push(JSON.parse(init.body)); if (calls.length > 2) throw new Error('down'); return new Response(null, { status: 204 }); };
console.error = () => {};
const ask = (answer) => reported('dues-checkout', answer)(new Request('https://x.test'));

test('server failures are saved, and the answer is passed on unchanged', async () => {
  assert.equal((await ask(() => Response.json({ ok: true }))).status, 200);
  assert.equal((await ask(() => Response.json({ error: 'season_full' }, { status: 409 }))).status, 409);
  assert.equal(calls.length, 0);

  const failed = await ask(() => Response.json({ error: 'stripe_unavailable' }, { status: 502 }));
  assert.deepEqual([failed.status, await failed.json()], [502, { error: 'stripe_unavailable' }]);
  assert.deepEqual(calls.at(-1), { p_place: 'dues-checkout', p_problem: 'Answered 502 stripe_unavailable' });

  // Anything that is not one of our short codes could hold something personal.
  await ask(() => Response.json({ error: 'No such customer: Ann Lee' }, { status: 500 }));
  assert.equal(calls.at(-1).p_problem, 'Answered 500');

  // A crash still gets an answer, even when the report itself cannot be saved.
  assert.equal((await ask(() => { throw new Error('boom'); })).status, 500);
  assert.equal(calls.at(-1).p_problem, 'Crashed: boom');
});
