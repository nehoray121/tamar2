'use strict';
const fs = require('node:fs'), path = require('node:path'), net = require('node:net');
const { pathToFileURL } = require('node:url');
const assert = require('node:assert/strict');
const { chromium, expect } = require('@playwright/test');
const mongoose = require('../../tamar-server/node_modules/mongoose');
const { connectTestDatabase } = require('../../tamar-server/tests/helpers/testDatabase.js');
const fixture = require('./fixture.cjs');
const auth = require('../../tamar-server/tests/helpers/authFixture.js');
const AccessTokenVerifier = require('../../tamar-server/src/shared/auth/AccessTokenVerifier.js');
const { createLocalIdentityProvider } = require('../../tamar-server/scripts/local-auth/server.js');
const { createDevelopmentSubject } = require('../../tamar-server/scripts/local-auth/identity.js');
const root = path.resolve(__dirname, '../..'), output = process.env.TAMAR_ITZI_TEST_OUTPUT;
if (!output || !process.env.TAMAR_TEST_OWNERSHIP) throw Error('Owned isolated runner required');
const report = { kind: 'real local login UI, local JWT/JWKS provider, Express and Mongo', tests: [], authTraffic: [], apiTraffic: [], pageErrors: [],
    normalDatabaseTouched: false, organizationalSso: 'BLOCKED: no organizational IdP/client supplied', tokenBootstrap: false };
let provider, runtime, vite, browser, io, context, page, data, origin, currentToken, firstToken, firstSession;
const freePort = () => new Promise((resolve, reject) => { const server = net.createServer(); server.once('error', reject);
    server.listen(0, '127.0.0.1', () => { const port = server.address().port; server.close(() => resolve(port)); }); });
const write = () => fs.writeFileSync(path.join(output, 'local-auth-report.json'), JSON.stringify(report, null, 2));
async function step(name, work) { const start = Date.now();
    try { const evidence = await work(); report.tests.push({ name, status: 'PASS', evidence, elapsedMs: Date.now() - start }); console.log('PASS ' + name); }
    catch (error) { report.tests.push({ name, status: 'FAIL', message: error.message });
        if (page && !page.isClosed()) await page.screenshot({ path: path.join(output, 'local-auth-failure.png') }).catch(() => {}); throw error; }
    finally { write(); } }
async function state() { return page.evaluate(async () => { const { useSessionStore } = await import('/src/store/session.store.js'); const value = useSessionStore.getState();
    return { status: value.authStatus, userId: value.currentUser?.id, roomId: value.selectedRoom?.id || null,
        environmentId: value.selectedEnvironment?.id || null, role: value.currentUser?.role || null }; }); }
async function login(number) { await page.locator('input[name="local-development-personal-number"]').fill(number);
    await page.getByRole('button', { name: 'כניסה', exact: true }).click();
    await expect(page.getByRole('button', { name: 'איפוס התחברות מקומית', exact: true })).toBeVisible({ timeout: 30000 }); }
