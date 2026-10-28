'use strict';
// Supplemental integrated acceptance. The lead owns the fresh replica, local
// provider, background worker, and loopback-only SMTP capture lifecycle.
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const mongoose = require('../../../tamar-server/node_modules/mongoose');
const { utf8QuotedPrintable } = require('../../customer-email-notifications/smtp-capture.cjs');
const {
    test, expect, fixture, fill, responseFor, created, openTicket, persisted,
    api, enterRoom, navigate, record, shot, runtime, audit, ObjectId,
} = require('../../system-e2e-remediation/qa-fixtures.cjs');

function captureMessages() {
    if (!runtime.smtpCapturePath) throw Error('Owned runtime must provide smtpCapturePath; SMTP acceptance cannot be inferred from job state alone');
    const rows = JSON.parse(fs.readFileSync(runtime.smtpCapturePath, 'utf8'));
    if (!Array.isArray(rows)) throw Error('SMTP capture must be an array of synthetic captured messages');
    return rows;
}

async function notificationRows(ticket) {
    const connection = await mongoose.createConnection(runtime.uri, { dbName: 'tamar_management', serverSelectionTimeoutMS: 3000 }).asPromise();
    try {
        const client = connection.getClient();
        const registry = await client.db('tamar_management').collection('organizationRegistry').find({ recordKind: 'ENVIRONMENT', provisioningState: 'READY' }, { projection: { databaseName: 1, connectionKey: 1 } }).toArray();
        const rows = [];
        for (const environment of registry) {
            expect(environment.connectionKey).toBe('primary');
            expect(require('../../../tamar-server/src/infrastructure/database/environmentDatabaseName.js').isEnvironmentDatabaseName(environment.databaseName, environment._id)).toBe(true);
            const jobs = await client.db(environment.databaseName).collection('runtime').find({ recordKind: 'CUSTOMER_EMAIL', ticketId: new ObjectId(ticket.id) }, {
                projection: { eventType: 1, eventSequence: 1, eventId: 1, state: 1, skipReason: 1, attemptCount: 1, recipient: 1, snapshot: 1, messageId: 1, handlingEnvironmentId: 1, handlingRoomId: 1, ticketId: 1 },
            }).toArray();
            rows.push(...jobs.map(job => ({ ...job, physicalDatabase: environment.databaseName })));
        }
        return rows.sort((a, b) => a.eventSequence - b.eventSequence);
    } finally { await connection.close(); }
}

async function accepted(page, ticket, count) {
    await expect.poll(async () => (await notificationRows(ticket)).filter(row => row.state === 'ACCEPTED').length, { timeout: 20000, intervals: [250, 500, 1000] }).toBe(count);
    const status = await api(page, `/api/tickets/${ticket.id}/customer-notifications`);
    expect(status.ok, JSON.stringify(status)).toBe(true);
    expect(status.data.notifications.filter(row => row.state === 'ACCEPTED')).toHaveLength(count);
    return notificationRows(ticket);
}

async function prepared(page) {
    const f = await fixture(page); // Normal supported local-login UI; new isolated Room.
    await fill(page, f);
    await expect(page.getByRole('button', { name: /העתקת מספר פנייה/ })).toBeEnabled();
    return f;
}

async function closeThroughUi(page, ticket, summary) {
    const modal = await openTicket(page, ticket);
    await modal.getByRole('button', { name: 'סגירת פנייה', exact: true }).click();
    const dialog = page.locator('[data-tamar-inquiry-layer="close"]');
    await dialog.getByRole('textbox').fill(summary);
    const response = responseFor(page, `/api/tickets/${ticket.id}/close`);
    await dialog.getByRole('button', { name: 'סגור פנייה', exact: true }).click();
    expect((await response).status()).toBe(200);
}

function saveCaptured(caseId, recipient, expectedCount, privateMarkers = []) {
    const messages = captureMessages().filter(row => row.recipient === recipient);
    expect(messages).toHaveLength(expectedCount);
    messages.forEach((message, index) => {
        const decoded = utf8QuotedPrintable(message.raw);
        expect(decoded).toMatch(/text\/plain/);
        expect(decoded).toMatch(/text\/html/);
        for (const marker of privateMarkers) expect(decoded).not.toContain(marker);
        fs.writeFileSync(path.join(audit.output, 'assertions', `${caseId}-${index + 1}.eml`), message.raw, { flag: 'wx' });
    });
    return messages.map(row => ({ recipient: row.recipient, mode: row.mode }));
}

