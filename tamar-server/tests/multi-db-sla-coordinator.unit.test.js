'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const SlaWorker = require('../src/modules/sla/SlaWorker.js');
const tick = () => new Promise(resolve => setImmediate(resolve));

test('environment cycle gate keeps its permit while handing off to queued work', async () => {
    const gate = SlaWorker.cycleGate(2);
    let running = 0; let maximum = 0;
    const releases = []; const order = [];
    const work = id => gate.run(async () => {
        running++; maximum = Math.max(maximum, running); order.push(id);
        await new Promise(resolve => releases.push(resolve)); running--;
    });
    const tasks = [work(0), work(1), work(2), work(3)];
    await tick(); assert.deepEqual(order, [0, 1]);
    releases.shift()(); tasks.push(work(4));
    await tick(); assert.deepEqual(order, [0, 1, 2]);
    while (order.length < 5 || running) { releases.shift()?.(); await tick(); }
    await Promise.all(tasks);
    assert.equal(maximum, 2); assert.deepEqual(order, [0, 1, 2, 3, 4]);
});

test('queued environment does not enqueue duplicate reconnect cycles and stop cancels it', async () => {
    const gate = SlaWorker.cycleGate(1);
    let release; const occupied = gate.run(() => new Promise(resolve => { release = resolve; }));
    const worker = new SlaWorker({ environmentId: '507f1f77bcf86cd799439011', gate });
    let executions = 0; worker.runOnce = async () => { executions++; };
    worker.start(); void worker.wake(true); void worker.wake(true);
    const stopped = worker.stop(); release();
    await occupied; await stopped; await tick();
    assert.equal(executions, 0); assert.equal(worker.timer, null);
});
