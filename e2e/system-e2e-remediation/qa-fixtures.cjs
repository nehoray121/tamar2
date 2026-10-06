const { randomUUID, randomInt } = require('node:crypto');
const h = require('./helpers.cjs');
const ObjectId = require('../../tamar-server/node_modules/mongoose').Types.ObjectId;
const number = () => `8${String(randomInt(0, 100000000)).padStart(8, '0')}`;
const responseFor = (page, path, method = 'POST') => page.waitForResponse(r => new URL(r.url()).pathname === path && r.request().method() === method);
async function createRoom(page, suffix = 'source') {
    const result = await h.api(page, `/api/sub-environments/${h.runtime.ids.subEnvironment}/rooms`, 'POST', { name: `QA ${suffix} ${randomUUID().slice(0, 8)}`, requestId: randomUUID(), fieldCopies: [] });
    h.expect(result.ok, JSON.stringify(result)).toBe(true); return result.data;
}
async function createUser(page, room, role = 'ROOM_USER') {
    const personalNumber = number(), displayName = `QA ${role} ${randomUUID().slice(0, 6)}`;
    const result = await h.api(page, '/api/users', 'POST', { personalNumber, displayName, role, scope: { scopeType: 'ROOM', scopeId: room.id, systemId: h.runtime.ids.system, environmentId: h.runtime.ids.environment, subEnvironmentId: h.runtime.ids.subEnvironment, roomId: room.id } });
    h.expect(result.ok, JSON.stringify(result)).toBe(true); return { id: result.data.id, number: personalNumber, name: displayName, role };
}
async function settings(page, room, update) {
    const url = `/api/settings/rooms/${room.id}`, before = await h.api(page, url);
    h.expect(before.ok, JSON.stringify(before)).toBe(true); update(before.data.value);
    const result = await h.api(page, url, 'PUT', { value: before.data.value }, before.data.version);
    h.expect(result.ok, JSON.stringify(result)).toBe(true); return result.data;
}
async function fixture(page, { fields = [], assignment = false, automatic = false, users = [] } = {}) {
    await h.login(page, '990000005'); const room = await createRoom(page);
    const createdUsers = []; for (const role of users) createdUsers.push(await createUser(page, room, role));
    await settings(page, room, value => {
        value.general = { ...value.general, userAssignmentEnabled: assignment, automaticAssignmentEnabled: automatic, incidentDescriptionTemplates: [{ id: 'qa-template', title: 'QA template', content: 'תוכן תבנית QA', enabled: true }] };
        value.fields.push(...fields.map(field => ({ active: true, visible: true, showInNewInquiry: true, ...field })));
        if (fields.length) value.sections = [{ id: 'room', title: 'שדות חדר', fields: value.fields.map(field => ({ id: field.id, visible: true, width: 'חצי רוחב' })) }];
    });
    await page.reload(); await h.enterRoom(page, room.name);
    return { room, users: createdUsers, customer: number(), label: `QA ${randomUUID().slice(0, 8)}` };
}
async function fill(page, f) {
    await h.navigate(page, 'פנייה חדשה');
    await page.getByRole('textbox', { name: 'מספר אישי של הלקוח', exact: true }).fill(f.customer);
    await page.getByRole('textbox', { name: 'שם הלקוח', exact: true }).fill(f.label);
    await page.getByRole('textbox', { name: 'טלפון ליצירת קשר', exact: true }).fill('0500000000');
    await page.locator('main textarea').first().fill(`תיאור ${f.label}`);
    const method = page.getByRole('textbox', { name: 'אופן טיפול בפנייה', exact: true }); if (await method.count()) await method.fill('טלפוני');
}
async function created(response) { h.expect(response.status()).toBe(201); const ticket = (await response.json()).data; h.expect(ticket.id).toMatch(/^[a-f0-9]{24}$/); return ticket; }
async function openTicket(page, ticket, view = 'פניות פתוחות') {
    await h.navigate(page, view); await page.getByPlaceholder('חיפוש לפי מספר פנייה, נושא או תיאור...').fill(ticket.ticketNumber);
    const row = page.getByTestId('board-item-row').filter({ hasText: ticket.ticketNumber }); await h.expect(row).toBeVisible();
    await row.getByRole('button', { name: 'צפה בפנייה', exact: true }).click(); const modal = page.getByTestId('ticket-details-modal'); await h.expect(modal).toBeVisible(); return modal;
}
async function persisted(page, ticket) {
    const fresh = await h.api(page, `/api/tickets/${ticket.id}`); h.expect(fresh.ok, JSON.stringify(fresh)).toBe(true);
    const rows = await h.dbRead('tickets', { _id: new ObjectId(ticket.id) }, { ticketNumber: 1, fieldValues: 1, status: 1, currentRoomId: 1, originalRoomId: 1, activeAssigneeIds: 1, activeTransferId: 1, closure: 1, version: 1 });
    h.expect(rows).toHaveLength(1); return { fresh: fresh.data, db: rows[0] };
}
module.exports = { ...h, ObjectId, number, responseFor, createRoom, createUser, settings, fixture, fill, created, openTicket, persisted };
