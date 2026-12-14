'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { fork } = require('node:child_process');
const { once } = require('node:events');
const { performance } = require('node:perf_hooks');
const { startAcceptanceBrowser, expect, id, navigateThroughSidebar: navigate, request } = require('../itzi/acceptance-browser-runtime.cjs');
const { login, fillManual, showTicket } = require('./browser.cjs');
const { selectTransferDestination } = require('../inquiry-ui/transfer-destination.cjs');
const mongo = require('../../tamar-server/node_modules/mongoose');

const output = process.env.TAMAR_ITZI_TEST_OUTPUT;
assert.ok(output && process.env.TAMAR_TEST_OWNERSHIP);
const mode = process.argv[2] || 'workflow';
const report = { mode, results: [] };
const record = (check, evidence = {}) => { report.results.push({ check, ...evidence }); console.log(JSON.stringify(report.results.at(-1))); };
const shot = async (page, name) => { await page.evaluate(() => document.fonts.ready); await page.screenshot({ path: path.join(output, `${name}.png`) }); };
const as = (env, actor, route, method = 'GET', body, version) => request(env.runtime, route, {
    personalNumber: env.fixture.users[actor].personalNumber, method, body,
    headers: version === undefined ? {} : { 'If-Match': `"${version}"` }
});
const data = (response, status = 200) => { assert.equal(response.status, status, JSON.stringify(response.body?.error)); return response.data; };
const fields = { customerId: '01234567', customerName: 'לקוח בדיקה', phone: '0501234567' };
const newTicket = (roomId, extra = {}) => ({ roomId, subject: 'פנייה בבדיקה מבודדת', description: 'תיאור בדיקה ממוחשבת', priority: 'LOW',
    clientRequestId: randomUUID(), fieldValues: fields, ...extra });

