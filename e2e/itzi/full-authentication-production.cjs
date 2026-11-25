'use strict';
const fs = require('node:fs'), path = require('node:path'), http = require('node:http'), https = require('node:https'), assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { startProductionBrowser } = require('./production-browser-runtime.cjs');
const { expect, id } = require('./acceptance-browser-runtime.cjs');
const output = process.env.TAMAR_ITZI_TEST_OUTPUT;
const report = { pageErrors: [], api: [] };
async function main() {
    const env = await startProductionBrowser({ configure: false, report, fixtureOptions: { legacyActorTokens: false, roomFields: 'none' } });
    let secure;
    try {
        const key = path.join(output, 'synthetic-loopback.key'), cert = path.join(output, 'synthetic-loopback.crt');
        execFileSync('C:/Program Files/Git/usr/bin/openssl.exe', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert, '-days', '1', '-subj', '/CN=127.0.0.1', '-addext', 'subjectAltName=IP:127.0.0.1'], { windowsHide: true, stdio: 'ignore' });
        secure = https.createServer({ key: fs.readFileSync(key), cert: fs.readFileSync(cert) }, (req, res) => {
            const target = new URL(req.url, req.url.startsWith('/api/') ? env.runtime.baseUrl : env.origin);
            const upstream = http.request(target, { method: req.method, headers: { ...req.headers, host: target.host } }, response => {
                res.writeHead(response.statusCode, response.headers); response.pipe(res);
            });
            upstream.on('error', () => { res.writeHead(502); res.end(); }); req.pipe(upstream);
        });
        await new Promise(resolve => secure.listen(0, '127.0.0.1', resolve));
        const origin = `https://127.0.0.1:${secure.address().port}`;
        env.runtime.config.clientOrigins.push(origin);
        const context = await env.browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1440, height: 1000 } });
        await context.addInitScript(number => {
            const ctx = { load() {}, executeQueryAsync(success) { queueMicrotask(success); }, get_url: () => 'https://synthetic-sp.invalid/' };
            window.SP = { ClientContext: { get_current: () => ctx }, UserProfiles: { PeopleManager: function () {
                this.getMyProperties = () => ({ get_userProfileProperties: () => ({ UserName: number, USER_ID: 'different-display-account' }) });
            } } };
        }, env.fixture.users.ordinary.personalNumber);
        await context.route('https://tamar-fixture.invalid/**', async route => {
            const req = route.request(), url = new URL(req.url());
            const data = req.postDataBuffer();
            const response = await context.request.fetch(origin + url.pathname + url.search, { method: req.method(), headers: await req.allHeaders(), ...(data === null ? {} : { data }), ignoreHTTPSErrors: true });
            report.api.push({ path: url.pathname, method: req.method(), status: response.status(), tlsProxy: true });
            await route.fulfill({ response });
        });
        const page = await context.newPage();
        page.on('pageerror', error => report.pageErrors.push(error.message));
        const main = await page.goto(`${origin}/#/dashboard?roomId=${id(env.fixture.rooms[0])}`);
        assert.equal(main.status(), 200);
        report.tls = await main.securityDetails();
        assert.ok(report.tls?.protocol.startsWith('TLS'));
        await expect(page.locator('.dashboard-page-v4b')).toBeVisible({ timeout: 30000 });
        assert.equal(await page.locator('[name="local-development-personal-number"]').count(), 0);
        await page.screenshot({ path: path.join(output, 'production-https-dashboard.png') });
        await page.locator('[data-learning-anchor="nav-new_complaint"]').click();
        const fields = require('../../tamar-server/tests/helpers/ticketCustomerFields.js')();
        for (const name of ['customerId', 'phone', 'customerName']) await page.locator(`[data-inquiry-system-field="${name}"] input`).fill(fields[name]);
        await page.locator('[data-learning-anchor="form-description"]').fill('Synthetic production HTTPS publication');
        const [published] = await Promise.all([
            page.waitForResponse(response => new URL(response.url()).pathname === '/api/tickets' && response.request().method() === 'POST'),
            page.getByRole('button', { name: 'פרסם פנייה', exact: true }).click()
        ]);
        assert.equal(published.status(), 201);
        assert.equal((await published.json()).data.creator.id, env.fixture.users.ordinary.id);
        await page.screenshot({ path: path.join(output, 'production-https-published.png') });
        assert.deepEqual(report.pageErrors, []);
        report.receipt = env.receipt;
        const assets = fs.readdirSync(path.join(env.buildRoot, 'dist/assets'));
        assert.equal(assets.some(name => /localDevelopmentAuth|LocalDevelopmentAuthUi/.test(name)), false);
        report.passed = true;
        await context.close();
    } finally {
        if (secure) await new Promise(resolve => { secure.close(resolve); secure.closeAllConnections(); });
        await env.close();
    }
}
main().catch(error => { report.error = error.stack; process.exitCode = 1; console.error(error); })
    .finally(() => fs.writeFileSync(path.join(output, 'full-auth-production.json'), JSON.stringify(report, null, 2)));
