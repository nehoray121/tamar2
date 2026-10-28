const test = require('node:test');
const assert = require('node:assert/strict');
const { validatePayload, fingerprint } = require('../src/modules/itzi/validation.js');
const { sourceValues } = require('../src/modules/itzi/ItziService.js');
const example = require('../../docs/itzi-example-request.json');
const body = () => ({ ...structuredClone(example), submission: { mode: 'ON_BEHALF', deviceRelationship: 'OTHER_DEVICE', diagnosticsSource: 'AFFECTED_DEVICE', sendingDevice: { hostname: 'REPORTER-PC', os: 'Reporter OS' } } });
test('explicit on-behalf data preserves original bytes, leading zeros and canonical faulty-device field IDs', () => {
    const input = body(), frozen = JSON.stringify(input), hash = fingerprint(input);
    validatePayload(input, input.externalRequestId);
    assert.equal(JSON.stringify(input), frozen); assert.equal(fingerprint(input), hash);
    const binding = { 'itzi.device.hostname': 'existing-host', 'itzi.device.os': 'existing-os', 'itzi.device.appVersion': 'existing-version', 'itzi.diagnostics.summary': 'existing-diagnostics' };
    const values = sourceValues(input, binding);
    assert.equal(values['existing-host'], input.device.hostname); assert.equal(values['existing-os'], input.device.os);
    assert.notEqual(values['existing-host'], input.submission.sendingDevice.hostname);
    assert.equal(values['existing-version'], input.device.appVersion);
    assert.equal(sourceValues({ ...input, description: 'Short text without optional file' }, binding)['existing-diagnostics'], values['existing-diagnostics']);
});
test('unknown affected-device OS/hostname/version remain empty and sender data is never substituted', () => {
    const input = body(); delete input.device; input.diagnostics = []; input.submission.diagnosticsSource = 'NOT_COLLECTED';
    validatePayload(input, input.externalRequestId);
    const values = sourceValues(input, { 'itzi.device.hostname': 'host', 'itzi.device.os': 'os', 'itzi.device.appVersion': 'version' });
    for (const name of ['host','os','version']) assert.equal(values[name], '');
});
test('on-behalf provenance is explicit and rejects contradictory measured facts or untrusted identity fields', () => {
    for (const key of ['deviceRelationship','diagnosticsSource']) { const input = body(); delete input.submission[key]; assert.throws(() => validatePayload(input,input.externalRequestId), { code: 'INVALID_ITZI_SUBMISSION' }); }
    const uncollected = body(); uncollected.submission.diagnosticsSource = 'NOT_COLLECTED';
    assert.throws(() => validatePayload(uncollected, uncollected.externalRequestId), { code: 'ITZI_DIAGNOSTIC_PROVENANCE_CONFLICT' });
    uncollected.diagnostics = [{ code:'REMOTE',result:'not_run' }]; validatePayload(uncollected,uncollected.externalRequestId);
    const same = body(); same.submission.deviceRelationship = 'SAME_DEVICE';
    assert.throws(() => validatePayload(same,same.externalRequestId), { code: 'ITZI_DEVICE_PROVENANCE_CONFLICT' });
    const impersonate = body(); impersonate.submission.identityBinding = { subject:'victim' };
    assert.throws(() => validatePayload(impersonate,impersonate.externalRequestId), { code: 'UNKNOWN_ITZI_FIELD' });
});
test('legacy SELF FrozenBody and explicit SELF remain accepted without mutation', () => {
    const input = structuredClone(example); delete input.ou;
    const frozen = fingerprint(input); validatePayload(input,input.externalRequestId,{legacyReplay:true}); assert.equal(fingerprint(input),frozen);
    const explicit = { ...structuredClone(example), submission:{mode:'SELF'} }; validatePayload(explicit,explicit.externalRequestId);
    assert.notEqual(fingerprint(explicit),fingerprint(example));
});
