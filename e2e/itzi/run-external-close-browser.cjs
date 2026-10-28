'use strict';
const fs = require('node:fs'), path = require('node:path');
const { startAcceptanceBrowser, navigate, ok, expect, request, body, ingest, person, id } = require('./acceptance-browser-runtime.cjs');
const User = require('../../tamar-server/src/modules/users/models/User.js');
const Ticket = require('../../tamar-server/src/modules/tickets/models/Ticket.js');
const TicketHistory = require('../../tamar-server/src/modules/tickets/models/TicketHistory.js');
const { Intake } = require('../../tamar-server/src/modules/itzi/models.js');
const output = process.env.TAMAR_ITZI_TEST_OUTPUT;
if (!output || !process.env.TAMAR_TEST_OWNERSHIP) throw Error('Run through run-isolated.cjs');
const report = { kind: 'actual Tamar browser + real HTTP + owned Mongo replica; synthetic signed IdP only', tests: [], screenshots: [], pageErrors: [], apiResponses: [], limitations: ['Operations desktop app and organizational IdP NOT RUN', 'Ticket change-history tab is intentionally absent by prior UI design; history verified through real HTTP and Mongo'] };
let env, page, fixture, runtime, intakeId, ticket, beforeSource, externalToken, externalSubject, closed;
const save = (name, value) => fs.writeFileSync(path.join(output, name + '.json'), JSON.stringify(value, null, 2));
const screenshot = async name => { const file = path.join(output, name + '.png'); await page.screenshot({ path: file }); report.screenshots.push(file); };
async function step(name, fn) {
    try { await fn(); report.tests.push({ name, status: 'PASS' }); console.log('PASS ' + name); }
    catch (error) { report.tests.push({ name, status: 'FAIL', error: error.stack }); console.error('FAIL ' + name + ': ' + error.message); await screenshot('failure-' + report.tests.length).catch(() => {}); fs.writeFileSync(path.join(output, 'failure-' + report.tests.length + '.txt'), await page.locator('body').ariaSnapshot().catch(() => '')); }
    save('external-close-browser-report', report);
}
const staff = () => ({ token: fixture.users.manager.token });
async function getTicket() { return ok(await request(runtime, `/api/tickets/${ticket.id}`, staff())); }
async function openTicket(view = 'closed') {
    await navigate(page, view);
    await page.getByPlaceholder('חיפוש לפי מספר פנייה, נושא או תיאור...').fill(ticket.ticketNumber);
    const row = page.getByTestId('board-item-row').filter({ hasText: ticket.ticketNumber }); await expect(row).toBeVisible();
    const button = row.getByRole('button', { name: 'צפה בפנייה', exact: true }); await button.focus(); await page.keyboard.press('Enter');
    const modal = page.getByTestId('ticket-details-modal'); await expect(modal).toBeVisible(); return modal;
}
async function closeModal() { const button = page.getByTestId('ticket-details-close'); if (await button.count()) { await button.focus(); await page.keyboard.press('Enter'); await expect(page.getByTestId('ticket-details-modal')).toHaveCount(0); } }
async function verifyDashboard(expectedOpen, expectedHandled) {
    await navigate(page, 'dashboard'); await expect(page.locator('.dashboard-page-v4b')).toBeVisible();
    await expect(page.locator('.tamar-claude-kpi').filter({ has: page.getByText('פניות פתוחות', { exact: true }) }).locator('.tamar-claude-kpi__value')).toHaveText(String(expectedOpen));
    await expect(page.locator('.tamar-claude-kpi').filter({ has: page.getByText('טופלו לאחרונה', { exact: true }) }).locator('.tamar-claude-kpi__value')).toHaveText(String(expectedHandled));
}
async function main() {
    env = await startAcceptanceBrowser({ report }); ({ runtime, fixture } = env); ({ page } = await env.createPage());
    await step('U01 real intake UI review and approval establishes owned Ticket without creating a local requester user', async () => {
        const client = ok(await request(runtime, `/api/itzi/clients/${fixture.client.id}/scopes`, { token: fixture.users.super.token, method: 'PUT', body: { expectedVersion: fixture.client.version, scopes: ['intake:write', 'intake:read', 'inquiries:self', 'inquiries:self:close'] } }));
        report.closeScopeGrantedExplicitly = Boolean(client);
        const policy = { mode: 'select', fieldId: 'priority', options: ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'].map(value => ({ value, duration: { value: 2, unit: 'days' } })) };
        const preview = ok(await request(runtime, `/api/sla/rooms/${id(fixture.rooms[0])}/preview`, { ...staff(), method: 'POST', body: { policy } }));
        ok(await request(runtime, `/api/sla/rooms/${id(fixture.rooms[0])}`, { ...staff(), method: 'PUT', body: { policy, expectedVersion: preview.expectedVersion, settingsVersion: preview.settingsVersion, previewToken: preview.previewToken } }));
        externalSubject = 'external-ui-' + path.basename(output); externalToken = await person(externalSubject);
        const payload = body(fixture, { subject: 'קבלה וסגירה חיצונית ללא משתמש מקומי', requester: { claimedPersonalNumber: '0012345', displayName: 'מבקש חיצוני סינתטי', phone: '0501234567' } });
        const receipt = ok(await ingest(runtime, fixture, payload, externalToken)); intakeId = receipt.intakeRequestId; beforeSource = await Intake.findById(intakeId).lean();
        await navigate(page, 'intake'); await expect(page.getByTestId('itzi-inbox')).toBeVisible();
        const row = page.locator(`[data-testid="board-item-row"][data-board-item-id="${intakeId}"]`); await expect(row).toBeVisible(); await row.getByRole('button', { name: 'בדיקת בקשה', exact: true }).click();
        const review = page.getByTestId('intake-review-dialog'); await expect(review).toBeVisible();
        await expect(review.getByRole('textbox', { name: 'שם לקוח', exact: true })).toHaveValue('מבקש חיצוני סינתטי');
        await screenshot('intake-review-before-approval');
        const approvedResponse = page.waitForResponse(response => new URL(response.url()).pathname.endsWith(`/${intakeId}/approve`) && response.request().method() === 'POST');
        await review.getByTestId('intake-approve').click(); const response = await approvedResponse; expect(response.status()).toBe(200); const approved = (await response.json()).data;
        ticket = { id: approved.linkedInquiryId }; ticket = await getTicket(); expect(ticket.status).toBe('OPEN'); expect(ticket.sla.status).toBe('within');
        await review.getByTestId('intake-open-linked').click(); await expect(page.getByTestId('ticket-details-modal')).toBeVisible();
        await expect(page.getByTestId('ticket-closure-summary')).toHaveCount(0); await closeModal();
        const localUsers = await User.countDocuments({ 'externalIdentity.subject': externalSubject }); expect(localUsers).toBe(0);
        const self = ok(await request(runtime, '/api/integrations/itzi/v2/me/inquiries', { credential: fixture.credential, personToken: externalToken }));
        expect(self.items.map(item => item.id)).toEqual([ticket.id]); expect(self.items[0].canClose).toBe(true);
        save('approved-owned-ticket', { ticket, publicInquiry: self.items[0], requesterLocalUserCount: localUsers, externalSubject });
    });
    await step('U02 external own close updates an already open Tamar details view through realtime with actor, summary, time and SLA', async () => {
        await verifyDashboard(1, 0); await openTicket('open');
        const command = { expectedVersion: ticket.version, closureSummary: 'החיבור חזר לפעול; המבקש אימת שהתקלה נפתרה.' };
        const response = await request(runtime, `/api/integrations/itzi/v2/me/inquiries/${ticket.id}/close`, { credential: fixture.credential, personToken: externalToken, method: 'POST', body: command });
        expect(response.status).toBe(200); closed = ok(response); expect(closed.status).toBe('CLOSED'); expect(closed.canClose).toBe(false);
        const modal = page.getByTestId('ticket-details-modal');
        await expect(modal.getByText('הפנייה נסגרה', { exact: true })).toBeVisible();
        await expect(page.getByTestId('ticket-closure-actor')).toHaveText('מבקש הפנייה (IT-Zi)');
        await expect(page.getByTestId('ticket-closure-summary')).toContainText(command.closureSummary);
        await expect(page.getByTestId('ticket-closure-summary').locator('time')).toHaveAttribute('datetime', closed.closedAt);
        await expect(modal.getByRole('button', { name: 'סגירת פנייה', exact: true })).toHaveCount(0);
        await expect(modal.locator('.tamar-sla-details')).toContainText('נסגרו בזמן');
        await modal.getByRole('button', { name: 'היסטוריית SLA', exact: true }).click();
        await expect(modal.locator('.tamar-sla-events')).toContainText('נסגרה פנייה'); await screenshot('external-close-realtime-light');
        const stored = await getTicket(); expect(stored.closure.closedBy).toBe(null); expect(stored.closure.actor.kind).toBe('EXTERNAL_REQUESTER'); expect(stored.sla.status).toBe('closed_met');
        const history = ok(await request(runtime, `/api/tickets/${ticket.id}/history`, staff())); const event = history.items.find(item => item.eventType === 'TICKET_CLOSED');
        expect(event.actor.userId).toBe(null); expect(event.actor.displayName).toBe('מבקש הפנייה (IT-Zi)');
        const document = await Ticket.findById(ticket.id).lean(); expect(document.closedBy).toBe(null); expect(document.closedByExternal).toBeTruthy();
        const audit = await TicketHistory.find({ ticketId: ticket.id, eventType: 'TICKET_CLOSED' }).lean(); expect(audit).toHaveLength(1);
        const source = await Intake.findById(intakeId).lean(); expect(source.rawPayload).toEqual(beforeSource.rawPayload); expect(source.payloadFingerprint).toBe(beforeSource.payloadFingerprint);
        save('external-close-proof', { public: closed, ticket: stored, history, requesterLocalUserCount: await User.countDocuments({ 'externalIdentity.subject': externalSubject }), oneClosedEvent: audit.length, sourceUnchanged: true });
        await closeModal();
    });
    await step('U03 closed/open lists, counts and dashboard agree after navigation and reload', async () => {
        await navigate(page, 'open'); await page.getByPlaceholder('חיפוש לפי מספר פנייה, נושא או תיאור...').fill(ticket.ticketNumber);
        await expect(page.getByTestId('board-item-row').filter({ hasText: ticket.ticketNumber })).toHaveCount(0);
        const rows = {};
        for (const board of ['OPEN', 'CLOSED']) { rows[board] = ok(await request(runtime, `/api/rooms/${id(fixture.rooms[0])}/boards/${board}/items`, staff())); }
        expect(rows.OPEN.items).toHaveLength(0); expect(rows.CLOSED.items.map(item => item.ticket.id)).toEqual([ticket.id]); save('closed-board-counts', rows);
        await openTicket('closed'); await expect(page.getByTestId('ticket-closure-actor')).toHaveText('מבקש הפנייה (IT-Zi)'); await closeModal();
        await verifyDashboard(0, 1); await screenshot('external-close-dashboard'); await page.reload(); await verifyDashboard(0, 1);
        await openTicket('closed'); await expect(page.getByTestId('ticket-closure-summary').locator('time')).toHaveAttribute('datetime', closed.closedAt); await closeModal();
    });
    await step('U04 light/dark RTL closure at desktop and narrow viewport, keyboard actions and reload', async () => {
        for (const theme of ['light', 'dark']) for (const viewport of [{ width: 1208, height: 588 }, { width: 390, height: 844 }]) {
            const previous = page; const created = await env.createPage({ theme, viewport }); page = created.page;
            await openTicket('closed'); const modal = page.getByTestId('ticket-details-modal'), summary = page.getByTestId('ticket-closure-summary');
            await expect(summary).toBeVisible(); await expect(page.getByTestId('ticket-closure-actor')).toHaveText('מבקש הפנייה (IT-Zi)');
            expect(await modal.evaluate(element => getComputedStyle(element).direction)).toBe('rtl');
            expect(await summary.evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
            const bounds = await modal.boundingBox(); expect(bounds.x).toBeGreaterThanOrEqual(0); expect(bounds.x + bounds.width).toBeLessThanOrEqual(viewport.width + 1);
            await screenshot(`closed-${theme}-${viewport.width}x${viewport.height}`); await closeModal();
            await created.context.close(); page = previous;
        }
    });
    await step('U05 normal staff reopen after external close clears closure and restores OPEN, SLA and requester capability', async () => {
        const modal = await openTicket('closed'); await modal.getByRole('button', { name: 'החזרה לפתוחות', exact: true }).click();
        const response = page.waitForResponse(result => new URL(result.url()).pathname.endsWith(`/${ticket.id}/reopen`) && result.request().method() === 'POST');
        const confirm = page.getByTestId('confirm-reopen-inquiry'); await confirm.focus(); await page.keyboard.press('Enter'); expect((await response).status()).toBe(200);
        await closeModal(); ticket = await getTicket(); expect(ticket.status).toBe('OPEN'); expect(ticket.closure).toBe(null); expect(ticket.sla.status).toBe('within');
        await openTicket('open'); await expect(page.getByTestId('ticket-closure-summary')).toHaveCount(0); await expect(page.getByTestId('ticket-details-modal').getByText('הפנייה נפתחה מחדש', { exact: true })).toBeVisible(); await closeModal();
        const publicTicket = ok(await request(runtime, `/api/integrations/itzi/v2/me/inquiries/${ticket.id}`, { credential: fixture.credential, personToken: externalToken })); expect(publicTicket.canClose).toBe(true); expect(publicTicket.closedAt).toBe(null);
        await verifyDashboard(1, 0); save('staff-reopen-proof', { ticket, publicTicket });
    });
    await step('U06 normal staff UI close regression records local actor, SLA/history and safe closure display after reload', async () => {
        const modal = await openTicket('open'); await modal.getByRole('button', { name: 'סגירת פנייה', exact: true }).click();
        const layer = page.locator('[data-tamar-inquiry-layer="close"]'); await layer.getByRole('textbox', { name: 'סיכום טיפול / פתרון' }).fill('הצוות בדק וסגר מחדש לאחר אימות הטיפול.');
        const response = page.waitForResponse(result => new URL(result.url()).pathname.endsWith(`/${ticket.id}/close`) && result.request().method() === 'POST');
        const confirm = layer.getByRole('button', { name: 'סגור פנייה', exact: true }); await confirm.focus(); await page.keyboard.press('Enter'); expect((await response).status()).toBe(200);
        await closeModal(); await page.reload(); await expect(page.locator('.dashboard-page-v4b')).toBeVisible(); await openTicket('closed');
        await expect(page.getByTestId('ticket-closure-actor')).toHaveText('משתמש תמר'); await expect(page.getByTestId('ticket-closure-summary')).toContainText('הצוות בדק וסגר מחדש');
        const stored = await getTicket(); expect(stored.closure.closedBy).toBe(fixture.users.manager.id); expect(stored.closure.source).toBeUndefined(); expect(stored.sla.status).toBe('closed_met');
        const history = ok(await request(runtime, `/api/tickets/${ticket.id}/history`, staff()));
        const events = history.items.filter(event => event.eventType === 'TICKET_CLOSED'); expect(events).toHaveLength(2); expect(events.filter(event => event.actor.userId === fixture.users.manager.id)).toHaveLength(1);
        await screenshot('staff-close-reloaded'); await closeModal(); await verifyDashboard(0, 1); save('staff-close-proof', { ticket: stored, history });
    });
    await step('U07 super-admin control-center audit preserves external and staff actors in real HTTP and UI after reload', async () => {
        const audit = ok(await request(runtime, `/api/control-center?roomId=${id(fixture.rooms[0])}`, { token: fixture.users.super.token }));
        const closedEvents = audit.auditEvents.filter(event => event.type === 'TICKET_CLOSED' && event.entity === ticket.ticketNumber);
        expect(closedEvents).toHaveLength(2); expect(closedEvents.map(event => event.actor).sort()).toEqual(['בודק manager', 'מבקש הפנייה (IT-Zi)'].sort());
        save('control-center-audit-proof', { auditEvents: closedEvents });
        const previous = page, admin = await env.createPage({ actor: 'super' }); page = admin.page;
        await navigate(page, 'super_admin'); await page.getByRole('button', { name: 'יומן שינויים', exact: true }).click();
        await page.getByPlaceholder('חיפוש לפי משתמש, חדר או פנייה...').fill(ticket.ticketNumber);
        const row = page.getByRole('button').filter({ hasText: 'מבקש הפנייה (IT-Zi)' }).filter({ hasText: ticket.ticketNumber }); await expect(row).toHaveCount(1);
        await row.focus(); await page.keyboard.press('Enter');
        const drawer = page.locator('aside').filter({ has: page.getByRole('button', { name: 'סגור חלונית', exact: true }) });
        await expect(drawer).toContainText('מבקש הפנייה (IT-Zi)'); await expect(drawer).toContainText(ticket.ticketNumber); await screenshot('external-close-control-center-audit');
        await drawer.getByRole('button', { name: 'סגור חלונית', exact: true }).click(); await page.reload();
        await page.getByPlaceholder('חיפוש לפי משתמש, חדר או פנייה...').fill(ticket.ticketNumber); await expect(row).toHaveCount(1);
        await admin.context.close(); page = previous;
    });
    report.pass = report.tests.filter(test => test.status === 'PASS').length; report.fail = report.tests.filter(test => test.status === 'FAIL').length; report.complete = true;
    if (report.fail || report.pageErrors.length || report.apiResponses.some(response => response.status >= 500)) process.exitCode = 1;
}
main().catch(error => { report.fatal = error.stack; console.error(error); process.exitCode = 1; }).finally(async () => { save('external-close-browser-report', report); await env?.close(); });
