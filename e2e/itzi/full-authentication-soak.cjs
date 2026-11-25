'use strict';
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { setTimeout: sleep } = require('node:timers/promises');
const { startAcceptanceBrowser, navigate, expect, request, ok, id } = require('./acceptance-browser-runtime.cjs');
const output = process.env.TAMAR_ITZI_TEST_OUTPUT;
const report = { startedAt: new Date().toISOString(), targetMs: 3600000, samples: [], pageErrors: [] };
const record = value => { fs.appendFileSync(path.join(output, 'full-auth-soak.jsonl'), JSON.stringify({ at: new Date().toISOString(), ...value }) + '\n'); };
async function main() {
    const env = await startAcceptanceBrowser({ configure: false, report, fixtureOptions: { legacyActorTokens: false, roomFields: 'none' } });
    try {
        const roomId = id(env.fixture.rooms[0]);
        const pages = [];
        for (const actor of ['ordinary', 'manager']) {
            const entry = await env.createPage({ actor });
            entry.actor = actor;
            entry.page.on('response', async response => {
                if (new URL(response.url()).pathname === '/api/auth/me') {
                    const body = await response.json().catch(() => null);
                    record({ event: 'access-decision', actor, status: response.status(), decision: body?.data?.status,
                        userId: body?.data?.user?.id, reason: body?.data?.reason });
                }
            });
            entry.page.on('request', req => {
                if (!new URL(req.url()).pathname.startsWith('/api/') || new URL(req.url()).pathname.startsWith('/api/health')) return;
                const headers = req.headers();
                const number = headers['x-tamar-personal-number-encoded'] ? decodeURIComponent(headers['x-tamar-personal-number-encoded']) : headers['x-tamar-personal-number'];
                if (number !== env.fixture.users[actor].personalNumber) report.identityViolation = { actor, path: new URL(req.url()).pathname };
            });
            pages.push(entry);
        }
        await pages[0].page.screenshot({ path: path.join(output, 'soak-start.png') });
        const started = Date.now();
        let previous = started, cycle = 0;
        record({ event: 'started', targetMs: report.targetMs });
        while (Date.now() - started < report.targetMs) {
            const now = Date.now();
            assert.ok(now - previous < 60000, 'Machine suspension or browser stall invalidated continuous run');
            previous = now;
            for (const entry of pages) {
                const { page, actor } = entry;
                if (cycle % 12 === 0 && cycle > 0) {
                    await page.reload();
                    await expect(page.locator('.dashboard-page-v4b')).toBeVisible({ timeout: 50000 });
                }
                await navigate(page, cycle % 2 ? 'dashboard' : 'open');
                await page.waitForFunction(async () => {
                    const { useSessionStore } = await import('/src/store/session.store.js');
                    return useSessionStore.getState().authStatus === 'authenticated';
                });
                const state = await page.evaluate(async () => {
                    const { useSessionStore } = await import('/src/store/session.store.js');
                    const s = useSessionStore.getState();
                    return { user: s.currentUser?.id, room: s.selectedRoom?.id };
                });
                assert.deepEqual(state, { user: env.fixture.users[actor].id, room: roomId });
                await expect(page.locator('body')).not.toHaveText('');
            }
            if (cycle % 30 === 0) {
                const page = pages[1].page;
                const saved = await page.evaluate(async room => {
                    const { authenticatedHttpClient: api } = await import('/src/features/tickets/boards/api/authenticatedHttpClient.js');
                    const url = `/api/settings/rooms/${room}`;
                    const current = (await api(url)).data;
                    return (await api(url, { method: 'PUT', headers: { 'If-Match': `"${current.version}"` }, body: { value: current.value } })).status;
                }, roomId);
                assert.equal(saved, 200);
            }
            assert.equal(report.identityViolation, undefined);
            assert.deepEqual(report.pageErrors, []);
            assert.equal((await request(env.runtime, '/api/health/ready')).status, 200);
            const sample = { elapsedMs: Date.now() - started, cycle: ++cycle, sockets: env.io.of('/').sockets.size, rss: process.memoryUsage().rss };
            report.samples.push(sample); record({ event: 'sample', ...sample });
            await sleep(Math.min(10000, Math.max(0, report.targetMs - (Date.now() - started))));
        }
        report.elapsedMs = Date.now() - started;
        assert.ok(report.elapsedMs >= report.targetMs);
        await pages[1].page.screenshot({ path: path.join(output, 'soak-end.png') });
        report.passed = true;
    } finally { await env.close(); }
}
main().catch(error => { report.error = error.stack; process.exitCode = 1; console.error(error); })
    .finally(() => { report.finishedAt = new Date().toISOString(); fs.writeFileSync(path.join(output, 'full-auth-soak.json'), JSON.stringify(report, null, 2)); });
