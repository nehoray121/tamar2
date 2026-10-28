const { expect } = require('@playwright/test');
const fs = require('node:fs');
const path = require('node:path');
const runtime = JSON.parse(fs.readFileSync(path.resolve('artifacts/field-editor/acceptance/runtime.json'), 'utf8'));
// Reject a stale manifest or any target other than this run's owned temporary instance.
const owner = JSON.parse(fs.readFileSync(path.join(runtime.temporary, 'owner.json'), 'utf8'));
if (owner.runId !== runtime.runId || runtime.origin !== 'http://127.0.0.1:37226' || !runtime.uri.startsWith('mongodb://127.0.0.1:37223/?replicaSet=editor_')) throw Error('Unsafe acceptance target');
const editor = page => page.locator('.tamar-central-field-editor');
const choose = (page, text) => page.locator('.tamar-settings-fields-grid-v4ao > div').first().getByRole('button').filter({ has: page.locator('span[title]', { hasText: text }) }).first().click();
const save = page => editor(page).getByRole('button', { name: 'שמירה', exact: true });
const section = (page, text) => editor(page).getByRole('button', { name: new RegExp(text) });
const name = page => editor(page).getByRole('textbox', { name: 'שם השדה', exact: true });
const field = (value, id) => value.fields.find(item => item.id === id);
async function login(page, number = '990000003') {
    await page.goto(runtime.origin);
    await page.locator('input[name="local-development-personal-number"]').fill(number);
    await page.locator('form button[type="submit"]').click();
    await page.waitForFunction(async () => (await import('/src/store/session.store.js')).useSessionStore.getState().authStatus === 'authenticated');
    await expect.poll(async () => (await api(page)).ok).toBe(true);
}
async function openSettings(page) {
    await page.waitForFunction(async () => (await import('/src/store/session.store.js')).useSessionStore.getState().hierarchyStatus === 'ready');
    await expect.poll(() => page.evaluate(async roomId => {
        const state = (await import('/src/store/session.store.js')).useSessionStore.getState();
        if (state.authStatus !== 'authenticated' || state.hierarchyStatus !== 'ready') return false;
        if (state.showEnvModal) await state.confirmEnvironment(state.organizationHierarchy.environments[0]);
        await state.selectRoom(state.organizationHierarchy.rooms.find(room => room.id === roomId));
        const current = (await import('/src/store/session.store.js')).useSessionStore.getState();
        return current.selectedRoom?.id === roomId && current.hasSelectedRoom;
    }, runtime.roomId)).toBe(true);
    await page.getByRole('button', { name: 'הגדרות מערכת', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'בחרו תבנית' })).toBeVisible();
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
        const { createDefaultSettings } = await import('/src/features/settings/constants/settingsDefaults.js');
        const fresh = await settingsRepository.load(roomId);
        const value = createDefaultSettings();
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
    const c = await mongoose.createConnection(runtime.uri, { dbName: 'tamar_dev', serverSelectionTimeoutMS: 3000 }).asPromise();
    try {
        const Model = require('../../tamar-server/src/modules/settings/models/OrganizationSetting.js');
        const setting = await c.db.collection(Model.collection.collectionName).findOne({ scopeId: new mongoose.Types.ObjectId(runtime.roomId), namespace: 'room-settings' });
        return { value: setting?.value, version: setting?.version, ticketCount: await c.db.collection('tickets').countDocuments({}) };
    } finally { await c.close(); }
}
module.exports = { runtime, editor, choose, save, section, name, field, login, openSettings, api, resetFixture, committed, track, databaseSnapshot };