async function sla(env, page, room, otherRoom) {
    const route = `/api/sla/rooms/${room}`;
    await navigate(page, 'settings');
    await page.getByRole('button', { name: 'הגדרות כלליות', exact: true }).click();
    const card = page.getByTestId('sla-settings-card');
    await expect(card.getByTestId('sla-field-choice')).toBeEnabled();
    const settingsPath = `/api/settings/rooms/${room}`;
    const original = data(await as(env, 'super', settingsPath));
    const field = { id: 'qa-sla', name: 'סוג שירות לבדיקה', type: 'select', options: ['רגיל', 'דחוף'] };
    data(await as(env, 'super', settingsPath, 'PUT', { value: { ...original.value, fields: [field] } }, original.version));
    const choice = card.getByTestId('sla-field-choice');
    try {
        await expect(choice.locator('option[value="qa-sla"]')).toHaveCount(1, { timeout: 5000 });
        record('Open SLA editor updates its choices after the room fields change');
    } catch (error) {
        record('Open SLA editor has stale field choices after successful room settings save', { issue: error.message.split('\n')[0] });
        if (mode !== 'sla-before') throw error;
        await card.getByRole('button', { name: 'טעינת ההגדרות השמורות' }).click();
        await expect(choice.locator('option[value="qa-sla"]')).toHaveCount(1);
    }
    await choice.selectOption(field.id);
    for (const value of await card.locator('input[type="number"]').all()) await value.fill('4');
    const existing = data(await as(env, 'manager', '/api/tickets', 'POST', newTicket(room, { fieldValues: { ...fields, 'qa-sla': 'רגיל' } })), 201);
    await card.getByRole('button', { name: 'תצוגה מקדימה', exact: true }).click();
    const preview = card.getByTestId('sla-policy-preview');
    await expect(preview).toBeVisible();
    await preview.getByRole('checkbox').check();
    const response = page.waitForResponse(res => new URL(res.url()).pathname === route && res.request().method() === 'PUT');
    await card.getByRole('button', { name: 'הפעלת מדיניות', exact: true }).click();
    const result = await response;
    assert.equal(result.status(), 200, JSON.stringify((await result.json()).error));
    const updated = (await result.json()).data;
    assert.equal(updated.affectedOpen, 1);
    const database = await env.runtime.services.organization.integrityService.resolveRoom(room);
    const factory = require('../../tamar-server/src/infrastructure/database/modelFactory.js');
    const policy = await factory.modelForEnvironment('TamarSlaPolicy', database.environment._id);
    const stored = await policy.collection.findOne({ _id: database.room._id });
    assert.equal(stored.version, updated.policy.version);
    assert.equal(stored.policy.fieldId, field.id);
    const ticket = data(await as(env, 'manager', `/api/tickets/${existing.id}`));
    assert.equal(ticket.sla.policyVersion, stored.version);
    assert.ok(ticket.sla.dueAt);
    assert.equal(data(await as(env, 'super', `/api/sla/rooms/${otherRoom}`)).policy.version, 0);
    await page.reload();
    await page.getByRole('button', { name: 'הגדרות כלליות', exact: true }).click();
    await expect(choice).toHaveValue(field.id);
    await shot(page, 'sla');
    record('SLA persists the room policy and recalculates an open inquiry', { version: stored.version, affected: updated.affectedOpen });
    if (mode === 'sla-before') return;
    const roomSummary = data(await as(env, 'manager', `/api/dashboard?roomId=${room}`));
    assert.equal(roomSummary.sla.enabled, true);
    const central = data(await as(env, 'super', '/api/dashboard'));
    assert.equal(central.sla.enabled, true);
    const Worker = require('../../tamar-server/src/modules/sla/SlaWorker.js');
    const worker = new Worker({ environmentId: database.environment._id, logger: env.runtime.logger,
        clock: () => new Date(Date.parse(ticket.sla.dueAt) + 1000) });
    const processed = await worker.runOnce({ startup: true });
    assert.equal(processed.failed, undefined);
    assert.equal(processed.processed, 1);
    const events = data(await as(env, 'manager', `/api/sla/tickets/${ticket.id}/events`));
    assert.ok(events.items.some(event => event.kind === 'BREACHED'));
    record('Room and central dashboards read SLA; background cycle records a breach', { processed: processed.processed });

    const port = env.runtime.server.address().port;
    await new Promise(resolve => env.io.close(resolve));
    const child = fork(path.resolve(__dirname, '../itzi/full-authentication-restart-child.cjs'), [], {
        silent: true, windowsHide: true, env: { ...process.env, TAMAR_RESTART_PORT: String(port), TAMAR_RESTART_BROWSER_ORIGIN: env.origin }
    });
    const log = fs.createWriteStream(path.join(output, 'sla-restart-node.log'));
    child.stdout.pipe(log, { end: false });
    child.stderr.pipe(log, { end: false });
    try {
        const [ready] = await once(child, 'message', { signal: AbortSignal.timeout(20000) });
        assert.equal(ready.ready, true);
        assert.notEqual(ready.pid, process.pid);
        const after = data(await as(env, 'manager', route));
        assert.deepEqual(after.policy, updated.policy);
        assert.equal(data(await as(env, 'manager', `/api/tickets/${existing.id}`)).sla.policyVersion, stored.version);
        record('Separate server process on the same port reads the saved policy and inquiry snapshot', { node: ready.node });
    } finally {
        if (child.exitCode === null) {
            try {
                const stopped = once(child, 'exit', { signal: AbortSignal.timeout(10000) });
                if (child.connected) child.send('stop');
                await stopped;
            } catch { child.kill(); }
        }
        log.end();
    }
}