test('[SUA-EMAIL-01] existing-email API fixture and two legitimate UI closures keep snapshots, email identities and reload state', async ({ page }) => {
    const f = await prepared(page);
    const openingRecipient = `sua-opening-${randomUUID()}@example.test`;
    const closureRecipient = `sua-closure-${randomUUID()}@example.test`;
    const privateDescription = `INTERNAL_DESCRIPTION_${randomUUID()}`;
    const privateClosure = `INTERNAL_CLOSURE_${randomUUID()}`;
    await expect(page.getByRole('textbox', { name: /דוא״ל הלקוח/ })).toHaveCount(0);
    // New Inquiry no longer collects email. Preserve existing-email lifecycle
    // coverage with an explicit real API fixture; SUA-EMAIL-02/03 cover UI create.
    const creationResponse = responseFor(page, '/api/tickets');
    const creation = await api(page, '/api/tickets', 'POST', { roomId: f.room.id, subject: f.label,
        description: privateDescription, priority: 'LOW', fieldValues: { customerId: f.customer,
            customerName: f.label, phone: '0500000000', treatment: 'טלפוני', customerEmail: openingRecipient } });
    expect((await creationResponse).status()).toBe(201); expect(creation.ok).toBe(true);
    const ticket = creation.data;
    expect(ticket.status).toBe('OPEN');
    const initial = await accepted(page, ticket, 1);
    expect(initial.map(row => row.eventType)).toEqual(['OPENED']);
    let modal = await openTicket(page, ticket);
    await expect(modal.getByTestId('customer-notifications').locator('[data-notification-state="ACCEPTED"]')).toHaveCount(1);
    await modal.getByRole('button', { name: 'עריכת פנייה', exact: true }).click();
    let invalidEmailPatches = 0;
    const countInvalidPatch = request => { if (new URL(request.url()).pathname === `/api/tickets/${ticket.id}` && request.method() === 'PATCH') invalidEmailPatches++; };
    page.on('request', countInvalidPatch);
    await modal.getByRole('textbox', { name: /דוא״ל הלקוח/ }).fill('bad,address@example.test');
    await modal.getByRole('button', { name: 'שמור שינויים', exact: true }).click();
    await expect(modal.getByText('יש להזין כתובת דוא״ל תקינה אחת של הלקוח, ללא שם נמען או נמענים נוספים.', { exact: true })).toBeVisible();
    expect(invalidEmailPatches).toBe(0); page.off('request', countInvalidPatch);
    await modal.getByRole('textbox', { name: /דוא״ל הלקוח/ }).fill(closureRecipient);
    const edit = responseFor(page, `/api/tickets/${ticket.id}`, 'PATCH');
    await modal.getByRole('button', { name: 'שמור שינויים', exact: true }).click();
    expect((await edit).status()).toBe(200);
    await page.reload(); await enterRoom(page, f.room.name);
    const edited = await persisted(page, ticket);
    expect(edited.fresh.fieldValues.customerEmail).toBe(closureRecipient);
    expect(edited.db.fieldValues.customerEmail).toBe(closureRecipient);
    await closeThroughUi(page, ticket, privateClosure);
    await accepted(page, ticket, 2);
    await page.reload(); await enterRoom(page, f.room.name);
    modal = await openTicket(page, ticket, 'היסטוריית פניות');
    await modal.getByRole('button', { name: 'החזרה לפתוחות', exact: true }).click();
    const reopenResponse = responseFor(page, `/api/tickets/${ticket.id}/reopen`);
    await page.getByTestId('confirm-reopen-inquiry').click();
    expect((await reopenResponse).status()).toBe(200);
    expect((await notificationRows(ticket))).toHaveLength(2);
    await page.reload(); await enterRoom(page, f.room.name);
    await closeThroughUi(page, ticket, `${privateClosure}_SECOND`);
    const final = await accepted(page, ticket, 3);
    expect(final.map(row => row.eventType)).toEqual(['OPENED', 'CLOSED', 'CLOSED']);
    expect(new Set(final.map(row => String(row.eventId))).size).toBe(3);
    expect(new Set(final.map(row => row.messageId)).size).toBe(3);
    expect(new Set(final.map(row => row.physicalDatabase)).size).toBe(1);
    expect(final[0].recipient).toBe(openingRecipient);
    expect(final.slice(1).every(row => row.recipient === closureRecipient)).toBe(true);
    expect(final[0].snapshot).toEqual(initial[0].snapshot);
    await expect.poll(() => captureMessages().filter(row => row.recipient === closureRecipient).length).toBe(2);
    const captured = [saveCaptured(`SUA-EMAIL-01-opening-${ticket.id}`, openingRecipient, 1, [privateDescription, privateClosure, f.customer]), saveCaptured(`SUA-EMAIL-01-closures-${ticket.id}`, closureRecipient, 2, [privateDescription, privateClosure, f.customer])];
    await page.reload(); await enterRoom(page, f.room.name);
    modal = await openTicket(page, ticket, 'היסטוריית פניות');
    await expect(modal.getByTestId('customer-notifications').locator('[data-notification-state="ACCEPTED"]')).toHaveCount(3);
    const persistedFinal = await persisted(page, ticket);
    expect(persistedFinal.fresh.status).toBe('CLOSED'); expect(persistedFinal.db.status).toBe('CLOSED');
    await modal.getByTestId('customer-notifications').scrollIntoViewIfNeeded();
    await shot(page, `SUA-EMAIL-01-${ticket.id}-reloaded-three-events`);
    record(`SUA-EMAIL-01-${ticket.id}`, { roomId: f.room.id, ticketId: ticket.id, actor: 'SUPER_ADMIN normal local-login UI', setup: 'Initial existing-email inquiry uses the real fixture API; editing, closing, reopening and reload use the UI.', initial, final, persistedFinal, captured, omissions: ['SMTP acceptance only; external inbox delivery and organizational SSO unavailable.'] });
});

