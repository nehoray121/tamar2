import test from 'node:test';
import assert from 'node:assert/strict';
import { createAuthenticatedHttpClient } from '../api/authenticatedHttpClient.js';
import { createTicketBoardsApi } from '../api/ticketBoardsApi.js';
import { toBoardApiError } from '../api/boardApiErrors.js';

const jsonResponse = ({ status = 200, data, error, etag = null } = {}) => ({
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (name) => name.toLowerCase() === 'etag' ? etag : null },
    text: async () => JSON.stringify(error ? { success: false, error } : { success: true, data })
});

test('authenticated client sends Bearer token, AbortSignal and captures ETag', async () => {
    const calls = [];
    const signal = new AbortController().signal;
    const request = createAuthenticatedHttpClient({
        baseUrl: 'https://tamar.invalid',
        tokenProvider: async () => 'access-token',
        fetchImpl: async (url, options) => {
            calls.push({ url, options });
            return jsonResponse({ data: { version: 7 }, etag: '"7"' });
        }
    });
    const response = await request('/api/example', { signal });
    assert.equal(calls[0].url, 'https://tamar.invalid/api/example');
    assert.equal(calls[0].options.headers.Authorization, 'Bearer access-token');
    assert.equal(calls[0].options.signal, signal);
    assert.equal(response.etag, '"7"');
});

test('authenticated client fails closed when no real Access Token is available', async () => {
    let called = false;
    const request = createAuthenticatedHttpClient({
        tokenProvider: async () => '',
        fetchImpl: async () => { called = true; return jsonResponse({ data: {} }); }
    });
    await assert.rejects(() => request('/api/example'), { code: 'AUTH_TOKEN_UNAVAILABLE' });
    assert.equal(called, false);
});

test('normalizes server failures without exposing backend error text', async () => {
    const request = createAuthenticatedHttpClient({
        tokenProvider: async () => 'token',
        fetchImpl: async () => jsonResponse({
            status: 409,
            error: { code: 'BOARD_STATE_VERSION_CONFLICT', message: 'sensitive internal detail', requestId: 'req-1' }
        })
    });
    await assert.rejects(
        () => request('/api/example'),
        (error) => error.code === 'BOARD_STATE_VERSION_CONFLICT'
            && error.requestId === 'req-1'
            && !error.message.includes('sensitive')
    );
});

test('IT-Zi failures distinguish missing route, missing entity, permissions, disabled intake and transport failure', () => {
    const cases = [
        [404, 'NOT_FOUND', /נתיב השירות/],
        [404, 'ITZI_INTAKE_NOT_FOUND', /הבקשה אינה זמינה/],
        [403, 'ITZI_CONFIGURATION_FORBIDDEN', /מנהל־על/],
        [403, 'ITZI_REVIEW_FORBIDDEN', /בדיקת בקשות/],
        [409, 'ITZI_NEEDS_CONFIGURATION', /להגדיר חדר/],
        [503, 'ITZI_DISABLED', /הקליטה החיצונית.*כבויה/],
        [401, 'UNKNOWN_AUTH', /להתחבר מחדש/]
    ];
    for (const [status, code, expected] of cases) {
        const error = toBoardApiError({ response: { status }, body: { error: { code, message: 'backend-private-detail', requestId: 'request-safe-id' } } });
        assert.match(error.message, expected); assert(!error.message.includes('backend-private-detail'));
        assert.equal(error.status, status); assert.equal(error.code, code); assert.equal(error.requestId, 'request-safe-id');
    }
    const network = toBoardApiError({ cause: Error('private socket address') });
    assert.match(network.message, /להתחבר לשרת/); assert.equal(network.retryable, true);
});

test('HTTP 200 HTML and incomplete success envelopes fail instead of becoming an empty successful board', async () => {
    for (const text of ['<!doctype html><title>Vite fallback</title>', '{}', '{"success":true}', '{"data":{"items":[]}}']) {
        const request = createAuthenticatedHttpClient({ tokenProvider: async () => 'synthetic-token', fetchImpl: async () => ({
            ok: true, status: 200, headers: { get: () => null }, text: async () => text
        }) });
        await assert.rejects(() => request('/api/itzi/rooms/room/items', { notifyOnError: false }), error =>
            error.code === 'API_INVALID_RESPONSE' && error.status === 200 && error.retryable);
    }
    const request = createAuthenticatedHttpClient({ tokenProvider: async () => 'synthetic-token', fetchImpl: async () => jsonResponse({ data: { items: [], pagination: { totalItems: 0 } } }) });
    assert.deepEqual((await request('/api/itzi/rooms/room/items')).data.items, [], 'An actual empty JSON list is a successful result');
});

test('response-body interruption is a network failure and abort remains cancellable', async () => {
    for (const cause of [Error('broken stream'), Object.assign(Error('cancelled'), { name: 'AbortError' })]) {
        const request = createAuthenticatedHttpClient({ tokenProvider: async () => 'synthetic-token', fetchImpl: async () => ({
            ok: true, status: 200, headers: { get: () => null }, text: async () => { throw cause; }
        }) });
        await assert.rejects(() => request('/api/itzi/environments/env/config', { notifyOnError: false }), error =>
            cause.name === 'AbortError' ? error === cause : error.code === 'BOARD_NETWORK_ERROR');
    }
});

test('uses the exact seven Phase 8 routes and Transfer identity for external state', async () => {
    const calls = [];
    const api = createTicketBoardsApi(async (path, options = {}) => {
        calls.push({ path, options });
        return { data: {} };
    });
    const common = { roomId: 'room-1', boardType: 'EXTERNAL_SENT' };
    await api.getBoardItems({ ...common, query: { page: 1 } });
    await api.getBoardCategories(common);
    await api.createBoardCategory({ ...common, input: { name: 'צוות' } });
    await api.updateBoardCategory({ ...common, categoryId: 'category-1', input: { name: 'חדש' }, ifMatch: '"2"' });
    await api.archiveBoardCategory({ ...common, categoryId: 'category-1', ifMatch: '"3"' });
    await api.getBoardItemState({ ...common, itemId: 'transfer-7' });
    await api.updateBoardItemState({ ...common, itemId: 'transfer-7', input: { isPinned: true }, ifMatch: '"0"' });

    assert.deepEqual(calls.map((call) => call.path), [
        '/api/rooms/room-1/boards/EXTERNAL_SENT/items?page=1',
        '/api/rooms/room-1/boards/EXTERNAL_SENT/categories',
        '/api/rooms/room-1/boards/EXTERNAL_SENT/categories',
        '/api/rooms/room-1/boards/EXTERNAL_SENT/categories/category-1',
        '/api/rooms/room-1/boards/EXTERNAL_SENT/categories/category-1/archive',
        '/api/rooms/room-1/boards/EXTERNAL_SENT/items/transfer-7/state',
        '/api/rooms/room-1/boards/EXTERNAL_SENT/items/transfer-7/state'
    ]);
    assert.equal(calls[3].options.headers['If-Match'], '"2"');
    assert.equal(calls[4].options.headers['If-Match'], '"3"');
    assert.equal(calls[6].options.headers['If-Match'], '"0"');
});
