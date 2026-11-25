import test from 'node:test';
import assert from 'node:assert/strict';
import { requestAppDialog, getDialogSnapshot, finishAppDialog, cancelDialogRequests } from '../dialogRequests.js';
import { cancellationReasonError } from '../../../features/tickets/domain/transferReason.js';

test('opening a question never confirms; dismiss resolves negatively and repeated clicks cannot create another action', async () => {
    const owner = {}; let settled = false;
    const result = requestAppDialog(owner, { title: 'אישור' }).then(value => { settled = true; return value; });
    await Promise.resolve(); assert.equal(settled, false);
    assert.equal(await requestAppDialog(owner, {}), null);
    finishAppDialog(getDialogSnapshot());
    assert.equal(await result, null); assert.equal(getDialogSnapshot(), null);
});

test('retiring a screen cancels its active and queued questions without approving another screen', async () => {
    const first = {}, second = {};
    const a = requestAppDialog(first, {}), b = requestAppDialog(second, {});
    cancelDialogRequests(second); assert.equal(await b, null);
    const stale = getDialogSnapshot(); cancelDialogRequests(first); assert.equal(await a, null);
    finishAppDialog(stale, true); assert.equal(getDialogSnapshot(), null);
});

test('separate owners serialize questions and explicit result belongs only to its own request', async () => {
    const a = requestAppDialog({}, {}), b = requestAppDialog({}, {});
    finishAppDialog(getDialogSnapshot(), 'סיבה תקינה'); assert.equal(await a, 'סיבה תקינה');
    assert.ok(getDialogSnapshot()); finishAppDialog(getDialogSnapshot()); assert.equal(await b, null);
});

test('cancellation validates trimmed reason against server minimum and maximum', () => {
    for (const invalid of ['', '   ', '\n\t', ' א ', 'אב', 'א'.repeat(5001)]) assert.ok(cancellationReasonError(invalid));
    for (const valid of ['  סיבה תקינה  ', 'אבג', 'א'.repeat(5000)]) assert.equal(cancellationReasonError(valid), '');
});
