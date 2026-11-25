'use strict';
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { startAcceptanceBrowser, expect, id } = require('./acceptance-browser-runtime.cjs');
const output = process.env.TAMAR_ITZI_TEST_OUTPUT, report = { pageErrors: [], results: [] };
async function main() {
    const env = await startAcceptanceBrowser({ configure: false, report, fixtureOptions: { roomFields: 'none', legacyActorTokens: false } });
    try {
        const { page } = await env.createPage({ actor: 'manager' });
        const requestPath = `/api/rooms/${id(env.fixture.rooms[0])}/boards/OPEN/audit-error`;
        const ready = () => page.waitForFunction(async () => {
            const s = (await import('/src/store/session.store.js')).useSessionStore.getState();
            return s.authStatus === 'authenticated' && s.authorizationStatus === 'AUTHORIZED';
        });
        for (const [status, pattern] of [[400,/נתונים/],[401,/ההתחברות/],[403,/הרשאה/],[404,/זמין/],
            [408,/זמן/],[409,/התנגש/],[429,/רבות/],[500,/פנימית/],[502,/זמין/],[503,/זמין/],[504,/זמין/]]) {
            await ready();
            await page.route(`**${requestPath}`, route => route.fulfill({ status, contentType: 'application/json', headers: { 'X-Request-Id': 'synthetic-error-'+status },
                body: JSON.stringify({ success: false, error: { code: 'AUDIT_SIMULATED_ERROR', requestId: 'synthetic-error-'+status } }) }));
            const result = await page.evaluate(async url => {
                const { authenticatedHttpClient } = await import('/src/features/tickets/boards/api/authenticatedHttpClient.js');
                try { await authenticatedHttpClient(url); throw Error('Expected a failed response'); }
                catch (error) { return { status: error.status, message: error.message, requestId: error.requestId }; }
            }, requestPath);
            assert.equal(result.status, status); assert.match(result.message, pattern); assert.equal(result.requestId, 'synthetic-error-'+status);
            await expect(page.getByText(result.message, { exact: true }).last()).toBeVisible();
            report.results.push({ status, ...result });
            await page.unroute(`**${requestPath}`);
        }
        await ready();
        // HTTP 408 and a fetch TimeoutError intentionally share one message.
        // Preserve the existing 900ms toast deduplication window in the test.
        await page.waitForTimeout(1000);
        const timeoutPath = '/api/audit/timeout';
        await page.route('**'+timeoutPath, async route => {
            await new Promise(resolve => setTimeout(resolve, 500));
            await route.abort().catch(() => {});
        });
        const timeout = await page.evaluate(async url => {
            const { authenticatedHttpClient } = await import('/src/features/tickets/boards/api/authenticatedHttpClient.js');
            try { await authenticatedHttpClient(url, { signal: AbortSignal.timeout(100) }); }
            catch (error) { return { code: error.code, message: error.message }; }
        }, timeoutPath);
        assert.equal(timeout.code, 'BOARD_REQUEST_TIMEOUT'); assert.match(timeout.message, /זמן/);
        await expect(page.getByText(timeout.message, { exact: true }).last()).toBeVisible();
        report.results.push({ type: 'actual browser fetch timeout', ...timeout });
        await page.unroute('**'+timeoutPath);
        await page.route('**/api/audit/offline', route => route.abort('connectionreset'));
        const network = await page.evaluate(async () => {
            const { authenticatedHttpClient } = await import('/src/features/tickets/boards/api/authenticatedHttpClient.js');
            try { await authenticatedHttpClient('/api/audit/offline'); }
            catch (error) { return { code: error.code, message: error.message }; }
        });
        assert.equal(network.code, 'BOARD_NETWORK_ERROR');
        await expect(page.getByText(network.message, { exact: true }).last()).toBeVisible();
        report.results.push({ type: 'browser connection reset', ...network });
        await page.screenshot({ path: path.join(output, 'timeout-and-network-messages.png') });
        assert.deepEqual(report.pageErrors, []); report.passed = true;
    } finally { await env.close(); }
}
main().catch(error => { report.error = error.stack; process.exitCode = 1; console.error(error); })
    .finally(() => fs.writeFileSync(path.join(output, 'full-auth-error-matrix.json'), JSON.stringify(report, null, 2)));
