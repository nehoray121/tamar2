'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const mongoose = require('../../tamar-server/node_modules/mongoose');
const { startAcceptanceBrowser, expect, navigate, id, request } = require('../itzi/acceptance-browser-runtime.cjs');
const { login, api, successful, ownedTickets, screenshots, log } = require('./browser.cjs');

const sizes = [[1920, 1080], [2560, 1440], [1366, 768], [1280, 720], [768, 1024], [390, 844]];
const tabs = ['סקירה כללית', 'ביצועים ותפעול', 'מבנה ארגוני', 'משתמשים והרשאות', 'בקרת מערכת', 'יומן שינויים'];
const operationTabs = ['עומסים', 'זמני טיפול ו-SLA', 'שיוכים', 'דחיפות'];
const output = process.env.TAMAR_ITZI_TEST_OUTPUT;
const mode = process.argv[2];
assert.ok(['layout', 'data', 'interactions', 'performance'].includes(mode));
const box = page => page.locator('.tamar-control-center-page');
const audit = [];
const dataPath = '/api/control-center';
const fillTicket = (room, label, priority = 'LOW') => ({ roomId: room, subject: label, description: label, priority,
    clientRequestId: randomUUID(), fieldValues: { customerId: '0000123456', customerName: 'לקוח QA', phone: '0500000010' } });

async function openCenter(page) {
    await navigate(page, 'super_admin');
    await page.getByRole('button',{name:'תצוגה מפורטת קודמת',exact:true}).click();
    await expect(page.getByRole('heading', { name: 'מרכז שליטה מערכתי', exact: true })).toBeVisible();
    await expect(box(page)).toHaveAttribute('dir', 'rtl');
}

async function selectTab(page, name) {
    const tab = page.getByRole('navigation', { name: 'טאבי מרכז שליטה' }).getByRole('button', { name, exact: true });
    await tab.click();
    await expect(tab).toHaveAttribute('aria-current', 'page');
    await box(page).evaluate(node => { node.scrollTop = 0; });
}

async function layout(page, theme, width, height, label) {
    const result = await box(page).evaluate(root => {
        const rect = root.getBoundingClientRect();
        const overflow = [root, root.querySelector(':scope > main')].filter(Boolean).map(node => ({
            width: node.clientWidth, scrollWidth: node.scrollWidth, delta: node.scrollWidth - node.clientWidth
        }));
        const text = root.innerText;
        const scrollRegions = [...root.querySelectorAll('[role="region"], nav')].map(node => ({
            width: node.clientWidth, scrollWidth: node.scrollWidth, label: node.getAttribute('aria-label')
        }));
        return { bodyWidth: document.documentElement.scrollWidth, availableWidth: innerWidth,
            rootWithinViewport: rect.left >= -1 && rect.right <= innerWidth + 1, overflow,
            theme: document.documentElement.dataset.theme, scrollRegions,
            invalidText: text.match(/\b(?:NaN|undefined|null|Infinity)\b|\b[a-f0-9]{24}\b/g) || [] };
    });
    const screenshot = `${theme}-${width}x${height}-${label}`;
    assert.equal(result.theme, theme);
    if (process.argv.includes('--validate-layout')) {
        assert.ok(result.rootWithinViewport && result.bodyWidth <= result.availableWidth + 1, screenshot);
    }
    await screenshots(page, screenshot);
    audit.push({ screenshot, theme, width, height, ...result });
    fs.writeFileSync(path.join(output, 'control-center-layout.json'), JSON.stringify(audit, null, 2));
}

