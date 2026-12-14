'use strict';
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { startAcceptanceBrowser, expect, navigate, navigateThroughSidebar, id, request } = require('../itzi/acceptance-browser-runtime.cjs');
const { login, api, successful, createThroughUi, showTicket, ownedTickets, browserTransfer, browserClose,
    responseFor, assertOk, screenshots, log } = require('./browser.cjs');

const settingsPath = room => '/api/settings/rooms/' + room;
const makeLabel = label => 'בדיקה ' + label + ' ' + randomUUID().slice(0, 6);
const ticketPath = ticket => '/api/tickets/' + ticket.id;

async function saveSettings(page, room, edit) {
    const url = settingsPath(room);
    const config = successful(await api(page, url));
    edit(config.value);
    return successful(await api(page, url, 'PUT', { value: config.value }, config.version));
}

async function addField(page, room, field) {
    return saveSettings(page, room, value => {
        value.fields.push({ active: true, visible: true, showInNewInquiry: true, showInDetails: true,
            group: 'room', scope: 'room', type: 'text', width: 'חצי רוחב', ...field });
    });
}

async function openFieldEditor(page, name) {
    await navigateThroughSidebar(page, 'settings');
    await page.getByRole('button', { name: 'הגדרות פנייה', exact: true }).click();
    await page.locator('.tamar-settings-active-region').getByText(name, { exact: true }).click();
    return page.locator('.tamar-central-field-editor');
}

async function editTicket(page, ticket) {
    const modal = await showTicket(page, ticket, 'open');
    await modal.getByRole('button', { name: 'עריכת פנייה', exact: true }).click();
    return modal;
}

async function saveTicket(page, modal, ticket, status = 200) {
    const response = responseFor(page, ticketPath(ticket), 'PATCH');
    await modal.getByRole('button', { name: 'שמור שינויים', exact: true }).click();
    assert.equal((await response).status(), status);
}

