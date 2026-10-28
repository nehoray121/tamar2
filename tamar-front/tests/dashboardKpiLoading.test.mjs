import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { transformSync } from 'esbuild';
import { createAuthenticatedHttpClient } from '../src/features/tickets/boards/api/authenticatedHttpClient.js';
import { createDashboardApi } from '../src/features/dashboard/api/dashboardApi.js';

function notifications(t) {
    const oldWindow = globalThis.window;
    const events = [];
    globalThis.window = { dispatchEvent: event => events.push(event.detail) };
    t.after(() => { if (oldWindow === undefined) delete globalThis.window; else globalThis.window = oldWindow; });
    return events;
}
const response = status => new Response(JSON.stringify({ success: false, error: { code: 'TEST_FAILURE' } }), { status });
for (const status of [404, 503]) test(`KPI HTTP ${status} rejects for inline handling without a toast`, async t => {
    const events = notifications(t);
    const api = createDashboardApi(createAuthenticatedHttpClient({ tokenProvider: async () => 'test-token', fetchImpl: async () => response(status) }));
    await assert.rejects(api.getKpiItems({ selection: 'open', page: 1, limit: 25 }), error => error.status === status);
    assert.equal(events.length, 0);
});
test('KPI network failure rejects without a toast', async t => {
    const events = notifications(t);
    const api = createDashboardApi(createAuthenticatedHttpClient({ tokenProvider: async () => 'test-token', fetchImpl: async () => { throw new TypeError('offline'); } }));
    await assert.rejects(api.getKpiItems({ selection: 'open' }), error => error.status === 0);
    assert.equal(events.length, 0);
});
test('other API callers retain error notifications by default', async t => {
    const events = notifications(t);
    const client = createAuthenticatedHttpClient({ tokenProvider: async () => 'test-token', fetchImpl: async () => response(503), errorAdapter: undefined });
    await assert.rejects(client('/api/example', { errorAdapter: () => new Error('unique default client error') }));
    assert.equal(events.length, 1);
    assert.equal(events[0].message, 'unique default client error');
});
test('abort is preserved and never announced', async t => {
    const events = notifications(t), abort = new DOMException('cancelled', 'AbortError');
    const api = createDashboardApi(createAuthenticatedHttpClient({ tokenProvider: async () => 'test-token', fetchImpl: async () => { throw abort; } }));
    await assert.rejects(api.getKpiItems({ selection: 'open' }), error => error === abort);
    assert.equal(events.length, 0);
});

// Render the real modal; decorative icons and rows are irrelevant for these states.
const file = new URL('../src/features/dashboard/components/DashboardInquiryModal.jsx', import.meta.url);
const compiled = transformSync(fs.readFileSync(file, 'utf8'), { loader: 'jsx', format: 'cjs' }).code;
const module = { exports: {} };
new Function('require', 'module', 'exports', compiled)(id => id === 'react' ? React : { default: () => null, __esModule: true }, module, module.exports);
const Modal = module.exports.default;
function render(config) {
    return renderToStaticMarkup(React.createElement(Modal, { modalConfig: { isOpen:true,remote:true,filteredData:[],totalItems:0,totalPages:0,page:1,...config }, searchValue:'',onClose(){},onSearchChange(){},onRetry(){} }));
}
for (const config of [{loading:true}, {error:'טעינת הפניות נכשלה'}, {error:'טעינת הפניות נכשלה',totalItems:72,totalPages:3}]) {
    test(`unavailable results hide counts and stale paging: ${JSON.stringify(config)}`, () => {
        const html = render(config);
        assert.doesNotMatch(html, /תוצאות|בסך הכול|לא נמצאו|עמוד 1 מתוך|>הבא</u);
        if (config.error) { assert.match(html, /role="alert"/u); assert.match(html, /נסה שוב/u); }
        else assert.match(html, /role="status"/u);
    });
}
test('a successful empty response shows zero and an empty state', () => {
    const html = render({ loading:false,error:'' });
    assert.match(html, /0 תוצאות/u);
    assert.match(html, /לא נמצאו פניות/u);
    assert.doesNotMatch(html, /נסה שוב|role="alert"/u);
});
