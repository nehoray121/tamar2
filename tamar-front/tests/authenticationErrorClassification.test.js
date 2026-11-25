import test from 'node:test';
import assert from 'node:assert/strict';
import { toBoardApiError } from '../src/features/tickets/boards/api/boardApiErrors.js';

test('generic data, timeout and conflict failures describe their HTTP cause', () => {
    for (const [status, pattern] of [[400, /נתונים/], [408, /זמן/], [409, /השתנ|התנגש/], [500, /פנימית/]]) {
        const error = toBoardApiError({ response: { status }, body: { error: { code: 'UNKNOWN_CODE' } }, path: '/api/rooms/room/boards/OPEN' });
        assert.match(error.message, pattern);
        assert.equal(error.status, status);
    }
});

test('a transport timeout remains distinct from an offline network error', () => {
    const error = toBoardApiError({ cause: Object.assign(new Error('Timeout'), { name: 'TimeoutError' }) });
    assert.equal(error.code, 'BOARD_REQUEST_TIMEOUT');
    assert.match(error.message, /זמן/);
    assert.equal(toBoardApiError({ cause: new TypeError('Failed to fetch') }).code, 'BOARD_NETWORK_ERROR');
});