async function run() {
    const report = {};
    const env = await startAcceptanceBrowser({ loginMode: 'LOCAL', configure: false,
        fixtureOptions: { roomFields: 'none', legacyActorTokens: false }, report });
    const [room, destination] = env.fixture.rooms.map(id);
    const database = ownedTickets(env.fixture);
    const withActor = async (actor, current, fn, number) => {
        const { page, context } = await login(env, actor, current, true, number);
        try { return await fn(page); } finally { await context.close(); }
    };
    const failed = [];
    async function step(name, scenario) {
        if (process.argv.length > 2 && !process.argv.slice(2).includes(name)) return;
        try { await scenario(); log('journey.passed', { name }); }
        catch (error) { failed.push(name); log('journey.failed', { name, message: error.message, stack: error.stack }); }
    }
    try {
        await step('A', () => withActor('environmentAdmin', room, async admin => {
            await navigate(admin, 'user_management');
            await admin.getByRole('button', { name: 'צור משתמש חדש', exact: true }).click();
            const form = admin.getByRole('form', { name: 'יצירת משתמש חדש', exact: true });
            const personalNumber = '00000' + String(BigInt('0x' + randomUUID().slice(0, 8))).padStart(10, '0');
            await form.getByRole('textbox', { name: /^מספר אישי/ }).fill(personalNumber);
            assert.equal(await form.locator('input[type="password"]').count(), 0);
            const name = makeLabel('משתמש');
            await form.getByRole('textbox', { name: 'שם מלא', exact: true }).fill(name);
            await form.getByRole('combobox', { name: 'רמת הרשאה', exact: true }).selectOption('ROOM_MANAGER');
            const rooms = form.getByRole('combobox', { name: /^חדר/ });
            if (await rooms.count()) await rooms.selectOption({ label: env.fixture.rooms[0].name });
            await screenshots(admin, 'A-user-before-create');
            const pending = responseFor(admin, '/api/users');
            await form.getByRole('button', { name: 'צור משתמש', exact: true }).click();
            const creation = await pending;
            assert.equal(creation.request().postDataJSON().personalNumber, personalNumber);
            assert.equal('password' in creation.request().postDataJSON(), false);
            const created = await assertOk(creation, 201);
            await expect(admin.getByRole('button', { name: 'שמור פרטי משתמש', exact: true })).toBeVisible();
            const changedName = name + ' עודכן';
            await admin.getByRole('textbox', { name: 'שם מלא', exact: true }).fill(changedName);
            const updating = responseFor(admin, '/api/users/' + created.id, 'PATCH');
            await admin.getByRole('button', { name: 'שמור פרטי משתמש', exact: true }).click();
            assert.equal((await assertOk(await updating, 200)).displayName, changedName);
            const duplicate = await api(admin, '/api/users', 'POST', creation.request().postDataJSON());
            assert.equal(duplicate.status, 409);
            await withActor('manager', room, async user => {
                const me = successful(await api(user, '/api/auth/me'));
                assert.equal(me.user.id, created.id);
                const ticket = await createThroughUi(user, makeLabel('פניית משתמש חדש'));
                assert.equal(String((await database.find(ticket)).createdBy), created.id);
                await withActor('destinationManager', destination, async target => {
                    await browserTransfer(user, target, ticket, destination);
                    await browserClose(target, ticket, makeLabel('סגירה'));
                });
                assert.equal((await database.find(ticket)).status, 'CLOSED');
                const latest = successful(await api(admin, '/api/users/' + created.id));
                successful(await api(admin, '/api/users/' + created.id, 'PATCH', { isActive: false }, latest.version));
                assert.equal((await request(env.runtime, '/api/rooms/' + room + '/boards/OPEN/items', { personalNumber })).status, 403);
                const disabled = await login(env, 'manager', room, false, personalNumber);
                try {
                    assert.equal(disabled.response.status(), 403);
                    assert.equal((await disabled.response.json()).error.code, 'USER_DISABLED');
                    await expect(disabled.page.locator('[name="local-development-personal-number"]')).toBeVisible();
                }
                finally { await disabled.context.close(); }
            }, personalNumber);
        }));
        await step('B', () => withActor('manager', room, async page => {
            const name = 'שדה חובה לבדיקה', key = 'regression-required';
            await addField(page, room, { id: key, name, required: false });
            await page.reload();
            const editor = await openFieldEditor(page, name);
            await editor.getByRole('checkbox', { name: 'שדה חובה', exact: true }).check();
            const saved = responseFor(page, settingsPath(room), 'PUT');
            await editor.getByRole('button', { name: 'שמירה', exact: true }).click();
            assert.equal((await saved).status(), 200);
            assert.equal(successful(await api(page, settingsPath(room))).value.fields.find(field => field.id === key).required, true);
            await screenshots(page, 'B-required-field-editor');
            const value = makeLabel('שדה חובה');
            try {
                const ticket = await createThroughUi(page, makeLabel('פרסום וסגירה'), true, false,
                    entry => entry.getByRole('textbox', { name, exact: true }).fill(value));
                const stored = await database.find(ticket);
                assert.equal(stored.fieldValues[key], value);
                assert.equal(stored.status, 'CLOSED');
                await expect(await showTicket(page, ticket, 'closed')).toContainText(value);
                await screenshots(page, 'B-closed-custom-field');
            } finally { await saveSettings(page, room, value => { value.fields.find(field => field.id === key).required = false; }); }
        }));
        await step('C', () => withActor('manager', room, async page => {
            const ticket = await createThroughUi(page, makeLabel('רענון ועריכה'));
            await page.reload();
            const modal = await editTicket(page, ticket);
            const priority = modal.getByRole('combobox', { name: /דחיפות/ });
            await priority.selectOption('HIGH');
            await saveTicket(page, modal, ticket);
            await expect(modal.getByRole('button', { name: /צ׳אט|צ'אט/ })).toBeVisible();
            await modal.getByRole('button', { name: /צ׳אט|צ'אט/ }).click();
            const message = makeLabel('הודעה');
            await page.getByTestId('ticket-chat-composer').fill(message);
            const sent = responseFor(page, ticketPath(ticket) + '/messages');
            await page.getByTestId('ticket-chat-send').click();
            assert.equal((await sent).ok(), true);
            await expect(page.getByTestId('ticket-chat-message').filter({ hasText: message })).toHaveCount(1);
            await page.getByTestId('ticket-chat-close').click();
            await modal.getByTestId('ticket-details-close').click();
            await withActor('environmentAdmin', destination, async observer => {
                const dashboard = '/api/dashboard';
                const observation = observer.waitForResponse(async response => {
                    if (new URL(response.url()).pathname !== dashboard || !response.ok()) return false;
                    const { data } = await response.json().catch(() => ({}));
                    const items = data?.trend?.flatMap(group => group.items || []) || [];
                    return items.some(item => item.ticketId === ticket.id && item.status === 'closed');
                }, { timeout: 40000 });
                const observerUrl = observer.url();
                await withActor('destinationManager', destination, async target => {
                    await browserTransfer(page, target, ticket, destination);
                    await browserClose(target, ticket, makeLabel('סיום טיפול'));
                });
                await observation;
                assert.equal(observer.url(), observerUrl);
                await screenshots(observer, 'C-dashboard-after-realtime');
            });
            const record = await database.find(ticket);
            assert.equal(record.status, 'CLOSED');
            assert.equal(record.priority, 'HIGH');
        }));
        await step('D', () => withActor('manager', room, async first => {
            const ticket = await createThroughUi(first, makeLabel('עריכה במקביל'));
            await withActor('environmentAdmin', room, async second => {
                const main = await editTicket(first, ticket), other = await editTicket(second, ticket);
                const firstPhone = main.getByRole('textbox', { name: 'טלפון ליצירת קשר', exact: true });
                const secondPhone = other.getByRole('textbox', { name: 'טלפון ליצירת קשר', exact: true });
                await firstPhone.fill('0501000001');
                await secondPhone.fill('0502000002');
                await saveTicket(first, main, ticket);
                await saveTicket(second, other, ticket, 409);
                await expect(secondPhone).toHaveValue('0502000002');
                const stored = await database.find(ticket);
                assert.equal(stored.fieldValues.phone, '0501000001');
                assert.equal(await database.model.countDocuments({ _id: stored._id }), 1);
                await screenshots(second, 'D-concurrent-edit-conflict');
            });
        }));
        await step('E', () => withActor('manager', room, async source => {
            const name = 'שדה היסטורי', key = 'regression-historic';
            await addField(source, room, { id: key, name, required: false });
            await source.reload();
            const original = makeLabel('ערך מותאם');
            const historical = makeLabel('פנייה היסטורית');
            const ticket = await createThroughUi(source, historical, false, false,
                page => page.getByRole('textbox', { name, exact: true }).fill(original));
            const initial = await database.find(ticket);
            const customerId = '00001234567890123456', phone = '000012345678901';
            assert.equal(initial.fieldValues[key], original);
            // This synthetic legacy record predates the new-inquiry input limit.
            assert.equal((await database.model.updateOne({ _id: initial._id }, { $set: {
                'fieldValues.customerId': customerId, 'fieldValues.phone': phone
            } })).modifiedCount, 1);
            await saveSettings(source, room, value => { value.fields.find(field => field.id === key).name = name + ' מעודכן'; });
            await source.reload();
            const modal = await editTicket(source, ticket);
            await expect(modal.getByRole('textbox', { name: 'טלפון ליצירת קשר', exact: true })).toHaveValue(phone);
            await modal.getByRole('textbox', { name: name + ' מעודכן', exact: true }).fill(original + ' חדש');
            await saveTicket(source, modal, ticket);
            await modal.getByTestId('ticket-details-close').click();
            await withActor('destinationManager', destination, async target => {
                await browserTransfer(source, target, ticket, destination);
                await browserClose(target, ticket, makeLabel('סגירה היסטורית'));
                const closed = await showTicket(target, ticket, 'closed');
                await expect(closed).toContainText(historical);
                await screenshots(target, 'E-historical-ticket-closed');
            });
            const stored = await database.find(ticket);
            assert.equal(stored.status, 'CLOSED');
            assert.deepEqual([stored.fieldValues.customerId, stored.fieldValues.phone, stored.fieldValues[key]],
                [customerId, phone, original + ' חדש']);
        }));
        await step('multi-room', () => withActor('environmentAdmin', room, async admin => {
            const ordinary = env.fixture.users.ordinary;
            const userPath = '/api/users/' + ordinary.id;
            const board = roomId => '/api/rooms/' + roomId + '/boards/OPEN/items';
            const auth = { personalNumber: ordinary.personalNumber };
            assert.equal((await request(env.runtime, board(destination), auth)).status, 403);
            const scope = { scopeType: 'ROOM', scopeId: destination, systemId: id(env.fixture.system),
                environmentId: id(env.fixture.environment), subEnvironmentId: id(env.fixture.subEnvironment), roomId: destination };
            successful(await api(admin, userPath + '/memberships', 'POST', { role: 'ROOM_USER', scope }));
            const updated = successful(await api(admin, userPath));
            const membership = updated.memberships.find(entry => entry.scopeId === destination && entry.isActive !== false);
            assert.ok(membership);
            await withActor('ordinary', destination, async page => {
                assert.equal((await api(page, board(destination))).status, 200);
                assert.equal((await api(page, board(room))).status, 200);
                const thirdRoom = id(env.fixture.graphs[1].rooms[0]);
                assert.equal((await request(env.runtime, board(thirdRoom), auth)).status, 404);
                await screenshots(page, 'multi-room-authorized-destination');
                successful(await api(admin, userPath + '/memberships/' + membership.id, 'DELETE'));
                assert.equal((await request(env.runtime, board(destination), auth)).status, 403);
                assert.equal((await request(env.runtime, board(room), auth)).status, 200);
            });
        }));
        await step('mail-preview-api', () => withActor('super', room, async admin => {
            const settings = '/api/environments/' + id(env.fixture.environment) + '/email-settings';
            const initial = successful(await api(admin, settings));
            const fromAddress = 'regression@example.invalid', replyTo = 'reply@example.invalid';
            const saved = successful(await api(admin, settings, 'PUT', { defaultEmailDomain: 'IAF.idf.il', fromAddress, replyTo }, initial.version));
            assert.equal(saved.fromAddress, fromAddress);
            assert.equal(saved.replyTo, replyTo);
            assert.equal((await api(admin, settings, 'PUT', { defaultEmailDomain: 'IAF.idf.il', fromAddress }, initial.version)).status, 409);
            await withActor('manager', room, async manager => {
                for (const type of ['OPENED', 'CLOSED']) {
                    const previewPath = settingsPath(room) + '/customer-email-preview?type=' + type;
                    const preview = successful(await api(manager, previewPath));
                    assert.equal(preview.eventType, type);
                    assert.equal(preview.from, fromAddress);
                    assert.match(preview.html, /<html\b/i);
                    assert.ok(preview.subject.length > 0 && preview.recipient?.includes('@'));
                    const ordinary = { personalNumber: env.fixture.users.ordinary.personalNumber };
                    assert.equal((await request(env.runtime, previewPath, ordinary)).status, 403);
                }
            });
        }));
        await step('organization', () => withActor('super', room, async admin => {
            await navigate(admin, 'super_admin');
            const tabs = admin.getByRole('navigation', { name: 'טאבי מרכז שליטה', exact: true });
            await expect(tabs).toBeVisible();
            for (const name of ['ביצועים ותפעול', 'משתמשים והרשאות', 'בקרת מערכת', 'יומן שינויים', 'מבנה ארגוני']) {
                if (name === 'משתמשים והרשאות') await admin.getByRole('button', { name: 'ניהול והגדרות', exact: true }).click();
                const tab = tabs.getByRole('button', { name, exact: true });
                await tab.click();
                await expect(tab).toHaveAttribute('aria-current', 'page');
            }
            await admin.getByTestId('super-admin-create-environment').click();
            const name = makeLabel('סביבה'), ou = '0000000004';
            await admin.getByTestId('organization-create-name').fill(name);
            await admin.getByTestId('organization-create-ou').fill(ou);
            const environments = '/api/systems/' + id(env.fixture.system) + '/environments';
            const pending = responseFor(admin, environments);
            await admin.getByRole('button', { name: 'יצירת סביבה', exact: true }).last().click();
            const environment = await assertOk(await pending, 201);
            const ouPath = '/api/environments/' + environment.id + '/ou';
            const current = successful(await api(admin, ouPath));
            assert.equal(current.ou, ou);
            assert.equal((await api(admin, environments, 'POST', { name: makeLabel('כפילות OU'), ou })).status, 409);
            const renamed = successful(await api(admin, ouPath, 'PUT', { ou: '0000000005' }, current.version));
            assert.equal(renamed.ou, '0000000005');
            const sub = successful(await api(admin, '/api/environments/' + environment.id + '/sub-environments', 'POST', { name: makeLabel('תת־סביבה') }));
            const child = successful(await api(admin, '/api/sub-environments/' + sub.id + '/rooms', 'POST', { name: makeLabel('חדר'), requestId: randomUUID(), fieldCopies: [] }));
            assert.ok(child.id);
            await screenshots(admin, 'control-center-organization');
        }));
        await step('cross-hierarchy-transfers', () => withActor('super', room, async admin => {
            const envId = id(env.fixture.environment);
            const foreign = env.fixture.graphs[1];
            const sub = successful(await api(admin, '/api/environments/' + envId + '/sub-environments', 'POST', { name: makeLabel('תת־סביבת העברה') }));
            const createdRoom = successful(await api(admin, '/api/sub-environments/' + sub.id + '/rooms', 'POST', {
                name: makeLabel('חדר העברה'), requestId: randomUUID(), fieldCopies: []
            }));
            const destinations = [
                { roomId: createdRoom.id, environmentId: envId, subEnvironmentId: sub.id },
                { roomId: id(foreign.rooms[0]), environmentId: id(foreign.environment), subEnvironmentId: id(foreign.subEnvironment) }
            ];
            for (const target of destinations) {
                successful(await api(admin, '/api/users/' + env.fixture.users.destinationManager.id + '/memberships', 'POST', {
                    role: 'ROOM_MANAGER', scope: { ...target, systemId: id(env.fixture.system), scopeType: 'ROOM', scopeId: target.roomId }
                }));
            }
            await withActor('manager', room, async source => {
                for (const target of destinations) {
                    const label = makeLabel('העברה בין סביבות');
                    const ticket = await createThroughUi(source, label);
                    await withActor('destinationManager', target.roomId, async recipient => {
                        await browserTransfer(source, recipient, ticket, target.roomId);
                        await browserClose(recipient, ticket, makeLabel('סגירה ביעד'));
                        await expect(await showTicket(recipient, ticket, 'closed')).toContainText(label);
                        await screenshots(recipient, target.environmentId === envId ? 'cross-subenvironment' : 'cross-environment');
                    });
                    const landed = await database.find(ticket);
                    assert.equal(String(landed.originalRoomId), room);
                    assert.equal(String(landed.currentRoomId), target.roomId);
                    assert.equal(landed.status, 'CLOSED');
                    const details = source.getByTestId('ticket-details-modal');
                    if (await details.isVisible()) await source.getByTestId('ticket-details-close').click();
                }
            });
        }));
        await step('local-session', () => withActor('ordinary', room, async page => {
            const input = page.locator('[name="local-development-personal-number"]');
            await page.getByRole('button', { name: 'איפוס התחברות מקומית', exact: true }).click();
            await expect(input).toBeVisible();
            await page.reload();
            await expect(input).toBeVisible();
            await input.fill(env.fixture.users.ordinary.personalNumber);
            const authenticated = responseFor(page, '/api/auth/me');
            await page.getByRole('button', { name: 'כניסה', exact: true }).click();
            assert.equal((await assertOk(await authenticated, 200)).user.id, env.fixture.users.ordinary.id);
            await expect(page.locator('.dashboard-page-v4b')).toBeVisible();
        }));
        await step('concurrent-close', () => withActor('manager', room, async first => {
            const ticket = await createThroughUi(first, makeLabel('סגירה במקביל'));
            await withActor('environmentAdmin', room, async second => {
                const body = { closureSummary: makeLabel('סיכום טיפול') };
                const { version } = await database.find(ticket);
                const attempts = await Promise.all([first, second].map(page => api(page, ticketPath(ticket) + '/close', 'POST', body, version)));
                assert.deepEqual(attempts.map(attempt => attempt.status).sort(), [200, 409]);
                const record = await database.find(ticket);
                assert.equal(record.status, 'CLOSED');
                assert.equal(record.version, version + 1);
                assert.ok(record.closedAt instanceof Date);
                const modal = await showTicket(first, ticket, 'closed');
                await modal.getByRole('button', { name: 'החזרה לפתוחות', exact: true }).click();
                const reopen = responseFor(first, ticketPath(ticket) + '/reopen');
                await first.getByTestId('confirm-reopen-inquiry').click();
                assert.equal((await assertOk(await reopen, 200)).status, 'OPEN');
                assert.equal((await database.find(ticket)).status, 'OPEN');
            });
        }));
        log('journeys.finished', { failed, browser: report.browserVersion, pageErrors: report.pageErrors || [] });
        if (failed.length || report.pageErrors?.length) process.exitCode = 1;
    } finally { await env.close(); }
}

run().catch(error => { log('journeys.error', { message: error.message, stack: error.stack }); process.exitCode = 1; });
