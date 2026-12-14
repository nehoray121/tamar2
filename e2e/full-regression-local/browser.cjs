'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { performance } = require('node:perf_hooks');
const { setTimeout: sleep } = require('node:timers/promises');
const { startAcceptanceBrowser, expect, navigateThroughSidebar: navigate, id, request } = require('../itzi/acceptance-browser-runtime.cjs');
const mongoose = require('../../tamar-server/node_modules/mongoose');
const fields = require('../../tamar-server/tests/helpers/ticketCustomerFields.js');
const { selectTransferDestination } = require('../inquiry-ui/transfer-destination.cjs');

const output = process.env.TAMAR_ITZI_TEST_OUTPUT;
assert.ok(output && process.env.TAMAR_TEST_OWNERSHIP);
assert.equal(process.versions.node, '20.11.1');
const log = (event, details = {}) => {
    const record = { timestamp: new Date().toISOString(), event, ...details };
    fs.appendFileSync(path.join(output, 'local-browsers.jsonl'), JSON.stringify(record) + '\n');
    console.log(JSON.stringify(record));
};
const duration = process.argv.includes('--soak') ? 3600000 : 0;
const diagnostic = process.argv.includes('--memory-diagnostic');
const apiControl = diagnostic && process.argv.includes('--memory-api-control');
const browserRelease = diagnostic && process.argv.includes('--memory-browser-release');
const diagnosticCycles = diagnostic ? (browserRelease ? 25 : 60) : 0;
const periodic = duration > 0 || diagnostic;
const screenshots = async (page, name) => page.screenshot({ path: path.join(output, name + '.png'), timeout: 15000 });
const responseFor = (page, endpoint, method = 'POST') => page.waitForResponse(response =>
    new URL(response.url()).pathname === endpoint && response.request().method() === method);
const authInput = page => page.locator('[name="local-development-personal-number"]');
const dashboard = page => page.locator('.dashboard-page-v4b');
const actionRequests = [];
const assertOk = async (response, status) => {
    const payload = await response.json();
    assert.equal(response.status(), status, JSON.stringify(payload.error));
    return payload.data;
};

