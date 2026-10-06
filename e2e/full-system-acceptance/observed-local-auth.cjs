// Same production local-auth provider with payload-free acceptance observations.
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { createLocalIdentityProvider } = require('../../tamar-server/scripts/local-auth/server.js');
const { observeAuthAttempts } = require('./auth-budget.cjs');
(async () => {
    const run = JSON.parse(fs.readFileSync(process.env.TAMAR_E2E_RUN_POINTER));
    const file = path.join(run.output, 'network/local-auth-attempts.jsonl');
    const provider = await createLocalIdentityProvider();
    assert.equal(provider.config.port, 38324);
    assert.equal(provider.config.clientOrigin, 'http://127.0.0.1:38326');
    observeAuthAttempts(provider, { file, runId: run.runId });
    provider.server.listen(provider.config.port, provider.config.host, () => console.log(JSON.stringify({ event: 'local-auth.ready', port: provider.config.port, runId: run.runId, observations: 'path and timestamp only' })));
    const close = () => provider.server.close(() => process.exit(0));
    process.once('SIGINT', close); process.once('SIGTERM', close);
})().catch(error => { console.error(JSON.stringify({ event: 'local-auth.start_failed', message: error.message })); process.exitCode = 1; });