async function auditLayout(env) {
    const room = id(env.fixture.rooms[0]);
    const number = env.fixture.users.super.personalNumber;
    for (const [index, priority] of ['LOW', 'MEDIUM', 'HIGH'].entries()) {
        const result = await request(env.runtime, '/api/tickets', { personalNumber: number, method: 'POST',
            body: fillTicket(room, 'פניית ביקורת מרכז השליטה ' + index, priority) });
        assert.equal(result.status, 201);
    }
    const management = env.runtime.services.organization.managementService;
    const longName = 'תשתיות מערכות ותקשורת — מוקד תמיכה ארגוני של תמר לצוותים אזוריים';
    const longEnv = await management.createEnvironment({ systemId: env.fixture.system._id, key: 'long-name-environment',
        name: longName + ' סביבה', ou: '8000000998' });
    const longSub = await management.createSubEnvironment({ systemId: env.fixture.system._id, environmentId: longEnv._id,
        key: 'long-name-subenvironment', name: longName + ' תת־סביבה' });
    await management.createRoom({ systemId: env.fixture.system._id, environmentId: longEnv._id,
        subEnvironmentId: longSub._id, key: 'long-name-room', name: longName + ' חדר' });
    for (const theme of ['light', 'dark']) {
        const { page, context } = await env.createPage({ actor: 'super', theme });
        try {
            await openCenter(page);
            for (const [width, height] of sizes) {
                await page.setViewportSize({ width, height });
                for (const [index, tab] of tabs.entries()) {
                    await selectTab(page, tab);
                    await layout(page, theme, width, height, 'tab-' + index);
                    if (index === 1 && [390, 1920].includes(width)) {
                        for (const [subIndex, sub] of operationTabs.entries()) {
                            await box(page).getByRole('button', { name: sub, exact: true }).click();
                            await layout(page, theme, width, height, 'operations-' + subIndex);
                        }
                    }
                }
                if (width <= 900 && process.argv.includes('--validate-layout')) {
                    const menu = page.getByRole('dialog', { name: 'תפריט ניווט' });
                    await page.getByRole('button', { name: 'פתיחת תפריט ניווט', exact: true }).click();
                    await expect(menu).toBeVisible();
                    await screenshots(page, `${theme}-${width}x${height}-navigation-open`);
                    await menu.getByRole('button', { name: 'סגירת תפריט', exact: true }).click();
                    await expect(menu).not.toBeVisible();
                    await expect(box(page)).toBeVisible();
                    await layout(page, theme, width, height, 'navigation-closed');
                }
                log('control-center.layout-sampled', { width, height, theme });
            }
        } finally { await context.close(); }
    }
}

const kpis = value => Object.fromEntries(value.overview.kpis.map(row => [row.id, row.value]));
const actorRequest = (env, actor, route, options) => request(env.runtime, route,
    { personalNumber: env.fixture.users[actor].personalNumber, ...options });
const dataFor = (page, query = {}) => api(page, dataPath + '?' + new URLSearchParams(query).toString());

