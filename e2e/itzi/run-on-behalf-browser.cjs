'use strict';
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const Ticket = require('../../tamar-server/src/modules/tickets/models/Ticket.js');
const { startAcceptanceBrowser, navigate, ok, expect, request, id, body, ingest, detail, person } = require('./acceptance-browser-runtime.cjs');
const output = process.env.TAMAR_ITZI_TEST_OUTPUT;
if (!output || !process.env.TAMAR_TEST_OWNERSHIP) throw Error('Owned isolated runner required');
const report = { tests: [], pageErrors: [], apiResponses: [], screenshots: [], limitations: ['Synthetic signed identities; organizational IdP and real IT-Zi client not connected'] };
let env, page, context, fixture, runtime, client, received, ticket, originalRawHash, tokenA, tokenB, tokenC;
const hash = value => crypto.createHash('sha256').update(typeof value === 'string' || Buffer.isBuffer(value) ? value : JSON.stringify(value)).digest('hex');
const persist = () => fs.writeFileSync(path.join(output, 'on-behalf-browser-report.json'), JSON.stringify(report, null, 2));
async function shot(name) { const file = path.join(output, `${name}.png`); await page.screenshot({ path: file }); report.screenshots.push(file); }
async function step(name, action) { try { await action(); report.tests.push({ name, status: 'PASS' }); console.log('PASS ' + name); } catch (error) { report.tests.push({ name, status: 'FAIL', error: error.stack }); await shot('on-behalf-failure').catch(() => {}); fs.writeFileSync(path.join(output, 'failure-view.txt'), await page.locator('body').ariaSnapshot().catch(() => '')); throw error; } finally { persist(); } }
const staff = actor => ({ token: fixture.users[actor || 'super'].token });
const review = () => page.getByTestId('intake-review-dialog');
const source = () => page.getByTestId('itzi-request-context').filter({ visible: true });
const stored = () => detail(runtime, fixture, received).then(ok);
const mine = async (token, intake = false) => ok(await request(runtime, `/api/integrations/itzi/v2/me/${intake ? 'intake-requests' : 'inquiries'}`, { credential: client.credential, personToken: token }));
async function openReview(status = 'PENDING') { await navigate(page, 'intake'); await page.getByTestId('intake-status-filter').selectOption(status); await page.locator(`[data-board-item-id="${received.intakeRequestId}"]`).getByRole('button', { name: 'בדיקת בקשה', exact: true }).click(); await expect(review()).toBeVisible(); await expect(source()).toBeVisible(); }
async function bind(token) { const panel = source(); const controls = panel.locator('details'); if (!await controls.evaluate(element => element.open)) await controls.locator('summary').click(); const input = panel.getByLabel('אסימון זהות חתום של הפונה', { exact: true }); await input.fill(token); await panel.getByRole('button', { name: 'אימות ושיוך הפונה', exact: true }).click(); await expect(input).toHaveValue(''); }
async function openTicket(contextError = false, view = 'open') { await navigate(page, view); await page.getByPlaceholder('חיפוש לפי מספר פנייה, נושא או תיאור...').fill(ticket.ticketNumber); await page.getByTestId('board-item-row').filter({ hasText: ticket.ticketNumber }).getByRole('button', { name: 'צפה בפנייה', exact: true }).click(); await expect(page.getByTestId('ticket-details-modal')).toBeVisible(); await expect(contextError ? page.getByTestId('itzi-context-load-error') : source()).toBeVisible(); }
async function download(expectedBytes) { const pending = page.waitForEvent('download'); await page.getByRole('button', { name: 'הורדת קובץ HTML', exact: true }).click(); const result = await pending; const bytes = fs.readFileSync(await result.path()); expect(bytes).toEqual(expectedBytes); report.downloads ||= []; report.downloads.push({ filename: result.suggestedFilename(), sha256: hash(bytes), bytes: bytes.length }); }
async function main() {
    env = await startAcceptanceBrowser({ report }); ({ runtime, fixture } = env); runtime.services.itziOperations.realtimePublisher.setIo(env.io);
    client = await runtime.services.itziService.registerClient(fixture.users.super.id, { name: 'On-behalf browser synthetic client', environmentIds: [id(fixture.environment)], scopes: ['intake:write', 'intake:read', 'intake:on-behalf', 'intake:reports', 'inquiries:self', 'inquiries:self:close', 'professional:inquiries', 'professional:inquiries:close'] });
    tokenA = await person('verified-submitter-A', { displayName: 'שם זהה סינתטי' }); tokenB = await person('verified-requester-B', { displayName: 'שם זהה סינתטי' }); tokenC = await person('verified-requester-C', { displayName: 'שם זהה סינתטי' });
    const payload = body(fixture, { subject: 'דיווח עבור אדם אחר — בדיקת דפדפן', requester: { claimedPersonalNumber: '0001777', displayName: 'שם זהה סינתטי', phone: '0507777777' }, device: { hostname: 'FAULTY-B', appVersion: 'support-3.3.15' }, diagnostics: [], submission: { mode: 'ON_BEHALF', deviceRelationship: 'OTHER_DEVICE', diagnosticsSource: 'NOT_COLLECTED', sendingDevice: { hostname: 'SENDING-A', os: 'SenderOS' } } });
    received = ok(await ingest(runtime, { ...fixture, credential: client.credential }, payload, tokenA)); originalRawHash = hash((await stored()).rawPayload);
    ({ page, context } = await env.createPage({ actor: 'super' }));
    await step('OB01 source distinguishes verified submitter, reported requester and different devices before any binding or file', async () => {
        await openReview(); const panel = source(); await expect(panel.getByText('verified-submitter-A', { exact: true })).toBeVisible(); await expect(panel.getByText('0001777', { exact: true })).toBeVisible();
        await expect(panel.getByText('זהות הפונה טרם אומתה', { exact: true })).toBeVisible(); await expect(panel.getByText('FAULTY-B', { exact: true })).toBeVisible(); await expect(panel.getByText('SENDING-A', { exact: true })).toBeVisible();
        await expect(panel.locator('div').filter({ has: page.locator('dt', { hasText: 'מערכת הפעלה של מחשב התקלה' }) }).last().locator('dd')).toHaveText('לא נמסר');
        await expect(panel.getByText('לא נאסף אבחון של מחשב התקלה', { exact: true })).toBeVisible(); await expect(review().locator('.operations-report-link')).toHaveCount(0);
        expect((await mine(tokenA, true)).items).toHaveLength(0); expect((await mine(tokenB, true)).items).toHaveLength(0); await shot('on-behalf-unverified-light');
    });
    await step('OB02 invalid proof grants no ownership and is cleared; signed B proof binds only B before approval', async () => {
        await bind('not-a-signed-token'); await expect(source().getByRole('alert')).toBeVisible(); await expect(source().getByText('זהות הפונה טרם אומתה', { exact: true })).toBeVisible(); expect((await mine(tokenB, true)).items).toHaveLength(0);
        await bind(tokenB); await expect(source().getByText('verified-requester-B', { exact: true })).toBeVisible(); await expect(source().getByText('זהות הפונה מאומתת ומשויכת', { exact: true })).toBeVisible();
        expect((await mine(tokenB, true)).items.some(item => item.intakeRequestId === received.intakeRequestId || item.id === received.intakeRequestId)).toBe(true); expect((await mine(tokenA, true)).items).toHaveLength(0);
        expect(hash((await stored()).rawPayload)).toBe(originalRawHash); await shot('on-behalf-bound-before-approval');
    });
    await step('OB03 no-file approval creates normal LOW ticket and retains explicit source context and B ownership', async () => {
        await expect(review().getByTestId('intake-approve')).toBeEnabled(); await review().getByTestId('intake-approve').click(); await expect(review().getByTestId('intake-open-linked')).toBeVisible();
        const row = await stored(); ticket = ok(await request(runtime, `/api/tickets/${row.linkedInquiryId}`, staff())); expect(ticket.priority).toBe('LOW'); expect(String((await Ticket.findById(ticket.id).lean()).createdBy)).toBe(fixture.users.super.id);
        expect((await mine(tokenB)).items.some(item => item.id === ticket.id)).toBe(true); expect((await mine(tokenA)).items).toHaveLength(0);
        await review().getByTestId('intake-open-linked').click(); await expect(page.getByTestId('ticket-details-modal')).toBeVisible(); await expect(source().getByText('verified-submitter-A', { exact: true })).toBeVisible(); await expect(source().getByText('verified-requester-B', { exact: true })).toBeVisible(); await shot('on-behalf-created-ticket');
        await page.getByTestId('ticket-details-close').click(); await page.keyboard.press('Escape');
    });
    await step('OB04 source report downloads exact current bytes; replacement invalidates old preview/version', async () => {
        const pattern = `**/api/itzi/inquiries/${ticket.id}/request-context`;
        await page.route(pattern, route => route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ success: false, error: { code: 'SYNTHETIC_TEMPORARY_FAILURE' } }) }));
        await openTicket(true); await expect(source()).toHaveCount(0); await page.unroute(pattern);
        report.expectedFailures = ['One simulated 503 request-context response proves explicit error/retry instead of silent absence'];
        await page.getByRole('button', { name: 'טעינה מחדש של מקור הבקשה', exact: true }).click(); await expect(source()).toBeVisible();
        const modal = page.getByTestId('ticket-details-modal'); await modal.getByRole('button', { name: 'עריכת פנייה', exact: true }).click();
        const bytesA = Buffer.from('\ufeff<html dir="rtl"><body><h1>מקור א</h1><script>parent.__sourceMustNotRun=true</script></body></html>');
        await page.getByTestId('operations-upload-ISSUE_REPORT').locator('input[type=file]').setInputFiles({ name: 'source-a.html', mimeType: 'text/html', buffer: bytesA }); await expect(page.getByTestId('operations-upload-ISSUE_REPORT').getByRole('status')).toContainText('הקובץ נשמר');
        await modal.getByTestId('operations-report-ISSUE_REPORT').click(); await expect(page.getByTestId('operations-report-viewer').locator('iframe')).toBeVisible(); await download(bytesA); expect(await page.evaluate(() => Boolean(window.__sourceMustNotRun))).toBe(false);
        const metadata = ok(await request(runtime, `/api/itzi/operations/inquiry/${ticket.id}/reports`, staff())); const old = metadata.items.find(item => item.kind === 'ISSUE_REPORT'), bytesB = Buffer.from('<html dir="rtl"><body><h1>מקור ב</h1></body></html>');
        ok(await request(runtime, `/api/itzi/operations/inquiry/${ticket.id}/reports/ISSUE_REPORT`, { ...staff(), method: 'POST', rawBody: bytesB, headers: { 'Content-Type': 'text/html; charset=utf-8', 'X-ITZI-Report-Id': crypto.randomUUID(), 'X-ITZI-Report-Version': String(old.version) } }));
        await expect(page.getByTestId('operations-report-viewer').getByRole('alert')).toBeVisible(); await expect(page.getByRole('button', { name: 'הורדת קובץ HTML', exact: true })).toBeDisabled();
        expect((await request(runtime, `/api/itzi/operations/inquiry/${ticket.id}/reports/${old.id}/source?version=${old.version}`, staff())).status).toBe(409);
        await page.getByRole('button', { name: 'סגירת הדוח', exact: true }).click(); await modal.getByTestId('operations-report-ISSUE_REPORT').click(); await download(bytesB); await shot('source-download-current-preview'); await page.getByRole('button', { name: 'סגירת הדוח', exact: true }).click();
        await modal.getByRole('button', { name: 'ביטול', exact: true }).click();
    });
    await step('OB05 approved-ticket binding revocation removes B access; rebind to same-name C changes ownership only via signed proof', async () => {
        const controls = source().locator('details'); await controls.locator('summary').click();
        let releaseTicketRefresh, releaseContextRefresh, contextRefreshEntered = false;
        const ticketRefreshGate = new Promise(resolve => { releaseTicketRefresh = resolve; }), contextRefreshGate = new Promise(resolve => { releaseContextRefresh = resolve; });
        const ticketPattern = `**/api/tickets/${ticket.id}`, contextPattern = `**/api/itzi/inquiries/${ticket.id}/request-context`;
        await page.route(ticketPattern, async route => { await ticketRefreshGate; await route.continue(); });
        await page.route(contextPattern, async route => { contextRefreshEntered = true; await contextRefreshGate; await route.continue(); });
        try {
        let release, finish, entered = false; const gate = new Promise(resolve => { release = resolve; }), complete = new Promise(resolve => { finish = resolve; }); const pattern = `**/api/itzi/intake-requests/${received.intakeRequestId}/requester-binding/revoke`;
        await page.route(pattern, async route => { entered = true; report.revokeVersions = route.request().postDataJSON(); try { await gate; await route.continue(); } finally { finish(); } });
        try { await source().getByRole('button', { name: 'ביטול שיוך הפונה', exact: true }).click(); await expect.poll(() => entered).toBe(true); await expect(page.getByTestId('ticket-details-close')).toBeDisabled(); await page.keyboard.press('Escape'); await expect(page.getByTestId('ticket-details-modal')).toBeVisible(); }
        finally { release(); if (entered) await complete; await page.unroute(pattern); }
        expect(Number.isInteger(report.revokeVersions.expectedTicketVersion)).toBe(true); await expect(source().getByText('שיוך הפונה בוטל', { exact: true })).toBeVisible();
        expect((await request(runtime, `/api/integrations/itzi/v2/me/inquiries/${ticket.id}`, { credential: client.credential, personToken: tokenB })).status).toBe(404);
        const proof = source().getByLabel('אסימון זהות חתום של הפונה', { exact: true }); await proof.fill(tokenC);
        releaseTicketRefresh(); await expect.poll(() => contextRefreshEntered).toBe(true);
        await expect(controls).toHaveAttribute('open', ''); await expect(proof).toHaveValue(tokenC); await expect(proof).toBeDisabled();
        await expect(source().getByRole('button', { name: 'אימות ושיוך הפונה', exact: true })).toBeDisabled();
        releaseContextRefresh(); await expect(proof).toBeEnabled(); await expect(proof).toHaveValue(tokenC);
        await source().getByRole('button', { name: 'אימות ושיוך הפונה', exact: true }).click(); await expect(proof).toHaveValue('');
        await expect(source().getByText('verified-requester-C', { exact: true })).toBeVisible(); expect((await mine(tokenC)).items.some(item => item.id === ticket.id)).toBe(true); expect((await mine(tokenA)).items).toHaveLength(0); expect((await mine(tokenB)).items).toHaveLength(0);
        expect(hash((await stored()).rawPayload)).toBe(originalRawHash); await shot('on-behalf-rebound-ticket');
        report.bindingRefresh = { delayedTicketRefresh: true, delayedContextRefresh: true, detailsStayedOpen: true, proofRetainedOnlyWithinSameIdentityAndVersions: true, writesBlockedDuringRefresh: true };
        } finally { releaseTicketRefresh(); releaseContextRefresh(); await page.unroute(ticketPattern); await page.unroute(contextPattern); }
    });
    await step('OB06 manager sees reported context but cannot administer binding; dark narrow layout remains readable', async () => {
        await context.close(); ({ page, context } = await env.createPage({ actor: 'manager', theme: 'dark', viewport: { width: 390, height: 844 } })); await openTicket();
        await expect(source().getByText('verified-submitter-A', { exact: true })).toBeVisible(); await expect(source().getByText('verified-requester-C', { exact: true })).toBeVisible(); await expect(source().getByText('ניהול שיוך מאומת לפונה', { exact: true })).toHaveCount(0);
        const saved = await stored(); const denied = await request(runtime, `/api/itzi/intake-requests/${received.intakeRequestId}/requester-binding`, { ...staff('manager'), personToken: tokenA, method: 'PUT', body: { expectedVersion: saved.version, expectedTicketVersion: saved.requestContext.ticketVersion } }); expect(denied.status).toBe(403);
        const bounds = await source().boundingBox(); expect(bounds.x).toBeGreaterThanOrEqual(0); expect(bounds.x + bounds.width).toBeLessThanOrEqual(390); await shot('on-behalf-manager-narrow-dark');
        await page.getByTestId('ticket-details-modal').getByTestId('operations-report-ISSUE_REPORT').click();
        const viewer = page.getByTestId('operations-report-viewer'); await expect(viewer.locator('iframe')).toBeVisible();
        const previewBounds = await viewer.boundingBox(); expect(previewBounds.width).toBeGreaterThanOrEqual(356); expect(previewBounds.x + previewBounds.width).toBeLessThanOrEqual(390);
        await expect(viewer.getByRole('button', { name: 'הורדת קובץ HTML', exact: true })).toBeVisible(); await shot('source-download-narrow-dark');
        await page.keyboard.press('Escape'); await expect(viewer).toHaveCount(0); await expect(page.getByTestId('ticket-details-modal')).toBeVisible();
    });
    await step('OB07 professional without local staff closes via professional API; Tamar shows attribution and persisted closure after reload', async () => {
        const professional = await person('external-professional-without-local-account', { displayName: 'איש מקצוע סינתטי', extraClaims: { scope: 'itzi:professional', itzi_environment_ids: [id(fixture.environment)] } });
        const auth = { credential: client.credential, personToken: professional }, base = `/api/integrations/itzi/v2/professional/inquiries/${ticket.id}`;
        const before = ok(await request(runtime, `${base}/details`, auth)); expect(before.canClose).toBe(true);
        const summary = 'סגירה מקצועית סינתטית עבור הפונה המאומת';
        const closed = ok(await request(runtime, `${base}/close`, { ...auth, method: 'POST', body: { expectedVersion: before.version, closureSummary: summary } })); expect(closed.status).toBe('CLOSED');
        const saved = await Ticket.findById(ticket.id).lean(); expect(saved.status).toBe('CLOSED'); expect(saved.closedBy ?? null).toBe(null); expect(saved.closedAt).toBeTruthy();
        const staffDto = ok(await request(runtime, `/api/tickets/${ticket.id}`, staff('manager'))); expect(staffDto.closure.actor.kind).toBe('EXTERNAL_PROFESSIONAL');
        await page.getByTestId('ticket-details-close').click(); await openTicket(false, 'closed');
        await expect(page.getByTestId('ticket-closure-actor')).toHaveText('איש מקצוע (Operations)'); await expect(page.getByTestId('ticket-closure-summary')).toContainText(summary);
        await page.reload({ waitUntil: 'domcontentloaded' }); await expect(page.locator('.dashboard-page-v4b')).toBeVisible(); await openTicket(false, 'closed');
        await expect(page.getByTestId('ticket-closure-actor')).toHaveText('איש מקצוע (Operations)'); await expect(page.getByTestId('ticket-closure-summary').locator('time')).toHaveAttribute('datetime', new Date(saved.closedAt).toISOString());
        await page.getByTestId('ticket-closure-summary').scrollIntoViewIfNeeded(); await shot('professional-closed-ticket');
        expect((await mine(tokenC)).items.find(item => item.id === ticket.id).status).toBe('CLOSED'); expect(hash((await stored()).rawPayload)).toBe(originalRawHash);
        report.professionalClosure = { expectedVersion: before.version, savedVersion: saved.version, closedAt: saved.closedAt, localClosedBy: saved.closedBy ?? null, actorKind: staffDto.closure.actor.kind };
    });
    report.identities = { submitter: 'verified-submitter-A', initiallyBound: 'verified-requester-B', finalBound: 'verified-requester-C' };
    report.records = { intakeId: received.intakeRequestId, inquiryId: ticket.id, ticketNumber: ticket.ticketNumber, rawPayloadHashUnchanged: hash((await stored()).rawPayload) === originalRawHash };
    expect(report.pageErrors).toEqual([]);
}
main().catch(error => { report.fatal = error.stack; console.error(error); process.exitCode = 1; }).finally(async () => { persist(); runtime?.services.itziOperations.realtimePublisher.stop(); await env?.close(); });
