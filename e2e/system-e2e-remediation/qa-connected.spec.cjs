const { readDashboardDownload } = require('./dashboard-export-assertions.cjs');
const { assertAuditHistory } = require('./assert-audit-history.cjs');
const fs = require('node:fs');
const path = require('node:path');
const { test, expect, audit, runtime, api, login, fixture, createRoom, createUser, settings, fill, responseFor, created, enterRoom, navigate, openTicket, persisted, dbRead, ObjectId, record, shot } = require('./qa-fixtures.cjs');

test('[JOURNEY-02] configuration FORM-02 FORM-07 TICKET-02 BOARD-02 CHAT-01 XFER-01 TICKET-03 DASH-01 DASH-08 same-record connected live lifecycle and export', async ({ page, browser }) => {
    // The creator may be deleted at the end only while another manager remains
    // in the source scope. Preserve the product's last-manager safeguard.
    const f = await fixture(page, { assignment: true, users: ['ROOM_MANAGER', 'ROOM_USER', 'ROOM_MANAGER'] });
    const destination = await createRoom(page, 'destination'), destinationUser = await createUser(page, destination, 'ROOM_MANAGER');
    const contexts = await Promise.all([browser.newContext(), browser.newContext(), browser.newContext()]);
    const [source, assignee, dest] = await Promise.all(contexts.map(context => context.newPage()));
    const evidence = { setup: 'Only rooms, users and settings created through authorized API; lifecycle actions use UI', roomId: f.room.id, destinationRoomId: destination.id, steps: [] };
    try {
        await login(source, f.users[0].number); await enterRoom(source, f.room.name);
        await navigate(source, 'הגדרות מערכת');
        await source.getByRole('button', { name: 'הגדרות כלליות', exact: true }).click();
        const configuredContent = `Connected template ${f.label}\nConfigured by the room manager`;
        const configured = responseFor(source, `/api/settings/rooms/${f.room.id}`, 'PUT');
        await source.getByRole('textbox', { name: 'תוכן התבנית', exact: true }).fill(configuredContent);
        expect((await configured).ok()).toBe(true);
        const configuration = await api(source, `/api/settings/rooms/${f.room.id}`);
        expect(configuration.data.value.general.incidentDescriptionTemplates[0].content).toBe(configuredContent);
        const configuredDb = await dbRead('organizationSettings', { scopeId: new ObjectId(f.room.id), namespace: 'room-settings' }, { 'value.general.incidentDescriptionTemplates': 1 });
        expect(configuredDb[0].value.general.incidentDescriptionTemplates[0].content).toBe(configuredContent);
        await source.reload(); await enterRoom(source, f.room.name); await fill(source, f);
        await source.locator('main textarea').first().clear();
        await source.getByRole('button', { name: 'הוספת תבנית', exact: true }).click();
        await source.getByRole('dialog', { name: 'בחירת תבנית', exact: true }).getByRole('button').filter({ hasText: configuredContent }).click();
        await expect(source.locator('main textarea').first()).toHaveValue(configuredContent);
        evidence.steps.push({ scenarioIds: ['SET-12', 'FORM-04'], action: 'manager UI template autosave, fresh API/database/reload and inquiry picker insertion', configuredContent, configuredDb });
        const creation = responseFor(source, '/api/tickets'); await source.getByRole('button', { name: 'פרסם פנייה', exact: true }).click();
        const ticket = await created(await creation); evidence.ticketId = ticket.id;
        expect(ticket.description).toBe(configuredContent);
        const drawer = source.locator('aside[aria-hidden="false"]').filter({ has: source.getByRole('heading', { name: 'שיוך משתמשים', exact: true }) });
        await expect(source.locator('.inquiry-tab-button--active')).toHaveText('טופס');
        await expect(drawer).toHaveCount(0);
        await source.getByRole('button', {name: /^שיוך משתמשים/}).click();
        await expect(drawer).toContainText(f.room.name); await drawer.getByRole('button').filter({ hasText: f.users[1].name }).click();
        const assigned = responseFor(source, `/api/tickets/${ticket.id}/assignees`, 'PUT'); await drawer.getByRole('button', { name: 'שמור שיוך', exact: true }).click(); expect((await assigned).ok()).toBe(true);
        await expect(drawer).toHaveCount(0); const afterAssignment = await persisted(source, ticket);
        expect(afterAssignment.fresh.activeAssigneeIds).toEqual([f.users[1].id]); expect(afterAssignment.db.activeAssigneeIds.map(String)).toEqual([f.users[1].id]);
        evidence.steps.push({ scenarioIds: ['FORM-02', 'FORM-07', 'TICKET-02'], action: 'UI creation and manual assignment', ...afterAssignment });
        await login(assignee, f.users[1].number); await enterRoom(assignee, f.room.name);
        await openTicket(assignee, ticket, 'המשימות שלי'); await assignee.reload(); await enterRoom(assignee, f.room.name);
        const userModal = await openTicket(assignee, ticket, 'המשימות שלי'); await userModal.getByRole('button', { name: /צ׳אט|צ'אט/ }).click();
        const sourceModal = await openTicket(source, ticket); await sourceModal.getByRole('button', { name: /צ׳אט|צ'אט/ }).click();
        const text = `Connected message ${ticket.ticketNumber}`; await source.getByTestId('ticket-chat-composer').fill(text);
        const sent = responseFor(source, `/api/tickets/${ticket.id}/messages`); await source.getByTestId('ticket-chat-send').click(); expect((await sent).ok()).toBe(true);
        await expect(assignee.getByTestId('ticket-chat-message').filter({ hasText: text })).toBeVisible();
        const messages = await dbRead('ticketmessages', { ticketId: new ObjectId(ticket.id), content: text }, { ticketId: 1, content: 1, version: 1 }); expect(messages).toHaveLength(1);
        await shot(assignee, `JOURNEY-02-${ticket.id}-assigned-chat`); evidence.steps.push({ scenarioIds: ['BOARD-02', 'CHAT-01'], action: 'other user tasks/reload and realtime message', messages });
        await source.getByTestId('ticket-chat-close').click(); await source.getByTestId('ticket-details-close').click(); const sendModal = await openTicket(source, ticket);
        await sendModal.getByRole('button', { name: 'שליחת פנייה', exact: true }).click();
        await sendModal.getByRole('combobox', { name: 'חדר יעד *', exact: true }).selectOption(destination.id);
        await sendModal.getByPlaceholder('הסיבה להעברת הפנייה').fill(`Connected transfer ${ticket.ticketNumber}`);
        const transfer = responseFor(source, `/api/tickets/${ticket.id}/transfers`); await sendModal.getByRole('button', { name: 'שליחת הפנייה', exact: true }).click(); expect((await transfer).ok()).toBe(true);
        const pending = await persisted(source, ticket); expect(pending.fresh.activeTransferId).toBeTruthy(); expect(pending.fresh.capabilities.canEdit).toBe(false); expect(pending.fresh.activeAssigneeIds).toEqual([]);
        await login(dest, destinationUser.number); await enterRoom(dest, destination.name);
        const incoming = await openTicket(dest, ticket, /פניות חיצוניות$/);
        const acceptance = responseFor(dest, `/api/ticket-transfers/${pending.fresh.activeTransferId}/accept`);
        await incoming.getByRole('button', { name: 'קבלת פנייה', exact: true }).click(); expect((await acceptance).ok()).toBe(true);
        const accepted = await persisted(dest, ticket); expect(accepted.fresh.currentRoomId).toBe(destination.id); expect(accepted.fresh.activeTransferId).toBe(null);
        expect(String(accepted.db.currentRoomId)).toBe(destination.id); expect(accepted.db.activeTransferId).toBe(null);
        await dest.reload(); await enterRoom(dest, destination.name); const acceptedModal = await openTicket(dest, ticket);
        await acceptedModal.getByRole('button', { name: /צ׳אט|צ'אט/ }).click(); await expect(dest.getByTestId('ticket-chat-message').filter({ hasText: text })).toBeVisible();
        await dest.getByTestId('ticket-chat-close').click(); await dest.getByTestId('ticket-details-close').click(); const closing = await openTicket(dest, ticket);
        await closing.getByRole('button', { name: 'סגירת פנייה', exact: true }).click();
        const close = dest.locator('[data-tamar-inquiry-layer="close"]'); await close.getByRole('button', { name: 'סגור פנייה', exact: true }).click(); await expect(close.getByRole('alert')).toBeVisible();
        const summary = `Connected closure ${ticket.ticketNumber}`; await close.getByRole('textbox').fill(summary);
        const closedResponse = responseFor(dest, `/api/tickets/${ticket.id}/close`); await close.getByRole('button', { name: 'סגור פנייה', exact: true }).click(); expect((await closedResponse).ok()).toBe(true);
        const closed = await persisted(dest, ticket); expect(closed.fresh.status).toBe('CLOSED'); expect(closed.fresh.closure.summary).toBe(summary); expect(closed.db.status).toBe('CLOSED');
        await dest.reload(); await enterRoom(dest, destination.name); const historical = await openTicket(dest, ticket, 'היסטוריית פניות');
        await assertAuditHistory({page:dest,modal:historical,ticket,api,expect,events:['TICKET_CLOSED']});
        await shot(dest, `JOURNEY-02-${ticket.id}-closed-history`);
        await historical.getByRole('button', { name: 'הפנייה הנוכחית', exact: true }).click();
        await historical.getByRole('button', { name: /צ׳אט|צ'אט/ }).click();
        await expect(dest.getByTestId('ticket-chat-message').filter({ hasText: text })).toBeVisible();
        // The existing authorization contract permits visible-room chat even
        // after closure. Prove the actual historical view and mutation path.
        const closedChatText = `Closed history message ${ticket.ticketNumber}`;
        await dest.getByTestId('ticket-chat-composer').fill(closedChatText);
        const closedChatResponse = responseFor(dest, `/api/tickets/${ticket.id}/messages`);
        await dest.getByTestId('ticket-chat-send').click(); expect((await closedChatResponse).ok()).toBe(true);
        const closedMessages = await dbRead('ticketmessages', { ticketId: new ObjectId(ticket.id), content: closedChatText }, { ticketId: 1, content: 1, version: 1 }); expect(closedMessages).toHaveLength(1);
        await dest.reload(); await enterRoom(dest, destination.name);
        const closedChatModal = await openTicket(dest, ticket, 'היסטוריית פניות'); await closedChatModal.getByRole('button', { name: /צ׳אט|צ'אט/ }).click();
        await expect(dest.getByTestId('ticket-chat-message').filter({ hasText: closedChatText })).toBeVisible();
        evidence.steps.push({ scenarioIds: ['CHAT-05'], action: 'closed historical chat remains visible and writable for authorized destination user, then fresh reload', closedMessages });
        await shot(dest, `JOURNEY-02-${ticket.id}-closed-chat`); await dest.getByTestId('ticket-chat-close').click();
        await dest.getByTestId('ticket-details-close').click();
        const dashboardResponse = dest.waitForResponse(r => new URL(r.url()).pathname === '/api/dashboard' && new URL(r.url()).searchParams.get('roomId') === destination.id && r.ok());
        await navigate(dest, 'דשבורד'); const dashboard = (await (await dashboardResponse).json()).data;
        expect(dashboard.metrics).toMatchObject({ total: 1, open: 0, closed: 1 }); await expect(dest.locator('.dashboard-gate-v4b')).toHaveCount(0);
        // Download the actual UI XLSX for this same transferred and closed
        // record. Parse the exported row, rather than accepting a download
        // event or an unrelated export fixture as journey completion.
        await dest.locator('.tamar-period-trend-v2').getByRole('button', { name: 'הרחב', exact: true }).click();
        const downloading = dest.waitForEvent('download');
        await dest.getByRole('button', { name: 'ייצוא ל־Excel', exact: true }).click();
        const download = await downloading;
        const exportName = `JOURNEY-02-${ticket.id}-closed-export.xlsx`;
        const exportPath = path.join(audit.output, 'assertions', exportName);
        const exported = await readDashboardDownload(download, exportPath, [ticket.ticketNumber]);
        const cells = exported.rows[0];
        record(`JOURNEY-02-${ticket.id}-export-observed`, { canonicalTicketId: ticket.id, file: `assertions/${exportName}`, header: exported.headers, cells, workbook: exported, requesterColumnContract: 'AnalyticsService enrich maps requester from ticket.createdBy display name, distinct from fieldValues.customerName' });
        expect(exported.rows).toHaveLength(1);
        expect(exported.total).toBe(1);
        expect(cells['מספר פנייה']).toBe(ticket.ticketNumber);
        expect(cells['סטטוס']).toBe('סגורה');
        const identity = await dbRead('tickets', { _id: new ObjectId(ticket.id) }, { createdBy: 1, 'fieldValues.customerName': 1 });
        expect(closed.fresh.creator.id).toBe(f.users[0].id);
        expect(String(identity[0].createdBy)).toBe(f.users[0].id);
        expect(identity[0].fieldValues.customerName).toBe(f.label);
        expect(cells['נוצרה על ידי']).toBe(f.users[0].name);
        expect(dashboard.inquiries.find(item => item.ticketId === ticket.id)?.requester).toBe(cells['נוצרה על ידי']);
        expect(cells['נושא הפנייה']).toBe(closed.fresh.subject);
        const exportedRecord = await persisted(dest, ticket);
        expect(exportedRecord.fresh.id).toBe(ticket.id);
        expect(exportedRecord.fresh.status).toBe('CLOSED');
        evidence.steps.push({ scenarioIds: ['DASH-08'], action: 'actual destination dashboard XLSX preserves canonical closed ticket identity and displayed values', file: `assertions/${exportName}`, canonicalTicketId: ticket.id, ticketNumber: ticket.ticketNumber, row: cells, freshVersion: exportedRecord.fresh.version });
        await assignee.getByTestId('ticket-chat-close').click(); await assignee.getByTestId('ticket-details-close').click(); await navigate(assignee, 'המשימות שלי'); await assignee.getByPlaceholder('חיפוש לפי מספר פנייה, נושא או תיאור...').fill(ticket.ticketNumber); await expect(assignee.getByTestId('board-item-row')).toHaveCount(0);
        evidence.steps.push({ scenarioIds: ['XFER-01', 'TICKET-03', 'CHAT-05', 'BOARD-03', 'DASH-01'], action: 'pending transfer, accept, chat continuity, close, reload history and exact destination dashboard', pending, accepted, closed, dashboard });
        await shot(dest, `JOURNEY-02-${ticket.id}-dashboard`);
        // Complete this same connected record through permanent deletion, with
        // no reseed. The administrator page has stayed authenticated throughout.
        const oldCreator = f.users[0].id;
        const historicalBefore = await dbRead('ticketHistory', { ticketId: new ObjectId(ticket.id) }, { ticketId: 1, actorUserId: 1, eventType: 1 });
        await page.getByRole('button', { name: 'חזרה לבחירת חדרים', exact: true }).click();
        await require('./helpers.cjs').openUsers(page);
        await page.getByRole('textbox', { name: 'חיפוש לפי שם או מספר אישי', exact: true }).fill(f.users[0].name);
        await page.getByRole('button', { name: 'חפש', exact: true }).click();
        await page.locator('article').filter({ has: page.getByRole('heading', { name: f.users[0].name, exact: true }) }).getByRole('button', { name: 'ניהול משתמש', exact: true }).click();
        await page.getByRole('button', { name: 'מחק משתמש לצמיתות', exact: true }).click();
        const deletion = responseFor(page, `/api/users/${oldCreator}`, 'DELETE');
        await page.getByRole('dialog', { name: 'מחיקת משתמש לצמיתות', exact: true }).getByRole('button', { name: 'אישור מחיקה לצמיתות', exact: true }).click();
        expect((await deletion).status()).toBe(200);
        expect(await dbRead('users', { _id: new ObjectId(oldCreator) }, { displayName: 1 })).toHaveLength(0);
        expect(await dbRead('organizationMemberships', { userId: new ObjectId(oldCreator) }, { userId: 1 })).toHaveLength(0);
        expect(historicalBefore.length).toBeGreaterThan(0);
        const historicalAfter = await dbRead('ticketHistory', { ticketId: new ObjectId(ticket.id) }, { ticketId: 1, actorUserId: 1, eventType: 1 });
        expect(historicalAfter).toEqual(historicalBefore);
        const retained = await dbRead('tickets', { _id: new ObjectId(ticket.id) }, { createdBy: 1, ticketNumber: 1, status: 1 });
        expect(String(retained[0].createdBy)).toBe(oldCreator); expect(retained[0].ticketNumber).toBe(ticket.ticketNumber);
        const replacement = await api(page, '/api/users', 'POST', { personalNumber: f.users[0].number, displayName: 'Synthetic replacement after journey deletion', role: 'ROOM_USER', scope: { scopeType: 'ROOM', scopeId: destination.id, systemId: runtime.ids.system, environmentId: runtime.ids.environment, subEnvironmentId: runtime.ids.subEnvironment, roomId: destination.id } });
        expect(replacement.ok, JSON.stringify(replacement)).toBe(true); expect(replacement.data.id).not.toBe(oldCreator);
        expect(String((await dbRead('tickets', { _id: new ObjectId(ticket.id) }, { createdBy: 1 }))[0].createdBy)).toBe(oldCreator);
        evidence.steps.push({ scenarioIds: ['USER-DELETE', 'HISTORY-RETAINED'], action: 'UI permanent creator deletion, physical account/membership removal, retained historical IDs and distinct replacement ID', oldCreator, replacementId: replacement.data.id, historicalBefore, historicalAfter, retained });
        record(`JOURNEY-02-${ticket.id}`, evidence);
    } finally { for (const context of contexts) await context.close(); }
});

test('[FORM-03-priority] real API dependent priority update preserves unrelated historical answers', async ({ page }) => {
    const f = await fixture(page, { fields: [
        { id: 'qa-priority-child', name: 'QA Priority child', type: 'select', options: ['Escalated'], parentId: 'priority', dependencyMap: { 'גבוהה-1': ['Escalated'], 'נמוכה-3': [] }, required: true },
        { id: 'qa-unrelated', name: 'QA unrelated', type: 'text', required: false }
    ] });
    const result = await api(page, '/api/tickets', 'POST', { roomId: f.room.id, subject: f.label, description: f.label, priority: 'HIGH', fieldValues: { customerId: f.customer, 'qa-priority-child': 'Escalated', 'qa-unrelated': 'Preserve me' } }); expect(result.ok, JSON.stringify(result)).toBe(true);
    const update = await api(page, `/api/tickets/${result.data.id}`, 'PATCH', { priority: 'LOW' }, result.data.version); expect(update.ok, JSON.stringify(update)).toBe(true);
    const saved = await persisted(page, result.data); expect(saved.fresh.fieldValues['qa-priority-child']).toBe(''); expect(saved.fresh.fieldValues['qa-unrelated']).toBe('Preserve me'); expect(saved.fresh.fieldValues).not.toHaveProperty('priority');
    expect(saved.db.fieldValues).toEqual(saved.fresh.fieldValues);
    const invalid = await api(page, `/api/tickets/${result.data.id}`, 'PATCH', { priority: 'HIGH' }, saved.fresh.version); expect(invalid.status).toBe(400); expect(invalid.code).toBe('INVALID_DEPENDENT_FIELD_VALUE');
    const after = await persisted(page, result.data); expect(after.fresh.priority).toBe('LOW'); expect(after.fresh.version).toBe(saved.fresh.version);
    record(`FORM-03-priority-${result.data.id}`, { evidenceType: 'REAL_AUTHORIZED_API_DB', saved, invalid, after, limitation: 'Supplemental server enforcement path, not counted as a browser priority-edit journey' });
});