test('[SUA-EMAIL-02] no-email Publish and Close validates and cancels draft, double click creates one CLOSED inquiry and two skipped intents', async ({ page }) => {
    const f = await prepared(page);
    const privateClosure = `INTERNAL_COMBINED_${randomUUID()}`;
    const email = page.getByRole('textbox', { name: /דוא״ל הלקוח/ });
    await expect(email).toHaveCount(0);
    const customerName = page.getByRole('textbox', { name: 'שם הלקוח', exact: true });
    await customerName.fill('');
    let posts = 0;
    page.on('request', request => { if (new URL(request.url()).pathname === '/api/tickets' && request.method() === 'POST') posts++; });
    await page.getByRole('button', { name: 'פרסם פנייה', exact: true }).click();
    await expect(customerName).toHaveValue('');
    expect(posts).toBe(0);
    await customerName.fill(f.label);
    await navigate(page, 'פניות פתוחות'); await page.reload(); await enterRoom(page, f.room.name); await navigate(page, 'פנייה חדשה');
    await expect(email).toHaveCount(0); await expect(customerName).toHaveValue(f.label);
    await expect(page.getByRole('button', { name: /העתקת מספר פנייה/ })).toBeEnabled();
    await page.getByRole('button', { name: 'פרסם וסגור', exact: true }).click();
    await page.getByRole('button', { name: 'ביטול', exact: true }).click();
    await expect(customerName).toHaveValue(f.label); expect(posts).toBe(0);
    await page.getByRole('button', { name: 'פרסם וסגור', exact: true }).click();
    const summary = page.getByRole('textbox', { name: /סיכום טיפול|סיכום סגירה/ });
    await summary.fill('x'); await page.getByRole('button', { name: 'אישור', exact: true }).click();
    await expect(summary).toHaveValue('x'); expect(posts).toBe(0);
    await summary.fill(privateClosure);
    const pending = responseFor(page, '/api/tickets');
    await page.getByRole('button', { name: 'אישור', exact: true }).dblclick();
    const response = await pending;
    expect(Object.hasOwn(response.request().postDataJSON().fieldValues, 'customerEmail')).toBe(false);
    const ticket = await created(response);
    expect(ticket.status).toBe('CLOSED'); expect(posts).toBe(1);
    const rows = await notificationRows(ticket);
    expect(rows.map(row => row.eventType)).toEqual(['OPENED', 'CLOSED']);
    expect(rows.every(row => row.state === 'SKIPPED' && row.skipReason === 'MISSING_RECIPIENT')).toBe(true);
    const captured = captureMessages().filter(row => utf8QuotedPrintable(row.raw).includes(ticket.ticketNumber));
    expect(captured).toHaveLength(0);
    await page.reload(); await enterRoom(page, f.room.name);
    const modal = await openTicket(page, ticket, 'היסטוריית פניות');
    await expect(modal.getByTestId('customer-notifications').locator('[data-notification-state="SKIPPED"]')).toHaveCount(2);
    const fresh = await persisted(page, ticket);
    expect(fresh.fresh.status).toBe('CLOSED'); expect(fresh.db.status).toBe('CLOSED');
    expect(Object.hasOwn(fresh.fresh.fieldValues, 'customerEmail')).toBe(false);
    expect(Object.hasOwn(fresh.db.fieldValues, 'customerEmail')).toBe(false);
    const roomRows = await require('../../system-e2e-remediation/helpers.cjs').dbRead('tickets', { currentRoomId: new ObjectId(f.room.id) }, { ticketNumber: 1, status: 1 });
    expect(roomRows).toHaveLength(1);
    await shot(page, `SUA-EMAIL-02-${ticket.id}-reloaded-closed`);
    record(`SUA-EMAIL-02-${ticket.id}`, { roomId: f.room.id, ticketId: ticket.id, actor: 'SUPER_ADMIN normal local-login UI', creationPosts: posts, rows, fresh, roomRows, captured, omissions: ['Injected transaction rollback is covered separately by server integration; no transaction injection in this UI case.'] });
});

