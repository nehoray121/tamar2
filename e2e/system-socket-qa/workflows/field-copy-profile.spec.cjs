'use strict';
// Real-backend performance probe. Intentionally has no latency PASS threshold.
// The complete stage needs the lead's exclusive mutation/restart lease.
const fs = require('node:fs'), path = require('node:path');
const { randomUUID, randomInt } = require('node:crypto');
const { performance } = require('node:perf_hooks');
const h = require('../../system-e2e-remediation/helpers.cjs');
const { test, expect, audit, runtime, api, record, shot } = h;
const root = path.resolve(__dirname, '../../..');
const mongoose = require(path.join(root, 'tamar-server/node_modules/mongoose'));

async function seedDedicatedSystem() {
    const owner = JSON.parse(fs.readFileSync(path.join(runtime.temporary, 'owner.json')));
    const uri = new URL(runtime.uri);
    if (runtime.runId !== audit.runId || owner.runId !== audit.runId || uri.hostname !== '127.0.0.1'
        || uri.port !== '38323' || !uri.searchParams.get('replicaSet')) throw Error('Foreign fixture target refused');
    const output = path.join(audit.output, 'private/system-field-copy-fixture.json');
    if (fs.existsSync(output)) throw Error('Profile fixture already exists; retain prior attempt and select a new run explicitly');
    const factory = require(path.join(root, 'tamar-server/src/infrastructure/database/modelFactory.js'));
    const modelPaths = {
        System: 'modules/organization/models/System.js',
        SubEnvironment: 'modules/organization/models/SubEnvironment.js',
        User: 'modules/users/models/User.js',
        OrganizationMembership: 'modules/memberships/models/OrganizationMembership.js'
    };
    const model = name => {
        if (!modelPaths[name]) throw Error('Unknown profile model');
        return require(path.join(root, 'tamar-server/src', modelPaths[name]));
    };
    await mongoose.connect(runtime.uri, { dbName: 'tamar_management', autoIndex: false });
    try {
        const hello = await mongoose.connection.db.admin().command({ hello: 1 });
        if (hello.setName !== uri.searchParams.get('replicaSet') || !hello.isWritablePrimary) throw Error('Replica identity mismatch');
        return await factory.withDatabaseContext({ systemTask: 'BOOTSTRAP' }, async () => {
            const suffix = randomUUID().slice(0, 8);
            const system = await model('System').create({ name: `מערכת פרופיל ${suffix}`, key: `qa-profile-${suffix}`, isActive: true });
            const environment = await factory.provisionEnvironment({ systemId: system._id, name: `סביבת מדידה ${suffix}`, key: `qa-profile-${suffix}`, isActive: true });
            const sub = await model('SubEnvironment').create({ systemId: system._id, environmentId: environment._id, name: `תת סביבת מדידה ${suffix}`, key: `qa-profile-${suffix}`, isActive: true });
            const number = '76' + String(randomInt(10000000)).padStart(7, '0');
            const user = await model('User').create({ personalNumber: number, displayName: `מנהל מדידה ${suffix}`, isActive: true });
            await model('OrganizationMembership').create({ userId: user._id, role: 'SUPER_ADMIN', scopeType: 'SYSTEM',
                scopeId: system._id, systemId: system._id, isActive: true, assignedBy: user._id });
            const fixture = { runId: audit.runId, systemId: String(system._id), environmentId: String(environment._id),
                databaseName: environment.databaseName, environmentName: environment.name, subId: String(sub._id), subName: sub.name,
                userId: String(user._id), number, rooms: [], setup: 'Dedicated synthetic System, Environment, SubEnvironment, account and membership through canonical models/bootstrap; Rooms and field settings through normal authenticated API.' };
            fs.writeFileSync(output, JSON.stringify(fixture, null, 2), { flag: 'wx' });
            return fixture;
        });
    } finally { await mongoose.disconnect(); }
}

async function restartBackend() {
    // Deliberately no silent fallback: cold samples require a real owned restart.
    const action = process.env.TAMAR_QA_PROFILE_RESTART_ACTION;
    if (!action) throw Error('Lead must provide TAMAR_QA_PROFILE_RESTART_ACTION and exclusive restart lease');
    const owner = JSON.parse(fs.readFileSync(path.join(runtime.temporary, 'owner.json')));
    if (owner.runId !== audit.runId || owner.pid !== runtime.pid) throw Error('Restart ownership mismatch');
    const id = randomUUID(), directory = path.join(runtime.temporary, 'audit-control');
    fs.writeFileSync(path.join(directory, `${id}.request.json`), JSON.stringify({ runId: audit.runId, id, action, requestedAt: new Date().toISOString() }), { flag: 'wx' });
    const response = path.join(directory, `${id}.response.json`), deadline = Date.now() + 45000;
    while (Date.now() < deadline) {
        if (fs.existsSync(response)) {
            const value = JSON.parse(fs.readFileSync(response));
            if (value.runId !== audit.runId || value.id !== id || !value.ok) throw Error(`Owned restart failed: ${JSON.stringify(value)}`);
            return value;
        }
        await new Promise(resolve => setTimeout(resolve, 100));
    }
    throw Error('Owned backend restart did not acknowledge');
}