async function auditData(env) {
    const { fixture } = env;
    const baseline = process.argv.includes('--baseline');
    const [source, target] = fixture.rooms.map(id);
    const scope = { environmentId: id(fixture.environment), subEnvironmentId: id(fixture.subEnvironment) };
    const { page } = await login(env, 'super', source);
    const transport = [];
    page.on('response', response => {
        if (new URL(response.url()).pathname === dataPath) {
            const timing = response.request().timing();
            transport.push({ status: response.status(), ms: timing.responseEnd >= 0 ? timing.responseEnd : timing.responseStart });
        }
    });
    const results = [];
    const verify = async (name, task) => {
        try { const data = await task(); results.push({ name, status: 'PASS', ...data }); log('control-center.check-passed', { name, ...data }); }
        catch (error) { results.push({ name, status: 'FAIL', message: error.message }); log('control-center.check-failed', { name, message: error.message }); }
        fs.writeFileSync(path.join(output, 'control-center-data.json'), JSON.stringify({ results, transport }, null, 2));
    };
    const actual = query => dataFor(page, query).then(successful);
    const roomData = async room => actual({ ...scope, roomId: room });
    const db = ownedTickets(fixture);
    const create = async (room, label, priority, closed = false) => {
        const response = await actorRequest(env, 'super', '/api/tickets', { method: 'POST', body: {
            ...fillTicket(room, label, priority), ...(closed ? { publishAndClose: true, closureSummary: 'סגירה במחזור מרכז השליטה' } : {})
        } });
        assert.equal(response.status, 201, JSON.stringify(response.body?.error));
        return response.data;
    };
    const transfer = async (actor, ticket, room) => {
        const record = await db.find(ticket);
        const response = await actorRequest(env, actor, `/api/tickets/${ticket.id}/transfers`, { method: 'POST',
            headers: { 'If-Match': String(record.version) }, body: { destinationRoomId: room, reason: 'בדיקת שליחה במרכז השליטה' } });
        assert.equal(response.status, 201, JSON.stringify(response.body?.error));
        return response.data;
    };
    const resolveTransfer = async (actor, operation, attempt) => {
        const response = await actorRequest(env, actor, `/api/ticket-transfers/${attempt.transfer.id}/${operation}`, {
            method: 'POST', headers: { 'If-Match': String(attempt.ticket.version) },
            body: operation === 'cancel' ? { reason: 'סיום בדיקת ביטול העברה' } : {}
        });
        assert.equal(response.status, 200, JSON.stringify(response.body?.error));
    };
    const visible = (label, value) => expect(box(page).locator('section').filter({ hasText: label }).first()).toContainText(String(value));
    await openCenter(page);
    await verify('empty-system-and-room', async () => {
        assert.equal(kpis(await actual()).open, 0);
        assert.equal(kpis(await roomData(source)).open, 0);
        await screenshots(page, 'empty-control-center');
    });
    const empty = await env.runtime.services.organization.managementService.createEnvironment({ systemId: fixture.system._id,
        key: 'empty-control-center', name: 'סביבה ללא חדרים', ou: '8000000999' });
    await verify('environment-without-rooms', async () => {
        const value = await actual({ environmentId: id(empty) });
        assert.equal(kpis(value).open, 0);
        assert.equal(kpis(value).rooms, 0);
    });
    let first;
    await verify('live-single-open-inquiry', async () => {
        const invalidated = page.waitForResponse(async response => {
            if (new URL(response.url()).pathname !== dataPath || !response.ok()) return false;
            const payload = await response.json().catch(() => undefined);
            return payload?.data && kpis(payload.data).open === 1;
        }, { timeout: 18000 });
        first = await create(source, 'בקשה אחת בביקורת מרכז שליטה', 'HIGH');
        await invalidated;
        await visible('פניות פתוחות כעת', 1);
        assert.equal(await db.model.countDocuments({ status: 'OPEN' }), 1);
    });
    const closed = await create(source, 'פרסום וסגירה בביקורת מרכז שליטה', 'MEDIUM', true);
    const pending = await create(source, 'העברה בביקורת מרכז שליטה', 'LOW');
    assert.ok(first);
    const moving = await transfer('manager', pending, target);
    await verify('open-closed-pending-by-room', async () => {
        const values = await Promise.all([actual(), roomData(source), roomData(target)]);
        assert.deepEqual(values.map(value => kpis(value).open), [1, 1, 0]);
        assert.deepEqual(values.map(value => kpis(value).pending), [1, 0, 1]);
        assert.equal(values[0].performance.openVsClosed[1].value, 1);
        assert.equal(await db.model.countDocuments({ status: 'CLOSED' }), 1);
        assert.equal(await db.model.countDocuments({ activeTransferId: { $ne: null } }), 1);
        await screenshots(page, 'live-control-center-pending');
    });
    await resolveTransfer('destinationManager', 'accept', moving);
    const returning = await transfer('destinationManager', pending, source);
    await resolveTransfer('manager', 'accept', returning);
    const cancelled = await transfer('manager', pending, target);
    await resolveTransfer('manager', 'cancel', cancelled);
    await verify('accepted-distinct-and-cancelled', async () => {
        const value = await actual();
        const records = mongoose.connection.getClient().db(fixture.environment.databaseName).collection('events');
        const accepted = await records.distinct('ticketId', { recordKind: 'TRANSFER', status: 'ACCEPTED' });
        assert.equal(accepted.length, 1);
        assert.equal(kpis(value).transferred, 1);
        assert.equal(kpis(value).pending, 0);
        assert.equal(kpis(value).open, 2);
        assert.equal(String((await db.find(pending)).currentRoomId), source);
        return { canonicalAcceptedTickets: accepted.length };
    });
    await verify('priority-and-sla-are-distinct-business-metrics', async () => {
        const now = Date.now();
        const firstId = new mongoose.Types.ObjectId(first.id), closedId = new mongoose.Types.ObjectId(closed.id);
        await db.model.updateOne({ _id: firstId }, { $set: { sla: { enabled: true, dueAt: new Date(now - 3600000) } } });
        await db.model.updateOne({ _id: closedId }, { $set: {
            createdAt: new Date(now - 4 * 3600000), closedAt: new Date(now - 2 * 3600000),
            sla: { enabled: true, outcome: 'met', dueAt: new Date(now - 3600000) }
        } });
        const data = await actual();
        const response = Object.fromEntries(data.performance.response.map(item => [item.id, item.value]));
        assert.equal(response.averageHandlingHours, 2);
        assert.equal(response.slaBreached, 1);
        assert.equal(response.slaCompliance, 100);
        assert.equal(data.performance.categories.reduce((sum, item) => sum + item.value, 0), 3);
        await selectTab(page, 'ביצועים ותפעול');
        await box(page).getByRole('button', { name: 'זמני טיפול ו-SLA', exact: true }).click();
        await screenshots(page, 'control-center-sla');
    });
    await verify('audit-readable-organizational-context', async () => {
        const value = await actual();
        assert.ok(value.auditEvents.some(event => event.scope === fixture.rooms[0].name));
        assert.ok(value.auditEvents.every(event => !/\b[a-f0-9]{24}\b|\b(?:undefined|null)\b/i.test([event.scope, event.actor, event.entity].join(' '))));
        await selectTab(page, 'יומן שינויים');
        await expect(box(page).getByRole('region', { name: 'אירועים ביומן השינויים' })).toContainText(fixture.rooms[0].name);
        await screenshots(page, 'control-center-audit-readable');
    });
    await verify('all-role-boundaries', async () => {
        for (const actor of ['manager', 'subAdmin', 'environmentAdmin', 'ordinary']) {
            const response = await actorRequest(env, actor, dataPath);
            assert.equal(response.status, 403);
            const browser = await login(env, actor, source);
            try {
                const button = browser.page.getByRole('button', { name: 'מרכז שליטה', exact: true });
                // V2 opens scoped analytics to managers. The original system-wide endpoint
                // above and the privileged management tabs must remain inaccessible.
                if (actor === 'ordinary') {
                    await expect(button).toHaveCount(0);
                } else {
                    await expect(button).toHaveCount(1);
                    await button.click();
                    await expect(browser.page.locator('[data-metric=open]')).toBeVisible();
                    await expect(browser.page.getByRole('button', {name:'ניהול והגדרות'})).toHaveCount(0);
                    await expect(browser.page.getByRole('button', {name:'תצוגה מפורטת קודמת'})).toHaveCount(0);
                }
            }
            finally { await browser.context.close(); }
        }
        assert.equal((await actorRequest(env, 'super', dataPath + '?environmentId=' + id(fixture.graphs[2].environment))).status, 403);
    });
    if (!baseline) await auditLargeDataset(page, db, scope, target, verify);
    log('control-center.data-checks-finished', { baseline, passed: results.filter(row => row.status === 'PASS').length,
        failed: results.filter(row => row.status === 'FAIL').map(row => row.name), requests: transport.length });
    if (!baseline && results.some(row => row.status === 'FAIL')) process.exitCode = 1;
}