async function login(env, actor, roomId, expectDashboard = true, number) {
    const entry = await env.createPage({ actor, roomId, go: false });
    await entry.page.goto(env.origin + '/#/dashboard?roomId=' + roomId, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await expect(authInput(entry.page)).toBeVisible();
    assert.equal(await entry.page.locator('input[type="password"]').count(), 0);
    await authInput(entry.page).fill(number ?? env.fixture.users[actor].personalNumber);
    const response = responseFor(entry.page, '/api/auth/me');
    await entry.page.getByRole('button', { name: 'כניסה', exact: true }).click();
    const result = await response;
    if (expectDashboard) {
        const decision = await assertOk(result, 200);
        assert.equal(decision.status, 'AUTHORIZED');
        await expect(authInput(entry.page)).toHaveCount(0);
        await expect(dashboard(entry.page)).toBeVisible();
        const dismissTour = entry.page.getByRole('button', { name: 'לא, תודה', exact: true });
        if (await dismissTour.isVisible()) await dismissTour.click();
    }
    return { ...entry, response: result };
}
async function api(page, route, method = 'GET', body, version) {
    const started = performance.now();
    const response = await page.evaluate(async input => {
        const { authenticatedHttpClient } = await import('/src/features/tickets/boards/api/authenticatedHttpClient.js');
        try {
            const result = await authenticatedHttpClient(input.route, {
                method: input.method, ...(input.body === undefined ? {} : { body: input.body }),
                ...(input.version === undefined ? {} : { headers: { 'If-Match': '"' + input.version + '"' } }),
                signal: AbortSignal.timeout(12000), notifyOnError: false
            });
            return { status: result.status, data: result.data };
        } catch (error) {
            return { status: error.status || 0, code: error.code, message: error.message, fieldErrors: error.fieldErrors };
        }
    }, { route, method, body, version });
    const metadata = { route, method, status: response.status, ms: Math.round(performance.now() - started) };
    actionRequests.push(metadata);
    return { ...response, ...metadata };
}
function successful(response, allowed = [200, 201]) {
    assert.ok(allowed.includes(response.status), JSON.stringify(response));
    return response.data;
}
function playwrightReferences(browser) {
    // Private connection counters are sampled only during memory diagnostics.
    const objects = browser._connection?._objects;
    if (!(objects instanceof Map)) return {};
    const counts = {};
    for (const { _type: type } of objects.values()) counts[type] = (counts[type] || 0) + 1;
    return counts;
}
async function fillManual(page, label, { verifyKeyboard = false } = {}) {
    await navigate(page, 'new');
    const dismissTour = page.getByRole('button', { name: 'לא, תודה', exact: true });
    if (await dismissTour.isVisible()) await dismissTour.click();
    const input = page.getByRole('textbox', { name: 'מספר אישי של הלקוח', exact: true });
    await expect(input).toBeVisible();
    await page.waitForFunction(() => document.querySelector('[data-inquiry-system-field="description"] textarea')?.isConnected);
    await input.fill('');
    const numeric = String(BigInt('0x' + randomUUID().slice(0, 8))).padStart(10, '0');
    await input.pressSequentially(verifyKeyboard ? 'ש012345678' : numeric);
    if (verifyKeyboard) await expect(input).toHaveValue('A012345678');
    await page.getByRole('textbox', { name: 'שם הלקוח', exact: true }).fill(label);
    await page.getByRole('textbox', { name: 'טלפון ליצירת קשר', exact: true }).fill('0500123456');
    await page.locator('textarea[data-learning-anchor="form-description"]').fill(label);
}
async function createThroughUi(page, label, close = false, verifyKeyboard = false, prepare = async () => {}) {
    await fillManual(page, label, { verifyKeyboard });
    await prepare(page);
    const posted = responseFor(page, '/api/tickets');
    if (!close) await page.getByRole('button', { name: 'פרסם פנייה', exact: true }).click();
    else {
        await page.getByRole('button', { name: 'פרסם וסגור', exact: true }).click();
        await page.getByRole('textbox', { name: 'סיכום טיפול פנימי', exact: true }).fill(label);
        const treatment = page.getByRole('combobox', { name: 'אופן טיפול לסגירה', exact: true });
        if (await treatment.isVisible()) {
            const choice = await treatment.locator('option:not([disabled])').evaluateAll(options => options.find(option => option.value)?.value);
            if (choice) await treatment.selectOption(choice);
        }
        await page.locator('.inquiry-publish-actions__popover').getByRole('button', { name: 'אישור', exact: true }).click();
    }
    return assertOk(await posted, 201);
}
async function showTicket(page, ticket, view) {
    if (view === 'external') await page.locator('aside nav').getByRole('button', { name: /פניות חיצוניות$/ }).click();
    else await navigate(page, view);
    const search = page.getByPlaceholder('חיפוש לפי מספר פנייה, נושא או תיאור...');
    if (await search.count() && await search.isVisible()) await search.fill(ticket.ticketNumber);
    const row = page.getByTestId('board-item-row').filter({ hasText: ticket.ticketNumber });
    await expect(row).toBeVisible();
    await row.getByRole('button', { name: 'צפה בפנייה', exact: true }).click();
    const modal = page.getByTestId('ticket-details-modal');
    await expect(modal).toBeVisible();
    return modal;
}
function ownedTickets(fixture) {
    const graph = fixture.graphs[0];
    assert.match(graph.environment.databaseName, /\S/);
    const model = mongoose.connection.getClient().db(graph.environment.databaseName).collection('tickets');
    return { model, async find(ticket) {
        return model.findOne({ _id: new mongoose.Types.ObjectId(ticket.id) }, { projection: {
            ticketNumber: 1, currentRoomId: 1, originalRoomId: 1, status: 1, version: 1, fieldValues: 1,
            createdBy: 1, closedBy: 1, createdAt: 1, closedAt: 1, activeTransferId: 1, description: 1, priority: 1
        } });
    } };
}
async function browserTransfer(source, target, ticket, destinationId) {
    const modal = await showTicket(source, ticket, 'open');
    const before = source.url();
    await selectTransferDestination(modal, destinationId);
    assert.equal(source.url(), before);
    await modal.getByPlaceholder('הסיבה להעברת הפנייה').fill('סיבת העברה לבדיקת תמר');
    const transferring = responseFor(source, '/api/tickets/' + ticket.id + '/transfers');
    await modal.getByRole('button', { name: 'שליחת הפנייה', exact: true }).click();
    const { transfer, ticket: transferred } = await assertOk(await transferring, 201);
    if (transfer.status !== 'ACCEPTED') {
        await target.locator('aside nav').getByRole('button', { name: /פניות חיצוניות$/ }).click();
        const row = target.getByTestId('board-item-row').filter({ hasText: ticket.ticketNumber });
        await expect(row).toBeVisible();
        const accepting = responseFor(target, '/api/ticket-transfers/' + transfer.id + '/accept');
        await row.getByRole('button', { name: 'קבלת פנייה', exact: true }).click();
        const accepted = await assertOk(await accepting, 200);
        assert.equal(accepted.transfer.status, 'ACCEPTED');
        assert.equal(accepted.ticket.id, transferred.id);
        await screenshots(target, 'transfer-accepted');
    }
    return transfer;
}
async function browserClose(page, ticket, summary) {
    const modal = await showTicket(page, ticket, 'open');
    await modal.getByRole('button', { name: 'סגירת פנייה', exact: true }).click();
    const dialog = page.locator('[data-tamar-inquiry-layer="close"]');
    await dialog.getByRole('textbox').fill(summary);
    const closing = responseFor(page, '/api/tickets/' + ticket.id + '/close');
    await dialog.getByRole('button', { name: 'סגור פנייה', exact: true }).click();
    return assertOk(await closing, 200);
}
async function main() {
    const report = {};
    const env = await startAcceptanceBrowser({ loginMode: 'LOCAL', configure: false, fixtureOptions: { roomFields: 'none', legacyActorTokens: false }, report });
    try {
        const { fixture } = env;
        const sourceRoom = id(fixture.rooms[0]), targetRoom = id(fixture.rooms[1]);
        const source = (await login(env, 'manager', sourceRoom)).page;
        const target = (await login(env, 'destinationManager', targetRoom)).page;
        const operate = apiControl ? async (page, route, method = 'GET', body, version) => {
            const actor = page === source ? 'manager' : 'destinationManager';
            const started = performance.now();
            const response = await request(env.runtime, route, { personalNumber: fixture.users[actor].personalNumber,
                method, body, headers: version === undefined ? {} : { 'If-Match': '"' + version + '"' } });
            const metadata = { route, method, status: response.status, ms: Math.round(performance.now() - started) };
            actionRequests.push(metadata);
            return { ...metadata, data: response.data, code: response.body?.error?.code };
        } : api;
        if (apiControl) await env.browser.close();
        const db = ownedTickets(fixture);
        let connections = 0, disconnects = 0, socketEvents = 0;
        const observeSocket = socket => {
            socket.onAnyOutgoing(() => { socketEvents++; });
            socket.on('disconnect', () => { disconnects++; });
        };
        for (const socket of env.io.of('/').sockets.values()) observeSocket(socket);
        env.io.on('connection', socket => { connections++; observeSocket(socket); });
        log('local.ready', { origin: env.origin, node: process.versions.node, browser: report.browserVersion,
            sockets: env.io.of('/').sockets.size, duration });
        if (!periodic) {
            for (const actor of ['ordinary', 'subAdmin', 'environmentAdmin', 'super']) {
                const user = await login(env, actor, sourceRoom);
                await screenshots(user.page, 'role-' + actor);
                await user.context.close();
                log('role.passed', { actor });
            }
            const unregistered = await login(env, 'manager', sourceRoom, false, '0000012345679999');
            assert.equal((await assertOk(unregistered.response, 200)).reason, 'USER_NOT_PROVISIONED');
            await expect(authInput(unregistered.page)).toBeVisible();
            await unregistered.context.close();
            log('unregistered.passed');
        }
        const prefix = 'REG25-' + randomUUID().slice(0, 8) + '-';
        const completed = new Set(), errors = [];
        const samples = [];
        const started = performance.now();
        const healthTimes = [];
        const browserSession = apiControl ? null : await source.context().newCDPSession(source);
        log('workload.started', { targetMs: duration, ...(diagnostic ? { diagnosticCycles, apiControl } : {}) });
        for (let cycle = 0; cycle === 0 || (diagnostic ? cycle < diagnosticCycles : performance.now() - started < duration); cycle++) {
            const actionStarted = performance.now();
            const beforeRequests = report.apiResponses?.length || 0;
            try {
                const tag = prefix + cycle;
                const created = !periodic
                    ? await createThroughUi(source, tag, false, cycle === 0)
                    : successful(await operate(source, '/api/tickets', 'POST', {
                        roomId: sourceRoom, subject: tag, description: tag, priority: ['LOW','MEDIUM','HIGH'][cycle % 3],
                        clientRequestId: randomUUID(), fieldValues: fields({ customerName: tag, customerId: '0001234567' })
                    }));
                let record = await db.find(created);
                assert.ok(record);
                assert.equal(String(record.createdBy), fixture.users.manager.id);
                assert.equal(record.fieldValues.customerName, tag);
                if (!periodic) {
                    await screenshots(source, 'ticket-created');
                    await browserTransfer(source, target, created, targetRoom);
                } else {
                    const { transfer, ticket: transferred } = successful(await operate(source, '/api/tickets/' + created.id + '/transfers', 'POST', {
                        destinationRoomId: targetRoom, reason: tag
                    }, record.version));
                    if (transfer.status !== 'ACCEPTED') successful(await operate(target, '/api/ticket-transfers/' + transfer.id + '/accept', 'POST', {}, transferred.version));
                }
                record = await db.find(created);
                assert.equal(String(record.currentRoomId), targetRoom);
                if (!periodic) await browserClose(target, created, tag);
                else successful(await operate(target, '/api/tickets/' + created.id + '/close', 'POST', { closureSummary: tag }, record.version));
                record = await db.find(created);
                assert.equal(record.status, 'CLOSED');
                assert.equal(String(record.closedBy), fixture.users.destinationManager.id);
                assert.equal(record.fieldValues.customerName, tag);
                assert.equal(await db.model.countDocuments({ 'fieldValues.customerName': tag }), 1);
                completed.add(created.id);
                if (!periodic) log('ticket-ui-journey.passed', { ticketId: created.id, keyboard: true, persisted: true });
                const combinedTag = tag + '-combined';
                const combined = !periodic
                    ? await createThroughUi(source, combinedTag, true)
                    : successful(await operate(source, '/api/tickets', 'POST', {
                        roomId: sourceRoom, subject: combinedTag, description: combinedTag, priority: 'MEDIUM',
                        clientRequestId: randomUUID(), fieldValues: fields({ customerName: combinedTag }),
                        publishAndClose: true, closureSummary: combinedTag
                    }));
                assert.equal((await db.find(combined)).status, 'CLOSED');
                completed.add(combined.id);
                if (!periodic) {
                    await expect(await showTicket(source, combined, 'closed')).toContainText(combinedTag);
                    await screenshots(source, 'publish-and-close');
                    log('publish-and-close.passed', { ticketId: combined.id });
                }
                if (cycle % 3 === 0) {
                    if (!apiControl) {
                        if (!periodic) await navigate(target, 'dashboard');
                        await target.reload();
                        await expect(dashboard(target)).toBeVisible();
                        await navigate(source, 'dashboard');
                        await expect(dashboard(source)).toBeVisible();
                    }
                    const settingUrl = '/api/settings/rooms/' + sourceRoom;
                    const config = successful(await operate(source, settingUrl));
                    const value = { ...config.value, general: { ...config.value.general,
                        automaticAssignmentEnabled: !config.value.general.automaticAssignmentEnabled } };
                    const saved = successful(await operate(source, settingUrl, 'PUT', { value }, config.version));
                    assert.equal(saved.value.general.automaticAssignmentEnabled, value.general.automaticAssignmentEnabled);
                }
            } catch (error) {
                errors.push({ cycle, message: error.message });
                log('cycle.failed', errors.at(-1));
                if (cycle === 0) {
                    await screenshots(source, 'source-failure').catch(() => {});
                    await screenshots(target, 'destination-failure').catch(() => {});
                }
                if (!periodic) throw error;
            }
            const beforeHealth = performance.now();
            const ready = await fetch(env.runtime.baseUrl + '/api/health/ready', { signal: AbortSignal.timeout(10000) });
            healthTimes.push(Math.round(performance.now() - beforeHealth));
            assert.equal(ready.status, 200);
            const mongo = await mongoose.connection.db.admin().command({ serverStatus: 1, metrics: 0 });
            const heap = await browserSession?.send('Runtime.getHeapUsage').catch(() => null);
            const newApi = (report.apiResponses || []).slice(beforeRequests);
            if (diagnostic && cycle % 5 === 0) {
                assert.equal(typeof global.gc, 'function', 'Run the memory diagnostic with --expose-gc');
                global.gc();
            }
            const memory = process.memoryUsage();
            const sample = { cycle, elapsedMs: Math.round(performance.now() - started), cycleMs: Math.round(performance.now() - actionStarted),
                rss: memory.rss, cpu: process.cpuUsage(), browserHeap: heap?.usedSize ?? null,
                ...(diagnostic && cycle % 5 === 0 ? { collectedHeap: memory.heapUsed, externalMemory: memory.external,
                    playwrightReferences: playwrightReferences(env.browser) } : {}),
                apiFailed: newApi.filter(r => r.status >= 400).length, healthMs: healthTimes.at(-1),
                mongoConnections: mongo.connections.current, sockets: env.io.of('/').sockets.size,
                socketConnections: connections, socketDisconnects: disconnects, socketEvents, javascriptErrors: report.pageErrors?.length || 0,
                completed: completed.size };
            samples.push(sample);
            log('cycle.sample', sample);
            if (!periodic) break;
            if (diagnostic) await sleep(1500);
            else await sleep(Math.max(0, Math.min(60000 - (performance.now() - actionStarted), duration - (performance.now() - started))));
        }
        const summary = { elapsedMs: Math.round(performance.now() - started), plannedMs: duration, samples, completed: completed.size,
            attempts: samples.length, errors, actionRequests, pageErrors: report.pageErrors || [], browser: report.browserVersion, node: process.versions.node,
            apiStatuses: (report.apiResponses || []).reduce((all, r) => { all[r.status] = (all[r.status] || 0) + 1; return all; }, {}) };
        if (browserRelease) {
            global.gc();
            const before = { heapUsed: process.memoryUsage().heapUsed, references: playwrightReferences(env.browser) };
            await env.browser.close();
            await sleep(250);
            global.gc();
            const after = { heapUsed: process.memoryUsage().heapUsed, references: playwrightReferences(env.browser) };
            const { status } = await fetch(env.runtime.baseUrl + '/api/health/ready', { signal: AbortSignal.timeout(10000) });
            assert.equal(status, 200);
            summary.browserRelease = { before, after, serverStillReady: true };
            log('memory-diagnostic.browser-released', summary.browserRelease);
        }
        fs.writeFileSync(path.join(output, 'workload-summary.json'), JSON.stringify(summary, null, 2));
        log('workload.finished', { elapsedMs: summary.elapsedMs, completed: summary.completed, attempts: summary.attempts, failures: summary.errors.length });
        if (errors.length || summary.pageErrors.length) process.exitCode = 1;
    } finally { await env.close(); }
}
if (require.main === module) main().catch(error => { log('run.failed', { message: error.message, stack: error.stack }); process.exitCode = 1; });
module.exports = { login, api, successful, fillManual, createThroughUi, showTicket, ownedTickets,
    browserTransfer, browserClose, responseFor, assertOk, screenshots, log };
