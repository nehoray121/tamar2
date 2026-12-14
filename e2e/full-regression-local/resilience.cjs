'use strict';
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { setTimeout: sleep } = require('node:timers/promises');
const { startAcceptanceBrowser, expect, id, navigateThroughSidebar } = require('../itzi/acceptance-browser-runtime.cjs');
const { login, api, successful, createThroughUi, showTicket, ownedTickets, responseFor, screenshots, log } = require('./browser.cjs');

const owner = JSON.parse(fs.readFileSync(process.env.TAMAR_TEST_OWNERSHIP, 'utf8'));
const ownedUri = new URL(process.env.TEST_MONGODB_URI);
assert.equal(owner.uri, ownedUri.href);
assert.equal(ownedUri.hostname, '127.0.0.1');
assert.equal(Number(ownedUri.port), owner.port);
assert.equal(ownedUri.searchParams.get('replicaSet'), owner.replicaSet);
assert.equal(owner.emptyApplicationDatabases, true);
const children = new Set();

async function listen(server, port = 0) {
    server.listen(port, '127.0.0.1');
    await once(server, 'listening');
    return server.address().port;
}

async function freePort() {
    const server = net.createServer();
    const port = await listen(server);
    await new Promise(resolve => server.close(resolve));
    return port;
}

async function link(port) {
    const links = new Set();
    const server = net.createServer(upstream => {
        const downstream = net.createConnection({ host: '127.0.0.1', port: owner.port });
        const sockets = [upstream, downstream];
        for (const socket of sockets) {
            links.add(socket);
            socket.on('error', () => { for (const linkSocket of sockets) linkSocket.destroy(); });
            socket.on('close', () => { links.delete(socket); for (const linkSocket of sockets) linkSocket.destroy(); });
        }
        upstream.pipe(downstream).pipe(upstream);
    });
    await listen(server, port);
    return async () => {
        for (const socket of links) socket.destroy();
        await new Promise(resolve => server.close(resolve));
    };
}

function start(root, cwd) {
    const processHandle = spawn(process.execPath, [path.join(root, 'src/server.js')], {
        cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe']
    });
    children.add(processHandle);
    processHandle.on('close', () => children.delete(processHandle));
    let logs = '';
    for (const stream of [processHandle.stdout, processHandle.stderr]) stream.on('data', chunk => { logs += chunk; });
    return { processHandle, logs: () => logs };
}

async function stop(server) {
    const processHandle = server.processHandle;
    if (processHandle.exitCode !== null || processHandle.signalCode !== null) return;
    const exited = once(processHandle, 'close');
    processHandle.kill();
    await exited;
}

async function waitForStatus(url, expected, child) {
    for (let attempt = 0; attempt < 80; attempt++) {
        if (child && child.processHandle.exitCode !== null) throw Error(child.logs());
        try {
            const response = await fetch(url, { signal: AbortSignal.timeout(1500) });
            if (response.status === expected) return;
        } catch (error) { if (expected === 0) return; }
        await sleep(250);
    }
    throw Error(`Expected HTTP ${expected}`);
}