async function signIn(page, fixture) {
    await page.goto(runtime.origin);
    const input = page.locator('input[name="local-development-personal-number"]');
    await expect(input).toBeVisible(); await input.fill(fixture.number);
    const authenticated = page.waitForResponse(r => new URL(r.url()).pathname === '/api/auth/me' && r.ok());
    await page.locator('form button[type="submit"]').click(); await authenticated;
    await expect(input).toHaveCount(0);
    await expect(page.getByTestId('organization-context-loading')).toHaveCount(0);
    const dialog = page.getByRole('dialog', { name: 'בחירת סביבה', exact: true });
    const sub = page.getByTestId('organization-entity-card').filter({ has: page.getByRole('heading', { name: fixture.subName, exact: true }) });
    await expect(dialog.or(sub).first()).toBeVisible();
    if (await dialog.isVisible()) {
        await dialog.getByTestId('organization-environment-option').filter({ hasText: fixture.environmentName }).click();
        await dialog.getByRole('button', { name: 'אשר מעבר', exact: true }).click();
    }
    await expect(sub).toBeVisible();
}

function distribution(values) {
    const sorted = [...values].sort((a, b) => a - b);
    return { count: sorted.length, median: sorted.length % 2 ? sorted[(sorted.length - 1) / 2] : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2,
        p95: sorted[Math.ceil(sorted.length * .95) - 1], min: sorted[0], max: sorted.at(-1), method: 'p95 nearest rank; small sample p95 is the maximum' };
}

