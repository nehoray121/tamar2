// Acceptance-only runtime. Never connects to a pre-existing MongoDB instance.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomBytes, randomUUID } = require('node:crypto');
const { spawn } = require('node:child_process');
const net = require('node:net');
const mongoose = require('../../tamar-server/node_modules/mongoose');
const { superviseChild, stopOwnedChild, alive } = require('../system-e2e-remediation/supervision.cjs');
const root = path.resolve(__dirname, '../..');
const audit = JSON.parse(fs.readFileSync(process.env.TAMAR_E2E_RUN_POINTER || path.resolve('artifacts/final-plaintext-identity/active-run.json')));
const { inspectMongoExecutable, mongoEnvironment, assertAlive, verifyOwnedMongo, requireEmptyApplicationDatabases, waitForPrimary } = require('../system-e2e-remediation/mongo-ownership.cjs');
const mongoExecutable = inspectMongoExecutable(audit.approvedMongo);
const output = path.join(audit.output, 'private');
const appRoot = process.env.TAMAR_E2E_APP_ROOT || root;
const runtimeExecutables = require('../system-e2e-remediation/runtime-executables.cjs').prepareRuntimeExecutables();
const frontendExecutable = runtimeExecutables.frontend.executable;
fs.writeFileSync(path.join(audit.output, 'RUNTIME-EXECUTABLES.json'), JSON.stringify(runtimeExecutables, null, 2), { flag: 'wx' });
const ports = { mongo: 38323, auth: 38324, backend: 38325, frontend: 38326, preview: 38327 };
const runId = audit.runId;
const { evidenceReader } = require('../multi-db-migration/evidence-reader.cjs');
const readDb = () => evidenceReader(connection.getClient());
const children = [];
let temporary, connection, closing = false, workerEnv, workerChild, appEnv, frontendEnv;
let closePromise, mongoRuntimeState;
// Customer-email QA and SMTP capture are excluded from this runtime.
const startupDeadlineMs = Number(process.env.TAMAR_E2E_RUNTIME_STARTUP_MS || 120000);
const startupTimer = setTimeout(() => { record('startup-timed-out', { deadlineMs: startupDeadlineMs }); void close().finally(() => process.exit(124)); }, startupDeadlineMs);
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const record = (event, details = {}) => console.log(JSON.stringify({ at: new Date().toISOString(), event, runId, ...details }));
const assertPortFree = port => new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => server.close(resolve));
});
function start(label, executable, args, env) {
    const stream = fs.createWriteStream(path.join(temporary, `${label}.log`), { flags: 'a' });
    const startedAt = new Date().toISOString();
    stream.write(JSON.stringify({ event: 'owned-process-log-start', label, startedAt }) + '\n');
    const child = spawn(executable, args, { cwd: appRoot, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
    child._tamarOwnedStartMs = Date.parse(startedAt);
    const nodeRuntime = executable === process.execPath ? runtimeExecutables.backend : executable === frontendExecutable ? runtimeExecutables.frontend : null;
    children.push({ label, child, stream, startedAt, executable, args, nodeRuntime });
    child.stdout.pipe(stream); child.stderr.pipe(stream);
    child.once('error', error => record('child-error', { label, code: error.code }));
    record('owned-process', { label, pid: child.pid, executable, args, nodeRuntime, startedAt, logPath: path.join(temporary, `${label}.log`) });
    writeOwnership();
    return child;
}
async function waitHttp(url) {
    const deadline = Date.now() + 30000;
    while (Date.now() < deadline && !closing) {
        try { if ((await fetch(url, { signal: AbortSignal.timeout(Math.min(1500, Math.max(1, deadline - Date.now()))) })).ok) return; } catch {}
        await pause(200);
    }
    throw Error(`Not ready: ${url}; service logs remain in the owned temporary directory`);
}
function writeOwnership() {
    if (!temporary) return;
    fs.writeFileSync(path.join(audit.output, 'RUNTIME-PROCESSES.json'), JSON.stringify({ runId, ownerPid: process.pid, temporary,
        processes: children.map(({ label, child, startedAt, executable, args, nodeRuntime }) => ({ label, pid: child.pid, startedAt, executable, args, nodeRuntime, logPath: path.join(temporary, `${label}.log`), exitCode: child.exitCode, signal: child.signalCode })) }, null, 2));
}
async function processControl() {
    const directory = path.join(temporary, 'audit-control');
    for (const name of fs.readdirSync(directory).filter(name => name.endsWith('.request.json'))) {
        const responsePath = path.join(directory, name.replace('.request.json', '.response.json'));
        if (fs.existsSync(responsePath)) continue;
        const request = JSON.parse(fs.readFileSync(path.join(directory, name)));
        const response = { runId, id: request.id, action: request.action, at: new Date().toISOString(), ok: false };
        try {
            if (request.runId !== runId || !/^[a-f0-9-]+$/.test(request.id)) throw Error('Control ownership mismatch');
            if (['restart-backend', 'stop-mongo', 'start-mongo'].includes(request.action)) {
                if (process.env.TAMAR_SOCKET_RUNTIME_CONTROL_LEASE !== runId) throw Error('Exclusive socket runtime control lease required');
                if (request.action === 'restart-backend') {
                    const entry = [...children].reverse().find(row => row.label === 'backend' && alive(row.child));
                    if (!entry) throw Error('Owned backend is not running');
                    const stopped = await stopOwnedChild(entry.child, { graceMs: 3000,
                        ...(entry.child.connected ? { requestStop: () => entry.child.send({ type: 'system:smoke-shutdown' }) } : {}) });
                    if (!stopped.stopped || !stopped.descendantStopVerified) throw Error('Owned backend stop could not be verified');
                    await assertPortFree(ports.backend);
                    const replacement = start('backend', process.execPath, ['tamar-server/src/server.js'], appEnv);
                    await waitHttp(`http://127.0.0.1:${ports.backend}/api/health`);
                    response.stopped = stopped; response.pid = replacement.pid;
                } else {
                    if (!mongoRuntimeState) throw Error('Owned Mongo runtime is not ready');
                    const state = mongoRuntimeState;
                    if (request.action === 'stop-mongo') {
                        if (!alive(state.child)) throw Error('Owned Mongo is already stopped');
                        await verifyOwnedMongo(connection.getClient(), state.child, state.expected, { primary: true });
                        const stopped = await stopOwnedChild(state.child, { graceMs: 3000 });
                        if (!stopped.stopped || !stopped.descendantStopVerified) throw Error('Owned Mongo stop could not be verified');
                        state.stopVerified = true;
                        response.stopped = stopped; response.pid = state.child.pid;
                    } else {
                        if (alive(state.child)) throw Error('Owned Mongo is already running');
                        if (!state.stopVerified) throw Error('A verified owned Mongo stop is required before restart');
                        await assertPortFree(ports.mongo);
                        inspectMongoExecutable(audit.approvedMongo);
                        const priorPid = state.child.pid;
                        // Restart the same owned storage; never initialize, reseed or drop it.
                        let closeTimer;
                        try {
                            await Promise.race([connection.close(), new Promise((_, reject) => {
                                closeTimer = setTimeout(() => reject(Error('Owned Mongo connection close exceeded 3000ms')), 3000);
                            })]);
                        } finally { clearTimeout(closeTimer); }
                        connection = null;
                        state.stopVerified = false;
                        state.child = start('mongo', mongoExecutable.executable, state.args, mongoEnvironment());
                        const deadline = Date.now() + 20000;
                        while (Date.now() < deadline && !closing) {
                            assertAlive(state.child);
                            try { connection = await mongoose.createConnection(state.directUri, { serverSelectionTimeoutMS: 500, connectTimeoutMS: 500, socketTimeoutMS: 3000 }).asPromise(); break; }
                            catch { await pause(200); }
                        }
                        if (!connection) throw Error('Owned Mongo restart connection deadline exceeded');
                        const primary = await waitForPrimary(connection.getClient(), state.child, state.expected, { stopped: () => closing || Date.now() >= deadline });
                        response.pid = state.child.pid; response.priorPid = priorPid; response.primary = primary; response.storagePreserved = true;
                    }
                }
            } else if (request.action === 'restart-app') {
                const before = {};
                for (const name of ['users','organizationMemberships','rooms','organizationSettings','tickets','ticketAssignments','ticketTransfers','ticketmessages','ticketHistory','accessRequests']) {
                    before[name] = await readDb().collection(name).countDocuments();
                }
                response.stopped = [];
                for (const label of ['frontend','backend']) {
                    const entry = [...children].reverse().find(row => row.label === label && alive(row.child));
                    if (!entry) throw Error('Owned service absent: ' + label);
                    const stopped = await stopOwnedChild(entry.child, { graceMs: 3000,
                        ...(label === 'backend' && entry.child.connected ? { requestStop: () => entry.child.send({ type: 'system:smoke-shutdown' }) } : {}) });
                    if (!stopped.stopped || !stopped.descendantStopVerified) throw Error('Could not stop owned ' + label);
                    response.stopped.push({label,pid:entry.child.pid,stopped});
                }
                start('backend', process.execPath, ['tamar-server/src/server.js'], appEnv);
                await waitHttp(`http://127.0.0.1:${ports.backend}/api/health`);
                start('frontend', frontendExecutable, [path.join(root,'tamar-front/node_modules/vite/bin/vite.js'), path.join(appRoot, 'tamar-front'), '--host', '127.0.0.1', '--port', String(ports.frontend), '--strictPort'], frontendEnv);
                await waitHttp(`http://127.0.0.1:${ports.frontend}`);
                const after = {};
                for (const name of Object.keys(before)) after[name] = await readDb().collection(name).countDocuments();
                if (JSON.stringify(before) !== JSON.stringify(after)) throw Error('Business collection counts changed across restart');
                response.before = before; response.after = after; response.noReseed = true;
            } else if (request.action === 'stop-sla-worker') {
                if (!workerChild || !alive(workerChild)) throw Error('SLA worker is not running');
                // Windows process termination cannot rely on POSIX handlers.
                // Observe the production worker's released lease before stopping
                // its owned process. Never rewrite its lease/cadence or DB state.
                const idleDeadline = Date.now() + 10000;
                let idle = false;
                while (Date.now() < idleDeadline) {
                    const states = await readDb().collection('slaRuntime').find({}, { projection: { owner: 1, leaseUntil: 1, lastSuccessAt: 1 }, maxTimeMS: 1000 }).toArray();
                    if (states.every(state => !state.owner && (!state.leaseUntil || new Date(state.leaseUntil).getTime() <= Date.now()))) { idle = true; response.lastCompletedCycles = states.map(state=>({id:String(state._id),lastSuccessAt:state.lastSuccessAt||null})); break; }
                    await pause(100);
                }
                if (!idle) throw Error('Owned worker lease did not become idle within 10000ms; stop refused');
                response.pid = workerChild.pid; response.stop = await stopOwnedChild(workerChild, { graceMs: 2000 });
                if (!response.stop.stopped || !response.stop.descendantStopVerified) throw Error('Owned worker stop could not be verified');
                if (!response.stop.stopped) throw Error('Owned SLA worker did not stop');
            } else if (request.action === 'start-sla-worker') {
                if (workerChild && alive(workerChild)) throw Error('Duplicate SLA worker refused');
                workerChild = start(`sla-worker-restart-${request.id}`, process.execPath, ['tamar-server/scripts/sla-worker.js'], workerEnv);
                response.pid = workerChild.pid; response.intervalMs = 300000;
            } else throw Error('Unsupported runtime control action');
            response.ok = true;
        } catch (error) { response.error = error.message; }
        writeOwnership(); fs.writeFileSync(responsePath, JSON.stringify(response, null, 2), { flag: 'wx' });
        fs.appendFileSync(path.join(audit.output, 'RUNTIME-CONTROL.jsonl'), JSON.stringify(response) + '\n');
    }
}
async function close() {
    if (closePromise) return closePromise;
    closing = true; clearTimeout(startupTimer);
    closePromise = (async () => {
    await connection?.close().catch(() => {});
    let descendantClosureVerified = true;
    // ChildProcess handles belong to this invocation; never find/kill by port or name.
    for (const { label, child, stream } of [...children].reverse()) {
        const wasAlreadyExited = child.exitCode !== null || child.signalCode !== null;
        if (child.exitCode === null && child.signalCode === null) {
            const result = await stopOwnedChild(child, { graceMs: 2000,
                ...(label === 'backend' && child.connected ? { requestStop: () => child.send({ type: 'system:smoke-shutdown' }) } : {}) });
            record('owned-stop-result', { label, pid: child.pid, result });
            if (!result.stopped || !result.descendantStopVerified) { descendantClosureVerified = false; process.exitCode = 1; record('owned-stop-unverified', { label, pid: child.pid }); }
        }
        if (wasAlreadyExited) { descendantClosureVerified = false; record('exited-root-descendant-closure-unverified', { label, pid: child.pid, requiresExternalIsolationClosure: true }); }
        stream.end(); record('owned-process-stopped', { label, pid: child.pid, exitCode: child.exitCode, signal: child.signalCode });
    }

    writeOwnership(); record('runtime-stopped', { temporary, descendantClosureVerified, requiresExternalIsolationClosure: !descendantClosureVerified });
    // Retain owned temporary storage. Never retry any previously blocked deletion.
    })(); return closePromise;
}
async function main() {
    const buildPath = path.join(audit.output, 'results/build.json');
    const build = fs.existsSync(buildPath) ? JSON.parse(fs.readFileSync(buildPath)) : null;
    if (build?.status !== 'PASS' || build.code !== 0 || path.resolve(build.command.cwd) !== path.resolve(appRoot)
        || !fs.existsSync(path.join(appRoot, 'tamar-front/dist/index.html'))) {
        throw Error('A successful production build of this candidate is required before runtime startup');
    }
    await Promise.all(Object.values(ports).map(assertPortFree));
    temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'tamar-full-acceptance-'));
    fs.mkdirSync(path.join(temporary, 'audit-control'));
    fs.writeFileSync(path.join(temporary, 'owner.json'), JSON.stringify({ runId, pid: process.pid, root, ports }));
    const dbPath = path.join(temporary, 'mongo'); fs.mkdirSync(dbPath);
    const storage = fs.lstatSync(dbPath);
    if (!storage.isDirectory() || storage.isSymbolicLink() ||
        fs.realpathSync(dbPath) !== path.join(fs.realpathSync(temporary), 'mongo') || fs.readdirSync(dbPath).length !== 0) {
        throw Error('Owned Mongo storage must be a fresh confined empty directory');
    }
    const rs = `remediation_${runId.replaceAll('-', '')}`;
    const uri = `mongodb://127.0.0.1:${ports.mongo}/?replicaSet=${rs}&directConnection=true`;
    record('isolation-verified-before-start', { temporary, dbPath, ports, replicaSet: rs, database: 'tamar_management', note: 'Exact central4+4 and registered Environment9 topology; new empty owned mongod only.' });
    inspectMongoExecutable(audit.approvedMongo);
    const mongoChild = start('mongo', mongoExecutable.executable, ['--dbpath', dbPath, '--port', String(ports.mongo), '--bind_ip', '127.0.0.1', '--replSet', rs, '--setParameter', 'diagnosticDataCollectionEnabled=false'], mongoEnvironment());
    for (let i = 0; i < 100; i++) {
        assertAlive(mongoChild);
        if (closing) throw Error('Owned Mongo startup cancelled');
        try {
            connection = await mongoose.createConnection(`mongodb://127.0.0.1:${ports.mongo}/?directConnection=true`, { serverSelectionTimeoutMS: 500, connectTimeoutMS: 500, socketTimeoutMS: 3000 }).asPromise();
            break;
        } catch { await pause(200); }
    }
    if (!connection) throw Error('Owned mongod did not start');
    const ownedExpected = { dbPath, port: ports.mongo, replicaSet: rs };
    const beforeInitiate = await verifyOwnedMongo(connection.getClient(), mongoChild, ownedExpected);
    // The fresh replica cannot list databases until it has become primary.
    await connection.db.admin().command({ replSetInitiate: { _id: rs, members: [{ _id: 0, host: `127.0.0.1:${ports.mongo}` }] } }, { maxTimeMS: 10000 });
    const primary = await waitForPrimary(connection.getClient(), mongoChild, ownedExpected, { stopped: () => closing });
    mongoRuntimeState = { child: mongoChild, expected: ownedExpected, directUri: `mongodb://127.0.0.1:${ports.mongo}/?directConnection=true`,
        args: ['--dbpath', dbPath, '--port', String(ports.mongo), '--bind_ip', '127.0.0.1', '--replSet', rs, '--setParameter', 'diagnosticDataCollectionEnabled=false'] };
    await requireEmptyApplicationDatabases(connection.getClient());
    fs.writeFileSync(path.join(audit.output, 'OWNERSHIP-BEFORE-SEED.json'), JSON.stringify({
        runId, recordedAt: new Date().toISOString(), ownerPid: process.pid, mongoPid: mongoChild.pid, executable: mongoExecutable, beforeInitiate, primary,
        dbPath, replicaSet: rs, port: ports.mongo,
        database: 'tamar_management', applicationDatabasesBeforeSeed: 0, freshTemporaryDirectory: true
    }, null, 2));



    const origin = `http://127.0.0.1:${ports.frontend}`;
    const auth = `http://127.0.0.1:${ports.auth}`;
    const env = { ...mongoEnvironment(), TAMAR_E2E_RUN_POINTER: process.env.TAMAR_E2E_RUN_POINTER, TAMAR_E2E_APP_ROOT: appRoot, TAMAR_E2E_FRONTEND_NODE: frontendExecutable, NODE_PATH: [path.join(root,'tamar-server/node_modules'),path.join(root,'tamar-front/node_modules'),path.join(root,'node_modules')].join(path.delimiter), NODE_ENV: 'development', PORT: String(ports.backend), CLIENT_ORIGINS: `${origin},http://127.0.0.1:${ports.preview}`,
        MONGODB_URI: uri, MONGODB_DATABASE: 'tamar_management', LOG_LEVEL: 'error', AUTH_MODE: 'access_token',
        TAMAR_AUTH_MODE: 'local-personal-number', SSO_ISSUER: `${auth}/`, SSO_AUDIENCE: 'api://tamar-local-development',
        SSO_JWKS_URI: `${auth}/.well-known/jwks.json`, SSO_PROVIDER_KEY: 'local-development', SSO_ALLOWED_ALGORITHMS: 'RS256',
        SSO_SUBJECT_CLAIM: 'sub', SSO_PERSONAL_NUMBER_CLAIM: 'personal_number', SSO_DISPLAY_NAME_CLAIM: 'name', SSO_EMAIL_CLAIM: '',
        SSO_PERSONAL_NUMBER_PATTERN: '^(?:[0-9]{7}|[0-9]{9})$', AUTH_CLOCK_TOLERANCE_SECONDS: '5', AUTH_TOKEN_MAX_LENGTH: '16384',
        IDENTITY_SIGNING_KEY: randomBytes(48).toString('base64url'), LOCAL_AUTH_HOST: '127.0.0.1', LOCAL_AUTH_PORT: String(ports.auth),
        LOCAL_AUTH_ISSUER: `${auth}/`, LOCAL_AUTH_AUDIENCE: 'api://tamar-local-development', LOCAL_AUTH_CLIENT_ORIGIN: origin,
        LOCAL_AUTH_TOKEN_TTL_SECONDS: '1800', LOCALAPPDATA: path.join(temporary, 'local-app-data'), TAMAR_SLA_WORKER_MODE: 'external' };
    delete env.TAMAR_LEGACY_HMAC_KEY;
    delete env.IDENTITY_LOOKUP_HMAC_KEY;
    for(const key of Object.keys(env)) if(key.startsWith('SMTP_') || key.startsWith('CUSTOMER_EMAIL_')) delete env[key];
    env.CUSTOMER_EMAIL_MODE='disabled';
    appEnv = env;
    start('backend', process.execPath, ['tamar-server/src/server.js'], env);
    await waitHttp(`http://127.0.0.1:${ports.backend}/api/health`);
    const collectionCounts = {}, allIndexes = {};
    for (const [database, expected] of Object.entries({tamar_users:['users','memberships','accessRequests','userLifecycle'],tamar_management:['organizationRegistry','ticketDirectory','runtime','auditEvents']})) {
        const db = connection.getClient().db(database);
        const names=(await db.listCollections({}, {nameOnly:true}).toArray()).map(row=>row.name).sort();
        if(JSON.stringify(names)!==JSON.stringify(expected.sort()))throw Error('Fresh install exact topology failed: '+database);
        for(const name of names){collectionCounts[database+'.'+name]=await db.collection(name).countDocuments();allIndexes[database+'.'+name]=await db.collection(name).indexes();}
    }
    const usersDb=connection.getClient().db('tamar_users');
    const emptyUsers=await usersDb.collection('users').countDocuments();
    const startupLocks=await usersDb.collection('userLifecycle').find({recordKind:'LIFECYCLE_LOCK'}).toArray();
    if(startupLocks.length!==1||startupLocks[0]._id!=='accounts'||startupLocks[0].revision!==0)throw Error('Unexpected fresh lifecycle lock');
    if(Object.entries(collectionCounts).some(([name,count])=>count!==(name==='tamar_users.userLifecycle'?1:0)))throw Error('Unexpected business data before seed');
    const freshIndexes=await usersDb.collection('users').indexes();
    if(!freshIndexes.some(i=>i.name==='uniq_user_personal_number'&&i.unique)||freshIndexes.some(i=>i.name==='uniq_user_personal_number_lookup'))throw Error('Fresh identity indexes invalid');
    fs.writeFileSync(path.join(audit.output,'database/startup-indexes.json'),JSON.stringify({collectionCounts,allIndexes},null,2));
    fs.writeFileSync(path.join(audit.output,'FRESH-INSTALL.json'),JSON.stringify({emptyUsers,serverStartedBeforeSeed:true,noLegacyKeyConfigured:true,topology:'4+4',collectionCounts},null,2));
    start('auth', process.execPath, ['e2e/full-system-acceptance/observed-local-auth.cjs'], env);
    await waitHttp(`${auth}/health`);
    const seed = start('seed', process.execPath, ['tamar-server/scripts/local-auth/seed.js'], env);
    const seedResult = await superviseChild(seed, { label: 'isolated-seed', command: { executable: process.execPath, args: ['tamar-server/scripts/local-auth/seed.js'], cwd: appRoot },
        logPath: path.join(temporary, 'seed.log'), deadlineMs: 45000, inactivityMs: 30000, onProgress: progress => record('seed-progress', progress) });
    fs.writeFileSync(path.join(audit.output, 'SEED-STAGE.json'), JSON.stringify(seedResult, null, 2));
    if (seedResult.status !== 'PASS') throw Error('Isolated seed failed or timed out');
    const extraSeed = start('extra-seed', process.execPath, ['e2e/system-users-acceptance/seed-extra.cjs'], env);
    const extraResult = await superviseChild(extraSeed, { label:'extra-fixtures',command:{executable:process.execPath,args:['e2e/system-users-acceptance/seed-extra.cjs'],cwd:appRoot},logPath:path.join(temporary,'extra-seed.log'),deadlineMs:45000,inactivityMs:30000,onProgress:progress=>record('extra-seed-progress',progress) });
    fs.writeFileSync(path.join(audit.output,'EXTRA-SEED-STAGE.json'),JSON.stringify(extraResult,null,2),{flag:'wx'});
    if(extraResult.status!=='PASS')throw Error('Extra fixture preparation failed');
    workerEnv = { ...env, LOG_LEVEL: 'info' };
    workerChild = start('sla-worker', process.execPath, ['tamar-server/scripts/sla-worker.js'], workerEnv);
    frontendEnv = {
        ...env, VITE_API_PROXY_TARGET: `http://127.0.0.1:${ports.backend}`, VITE_TAMAR_LOCAL_PERSONAL_NUMBER_LOGIN: 'true', VITE_TAMAR_LOCAL_AUTH_URL: auth
    };
    start('frontend', frontendExecutable, [path.join(root,'tamar-front/node_modules/vite/bin/vite.js'), path.join(appRoot, 'tamar-front'), '--host', '127.0.0.1', '--port', String(ports.frontend), '--strictPort'], frontendEnv);
    await waitHttp(origin);
    // HTTP 200 for index.html precedes Vite's cold module transformation. Gate
    // readiness on the actual login UI once, before any acceptance scenario.
    const fonts = path.join(audit.output, 'private/fonts/manifest.json');
    if (fs.existsSync(fonts)) {
        const browser = await require('@playwright/test').chromium.launch({ channel: 'chrome', headless: true, chromiumSandbox: true });
        const started = Date.now();
        try {
            const page = await browser.newPage();
            await require('../full-system-acceptance/font-cache.cjs').installFontCache(page.context(), fonts);
            await page.goto(origin, { waitUntil: 'domcontentloaded', timeout: 90000 });
            await page.locator('input[name="local-development-personal-number"]').waitFor({ state: 'visible', timeout: 15000 });
            fs.writeFileSync(path.join(audit.output, 'results/frontend-readiness.json'), JSON.stringify({ status: 'PASS', durationMs: Date.now()-started, loginSubmitted: false, fixturesCreated: false, reason: 'Actual login UI after cold Vite compilation' }, null, 2), { flag: 'wx' });
        } finally { await browser.close(); }
    }
    // JOURNEY-03 exercises the built app with the supported host auth adapter.
    // Own its preview process and verify both static serving and the real API
    // proxy before publishing runtime readiness or starting browser acceptance.
    start('preview', frontendExecutable, [path.join(root,'tamar-front/node_modules/vite/bin/vite.js'), 'preview', path.join(appRoot, 'tamar-front'), '--host', '127.0.0.1', '--port', String(ports.preview), '--strictPort'], {
        ...env, NODE_ENV: 'production', VITE_API_PROXY_TARGET: `http://127.0.0.1:${ports.backend}`, VITE_TAMAR_LOCAL_PERSONAL_NUMBER_LOGIN: 'false'
    });
    await waitHttp(`http://127.0.0.1:${ports.preview}`);
    await waitHttp(`http://127.0.0.1:${ports.preview}/api/health/ready`);
    fs.writeFileSync(path.join(audit.output, 'results/preview-readiness.json'), JSON.stringify({ status: 'PASS', port: ports.preview, buildEvidence: buildPath, staticReady: true, backendProxyReady: true }, null, 2), { flag: 'wx' });
    const room = await readDb().collection('rooms').findOne({ key: 'room-a' });
    const db = readDb();
    const entity = async (collection, filter) => String((await db.collection(collection).findOne(filter,{projection:{_id:1}}))._id);
    const ids = { roomA:String(room._id), roomB:await entity('rooms',{key:'room-b'}),roomC:await entity('rooms',{key:'room-c'}),system:await entity('systems',{key:'tamar-local-s1'}),environment:await entity('environments',{key:'tamar-local-e1'}),subEnvironment:await entity('subEnvironments',{key:'tamar-local-se1'}),users:{} };
    for(const [key,displayName] of Object.entries({roomUserA:'Development ROOM_USER A',roomUserB:'Development ROOM_USER B',roomManager:'Development ROOM_MANAGER A',systemAdmin:'Development SYSTEM_ADMIN',superAdmin:'Development SUPER_ADMIN'}))ids.users[key]=await entity('users',{displayName});
    const manifest = { customerEmailExcluded:true, smtpStarted:false, extra:JSON.parse(fs.readFileSync(path.join(audit.output,'FIXTURES-EXTRA.json'))), architecture: 'multi-db-v1', appRoot, runId, pid: process.pid, temporary, ports, uri, roomId: String(room._id), origin, ids };
    fs.writeFileSync(path.join(audit.output,'FIXTURES.json'),JSON.stringify({runId,ids,source:'existing supported seed in newly owned empty replica set; identifiers discovered after seed'},null,2));
    fs.writeFileSync(path.join(audit.output, 'ENVIRONMENT.json'), JSON.stringify({ runId, temporary, ports, pid: process.pid, origin, mongoUri: uri, database: 'tamar_management', isolation: 'new empty owned mongod replica set; not regular development DB', localSeed: 'existing supported seed, without --reset', backgroundWorker: 'actual standalone worker; unchanged 300000ms cadence', externalIdentityProvider: false }, null, 2));
    fs.mkdirSync(output, { recursive: true });
    fs.writeFileSync(path.join(output, 'runtime.json'), JSON.stringify(manifest, null, 2));
    clearTimeout(startupTimer); record('ready', manifest);
    // A run-specific stop file permits graceful cleanup without targeting unrelated processes.
    while (!closing && !fs.existsSync(path.join(temporary, 'stop'))) { await processControl(); await pause(500); }
}
process.on('message', message => { if (message?.type === 'tamar-owned-stop' && message.runId === runId) void close().finally(() => process.exit(process.exitCode || 0)); });
process.once('SIGINT', () => close().then(() => process.exit(process.exitCode || 0)));
process.once('SIGTERM', () => close().then(() => process.exit(process.exitCode || 0)));
main().then(close).catch(async error => { record('failed', { message: error.message }); await close(); process.exitCode = 1; });


