import assert from 'node:assert/strict';
import test from 'node:test';
import { createSettingsApi } from '../api/settingsApi.js';

test('room settings share overlapping reads and keep each subscriber independently cancellable', async () => {
    const pending = [];
    const api = createSettingsApi((path, options) => new Promise(resolve => pending.push({ path, options, resolve })));
    const abandoned = new AbortController();
    const first = api.getRoomSettings('room-a', { signal: abandoned.signal });
    const second = api.getRoomSettings('room-a');
    assert.equal(pending.length, 1);
    abandoned.abort();
    await assert.rejects(first, { name: 'AbortError' });
    assert.equal(pending[0].options.signal.aborted, false);
    pending[0].resolve({ data: { version: 1 } });
    assert.equal((await second).data.version, 1);
    const fresh = api.getRoomSettings('room-a');
    assert.equal(pending.length, 2);
    pending[1].resolve({ data: { version: 2 } });
    assert.equal((await fresh).data.version, 2);
});

test('room, authorization context, realtime version and writes fence coalesced reads', async () => {
    let generation = 0;
    const pending = [];
    const api = createSettingsApi((path, options) => new Promise(resolve => pending.push({ path, options, resolve })), () => generation);
    const stale = api.getRoomSettings('a');
    const other = api.getRoomSettings('b');
    const notified = api.getRoomSettings('a', { minimumVersion: 2 });
    const observer = api.getRoomSettings('a', { minimumVersion: 2 });
    generation++;
    const nextActor = api.getRoomSettings('a');
    const write = api.saveRoomSettings('a', {}, 2);
    const afterWriteStarted = api.getRoomSettings('a');
    assert.equal(pending.length, 6);
    pending.forEach(({ resolve }, index) => resolve(index));
    assert.deepEqual(await Promise.all([stale, other, notified, observer, nextActor, write, afterWriteStarted]), [0, 1, 2, 2, 3, 4, 5]);
});