async function auditLargeDataset(page, db, scope, room, verify) {
    const ticket = await db.model.findOne({ status: 'OPEN' });
    const roomId = new mongoose.Types.ObjectId(room);
    const directory = mongoose.connection.getClient().db('tamar_management').collection('ticketDirectory');
    const directoryTemplate = await directory.findOne({ _id: ticket._id });
    assert.ok(directoryTemplate);
    const fixturePrefix = 'CC-LOAD-';
    let inserted = 0;
    for (const [target, allClosed] of [[100, false], [1000, true], [10000, false]]) {
        await verify(`volume-${target}-${allClosed ? 'closed' : 'open'}`, async () => {
            const now = new Date();
            const documents = Array.from({ length: target - inserted }, (_, index) => {
                const serial = inserted + index;
                const fixture = { ...ticket, _id: new mongoose.Types.ObjectId(), ticketNumber: fixturePrefix + serial,
                    sequenceNumber: 1000000 + serial, subject: 'עומס סינתטי בלבד', description: 'תיאור עומס '.repeat(90),
                    originalRoomId: roomId, currentRoomId: roomId, visibleRoomIds: [roomId],
                    createdAt: now, updatedAt: now, closedAt: allClosed ? now : null, status: allClosed ? 'CLOSED' : 'OPEN',
                    activeTransferId: null, activeAssigneeIds: [], sla: null };
                delete fixture.creationRequestKey;
                return fixture;
            });
            await db.model.insertMany(documents);
            await directory.insertMany(documents.map(row => {
                const entry = { ...directoryTemplate, _id: row._id, ticketNumber: row.ticketNumber, sequenceNumber: row.sequenceNumber,
                    originalRoomId: roomId, currentRoomId: roomId, visibleRoomIds: [roomId], activeAssigneeIds: [], activeTransferId: null,
                    status: row.status, createdAt: now, updatedAt: now };
                delete entry.creationRequestKey;
                return entry;
            }));
            inserted = target;
            const loadFilter = { ticketNumber: /^CC-LOAD-/ };
            await db.model.updateMany(loadFilter, { $set: { status: allClosed ? 'CLOSED' : 'OPEN', closedAt: allClosed ? now : null } });
            await directory.updateMany(loadFilter, { $set: { status: allClosed ? 'CLOSED' : 'OPEN', updatedAt: now } });
            const started = performance.now();
            const response = await dataFor(page, { ...scope, roomId: room });
            const apiMs = Math.round(performance.now() - started);
            const value = successful(response);
            const open = await db.model.countDocuments({ currentRoomId: roomId, status: 'OPEN', activeTransferId: null });
            const closed = await db.model.countDocuments({ currentRoomId: roomId, status: 'CLOSED' });
            assert.deepEqual([open, closed], allClosed ? [0, target] : [target, 0], 'Canonical MongoDB rows');
            assert.equal(kpis(value).open, open, 'Control Center open vs MongoDB');
            assert.equal(value.performance.openVsClosed[1].value, closed, 'Control Center closed vs MongoDB');
            if (target === 10000) {
                await selectTab(page, 'סקירה כללית');
                await page.getByRole('combobox', { name: 'מערכת', exact: true }).selectOption(scope.environmentId);
                await page.getByRole('combobox', { name: 'חדר', exact: true }).selectOption(room);
                await expect(box(page).locator('section').filter({ hasText: 'פניות פתוחות כעת' }).first()).toContainText('10000');
                await screenshots(page, 'control-center-10000-open');
            }
            return { apiMs, open, closed, fixtureCount: await db.model.countDocuments(loadFilter) };
        });
    }
}

