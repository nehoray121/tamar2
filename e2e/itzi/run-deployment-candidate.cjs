'use strict';

// Local optimized-build acceptance only; never a production host or normal DB.
const fs = require('node:fs'), path = require('node:path'), http = require('node:http'), net = require('node:net');
const crypto = require('node:crypto'), assert = require('node:assert/strict');
const { chromium, expect } = require('@playwright/test');
const mongoose = require('../../tamar-server/node_modules/mongoose');
const { connectTestDatabase } = require('../../tamar-server/tests/helpers/testDatabase.js');
const fixture = require('./fixture.cjs');
const { inventory, assertSame } = require('../../tamar-server/src/infrastructure/database/migrations/environmentDatabase.js');
const output = process.env.TAMAR_ITZI_TEST_OUTPUT;
const buildRoot = path.resolve(process.env.TAMAR_ITZI_BUILT_DIR || 'artifacts/itzi-e2e-acceptance-20261027/deployment/build-exploratory');
const workspaceArtifacts = path.resolve(__dirname, '../../artifacts') + path.sep;
if (!output || !process.env.TAMAR_TEST_OWNERSHIP || !buildRoot.startsWith(workspaceArtifacts)
    || !fs.existsSync(path.join(buildRoot, 'index.html'))) throw Error('Owned runner and explicit built artifact required');
