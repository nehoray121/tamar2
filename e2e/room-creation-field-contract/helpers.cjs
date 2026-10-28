const fs = require('node:fs');
const path = require('node:path');
const mongoose = require('../../tamar-server/node_modules/mongoose');
const { test: base, expect } = require('@playwright/test');
const audit = JSON.parse(fs.readFileSync(process.env.TAMAR_E2E_RUN_POINTER || path.join(__dirname, 'active-run.json')));
// Discovery metadata is valid only for Playwright --list; execution retains ownership checks.
const enumerating = process.env.TAMAR_E2E_ENUMERATE === '1' && process.argv.includes('--list');
const runtime = enumerating ? { runId: audit.runId, ids: { users: {} } } : JSON.parse(fs.readFileSync(path.join(audit.output, 'private/runtime.json')));
function ownership() {
  if (enumerating) return;
  if (process.env.TAMAR_FULL_ACCEPTANCE === '1') return require('../full-system-acceptance/ownership.cjs')(audit, runtime);
  const owner = JSON.parse(fs.readFileSync(path.join(runtime.temporary, 'owner.json')));
  if (owner.runId !== audit.runId || owner.pid !== runtime.pid || runtime.runId !== audit.runId || runtime.origin !== 'http://127.0.0.1:38916' || !runtime.uri.startsWith('mongodb://127.0.0.1:38913/?replicaSet=roomfields_')) throw Error('Unsafe room-field runtime');
}
ownership();
const scrub = value => String(value).replace(/Bearer\s+\S+/gi, 'Bearer [REDACTED]').replace(/eyJ[\w-]+\.[\w-]+\.[\w-]+/g, '[REDACTED_TOKEN]').replace(/\b\d{7,10}\b/g, '[SYNTHETIC_IDENTIFIER]');
function safe(value) {
  if (value === null || value === undefined) return value;
  if (Array.isArray(value)) return value.map(safe);
  if (typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key,item]) => [key, /personalNumber|token|hash|cookie|secret|externalIdentity/i.test(key) ? '[REDACTED]' : safe(item)]));
  return typeof value === 'string' ? scrub(value) : value;
}
function record(name, value) {
  fs.mkdirSync(path.join(audit.output, 'assertions'), { recursive: true });
  const safeValue = safe({ recordedAt: new Date().toISOString(), ...value });
  if (process.env.TAMAR_FULL_ACCEPTANCE === '1') return require('../system-e2e-remediation/helpers.cjs').record(name, safeValue);
  fs.writeFileSync(path.join(audit.output, 'assertions', `${name.replace(/[^a-zA-Z0-9_.-]/g, '_')}.json`), JSON.stringify(safeValue, null, 2));
}
async function shot(page, name) {
  fs.mkdirSync(path.join(audit.output, 'screenshots'), { recursive: true });
  await page.screenshot({ path: path.join(audit.output, 'screenshots', `${name}.png`), mask: [page.locator('input[name="personalNumber"],input[name="local-development-personal-number"]'), page.getByRole('textbox', { name: /^מספר אישי/ })], timeout: 15000 });
}
const test = (process.env.TAMAR_FULL_ACCEPTANCE === '1' ? require('../system-e2e-remediation/helpers.cjs').test : base).extend({ page: async ({ page }, use, info) => {
  const requests = [], errors = [];
  page.on('response', response => { const url = new URL(response.url()); if (url.pathname.startsWith('/api/users')) requests.push({ method: response.request().method(), path: url.pathname, status: response.status() }); });
  page.on('pageerror', error => errors.push(scrub(error.message)));
  await use(page);
  record(`${info.title}-${Date.now()}`, { status: info.status, requests, browserErrors: errors });
  if (info.status !== info.expectedStatus) { await shot(page, `failure-${Date.now()}`).catch(() => {}); record(`dom-${Date.now()}`, { dom: await page.locator('body').ariaSnapshot().catch(() => 'unavailable') }); }
} });
async function waitForOrganizationEntry(page) {
  const dialog = page.getByRole('dialog', { name: 'בחירת סביבה', exact: true });
  const destination = page.getByRole('heading', { name: /^(בחירת תת־סביבה|בחירת חדר|דשבורד|בקשת גישה לחדר|ניהול בקשות גישה|מרכז שליטה מערכתי|ניהול משתמשי הסביבה)$/ });
  // The authenticated shell renders these only after the complete organization load.
  // Waiting for absence of a spinner can finish before that shell has mounted.
  await expect(dialog.or(destination).first()).toBeVisible();
  if (await dialog.isVisible()) {
    await dialog.getByRole('button', { name: /^Environment E1 / }).click();
    await dialog.getByRole('button', { name: 'אשר מעבר', exact: true }).click();
    await expect(dialog).toHaveCount(0);
  }
  await expect(destination.first()).toBeVisible();
  await expect(page.getByTestId('organization-context-loading')).toHaveCount(0);
  await expect(page.getByText('טוען מבנה ארגוני…', { exact: true })).toHaveCount(0);
}
async function login(page, number = '990000005') {
  await page.goto(runtime.origin);
  const input = page.locator('input[name="local-development-personal-number"]'); await expect(input).toBeVisible(); await input.fill(number);
  const response = page.waitForResponse(r => new URL(r.url()).pathname === '/api/auth/me' && r.ok());
  await page.locator('form button[type="submit"]').click(); await response; await expect(input).toHaveCount(0);
  await waitForOrganizationEntry(page);
}
async function openUsers(page) {
  await waitForOrganizationEntry(page);
  const management = page.getByRole('heading', { name: 'ניהול משתמשי הסביבה', exact: true });
  const menu = page.getByRole('button', { name: 'פתיחת תפריט ניווט', exact: true });
  if (await page.getByRole('heading', { name: 'מרכז שליטה מערכתי', exact: true }).isVisible()) {
    if (await menu.isVisible()) await menu.click();
    await page.getByRole('button', { name: 'חזור לסביבה', exact: true }).click();
    await waitForOrganizationEntry(page);
  }
  if (await page.getByRole('heading', { name: 'דשבורד', exact: true }).isVisible()) {
    if (await menu.isVisible()) await menu.click();
    await page.getByRole('button', { name: 'חזרה לבחירת חדרים', exact: true }).click();
    await waitForOrganizationEntry(page);
  }
  const sub = page.locator('article').filter({ has: page.getByRole('heading', { name: 'SubEnvironment SE1', exact: true }) });
  const users = page.getByRole('button', { name: 'משתמשים', exact: true });
  await expect(sub.or(users).or(management).first()).toBeVisible();
  if (await sub.isVisible()) await sub.getByTestId('organization-entity-open').click();
  if (!(await management.isVisible())) await users.click();
  await expect(management).toBeVisible();
  await expect(page.getByText('טוען משתמשים ממסד הנתונים…', { exact: true })).toHaveCount(0);
}
async function api(page, url, method = 'GET', body, version) {
  return page.evaluate(async ({ url, method, body, version }) => {
    const { authenticatedHttpClient } = await import('/src/features/tickets/boards/api/authenticatedHttpClient.js');
    try { const result = await authenticatedHttpClient(url, { method, ...(body === undefined ? {} : { body }), ...(version === undefined ? {} : { headers: { 'If-Match': `"${version}"` } }) }); return { ok: true, data: result.data }; }
    catch (error) { return { ok: false, status: error.status, code: error.code, message: error.message }; }
  }, { url, method, body, version });
}
async function withDb(callback) {
  ownership(); const connection = await mongoose.createConnection(runtime.uri, { dbName: runtime.architecture === 'multi-db-v1' ? 'tamar_management' : 'tamar_dev', serverSelectionTimeoutMS: 3000 }).asPromise();
  try { const hello = await connection.db.admin().command({ hello: 1 }); if (hello.setName !== new URL(runtime.uri).searchParams.get('replicaSet') || !hello.isWritablePrimary) throw Error('Owned replica set verification failed'); return await callback(runtime.architecture === 'multi-db-v1' ? require('../multi-db-migration/evidence-reader.cjs').evidenceReader(connection.getClient()) : connection.db); }
  finally { await connection.close(); }
}
async function dbRead(collection, filter, projection) {
  if (!projection || Object.values(projection).some(value => value !== 1) || Object.keys(projection).some(key => /hash|token|cookie|secret|externalIdentity/i.test(key))) throw Error('Explicit nonsensitive database projection required');
  return withDb(db => db.collection(collection).find(filter, { projection }).toArray());
}
const scope = (roomId = runtime.ids.roomA) => ({ scopeType: 'ROOM', scopeId: roomId, systemId: runtime.ids.system, environmentId: runtime.ids.environment, subEnvironmentId: runtime.ids.subEnvironment, roomId });
async function enterRoom(page, roomName = 'Room A') {
  const sub = page.locator('article').filter({ has: page.getByRole('heading', { name: 'SubEnvironment SE1', exact: true }) });
  const cards = page.locator('article').filter({ has: page.getByRole('heading', { name: roomName, exact: true }) });
  const dashboard = page.getByRole('heading', { name: 'דשבורד', exact: true });
  await expect(sub.or(cards).or(dashboard).first()).toBeVisible();
  if (await sub.isVisible()) await sub.getByTestId('organization-entity-open').click();
  if (!(await dashboard.isVisible())) { await expect(cards).toBeVisible(); await cards.getByRole('button', { name: 'פתח חדר', exact: true }).click(); }
  await expect(dashboard).toBeVisible();
}
async function navigate(page, name) {
  const menu = page.getByRole('button', { name: 'פתיחת תפריט ניווט', exact: true }); if (await menu.isVisible()) await menu.click();
  await page.locator('aside nav').getByRole('button', { name, exact: true }).click();
}
module.exports = { test, expect, audit, runtime, login, openUsers, api, dbRead, withDb, scope, record, shot, safe, enterRoom, navigate, ObjectId: mongoose.Types.ObjectId };
