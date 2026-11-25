'use strict';
const { selectTransferDestination } = require('../inquiry-ui/transfer-destination.cjs');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { startAcceptanceBrowser, navigate, ok, expect, request, id } = require('./acceptance-browser-runtime.cjs');
const customerFields = require('../../tamar-server/tests/helpers/ticketCustomerFields.js');
const { randomUUID } = require('node:crypto');

const output = process.env.TAMAR_ITZI_TEST_OUTPUT;
const loginMode = process.argv[2];
assert.ok(output && ['LOCAL', 'PROD'].includes(loginMode), 'Use owned run-isolated.cjs with LOCAL or PROD');
const report = { loginMode, results: [], pageErrors: [] };
const roles = ['ordinary', 'manager', 'subAdmin', 'environmentAdmin', 'super'];
const numbers = { manager: '000QA-Manager.01', subAdmin: '000QA תת,01' };
const checkResponse = async (page, pathname, method, action, expectedStatus = 200) => {
    const [response] = await Promise.all([
        page.waitForResponse(res => new URL(res.url()).pathname === pathname && res.request().method() === method), action()
    ]);
    const envelope = await response.json();
    assert.equal(response.status(), expectedStatus, JSON.stringify(envelope.error));
    return { response, envelope };
};
const dashboard = page => expect(page.locator('.dashboard-page-v4b')).toBeVisible();
const versionHeader = version => ({ 'If-Match': `"${version}"` });
const addResult = (name, evidence) => { report.results.push({ name, ...evidence }); console.log('PASS ' + name); };

