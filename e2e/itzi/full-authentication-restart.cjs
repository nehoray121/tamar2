'use strict';
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { fork } = require('node:child_process');
const { once } = require('node:events');
const { setTimeout: sleep } = require('node:timers/promises');
const { startAcceptanceBrowser, expect, navigate } = require('./acceptance-browser-runtime.cjs');
const output = process.env.TAMAR_ITZI_TEST_OUTPUT, report = { children: [], pageErrors: [] };
async function main() {
    const env = await startAcceptanceBrowser({ configure: false, report, fixtureOptions: { roomFields: 'none', legacyActorTokens: false } });
    let child;
    try {
        const { page } = await env.createPage({ actor: 'manager' });
        const port = env.runtime.server.address().port;
        let writes = 0;
        page.on('request', req => { if (new URL(req.url()).pathname === '/api/tickets' && req.method() === 'POST') writes++; });
        const start = async () => {
            child = fork(path.join(__dirname, 'full-authentication-restart-child.cjs'), [], { silent: true, windowsHide: true, execPath: process.env.TAMAR_RESTART_NODE || process.execPath,
                env: { ...process.env, TAMAR_RESTART_PORT: String(port), TAMAR_RESTART_BROWSER_ORIGIN: env.origin } });
            const log = fs.createWriteStream(path.join(output, `restart-child-${child.pid}.log`));
            child.stdout.pipe(log); child.stderr.pipe(log);
            const [ready] = await Promise.race([once(child, 'message'), sleep(20000).then(() => { throw Error('Child startup deadline exceeded'); })]);
            assert.equal(ready.ready, true); report.children.push(ready);
        };
        await new Promise(resolve => env.io.close(resolve));
        await start();
        await page.reload(); await expect(page.locator('.dashboard-page-v4b')).toBeVisible();
        // Kill only the Node child owned by this test, then replace that process.
        const exited = once(child, 'exit'); child.kill(); await exited;
        await sleep(3000); await start();
        await page.evaluate(async () => {
            const { useSessionStore } = await import('/src/store/session.store.js');
            await useSessionStore.getState().initializeRuntimeContext({ force: true, preserveAuthenticatedView: true });
        });
        await navigate(page, 'dashboard');
        await expect(page.locator('.dashboard-page-v4b')).toBeVisible();
        const userId = await page.evaluate(async () => (await import('/src/store/session.store.js')).useSessionStore.getState().currentUser.id);
        assert.equal(userId, env.fixture.users.manager.id);
        assert.equal(writes, 0);
        await page.screenshot({ path: path.join(output, 'node-process-recovered.png') });
        report.automaticTicketWrites = writes; report.passed = true;
    } finally {
        if (child && child.exitCode === null) {
            const stopped = once(child, 'exit'); child.send('stop');
            await Promise.race([stopped, sleep(10000).then(() => child.kill())]);
        }
        await env.close();
    }
}
main().catch(error => { report.error = error.stack; process.exitCode = 1; console.error(error); })
    .finally(() => fs.writeFileSync(path.join(output, 'full-auth-restart.json'), JSON.stringify(report, null, 2)));
