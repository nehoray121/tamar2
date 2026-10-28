'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Worker = require('../tamar-server/src/modules/customerNotifications/CustomerNotificationWorker.js');

function worker() {
    const errors = [];
    let closes = 0;
    const instance = new Worker({
        config: { mode: 'disabled', pollMs: 5 },
        logger: { error: (...args) => errors.push(args) },
        transport: { send: () => { throw Error('SMTP must not run'); }, close: () => { closes += 1; } }
    });
    return { instance, errors, closes: () => closes };
}

function bounded(promise) {
    let timer;
    return Promise.race([promise, new Promise((_, reject) => {
        timer = setTimeout(() => reject(Error('Worker scheduling did not progress within 1000ms')), 1000);
    })]).finally(() => clearTimeout(timer));
}

test('notification scheduler retries a rejected cycle, clears inFlight, and stops its next timer', async () => {
    const f = worker();
    let calls = 0, resolveRecovered;
    const recovered = new Promise(resolve => { resolveRecovered = resolve; });
    f.instance.cycle = async () => {
        calls += 1;
        if (calls === 1) throw Object.assign(Error('synthetic unavailable dependency'), { code: 'SYNTHETIC_TRANSIENT' });
        resolveRecovered();
        return { processed: 0 };
    };
    try {
        f.instance.start();
        f.instance.start(); // Idempotent start must not create a second scheduler.
        await bounded(recovered);
        await f.instance.inFlight;
        assert.equal(calls, 2);
        assert.deepEqual(f.errors, [['customer_email.cycle.failed', { code: 'CUSTOMER_EMAIL_CYCLE_FAILED' }]]);
        assert.equal(f.instance.inFlight, null);
        await f.instance.stop();
        assert.equal(f.instance.timer, null);
        assert.equal(f.instance.stopped, true);
        assert.equal(f.closes(), 1);
        await new Promise(resolve => setTimeout(resolve, 25));
        assert.equal(calls, 2, 'Stopped worker must not poll again');
    } finally {
        if (!f.instance.stopped) await f.instance.stop();
    }
});

test('concurrent runOnce calls share one rejected cycle and a later call can recover', async () => {
    const f = worker();
    let calls = 0, rejectCycle;
    f.instance.cycle = () => {
        calls += 1;
        return new Promise((_, reject) => { rejectCycle = reject; });
    };
    const first = f.instance.runOnce(), second = f.instance.runOnce();
    assert.equal(first, second);
    assert.equal(calls, 1);
    const failed = assert.rejects(first, /synthetic cycle failure/);
    rejectCycle(Error('synthetic cycle failure'));
    await bounded(failed);
    assert.equal(f.instance.inFlight, null);
    f.instance.cycle = async () => { calls += 1; return { processed: 0 }; };
    assert.deepEqual(await bounded(f.instance.runOnce()), { processed: 0 });
    assert.equal(calls, 2);
    assert.equal(f.instance.inFlight, null);
    await f.instance.stop();
});

test('stopping during a pending cycle awaits completion and prevents scheduling another poll', async () => {
    const f = worker();
    let complete, calls = 0;
    f.instance.cycle = () => { calls += 1; return new Promise(resolve => { complete = resolve; }); };
    f.instance.start();
    let stopped = false;
    const completion = f.instance.stop().then(() => { stopped = true; });
    await Promise.resolve();
    assert.equal(stopped, false);
    assert.equal(f.instance.cancelRequested, true);
    complete({ processed: 0 });
    await bounded(completion);
    await new Promise(resolve => setTimeout(resolve, 25));
    assert.equal(calls, 1);
    assert.equal(f.instance.timer, null);
    assert.equal(f.instance.inFlight, null);
    assert.equal(f.closes(), 1);
});
