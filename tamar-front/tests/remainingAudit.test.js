import test from 'node:test';
import assert from 'node:assert/strict';
import { approvedRouteLocation, parseRoute, viewUrl } from '../src/app/routing/tamarNavigation.js';
import { updateListUrl, ticketIdOf } from '../src/features/tickets/hooks/useTicketListRoute.js';
import { ticketDraftKey, readTicketDraft, writeTicketDraft } from '../src/features/tickets/domain/ticketEditDraft.js';

test('AUD-002: approved nested tab retains actual pathname, search and history state', () => {
    for (const tab of ['overview', 'users', 'organization', 'control', 'audit', 'operations']) {
        const location = { ...parseRoute(`/super-admin/${tab}?environment=a&room=b`), state: { draft: 'kept' }, key: 'entry' };
        assert.equal(approvedRouteLocation('super_admin', location), location);
        assert.equal(approvedRouteLocation('hierarchy', location).pathname, '/');
        assert.equal(approvedRouteLocation('hierarchy', location).search, '');
    }
});
test('AUD-008: opening/closing a ticket preserves room, environment, filters and host-independent hash query', () => {
    const initial = parseRoute('/open_complaints?roomId=r&environmentId=e&listPage=9&listSearch=hello&listCategory=cat');
    const opened = updateListUrl(initial, { ticketId: 'a'.repeat(24) });
    assert.equal(updateListUrl(parseRoute(opened), { ticketId: null }), initial.pathname + initial.search);
    assert.equal(viewUrl('open_complaints', { roomId: 'r', environmentId: 'e' }, parseRoute(opened)).includes('ticketId='), true);
    assert.equal(viewUrl('open_complaints', { roomId: 'other' }, parseRoute(opened)).includes('ticketId='), false);
    assert.equal(viewUrl('history', { roomId: 'r' }, parseRoute(opened)).includes('ticketId='), false);
    assert.equal(ticketIdOf({ id: 'board', ticketId: 'canonical' }), 'canonical');
});
test('AUD-008: edit draft survives refresh with its original optimistic version and actor/room isolation', () => {
    const map = new Map(), storage = { getItem: key => map.get(key), setItem: (key, value) => map.set(key, value), removeItem: key => map.delete(key) };
    const key = ticketDraftKey('a', 'r', 't'), draft = { description: 'unsaved' };
    writeTicketDraft(storage, key, draft, 3);
    assert.deepEqual(readTicketDraft(storage, key), { draft, version: 3 });
    assert.equal(readTicketDraft(storage, ticketDraftKey('b', 'r', 't')), null);
    assert.equal(readTicketDraft(storage, ticketDraftKey('a', 'other', 't')), null);
    writeTicketDraft(storage, key, null); assert.equal(readTicketDraft(storage, key), null);
    assert.equal(readTicketDraft({ getItem() { throw Error('disabled'); } }, key), null);
});

test('an outgoing list cannot rewrite the next/guarded view or another room', async () => {
    const { sameListRoute } = await import('../src/features/tickets/hooks/useTicketListRoute.js');
    const list = { pathname: '/open_complaints', search: '?roomId=a' };
    assert.equal(sameListRoute(list, { pathname: '/settings', search: '?roomId=a' }), false);
    assert.equal(sameListRoute(list, { ...list, search: '?roomId=b' }), false);
    assert.equal(sameListRoute(list, { ...list, search: '?roomId=a&listPage=2' }), true);
});
