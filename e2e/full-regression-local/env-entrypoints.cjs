const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const net = require('node:net');
const { spawn, spawnSync } = require('node:child_process');
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const cwd = process.cwd();
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'tamar-auth-env-check-'));
let browser;
const children = [];
process.once('exit', () => { for (const child of children) if (child.exitCode === null) child.kill(); });

function stage(name, files) {
    const destination = path.join(scratch, name);
    fs.mkdirSync(destination);
    for (const file of files) fs.cpSync(path.join(cwd, name, file), path.join(destination, file), { recursive: true });
    fs.symlinkSync(path.join(cwd, name, 'node_modules'), path.join(destination, 'node_modules'), 'junction');
    return destination;
}
function port() {
    return new Promise(resolve => {
        const server = net.createServer();
        server.listen(0, '127.0.0.1', () => {
            const value = server.address().port;
            server.close(() => resolve(value));
        });
    });
}
function run(script, args, work, env) {
    const result = spawnSync(process.execPath, [script, ...args], { cwd: work, env, encoding: 'utf8', windowsHide: true, timeout: 60000 });
    if (result.error) throw result.error;
    return result;
}
function start(script, args, work, env) {
    const processHandle = spawn(process.execPath, [script, ...args], { cwd: work, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    children.push(processHandle);
    processHandle.stdout.pipe(process.stdout);
    processHandle.stderr.pipe(process.stderr);
    return processHandle;
}
async function ready(url, child) {
    for (let attempt = 0; attempt < 90; attempt++) {
        if (child.exitCode !== null) throw Error('Process exited before ready');
        try {
            const response = await fetch(url);
            if (response.ok) return;
        } catch {}
        await new Promise(resolve => setTimeout(resolve, 500));
    }
    throw Error('Readiness timed out');
}
async function main() {
    const root = stage('tamar-server', ['src', 'scripts', 'package.json']);
    const front = stage('tamar-front', ['src', 'scripts', 'package.json', 'vite.config.js', 'postcss.config.cjs', 'tailwind.config.cjs', 'index.html']);
    const synthetic = { ...process.env };
    for (const key of Object.keys(synthetic)) if (key.startsWith('VITE_')) delete synthetic[key];
    const serverEntry = path.join(root, 'src/server.js');
    const backendPort = await port();
    const frontPort = await port();
    const frontendOrigin = 'http://127.0.0.1:' + frontPort;
    const backendOrigin = 'http://127.0.0.1:' + backendPort;
    assert.ok(synthetic.TAMAR_TEST_OWNERSHIP && synthetic.TEST_MONGODB_URI);
    const base = ['NODE_ENV=test', 'PORT=' + backendPort, 'CLIENT_ORIGINS=' + frontendOrigin, 'LOG_LEVEL=error',
        'MONGODB_URI=' + synthetic.TEST_MONGODB_URI, 'MONGODB_DATABASE=tamar_management', 'AUTH_MODE=personal_number',
        'IDENTITY_SIGNING_KEY=synthetic-config-check-signing-value', 'TAMAR_SLA_WORKER_MODE=external'];
    const file = path.join(root, '.env');
    fs.writeFileSync(file, base.join('\n') + '\n');
    fs.writeFileSync(path.join(root, '.env.local'), 'PORT=2\n');
    const probe = ['-e', 'require(process.argv[1]).loadEnvironment()', path.join(root, 'src/config/env.js')];
    const extra = run(probe[0], probe.slice(1), scratch, synthetic);
    assert.notEqual(extra.status, 0);
    assert.match(extra.stderr + extra.stdout, /Only tamar-server\/\.env is active/);
    fs.unlinkSync(path.join(root, '.env.local'));
    fs.writeFileSync(file, base.filter(line => !line.startsWith('AUTH_MODE=')).join('\n') + '\n');
    const missing = run(probe[0], probe.slice(1), scratch, synthetic);
    assert.notEqual(missing.status, 0);
    assert.match(missing.stderr + missing.stdout, /Missing required environment variable: AUTH_MODE/);
    fs.writeFileSync(file, base.join('\n') + '\n');
    const localServer = start(serverEntry, [], scratch, { ...synthetic, PORT: '1' });
    await ready(backendOrigin + '/api/health/ready', localServer);
    console.log('PASS server starts with only .env from a different cwd and ignores conflicting inherited PORT');
    fs.writeFileSync(path.join(front, '.env'), 'VITE_TAMAR_LOGIN_MODE=LOCAL\nVITE_API_BASE_URL=' + backendOrigin + '\n');
    const vite = path.join(front, 'node_modules/vite/bin/vite.js');
    const dev = start(vite, ['--host', '127.0.0.1', '--port', String(frontPort), '--strictPort'], front, { ...synthetic, NODE_ENV: 'development' });
    await ready(frontendOrigin, dev);
    browser = await chromium.launch({ executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true });
    const local = await browser.newPage();
    await local.goto(frontendOrigin);
    await local.getByRole('heading', { name: 'כניסה מקומית לתמר' }).waitFor();
    await local.locator('input[name="local-development-personal-number"]').fill('000000000001');
    const outcome = local.waitForResponse(response => response.url().endsWith('/api/auth/me'));
    await local.getByRole('button', { name: 'כניסה', exact: true }).click();
    assert.equal((await outcome).status(), 200);
    await local.getByText(/לא נמצא משתמש תואם בתמר/).waitFor();
    assert.deepEqual(fs.readdirSync(front).filter(name => name.startsWith('.env')), ['.env']);
    assert.deepEqual(fs.readdirSync(root).filter(name => name.startsWith('.env')), ['.env']);
    console.log('PASS LOCAL browser submits a long exact identifier and displays account denial');
    const localBuild = run(path.join(front, 'scripts/build-production.mjs'), [], front, synthetic);
    assert.notEqual(localBuild.status, 0);
    assert.match(localBuild.stderr + localBuild.stdout, /LOCAL is development-only|VITE_TAMAR_LOGIN_MODE=PROD/);
    console.log('PASS a release build rejects LOCAL settings');
    dev.kill();
    localServer.kill();

    const productionApiPort = await port();
    const prod = base.map(line => line.startsWith('NODE_ENV=') ? 'NODE_ENV=production'
        : line.startsWith('PORT=') ? 'PORT=' + productionApiPort
            : line.startsWith('CLIENT_ORIGINS=') ? 'CLIENT_ORIGINS=https://sharepoint.example.invalid' : line);
    fs.writeFileSync(file, prod.join('\n') + '\n');
    const refused = run(probe[0], probe.slice(1), scratch, synthetic);
    assert.notEqual(refused.status, 0);
    assert.match(refused.stdout + refused.stderr, /not permitted when NODE_ENV=production/);
    const sharePointMode = prod.map(line => line.startsWith('AUTH_MODE=') ? 'AUTH_MODE=sharepoint' : line);
    fs.writeFileSync(file, sharePointMode.join('\n') + '\n');
    const productionConfig = run(probe[0], probe.slice(1), scratch, { ...synthetic, NODE_ENV: 'development', AUTH_MODE: 'personal_number' });
    assert.equal(productionConfig.status, 0, productionConfig.stdout + productionConfig.stderr);
    console.log('PASS PROD SharePoint configuration starts without SharePoint token settings and rejects the LOCAL authentication mode');
    const prodServer = start(serverEntry, [], scratch, synthetic);
    await ready('http://127.0.0.1:' + productionApiPort + '/api/health/ready', prodServer);
    console.log('PASS direct PROD server starts against the owned synthetic database');
    const denied = await fetch('http://127.0.0.1:' + productionApiPort + '/api/auth/me', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ personalNumber: '000001234567890' })
    });
    assert.equal(denied.status, 401);
    assert.equal((await denied.json()).error.code, 'AUTHENTICATION_REQUIRED');
    console.log('PASS a direct PROD authentication request without verified identity is refused');

    fs.writeFileSync(path.join(front, '.env'), 'VITE_TAMAR_LOGIN_MODE=PROD\nVITE_API_BASE_URL=https://tamar-api.example.invalid\n');
    const build = run(path.join(front, 'scripts/build-production.mjs'), [], front, synthetic);
    process.stdout.write(build.stdout || '');
    process.stderr.write(build.stderr || '');
    assert.equal(build.status, 0);
    assert.deepEqual(fs.readdirSync(front).filter(name => name.startsWith('.env')), ['.env']);
    assert.deepEqual(fs.readdirSync(root).filter(name => name.startsWith('.env')), ['.env']);
    const assets = fs.readdirSync(path.join(front, 'dist/assets')).filter(name => name.endsWith('.js'));
    const javascript = assets.map(name => fs.readFileSync(path.join(front, 'dist/assets', name), 'utf8')).join('\n');
    assert.equal(/כניסה מקומית לתמר|VITE_UNAPPROVED/.test(javascript), false);
    assert.ok(assets.every(name => !/localDevelopmentAuth/i.test(name)));
    const prodPort = await port();
    const prodOrigin = 'http://127.0.0.1:' + prodPort;
    const preview = start(vite, ['preview', '--host', '127.0.0.1', '--port', String(prodPort), '--strictPort'], front, synthetic);
    await ready(prodOrigin, preview);
    const page = await browser.newPage();
    let authRequests = 0;
    page.on('request', request => { if (request.url().includes('/api/auth/')) authRequests++; });
    await page.goto(prodOrigin);
    await page.getByText(/לא התקבל פרופיל משתמש מ־SharePoint/).waitFor();
    await page.reload();
    await page.getByText(/לא התקבל פרופיל משתמש מ־SharePoint/).waitFor();
    assert.equal(authRequests, 0);
    assert.equal(await page.locator('input[type="password"], input[name="local-development-personal-number"]').count(), 0);
    console.log('PASS PROD build and browser reload fail closed with the actual SharePoint TODO');

    fs.writeFileSync(path.join(front, 'src/features/auth/sharepoint/sharePointCurrentUser.js'),
        "export async function getSharePointCurrentUser() { return { personalNumber: '000001234567890', displayName: 'Synthetic', email: 'synthetic@example.invalid' }; }\n");
    const verifyPort = await port();
    const verifyOrigin = 'http://127.0.0.1:' + verifyPort;
    const viteWithMock = start(vite, ['--host', '127.0.0.1', '--port', String(verifyPort), '--strictPort'], front, { ...synthetic, NODE_ENV: 'development' });
    await ready(verifyOrigin, viteWithMock);
    const verifyPage = await browser.newPage();
    const observations = [];
    await verifyPage.route('https://tamar-api.example.invalid/api/auth/me', async route => {
        const request = route.request();
        observations.push({ body: request.postDataJSON(), headers: request.headers() });
        await route.fulfill({ status: 401, contentType: 'application/json',
            body: JSON.stringify({ success: false, error: { code: 'AUTHENTICATION_REQUIRED' } }) });
    });
    await verifyPage.goto(verifyOrigin);
    await verifyPage.getByText(/לא קיבל הוכחת זהות ארגונית/).waitFor();
    await verifyPage.reload();
    await verifyPage.getByText(/לא קיבל הוכחת זהות ארגונית/).waitFor();
    assert.equal(observations.length, 2);
    for (const observed of observations) {
        assert.deepEqual(observed.body, { personalNumber: '000001234567890' });
        assert.equal(observed.headers.authorization, undefined);
        assert.equal(observed.headers['x-tamar-personal-number'], undefined);
    }
    console.log('PASS PROD with a mocked long SharePoint number sends only the number and displays server denial on reload');
}
main().catch(error => { console.error(error); process.exitCode = 1; }).finally(async () => {
    await browser?.close();
    for (const child of children) if (child.exitCode === null) child.kill();
});