async function perf(env, page, room) {
    for (let index = 0; index < 17; index++) data(await as(env, 'manager', '/api/tickets', 'POST',
        newTicket(room, { subject: `בדיקת ביצועים ${index}` })), 201);
    const database = await env.runtime.services.organization.integrityService.resolveRoom(room);
    const registry = require('../../tamar-server/src/infrastructure/database/modelFactory.js');
    const dbs = [registry.connectionFor('users').db, registry.connectionFor('management').db,
        mongo.connection.useDb(database.environment.databaseName, { useCache: true }).db];
    for (const db of dbs) await db.command({ profile: 2 });
    const requests = [];
    page.on('request', req => { const url = new URL(req.url()); if (url.pathname.includes('/boards/')) requests.push(url.pathname + url.search); });
    const cdp = await page.context().newCDPSession(page);
    const reportStep = async (label, button, expectedPage) => {
        const since = new Date();
        const requestsBefore = requests.length;
        const start = performance.now();
        await button();
        await expect(page.getByText(`עמוד ${expectedPage} מתוך 3`, { exact: true })).toBeVisible();
        const ms = Math.round(performance.now() - start);
        await page.waitForTimeout(300);
        const commands = (await Promise.all(dbs.map(db => db.collection('system.profile').countDocuments({
            ts: { $gte: since }, op: { $in: ['query', 'command', 'getmore'] }, 'command.profile': { $exists: false },
            ns: { $not: /\.system\.profile$/u }
        })))).reduce((total, count) => total + count, 0);
        const heap = await cdp.send('Runtime.getHeapUsage');
        record(label, { ms, requests: requests.slice(requestsBefore), profiledMongoOperations: commands, heapUsedBytes: heap.usedSize });
    };
    try {
        await reportStep('First load', () => navigate(page, 'open'), 1);
        await reportStep('Next page', () => page.getByRole('button', { name: 'הבא >', exact: true }).click(), 2);
        await reportStep('Return to page one', () => page.getByRole('button', { name: '< קודם', exact: true }).click(), 1);
        await reportStep('Already loaded page two', () => page.getByRole('button', { name: 'הבא >', exact: true }).click(), 2);
        const route = `/api/rooms/${room}/boards/OPEN/items?page=1&limit=7`;
        const start = performance.now();
        const responses = await Promise.all(Array.from({ length: 12 }, (_, index) => as(env, index % 2 ? 'ordinary' : 'manager', route)));
        assert.ok(responses.every(row => row.status === 200));
        record('Concurrent board API reads', { completed: responses.length, ms: Math.round(performance.now() - start) });
    } finally { for (const db of dbs) await db.command({ profile: 0 }); }
}