async function auditInteractions(env) {
    const [source, target] = env.fixture.rooms.map(id);
    const environment = id(env.fixture.environment);
    const { page } = await login(env, 'super', source);
    const responses = [];
    page.on('response', response => {
        const url = new URL(response.url());
        if (url.pathname === dataPath) responses.push({ status: response.status(), scope: url.searchParams.get('roomId'),
            elapsed: response.request().timing().responseStart });
    });
    const centerRoute = url => url.pathname === dataPath;
    await page.route(centerRoute, async route => {
        await new Promise(resolve => setTimeout(resolve, 1200));
        await route.fulfill({ status: 503, json: { success: false, error: { code: 'SYNTHETIC_SLOW_UNAVAILABLE', message: 'תקלה זמנית בסביבת הבדיקה' } } });
    }, { times: 1 });
    await navigate(page, 'super_admin');
    await page.getByRole('button',{name:'תצוגה מפורטת קודמת',exact:true}).click();
    await expect(page.getByText('טוען נתוני מרכז שליטה...', { exact: true })).toBeVisible();
    await screenshots(page, 'control-center-loading');
    const errorPanel = page.getByRole('alert').filter({ hasText: 'לא ניתן לטעון את מרכז השליטה' });
    await expect(errorPanel).toBeVisible();
    await screenshots(page, 'control-center-retry');
    await errorPanel.getByRole('button', { name: 'ניסיון נוסף', exact: true }).click();
    await expect(box(page)).toBeVisible();
    log('control-center.loading-error-retry-passed');

    const eventData = (predicate, scope) => page.waitForResponse(async response => {
        const url = new URL(response.url());
        if (!response.ok() || url.pathname !== dataPath || (scope && url.searchParams.get('roomId') !== scope)) return false;
        const data = (await response.json().catch(() => ({}))).data;
        return data && predicate(data);
    }, { timeout: 30000 });
    const action = async (operator, route, body, version, method = 'POST') => {
        const response = await actorRequest(env, operator, route, { method, body, headers: version === undefined ? {} : { 'If-Match': String(version) } });
        assert.ok([200, 201].includes(response.status), JSON.stringify(response.body?.error));
        return response.data;
    };
    const watch = (predicate, fn) => Promise.all([eventData(predicate), fn()]).then(([, result]) => result);
    const ticket = await watch(data => kpis(data).open === 1,
        () => action('manager', '/api/tickets', fillTicket(source, 'יצירה בזמן אמת במרכז שליטה', 'LOW')));
    const updated = await watch(data => data.performance.categories.some(row => row.label.includes('גבוהה') && row.value === 1),
        () => action('manager', `/api/tickets/${ticket.id}`, { priority: 'HIGH' }, ticket.version, 'PATCH'));
    const moved = await watch(data => kpis(data).pending === 1 && kpis(data).open === 0,
        () => action('manager', `/api/tickets/${ticket.id}/transfers`, { destinationRoomId: target, reason: 'מעבר בזמן אמת' }, updated.version));
    const received = await watch(data => kpis(data).pending === 0 && kpis(data).transferred === 1 && kpis(data).open === 1,
        () => action('destinationManager', `/api/ticket-transfers/${moved.transfer.id}/accept`, {}, moved.ticket.version));
    const returnAttempt = await watch(data => kpis(data).pending === 1,
        () => action('destinationManager', `/api/tickets/${ticket.id}/transfers`, { destinationRoomId: source, reason: 'החזרה וביטול בזמן אמת' }, received.ticket.version));
    const cancelled = await watch(data => kpis(data).pending === 0 && kpis(data).transferred === 1,
        () => action('destinationManager', `/api/ticket-transfers/${returnAttempt.transfer.id}/cancel`, { reason: 'ביטול העברה בבדיקת עדכון חי' }, returnAttempt.ticket.version));
    await watch(data => kpis(data).open === 0 && data.performance.openVsClosed[1].value === 1,
        () => action('destinationManager', `/api/tickets/${ticket.id}/close`, { closureSummary: 'סגירה בזמן אמת' }, cancelled.ticket.version));
    await watch(data => data.performance.openVsClosed[1].value === 2,
        () => action('manager', '/api/tickets', { ...fillTicket(source, 'פרסום וסגירה בזמן אמת', 'MEDIUM'),
            publishAndClose: true, closureSummary: 'פרסום וסגירה בבדיקת מרכז שליטה' }));
    log('control-center.live-lifecycle-passed', { requests: responses.length });

    const connected = [...env.io.of('/').sockets.values()];
    assert.ok(connected.length > 0);
    const reconnection = eventData(data => data.performance.openVsClosed[1].value === 2);
    for (const socket of connected) socket.conn.close();
    await reconnection;
    assert.equal(env.io.of('/').sockets.size, connected.length);
    log('control-center.socket-recovery-passed', { connections: env.io.of('/').sockets.size });

    const slaTicket = await watch(data => kpis(data).open === 1,
        () => action('manager', '/api/tickets', fillTicket(source, 'פנייה לבדיקת הפעלת מדיניות SLA')));
    const db = ownedTickets(env.fixture);
    const historicalDate = new Date(Date.now() - 3 * 3600000);
    // The owned fixture uses canonical MongoDB IDs and updates this synthetic date directly.
    const backdated = await db.model.updateOne({ _id: new mongoose.Types.ObjectId(slaTicket.id) },
        { $set: { createdAt: historicalDate } });
    assert.equal(backdated.modifiedCount, 1);
    const slaRoute = '/api/sla/rooms/' + source;
    const { TICKET_PRIORITY_VALUES } = require('../../tamar-server/src/modules/tickets/domain/constants.js');
    const policy = { mode: 'select', fieldId: 'priority',
        options: TICKET_PRIORITY_VALUES.map(value => ({ value, duration: { value: 1, unit: 'hours' } })) };
    const { expectedVersion, settingsVersion, previewToken } = await action('manager', slaRoute + '/preview', { policy });
    const activated = await watch(data => data.performance.response.find(metric => metric.id === 'slaBreached')?.value === 1,
        () => action('manager', slaRoute, { policy, expectedVersion, settingsVersion, previewToken }, undefined, 'PUT'));
    assert.equal(activated.affectedOpen, 1);
    log('control-center.live-sla-policy-passed', { affected: activated.affectedOpen });

    const subject = env.fixture.users.ordinary.id;
    const memberships = '/api/users/' + subject + '/memberships';
    const seesRole = role => data => data.users.rows.some(user => user.id === subject && user.primaryRole === role);
    const granted = await watch(seesRole('ROOM_MANAGER'), () => action('super', memberships, {
        role: 'ROOM_MANAGER', scope: { scopeType: 'ROOM', scopeId: target, roomId: target,
            systemId: id(env.fixture.system), environmentId: environment, subEnvironmentId: id(env.fixture.subEnvironment) }
    }));
    const grant = granted.memberships.find(item => item.role === 'ROOM_MANAGER');
    assert.ok(grant);
    await watch(seesRole('ROOM_USER'), () => action('super', memberships + '/' + grant.id,
        { reason: 'בדיקת עדכון הרשאות במרכז השליטה' }, undefined, 'DELETE'));
    const denied = await actorRequest(env, 'ordinary', dataPath);
    assert.equal(denied.status, 403);
    log('control-center.live-permissions-passed', { apiAfterRevocation: denied.status });

    const centers = page.getByRole('combobox', { name: 'מערכת', exact: true });
    const rooms = page.getByRole('combobox', { name: 'חדר', exact: true });
    await centers.selectOption(environment);
    await expect(rooms).toBeEnabled();
    await page.route(url => centerRoute(url) && url.searchParams.get('roomId') === source, async route => {
        await new Promise(resolve => setTimeout(resolve, 1800));
        await route.continue().catch(() => {});
    }, { times: 1 });
    const fast = eventData(data => data.scopeLabel.includes(env.fixture.rooms[1].name), target);
    await rooms.selectOption(source);
    await rooms.selectOption(target);
    await fast;
    await expect(box(page).locator('header').first()).toContainText(env.fixture.rooms[1].name);
    await expect(rooms).toHaveValue(target);
    await screenshots(page, 'control-center-rapid-scope');
    log('control-center.fast-switch-passed', { requests: responses.length });
    fs.writeFileSync(path.join(output, 'control-center-interactions.json'), JSON.stringify({ responses,
        liveOperations: ['create', 'priority', 'send', 'accept', 'cancel', 'close', 'publish-and-close', 'sla-policy', 'membership-grant', 'membership-revoke'],
        reconnect: true, fastScope: true }, null, 2));
}

