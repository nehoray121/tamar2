// Acceptance environment only. Observe the real local provider; pace scenario setup, never HTTP responses.
const fs = require('node:fs');
const assert = require('node:assert/strict');
const WINDOW_MS = 60_000;
const LIMIT = 30;
const MAX_PRIOR_ATTEMPTS = 10;
const EXPIRY_MARGIN_MS = 100;
function observeAuthAttempts(provider, { file, runId }) {
    fs.writeFileSync(file, JSON.stringify({ kind: 'provider-start', runId, pid: process.pid, at: Date.now() }) + '\n', { flag: 'wx' });
    const listener = request => {
        if (request.method !== 'POST' || request.headers.origin !== provider.config.clientOrigin
            || !['/session/login', '/token'].includes(request.url)) return;
        // Count rejected attempts conservatively too. Never retain headers, bodies, identities or credentials.
        fs.appendFileSync(file, JSON.stringify({ kind: 'attempt', runId, at: Date.now(), path: request.url }) + '\n');
    };
    provider.server.on('request', listener);
    return () => provider.server.off('request', listener);
}
async function waitForAuthBudget(file, { runId, now = Date.now, sleep = ms => new Promise(resolve => setTimeout(resolve, ms)), maxWaitMs = 65_000, onWait = () => {} } = {}) {
    const started = now();
    let initialAttempts, waitRecorded = false;
    while (true) {
        const rows = fs.readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse);
        assert.equal(rows[0]?.kind, 'provider-start', 'Owned provider observation is required');
        assert(rows.every(row => row.runId === runId), 'Foreign auth budget refused');
        const observed = rows.filter(row => row.kind === 'attempt');
        assert(observed.every(row => Number.isFinite(row.at)), 'Invalid auth attempt timestamp');
        const active = observed.filter(row => row.at > now() - WINDOW_MS - EXPIRY_MARGIN_MS).sort((a, b) => a.at - b.at);
        initialAttempts ??= active.length;
        if (active.length <= MAX_PRIOR_ATTEMPTS) return {
            initialAttempts, activeAttempts: active.length, minimumRemainingAttempts: LIMIT - active.length,
            waitedMs: now() - started, observedAttempts: observed.length,
            windowMs: WINDOW_MS, limit: LIMIT, scope: 'Scenario setup only; original provider limit and every business response remain unchanged'
        };
        const delay = active[active.length - MAX_PRIOR_ATTEMPTS - 1].at + WINDOW_MS + EXPIRY_MARGIN_MS - now();
        if (now() - started + delay > maxWaitMs) throw Error('Owned local-auth quota did not become available within the setup budget');
        if (!waitRecorded) { onWait({ activeAttempts: active.length, waitUntil: new Date(now() + delay).toISOString() }); waitRecorded = true; }
        await sleep(Math.min(delay, 1000));
    }
}
module.exports = { observeAuthAttempts, waitForAuthBudget, WINDOW_MS, LIMIT, MAX_PRIOR_ATTEMPTS };
