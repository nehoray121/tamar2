'use strict';
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { startAcceptanceBrowser, request, id } = require('./acceptance-browser-runtime.cjs');
const output = process.env.TAMAR_ITZI_TEST_OUTPUT;
const report = { note: 'Synthetic loopback fixture measurements; no production load or capacity claim.' };
async function main() {
    const env = await startAcceptanceBrowser({ configure: false, fixtureOptions: { legacyActorTokens: false, roomFields: 'none' } });
    try {
        const url = `/api/settings/rooms/${id(env.fixture.rooms[0])}`;
        const times = [];
        for (let i = 0; i < 60; i++) {
            const started = performance.now();
            assert.equal((await request(env.runtime, url, { personalNumber: env.fixture.users.manager.personalNumber })).status, 200);
            times.push(performance.now() - started);
        }
        times.sort((a, b) => a - b);
        report.sequential = { requests: times.length, medianMs: times[Math.floor(times.length / 2)], p95Ms: times[Math.floor(times.length * .95)], maxMs: times.at(-1) };
        const started = performance.now();
        const replies = await Promise.all(Array.from({ length: 20 }, () => request(env.runtime, '/api/auth/me', {
            method: 'POST', body: { personalNumber: env.fixture.users.manager.personalNumber }, personalNumber: env.fixture.users.manager.personalNumber
        })));
        replies.forEach(reply => assert.equal(reply.status, 200));
        report.concurrent = { requests: replies.length, elapsedMs: performance.now() - started, successful: replies.filter(reply => reply.status === 200).length };
        report.passed = true;
    } finally { await env.close(); }
}
main().catch(error => { report.error = error.stack; process.exitCode = 1; console.error(error); })
    .finally(() => fs.writeFileSync(path.join(output, 'full-auth-performance.json'), JSON.stringify(report, null, 2)));