async function auditPerformance(env) {
    const room = id(env.fixture.rooms[0]);
    const { page, context } = await login(env, 'super', room);
    const devtools = await context.newCDPSession(page);
    const responses = [];
    const samples = [];
    page.on('response', response => {
        if (new URL(response.url()).pathname === dataPath) {
            const timing = response.request().timing();
            responses.push({ status: response.status(), ms: timing.responseStart });
        }
    });
    const nextRead = () => page.waitForResponse(response => response.ok() && new URL(response.url()).pathname === dataPath);
    const measure = async () => {
        await devtools.send('HeapProfiler.collectGarbage');
        const [{ metrics }, dom] = await Promise.all([devtools.send('Performance.getMetrics'), devtools.send('Memory.getDOMCounters')]);
        return { sockets: env.io.of('/').sockets.size, reads: responses.length,
            heapUsedBytes: metrics.find(item => item.name === 'JSHeapUsedSize').value, ...dom };
    };
    try {
        await devtools.send('Performance.enable');
        let read = nextRead();
        await openCenter(page);
        await read;
        samples.push(await measure());
        for (let cycle = 1; cycle <= 12; cycle++) {
            await navigate(page, 'dashboard');
            await expect(page.locator('.dashboard-page-v4b')).toBeVisible();
            read = nextRead();
            await openCenter(page);
            await read;
            if (cycle % 3 === 0) samples.push(await measure());
        }
        const readsOnMount = responses.length;
        assert.equal(readsOnMount, 13, 'One Control Center read per mount');
        read = nextRead();
        const made = await actorRequest(env, 'manager', '/api/tickets', { method: 'POST',
            body: fillTicket(room, 'פניית ביצועים לעדכון יחיד') });
        assert.equal(made.status, 201);
        await read;
        await page.waitForTimeout(600);
        const readsOnMutation = responses.length - readsOnMount;
        assert.equal(readsOnMutation, 1, 'A mutation should invalidate the current Control Center once');
        assert.ok(samples.every(sample => sample.sockets === 1));
        const commits = await page.evaluate(() => window.__TAMAR_CONTROL_CENTER_COMMITS__ ?? []);
        assert.ok(commits.some(item => item.phase === 'mount') && commits.some(item => item.phase === 'update'));
        const result = { remounts: 12, readsOnMount, readsOnMutation, responses, samples, commits };
        fs.writeFileSync(path.join(output, 'control-center-performance.json'), JSON.stringify(result, null, 2));
        log('control-center.performance-passed', result);
    } finally {
        await devtools.detach();
        await context.close();
    }
}

