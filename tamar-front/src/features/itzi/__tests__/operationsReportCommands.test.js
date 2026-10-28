import test from 'node:test';
import assert from 'node:assert/strict';
import { acceptedCurrentReport, currentTreatmentReport, prepareReportCommand, sameReportReference } from '../operations/operationsReportCommands.js';
import { createAuthenticatedHttpClient } from '../../tickets/boards/api/authenticatedHttpClient.js';

const file = (text, patch = {}) => ({ name: 'report.html', type: 'text/html', size: new TextEncoder().encode(text).length, arrayBuffer: async () => new TextEncoder().encode(text).buffer, ...patch });
test('file commands freeze observed slot version and the server treatment cycle, never a future closure version', async () => {
    const current = { id: 'slot', version: 3 };
    const command = await prepareReportCommand({ kind: 'TREATMENT_REPORT', file: file('<p>בדיקה</p>'), current, currentCycle: 8, operationId: 'operation' });
    current.version = 7;
    assert.equal(command.expectedVersion, 3); assert.equal(command.treatmentCycle, 8); assert.equal(command.operationId, 'operation');
    assert.equal(new TextDecoder().decode(command.bytes), '<p>בדיקה</p>'); assert.equal(Object.hasOwn(command, 'closureVersion'), false);
    assert.equal((await prepareReportCommand({ kind: 'ISSUE_REPORT', file: file('<p>new</p>'), operationId: 'first' })).expectedVersion, 0);
    await assert.rejects(prepareReportCommand({ kind: 'TREATMENT_REPORT', file: file('<p>x</p>') }), /מחזור/u);
});
test('invalid file size/type/encoding cannot become a write; original current report stays untouched', async () => {
    const current = Object.freeze({ id: 'existing', version: 2 });
    for (const candidate of [file('', {}), file('x', { name: 'report.exe' }), file('x', { type: 'application/javascript' }), file('123456')]) {
        await assert.rejects(prepareReportCommand({ kind: 'ISSUE_REPORT', file: candidate, current, maxOriginalBytes: 5 }));
    }
    await assert.rejects(prepareReportCommand({ kind: 'ISSUE_REPORT', current, file: file('x', { arrayBuffer: async () => new Uint8Array([255]).buffer }) }), /UTF-8/);
    assert.deepEqual(current, { id: 'existing', version: 2 });
});
test('superseded upload receipt cannot auto-select another current report for closure', () => {
    const current = { id: 'slot', kind: 'TREATMENT_REPORT', version: 4, treatmentCycle: 8 };
    assert.equal(acceptedCurrentReport({ operation: { reportId: 'slot', version: 3 }, current, superseded: true }), null);
    assert.equal(acceptedCurrentReport({ operation: { reportId: 'slot', version: 3 }, current, superseded: false }), null);
    assert.equal(acceptedCurrentReport({ operation: { reportId: 'slot', version: 4 }, current, superseded: false }), current);
    assert.equal(currentTreatmentReport([current], 9), null);
    assert.equal(currentTreatmentReport([current], 8), current);
    assert.equal(sameReportReference({ id: 'slot', version: 3 }, current), false);
});
test('raw HTML transport sends exact bytes with auth and rejects simultaneous JSON/raw payloads', async () => {
    const bytes = new TextEncoder().encode('<html>test</html>'); let captured;
    const client = createAuthenticatedHttpClient({ tokenProvider: async () => 'synthetic', fetchImpl: async (_, options) => { captured = options; return new Response(JSON.stringify({ success: true, data: { version: 1 } }), { status: 201 }); } });
    const response = await client('/report', { method: 'POST', rawBody: bytes, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
    assert.equal(captured.body, bytes); assert.equal(captured.headers.Authorization, 'Bearer synthetic'); assert.equal(response.data.version, 1);
    await assert.rejects(client('/report', { body: {}, rawBody: bytes }), /either JSON body or rawBody/);
});