const report = { kind: 'optimized Vite build + loopback proxy + real Express/Mongo', node: process.version,
    buildRoot, tests: [], api: [], consoleErrors: [], pageErrors: [], sourceRequests: [], limitations: [
        'Loopback HTTP emulates the proxy contract; actual nginx, target TLS/WSS, DNS and organizational SSO are unavailable.',
        'Application restart recreates Express/services in this process; separate process/worker recovery is covered by other owned tests.',
        'BSON restore targets separate databases on the same owned replica; it is not a production backup or cross-host disaster recovery certification.'
    ] };
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const write = () => fs.writeFileSync(path.join(output, 'deployment-report.json'), JSON.stringify(report, null, 2));
const ok = response => { assert.ok([200, 201].includes(response.status), JSON.stringify(response.body)); return response.data || response.body; };
let runtime, data, proxy, io, browser, origin;
async function step(name, work) {
    const start = Date.now();
    try { const evidence = await work(); report.tests.push({ name, status: 'PASS', elapsedMs: Date.now() - start, evidence }); console.log('PASS ' + name); }
    catch (error) { report.tests.push({ name, status: 'FAIL', elapsedMs: Date.now() - start, message: error.message }); throw error; }
    finally { write(); }
}
async function startApplication() {
    runtime = await fixture.application();
    if (origin) runtime.config.clientOrigins.push(origin);
    io = require('../../tamar-server/src/infrastructure/socket/initializeSocket.js').initializeSocket({ httpServer: runtime.server,
        config: runtime.config, logger: runtime.logger, services: runtime.services });
    for (const publisher of [runtime.services.realtimePublisher, runtime.services.organizationRealtimePublisher,
        ...Object.entries(runtime.services.tickets).filter(([key]) => /realtimePublisher$/i.test(key)).map(([, value]) => value)]) publisher?.setIo?.(io);
}
async function stopApplication() {
    if (io) { await new Promise(resolve => io.close(resolve)); io = null; }
    if (runtime?.server.listening) await new Promise(resolve => runtime.server.close(resolve));
}
function createProxy() {
    const server = http.createServer((req, res) => {
        const pathname = new URL(req.url, 'http://localhost').pathname;
        if (pathname.startsWith('/api/') || pathname.startsWith('/socket.io/')) {
            const backend = new URL(runtime.baseUrl);
            const outgoing = http.request({ hostname: backend.hostname, port: backend.port, path: req.url, method: req.method,
                headers: { ...req.headers, host: backend.host } }, incoming => { res.writeHead(incoming.statusCode, incoming.headers); incoming.pipe(res); });
            outgoing.on('error', () => { res.writeHead(502); res.end(); }); req.pipe(outgoing); return;
        }
        let file = path.resolve(buildRoot, '.' + decodeURIComponent(pathname));
        if (!file.startsWith(buildRoot + path.sep)) file = path.join(buildRoot, 'index.html');
        if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
            if (pathname.startsWith('/assets/')) { res.writeHead(404); res.end(); return; }
            file = path.join(buildRoot, 'index.html');
        }
        const type = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' }[path.extname(file)] || 'application/octet-stream';
        res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-cache' }); fs.createReadStream(file).pipe(res);
    });
    server.on('upgrade', (req, socket, head) => {
        if (!req.url.startsWith('/socket.io/')) return socket.destroy();
        const backend = new URL(runtime.baseUrl); const upstream = net.connect(Number(backend.port), backend.hostname, () => {
            upstream.write(`${req.method} ${req.url} HTTP/${req.httpVersion}\r\n${Object.entries(req.headers).map(([key, value]) => `${key}: ${value}`).join('\r\n')}\r\n\r\n`);
            if (head.length) upstream.write(head); socket.pipe(upstream).pipe(socket);
        });
        upstream.on('error', () => socket.destroy()); socket.on('error', () => upstream.destroy());
    });
    return server;
}
async function main() {
    await connectTestDatabase(); await startApplication(); data = await fixture.createFixture(runtime);
    ok(await fixture.configure(runtime, data));
    const personToken = await fixture.person('deployment-requester');
    const accepted = ok(await fixture.ingest(runtime, data, fixture.body(data), personToken));
    const intake = ok(await fixture.detail(runtime, data, accepted));
    const approved = ok(await fixture.approval(runtime, data, intake));
    const inquiryId = approved.linkedInquiryId;
    assert.ok(inquiryId);
    proxy = createProxy(); await new Promise(resolve => proxy.listen(0, '127.0.0.1', resolve));
    origin = `http://127.0.0.1:${proxy.address().port}`; runtime.config.clientOrigins.push(origin);
    report.runtime = { origin, backend: runtime.baseUrl, normalDatabaseTouched: false, syntheticInquiryId: inquiryId };
    await step('DEP01 optimized assets and SPA deep refresh have correct content and missing assets return 404', async () => {
        const html = await (await fetch(origin)).text(); const expected = fs.readFileSync(path.join(buildRoot, 'index.html'), 'utf8');
        assert.equal(html, expected);
        const assets = [...html.matchAll(/(?:src|href)="(\/assets\/[^\"]+)"/g)].map(match => match[1]);
        assert.ok(assets.length >= 2);
        for (const asset of assets) { const response = await fetch(origin + asset); assert.equal(response.status, 200);
            assert.equal(sha(Buffer.from(await response.arrayBuffer())), sha(fs.readFileSync(path.join(buildRoot, asset)))); }
        const deep = `/inquiries/${inquiryId}?roomId=${fixture.id(data.rooms[0])}`;
        assert.equal(await (await fetch(origin + deep)).text(), html);
        assert.equal((await fetch(origin + '/assets/does-not-exist.js')).status, 404);
        return { htmlSha256: sha(html), assets, deep };
    });
    await step('DEP02 proxy preserves real API auth, health, readiness, data and CORS boundaries', async () => {
        const viaProxy = { ...runtime, baseUrl: origin };
        for (const route of ['/api/health', '/api/health/ready']) assert.equal((await fixture.request(viaProxy, route)).status, 200);
        assert.equal((await fixture.request(viaProxy, '/api/auth/me')).status, 401);
        assert.equal((await fixture.request(viaProxy, '/api/auth/me', { token: data.users.manager.token })).status, 200);
        const detail = ok(await fixture.request(viaProxy, `/api/integrations/itzi/v2/me/inquiries/${inquiryId}`, { credential: data.credential, personToken }));
        assert.equal(detail.id, inquiryId); assert.equal(detail.status, 'OPEN');
        const forbiddenOrigin = await fixture.request(viaProxy, '/api/auth/me', { token: data.users.manager.token, headers: { Origin: 'https://unapproved.invalid' } });
        assert.equal(forbiddenOrigin.status, 403);
        return { authenticatedInquiryId: detail.id, unauthorizedStatus: 401, foreignOriginStatus: forbiddenOrigin.status };
    });
    await step('DEP03 real Chromium loads built application directly at deep URL and survives full refresh', async () => {
        browser = await chromium.launch({ headless: true, channel: 'msedge' });
        const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'he-IL' });
        await context.addInitScript(({ token }) => { window.__TAMAR_AUTH__ = { getAccessToken: async () => token }; }, { token: data.users.manager.token });
        const fonts = path.resolve(__dirname, '../responsive-viewport/font-assets');
        if (fs.existsSync(path.join(fonts, 'fonts.css'))) {
            await context.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: fs.readFileSync(path.join(fonts, 'fonts.css'), 'utf8').replaceAll('/__responsive-fonts/', origin + '/__responsive-fonts/') }));
            await context.route('**/__responsive-fonts/*.woff2', route => route.fulfill({ contentType: 'font/woff2', path: path.join(fonts, path.basename(new URL(route.request().url()).pathname)) }));
        }
        const page = await context.newPage(); page.on('pageerror', error => report.pageErrors.push(error.message));
        page.on('console', message => { if (message.type() === 'error') report.consoleErrors.push(message.text()); });
        page.on('request', request => { if (new URL(request.url()).pathname.startsWith('/src/')) report.sourceRequests.push(request.url()); });
        page.on('response', response => { if (response.url().includes('/api/')) report.api.push({ method: response.request().method(), path: new URL(response.url()).pathname, status: response.status() }); });
        const address = `${origin}/inquiries/${inquiryId}?roomId=${fixture.id(data.rooms[0])}`;
        await page.goto(address); await expect(page.locator('.dashboard-page-v4b')).toBeVisible({ timeout: 30000 });
        // The compact dashboard header does not always render the room name.
        // Verify its actual scoped settings request, URL and rendered dashboard.
        await expect.poll(() => report.api.filter(row => row.path === `/api/settings/rooms/${fixture.id(data.rooms[0])}` && row.status === 200).length).toBeGreaterThan(0);
        assert.equal(new URL(page.url()).searchParams.get('roomId'), fixture.id(data.rooms[0]));
        await page.screenshot({ path: path.join(output, 'built-deep-before-refresh.png') });
        const readsBeforeReload = report.api.filter(row => row.path === `/api/settings/rooms/${fixture.id(data.rooms[0])}` && row.status === 200).length;
        await page.reload(); await expect(page.locator('.dashboard-page-v4b')).toBeVisible({ timeout: 30000 });
        await expect.poll(() => report.api.filter(row => row.path === `/api/settings/rooms/${fixture.id(data.rooms[0])}` && row.status === 200).length).toBeGreaterThan(readsBeforeReload);
        assert.equal(new URL(page.url()).searchParams.get('roomId'), fixture.id(data.rooms[0]));
        await page.screenshot({ path: path.join(output, 'built-deep-after-refresh.png') });
        assert.deepEqual(report.pageErrors, []); assert.deepEqual(report.sourceRequests, []);
        assert.ok(report.api.some(row => row.path === '/api/auth/me' && row.status === 200));
        await context.close(); await browser.close(); browser = null;
        return { viewport: '1440x900', pageErrors: report.pageErrors.length, sourceModulesRequested: report.sourceRequests.length, directUrl: address };
    });
    await step('DEP04 application recreation retains persisted approved inquiry and routing through the same proxy', async () => {
        await stopApplication(); await startApplication();
        const viaProxy = { ...runtime, baseUrl: origin };
        const detail = ok(await fixture.request(viaProxy, `/api/integrations/itzi/v2/me/inquiries/${inquiryId}`, { credential: data.credential, personToken }));
        const config = ok(await fixture.request(viaProxy, fixture.configPath(data), { token: data.users.super.token }));
        assert.equal(detail.id, inquiryId); assert.equal(detail.status, 'OPEN'); assert.equal(config.roomId, fixture.id(data.rooms[0]));
        return { inquiryId, status: detail.status, roomId: config.roomId, processRestart: false, applicationRecreated: true };
    });
    await stopApplication();
    await step('DEP05 BSON snapshot restores every synthetic application store into distinct owned databases without altering sources', async () => {
        const client = mongoose.connection.getClient(); const registry = await client.db('tamar_management').collection('organizationRegistry').find({ recordKind: 'ENVIRONMENT' }).toArray();
        const names = ['tamar_users', 'tamar_management', ...registry.map(row => row.databaseName)];
        const backup = path.join(output, 'bson-backup'); fs.mkdirSync(backup);
        const restorePrefix = 'restore_' + crypto.randomBytes(6).toString('hex'); const results = [];
        for (const [index, source] of names.entries()) {
            const directory = path.join(backup, source); const original = await inventory(client.db(source), directory);
            const destination = restorePrefix + '_' + index; assert.ok(!names.includes(destination));
            assert.equal((await client.db(destination).listCollections().toArray()).length, 0);
            const metadata = mongoose.mongo.BSON.EJSON.parse(fs.readFileSync(path.join(directory, 'metadata.ejson'), 'utf8'));
            for (const collection of metadata) {
                await client.db(destination).createCollection(collection.name, collection.options);
                const bytes = fs.readFileSync(path.join(directory, collection.name + '.bson')); const documents = [];
                for (let offset = 0; offset < bytes.length;) {
                    const length = bytes.readInt32LE(offset); assert.ok(length >= 5 && offset + length <= bytes.length);
                    documents.push(mongoose.mongo.BSON.deserialize(bytes.subarray(offset, offset + length), { promoteValues: false })); offset += length;
                }
                if (documents.length) await client.db(destination).collection(collection.name).insertMany(documents);
                const indexes = collection.indexes.filter(row => row.name !== '_id_').map(({ v, ns, ...row }) => row);
                if (indexes.length) await client.db(destination).collection(collection.name).createIndexes(indexes);
            }
            const restored = await inventory(client.db(destination)); assertSame(original, restored); assertSame(original, await inventory(client.db(source)));
            results.push({ source, destination, collections: original.length, documents: original.reduce((sum, row) => sum + row.count, 0), metadataAndBsonHashMatch: true, sourceUnchanged: true });
        }
        fs.writeFileSync(path.join(backup, 'restore-receipt.json'), JSON.stringify(results, null, 2)); return results;
    });
}
main().catch(error => { report.error = { message: error.message, stack: error.stack }; console.error(error); process.exitCode = 1; })
    .finally(async () => { await browser?.close(); await stopApplication(); proxy?.closeAllConnections();
        if (proxy?.listening) await new Promise(resolve => proxy.close(resolve)); await mongoose.disconnect(); write(); });
