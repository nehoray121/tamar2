import test from 'node:test';
import assert from 'node:assert/strict';
import { createLatestSettingsSaveQueue } from '../services/settingsSaveQueue.js';

test('discard cancels queued snapshots, waits for an in-flight write and retains its confirmed version', async () => {
    const calls = []; let complete;
    const queue = createLatestSettingsSaveQueue({ initialVersion: 4, preserveDraftOnError: true,
        save: (value, version) => { calls.push({ value, version }); return new Promise(resolve => { complete = resolve; }); },
        reload: async () => ({ version: 99 }) });
    queue.enqueue('in-flight', 1); queue.enqueue('not-sent', 2); queue.cancelPending();
    let idle = false; const waiting = queue.whenIdle().then(() => { idle = true; });
    await Promise.resolve(); assert.equal(idle, false);
    complete({ settings: {}, version: 5 }); await waiting;
    assert.deepEqual(calls, [{ value: 'in-flight', version: 4 }]);
    queue.enqueue('after-discard', 3); complete({ settings: {}, version: 6 }); await queue.whenIdle();
    assert.equal(calls[1].version, 5);
});
