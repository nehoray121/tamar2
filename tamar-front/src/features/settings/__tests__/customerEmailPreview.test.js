import test from 'node:test';
import assert from 'node:assert/strict';
import { createSettingsApi } from '../api/settingsApi.js';

test('preview API uses authenticated read-only request, encoded room/type, cancellation and no customer input', async () => {
    const calls = [], signal = new AbortController().signal;
    const api = createSettingsApi(async (...args) => { calls.push(args); return { data: { previewOnly: true } }; });
    assert.deepEqual(await api.previewCustomerEmail('room/scope', 'OPENED', { signal, recipient: 'ignored@example.test' }), { data: { previewOnly: true } });
    await api.previewCustomerEmail('room/scope', 'CLOSED', { signal });
    assert.deepEqual(calls, [
        ['/api/settings/rooms/room%2Fscope/customer-email-preview?type=OPENED', { signal }],
        ['/api/settings/rooms/room%2Fscope/customer-email-preview?type=CLOSED', { signal }]
    ]);
});
