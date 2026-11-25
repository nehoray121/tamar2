import test from 'node:test';
import assert from 'node:assert/strict';
import { getCreationEmailDraft, resolveCreationEmail, updateCreationEmailDraft } from '../services/userEmailDefaults.js';
import { createOrganizationHierarchyApi } from '../../rooms/services/organizationHierarchyApi.js';

test('environment email generation preserves the exact personal-number string and leading zeros', () => {
    assert.equal(resolveCreationEmail({ personalNumber: '001234567', defaultDomain: 'IAF.idf.il' }), '001234567@IAF.idf.il');
    assert.equal(resolveCreationEmail({ personalNumber: '0000001', defaultDomain: 'army.idf.il' }), '0000001@army.idf.il');
});
test('an unset or unknown environment domain never invents an address', () => {
    for (const defaultDomain of [null, undefined, '', 'unconfigured.example']) assert.equal(resolveCreationEmail({ personalNumber: '001234567', defaultDomain }), '');
    assert.equal(resolveCreationEmail({ personalNumber: '', defaultDomain: 'IAF.idf.il' }), '');
});
test('the explicit alternate domain overrides the environment default', () => {
    assert.equal(resolveCreationEmail({ personalNumber: '001234567', defaultDomain: 'IAF.idf.il', draft: { mode: 'army.idf.il' } }), '001234567@army.idf.il');
});
test('manual user email survives personal-number and environment-default changes', () => {
    const draft = { mode: 'manual', manual: 'specific@example.invalid' };
    for (const defaultDomain of ['IAF.idf.il', 'army.idf.il']) assert.equal(resolveCreationEmail({ personalNumber: '0000002', defaultDomain, draft }), draft.manual);
});
test('manual drafts stay in their environment and are restored only when returning to it', () => {
    const before = {};
    const drafts = updateCreationEmailDraft(before, 'environment:A', { mode: 'manual', manual: 'a@example.invalid' });
    assert.deepEqual(before, {});
    assert.equal(getCreationEmailDraft(drafts, 'environment:B').mode, 'default');
    assert.equal(getCreationEmailDraft(drafts, 'system:B').manual, '');
    assert.equal(resolveCreationEmail({ personalNumber: '001234567', defaultDomain: 'army.idf.il', draft: getCreationEmailDraft(drafts, 'environment:B') }), '001234567@army.idf.il');
    assert.equal(getCreationEmailDraft(drafts, 'environment:A').manual, 'a@example.invalid');
});
test('returning to default mode regenerates the email without deleting the manual draft', () => {
    let drafts = updateCreationEmailDraft({}, 'A', { mode: 'manual', manual: 'a@example.invalid' });
    drafts = updateCreationEmailDraft(drafts, 'A', { mode: 'default' });
    assert.equal(resolveCreationEmail({ personalNumber: '0000002', defaultDomain: 'IAF.idf.il', draft: getCreationEmailDraft(drafts, 'A') }), '0000002@IAF.idf.il');
    assert.equal(getCreationEmailDraft(drafts, 'A').manual, 'a@example.invalid');
});
test('email settings API targets the explicit environment with a version precondition', async () => {
    const calls = [], api = createOrganizationHierarchyApi(async (...args) => { calls.push(args); return { data: {} }; });
    const signal = new AbortController().signal;
    await api.getEmailSettings({ environmentId: 'environment/A', signal });
    await api.updateEmailSettings({ environmentId: 'environment/B', defaultEmailDomain: 'army.idf.il', version: 0, signal });
    assert.equal(calls[0][0], '/api/environments/environment%2FA/email-settings');
    assert.equal(calls[1][0], '/api/environments/environment%2FB/email-settings');
    assert.deepEqual(calls[1][1], { method: 'PUT', body: { defaultEmailDomain: 'army.idf.il' }, headers: { 'If-Match': '0' }, signal });
    await api.updateEmailSettings({ environmentId: 'environment/B', defaultEmailDomain: 'army.idf.il', fromAddress: 'sender@example.invalid', replyTo: null, version: 1 });
    assert.deepEqual(calls[2][1].body, { defaultEmailDomain: 'army.idf.il', fromAddress: 'sender@example.invalid', replyTo: null });
});
