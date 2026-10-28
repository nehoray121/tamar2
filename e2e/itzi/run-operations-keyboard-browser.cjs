'use strict';
// Focus/escape regression against the actual UI, HTTP server and an owned Mongo replica.
const fs = require('node:fs'), path = require('node:path');
const { startAcceptanceBrowser, navigate, ok, expect, body, ingest, detail, approval } = require('./acceptance-browser-runtime.cjs');
const output = process.env.TAMAR_ITZI_TEST_OUTPUT;
if (!output || !process.env.TAMAR_TEST_OWNERSHIP) throw Error('Owned isolated runner required');
const report = { tests: [], pageErrors: [], apiResponses: [], screenshots: [] };
let env, page;
const persist = () => fs.writeFileSync(path.join(output, 'operations-keyboard-report.json'), JSON.stringify(report, null, 2));
async function shot(name) { const file = path.join(output, `${name}.png`); await page.screenshot({ path: file }); report.screenshots.push(file); }
async function step(name, action) {
    try { await action(); report.tests.push({ name, status: 'PASS' }); console.log('PASS ' + name); }
    catch (error) { report.tests.push({ name, status: 'FAIL', error: error.stack }); await shot('keyboard-failure').catch(() => {}); throw error; }
    finally { persist(); }
}
async function main() {
    env = await startAcceptanceBrowser({ report }); const { runtime, fixture } = env;
    runtime.services.itziOperations.realtimePublisher.setIo(env.io);
    const received = ok(await ingest(runtime, fixture, body(fixture, { subject: 'בדיקת Escape מקונן' })));
    ok(await approval(runtime, fixture, ok(await detail(runtime, fixture, received))));
    ({ page } = await env.createPage());
    await navigate(page, 'intake_requests');
    await page.getByTestId('intake-status-filter').selectOption('APPROVED');
    const row = page.locator(`[data-board-item-id="${received.intakeRequestId}"]`);
    const review = page.getByTestId('intake-review-dialog');
    const openReview = async () => { await row.getByRole('button', { name: 'בדיקת בקשה', exact: true }).click(); await expect(review).toBeVisible(); };
    await step('KEY01 linked Ticket Escape returns to review, and Escape on its closed activity trigger dismisses review', async () => {
        await openReview(); await page.getByTestId('intake-open-linked').click();
        await expect(page.getByTestId('ticket-details-modal')).toBeVisible(); await expect(review).not.toBeVisible();
        await page.keyboard.press('Escape'); await expect(page.getByTestId('ticket-details-modal')).toHaveCount(0); await expect(review).toBeVisible();
        // Exercise the exact trigger that receives restored focus in the integrated flow.
        const activity = review.getByTestId('operations-activity'); await expect(activity).toBeFocused();
        await expect(activity).toHaveAttribute('aria-expanded', 'false'); await shot('keyboard-review-returned');
        await page.keyboard.press('Escape'); await expect(review).toHaveCount(0);
    });
    await step('KEY02 Escape closes only the open activity popover, returns focus, then a second Escape closes review', async () => {
        await openReview(); const activity = review.getByTestId('operations-activity'); await activity.focus(); await page.keyboard.press('Enter');
        const popover = page.getByRole('dialog', { name: 'פעילות אנשי מקצוע ב־Operations', exact: true }); await expect(popover).toBeVisible();
        await page.keyboard.press('Escape'); await expect(popover).toHaveCount(0); await expect(review).toBeVisible(); await expect(activity).toBeFocused();
        await page.keyboard.press('Escape'); await expect(review).toHaveCount(0);
    });
    await step('KEY03 activity keyboard interaction in a board row does not open the inquiry', async () => {
        const activity = row.getByTestId('operations-activity'); await activity.focus(); await page.keyboard.press('Enter');
        const popover = page.getByRole('dialog', { name: 'פעילות אנשי מקצוע ב־Operations', exact: true }); await expect(popover).toBeVisible(); await expect(review).toHaveCount(0);
        await page.keyboard.press('Escape'); await expect(popover).toHaveCount(0); await expect(activity).toBeFocused(); await expect(review).toHaveCount(0);
        await shot('keyboard-row-focus-restored');
    });
    await step('KEY04 closed activity trigger permits Tab/Shift+Tab dialog trapping and both dialog boundaries wrap', async () => {
        await openReview(); const activity = review.getByTestId('operations-activity');
        await page.evaluate(() => {
            window.__activityTabEvents = [];
            document.addEventListener('keydown', event => { if (event.key === 'Tab' && event.target.dataset.testid === 'operations-activity') window.__activityTabEvents.push({ shiftKey: event.shiftKey }); });
        });
        await activity.focus(); await page.keyboard.press('Tab'); expect(await review.evaluate(element => element.contains(document.activeElement))).toBe(true);
        await activity.focus(); await page.keyboard.press('Shift+Tab'); expect(await review.evaluate(element => element.contains(document.activeElement))).toBe(true);
        expect(await page.evaluate(() => window.__activityTabEvents)).toEqual([{ shiftKey: false }, { shiftKey: true }]);
        await review.evaluate(element => {
            const controls = [...element.querySelectorAll('button:not(:disabled),input:not(:disabled),textarea:not(:disabled),select:not(:disabled),summary,[tabindex="0"]')].filter(control => control.getClientRects().length > 0);
            window.__reviewFirst = controls[0]; window.__reviewLast = controls.at(-1); window.__reviewLast.focus();
        });
        await page.keyboard.press('Tab'); expect(await page.evaluate(() => document.activeElement === window.__reviewFirst)).toBe(true);
        await page.keyboard.press('Shift+Tab'); expect(await page.evaluate(() => document.activeElement === window.__reviewLast)).toBe(true);
        await activity.focus(); await page.keyboard.press('Escape'); await expect(review).toHaveCount(0);
    });
    expect(report.pageErrors).toEqual([]);
}
main().catch(error => { report.fatal = error.stack; console.error(error); process.exitCode = 1; }).finally(async () => {
    persist(); env?.runtime.services.itziOperations.realtimePublisher.stop(); await env?.close();
});
