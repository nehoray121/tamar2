const { expect } = require('@playwright/test');
const fs = require('node:fs');
const path = require('node:path');
const base = require('./helpers.cjs');
const { runtime } = base;
const editor = page => page.locator('.tamar-central-field-editor');
const choose = (page, text) => page.locator('.tamar-settings-fields-grid-v4ao > div').first().getByRole('button').filter({ has: page.locator('span[title]', { hasText: text }) }).first().click();
const save = page => editor(page).getByRole('button', { name: 'שמירה', exact: true });
const section = (page, text) => editor(page).getByRole('button', { name: new RegExp(text) });
const name = page => editor(page).getByRole('textbox', { name: 'שם השדה', exact: true });
const field = (value, id) => value.fields.find(item => item.id === id);
async function login(page, number = '990000003') { await base.login(page, number); }
async function openSettings(page) {
    if (!(await page.locator('aside nav').count())) await base.enterRoom(page);
    await base.navigate(page, 'הגדרות מערכת');
    await expect(page.getByRole('heading', { name: 'בחרו תבנית', exact: true })).toBeVisible();
}
async function api(page, method = 'GET', value, version) {
    return page.evaluate(async ({ roomId, method, value, version }) => {
        const { authenticatedHttpClient } = await import('/src/features/tickets/boards/api/authenticatedHttpClient.js');
        try {
            const r = await authenticatedHttpClient(`/api/settings/rooms/${roomId}`, { method,
                ...(value === undefined ? {} : { body: { value }, headers: { 'If-Match': `"${version}"` } }) });
            return { ok: true, data: r.data };
        } catch (e) { return { ok: false, status: e.status, code: e.code }; }
    }, { roomId: runtime.roomId, method, value, version });
}
async function resetFixture(page, large = false) {
    await page.evaluate(async ({ roomId, large }) => {
        const { settingsRepository, normalizeSettings } = await import('/src/features/settings/services/settingsRepository.js');
        const { createDefaultSettings, legacyInquiryFields, createDefaultSections } = await import('/src/features/settings/constants/settingsDefaults.js');
        const fresh = await settingsRepository.load(roomId);
        const value = createDefaultSettings();
        // These scenarios explicitly configure their synthetic historical fields.
        // Empty rooms correctly start without custom fields in the current product.
        value.fields = structuredClone(legacyInquiryFields);
        value.sections = createDefaultSections(value.fields);
        value.tableFields = value.fields.filter(field => field.showInRow !== false).map(field => field.id);
        value.acceptanceMetadata = { sentinel: 'retain-root', nested: [1, 2] };
        value.general.acceptanceMetadata = 'retain-general';
        value.fields.find(f => f.id === 'city').acceptanceMetadata = 'retain-parent';
        if (large) {
            const parent = value.fields.find(f => f.id === 'city');
            const child = value.fields.find(f => f.id === 'neighborhood');
            parent.options = Array.from({ length: 30 }, (_, i) => `עיר ${String(i + 1).padStart(2, '0')}`);
            child.options = Array.from({ length: 50 }, (_, i) => `שכונה ${String(i + 1).padStart(2, '0')}`);
            child.dependencyMap = { [parent.options[0]]: [child.options[0], child.options[49]] };
        }
        await settingsRepository.save(roomId, normalizeSettings(value), fresh.version);
        // The first mongoose document creation minimizes empty objects; updates
        // preserve the canonical settings shape. Establish that normal shape
        // before exact before/after invariance assertions, also on an empty DB.
        const initialized = await settingsRepository.load(roomId);
        await settingsRepository.save(roomId, initialized.settings, initialized.version);
    }, { roomId: runtime.roomId, large });
}
async function committed(page) {
    await expect(editor(page).locator('.tfe-feedback')).toHaveText('השינויים נשמרו');
    await expect(save(page)).toBeDisabled();
    const r = await api(page); expect(r.ok).toBe(true); return r.data;
}
function track(page) {
    const writes = [];
    page.on('request', r => { if (new URL(r.url()).pathname.startsWith('/api/') && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(r.method())) writes.push({ method: r.method(), path: new URL(r.url()).pathname }); });
    return writes;
}
async function databaseSnapshot() {
    const mongoose = require('../../tamar-server/node_modules/mongoose');
    const multiDatabase = runtime.architecture === 'multi-db-v1';
    if (multiDatabase || process.env.TAMAR_FULL_ACCEPTANCE === '1') {
        require('../full-system-acceptance/ownership.cjs')(base.audit, runtime);
    } else {
        const owner = JSON.parse(fs.readFileSync(path.join(runtime.temporary, 'owner.json')));
        const expectedPorts = { mongo: 38323, auth: 38324, backend: 38325, frontend: 38326, preview: 38327 };
        if (runtime.architecture || owner.runId !== base.audit.runId || owner.pid !== runtime.pid || runtime.runId !== base.audit.runId
            || runtime.origin !== 'http://127.0.0.1:38326'
            || runtime.uri !== `mongodb://127.0.0.1:38323/?replicaSet=remediation_${base.audit.runId.replaceAll('-', '')}&directConnection=true`
            || Object.entries(expectedPorts).some(([key, value]) => owner.ports[key] !== value || runtime.ports[key] !== value)
            || !path.basename(runtime.temporary).startsWith('tamar-system-remediation-')) throw Error('Unsafe database snapshot runtime');
    }
    const c = await mongoose.createConnection(runtime.uri, { dbName: multiDatabase ? 'tamar_management' : 'tamar_dev', serverSelectionTimeoutMS: 3000 }).asPromise();
    try {
        const hello = await c.db.admin().command({ hello: 1 });
        if (hello.setName !== new URL(runtime.uri).searchParams.get('replicaSet') || !hello.isWritablePrimary) throw Error('Owned replica set verification failed');
        const reader = multiDatabase ? require('../multi-db-migration/evidence-reader.cjs').evidenceReader(c.getClient()) : c.db;
        const setting = await reader.collection('organizationSettings').findOne({ scopeId: new mongoose.Types.ObjectId(runtime.roomId), namespace: 'room-settings' });
        return { value: setting?.value, version: setting?.version, ticketCount: await reader.collection('tickets').countDocuments({}) };
    } finally { await c.close(); }
}
module.exports = { runtime, editor, choose, save, section, name, field, login, openSettings, api, resetFixture, committed, track, databaseSnapshot };
