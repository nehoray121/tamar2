import test from 'node:test';
import assert from 'node:assert/strict';
import { completeTransferSources } from '../transferSources.js';
import { adaptPendingApprovals } from '../pendingApprovals.js';
const transfer = (id, source = 'source') => ({ roomId: 'target', transfer: { id, sourceRoomId: source, destinationRoomId: 'target', status: 'PENDING_ACCEPTANCE' }, ticket: { id: 'ticket-' + id, subject: 'בדיקה' } });

test('recipient resolves missing source from authorized details once per room, without expanding hierarchy', async () => {
    const rooms = [{ id: 'target', name: 'יעד' }], calls = [], signal = new AbortController().signal;
    const result = await completeTransferSources([transfer('a'), transfer('b')], rooms, async (id, options) => {
        calls.push(id); assert.equal(options.signal, signal);
        return { data: { transfer: { id }, sourceRoom: { id: 'source', name: 'חדר מקור מורשה' } } };
    }, signal);
    assert.equal(calls.length, 1); assert.equal(rooms.length, 1);
    const adapted = adaptPendingApprovals({ roomId: 'target', transfers: result, rooms });
    assert.ok(adapted.every(item => item.sourceRoom === 'חדר מקור מורשה')); assert.equal(adapted.length, 2);
});

test('known source needs no extra request; denied and mismatched details cannot supply a room name', async () => {
    let calls = 0;
    const known = await completeTransferSources([transfer('a')], [{ id: 'source', name: 'מקור' }], async () => { calls++; });
    assert.equal(calls, 0); assert.equal(known.length, 1);
    for (const get of [async () => { throw Object.assign(Error('denied'), { status: 403 }); }, async () => ({ data: { transfer: { id: 'a' }, sourceRoom: { id: 'foreign', name: 'אסור' } } })]) {
        const result = await completeTransferSources([transfer('a')], [], get);
        assert.equal(adaptPendingApprovals({ roomId: 'target', transfers: result })[0].sourceRoom, '');
    }
});

test('source detail transport failure and cancellation remain failures, so stale data is not marked fresh', async () => {
    for (const error of [Object.assign(Error('offline'), { status: 503 }), Object.assign(Error('aborted'), { name: 'AbortError' })]) {
        await assert.rejects(completeTransferSources([transfer('a')], [], async () => { throw error; }), candidate => candidate === error);
    }
});