test('[SUA-EMAIL-03] missing customer recipient permits normal UI publication and persists explicit skipped state after reload', async ({ page }) => {
    const f = await prepared(page);
    await expect(page.getByRole('textbox', { name: /דוא״ל הלקוח/ })).toHaveCount(0);
    const response = responseFor(page, '/api/tickets');
    await page.getByRole('button', { name: 'פרסם פנייה', exact: true }).click();
    const published = await response;
    expect(Object.hasOwn(published.request().postDataJSON().fieldValues, 'customerEmail')).toBe(false);
    const ticket = await created(published);
    const jobs = await notificationRows(ticket);
    expect(jobs).toHaveLength(1); expect(jobs[0].state).toBe('SKIPPED'); expect(jobs[0].skipReason).toBe('MISSING_RECIPIENT');
    await page.reload(); await enterRoom(page, f.room.name);
    const modal = await openTicket(page, ticket);
    await expect(modal.getByTestId('customer-notifications').locator('[data-notification-state="SKIPPED"]')).toHaveCount(1);
    const status = await api(page, `/api/tickets/${ticket.id}/customer-notifications`);
    expect(status.ok).toBe(true); expect(status.data.notifications[0].state).toBe('SKIPPED');
    const fresh = await persisted(page, ticket); expect(fresh.fresh.status).toBe('OPEN'); expect(fresh.db.status).toBe('OPEN');
    expect(Object.hasOwn(fresh.fresh.fieldValues, 'customerEmail')).toBe(false);
    expect(Object.hasOwn(fresh.db.fieldValues, 'customerEmail')).toBe(false);
    const matched = captureMessages().filter(row => utf8QuotedPrintable(row.raw).includes(ticket.ticketNumber));
    expect(matched).toHaveLength(0);
    await shot(page, `SUA-EMAIL-03-${ticket.id}-missing-recipient`);
    record(`SUA-EMAIL-03-${ticket.id}`, { roomId: f.room.id, ticketId: ticket.id, actor: 'SUPER_ADMIN normal local-login UI', jobs, status, fresh, capturedForTicket: 0, omissions: ['Disabled delivery and later activation require isolated regression configuration; not toggled on shared runtime.'] });
});

test('[SUA-EMAIL-04] existing-email API Publish and Close preserves two distinct SMTP intents', async ({ page }) => {
    const f = await prepared(page), recipient = `sua-api-combined-${randomUUID()}@example.test`;
    const privateClosure = `INTERNAL_API_COMBINED_${randomUUID()}`;
    const creationResponse = responseFor(page, '/api/tickets');
    const creation = await api(page, '/api/tickets', 'POST', { roomId: f.room.id, subject: f.label,
        description: f.label, priority: 'LOW', publishAndClose: true, closureSummary: privateClosure,
        fieldValues: { customerId: f.customer, customerName: f.label, phone: '0500000000',
            treatment: 'טלפוני', customerEmail: recipient } });
    expect((await creationResponse).status()).toBe(201); expect(creation.ok).toBe(true);
    const ticket = creation.data; expect(ticket.status).toBe('CLOSED');
    const rows = await accepted(page, ticket, 2);
    expect(rows.map(row => row.eventType)).toEqual(['OPENED', 'CLOSED']);
    expect(new Set(rows.map(row => String(row.eventId))).size).toBe(2);
    expect(new Set(rows.map(row => row.messageId)).size).toBe(2);
    await expect.poll(() => captureMessages().filter(row => row.recipient === recipient).length).toBe(2);
    const captured = saveCaptured(`SUA-EMAIL-04-${ticket.id}`, recipient, 2, [privateClosure, f.customer]);
    await page.reload(); await enterRoom(page, f.room.name);
    const modal = await openTicket(page, ticket, 'היסטוריית פניות');
    await expect(modal.getByTestId('customer-notifications').locator('[data-notification-state="ACCEPTED"]')).toHaveCount(2);
    const fresh = await persisted(page, ticket);
    expect(fresh.fresh.fieldValues.customerEmail).toBe(recipient); expect(fresh.db.fieldValues.customerEmail).toBe(recipient);
    record(`SUA-EMAIL-04-${ticket.id}`, { roomId: f.room.id, ticketId: ticket.id, setup: 'Explicit real API fixture retains pre-existing optional-email workflow; New Inquiry UI does not collect email.', rows, captured, fresh });
});
