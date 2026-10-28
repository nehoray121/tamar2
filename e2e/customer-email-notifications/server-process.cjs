'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { spawn } = require('node:child_process');
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
async function startServer({ smtpPort }) {
    const owner = JSON.parse(fs.readFileSync(process.env.TAMAR_TEST_OWNERSHIP));
    if (!owner.emptyApplicationDatabases || owner.uri !== process.env.TEST_MONGODB_URI || !owner.replicaSet.startsWith('migration_')) throw Error('Owned fixture required');
    const port = await new Promise(resolve => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); }); });
    const root = path.resolve(__dirname, '../..');
    const env = { ...process.env, NODE_ENV: 'test', PORT: String(port), MONGODB_URI: owner.uri, MONGODB_DATABASE: 'tamar_management', LOG_LEVEL: 'error', CLIENT_ORIGINS: `http://127.0.0.1:${port}`,
        AUTH_MODE: 'access_token', TAMAR_AUTH_MODE: 'organizational-sso', SSO_ISSUER: 'https://sso.test.example/', SSO_AUDIENCE: 'api://tamar-test', SSO_JWKS_URI: 'https://sso.test.example/jwks',
        SSO_PROVIDER_KEY: 'test-sso', SSO_ALLOWED_ALGORITHMS: 'RS256', SSO_PERSONAL_NUMBER_CLAIM: 'personal_number', IDENTITY_SIGNING_KEY: 'disposable-email-qa-signing-key-with-more-than-32-bytes',
        TAMAR_SLA_WORKER_MODE: 'external', CUSTOMER_EMAIL_MODE: 'capture', SMTP_HOST: '127.0.0.1', SMTP_PORT: String(smtpPort), SMTP_TLS_MODE: 'plain', SMTP_FROM: 'notifications@example.test',
        SMTP_USER: '', SMTP_PASSWORD: '', SMTP_CA_FILE: '', SMTP_REPLY_TO: '', SMTP_TLS_SERVERNAME: '', CUSTOMER_EMAIL_POLL_MS: '250', CUSTOMER_EMAIL_MAX_ATTEMPTS: '2', CUSTOMER_EMAIL_RETRY_BASE_MS: '250',
        SMTP_CONNECTION_TIMEOUT_MS: '1000', SMTP_GREETING_TIMEOUT_MS: '1000', SMTP_SOCKET_TIMEOUT_MS: '1000', SMTP_DELIVERY_TIMEOUT_MS: '2000', CUSTOMER_EMAIL_LEASE_MS: '5000' };
    const child = spawn(process.execPath, ['tamar-server/src/server.js'], { cwd: root, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
    const log = fs.createWriteStream(path.join(os.tmpdir(), `tamar-email-normal-server-${child.pid}.log`)); child.stdout.pipe(log); child.stderr.pipe(log);
    try {
        for (let i = 0; i < 100; i++) { if (child.exitCode !== null) throw Error(`Normal server exited ${child.exitCode}`); try { if ((await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(500) })).ok) return { child, log }; } catch {} await pause(100); }
        throw Error('Normal server startup timed out');
    } catch (error) { await stopServer({ child, log }); throw error; }
}
async function stopServer({ child, log }) {
    if (child.exitCode === null) { if (child.connected) child.send({ type: 'system:smoke-shutdown' }); for (let i = 0; i < 100 && child.exitCode === null; i++) await pause(100); if (child.exitCode === null) child.kill(); }
    log.end(); return child.exitCode;
}
module.exports = { startServer, stopServer };
