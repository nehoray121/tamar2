// Acceptance-only runtime. Never connects to a pre-existing MongoDB instance.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomBytes, randomUUID } = require('node:crypto');
const { spawn } = require('node:child_process');
const net = require('node:net');
const mongoose = require('../../tamar-server/node_modules/mongoose');
const root = path.resolve(__dirname, '../..');
const audit = JSON.parse(fs.readFileSync(path.join(__dirname, 'active-run.json')));
const output = path.join(audit.output, 'private');
const ports = { mongo: 38223, auth: 38224, backend: 38225, frontend: 38226, preview: 38227 };
const runId = audit.runId;
const children = [];
let temporary, connection, closing = false;
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const record = (event, details = {}) => console.log(JSON.stringify({ event, runId, ...details }));
const assertPortFree = port => new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => server.close(resolve));
});
function start(label, executable, args, env) {
    const stream = fs.createWriteStream(path.join(temporary, `${label}.log`));
    const child = spawn(executable, args, { cwd: root, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
    children.push({ label, child, stream });
    child.stdout.pipe(stream); child.stderr.pipe(stream);
    child.once('error', error => record('child-error', { label, code: error.code }));
    record('owned-process', { label, pid: child.pid, executable, args });
    return child;
}
async function waitHttp(url) {
    for (let i = 0; i < 150; i++) {
        try { if ((await fetch(url)).ok) return; } catch {}
        await pause(200);
    }
    throw Error(`Not ready: ${url}; service logs remain in the owned temporary directory`);
}
async function close() {
    if (closing) return;
    closing = true;
    await connection?.close().catch(() => {});
    // ChildProcess handles belong to this invocation; never find/kill by port or name.
    for (const { label, child, stream } of [...children].reverse()) {
        if (child.exitCode === null && child.signalCode === null) {
            if (label === 'backend' && child.connected) {
                child.send({ type: 'system:smoke-shutdown' });
                for (let i = 0; i < 50 && child.exitCode === null; i++) await pause(100);
            }
            if (child.exitCode === null && child.signalCode === null) child.kill();
            await Promise.race([new Promise(resolve => child.once('exit', resolve)), pause(3000)]);
        }
        stream.end(); record('owned-process-stopped', { label, pid: child.pid, exitCode: child.exitCode, signal: child.signalCode });
    }
    record('runtime-stopped', { temporary });
    // Retain owned temporary storage. Never retry any previously blocked deletion.
}
async function main() {
    await Promise.all(Object.values(ports).map(assertPortFree));
    temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'tamar-system-e2e-'));
    fs.writeFileSync(path.join(temporary, 'owner.json'), JSON.stringify({ runId, pid: process.pid, root, ports }));
    const dbPath = path.join(temporary, 'mongo'); fs.mkdirSync(dbPath);
    const rs = `audit_${runId.replaceAll('-', '')}`;
    const uri = `mongodb://127.0.0.1:${ports.mongo}/?replicaSet=${rs}&directConnection=true`;
    record('isolation-verified-before-start', { temporary, dbPath, ports, replicaSet: rs, database: 'tamar_dev', note: 'Name required by existing local-auth; new empty mongod instance, no normal dev instance or reset.' });
    start('mongo', 'C:/Program Files/MongoDB/Server/8.3/bin/mongod.exe', ['--dbpath', dbPath, '--port', String(ports.mongo), '--bind_ip', '127.0.0.1', '--replSet', rs, '--setParameter', 'diagnosticDataCollectionEnabled=false'], process.env);
    for (let i = 0; i < 100; i++) {
        try {
            connection = await mongoose.createConnection(`mongodb://127.0.0.1:${ports.mongo}/?directConnection=true`, { serverSelectionTimeoutMS: 500 }).asPromise();
            break;
        } catch { await pause(200); }
    }
    if (!connection) throw Error('Owned mongod did not start');
    await connection.db.admin().command({ replSetInitiate: { _id: rs, members: [{ _id: 0, host: `127.0.0.1:${ports.mongo}` }] } });
    for (let i = 0; i < 100; i++) {
        if ((await connection.db.admin().command({ hello: 1 })).isWritablePrimary) break;
        await pause(200);
    }
    const databases = await connection.db.admin().listDatabases();
    if (databases.databases.some(db => !['admin', 'local', 'config'].includes(db.name))) throw Error('New instance unexpectedly contains application data');
    const origin = `http://127.0.0.1:${ports.frontend}`;
    const auth = `http://127.0.0.1:${ports.auth}`;
    const env = { ...process.env, NODE_ENV: 'development', PORT: String(ports.backend), CLIENT_ORIGINS: `${origin},http://127.0.0.1:${ports.preview}`,
        MONGODB_URI: uri, MONGODB_DATABASE: 'tamar_dev', LOG_LEVEL: 'error', AUTH_MODE: 'access_token',
        TAMAR_AUTH_MODE: 'local-personal-number', SSO_ISSUER: `${auth}/`, SSO_AUDIENCE: 'api://tamar-local-development',
        SSO_JWKS_URI: `${auth}/.well-known/jwks.json`, SSO_PROVIDER_KEY: 'local-development', SSO_ALLOWED_ALGORITHMS: 'RS256',
        SSO_SUBJECT_CLAIM: 'sub', SSO_PERSONAL_NUMBER_CLAIM: 'personal_number', SSO_DISPLAY_NAME_CLAIM: 'name', SSO_EMAIL_CLAIM: '',
        SSO_PERSONAL_NUMBER_PATTERN: '^(?:[0-9]{7}|[0-9]{9})$', AUTH_CLOCK_TOLERANCE_SECONDS: '5', AUTH_TOKEN_MAX_LENGTH: '16384',
        IDENTITY_SIGNING_KEY: randomBytes(48).toString('base64url'), LOCAL_AUTH_HOST: '127.0.0.1', LOCAL_AUTH_PORT: String(ports.auth),
        LOCAL_AUTH_ISSUER: `${auth}/`, LOCAL_AUTH_AUDIENCE: 'api://tamar-local-development', LOCAL_AUTH_CLIENT_ORIGIN: origin,
        LOCAL_AUTH_TOKEN_TTL_SECONDS: '1800', LOCALAPPDATA: path.join(temporary, 'local-app-data'), TAMAR_SLA_WORKER_MODE: 'external' };
    const seed = start('seed', process.execPath, ['tamar-server/scripts/local-auth/seed.js'], env);
    const code = await new Promise((resolve, reject) => { seed.once('error', reject); seed.once('exit', resolve); });
    if (code !== 0) throw Error('Isolated seed failed');
    start('auth', process.execPath, ['tamar-server/scripts/local-auth/server.js'], env);
    await waitHttp(`${auth}/health`);
    start('backend', process.execPath, ['tamar-server/src/server.js'], env);
    await waitHttp(`http://127.0.0.1:${ports.backend}/api/health`);
    start('sla-worker', process.execPath, ['tamar-server/scripts/sla-worker.js'], { ...env, LOG_LEVEL: 'info' });
    start('frontend', process.execPath, ['tamar-front/node_modules/vite/bin/vite.js', 'tamar-front', '--host', '127.0.0.1', '--port', String(ports.frontend), '--strictPort'], {
        ...env, VITE_API_PROXY_TARGET: `http://127.0.0.1:${ports.backend}`, VITE_TAMAR_LOCAL_PERSONAL_NUMBER_LOGIN: 'true', VITE_TAMAR_LOCAL_AUTH_URL: auth
    });
    await waitHttp(origin);
    const room = await connection.useDb('tamar_dev').db.collection('rooms').findOne({ key: 'room-a' });
    const manifest = { runId, pid: process.pid, temporary, ports, uri, roomId: String(room._id), origin };
    fs.writeFileSync(path.join(audit.output, 'ENVIRONMENT.json'), JSON.stringify({ runId, temporary, ports, pid: process.pid, origin, mongoUri: uri, database: 'tamar_dev', isolation: 'new empty owned mongod replica set; not regular development DB', localSeed: 'existing supported seed, without --reset', backgroundWorker: 'actual standalone worker; unchanged 300000ms cadence', externalIdentityProvider: false }, null, 2));
    fs.mkdirSync(output, { recursive: true });
    fs.writeFileSync(path.join(output, 'runtime.json'), JSON.stringify(manifest, null, 2));
    record('ready', manifest);
    // A run-specific stop file permits graceful cleanup without targeting unrelated processes.
    while (!fs.existsSync(path.join(temporary, 'stop'))) await pause(500);
}
process.once('SIGINT', () => close().then(() => process.exit(0)));
process.once('SIGTERM', () => close().then(() => process.exit(0)));
main().then(close).catch(async error => { record('failed', { message: error.message }); await close(); process.exitCode = 1; });
