import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { transformSync } from 'esbuild';
import * as presentation from '../domain/requestContextPresentation.js';
import { createItziApi } from '../api/itziApi.js';
import { createAuthenticatedHttpClient, configureAccessTokenProvider } from '../../tickets/boards/api/authenticatedHttpClient.js';

const compiled = transformSync(fs.readFileSync(new URL('../components/ItziRequestContext.jsx', import.meta.url), 'utf8'), { loader: 'jsx', format: 'cjs' }).code;
const componentModule = { exports: {} };
Function('require', 'module', 'exports', compiled)(name => {
    if (name === 'react') return React;
    if (name.endsWith('requestContextPresentation.js')) return presentation;
    if (name.endsWith('itziApi.js')) return { itziApi: {} };
    if (name.endsWith('session.store.js')) return { useSessionStore: () => ({ id: 'staff' }) };
    if (name.endsWith('.css')) return {};
    throw Error('Unexpected import ' + name);
}, componentModule, componentModule.exports);
const context = { mode: 'ON_BEHALF', intakeId: 'intake-id', intakeVersion: 4, ticketVersion: null,
    submittedBy: { displayName: 'שם משותף', subject: 'verified-submitter-A', provider: 'trusted-provider' },
    requester: { displayName: 'שם משותף', claimedPersonalNumber: '001234', phone: '0501111111' },
    device: { hostname: 'FAULTY-B', appVersion: 'support-3.3.15' },
    submission: { mode: 'ON_BEHALF', deviceRelationship: 'OTHER_DEVICE', diagnosticsSource: 'NOT_COLLECTED', sendingDevice: { hostname: 'SENDING-A', os: 'SenderOS' } },
    requesterVerification: { status: 'UNVERIFIED', identity: null }, capabilities: { canManageRequesterBinding: false } };
const render = value => renderToStaticMarkup(React.createElement(componentModule.exports.ItziRequestContext, { context: value }));

function contextHarness() {
    let cursor = 0, user = { id: 'staff' }, props = { inquiryId: 'ticket-a', version: 1 };
    const slots = [], effects = [], requests = [];
    const hooks = { ...React, useState(initial) { const index = cursor++; if (!(index in slots)) slots[index] = initial; return [slots[index], value => { slots[index] = typeof value === 'function' ? value(slots[index]) : value; }]; },
        useEffect(effect, dependencies) { const index = cursor++, old = slots[index]; if (!old || dependencies.some((value, i) => !Object.is(value, old.dependencies[i]))) { old?.cleanup?.(); const next = { dependencies }; slots[index] = next; effects.push(() => { next.cleanup = effect(); }); } } };
    const loaded = { exports: {} };
    Function('require', 'module', 'exports', compiled)(name => {
        if (name === 'react') return hooks;
        if (name.endsWith('requestContextPresentation.js')) return presentation;
        if (name.endsWith('itziApi.js')) return { itziApi: { getRequestContext: options => new Promise((resolve, reject) => requests.push({ ...options, resolve, reject })) } };
        if (name.endsWith('session.store.js')) return { useSessionStore: () => user };
        if (name.endsWith('.css')) return {};
        throw Error('Unexpected import ' + name);
    }, loaded, loaded.exports);
    return { requests, render(next = {}) { props = { ...props, ...next }; cursor = 0; const result = loaded.exports.InquiryRequestContext(props); return result.props.children[1].props; }, flush() { while (effects.length) effects.shift()(); }, setUser(next) { user = next; } };
}

test('same-scope version refresh retains the source form and blocks writes; resource/auth changes fail closed and late responses cannot restore old context', async () => {
    const harness = contextHarness(); harness.render(); harness.flush();
    const source = { ...context, ticketVersion: 1 };
    harness.requests[0].resolve({ data: source }); await Promise.resolve();
    assert.equal(harness.render().context, source); assert.equal(harness.render().disabled, false);
    assert.equal(harness.render({ version: 2 }).disabled, true); harness.flush();
    assert.equal(harness.render().context, source); assert.equal(harness.render().disabled, true);
    const refreshed = { ...source, ticketVersion: 2 };
    harness.requests[1].resolve({ data: refreshed }); await Promise.resolve();
    assert.equal(harness.render().context, refreshed); assert.equal(harness.render().disabled, false);
    harness.render({ version: 3 }); harness.flush();
    harness.setUser({ id: 'other-staff' }); assert.equal(harness.render().context, null); harness.flush();
    harness.requests[2].resolve({ data: { ...source, ticketVersion: 3 } }); await Promise.resolve();
    assert.equal(harness.render().context, null); assert.equal(harness.requests[2].signal.aborted, true);
    harness.requests[3].reject({ status: 403 }); await Promise.resolve(); await Promise.resolve();
    assert.equal(harness.render().context, null);
    assert.equal(harness.render({ inquiryId: 'ticket-b' }).context, null);
});

