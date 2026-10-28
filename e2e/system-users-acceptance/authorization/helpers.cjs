const shared = require('../../system-e2e-remediation/helpers.cjs');
const { randomInt } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { ObjectId } = require('../../../tamar-server/node_modules/mongoose').Types;
const fresh = () => {
  const directory = path.join(shared.audit.output, 'private', 'authorization-number-reservations');
  fs.mkdirSync(directory, { recursive: true });
  for (let attempt = 0; attempt < 10000; attempt++) {
    const suffix = String(randomInt(0, 10000)).padStart(4, '0');
    try { fs.writeFileSync(path.join(directory, suffix), '', { flag: 'wx' }); return `00912${suffix}`; }
    catch (error) { if (error.code !== 'EEXIST') throw error; }
  }
  throw Error('Authorization synthetic namespace exhausted');
};
const roomScope = (roomId = shared.runtime.ids.roomA) => ({ scopeType: 'ROOM', scopeId: roomId,
  systemId: shared.runtime.ids.system, environmentId: shared.runtime.ids.environment,
  subEnvironmentId: shared.runtime.ids.subEnvironment, roomId });
const envScope = () => ({ scopeType: 'ENVIRONMENT', scopeId: shared.runtime.ids.environment,
  systemId: shared.runtime.ids.system, environmentId: shared.runtime.ids.environment });
const subScope = () => ({ ...envScope(), scopeType: 'SUB_ENVIRONMENT', scopeId: shared.runtime.ids.subEnvironment,
  subEnvironmentId: shared.runtime.ids.subEnvironment });
const systemScope = () => ({ scopeType: 'SYSTEM', scopeId: shared.runtime.ids.system, systemId: shared.runtime.ids.system });
function journal(caseId) {
  const rows = [];
  const evidenceId = `${caseId}-actions-${process.env.TAMAR_AUTHORIZATION_ATTEMPT || 'first'}-${Date.now()}`;
  const add = row => { rows.push({ at: new Date().toISOString(), attempt: process.env.TAMAR_AUTHORIZATION_ATTEMPT || 'first', ...row }); shared.record(evidenceId, { caseId, rows }); };
  async function call(page, name, url, method = 'GET', body, expected = 200, actor = 'SUPER_ADMIN/System S1', version) {
    const path = new URL(url, shared.runtime.origin).pathname;
    if (expected >= 400) shared.expectDenied(page, method, path, expected, name);
    const observed = page.waitForResponse(r => new URL(r.url()).pathname === path && r.request().method() === method);
    const result = await shared.api(page, url, method, body, version);
    const response = await observed;
    add({ action: name, surface: 'authenticated browser API', actor, method, path, expectedStatus: expected,
      observedStatus: response.status(), code: result.code, targetId: result.data?.id,
      productOutcome: response.status() === expected ? 'PASS' : 'FAIL', executionOutcome: 'COMPLETED', evidence: 'HTTP response; all browser contexts observed' });
    shared.expect.soft(response.status(), name).toBe(expected);
    return { ...result, httpStatus: response.status() };
  }
  return { rows, add, call };
}
async function create(page, log, role, scope, label) {
  const number = fresh();
  const result = await log.call(page, `fixture: create ${label}`, '/api/users', 'POST', {
    personalNumber: number, displayName: `Authorization ${label} ${Date.now()}`, role, scope
  }, 201);
  shared.expect(result.ok, `create ${label}`).toBe(true);
  return { ...result.data, number };
}
async function session(browser, number) {
  const context = await browser.newContext(); const page = await context.newPage();
  await shared.login(page, number); return { context, page };
}
async function selectUser(page, number) {
  const sub = page.locator('article').filter({ has: page.getByRole('heading', { name: 'SubEnvironment SE1', exact: true }) });
  const users = page.getByRole('button', { name: 'משתמשים', exact: true });
  const dashboard = page.getByRole('heading', { name: 'דשבורד', exact: true });
  await shared.expect(sub.or(users).or(dashboard).first()).toBeVisible();
  if (await dashboard.isVisible()) {
    // One-room identities enter their dashboard automatically. Follow the real
    // sidebar action; navigate('hierarchy') pauses singleton auto-entry.
    await page.getByRole('button', { name: 'חזרה לבחירת חדרים', exact: true }).click();
    await shared.expect(sub.or(users).first()).toBeVisible();
  }
  if (await sub.isVisible()) await sub.getByTestId('organization-entity-open').click();
  await users.click();
  await shared.expect(page.getByRole('heading', { name: 'ניהול משתמשי הסביבה', exact: true })).toBeVisible();
  await shared.expect(page.getByText('טוען משתמשים ממסד הנתונים…', { exact: true })).toHaveCount(0);
  const response = page.waitForResponse(r => new URL(r.url()).pathname === '/api/users' && r.request().method() === 'GET');
  await page.getByRole('textbox', { name: 'חיפוש לפי שם או מספר אישי', exact: true }).fill(number);
  await page.getByRole('button', { name: 'חפש', exact: true }).click();
  shared.expect((await response).status()).toBe(200);
  await shared.expect(page.getByRole('button', { name: 'ניהול משתמש', exact: true })).toHaveCount(1);
  await page.getByRole('button', { name: 'ניהול משתמש', exact: true }).click();
}
async function shot(page, name) {
  const existing = path.join(shared.audit.output, 'screenshots', `${name}.png`);
  const uniqueName = fs.existsSync(existing) ? `${name}-${process.env.TAMAR_AUTHORIZATION_ATTEMPT || 'repeat'}-${Date.now()}` : name;
  await shared.shot(page, uniqueName);
  shared.record(`${uniqueName}-screenshot-metadata`, { name: uniqueName, path: `screenshots/${uniqueName}.png`, attempt: process.env.TAMAR_AUTHORIZATION_ATTEMPT || 'first', at: new Date().toISOString() });
}
module.exports = { ...shared, ObjectId, fresh, roomScope, envScope, subScope, systemScope, journal, create, session, selectUser, shot };