async function main() {
    await connectTestDatabase(); await auth.initializeAuthKeys();
    const webPort = await freePort(), identityPort = await freePort(); origin = `http://127.0.0.1:${webPort}`;
    const identityOrigin = `http://127.0.0.1:${identityPort}`;
    const localDirectory = path.join(output, 'private-local-sessions'); fs.mkdirSync(localDirectory);
    provider = await createLocalIdentityProvider({ source: { NODE_ENV: 'development', TAMAR_AUTH_MODE: 'local-personal-number',
        MONGODB_DATABASE: 'tamar_management', MONGODB_URI: process.env.TEST_MONGODB_URI, LOCALAPPDATA: localDirectory,
        LOCAL_AUTH_PORT: String(identityPort), LOCAL_AUTH_CLIENT_ORIGIN: origin, LOCAL_AUTH_ISSUER: identityOrigin + '/',
        LOCAL_AUTH_AUDIENCE: 'api://tamar-local-acceptance', LOCAL_AUTH_TOKEN_TTL_SECONDS: '60',
        SSO_PROVIDER_KEY: 'local-development', SSO_PERSONAL_NUMBER_PATTERN: '^(?:[0-9]{7}|[0-9]{9})$' } });
    await new Promise(resolve => provider.server.listen(identityPort, '127.0.0.1', resolve));
    const config = auth.createTestConfig(auth.createAuthConfig({ issuer: identityOrigin + '/', audience: provider.config.audience,
        jwksUri: identityOrigin + '/.well-known/jwks.json', providerKey: 'local-development', personalNumberPattern: /^(?:[0-9]{7}|[0-9]{9})$/u }));
    config.clientOrigins = [origin]; config.itzi = { enabled: false };
    const logger = { info() {}, warn() {}, error() {}, debug() {} };
    const services = require('../../tamar-server/src/infrastructure/bootstrap/createServiceContainer.js')({ config, logger });
    services.auth.accessTokenVerifier = new AccessTokenVerifier({ authConfig: config.auth });
    const server = require('../../tamar-server/src/app.js')({ config, logger, services }).listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    runtime = { config, services, server, logger, baseUrl: `http://127.0.0.1:${server.address().port}` };
    data = await fixture.createFixture(runtime);
    const User = require('../../tamar-server/src/modules/users/models/User.js');
    const Membership = require('../../tamar-server/src/modules/memberships/models/OrganizationMembership.js');
    for (const [name, personalNumber] of [['manager', '001234567'], ['ordinary', '009876543']]) {
        await User.updateOne({ _id: data.users[name].user._id }, { $set: { personalNumber,
            externalIdentity: { provider: 'local-development', subject: createDevelopmentSubject(personalNumber) } } });
        data.users[name].personalNumber = personalNumber;
    }
    const other = data.graphs[1];
    await Membership.updateMany({ userId: data.users.ordinary.user._id }, { $set: { systemId: other.system._id,
        environmentId: other.environment._id, subEnvironmentId: other.subEnvironment._id, roomId: other.rooms[0]._id, scopeId: other.rooms[0]._id } });
    io = require('../../tamar-server/src/infrastructure/socket/initializeSocket.js').initializeSocket({ httpServer: server, config, logger, services });
    const { createServer } = await import(pathToFileURL(path.join(root, 'tamar-front/node_modules/vite/dist/node/index.js')).href);
    const { default: react } = require('../../scripts/frontend-dependencies.cjs')('@vitejs/plugin-react');
    vite = await createServer({ configFile: false, root: path.join(root, 'tamar-front'), envFile: false, cacheDir: path.join(output, 'vite-cache'), plugins: [react()],
        define: { 'import.meta.env.VITE_TAMAR_LOCAL_PERSONAL_NUMBER_LOGIN': '"true"', 'import.meta.env.VITE_TAMAR_LOCAL_AUTH_URL': JSON.stringify(identityOrigin),
            'import.meta.env.VITE_API_BASE_URL': '""', 'import.meta.env.VITE_SOCKET_URL': '""' },
        server: { host: '127.0.0.1', port: webPort, strictPort: true, watch: { ignored: ['**/artifacts/**'] },
            proxy: { '/api': runtime.baseUrl, '/socket.io': { target: runtime.baseUrl, ws: true } } } });
    await vite.listen(); browser = await chromium.launch({ headless: true, channel: 'msedge' });
    context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'he-IL' }); page = await context.newPage();
    page.on('pageerror', error => report.pageErrors.push(error.message));
    page.on('response', async response => {
        const url = new URL(response.url());
        if (url.origin === identityOrigin) {
            report.authTraffic.push({ method: response.request().method(), path: url.pathname, status: response.status() });
            if (response.status() === 200 && ['/session/login', '/session/refresh'].includes(url.pathname)) {
                const body = await response.json().catch(() => null); if (body?.accessToken) currentToken = body.accessToken;
                if (!firstToken && url.pathname === '/session/login') { firstToken = body.accessToken; firstSession = body.sessionToken; }
            }
        } else if (url.pathname.startsWith('/api/')) report.apiTraffic.push({ method: response.request().method(), path: url.pathname, status: response.status() });
    });
    await step('AUTH01 real local login form validates input and resolves signed identity plus current room-manager membership', async () => {
        await page.goto(origin + '/?roomId=' + fixture.id(data.rooms[0]));
        await expect(page.getByRole('heading', { name: 'כניסה מקומית לתמר' })).toBeVisible();
        await page.locator('input[name="local-development-personal-number"]').fill('abc'); await page.getByRole('button', { name: 'כניסה', exact: true }).click();
        await expect(page.getByRole('alert')).toBeVisible(); assert.equal(report.authTraffic.some(row => row.path === '/session/login'), false);
        await login(data.users.manager.personalNumber); await expect(page.locator('.dashboard-page-v4b')).toBeVisible({ timeout: 30000 });
        await expect.poll(async () => (await state()).userId).toBe(data.users.manager.id);
        assert.equal((await state()).roomId, fixture.id(data.rooms[0]));
        await page.screenshot({ path: path.join(output, 'local-manager-login.png') });
        return { userId: data.users.manager.id, roomId: fixture.id(data.rooms[0]), actualLogin: true, injectedTokenProvider: false };
    });
    await step('AUTH02 full reload renews the real local session and retains the authorized identity and room', async () => {
        const count = report.authTraffic.filter(row => row.path === '/session/refresh' && row.status === 200).length;
        await page.reload(); await expect(page.locator('.dashboard-page-v4b')).toBeVisible({ timeout: 30000 });
        await expect.poll(async () => (await state()).userId).toBe(data.users.manager.id);
        assert.equal((await state()).roomId, fixture.id(data.rooms[0]));
        assert.ok(report.authTraffic.filter(row => row.path === '/session/refresh' && row.status === 200).length > count);
        return await state();
    });
    await step('AUTH03 visible local reset revokes refresh session, clears identity and room, and returns to the login UI', async () => {
        await page.getByRole('button', { name: 'איפוס התחברות מקומית', exact: true }).click();
        await expect(page.getByRole('heading', { name: 'כניסה מקומית לתמר' })).toBeVisible({ timeout: 15000 });
        const cleared = await state(); assert.ok(!cleared.userId); assert.equal(cleared.roomId, null); assert.equal(cleared.environmentId, null);
        assert.equal(await page.evaluate(() => localStorage.getItem('tamar:local-persistent-session:v1')), null);
        const refresh = await fetch(identityOrigin + '/session/refresh', { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify({ sessionToken: firstSession }) });
        assert.equal(refresh.status, 401); return { state: cleared, oldRefreshStatus: refresh.status };
    });
    await step('AUTH04 same browser logs in as another user without inheriting prior room or management authority', async () => {
        await login(data.users.ordinary.personalNumber); await expect.poll(async () => (await state()).userId).toBe(data.users.ordinary.id);
        await page.goto(origin + '/?roomId=' + fixture.id(other.rooms[0]));
        await expect(page.locator('.dashboard-page-v4b')).toBeVisible({ timeout: 30000 });
        const current = await state(); assert.equal(current.userId, data.users.ordinary.id); assert.equal(current.roomId, fixture.id(other.rooms[0]));
        const denied = await fixture.request(runtime, `/api/settings/rooms/${fixture.id(data.rooms[0])}`, { token: currentToken });
        assert.equal(denied.status, 404); assert.equal(denied.body.error.code, 'ROOM_NOT_FOUND');
        const ownSettingsPath = `/api/settings/rooms/${fixture.id(other.rooms[0])}`;
        const ownSettings = await fixture.request(runtime, ownSettingsPath, { token: currentToken });
        assert.equal(ownSettings.status, 200);
        const deniedWrite = await fixture.request(runtime, ownSettingsPath, { token: currentToken, method: 'PUT',
            headers: { 'If-Match': `"${ownSettings.data.version}"` }, body: { value: ownSettings.data.value } });
        assert.equal(deniedWrite.status, 403); assert.equal(deniedWrite.body.error.code, 'SETTINGS_UPDATE_FORBIDDEN');
        await expect(page.getByRole('button', { name: 'הגדרות מערכת', exact: true })).toHaveCount(0);
        await page.screenshot({ path: path.join(output, 'local-ordinary-after-switch.png') });
        return { state: current, foreignRoomStatus: denied.status, foreignRoomCode: denied.body.error.code,
            ownRoomReadStatus: ownSettings.status, ownRoomWriteStatus: deniedWrite.status };
    });
    await step('AUTH05 expired signed bearer is rejected while current local session refresh keeps the second user authenticated', async () => {
        const expiry = JSON.parse(Buffer.from(firstToken.split('.')[1], 'base64url')).exp * 1000;
        while (Date.now() <= expiry + 100) await new Promise(resolve => setTimeout(resolve, Math.min(10000, expiry + 150 - Date.now())));
        const expired = await fixture.request(runtime, '/api/auth/me', { token: firstToken }); assert.equal(expired.status, 401);
        await page.reload(); await expect(page.locator('.dashboard-page-v4b')).toBeVisible({ timeout: 30000 });
        await expect.poll(async () => (await state()).userId).toBe(data.users.ordinary.id);
        return { expiredBearerStatus: expired.status, renewedUserId: (await state()).userId, tokenLifetimeSeconds: 60 };
    });
    await step('AUTH06 a revoked persisted refresh handle returns the real login screen without protected stale content', async () => {
        const handle = await page.evaluate(() => localStorage.getItem('tamar:local-persistent-session:v1'));
        provider.sessions.delete(handle); await page.reload();
        await expect(page.getByRole('heading', { name: 'כניסה מקומית לתמר' })).toBeVisible({ timeout: 30000 });
        await expect(page.locator('.dashboard-page-v4b')).toHaveCount(0); assert.ok(!(await state()).userId);
        assert.equal(await page.evaluate(() => localStorage.getItem('tamar:local-persistent-session:v1')), null);
        await login(data.users.ordinary.personalNumber); await expect.poll(async () => (await state()).userId).toBe(data.users.ordinary.id);
        return { staleDataCleared: true, reloginSucceeded: true };
    });
    assert.deepEqual(report.pageErrors, []);
}
main().catch(error => { report.error = { message: error.message, stack: error.stack }; console.error(error); process.exitCode = 1; })
    .finally(async () => { await browser?.close(); await vite?.close(); if (io) await new Promise(resolve => io.close(resolve));
        if (runtime?.server.listening) await new Promise(resolve => runtime.server.close(resolve));
        if (provider?.server.listening) await new Promise(resolve => provider.server.close(resolve));
        await mongoose.disconnect(); write(); });