test('on-behalf source keeps verified submitter, reported requester and device provenance separate without inferring unknown OS', () => {
    const html = render(context);
    assert.match(html, /דיווח עבור אדם אחר/); assert.match(html, /verified-submitter-A/); assert.match(html, /001234/);
    assert.match(html, /מערכת הפעלה של מחשב התקלה<\/dt><dd dir="auto">לא נמסר/);
    assert.match(html, /מערכת הפעלה של מחשב השליחה<\/dt><dd dir="auto">SenderOS/);
    assert.match(html, /FAULTY-B/); assert.match(html, /SENDING-A/); assert.match(html, /גרסת לקוח IT‑Zi השולח/);
    assert.match(html, /לא נאסף אבחון של מחשב התקלה/); assert.match(html, /שם או מספר אישי אינם הוכחת זהות/);
    assert.doesNotMatch(html, /אימות ושיוך הפונה|אסימון זהות חתום/);
});
test('current verification is shown independently; revocation never renders verified status or grants management controls', () => {
    const verified = render({ ...context, requesterVerification: { status: 'VERIFIED', identity: { displayName: '<Person B>', subject: 'verified-beneficiary-B', provider: 'trusted-provider' } } });
    assert.match(verified, /זהות הפונה מאומתת ומשויכת/); assert.match(verified, /verified-beneficiary-B/); assert.match(verified, /&lt;Person B&gt;/);
    const revoked = render({ ...context, requesterVerification: { status: 'REVOKED', identity: null } });
    assert.match(revoked, /שיוך הפונה בוטל/); assert.doesNotMatch(revoked, /זהות הפונה מאומתת ומשויכת/);
    assert.equal(render(null), '');
});
test('authorized management uses an empty password proof control and never assumes requester text is identity', () => {
    const html = render({ ...context, capabilities: { canManageRequesterBinding: true } });
    assert.match(html, /type="password"/); assert.match(html, /autoComplete="off"/); assert.match(html, /value=""/);
    assert.match(html, /אסימון חתום של הפונה/); assert.match(html, /אין להזין מספר אישי/);
    assert.match(html, /disabled=""[^>]*>אימות ושיוך הפונה/);
});
test('binding commands retain observed versions, send proof only in its header, and never send identity from reported names', async () => {
    const calls = [], api = createItziApi(async (url, options) => { calls.push({ url, options }); return { data: {} }; });
    assert.deepEqual(presentation.requesterBindingVersions(context), { expectedVersion: 4 });
    const input = presentation.requesterBindingVersions({ ...context, ticketVersion: 9 });
    await api.bindRequester({ id: 'id/one', input, personToken: 'synthetic-proof' });
    assert.equal(calls[0].url, '/api/itzi/intake-requests/id%2Fone/requester-binding');
    assert.deepEqual(calls[0].options.body, { expectedVersion: 4, expectedTicketVersion: 9 });
    assert.deepEqual(calls[0].options.headers, { 'X-ITZI-User-Token': 'synthetic-proof' });
    await api.revokeRequester({ id: 'id/one', input }); assert.equal(calls[1].options.headers, undefined);
    assert.match(presentation.requesterBindingError({ status: 409 }), /לא תישלח שוב אוטומטית/);
});
test('authenticated source download preserves exact bytes and rejects a successful HTML fallback', async () => {
    const bytes = new Uint8Array([239, 187, 191, 60, 104, 49, 62, 215, 144]); let sent;
    const client = createAuthenticatedHttpClient({ tokenProvider: async () => 'synthetic', fetchImpl: async (_, options) => { sent = options; return new Response(bytes, { headers: { 'Content-Type': 'application/octet-stream', 'Content-Disposition': 'attachment; filename="safe.html"' } }); } });
    assert.deepEqual((await client('/pinned/source?version=3', { responseType: 'file' })).data, bytes);
    assert.equal(sent.headers.Authorization, 'Bearer synthetic'); assert.equal(sent.headers.Accept, 'application/octet-stream');
    const fallback = createAuthenticatedHttpClient({ tokenProvider: async () => 'synthetic', fetchImpl: async () => new Response('<html>login</html>', { headers: { 'Content-Type': 'text/html' } }) });
    await assert.rejects(fallback('/source', { responseType: 'file', notifyOnError: false }), error => error.code === 'API_INVALID_RESPONSE');
});
test('file bytes arriving after authenticated person changes cannot be downloaded under the new identity', async () => {
    configureAccessTokenProvider(async () => 'first-person');
    try {
        const client = createAuthenticatedHttpClient({ fetchImpl: async () => ({ ok: true, status: 200, headers: new Headers({ 'Content-Type': 'application/octet-stream', 'Content-Disposition': 'attachment' }), arrayBuffer: async () => { configureAccessTokenProvider(async () => 'second-person'); return new Uint8Array([1, 2]).buffer; } }) });
        await assert.rejects(client('/source?version=1', { responseType: 'file', notifyOnError: false }), error => error.code === 'AUTH_TOKEN_UNAVAILABLE');
    } finally { configureAccessTokenProvider(null); }
});