async function run() {
    const env = await startAcceptanceBrowser({ loginMode, report, configure: false,
        fixtureOptions: { legacyActorTokens: false, roomFields: 'none' } });
    try {
        const { fixture, runtime } = env;
        const roomId = id(fixture.rooms[0]);
        const nextRoomId = id(fixture.rooms[1]);
        const otherRoomId = id(fixture.graphs[1].rooms[0]);
        const settingsPath = `/api/settings/rooms/${roomId}`;
        const users = require('../../tamar-server/src/modules/users/models/User.js');
        for (const [actor, number] of Object.entries(numbers)) {
            await users.updateOne({ _id: fixture.users[actor].id }, { $set: { personalNumber: number } });
            fixture.users[actor].personalNumber = number;
        }
        const call = (actor, url, options = {}) => {
            const number = fixture.users[actor].personalNumber;
            const headers = actor === 'subAdmin' ? { 'X-Tamar-Personal-Number-Encoded': encodeURIComponent(number) }
                : { 'X-Tamar-Personal-Number': number };
            return request(runtime, url, { ...options, headers: { ...headers, ...options.headers } });
        };
        const observeWrite = async (page, actor, url, method, action, status) => {
            const { response, envelope } = await checkResponse(page, url, method, action, status);
            const headers = await response.request().allHeaders();
            const encoded = headers['x-tamar-personal-number-encoded'];
            assert.equal(encoded ? decodeURIComponent(encoded) : headers['x-tamar-personal-number'], fixture.users[actor].personalNumber);
            assert.equal(Boolean(encoded), actor === 'subAdmin');
            assert.equal(headers.authorization, undefined);
            return envelope.data;
        };

        const withoutIdentity = await request(runtime, settingsPath, { method: 'PUT', body: { value: {} }, headers: versionHeader(0) });
        assert.equal(withoutIdentity.status, 401);
        assert.equal(withoutIdentity.body.error.code, 'PERSONAL_NUMBER_REQUIRED');
        assert.equal(withoutIdentity.body.error.requestId, withoutIdentity.headers.get('x-request-id'));
        const anonymousPage = await env.browser.newPage();
        try {
            const direct = await anonymousPage.goto(env.origin + settingsPath);
            assert.equal(direct.status(), 401);
            assert.equal((await direct.json()).error.code, 'PERSONAL_NUMBER_REQUIRED');
        } finally { await anonymousPage.close(); }
        const initial = ok(await call('manager', settingsPath));
        const stale = await call('manager', settingsPath, { method: 'PUT', body: { value: initial.value }, headers: versionHeader(initial.version + 1) });
        assert.equal(stale.status, 409);
        assert.equal(stale.body.error.code, 'SETTINGS_VERSION_CONFLICT');
        assert.equal(ok(await call('manager', settingsPath)).version, initial.version);
        addResult('missing identity 401 and genuine settings conflict 409', { statuses: [401, 409] });

        const setting = require('../../tamar-server/src/modules/settings/models/OrganizationSetting.js');
        const legacy = [{ id: 'legacy-display', title: 'תצוגת עבר', renderer: 'old', fields: [
            { id: 'openDate', width: 'half', visible: true, renderer: 'old' },
            { id: 'description', width: 'חצי רוחב', visible: false },
            { id: 'customerEmail', width: 'חצי רוחב', visible: true }
        ] }];
        const invalid = await call('manager', settingsPath, { method: 'PUT', body: { value: { inquiryDetailSections: legacy } }, headers: versionHeader(initial.version) });
        assert.equal(invalid.status, 400);
        assert.equal(invalid.body.error.code, 'INVALID_INQUIRY_DETAIL_LAYOUT');
        await setting.create({ scopeType: 'ROOM', scopeId: roomId, namespace: 'room-settings', systemId: id(fixture.system),
            environmentId: id(fixture.environment), subEnvironmentId: id(fixture.subEnvironment), roomId,
            value: { ...initial.value, inquiryDetailSections: legacy }, version: 1, updatedBy: fixture.users.super.id });

        for (const actor of roles) {
            const { page, context } = await env.createPage({ actor, go: false, roomId });
            try {
                if (actor === 'manager') {
                    // Model an edge that only forwards the original field name.
                    await page.route('**/api/**', async route => {
                        const headers = await route.request().allHeaders();
                        delete headers['x-tamar-personal-number-encoded'];
                        await route.continue({ headers });
                    });
                }
                // Application readiness is asserted below. A cold Vite load on
                // a busy test host must not depend on every asset's load event.
                const enter = () => page.goto(`${env.origin}/?roomId=${roomId}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
                if (loginMode === 'LOCAL') {
                    await enter();
                    await page.locator('input[name="local-development-personal-number"]').fill(fixture.users[actor].personalNumber);
                    const access = await observeWrite(page, actor, '/api/auth/me', 'POST',
                        () => page.getByRole('button', { name: 'כניסה', exact: true }).click());
                    assert.equal(access.user.id, fixture.users[actor].id);
                } else {
                    const access = await observeWrite(page, actor, '/api/auth/me', 'POST', enter);
                    assert.equal(access.user.id, fixture.users[actor].id);
                }
                await dashboard(page);
                const refreshed = await observeWrite(page, actor, '/api/auth/me', 'POST', () => page.reload());
                assert.equal(refreshed.user.id, fixture.users[actor].id);
                await dashboard(page);

                if (actor === 'ordinary' || actor === 'manager') {
                    await navigate(page, 'new');
                    const fields = customerFields({ customerName: 'לקוח בדיקה', customerId: actor === 'manager' ? '00012346' : '00012345' });
                    for (const name of ['customerId', 'phone', 'customerName']) {
                        await page.locator(`[data-inquiry-system-field="${name}"] input`).fill(fields[name]);
                    }
                    await page.locator('[data-learning-anchor="form-description"]').fill(`Tamar identity regression ${loginMode} ${actor}`);
                    const ticket = await observeWrite(page, actor, '/api/tickets', 'POST',
                        () => page.getByRole('button', { name: 'פרסם פנייה', exact: true }).click(), 201);
                    assert.equal(ticket.creator.id, fixture.users[actor].id);
                    const saved = ok(await call(actor, `/api/tickets/${ticket.id}`));
                    assert.equal(saved.version, ticket.version);
                    addResult(`${actor} opens and publishes from the browser`, { status: 201 });
                    if (actor === 'manager') await ticketLifecycle({ page, actor, call, ticket, observeWrite, nextRoomId, env });
                }

                if (actor === 'ordinary') {
                    const settings = ok(await call(actor, settingsPath));
                    const denied = await call(actor, settingsPath, { method: 'PUT', body: { value: settings.value }, headers: versionHeader(settings.version) });
                    assert.equal(denied.status, 403);
                    assert.equal(ok(await call(actor, settingsPath)).version, settings.version);
                    addResult('ordinary user settings write denied', { status: denied.status });
                } else {
                    await navigate(page, 'settings');
                    await page.getByRole('button', { name: 'הגדרות תצוגה', exact: true }).click();
                    const field = page.getByTestId('layout-field-openDate');
                    for (const [title, visible] of [['הסתרה בתצוגת משתמש', false], ['הצגה בתצוגת משתמש', true]]) {
                        const value = await observeWrite(page, actor, settingsPath, 'PUT', () => field.getByTitle(title).click());
                        const refs = value.value.inquiryDetailSections.flatMap(section => section.fields);
                        assert.equal(refs.find(item => item.id === 'openDate').visible, visible);
                        assert.equal(refs.find(item => item.id === 'description').width, 'רוחב מלא');
                        assert.equal(refs.some(item => item.id === 'customerEmail'), false);
                        assert.equal(ok(await call(actor, settingsPath)).version, value.version);
                    }
                    await page.getByRole('button', { name: 'הגדרות כלליות', exact: true }).click();
                    const current = ok(await call(actor, settingsPath));
                    const size = current.value.general.inquiriesPerPage === 7 ? 10 : 7;
                    const general = await observeWrite(page, actor, settingsPath, 'PUT', () => page.getByRole('button', { name: String(size), exact: true }).click());
                    assert.equal(general.value.general.inquiriesPerPage, size);
                    addResult(`${actor} hides/shows inquiry fields and autosaves room settings`, { writes: 3 });
                    if (actor === 'manager') {
                        await page.route(`**${settingsPath}`, async route => {
                            if (route.request().method() !== 'PUT') return route.fallback();
                            const headers = await route.request().allHeaders();
                            delete headers['x-tamar-personal-number'];
                            await route.continue({ headers });
                        });
                        const { envelope } = await checkResponse(page, settingsPath, 'PUT',
                            () => page.getByRole('button', { name: '15', exact: true }).click(), 401);
                        assert.equal(envelope.error.code, 'PERSONAL_NUMBER_REQUIRED');
                        await expect(page.getByText('זיהוי המשתמש חסר.', { exact: false }).first()).toBeVisible();
                        assert.equal(ok(await call(actor, settingsPath)).version, general.version);
                        addResult('missing identity on settings write is shown as identity error', { status: 401 });
                    }
                }
                if (actor === 'super') {
                    await navigate(page, 'dashboard');
                    await page.getByRole('button', { name: 'חזרה לבחירת חדרים', exact: true }).click();
                    const card = room => page.locator(`[data-testid="organization-entity-card"][data-entity-id="${id(room)}"]`);
                    if (!await card(fixture.rooms[1]).count() && await card(fixture.subEnvironment).count()) {
                        await card(fixture.subEnvironment).getByTestId('organization-entity-open').click();
                    }
                    await card(fixture.rooms[1]).getByTestId('organization-entity-open').click();
                    await dashboard(page);
                    const state = await page.evaluate(async () => {
                        const { useSessionStore } = await import('/src/store/session.store.js');
                        const { currentUser, selectedRoom } = useSessionStore.getState();
                        return { userId: currentUser.id, roomId: selectedRoom.id };
                    });
                    assert.deepEqual(state, { userId: fixture.users.super.id, roomId: nextRoomId });
                    addResult('super switches rooms without changing identity');
                    const other = await observeWrite(page, actor, '/api/auth/me', 'POST',
                        () => page.goto(`${env.origin}/?roomId=${otherRoomId}`));
                    assert.equal(other.user.id, fixture.users.super.id);
                    await dashboard(page);
                    const activeRoom = await page.evaluate(async () => {
                        const { useSessionStore } = await import('/src/store/session.store.js');
                        return useSessionStore.getState().selectedRoom.id;
                    });
                    assert.equal(activeRoom, otherRoomId);
                    addResult('super enters another environment and sub-environment without losing identity');
                }
                addResult(`${actor} login and reload`, { status: 200 });
            } catch (error) {
                await page.screenshot({ path: path.join(output, `${actor}-failure.png`) }).catch(() => {});
                fs.writeFileSync(path.join(output, `${actor}-failure.txt`), await page.locator('body').ariaSnapshot().catch(() => ''));
                throw error;
            } finally { await context.close(); }
        }
        assert.deepEqual(report.pageErrors, []);
    } finally { await env.close(); }
}

async function ticketLifecycle({ page, actor, call, ticket, observeWrite, nextRoomId, env }) {
    const ticketPath = `/api/tickets/${ticket.id}`;
    await navigate(page, 'open');
    const row = page.getByTestId('board-item-row').filter({ hasText: ticket.ticketNumber });
    await row.getByRole('button', { name: 'צפה בפנייה', exact: true }).click();
    const modal = page.getByTestId('ticket-details-modal');
    await modal.getByRole('button', { name: 'עריכת פנייה', exact: true }).click();
    await modal.getByRole('textbox', { name: 'טלפון ליצירת קשר', exact: true }).fill('0501111111');
    const edited = await observeWrite(page, actor, ticketPath, 'PATCH',
        () => modal.getByRole('button', { name: 'שמור שינויים', exact: true }).click());
    assert.equal(edited.fieldValues.phone, '0501111111');
    const messagePath = `${ticketPath}/messages`;
    const { message } = ok(await call(actor, messagePath, { method: 'POST', body: { clientMessageId: randomUUID(), content: 'Synthetic delete regression' } }));
    const deletePath = `${messagePath}/${message.id}`;
    await observeWrite(page, actor, deletePath, 'DELETE', () => page.evaluate(async ({ ticketId, messageId, version }) => {
        const { ticketMessagesApi } = await import('/src/features/tickets/chat/api/ticketMessagesApi.js');
        return ticketMessagesApi.deleteTicketMessage({ ticketId, messageId, ifMatch: `"${version}"` });
    }, { ticketId: ticket.id, messageId: message.id, version: message.version }));
    addResult('DELETE message uses browser identity and version header');
    await selectTransferDestination(modal, nextRoomId);
    await modal.getByPlaceholder('הסיבה להעברת הפנייה').fill('העברה לצורך בדיקה');
    await observeWrite(page, actor, `${ticketPath}/transfers`, 'POST',
        () => modal.getByRole('button', { name: 'שליחת הפנייה', exact: true }).click(), 201);
    const pending = ok(await call(actor, ticketPath));
    const destination = await env.createPage({ actor: 'destinationManager', go: false });
    try {
        await destination.page.goto(`${env.origin}/?roomId=${nextRoomId}`);
        if (loginMode === 'LOCAL') {
            await destination.page.locator('input[name="local-development-personal-number"]').fill(env.fixture.users.destinationManager.personalNumber);
            await destination.page.getByRole('button', { name: 'כניסה', exact: true }).click();
        }
        await dashboard(destination.page);
        await navigate(destination.page, 'external');
        await destination.page.getByTestId('board-item-row').filter({ hasText: ticket.ticketNumber })
            .getByRole('button', { name: 'צפה בפנייה', exact: true }).click();
        const receiving = destination.page.getByTestId('ticket-details-modal');
        await observeWrite(destination.page, 'destinationManager', `/api/ticket-transfers/${pending.activeTransferId}/accept`, 'POST',
            () => receiving.getByRole('button', { name: 'קבלת פנייה', exact: true }).click());
        await navigate(destination.page, 'open');
        await destination.page.getByTestId('board-item-row').filter({ hasText: ticket.ticketNumber })
            .getByRole('button', { name: 'צפה בפנייה', exact: true }).click();
        await receiving.getByRole('button', { name: 'סגירת פנייה', exact: true }).click();
        const closing = destination.page.locator('[data-tamar-inquiry-layer="close"]');
        await closing.getByRole('textbox').fill('הפנייה נסגרה במסגרת בדיקה');
        await observeWrite(destination.page, 'destinationManager', `${ticketPath}/close`, 'POST',
            () => closing.getByRole('button', { name: 'סגור פנייה', exact: true }).click());
        const saved = ok(await call('destinationManager', ticketPath));
        assert.equal(saved.currentRoomId, nextRoomId);
        assert.equal(saved.status, 'CLOSED');
        addResult('browser edits, transfers, accepts and closes ticket', { statuses: [200, 201, 200, 200] });
    } finally { await destination.context.close(); }
}

run().catch(error => { report.error = error.stack; console.error(error); process.exitCode = 1; })
    .finally(() => fs.writeFileSync(path.join(output, 'identity-browser-report.json'), JSON.stringify(report, null, 2)));