test('[SYS-PERF-FIELD-COPY] dedicated 10 50 100 160 Room cold-endpoint and repeated warm UI/API profiling', async ({ page }) => {
    test.setTimeout(900000);
    // Only completed application operations report progress; no periodic heartbeat
    // can extend the unchanged480s inactivity or900s per-case budgets.
    const progress = (phase, values = {}) => console.log(JSON.stringify({ event: 'field-copy-operation-complete', phase, ...values }));
    const fixture = await seedDedicatedSystem(); progress('dedicated-fixture-created');
    await signIn(page, fixture); progress('authenticated-directory-visible');
    const samples = [], restarts = [], sizes = [10, 50, 100, 160];
    const endpoint = `/api/sub-environments/${fixture.subId}/field-copy-sources`;
    const good = async (url, method, body, version) => { const response = await api(page, url, method, body, version); expect(response.ok, JSON.stringify(response)).toBe(true); return response.data; };
    for (const size of sizes) {
        while (fixture.rooms.length < size) {
            const name = `חדר מדידה ${String(fixture.rooms.length + 1).padStart(3, '0')}`;
            fixture.rooms.push(await good(`/api/sub-environments/${fixture.subId}/rooms`, 'POST', { name, requestId: randomUUID(), fieldCopies: [] }));
            progress('room-created', { targetSize: size, actualCount: fixture.rooms.length });
        }
        if (size === 10) {
            const roomId = fixture.rooms[0].id, settings = await good(`/api/settings/rooms/${roomId}`);
            settings.value.fields.push({ id: 'qa-profile-copy-text', name: 'שדה מדידה להעתקה', type: 'text', required: false,
                active: true, visible: true, showInNewInquiry: true, showInDetails: true });
            await good(`/api/settings/rooms/${roomId}`, 'PUT', { value: settings.value }, settings.version);
            progress('source-field-settings-persisted', { size });
        }
        restarts.push({ size, ...await restartBackend() });
        progress('owned-backend-restart-acknowledged', { size });
        await page.reload();
        const sub = page.getByTestId('organization-entity-card').filter({ has: page.getByRole('heading', { name: fixture.subName, exact: true }) });
        const action = page.getByTestId('organization-create-action');
        await expect(sub.or(action).first()).toBeVisible();
        if (await sub.isVisible()) await sub.getByTestId('organization-entity-open').click();
        await expect(action).toHaveText(/יצירת חדר/); await action.click();
        const modal = page.getByTestId('organization-create-dialog'), picker = modal.getByRole('region', { name: 'העתקת הגדרות שדות' });
        for (let iteration = 0; iteration < 6; iteration++) {
            const startedAt = new Date().toISOString(), started = performance.now();
            const received = page.waitForResponse(r => new URL(r.url()).pathname === endpoint, { timeout: 60000 });
            if (!iteration) await modal.getByRole('checkbox', { name: 'העתקת שדות נבחרים מחדרים בניהולי (רשות)' }).check();
            else await modal.getByRole('button', { name: 'רענון מקורות ובחירה מחדש', exact: true }).click();
            const response = await received, bytes = await response.body(), responseCompletedMs = performance.now() - started;
            expect(response.status()).toBe(200);
            const body = JSON.parse(bytes); expect(body.data).toHaveLength(size);
            expect(body.data.map(r => r.roomId).sort()).toEqual(fixture.rooms.map(r => r.id).sort());
            await expect(picker.locator('fieldset')).toHaveCount(size);
            await expect(picker.getByRole('status')).toHaveCount(0);
            await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
            samples.push({ size, mode: 'UI', iteration, temperature: iteration ? 'warm' : 'first-field-copy-endpoint-after-backend-restart',
                startedAt, browserElapsedMs: performance.now() - started, responseCompletedMs, requestTiming: response.request().timing(), payloadBytes: bytes.length });
            record(`SYS-PERF-${size}-UI-${iteration}`, samples.at(-1));
            progress('ui-measurement-validated', { size, iteration });
        }
        await shot(page, `SYS-PERF-${size}-sources`);
        await modal.getByRole('button', { name: 'ביטול', exact: true }).click();
        for (let iteration = 0; iteration < 5; iteration++) {
            const started = performance.now(), startedAt = new Date().toISOString();
            const received = page.waitForResponse(r => new URL(r.url()).pathname === endpoint, { timeout: 60000 });
            const result = await good(endpoint), response = await received, bytes = await response.body();
            expect(result).toHaveLength(size);
            samples.push({ size, mode: 'API', iteration, temperature: 'warm', startedAt,
                browserElapsedMs: performance.now() - started, requestTiming: response.request().timing(), payloadBytes: bytes.length });
            record(`SYS-PERF-${size}-API-${iteration}`, samples.at(-1));
            progress('api-measurement-validated', { size, iteration });
        }
    }
    // Functional copy after profiling keeps the measured counts exactly 10/50/100/160.
    await page.getByTestId('organization-create-action').click();
    const modal = page.getByTestId('organization-create-dialog');
    await page.getByTestId('organization-create-name').fill('יעד העתקה לאחר מדידות');
    const received = page.waitForResponse(r => new URL(r.url()).pathname === endpoint, { timeout: 60000 });
    await modal.getByRole('checkbox', { name: 'העתקת שדות נבחרים מחדרים בניהולי (רשות)' }).check();
    expect((await received).status()).toBe(200);
    const source = modal.locator('fieldset').filter({ has: page.locator('legend', { hasText: fixture.rooms[0].name }) });
    await source.getByRole('checkbox', { name: /שדה מדידה להעתקה/ }).check();
    await source.getByRole('textbox', { name: 'שם ביעד: שדה מדידה להעתקה', exact: true }).fill('עותק מדידה');
    const created = page.waitForResponse(r => new URL(r.url()).pathname === `/api/sub-environments/${fixture.subId}/rooms` && r.request().method() === 'POST');
    await page.getByTestId('organization-create-submit').click();
    const creation = await created; expect(creation.status()).toBe(201); const room = (await creation.json()).data;
    const saved = await good(`/api/settings/rooms/${room.id}`), copied = saved.value.fields.find(field => field.name === 'עותק מדידה');
    expect(copied).toBeTruthy(); expect(copied.id).not.toBe('qa-profile-copy-text');
    await page.reload(); expect((await good(`/api/settings/rooms/${room.id}`)).value.fields.find(field => field.id === copied.id)).toEqual(copied);
    progress('copied-field-reload-persistence-verified');
    const summaries = sizes.flatMap(size => ['UI', 'API'].map(mode => ({ size, mode,
        warmElapsedMs: distribution(samples.filter(s => s.size === size && s.mode === mode && s.temperature === 'warm').map(s => s.browserElapsedMs)) })));
    record('SYS-PERF-FIELD-COPY', { fixture, samples, summaries, restarts, copiedRoomId: room.id, copiedField: copied,
        limits: ['No invented latency SLA; slow responses remain measurements, not hidden by the60s collection ceiling.',
            'Cold means first endpoint call after owned backend restart; MongoDB/OS caches are not cleared.',
            'UI elapsed includes response and rendering. Backend service/Mongo details are separately correlated by pathname and timestamp in preload JSONL.',
            'Profile instrumentation overhead requires a later uninstrumented comparison if attributing absolute production latency.'] });
});

module.exports = { distribution };
