'use strict';
const q = require('../system-e2e-remediation/qa-fixtures.cjs');
const { test, expect, fixture, fill, created, responseFor, openTicket, persisted,
    api, dbRead, ObjectId, record, shot, enterRoom } = q;

test('[REMEDIATION-TICKET-KEY] actual details keep SLA and notifications distinct through history, refresh, edit and ticket changes', async ({ page }) => {
    test.setTimeout(120000);
    const consoleEvents = [];
    page.on('console', event => consoleEvents.push({ type: event.type(), text: event.text() }));
    const f = await fixture(page, {fields: [{id: 'ticket-key-date', name: 'תאריך בדיקת חלקי פנייה', type: 'date', required: false}]});
    const policy = {mode: 'date', fieldId: 'ticket-key-date', duration: {value: 1, unit: 'days'}};
    const preview = await api(page, `/api/sla/rooms/${f.room.id}/preview`, 'POST', {policy});
    expect(preview.ok, JSON.stringify(preview)).toBe(true);
    const activation = await api(page, `/api/sla/rooms/${f.room.id}`, 'PUT', {policy,
        expectedVersion: preview.data.expectedVersion, settingsVersion: preview.data.settingsVersion, previewToken: preview.data.previewToken});
    expect(activation.ok, JSON.stringify(activation)).toBe(true);
    const date = new Date(); date.setUTCDate(date.getUTCDate() + 5);
    const tickets = [];
    for (let index = 0; index < 2; index++) {
        await fill(page, {...f, customer: q.number(), label: `${f.label} ${index}`});
        await page.getByLabel('תאריך בדיקת חלקי פנייה', {exact: true}).fill(date.toISOString().slice(0, 10));
        await expect(page.getByRole('button', {name: /העתקת מספר פנייה/})).toBeEnabled();
        const response = responseFor(page, '/api/tickets');
        await page.getByRole('button', {name: 'פרסם פנייה', exact: true}).click();
        tickets.push(await created(await response));
    }
    const persistedRows = [];
    for (const ticket of tickets) {
        const modal = await openTicket(page, ticket);
        const sla = modal.getByRole('region', {name: 'זמן יעד SLA'});
        const email = modal.getByTestId('customer-notifications');
        await expect(sla).toBeVisible(); await expect(email).toBeVisible();
        await expect(sla.locator('.tamar-sla-events')).toHaveCount(0);
        const history = responseFor(page, `/api/sla/tickets/${ticket.id}/events`, 'GET');
        await sla.getByRole('button', {name: 'היסטוריית SLA', exact: true}).click();
        expect((await history).status()).toBe(200);
        await expect(sla.locator('.tamar-sla-events li')).toHaveCount(1);
        await expect(sla.locator('.tamar-sla-events')).toContainText('נקבע יעד בפתיחה');
        const refresh = responseFor(page, `/api/tickets/${ticket.id}/customer-notifications`, 'GET');
        await email.getByRole('button', {name: 'רענון מצב', exact: true}).click();
        const emailResponse = await refresh; expect(emailResponse.status()).toBe(200);
        const notifications = (await emailResponse.json()).data.notifications;
        expect(notifications).toHaveLength(1); expect(notifications[0]).toMatchObject({state: 'SKIPPED', skipReason: 'MISSING_RECIPIENT'});
        await expect(email.locator('[data-notification-state="SKIPPED"]')).toHaveCount(1);
        await expect(sla.locator('.tamar-sla-events')).toBeVisible();
        await modal.getByRole('button', {name: 'עריכת פנייה', exact: true}).click();
        await expect(sla).toHaveCount(0); await expect(email).toHaveCount(0);
        await modal.getByRole('button', {name: 'ביטול', exact: true}).click();
        await expect(sla).toBeVisible(); await expect(email).toBeVisible();
        persistedRows.push(await persisted(page, ticket));
        await modal.getByTestId('ticket-details-close').click();
    }
    await page.reload(); await enterRoom(page, f.room.name);
    const modal = await openTicket(page, tickets[0]);
    await expect(modal.getByRole('region', {name: 'זמן יעד SLA'})).toBeVisible();
    await expect(modal.getByTestId('customer-notifications').locator('[data-notification-state="SKIPPED"]')).toHaveCount(1);
    const database = await dbRead('tickets', {_id: {$in: tickets.map(ticket => new ObjectId(ticket.id))}}, {fieldValues: 1, 'sla.enabled': 1, 'sla.dueAt': 1, version: 1});
    expect(database).toHaveLength(2);
    for (const row of database) { expect(row.sla.enabled).toBe(true); expect(Object.hasOwn(row.fieldValues,'customerEmail')).toBe(false); }
    const duplicateWarnings = consoleEvents.filter(event => /Encountered two children with the same key/.test(event.text));
    record('REMEDIATION-TICKET-KEY', {roomId: f.room.id, tickets: tickets.map(ticket => ticket.id), actor: 'SUPER_ADMIN through supported local login',
        persistedRows, database, duplicateWarnings, consoleEvents,
        boundaries: ['Missing-recipient notification flow only; loopback SMTP acceptance remains covered by SUA-EMAIL cases.', 'In-place prop switching and delivered late response isolation are additionally tested by ticket-sections-component.cjs.']});
    expect(duplicateWarnings).toEqual([]);
    await shot(page, 'REMEDIATION-TICKET-KEY-reloaded');
});
