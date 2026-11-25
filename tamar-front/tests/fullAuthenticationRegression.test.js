import test from 'node:test';
import assert from 'node:assert/strict';
import { runAuthenticationRetry } from '../src/features/auth/startupRetry.js';
import { createSharePointCurrentUserAdapter } from '../src/features/auth/sharepoint/sharePointProfile.js';

test('startup stops after five transient failures and allows an explicit fresh attempt', async () => {
    let calls = 0;
    const error = Object.assign(new Error('Gateway unavailable'), { status: 503 });
    await assert.rejects(runAuthenticationRetry(async () => { calls++; throw error; }, {
        wait: async () => { if (calls > 5) throw new Error('Unbounded authentication retry'); }, random: () => 0
    }), e => e === error);
    assert.equal(calls, 5);
    assert.equal(await runAuthenticationRetry(async () => 'fresh'), 'fresh');
});

test('SharePoint default deadline allows a thirty-second integration and bounds a missing result', async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    let success;
    const adapter = createSharePointCurrentUserAdapter({ getCurrentUser: () => new Promise(resolve => { success = resolve; }) });
    const pending = adapter.load();
    // Attach before advancing time so a premature timeout is an assertion failure.
    const result = pending.then(profile => ({ profile }), error => ({ error }));
    await Promise.resolve();
    t.mock.timers.tick(30000);
    success({ personalNumber: '000123' });
    assert.equal((await result).profile?.personalNumber, '000123');
    const missing = assert.rejects(adapter.load(), { code: 'SP_REQUEST_TIMEOUT' });
    t.mock.timers.tick(35000);
    await missing;
});
