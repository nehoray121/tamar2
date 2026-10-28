const { randomInt, randomUUID } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const shared = require('../../system-e2e-remediation/helpers.cjs');
const { expect, api, runtime } = shared;
const ObjectId = require('../../../tamar-server/node_modules/mongoose').Types.ObjectId;
const issuedNumbers = new Set();
const freshNumber = () => {
  const journal = path.join(shared.audit.output, 'private', 'user-lifecycle-identifier-reservations');
  fs.mkdirSync(journal, { recursive: true });
  const start = randomInt(0, 10000);
  for (let offset = 0; offset < 10000; offset++) {
    const number = '00911' + String((start + offset) % 10000).padStart(4, '0');
    if (issuedNumbers.has(number)) continue;
    try {
      fs.writeFileSync(path.join(journal, `${number}.json`), JSON.stringify({ runId: shared.audit.runId, namespace: '00911', reservedAt: new Date().toISOString(), pid: process.pid }), { flag: 'wx' });
      issuedNumbers.add(number); return number;
    } catch (error) { if (error.code !== 'EEXIST') throw error; }
  }
  throw new Error('Owned lifecycle identifier namespace exhausted');
};
const freshName = label => `${label} ${randomUUID().slice(0, 8)}`;
const responseFor = (page, pathname, method = 'POST') => page.waitForResponse(response => new URL(response.url()).pathname === pathname && response.request().method() === method);
async function roomScope(page, name = 'Room A') {
  const options = await api(page, '/api/users/options'); expect(options.ok, JSON.stringify(options)).toBe(true);
  const room = options.data.rooms.find(row => row.name === name); expect(room, `Missing owned scope ${name}`).toBeTruthy();
  return { scopeType: 'ROOM', scopeId: room.id, systemId: room.systemId, environmentId: room.environmentId, subEnvironmentId: room.subEnvironmentId, roomId: room.id };
}
async function createApi(page, label, overrides = {}) {
  const input = { personalNumber: freshNumber(), displayName: freshName(label), email: 'lifecycle@example.invalid', role: 'ROOM_USER', scope: await roomScope(page), ...overrides };
  const result = await api(page, '/api/users', 'POST', input); expect(result.ok, JSON.stringify(result)).toBe(true); return { ...result.data, input };
}
async function fillCreate(form, input) {
  await form.getByRole('textbox', { name: /^שם מלא/ }).fill(input.displayName);
  await form.getByRole('textbox', { name: /^מספר אישי/ }).fill(input.personalNumber);
  await form.getByRole('textbox', { name: /^דואר אלקטרוני/ }).fill(input.email || '');
  await form.getByRole('combobox', { name: 'רמת הרשאה', exact: true }).selectOption(input.role || 'ROOM_USER');
  const room = form.getByRole('combobox', { name: /^חדר/ });
  if (await room.count()) await room.selectOption({ label: input.roomName || 'Room A' });
}
async function openCreate(page) {
  await page.getByRole('button', { name: 'צור משתמש חדש', exact: true }).click();
  return page.getByRole('form', { name: 'יצירת משתמש חדש', exact: true });
}
async function search(page, value) {
  await page.getByRole('textbox', { name: 'חיפוש לפי שם או מספר אישי', exact: true }).fill(value);
  const pending = responseFor(page, '/api/users', 'GET');
  await page.getByRole('button', { name: 'חפש', exact: true }).click();
  const response = await pending; expect(response.ok()).toBe(true); return (await response.json()).data;
}
async function selectUser(page, user) {
  await search(page, user.personalNumber || user.input?.personalNumber || user.displayName);
  const row = page.locator('article').filter({ has: page.getByRole('heading', { name: user.displayName, exact: true }) });
  await expect(row).toBeVisible(); await row.getByRole('button', { name: 'ניהול משתמש', exact: true }).click();
  await expect(page.getByRole('button', { name: 'מחק משתמש לצמיתות', exact: true })).toBeVisible();
}
async function persisted(page, user) {
  const fresh = await api(page, `/api/users/${user.id}`);
  const db = await shared.dbRead('users', { _id: new ObjectId(user.id) }, { personalNumber: 1, displayName: 1, email: 1, isActive: 1, __v: 1 });
  const memberships = await shared.dbRead('organizationMemberships', { userId: new ObjectId(user.id) }, { userId: 1, role: 1, scopeId: 1, isActive: 1 });
  return { fresh, db, memberships };
}
async function confirmDelete(page) {
  await page.getByRole('button', { name: 'מחק משתמש לצמיתות', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'מחיקת משתמש לצמיתות', exact: true }); await expect(dialog).toBeVisible(); return dialog;
}
const record = (name, value) => shared.record(`${name}-${Date.now()}-${randomUUID().slice(0, 6)}`, { recordedAt: new Date().toISOString(), ...value });
const shot = (page, name) => shared.shot(page, `${name}-${Date.now()}-${randomUUID().slice(0, 6)}`);
module.exports = { ...shared, record, shot, ObjectId, freshNumber, freshName, responseFor, roomScope, createApi, fillCreate, openCreate, search, selectUser, persisted, confirmDelete };
