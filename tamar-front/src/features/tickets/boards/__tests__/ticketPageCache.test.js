import test from 'node:test';
import assert from 'node:assert/strict';
import { createTicketPageCache, firstTicketPageQuery, ticketCacheScope, ticketPageKey } from '../api/ticketPageCache.js';

const key = (page, scope = 'actor-A:roles-v1', room = 'room-1', table = 'OPEN') => ticketPageKey(scope, room, table, { page, limit: 7 });

test('dashboard prefetch and board navigation share one principal and default page key', () => {
    const state = { authStatus: 'authenticated', authorizationStatus: 'AUTHORIZED', authRuntimeMode: 'PROD',
        currentUser: { id: 'a' }, memberships: ['room-1'], capabilities: { list: true },
        selectedRoom: { id: 'room-1', environmentId: 'env', subEnvironmentId: 'sub' } };
    const scope = ticketCacheScope(state);
    const foregroundQuery = { page: 1, limit: 7, sortBy: 'ticketNumber', sortDirection: 'desc', categoryMode: 'ALL', search: '' };
    assert.equal(ticketPageKey(scope, 'room-1', 'OPEN', firstTicketPageQuery(7)), ticketPageKey(scope, 'room-1', 'OPEN', foregroundQuery));
    assert.equal(ticketCacheScope({ ...state, roomAccessPending: true }), null);
    assert.equal(ticketCacheScope({ ...state, authorizationStatus: 'FORBIDDEN' }), null);
    assert.notEqual(ticketCacheScope({ ...state, currentUser: { id: 'b' } }), scope);
    assert.notEqual(ticketCacheScope({ ...state, capabilities: { list: false } }), scope);
    assert.notEqual(ticketCacheScope({ ...state, selectedRoom: { ...state.selectedRoom, subEnvironmentId: 'other' } }), scope);
});

test('a warm page is served in memory and an expired page is requested again', async () => {
    let time = 0, calls = 0;
    const cache = createTicketPageCache({ now: () => time, warmMs: 10, lifetimeMs: 30 });
    const fetch = async () => ++calls;
    assert.equal(await cache.load(key(1), fetch), 1);
    assert.equal(await cache.load(key(2), fetch), 2);
    assert.equal(await cache.load(key(1), fetch), 1);
    time = 11;
    assert.equal(cache.peek(key(1)), 1);
    assert.equal(await cache.load(key(1), fetch), 3);
    time = 50;
    assert.equal(cache.peek(key(1)), undefined);
});

test('personal context, room, table, page size, filters and sort participate in the cache key', async () => {
    const cache = createTicketPageCache();
    const original = key(1);
    await cache.load(original, async () => ({ rows: ['scope A'] }));
    for (const different of [key(1, 'actor-B:roles-v1'), key(1, 'actor-A:roles-v2'), key(1, undefined, 'room-other'),
        key(1, undefined, undefined, 'CLOSED'), ticketPageKey('actor-A:roles-v1', 'room-1', 'OPEN', { page: 1, limit: 20 }),
        ticketPageKey('actor-A:roles-v1', 'room-1', 'OPEN', { page: 1, limit: 7, search: 'א', sortDirection: 'asc' })]) {
        assert.equal(cache.peek(different), undefined);
    }
    assert.equal(ticketPageKey('actor-A:roles-v1', 'room-1', 'OPEN', { limit: 7, page: 1 }), original);
});

test('parallel reads share work and abandoning one consumer does not abort the remaining consumer', async () => {
    const cache = createTicketPageCache();
    const left = new AbortController(), right = new AbortController();
    let release, transport, calls = 0;
    const fetch = signal => { calls++; transport = signal; return new Promise(resolve => { release = resolve; }); };
    const first = cache.load(key(1), fetch, { signal: left.signal });
    const second = cache.load(key(1), fetch, { signal: right.signal });
    await Promise.resolve();
    left.abort();
    await assert.rejects(first, { name: 'AbortError' });
    assert.equal(transport.aborted, false);
    release({ rows: ['loaded'] });
    assert.deepEqual(await second, { rows: ['loaded'] });
    assert.equal(calls, 1);
});

test('revoking a page fences old replies and resetting the cache clears all prior principals', async () => {
    const cache = createTicketPageCache({ maxEntries: 2 });
    let release;
    const prior = cache.load(key(1), () => new Promise(resolve => { release = resolve; }));
    await Promise.resolve();
    cache.invalidate(([, room]) => room === 'room-1');
    const fresh = await cache.load(key(1), async () => ({ rows: ['current'] }));
    release({ rows: ['obsolete'] });
    await assert.rejects(prior, { name: 'AbortError' });
    assert.equal(cache.peek(key(1)), fresh);
    await cache.load(key(2), async () => 2);
    await cache.load(key(3), async () => 3);
    assert.equal(cache.peek(key(1)), undefined);
    cache.invalidate();
    assert.equal(cache.peek(key(2)), undefined);
    assert.equal(cache.peek(key(3)), undefined);
});

test('the last cancelled consumer aborts the underlying request and does not leave a reusable reply', async () => {
    const cache = createTicketPageCache();
    const controller = new AbortController();
    let transport;
    const request = cache.load(key(1), signal => {
        transport = signal;
        return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
    }, { signal: controller.signal });
    await Promise.resolve();
    controller.abort();
    await assert.rejects(request, { name: 'AbortError' });
    assert.equal(transport.aborted, true);
    assert.equal(cache.peek(key(1)), undefined);
});
