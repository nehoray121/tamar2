'use strict';
const assert = require('node:assert/strict');
const { performance } = require('node:perf_hooks');
const fs = require('node:fs');
const path = require('node:path');
const { startAcceptanceBrowser, expect, navigate, id, request } = require('../itzi/acceptance-browser-runtime.cjs');
const { modelForEnvironment, connectionFor } = require('../../tamar-server/src/infrastructure/database/modelFactory.js');
const { Types } = require('../../tamar-server/node_modules/mongoose');

const output = process.env.TAMAR_ITZI_TEST_OUTPUT;
assert.ok(output && process.env.TAMAR_TEST_OWNERSHIP);
const report = [];
const record = row => { report.push(row); console.log(JSON.stringify(row)); };

async function seed(fixture, start, total) {
    const room = fixture.rooms[0]._id, env = fixture.environment._id, system = fixture.system._id;
    const manager = fixture.users.super.user._id;
    const tickets = (await modelForEnvironment('Ticket', env)).collection;
    const directory = connectionFor('management').db.collection('ticketDirectory');
    for (let offset = start; offset < total; offset += 1000) {
        const rows = Array.from({ length: Math.min(1000, total - offset) }, (_, j) => {
            const n = offset + j;
            const status = n % 4 ? 'OPEN' : 'CLOSED';
            const at = new Date(Date.now() - n * 1000);
            return { _id: new Types.ObjectId(), environmentId: env, systemId: system, storageEnvironmentId: env,
                subEnvironmentId: fixture.subEnvironment._id, originalRoomId: room, currentRoomId: room, visibleRoomIds: [room],
                version: 1, sequenceNumber: n + 1, ticketNumber: `QA-${String(n + 1).padStart(7, '0')}`,
                createdAt: at, updatedAt: at, subject: 'פנייה סינתטית למדידה', description: 'בדיקת ביצועים',
                priority: n % 5 ? 'LOW' : 'HIGH', status, createdBy: manager,
                activeAssigneeIds: status === 'OPEN' ? [manager] : [], activeTransferId: null, fieldValues: { customerName: 'לקוח בדיקה' },
                ...(status === 'CLOSED' && { closedBy: manager, closedAt: at, closureSummary: 'בדיקה' }) };
        });
        await tickets.insertMany(rows);
        await directory.insertMany(rows.map(({ _id, systemId, storageEnvironmentId, originalRoomId, currentRoomId, visibleRoomIds,
            activeAssigneeIds, ticketNumber, sequenceNumber, createdAt, updatedAt, status, version }) => ({
            _id, systemId, storageEnvironmentId, originalRoomId, currentRoomId, visibleRoomIds, activeAssigneeIds,
            ticketNumber, sequenceNumber, createdAt, updatedAt, status, version, activeTransferId: null,
            visibleEnvironmentIds: [env], currentEnvironmentId: env, originEnvironmentId: env
        })));
    }
    return [tickets.conn.db, connectionFor('management').db, connectionFor('users').db];
}

