'use strict';
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { setTimeout: sleep } = require('node:timers/promises');
const { startAcceptanceBrowser, expect, navigate } = require('./acceptance-browser-runtime.cjs');
const output = process.env.TAMAR_ITZI_TEST_OUTPUT;
const report = { pageErrors: [], posts: [] };
async function main() {
    const env = await startAcceptanceBrowser({ configure: false, report, fixtureOptions: { legacyActorTokens: false, roomFields: 'none' } });
    try {
        const { page } = await env.createPage({ actor: 'ordinary' });
        await navigate(page, 'new');
        const fields = require('../../tamar-server/tests/helpers/ticketCustomerFields.js')();
        for (const name of ['customerId', 'phone', 'customerName']) await page.locator(`[data-inquiry-system-field="${name}"] input`).fill(fields[name]);
        const description = 'Synthetic browser response-loss regression';
        await page.locator('[data-learning-anchor="form-description"]').fill(description);
        let committed;
        await page.route('**/api/tickets', async route => {
            if (route.request().method() !== 'POST') return route.continue();
            const body = route.request().postDataJSON();
            report.posts.push({ clientRequestId: body.clientRequestId, reservationId: body.reservationId });
            if (report.posts.length === 1) {
                const response = await route.fetch();
                committed = { status: response.status(), body: await response.json() };
                await route.abort('connectionreset');
            } else await route.continue();
        });
        const publish = page.getByRole('button', { name: 'פרסם פנייה', exact: true });
        await expect(publish).toBeEnabled();
        // Two DOM clicks in the same browser turn exercise the synchronous guard.
        await publish.evaluate(button => { button.click(); button.click(); });
        for (let attempt = 0; attempt < 100 && !committed; attempt++) await sleep(100);
        assert.equal(committed?.status, 201);
        await expect(publish).toBeEnabled();
        await sleep(500);
        assert.equal(report.posts.length, 1, 'No automatic repeat or double-click duplication');
        await page.screenshot({ path: path.join(output, 'publication-response-lost.png') });
        await page.reload();
        await expect(page.locator('[data-learning-anchor="form-description"]')).toHaveValue(description);
        const [response] = await Promise.all([
            page.waitForResponse(res => new URL(res.url()).pathname === '/api/tickets' && res.request().method() === 'POST'),
            publish.click()
        ]);
        assert.equal(response.status(), 201);
        assert.equal((await response.json()).data.id, committed.body.data.id);
        assert.equal(report.posts.length, 2);
        assert.deepEqual(report.posts[1], report.posts[0]);
        const Ticket = require('../../tamar-server/src/modules/tickets/models/Ticket.js');
        assert.equal(await Ticket.countDocuments({ description }), 1);
        await page.screenshot({ path: path.join(output, 'publication-explicit-recovery.png') });
        assert.deepEqual(report.pageErrors, []);
        report.distinctTickets = 1; report.passed = true;
    } finally { await env.close(); }
}
main().catch(error => { report.error = error.stack; process.exitCode = 1; console.error(error); })
    .finally(() => fs.writeFileSync(path.join(output, 'full-auth-publication.json'), JSON.stringify(report, null, 2)));
