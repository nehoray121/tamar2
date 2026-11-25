import test from 'node:test';
import assert from 'node:assert/strict';
import { authenticationRetryDelay, isTransientAuthenticationError, runAuthenticationRetry, waitForAuthenticationRetry } from '../src/features/auth/startupRetry.js';
import { createRuntimeOrganizationApi } from '../src/features/rooms/services/runtimeOrganizationApi.js';

test('retry schedule is immediate, 1s, 2s, 5s, then bounded jitter within an explicit budget', async () => {
    for (const outage of [0, 15000]) {
        let clock = 0, active = 0, maximum = 0, attempts = 0;
        const times = [];
        const result = await runAuthenticationRetry(async () => {
            active++; maximum = Math.max(maximum, active); attempts++; times.push(clock);
            try { if (clock < outage) throw Object.assign(new Error('Unavailable'), { status: 503 }); return 'authorized'; }
            finally { active--; }
        }, { wait: async delay => { clock += delay; }, random: () => 1 });
        assert.equal(result, 'authorized'); assert.equal(maximum, 1); assert.equal(times[0], 0);
        if (outage) assert.deepEqual(times.slice(0, 4), [0, 1000, 3000, 8000]);
        assert.ok(clock >= outage && clock <= outage + 10000);
        assert.ok(attempts <= 5);
    }
});
test('fifty concurrent clients jitter and each client has one request in flight', async () => {
    const schedules = await Promise.all(Array.from({ length: 50 }, async (_, client) => {
        let time = 0, active = 0, maximum = 0;
        const times = [];
        await runAuthenticationRetry(async () => {
            active++; maximum = Math.max(maximum, active); times.push(time);
            await Promise.resolve(); active--;
            if (time < 15000) throw Object.assign(new Error('Gateway'), { status: 502 });
        }, { wait: async ms => { time += ms; }, random: () => client / 49 });
        assert.equal(maximum, 1);
        assert.equal(times.length, 5);
        return times;
    }));
    assert.equal(new Set(schedules.map(times => times[4])).size, 50);
});
test('verified authorization failures and malformed profiles never retry', async () => {
    for (const error of [{ status: 401 }, { status: 403 }, { code: 'SP_PERSONAL_NUMBER_MISSING' },
        { code: 'SP_PERSONAL_NUMBER_INVALID' }, { code: 'TAMAR_CONFIG_INVALID' }, { name: 'AbortError' }]) {
        let calls = 0;
        await assert.rejects(runAuthenticationRetry(async () => { calls++; throw error; }, { wait: () => assert.fail('must not retry') }));
        assert.equal(calls, 1);
    }
    for (const error of [{ status: 500 }, { status: 502 }, { status: 503 }, { status: 504 }, { code: 'BOARD_NETWORK_ERROR' }, { code: 'AUTH_REQUEST_TIMEOUT' }, { code: 'SP_UNAVAILABLE' }]) assert.equal(isTransientAuthenticationError(error), true);
});
test('cancellation clears delay and prevents another attempt; a new flow is independent', async () => {
    const controller = new AbortController(); let attempts = 0;
    const result = runAuthenticationRetry(async () => { attempts++; throw { status: 503 }; }, {
        signal: controller.signal, onRetry: () => queueMicrotask(() => controller.abort())
    });
    await assert.rejects(result, { name: 'AbortError' }); assert.equal(attempts, 1);
    assert.equal(await runAuthenticationRetry(async () => 'fresh'), 'fresh');
    const stopped = new AbortController(); stopped.abort();
    await assert.rejects(waitForAuthenticationRetry(10000, stopped.signal), { name: 'AbortError' });
});
test('first auth request deadline aborts transport, then recovery succeeds automatically', async () => {
    let calls = 0, firstSignal;
    const load = createRuntimeOrganizationApi(async (_url, { signal }) => {
        calls++;
        if (calls === 1) { firstSignal = signal; return new Promise(() => {}); }
        return { data: { status: 'ACCESS_REQUEST_PENDING' } };
    }, { timeoutMs: 10 });
    const events = [];
    const response = await runAuthenticationRetry(() => load(), { wait: async () => {}, onRetry: event => events.push(event) });
    assert.equal(firstSignal.aborted, true); assert.equal(calls, 2);
    assert.equal(events[0].code, 'AUTH_REQUEST_TIMEOUT');
    assert.equal(response.authState.status, 'ACCESS_REQUEST_PENDING');
});
test('jitter is bounded even for edge samples', () => {
    for (let attempt = 4; attempt < 1000; attempt++) {
        assert.equal(authenticationRetryDelay(attempt, () => 0), 7500);
        assert.equal(authenticationRetryDelay(attempt, () => 1), 10000);
    }
});