async function scenario(env, size, databases) {
    const room = id(env.fixture.rooms[0]);
    const { page, context } = await env.createPage({ actor: 'super', roomId: room, go: false });
    await context.addInitScript(userId => {
        localStorage.setItem('tamar:learning:welcome:' + userId, 'seen');
        // Large responses are evicted from the inspector cache. Count IDs in
        // the browser as the HTTP client reads the unmodified response.
        window.dashboardStats = [];
        const readText = Response.prototype.text;
        Response.prototype.text = async function () {
            const text = await readText.call(this);
            if (this.ok && this.url && new URL(this.url).pathname === '/api/dashboard') {
                const { data } = JSON.parse(text);
                const ids = data.trend.flatMap(group => group.items.map(item => item.ticketId));
                window.dashboardStats.push({ roomId: new URL(this.url).searchParams.get('roomId'),
                    total: data.metrics.total, rows: ids.length, unique: new Set(ids.filter(Boolean)).size });
            }
            return text;
        };
    }, id(env.fixture.users.super.user));
    const cdp = await context.newCDPSession(page);
    const traffic = [];
    page.on('request', request => {
        const url = new URL(request.url());
        if (!url.pathname.startsWith('/api/')) return;
        const entry = { at: Date.now(), path: url.pathname + url.search, bytes: 0 };
        traffic.push(entry);
        void request.response().then(async response => {
            if (!response) return;
            entry.status = response.status();
            if (entry.status >= 400 && url.pathname === '/api/dashboard') {
                const body = await response.json();
                entry.error = body.error?.code || body.error?.message;
            }
            entry.bytes = (await request.sizes()).responseBodySize;
        }).catch(() => {});
    });
    const step = async (name, action, ready, warmup = 0) => {
        const since = new Date(), from = traffic.length, start = performance.now();
        await action();
        const state = await ready();
        const ms = Math.round(performance.now() - start);
        if (warmup) await page.waitForTimeout(warmup);
        const active = traffic.slice(from);
        const queries = (await Promise.all(databases.map(db => db.collection('system.profile').countDocuments({
            ts: { $gte: since }, op: { $in: ['query', 'command', 'getmore'] }, ns: { $not: /\.system\.profile$/u }
        })))).reduce((total, count) => total + count, 0);
        const errors = active.filter(entry => entry.status >= 400).map(({ path, status, error }) => ({ path, status, error }));
        const databaseErrors = (await Promise.all(databases.map(db => db.collection('system.profile').find({
            ts: { $gte: since }, errCode: { $exists: true }
        }, { projection: { _id: 0, errCode: 1, errName: 1 } }).limit(8).toArray()))).flat();
        const stats = await page.evaluate(() => window.dashboardStats.splice(0));
        record({ size, name, ms, calls: active.length, queries, bytes: active.reduce((sum, entry) => sum + entry.bytes, 0),
            ...(stats.length && { stats }),
            ...(state && { dashboard: state }), ...(errors.length && { errors }), ...(databaseErrors.length && { databaseErrors }),
            paths: active.filter(entry => /\/boards\/|view=MY_TASKS/u.test(entry.path)).map(entry => entry.path),
            heap: (await cdp.send('Runtime.getHeapUsage')).usedSize });
        assert.deepEqual(errors, []);
        assert.deepEqual(databaseErrors, []);
        if (name === 'dashboard' || name === 'room-switch') {
            assert.equal(state?.ready, true, state?.message);
            const roomId = name === 'dashboard' ? room : id(env.fixture.rooms[1]);
            const expected = name === 'dashboard' ? size : 0;
            // The interactive view requests aggregates for large rooms. Exercise the
            // same explicit detail path as Excel and verify every unique ID there.
            if (expected > 20000) {
                assert.deepEqual(stats.at(-1), { roomId, total: expected, rows: 0, unique: 0 });
                const details = await page.evaluate(async roomId => {
                    const { createDashboardApi } = await import('/src/features/dashboard/api/dashboardApi.js');
                    const { data } = await createDashboardApi(undefined, { timeoutMs: 120000 })
                        .getDashboard({ roomId, includeExportDetails: true });
                    return { paged: !!data.paged, stats: window.dashboardStats.splice(0) };
                }, roomId);
                assert.equal(details.paged, false);
                // The ordinary polling timer can refresh the paginated summary
                // while the explicit export is loading. Validate both responses.
                const exports = details.stats.filter(sample => sample.rows > 0);
                for (const refresh of details.stats.filter(sample => !sample.rows)) {
                    assert.deepEqual(refresh, { roomId, total: expected, rows: 0, unique: 0 });
                }
                assert.equal(exports.length, 1);
                stats.push(exports[0]);
                record({ size, name: 'full-export-identifiers', stats: details.stats });
            }
            assert.deepEqual(stats.at(-1), { roomId, total: expected, rows: expected, unique: expected });
        }
    };
    const dashboard = async () => {
        const error = page.locator('.dashboard-error-v4b');
        await expect(page.locator('.dashboard-page-v4b').or(error)).toBeVisible({ timeout: 45000 });
        return await error.isVisible() ? { ready: false, message: await error.innerText() } : { ready: true };
    };
    const table = () => expect(page.getByText(/עמוד 1 מתוך/u).first()).toBeVisible({ timeout: 45000 });
    const next = () => page.getByRole('button', { name: 'הבא >', exact: true }).click();
    const prev = () => page.getByRole('button', { name: '< קודם', exact: true }).click();
    try {
        for (const db of databases) await db.command({ profile: 2 });
        await step('dashboard', async () => {
            await page.goto(env.origin + '/#/dashboard?roomId=' + room, { waitUntil: 'domcontentloaded' });
            await page.locator('[name="local-development-personal-number"]').fill(env.fixture.users.super.personalNumber);
            await page.getByRole('button', { name: 'כניסה', exact: true }).click();
        }, dashboard, 1800);
        const dismiss = page.getByRole('button', { name: 'לא, תודה', exact: true });
        if (await dismiss.isVisible()) await dismiss.click();
        await step('open', () => navigate(page, 'open'), table, 100);
        await step('my-tasks', () => navigate(page, 'my_tasks'), table, 100);
        await step('history', () => navigate(page, 'history'), table, 100);
        await navigate(page, 'open'); await table();
        await next(); await expect(page.getByText(/עמוד 2 מתוך/u)).toBeVisible();
        await step('warm-page', prev, table, 100);
        await step('room-switch', async () => page.goto(env.origin + '/#/dashboard?roomId=' + id(env.fixture.rooms[1])), async () => {
            await expect.poll(() => page.evaluate(async () => (await import('/src/store/session.store.js')).useSessionStore.getState().selectedRoom?.id)).toBe(id(env.fixture.rooms[1]));
            return dashboard();
        }, 500);
        const start = performance.now();
        const concurrency = await Promise.all(Array.from({ length: 8 }, (_, i) => request(env.runtime,
            `/api/rooms/${room}/boards/OPEN/items?page=1&limit=7`, { personalNumber: env.fixture.users[i % 2 ? 'ordinary' : 'manager'].personalNumber })));
        assert.ok(concurrency.every(result => result.status === 200));
        record({ size, name: 'concurrent-api', ms: Math.round(performance.now() - start), calls: concurrency.length });
        const firstPages = [
            ...['OPEN', 'CLOSED', 'EXTERNAL_RECEIVED'].map(board =>
                `/api/rooms/${room}/boards/${board}/items?page=1&limit=7&sortBy=ticketNumber&sortDirection=desc&categoryMode=ALL`),
            `/api/tickets?roomId=${room}&view=MY_TASKS&page=1&limit=7&sortBy=ticketNumber&sortDirection=desc`
        ];
        const read = route => request(env.runtime, route, { personalNumber: env.fixture.users.super.personalNumber });
        for (const grouped of [false, true]) {
            const started = performance.now();
            const results = [];
            if (grouped) results.push(...await Promise.all(firstPages.map(read)));
            else for (const route of firstPages) results.push(await read(route));
            assert.ok(results.every(result => result.status === 200));
            const body = results.map(result => result.data);
            record({ size, name: grouped ? 'parallel-bootstrap-fanout' : 'serial-first-pages',
                ms: Math.round(performance.now() - started), calls: results.length,
                bytes: grouped ? Buffer.byteLength(JSON.stringify({ pages: body })) : body.reduce((total, page) => total + Buffer.byteLength(JSON.stringify(page)), 0) });
        }
    } finally {
        await context.close();
        for (const db of databases) await db.command({ profile: 0 });
    }
}

async function main() {
    const env = await startAcceptanceBrowser({ loginMode: 'LOCAL', configure: false, fixtureOptions: { roomFields: 'none', legacyActorTokens: false } });
    try {
        let seeded = 0;
        for (const size of [100, 1000, 10000, 50000]) {
            const databases = await seed(env.fixture, seeded, size);
            await scenario(env, size, databases);
            seeded = size;
        }
    } finally { await env.close(); }
}

main().catch(error => { console.error(error); process.exitCode = 1; })
    .finally(() => fs.writeFileSync(path.join(output, 'dashboard-prefetch.json'), JSON.stringify(report, null, 2)));