async function run() {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tamar-isolated-resilience-'));
    const backendPort = await freePort();
    const proxyPort = await freePort();
    const backend = 'http://127.0.0.1:' + backendPort;
    const ready = backend + '/api/health/ready';
    let disconnect, env;
    try {
        const serverDirectory = path.resolve(__dirname, '../../tamar-server');
        for (const file of ['src', 'package.json']) fs.cpSync(path.join(serverDirectory, file), path.join(root, file), { recursive: true });
        fs.symlinkSync(path.join(serverDirectory, 'node_modules'), path.join(root, 'node_modules'), 'junction');
        env = await startAcceptanceBrowser({ browserApiOrigin: backend, loginMode: 'LOCAL', configure: false,
            fixtureOptions: { roomFields: 'none', legacyActorTokens: false } });
        const mongo = new URL(ownedUri);
        mongo.port = proxyPort;
        fs.writeFileSync(path.join(root, '.env'), [
            'NODE_ENV=test', 'PORT=' + backendPort, 'CLIENT_ORIGINS=' + env.origin, 'LOG_LEVEL=warn',
            'MONGODB_URI=' + mongo.href, 'MONGODB_DATABASE=tamar_management', 'AUTH_MODE=personal_number',
            'IDENTITY_SIGNING_KEY=synthetic-resilience-signing-value', 'TAMAR_SLA_WORKER_MODE=external', ''
        ].join('\n'));
        const unavailable = start(root, os.tmpdir());
        const [unavailableCode] = await once(unavailable.processHandle, 'close');
        assert.equal(unavailableCode, 1);
        assert.match(unavailable.logs(), /ECONNREFUSED|MongoServerSelectionError/);
        log('resilience.unavailable-at-start.passed');

        disconnect = await link(proxyPort);
        const reserved = net.createServer();
        reserved.listen(backendPort);
        await once(reserved, 'listening');
        try {
            const occupied = start(root, os.tmpdir());
            const [occupiedCode] = await once(occupied.processHandle, 'close', { signal: AbortSignal.timeout(20000) });
            assert.equal(occupiedCode, 1);
            assert.match(occupied.logs(), /EADDRINUSE/);
        } finally { await new Promise(resolve => reserved.close(resolve)); }
        log('resilience.occupied-port.passed');

        const first = start(root, os.tmpdir());
        await waitForStatus(ready, 200, first);
        const room = id(env.fixture.rooms[0]);
        const { page } = await login(env, 'manager', room);
        await navigateThroughSidebar(page, 'settings');
        await page.getByRole('button', { name: 'הגדרות כלליות', exact: true }).click();
        const sla = page.getByTestId('sla-settings-card');
        await sla.getByTestId('sla-field-choice').selectOption('priority');
        const durations = sla.getByRole('spinbutton');
        await expect(durations).toHaveCount(4);
        for (const [index, hours] of [8, 4, 2, 1].entries()) {
            await durations.nth(index).fill(String(hours));
            await sla.getByRole('combobox', { name: /יחידת זמן/ }).nth(index).selectOption('hours');
        }
        await sla.getByRole('button', { name: 'תצוגה מקדימה', exact: true }).click();
        await expect(sla.getByTestId('sla-policy-preview')).toBeVisible();
        await sla.getByRole('checkbox').check();
        const activation = responseFor(page, '/api/sla/rooms/' + room, 'PUT');
        await sla.getByRole('button', { name: 'הפעלת מדיניות', exact: true }).click();
        assert.equal((await activation).status(), 200);
        const record = await createThroughUi(page, 'בדיקת אתחול שרת');
        const route = '/api/tickets/' + record.id;
        const before = successful(await api(page, route));
        assert.equal(new Date(before.sla.dueAt) - new Date(before.createdAt), 8 * 3600000);
        assert.ok(Number.isInteger(before.sla.policyVersion) && before.sla.policyVersion > 0);
        await navigateThroughSidebar(page, 'dashboard');
        await stop(first);
        await waitForStatus(ready, 0);
        const second = start(root, root);
        await waitForStatus(ready, 200, second);
        await page.reload();
        await expect(page.locator('.dashboard-page-v4b')).toBeVisible();
        await expect(await showTicket(page, record, 'open')).toContainText('בדיקת אתחול שרת');
        assert.ok(await ownedTickets(env.fixture).find(record));
        const after = successful(await api(page, route));
        assert.equal(after.sla.dueAt, before.sla.dueAt);
        assert.equal(after.sla.policyVersion, before.sla.policyVersion);
        await screenshots(page, 'restart-ticket-persisted');
        log('resilience.server-restart.passed', { oldPid: first.processHandle.pid, newPid: second.processHandle.pid,
            slaDueAt: after.sla.dueAt, slaPolicyVersion: after.sla.policyVersion });

        await disconnect();
        disconnect = undefined;
        await waitForStatus(ready, 503, second);
        disconnect = await link(proxyPort);
        await waitForStatus(ready, 200, second);
        await page.reload();
        await expect.poll(() => new URLSearchParams(new URL(page.url()).hash.split('?')[1]).get('ticketId')).toBe(record.id);
        const modal = page.getByTestId('ticket-details-modal');
        await expect(modal).toBeVisible();
        await expect(modal).toContainText('בדיקת אתחול שרת');
        log('resilience.mongo-connectivity-restored.passed', { samePid: second.processHandle.pid });
        await stop(second);
    } finally {
        for (const processHandle of children) await stop({ processHandle });
        await disconnect?.();
        await env?.close();
        fs.rmSync(root, { recursive: true, force: true });
    }
}

run().catch(error => { log('resilience.failed', { message: error.message, stack: error.stack }); process.exitCode = 1; });