const profileControlCenter = {
    name: 'tamar-control-center-test-profiler',
    enforce: 'pre',
    transform(source, moduleId) {
        if (!moduleId.replaceAll('\\', '/').endsWith('/pages/SuperAdminPage/SuperAdminPage.jsx')) return;
        const entry = 'export default function ControlCenterPage(';
        assert.ok(source.includes(entry));
        return source.replace(entry, 'function ControlCenterPage(') + `export default function ProfiledControlCenter(props) {
            return <React.Profiler id="control-center" onRender={(_, phase, actualMs) => {
                (window.__TAMAR_CONTROL_CENTER_COMMITS__ ??= []).push({ phase, actualMs });
            }}><ControlCenterPage {...props} /></React.Profiler>;
        }`;
    }
};

async function run() {
    const report = {};
    const env = await startAcceptanceBrowser({ loginMode: 'LOCAL', configure: false,
        fixtureOptions: { foreign: true, roomFields: 'none', legacyActorTokens: false }, report,
        browserPlugins: mode === 'performance' ? [profileControlCenter] : [] });
    try {
        if (mode === 'layout') await auditLayout(env);
        else if (mode === 'data') await auditData(env);
        else if (mode === 'interactions') await auditInteractions(env);
        else await auditPerformance(env);
        log('control-center.finished', { mode, pageErrors: report.pageErrors || [], testedLayouts: audit.length });
        if (report.pageErrors?.length) process.exitCode = 1;
    } finally { await env.close(); }
}

run().catch(error => { log('control-center.failed', { message: error.message, stack: error.stack }); process.exitCode = 1; });