async function workflow(env, source, room, target) {
    const targetRoute = `/api/settings/rooms/${target}`;
    const initial = data(await as(env, 'destinationManager', targetRoute));
    const network = { id: 'qa-network', name: 'כתובת IP לבדיקה', type: 'text', required: false };
    data(await as(env, 'destinationManager', targetRoute, 'PUT', { value: { ...initial.value, fields: [network] } }, initial.version));
    const { page: admin } = await login(env, 'destinationManager', target);
    await navigate(admin, 'settings');
    await admin.getByRole('button', { name: 'הגדרות תצוגה', exact: true }).click();
    await expect(admin.getByRole('button', { name: 'תצוגה', exact: true })).toHaveCount(0);
    await admin.getByRole('button', { name: 'הגדרות פנייה', exact: true }).click();
    await admin.getByRole('button', { name: 'תצוגה', exact: true }).click();
    const editor = admin.getByRole('dialog', { name: 'עיצוב טופס פתיחת פנייה' });
    await editor.locator('summary[aria-label="רוחב או גרירת כתובת IP לבדיקה"]').dragTo(editor.locator('[data-layout-field="treatment"]'));
    await editor.locator('summary[aria-label="רוחב או גרירת כתובת IP לבדיקה"]').click();
    await editor.getByRole('combobox', { name: 'רוחב כתובת IP לבדיקה' }).selectOption('רוחב מלא');
    await expect(editor.getByRole('status').filter({ hasText: 'יש שינויים שלא נשמרו' })).toHaveText('יש שינויים שלא נשמרו');
    await shot(admin, 'creation-layout');
    await editor.getByRole('button', { name: 'שמירת שינויים' }).click();
    await expect(editor).toBeHidden();
    const layout = data(await as(env, 'destinationManager', targetRoute)).value;
    assert.equal(layout.inquiryCreationLayout.room[0].id, network.id);
    assert.equal(layout.inquiryCreationLayout.room[0].width, 'רוחב מלא');
    assert.deepEqual(layout.sections, initial.value.sections);
    assert.deepEqual(layout.tableFields, initial.value.tableFields);
    assert.equal(data(await as(env, 'manager', `/api/settings/rooms/${room}`)).value.inquiryCreationLayout, undefined);
    await admin.reload();
    await admin.getByRole('button', { name: 'הגדרות פנייה', exact: true }).click();
    await admin.getByRole('button', { name: 'תצוגה', exact: true }).click();
    await expect(editor.locator('[data-layout-field="qa-network"] select')).toHaveValue('רוחב מלא');
    await editor.getByRole('button', { name: 'איפוס עיצוב לברירת מחדל' }).click();
    await editor.getByRole('button', { name: 'חזרה לעריכה' }).click();
    await editor.getByRole('button', { name: 'ביטול', exact: true }).click();
    record('Creation layout drag, widths, save, reload, room and surface isolation, reset confirmation');

    await admin.getByRole('button', { name: 'הגדרות כלליות', exact: true }).click();
    await admin.getByRole('button', { name: 'עריכת הנחיות' }).click();
    await admin.getByLabel('הפעלת הנחיות בחדר').check();
    await admin.getByLabel('כותרת החלונית').fill('הנחיות רשת');
    await admin.getByLabel('הסבר כללי').fill('יש לבדוק את הפרטים לפני השליחה');
    for (const [index, [text, type]] of [
        ['בדיקה מתבצעת באמצעות הטופס', 'information'], ['קראתי את כללי החדר', 'acknowledgement'],
        ['יש למלא כתובת IP', 'automatic'], ['הנחיה להשהיה', 'information'], ['הנחיה למחיקה', 'information']
    ].entries()) {
        await admin.getByRole('button', { name: 'הוספת הנחיה' }).click();
        await admin.getByLabel('טקסט ההנחיה').nth(index).fill(text);
        await admin.getByLabel('סוג הנחיה').nth(index).selectOption(type);
    }
    await admin.getByLabel('שדה בטופס').selectOption(network.id);
    await admin.getByLabel('סוג בדיקה', { exact: true }).selectOption('nonempty');
    await admin.getByLabel('פעילה', { exact: true }).nth(3).uncheck();
    await admin.getByRole('button', { name: 'מחיקת הנחיה' }).nth(4).click();
    await admin.getByRole('button', { name: 'העלאת הנחיה 2' }).click();
    await admin.getByRole('button', { name: 'תצוגה מקדימה', exact: true }).last().click();
    await expect(admin.getByRole('dialog', { name: 'הנחיות רשת' }).getByRole('listitem')).toHaveCount(3);
    await admin.getByRole('button', { name: 'סגירת תצוגה מקדימה' }).click();
    await shot(admin, 'guidelines-settings');
    await admin.getByRole('button', { name: 'שמירת הנחיות' }).click();
    await expect(admin.getByText('ההנחיות נשמרו.')).toBeVisible();

    const route = `/api/tickets/creation-targets/${target}/settings?roomId=${room}`;
    const publicForm = data(await as(env, 'ordinary', route)).value;
    assert.deepEqual(publicForm.submissionGuidelines.items.map(item => item.kind), ['acknowledgement', 'information', 'automatic']);
    assert.equal(publicForm.general.submissionGuidelines, undefined);
    const directInput = newTicket(room, { destinationRoomId: target, fieldValues: { ...fields, [network.id]: '192.0.2.8' } });
    const missingConsent = await as(env, 'ordinary', '/api/tickets', 'POST', directInput);
    assert.equal(missingConsent.status, 409);
    assert.equal(missingConsent.body.error.code, 'GUIDELINES_CONFIRMATION_REQUIRED');
    assert.equal((await as(env, 'ordinary', '/api/tickets', 'POST', { ...directInput, fieldValues: fields,
        guidelinesVersion: publicForm.submissionGuidelines.version })).body.error.code, 'GUIDELINES_FIELDS_INVALID');
    assert.equal((await as(env, 'ordinary', targetRoute)).status, 403);
    const another = id(env.fixture.graphs[1].rooms[0]);
    assert.equal(data(await as(env, 'ordinary', `/api/tickets/creation-targets/${another}/settings?roomId=${room}`)).value.submissionGuidelines, undefined);
    data(await as(env, 'ordinary', '/api/tickets', 'POST', newTicket(room, { destinationRoomId: another })), 201);
    record('Guideline creation, deletion, ordering, preview, permissions, room isolation, no-guideline and direct API checks');

    const existing = data(await as(env, 'manager', '/api/tickets', 'POST', newTicket(room)), 201);
    const modal = await showTicket(source, existing, 'open');
    await selectTransferDestination(modal, target);
    assert.equal(await modal.locator('[data-inquiry-section="room"] [data-inquiry-field]').first().getAttribute('data-inquiry-field'), network.id);
    await modal.getByPlaceholder('הסיבה להעברת הפנייה').fill('העברה לבדיקה');
    const currentHash = await source.evaluate(() => location.hash);
    await modal.getByRole('button', { name: 'שליחת הפנייה', exact: true }).click();
    const prompt = source.getByRole('dialog', { name: 'הנחיות רשת' });
    const approve = prompt.getByRole('button', { name: 'אישור ושליחת פנייה' });
    await expect(approve).toBeDisabled();
    await expect(prompt.getByRole('checkbox')).toHaveCount(0);
    await expect(prompt.getByRole('alert')).toContainText('כתובת IP לבדיקה');
    await prompt.getByRole('button', { name: 'חזרה לפנייה' }).click();
    await modal.getByRole('textbox', { name: network.name }).fill('192.0.2.8');
    await modal.getByRole('button', { name: 'שליחת הפנייה', exact: true }).click();
    await expect(approve).toBeEnabled();
    await shot(source, 'submission-guidelines');
    const editing = data(await as(env, 'destinationManager', targetRoute));
    const config = editing.value.general.submissionGuidelines;
    config.description = 'ההנחיות עודכנו בזמן מילוי הטופס';
    data(await as(env, 'destinationManager', targetRoute, 'PUT', { value: editing.value }, editing.version));
    const transferEndpoint = `/api/tickets/${existing.id}/transfers`;
    const wait = () => source.waitForResponse(res => new URL(res.url()).pathname === transferEndpoint && res.request().method() === 'POST');
    const stale = wait();
    await approve.click();
    assert.equal((await stale).status(), 409);
    await expect(modal.getByRole('textbox', { name: network.name })).toHaveValue('192.0.2.8');
    await modal.getByRole('button', { name: 'שליחת הפנייה', exact: true }).click();
    await expect(prompt).toContainText(config.description);
    const submitted = wait();
    await approve.click();
    const acceptedTransfer = await submitted;
    const body = await acceptedTransfer.json();
    assert.equal(acceptedTransfer.status(), 201, JSON.stringify(body.error));
    const newVersion = data(await as(env, 'manager', route)).value.submissionGuidelines.version;
    const transfer = body.data.transfer;
    assert.equal(await source.evaluate(() => location.hash), currentHash);
    const history = data(await as(env, 'manager', `/api/tickets/${existing.id}/history`));
    const confirmations = history.items.filter(row => row.metadata?.submissionGuidelinesConsent);
    assert.equal(confirmations.length, 1);
    assert.equal(confirmations[0].actor.userId, env.fixture.users.manager.id);
    const consent = confirmations[0].metadata.submissionGuidelinesConsent;
    assert.deepEqual(Object.keys(consent).sort(), ['confirmedAt', 'destinationRoomId', 'version']);
    assert.equal(consent.version, newVersion);
    assert.ok(Date.parse(consent.confirmedAt));
    assert.equal((await as(env, 'manager', transferEndpoint, 'POST', { destinationRoomId: target,
        reason: 'בדיקת שליחה חוזרת', guidelinesVersion: newVersion }, existing.version)).status, 409);
    data(await as(env, 'destinationManager', `/api/ticket-transfers/${transfer.id}/accept`, 'POST', {}, body.data.ticket.version));
    record('Existing transfer: automatic checks, return with draft, stale version, audit consent, duplicate guard and acceptance');

    await modal.getByTestId('ticket-details-close').click();
    await fillManual(source, 'פנייה חדשה לחדר היעד');
    const formHash = await source.evaluate(() => location.hash);
    await source.getByRole('button', { name: 'שליחת פנייה לחדר אחר', exact: true }).click();
    const destination = source.getByRole('dialog', { name: 'שליחת פנייה', exact: true });
    const chooseRoom = destination.getByRole('combobox', { name: 'חדר', exact: true });
    if (await chooseRoom.evaluate(element => element.tagName) === 'SELECT') await chooseRoom.selectOption(target);
    else {
        await chooseRoom.click();
        await source.getByRole('listbox').getByRole('option', { name: env.fixture.rooms[1].name, exact: true }).click();
    }
    await destination.getByRole('button', { name: 'אישור בחירת יעד', exact: true }).click();
    await source.getByRole('textbox', { name: network.name }).fill('192.0.2.11');
    await expect(source.locator('.inquiry-room-fields [data-field-id]').first()).toHaveAttribute('data-field-id', network.id);
    await source.getByRole('button', { name: 'שלח פנייה', exact: true }).click();
    await expect(approve).toBeEnabled();
    const newTransfer = source.waitForResponse(response => new URL(response.url()).pathname === '/api/tickets' && response.request().method() === 'POST');
    await approve.click();
    const fresh = await newTransfer;
    assert.equal(fresh.status(), 201, JSON.stringify((await fresh.json()).error));
    assert.equal(await source.evaluate(() => location.hash), formHash);
    record('New inquiry uses the destination layout and one approval without changing the active room');

    const confirmed = { ...directInput, guidelinesVersion: newVersion };
    const concurrent = await Promise.all([as(env, 'ordinary', '/api/tickets', 'POST', confirmed), as(env, 'ordinary', '/api/tickets', 'POST', confirmed)]);
    assert.deepEqual(concurrent.map(item => item.status), [201, 201]);
    assert.equal(concurrent[0].data.id, concurrent[1].data.id);
    const multiline = `שורה ראשונה\n${'תיעוד טיפול ארוך '.repeat(100)}\nשורה שלישית`;
    const saved = data(await as(env, 'manager', '/api/tickets', 'POST', newTicket(room, { fieldValues: { ...fields, treatment: multiline } })), 201);
    assert.equal(data(await as(env, 'manager', `/api/tickets/${saved.id}`)).fieldValues.treatment, multiline);
    await fillManual(source, 'כשל שמירה מדומה');
    const blockedPath = '**/api/tickets';
    await source.route(blockedPath, handler => handler.request().method() === 'POST' ? handler.abort('failed') : handler.continue());
    await source.getByRole('button', { name: 'פרסם פנייה', exact: true }).click();
    await expect(source.locator('.inquiry-workspace').getByRole('alert').filter({ hasText: 'לא ניתן להתחבר לשרת' })).toBeVisible();
    await expect(source.locator('article[role="alert"]').filter({ hasText: 'לא ניתן להתחבר לשרת' })).toHaveCount(0);
    await expect(source.getByTestId('server-connection')).toHaveCount(0);
    await source.unroute(blockedPath);
    const retry = source.waitForResponse(response => new URL(response.url()).pathname === '/api/tickets' && response.request().method() === 'POST');
    await source.getByRole('button', { name: 'פרסם פנייה', exact: true }).click();
    assert.equal((await retry).status(), 201);
    record('New inquiry idempotency, multiline treatment persistence, local publish error and successful retry');
}

async function main() {
    const env = await startAcceptanceBrowser({ loginMode: 'LOCAL', configure: false, report,
        fixtureOptions: { roomFields: 'none', legacyActorTokens: false } });
    try {
        const [room, target] = env.fixture.rooms.map(id);
        const { page } = await login(env, 'manager', room);
        if (mode.startsWith('sla')) await sla(env, page, room, target);
        else if (mode === 'perf') await perf(env, page, room);
        else await workflow(env, page, room, target);
    } finally { await env.close(); }
}

main().catch(error => { report.error = error.stack; console.error(error); process.exitCode = 1; })
    .finally(() => fs.writeFileSync(path.join(output, 'cumulative-browser.json'), JSON.stringify(report, null, 2)));
