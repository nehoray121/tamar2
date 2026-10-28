'use strict';
const fs = require('node:fs'), path = require('node:path'), net = require('node:net');
const { pathToFileURL } = require('node:url');
const { chromium, expect } = require('@playwright/test');
const { connectTestDatabase, dropAndDisconnectTestDatabase } = require('../../tamar-server/tests/helpers/testDatabase.js');
const { application, createFixture, request, id } = require('./fixture.cjs');
const Environment = require('../../tamar-server/src/modules/organization/models/Environment.js');
const root = path.resolve(__dirname, '../..'), output = process.env.TAMAR_ITZI_TEST_OUTPUT;
if (!output || !process.env.TAMAR_TEST_OWNERSHIP) throw Error('Run through run-isolated.cjs only');
const report = { kind: 'real OU browser + HTTP + owned Mongo', tests: [], screenshots: [], apiResponses: [], pageErrors: [], failedRequests: [] };
let runtime, fixture, browser, vite, io, origin, context, page, activeCase = '', created;
const ok = response => { expect([200, 201], JSON.stringify(response.body)).toContain(response.status); return response.data || response.body; };
const record = (name, value) => fs.writeFileSync(path.join(output, name), JSON.stringify(value, null, 2));
const save = () => record('ou-browser-report.json', report);
const freePort = () => new Promise(resolve => { const server = net.createServer(); server.listen(0, '127.0.0.1', () => { const port = server.address().port; server.close(() => resolve(port)); }); });
async function screenshot(name) { const file = path.join(output, name + '.png'); await page.screenshot({ path: file }); report.screenshots.push(file); save(); }
async function organization() {
  await expect(page.locator('.dashboard-page-v4b').or(page.getByRole('heading', { name: 'מרכז שליטה מערכתי', exact: true }))).toBeVisible({ timeout: 30000 });
  await page.evaluate(async () => { const { useSessionStore } = await import('/src/store/session.store.js'); useSessionStore.getState().navigate('super_admin'); });
  await page.getByRole('button', { name: 'מבנה ארגוני', exact: true }).click();
  await expect(page.getByTestId('super-admin-create-environment')).toBeVisible();
}
async function selectEnvironment(name) { await page.getByRole('button').filter({ hasText: name }).first().click(); await expect(page.getByTestId('environment-ou-input')).toBeVisible(); }
async function run(name, task) {
  activeCase = name; const started = Date.now();
  try { await task(); report.tests.push({ name, status: 'PASS', elapsedMs: Date.now() - started }); console.log('PASS ' + name); }
  catch (error) { report.tests.push({ name, status: 'FAIL', error: error.stack, elapsedMs: Date.now() - started }); console.error('FAIL ' + name + ': ' + error.message);
    await screenshot('failure-' + report.tests.length).catch(() => {}); fs.writeFileSync(path.join(output, 'failure-' + report.tests.length + '.txt'), await page.locator('body').ariaSnapshot().catch(() => '')); }
  save();
}
const waitApi = (pathname, method) => page.waitForResponse(response => new URL(response.url()).pathname === pathname && response.request().method() === method);
async function beginCreate(name) {
  await page.getByTestId('super-admin-create-environment').click();
  await expect(page.getByTestId('organization-create-ou')).toBeVisible();
  await page.getByTestId('organization-create-name').fill(name);
  await page.getByLabel('דומיין דואר ברירת מחדל').selectOption('IAF.idf.il');
}
async function main() {
  await connectTestDatabase(); runtime = await application(); fixture = await createFixture(runtime);
  const port = await freePort(); origin = `http://127.0.0.1:${port}`; runtime.config.clientOrigins.push(origin);
  io = require('../../tamar-server/src/infrastructure/socket/initializeSocket.js').initializeSocket({ httpServer: runtime.server, config: runtime.config, logger: runtime.logger, services: runtime.services });
  for (const publisher of [runtime.services.realtimePublisher, runtime.services.organizationRealtimePublisher, ...Object.entries(runtime.services.tickets).filter(([key]) => /realtimePublisher$/i.test(key)).map(([, value]) => value)]) publisher?.setIo?.(io);
  const { createServer } = await import(pathToFileURL(path.join(root, 'tamar-front/node_modules/vite/dist/node/index.js')).href);
  const { default: react } = require('../../scripts/frontend-dependencies.cjs')('@vitejs/plugin-react');
  vite = await createServer({ configFile: false, root: path.join(root, 'tamar-front'), envFile: false, cacheDir: path.join(output, 'vite-cache'), plugins: [react()],
    define: { 'import.meta.env.VITE_TAMAR_LOCAL_PERSONAL_NUMBER_LOGIN': '"false"', 'import.meta.env.VITE_API_BASE_URL': '""', 'import.meta.env.VITE_SOCKET_URL': '""' },
    server: { host: '127.0.0.1', port, strictPort: true, watch: { ignored: ['**/artifacts/**', '**/tamar-server/**'] }, proxy: { '/api': runtime.baseUrl, '/socket.io': { target: runtime.baseUrl, ws: true } } } });
  await vite.listen(); browser = await chromium.launch({ headless: true, channel: 'msedge' }); report.browserVersion = browser.version(); report.origin = origin;
  context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: 'he-IL' });
  await context.addInitScript(token => { window.__TAMAR_AUTH__ = { getAccessToken: async () => token }; localStorage.setItem('tamar-theme-preference', 'light'); }, fixture.users.super.token);
  const fonts = path.join(root, 'e2e/responsive-viewport/font-assets');
  if (fs.existsSync(path.join(fonts, 'fonts.css'))) {
    await context.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: fs.readFileSync(path.join(fonts, 'fonts.css'), 'utf8').replaceAll('/__responsive-fonts/', origin + '/__responsive-fonts/') }));
    await context.route('**/__responsive-fonts/*.woff2', route => route.fulfill({ contentType: 'font/woff2', path: path.join(fonts, path.basename(new URL(route.request().url()).pathname)) }));
  }
  page = await context.newPage(); page.setDefaultTimeout(18000);
  page.on('pageerror', error => report.pageErrors.push(error.message));
  page.on('requestfailed', req => report.failedRequests.push({ path: new URL(req.url()).pathname, reason: req.failure()?.errorText, test: activeCase }));
  page.on('response', async response => {
    const pathname = new URL(response.url()).pathname;
    if (pathname.startsWith('/api/')) {
      const item = { path: pathname, method: response.request().method(), status: response.status(), test: activeCase };
      if ((pathname.endsWith('/ou') || pathname.endsWith('/environments')) && ['PUT', 'POST'].includes(item.method)) { item.requestBody = response.request().postDataJSON(); item.responseBody = await response.json().catch(() => null); }
      report.apiResponses.push(item);
    }
  });
  await page.goto(origin + '/?roomId=' + id(fixture.rooms[0]), { waitUntil: 'domcontentloaded', timeout: 60000 }); await organization();
  const createPath = `/api/systems/${id(fixture.system)}/environments`, duplicateOu = (await Environment.findById(id(fixture.environment)).lean()).ou;
  const environmentName = 'סביבת OU סינתטית ייעודית';

  await run('OU UI01 create requires an ASCII digit string and preserves invalid input without issuing a mutation', async () => {
    await beginCreate(environmentName); const input = page.getByTestId('organization-create-ou');
    await expect(input).toHaveAttribute('type', 'text'); await expect(input).toHaveAttribute('inputmode', 'numeric');
    const before = report.apiResponses.filter(item => item.path === createPath && item.method === 'POST').length;
    for (const value of ['', ' 12', '1 2', '１２', '١٢', '-2', '1.2']) {
      await input.fill(value); await page.getByTestId('organization-create-submit').click();
      await expect(page.getByRole('alert').filter({ hasText: '1–10' })).toBeVisible(); await expect(input).toHaveValue(value);
    }
    expect(report.apiResponses.filter(item => item.path === createPath && item.method === 'POST').length).toBe(before);
    await screenshot('ou-create-validation');
  });

  await run('OU UI02 duplicate create is rejected by the real API; a 10-digit leading-zero OU is created and shown', async () => {
    if (!await page.getByTestId('organization-create-ou').count()) await beginCreate(environmentName);
    const input = page.getByTestId('organization-create-ou'); await input.fill(duplicateOu);
    let pending = waitApi(createPath, 'POST'); await page.getByTestId('organization-create-submit').click(); let response = await pending;
    expect(response.status()).toBe(409); expect((await response.json()).error.code).toBe('ENVIRONMENT_OU_CONFLICT');
    await expect(page.locator('aside').filter({ has: input }).getByRole('alert')).toHaveText('ה־OU הזה כבר משויך לסביבה אחרת. יש להזין OU אחר.'); await expect(input).toHaveValue(duplicateOu); await screenshot('ou-create-duplicate');
    await input.fill('0000055555'); pending = waitApi(createPath, 'POST'); await page.getByTestId('organization-create-submit').click(); response = await pending;
    expect(response.status()).toBe(201); created = (await response.json()).data; expect(created.ou).toBe('0000055555');
    await expect(page.getByTestId('organization-create-ou')).toHaveCount(0); await selectEnvironment(environmentName);
    await expect(page.getByTestId('environment-ou-input')).toHaveValue('0000055555');
    const stored = await Environment.findById(created.id).lean(); expect(stored.ou).toBe('0000055555'); expect(stored.name).toBe(environmentName);
    record('ou-browser-created.json', { requestBody: response.request().postDataJSON(), created, stored }); await screenshot('ou-created-leading-zeros');
  });

  await run('OU UI03 edit rejects invalid and duplicate OU, saves an independent value, and survives browser refresh without identity/name change', async () => {
    expect(created, 'previous UI create must exist').toBeTruthy(); await selectEnvironment(environmentName);
    const before = await Environment.findById(created.id).lean(), input = page.getByTestId('environment-ou-input'), button = page.getByTestId('environment-ou-save'), editPath = `/api/environments/${created.id}/ou`;
    await input.fill(' 42'); await button.click(); await expect(page.getByRole('alert').filter({ hasText: '1–10' })).toBeVisible(); await expect(input).toHaveValue(' 42');
    await input.fill(duplicateOu); let pending = waitApi(editPath, 'PUT'); await button.click(); let response = await pending;
    expect(response.status()).toBe(409); expect((await response.json()).error.code).toBe('ENVIRONMENT_OU_CONFLICT');
    await expect(page.getByTestId('environment-ou-settings').getByRole('alert')).toContainText('ה־OU הזה כבר משויך לסביבה אחרת. יש להזין OU אחר.'); await expect(input).toHaveValue(duplicateOu); await screenshot('ou-edit-duplicate');
    await input.fill('0000044444'); pending = waitApi(editPath, 'PUT'); await button.click(); response = await pending;
    expect(response.status()).toBe(200); expect((await response.json()).data.ou).toBe('0000044444');
    await expect(input).toHaveValue('0000044444'); await screenshot('ou-edited');
    await page.reload(); await organization(); await selectEnvironment(environmentName); await expect(page.getByTestId('environment-ou-input')).toHaveValue('0000044444');
    const after = await Environment.findById(created.id).lean(); expect(String(after._id)).toBe(String(before._id)); expect(after.name).toBe(before.name); expect(after.key).toBe(before.key); expect(after.databaseName).toBe(before.databaseName); expect(after.ou).toBe('0000044444');
    const api = ok(await request(runtime, editPath, { token: fixture.users.super.token })); expect(api.environmentId).toBe(created.id); expect(api.ou).toBe('0000044444');
    record('ou-browser-edit-refresh.json', { before, after, api, normalDatabaseTouched: false }); await screenshot('ou-edited-after-refresh');
  });
  await run('OU UI04 legacy environment without OU stays unassigned when opened and refreshed', async () => {
    if (await page.getByTestId('organization-create-ou').count()) await page.getByRole('button', { name: 'סגור חלונית', exact: true }).click();
    const environment = fixture.graphs[1].environment;
    // Explicit owned legacy fixture; the public API never removes OU.
    const collection = require('../../tamar-server/src/infrastructure/database/modelFactory.js').connectionFor('management').collection('organizationRegistry');
    await collection.updateOne({ _id: environment._id, recordKind: 'ENVIRONMENT' }, { $unset: { ou: '' } });
    const editPath = `/api/environments/${id(environment)}/ou`, priorWrites = report.apiResponses.filter(item => item.path === editPath && item.method === 'PUT').length;
    await selectEnvironment(environment.name);
    let input = page.getByTestId('environment-ou-input'); await expect(input).toHaveValue(''); await expect(input).toHaveAttribute('placeholder', 'טרם הוגדר');
    await expect(page.getByTestId('environment-ou-save')).toBeDisabled();
    await page.reload(); await organization(); await selectEnvironment(environment.name);
    input = page.getByTestId('environment-ou-input'); await expect(input).toHaveValue(''); await expect(page.getByTestId('environment-ou-save')).toBeDisabled();
    expect(report.apiResponses.filter(item => item.path === editPath && item.method === 'PUT').length).toBe(priorWrites);
    const stored = await collection.findOne({ _id: environment._id }); expect(Object.hasOwn(stored, 'ou')).toBe(false);
    record('ou-browser-legacy-unassigned.json', { fixtureMethod: 'native unset of OU in second owned synthetic environment only', environmentId: id(environment), noAutomaticMutation: true, stored });
    await screenshot('ou-legacy-remains-unassigned');
  });
  report.pass = report.tests.filter(item => item.status === 'PASS').length; report.fail = report.tests.length - report.pass; report.complete = true;
  if (report.fail || report.pageErrors.length || report.apiResponses.some(item => item.status >= 500)) process.exitCode = 1;
}
main().catch(error => { report.fatal = error.stack; console.error(error); process.exitCode = 1; }).finally(async () => {
  save(); await browser?.close(); await vite?.close();
  if (io) await new Promise(resolve => io.close(resolve)); else if (runtime?.server?.listening) await new Promise(resolve => runtime.server.close(resolve));
  await dropAndDisconnectTestDatabase();
});
