import test from 'node:test';
import assert from 'node:assert/strict';
import { activityPresentation, operationsTarget, uniqueTargets, reportLabel } from '../operations/operationsPresentation.js';
import { createAuthenticatedHttpClient, configureAccessTokenProvider } from '../../tickets/boards/api/authenticatedHttpClient.js';

test('unlinked inquiries remain invisible; unavailable never claims measured zero', () => {
    assert.equal(activityPresentation({ linked: false }, true).visible, false);
    assert.deepEqual(activityPresentation(null, true), { visible: false });
    const unavailable = activityPresentation({ linked: true, available: false }, true);
    assert.equal(unavailable.count, '—'); assert.equal(unavailable.total, null); assert.equal(unavailable.live, false);
    const zero = activityPresentation({ linked: true, available: true, activeCount: 0, totalUniqueProfessionals: 3 }, true);
    assert.equal(zero.count, 0); assert.equal(zero.total, 3); assert.equal(zero.live, false);
});
test('socket disconnect cannot continue presenting live counts', () => {
    const summary = { linked: true, available: true, activeCount: 2, totalUniqueProfessionals: 7 };
    assert.equal(activityPresentation(summary, true).live, true);
    const disconnected = activityPresentation(summary, false);
    assert.equal(disconnected.live, false); assert.equal(disconnected.count, '—'); assert.equal(disconnected.total, 7);
    assert.match(disconnected.label, /אינה עדכנית/u);
});
test('intake and inquiry targets retain canonical IDs and batch deduplication does not mix resource types', () => {
    const intake = operationsTarget({ itemType: 'INTAKE', intakeRequestId: 'abc', id: 'not-this' });
    const inquiry = operationsTarget({ ticketId: 'abc', id: 'not-this' });
    assert.deepEqual(intake, { type: 'intake', id: 'abc' });
    assert.deepEqual(uniqueTargets([intake, inquiry, intake, null]), [intake, inquiry]);
});
test('a report from an earlier closure is never labelled current', () => {
    assert.equal(reportLabel({ kind: 'ISSUE_REPORT' }), 'פירוט התקלה המלא');
    assert.equal(reportLabel({ kind: 'TREATMENT_REPORT', isCurrentTreatmentCycle: true }), 'פירוט הטיפול המלא');
    assert.match(reportLabel({ kind: 'TREATMENT_REPORT', isCurrentTreatmentCycle: false }), /קודם/u);
    assert.doesNotMatch(reportLabel({ kind: 'TREATMENT_REPORT', isCurrentTreatmentCycle: true }), /קודם/u);
});
const htmlResponse = (type = 'text/html; charset=utf-8') => ({ ok: true, status: 200, headers: new Headers({ 'content-type': type }), text: async () => '<html><body>synthetic</body></html>' });
test('explicit authenticated HTML mode retains bearer auth and requires HTML content type', async () => {
    let options;
    const client = createAuthenticatedHttpClient({ tokenProvider: async () => 'synthetic', fetchImpl: async (_, value) => { options = value; return htmlResponse(); } });
    assert.match((await client('/report', { responseType: 'html' })).data, /synthetic/);
    assert.equal(options.headers.Accept, 'text/html'); assert.equal(options.headers.Authorization, 'Bearer synthetic');
    await assert.rejects(client('/report', { notifyOnError: false }), error => error.code === 'API_INVALID_RESPONSE');
    const invalid = createAuthenticatedHttpClient({ tokenProvider: async () => 'synthetic', fetchImpl: async () => htmlResponse('application/json') });
    await assert.rejects(invalid('/report', { responseType: 'html', notifyOnError: false }), error => error.code === 'API_INVALID_RESPONSE');
});
test('HTML arriving after authenticated identity changes is discarded', async () => {
    configureAccessTokenProvider(async () => 'first-synthetic');
    try {
        const client = createAuthenticatedHttpClient({ fetchImpl: async () => ({ ...htmlResponse(), text: async () => { configureAccessTokenProvider(async () => 'different-synthetic'); return '<html>private</html>'; } }) });
        await assert.rejects(client('/report', { responseType: 'html', notifyOnError: false }), error => error.code === 'AUTH_TOKEN_UNAVAILABLE');
    } finally { configureAccessTokenProvider(null); }
});
