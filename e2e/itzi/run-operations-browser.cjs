'use strict';
// Real Tamar UI and HTTP against only the ownership-checked synthetic Mongo replica.
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const { startAcceptanceBrowser, navigate, ok, expect, request, body, ingest, person, detail, approval, id } = require('./acceptance-browser-runtime.cjs');
const output = process.env.TAMAR_ITZI_TEST_OUTPUT;
if (!output || !process.env.TAMAR_TEST_OWNERSHIP) throw Error('Run through run-isolated.cjs');
const report = { kind: 'Real Tamar browser + HTTP + owned Mongo; simulated professional client and signed synthetic IdP', tests: [], screenshots: [], pageErrors: [], apiResponses: [], limitations: ['Actual Operations code unavailable', 'Organizational identity provider not connected'] };
let env, runtime, fixture, page, context, receipt, inquiry, userToken, professionalA, professionalB, sessions = [], heartbeat, activity;
const save = () => fs.writeFileSync(path.join(output, 'operations-browser-report.json'), JSON.stringify(report, null, 2));
const screenshot = async name => { const file = path.join(output, name + '.png'); await page.screenshot({ path: file }); report.screenshots.push(file); };
async function step(name, fn) {
    try { await fn(); report.tests.push({ name, status: 'PASS' }); console.log('PASS ' + name); }
    catch (error) { report.tests.push({ name, status: 'FAIL', error: error.stack }); console.error('FAIL ' + name + ': ' + error.message); await screenshot('operations-failure-' + report.tests.length).catch(() => {}); fs.writeFileSync(path.join(output, 'operations-failure-' + report.tests.length + '.txt'), await page.locator('body').ariaSnapshot().catch(() => '')); }
    save();
}
const professionalPath = () => `/api/integrations/itzi/v2/professional/intake-requests/${receipt.intakeRequestId}`;
const professionalRequest = (suffix, token, payload, method = 'POST') => request(runtime, professionalPath() + suffix, { credential: fixture.credential, personToken: token, method, body: payload });
async function upload(targetType, targetId, kind, closureVersion) {
    const result = await request(runtime, `/api/integrations/itzi/v2/professional/${targetType}/${targetId}/reports/${kind}`, {
        credential: fixture.credential, personToken: professionalA, method: 'POST', rawBody: '<!doctype html><html dir="rtl"><head><title>דוח סינתטי</title></head><body><h1>דוח בדיקה סינתטי</h1><script>parent.__reportExecuted=true</script><img src="https://report-test.invalid/pixel" onerror="parent.__reportExecuted=true"><p>פרטי דוח בטוחים</p><a href="https://report-test.invalid/escape">קישור אסור</a></body></html>',
        headers: { 'Content-Type': 'text/html; charset=utf-8', 'X-ITZI-Report-Id': crypto.randomUUID(), ...(closureVersion ? { 'X-ITZI-Closure-Version': String(closureVersion) } : {}) }
    });
    return ok(result);
}
async function openInquiry(view = 'open') {
    await navigate(page, view);
    await page.getByPlaceholder('חיפוש לפי מספר פנייה, נושא או תיאור...').fill(inquiry.ticketNumber);
    const row = page.getByTestId('board-item-row').filter({ hasText: inquiry.ticketNumber });
    await expect(row).toBeVisible(); await row.getByRole('button', { name: 'צפה בפנייה', exact: true }).click();
    await expect(page.getByTestId('ticket-details-modal')).toBeVisible();
    return page.getByTestId('ticket-details-modal');
}
async function closeInquiry() { if (await page.getByTestId('ticket-details-close').count()) await page.getByTestId('ticket-details-close').click(); }
async function main() {
    env = await startAcceptanceBrowser({ report }); ({ runtime, fixture } = env);
    activity = runtime.services.itziOperations?.activity;
    if (!activity) throw Error('Operations activity worker missing from final service container');
    runtime.services.itziOperations.realtimePublisher.setIo(env.io);
    runtime.config.itzi.activity = { heartbeatSeconds: 5, ttlSeconds: 30, sweepSeconds: 1 }; activity.start();
    ({ page, context } = await env.createPage());
    await step('O01 configured scopes, synthetic identities, pending intake and neutral unmeasured indicator', async () => {
        ok(await request(runtime, `/api/itzi/clients/${fixture.client.id}/scopes`, { token: fixture.users.super.token, method: 'PUT', body: { expectedVersion: fixture.client.version, scopes: ['intake:write', 'intake:read', 'inquiries:self', 'inquiries:self:close', 'professional:activity', 'professional:reports'] } }));
        userToken = await person('operations-browser-requester');
        const claims = name => ({ scope: 'itzi:professional', name, itzi_environment_ids: [id(fixture.environment)] });
        professionalA = await person('operations-professional-a', { displayName: 'נועה מקצועית', extraClaims: claims('נועה מקצועית') });
        professionalB = await person('operations-professional-b', { displayName: 'דני מקצועי', extraClaims: claims('דני מקצועי') });
        receipt = ok(await ingest(runtime, fixture, body(fixture, { subject: 'בדיקת פעילות ודוחות Operations' }), userToken));
        await navigate(page, 'intake'); const row = page.getByTestId('board-item-row').filter({ hasText: 'בדיקת פעילות ודוחות Operations' });
        await expect(row.getByTestId('operations-activity')).toContainText('—');
        await expect(row.getByTestId('operations-activity')).toHaveAttribute('aria-label', /טרם נאסף/u);
        await expect(page.getByTestId('operations-report-ISSUE_REPORT')).toHaveCount(0);
    });
    await step('O02 report preview is authenticated, sandboxed, keyboard closable and preserves intake draft', async () => {
        await upload('intake-requests', receipt.intakeRequestId, 'ISSUE_REPORT');
        await page.getByRole('button', { name: 'בדיקת בקשה', exact: true }).click();
        const review = page.getByTestId('intake-review-dialog'); await expect(review).toBeVisible();
        const description = review.locator('[data-inquiry-field="description"] textarea'); await description.fill('טיוטה מקומית נשמרת בזמן צפייה בדוח');
        const reportLink = page.getByTestId('operations-report-ISSUE_REPORT'); await reportLink.focus(); await page.keyboard.press('Enter');
        const viewer = page.getByTestId('operations-report-viewer'); await expect(viewer.locator('iframe')).toBeVisible();
        await expect(viewer.locator('iframe')).toHaveAttribute('sandbox', ''); await expect(viewer.locator('iframe')).toHaveAttribute('referrerpolicy', 'no-referrer');
        await expect(viewer.frameLocator('iframe').getByText('פרטי דוח בטוחים')).toBeVisible();
        expect(await page.evaluate(() => Boolean(window.__reportExecuted))).toBe(false);
        await screenshot('operations-issue-preview-light'); await page.keyboard.press('Escape');
        await expect(viewer).toHaveCount(0); await expect(review).toBeVisible(); await expect(description).toHaveValue('טיוטה מקומית נשמרת בזמן צפייה בדוח');
        await review.getByRole('button', { name: 'סגור חלונית', exact: true }).click();
    });
    await step('O03 unique professional presence, explicit WORKING, batched row refresh and accessible names popover', async () => {
        for (const token of [professionalA, professionalA, professionalB]) {
            const session = { id: crypto.randomUUID(), token, sequence: 1 };
            ok(await professionalRequest('/presence/sessions', token, { sessionId: session.id, sequence: 1 })); sessions.push(session);
        }
        sessions[2].sequence++; ok(await professionalRequest(`/presence/sessions/${sessions[2].id}/state`, professionalB, { sequence: sessions[2].sequence, state: 'WORKING', workingReason: 'EXPLICIT_TREATMENT_MODE' }));
        heartbeat = setInterval(() => { for (const session of sessions) { session.sequence++; professionalRequest(`/presence/sessions/${session.id}/heartbeat`, session.token, { sequence: session.sequence }).catch(() => {}); } }, 5000);
        const indicator = page.getByTestId('board-item-row').getByTestId('operations-activity');
        await expect(indicator).toContainText('2'); await expect(indicator).toHaveAttribute('aria-label', /2 אנשי מקצוע/u);
        await indicator.focus(); await page.keyboard.press('Enter'); const popover = page.getByRole('dialog', { name: 'פעילות אנשי מקצוע ב־Operations' });
        await expect(popover.getByText('נועה מקצועית', { exact: true })).toBeVisible(); await expect(popover.getByText('דני מקצועי', { exact: true })).toBeVisible();
        await expect(popover.getByText('בטיפול', { exact: true })).toBeVisible(); await expect(popover.getByText('צופה', { exact: true })).toBeVisible();
        await expect(page.getByTestId('intake-review-dialog')).toHaveCount(0);
        await screenshot('operations-presence-popover-light'); await page.keyboard.press('Escape'); await expect(indicator).toBeFocused();
    });
    await step('O03b socket disconnect immediately marks presence stale and reconnect reloads authorized data', async () => {
        let blocked = true;
        env.io.use((socket, next) => blocked ? next(new Error('synthetic temporarily disconnected')) : next());
        const indicator = page.getByTestId('board-item-row').getByTestId('operations-activity');
        for (const socket of env.io.sockets.sockets.values()) socket.conn.close();
        try { await expect(indicator).toContainText('—'); await expect(indicator).toHaveAttribute('aria-label', /אינה עדכנית/u); await expect(page.locator('.operations-dot--live')).toHaveCount(0); await screenshot('operations-presence-disconnected'); }
        finally { blocked = false; }
        await expect(indicator).toContainText('2', { timeout: 20000 }); await expect(page.locator('.operations-dot--live')).toHaveCount(1);
    });
    await step('O03c induced HTTP 500 preserves known linked indicator as stale and recovers without invented zero', async () => {
        const original = activity.summaries;
        activity.summaries = async () => { throw new Error('Synthetic temporary summary failure'); };
        const indicator = page.getByTestId('board-item-row').getByTestId('operations-activity');
        try { env.io.emit('itzi:activity-changed', { type: 'intake', id: receipt.intakeRequestId }); await expect(indicator).toContainText('—'); await expect(indicator).toHaveAttribute('aria-label', /אינה עדכנית.*2 אנשי מקצוע/u); }
        finally { activity.summaries = original; env.io.emit('itzi:activity-changed', { type: 'intake', id: receipt.intakeRequestId }); }
        await expect(indicator).toContainText('2');
    });
    await step('O04 intake approval preserves Operations resource, reports and counts in the normal inquiry viewer', async () => {
        const current = ok(await detail(runtime, fixture, receipt)); const approved = ok(await approval(runtime, fixture, current));
        inquiry = ok(await request(runtime, `/api/tickets/${approved.linkedInquiryId}`, { token: fixture.users.manager.token }));
        const modal = await openInquiry(); await expect(modal.getByTestId('operations-activity')).toContainText('2');
        await expect(modal.getByText('2 אנשי מקצוע צפו ב־Operations', { exact: true })).toBeVisible();
        await expect(modal.getByTestId('operations-report-ISSUE_REPORT')).toBeVisible(); await expect(modal.getByTestId('operations-report-TREATMENT_REPORT')).toHaveCount(0);
        const fieldBounds = await modal.locator('[data-inquiry-field="description"]').boundingBox(), linkBounds = await modal.getByTestId('operations-report-ISSUE_REPORT').boundingBox();
        expect(linkBounds.y + linkBounds.height).toBeLessThanOrEqual(fieldBounds.y + fieldBounds.height + 1);
        await screenshot('operations-inquiry-light');
        await modal.getByRole('button', { name: 'עריכת פנייה', exact: true }).click();
        const draftDescription = modal.locator('[data-inquiry-field="description"] textarea');
        await draftDescription.fill('טיוטת עריכה של פנייה רגילה — נשמרת בזמן צפייה');
        const scroll = modal.getByTestId('ticket-details-scroll');
        await modal.getByTestId('operations-report-ISSUE_REPORT').scrollIntoViewIfNeeded();
        const scrollBefore = await scroll.evaluate(element => element.scrollTop);
        await modal.getByTestId('operations-report-ISSUE_REPORT').click(); await expect(page.getByTestId('operations-report-viewer').locator('iframe')).toBeVisible();
        await page.getByRole('button', { name: 'סגירת הדוח', exact: true }).click();
        await expect(draftDescription).toHaveValue('טיוטת עריכה של פנייה רגילה — נשמרת בזמן צפייה');
        expect(await scroll.evaluate(element => element.scrollTop)).toBe(scrollBefore);
        await modal.getByRole('button', { name: 'ביטול', exact: true }).click();
        const unchanged = ok(await request(runtime, `/api/tickets/${inquiry.id}`, { token: fixture.users.manager.token })); expect(unchanged.version).toBe(inquiry.version); expect(unchanged.updatedAt).toBe(inquiry.updatedAt);
        await closeInquiry();
    });
    await step('O05 external close followed by treatment upload updates existing Tamar detail; report belongs to current closure', async () => {
        await openInquiry();
        const result = ok(await request(runtime, `/api/integrations/itzi/v2/me/inquiries/${inquiry.id}/close`, { credential: fixture.credential, personToken: userToken, method: 'POST', body: { expectedVersion: inquiry.version, closureSummary: 'התקלה נפתרה ונבדקה בלקוח המדומה.' } }));
        await upload('inquiries', inquiry.id, 'TREATMENT_REPORT', result.version);
        await expect(page.getByTestId('operations-report-TREATMENT_REPORT')).toHaveText('פירוט הטיפול המלא');
        await expect(page.getByTestId('ticket-closure-summary')).toContainText('התקלה נפתרה');
        await page.getByTestId('operations-report-TREATMENT_REPORT').click(); await expect(page.getByTestId('operations-report-viewer').locator('iframe')).toBeVisible(); await screenshot('operations-treatment-preview');
        await page.getByRole('button', { name: 'סגירת הדוח', exact: true }).click(); await closeInquiry();
    });
    await step('O06 dark RTL, reduced-motion and historical treatment link after staff reopen', async () => {
        const created = await env.createPage({ theme: 'dark', viewport: { width: 1208, height: 800 } }); await context.close(); ({ page, context } = created);
        await page.emulateMedia({ reducedMotion: 'reduce' }); const modal = await openInquiry('closed');
        await expect(modal.getByTestId('operations-report-TREATMENT_REPORT')).toBeVisible();
        expect(await modal.locator('.operations-dot--live').evaluate(element => getComputedStyle(element).animationName)).toBe('none');
        await screenshot('operations-inquiry-dark-reduced-motion');
        await modal.getByRole('button', { name: 'החזרה לפתוחות', exact: true }).click();
        await page.getByTestId('confirm-reopen-inquiry').click(); await expect(page.getByTestId('ticket-details-modal')).toHaveCount(0);
        await openInquiry('open'); await expect(page.getByTestId('operations-report-TREATMENT_REPORT')).toContainText('סגירה קודמת');
        await expect(page.getByText(/דוח מסגירה קודמת; אינו מתאר/u)).toBeVisible(); await screenshot('operations-old-treatment-after-reopen'); await closeInquiry();
    });
    await step('O07 measured expiry becomes zero while cumulative total remains; row does not change size', async () => {
        await navigate(page, 'open'); const row = page.getByTestId('board-item-row').filter({ hasText: inquiry.ticketNumber });
        const before = await row.boundingBox(); clearInterval(heartbeat); heartbeat = null;
        await expect(row.getByTestId('operations-activity')).toContainText('0', { timeout: 45000 });
        await expect(row.getByTestId('operations-activity')).toHaveAttribute('aria-label', /2 אנשי מקצוע/u);
        expect((await row.boundingBox()).height).toBe(before.height); await expect(row.locator('.operations-dot--live')).toHaveCount(0);
        await screenshot('operations-measured-zero');
    });
    await step('O08 ordinary unlinked inquiry has no indicator or empty report section; batch list contains no HTML or professional names', async () => {
        const manual = ok(await request(runtime, '/api/tickets', { token: fixture.users.manager.token, method: 'POST', body: {
            roomId: id(fixture.rooms[0]), subject: 'פנייה ידנית ללא קישור Operations', description: 'נתוני בדיקה רגילים בלבד', priority: 'LOW',
            fieldValues: { customerId: '0002244', customerName: 'לקוח ידני סינתטי', phone: '0501234567' }
        } }));
        await navigate(page, 'open'); await page.getByPlaceholder('חיפוש לפי מספר פנייה, נושא או תיאור...').fill(manual.ticketNumber);
        const row = page.getByTestId('board-item-row').filter({ hasText: manual.ticketNumber }); await expect(row).toBeVisible();
        await expect(row.getByTestId('operations-activity')).toHaveCount(0); await row.getByRole('button', { name: 'צפה בפנייה', exact: true }).click();
        const modal = page.getByTestId('ticket-details-modal'); await expect(modal).toBeVisible();
        await expect(modal.getByTestId('operations-activity')).toHaveCount(0); await expect(modal.locator('.operations-report-link')).toHaveCount(0); await closeInquiry();
        const summaries = ok(await request(runtime, '/api/itzi/operations/activity/summaries', { token: fixture.users.manager.token, method: 'POST', body: { targets: [{ type: 'inquiry', id: inquiry.id }, { type: 'inquiry', id: manual.id }] } }));
        expect(summaries.items.find(item => item.id === manual.id).linked).toBe(false);
        expect(JSON.stringify(summaries)).not.toMatch(/professionals|displayName|נועה|<html|rawPayload/u);
    });
    await step('O09 narrow RTL report viewer stays in viewport and keyboard closes back into the same inquiry', async () => {
        await page.setViewportSize({ width: 390, height: 844 }); const modal = await openInquiry('open');
        await modal.getByTestId('operations-report-ISSUE_REPORT').click(); const viewer = page.getByTestId('operations-report-viewer'); await expect(viewer.locator('iframe')).toBeVisible();
        const bounds = await viewer.boundingBox(); expect(bounds.x).toBeGreaterThanOrEqual(0); expect(bounds.x + bounds.width).toBeLessThanOrEqual(390); expect(bounds.height).toBeLessThanOrEqual(844);
        await screenshot('operations-report-narrow-dark'); await page.keyboard.press('Escape'); await expect(viewer).toHaveCount(0); await expect(modal).toBeVisible(); await closeInquiry();
    });
    report.activityTraffic = report.apiResponses.filter(row => row.path.includes('/operations/'));
    report.detailActivityReadsDuringExplicitPopover = report.activityTraffic.filter(row => row.path.endsWith('/activity') && row.method === 'GET').length;
    expect(report.pageErrors).toEqual([]);
}
main().catch(error => { report.fatal = error.stack; console.error(error); process.exitCode = 1; }).finally(async () => {
    clearInterval(heartbeat); activity?.stop(); runtime?.services.itziOperations?.realtimePublisher.stop(); save(); await env?.close(); if (report.tests.some(test => test.status === 'FAIL')) process.exitCode = 1;
});
