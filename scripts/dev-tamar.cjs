const { randomBytes } = require('node:crypto');
const { spawn } = require('node:child_process');
const { createServer } = require('node:net');
const fs = require('node:fs');
const path = require('node:path');
const { createDiagnostics } = require('./dev-tamar-diagnostics.cjs');

const projectRoot = path.resolve(__dirname, '..');
const frontendRoot = path.join(projectRoot, 'tamar-front');
const backendRoot = path.join(projectRoot, 'tamar-server');
const runtimeDirectory = path.join(process.env.LOCALAPPDATA, 'Tamar', 'Runtime');
const stopFile = path.join(runtimeDirectory, 'stop-' + process.pid);
const manifestFile = path.join(runtimeDirectory, 'runtime.json');
const diagnostics = createDiagnostics(runtimeDirectory);
diagnostics.record('dev-tamar.starting', { nodeVersion: process.version, executable: process.execPath, root: projectRoot });
try {
    require('../tamar-server/node_modules/dotenv').config({ path: path.join(projectRoot, '.env.tamar.local'), quiet: true });
    diagnostics.addSecrets(process.env);
} catch (error) {
    process.stderr.write(diagnostics.record('dev-tamar.configuration-failed', { error: diagnostics.error(error) }) + '\n');
    process.exit(1);
}

const readPort = (name, fallback) => {
    const value = Number.parseInt(process.env[name] || String(fallback), 10);
    if (!Number.isInteger(value) || value < 1 || value > 65535) {
        process.stderr.write(diagnostics.record('dev-tamar.configuration-failed', { error: { message: name + ' must be a valid TCP port' } }) + '\n');
        process.exit(1);
    }
    return value;
};

const localAuthPort = readPort('TAMAR_DEV_LOCAL_AUTH_PORT', 4100);
const backendPort = readPort('TAMAR_DEV_BACKEND_PORT', 4000);
const frontendPort = readPort('TAMAR_DEV_FRONTEND_PORT', 5173);
const loopback = '127.0.0.1';
const localAuthUrl = 'http://' + loopback + ':' + localAuthPort;
const frontendOrigin = 'http://' + loopback + ':' + frontendPort;
const secretDirectory = path.join(process.env.TEMP || process.env.TMP || 'C:\\tmp', 'tamar-local-auth');
const signingPath = path.join(secretDirectory, 'identity-signing.key');
const children = new Set();
let shuttingDown = false;
let firstFailure = null;
let publishedReadyManifest = false;

const ensureStableSigningKey = () => {
    fs.mkdirSync(secretDirectory, { recursive: true });
    if (!fs.existsSync(signingPath)) {
        fs.writeFileSync(signingPath, randomBytes(48).toString('base64url'), {
            encoding: 'utf8',
            mode: 0o600,
            flag: 'wx'
        });
    }
    const key = fs.readFileSync(signingPath, 'utf8').trim();
    if (Buffer.byteLength(key, 'utf8') < 32) throw new Error('The local signing key is invalid');
    return key;
};

const assertPortAvailable = (port) => new Promise((resolve, reject) => {
    const probe = createServer();
    probe.unref();
    probe.once('error', () => reject(new Error(
        'Port ' + port + ' is already in use; refusing to stop an unowned process'
    )));
    probe.listen(port, loopback, () => probe.close(resolve));
});

const spawnTracked = (command, args, options = {}) => {
    if (shuttingDown) throw new Error('Startup interrupted by supervisor shutdown');
    const service = options.service;
    diagnostics.record('dev-tamar.child-starting', { service, command: path.basename(command), entrypoint: args[0] });
    const spawnArgs = options.attest ? ['--require', path.join(__dirname, 'dev-tamar-runtime-identity.cjs'), ...args] : args;
    const child = spawn(command, spawnArgs, {
        cwd: options.cwd || projectRoot,
        env: options.env,
        stdio: ['inherit', 'pipe', 'pipe', 'ipc'],
        windowsHide: true
    });
    child.tamarService = service;
    children.add(child);
    diagnostics.capture(child.stdout, { service, processId: child.pid, channel: 'stdout' }, process.stdout);
    diagnostics.capture(child.stderr, { service, processId: child.pid, channel: 'stderr' }, process.stderr);
    child.once('spawn', () => diagnostics.record('dev-tamar.child-started', { service, processId: child.pid }));
    child.on('message', (message) => {
        if (options.attest && message?.type === 'system:runtime-identity') {
            diagnostics.record('dev-tamar.runtime-identity', { service, identity: message.identity });
        }
    });
    child.once('exit', (code, signal) => {
        children.delete(child);
        diagnostics.record('dev-tamar.child-exit', { service, processId: child.pid, code, signal, duringShutdown: shuttingDown });
        if (!shuttingDown && options.required !== false) {
            firstFailure ||= { type: 'child-exit', service, processId: child.pid, code, signal };
            // Drain piped stderr before exiting, including a startup crash's
            // final stack trace when there are no remaining sibling children.
            child.once('close', () => void shutdown(1, firstFailure));
        }
    });
    child.once('error', (error) => {
        const failure = { type: 'child-error', service, processId: child.pid, error: diagnostics.error(error) };
        process.stderr.write(diagnostics.record('dev-tamar.child-error', failure) + '\n');
        firstFailure ||= failure;
        if (!child.pid) children.delete(child);
        void shutdown(1, firstFailure);
    });
    return child;
};

const stopChild = async (child) => {
    if (!child || child.exitCode !== null || child.signalCode) return;
    const exited = new Promise(resolve => child.once('close', resolve));
    diagnostics.record('dev-tamar.child-stop-requested', { service: child.tamarService, processId: child.pid });
    if (child.tamarService === 'backend' || child.tamarService === 'localAuth') {
        if (child.connected) child.send({ type: 'system:local-shutdown' });
        await Promise.race([exited, new Promise(resolve => setTimeout(resolve, 12000))]);
    }
    if (child.exitCode === null && !child.signalCode) child.kill('SIGTERM');
    await Promise.race([exited, new Promise(resolve => setTimeout(resolve, 3000))]);
    if (child.exitCode === null && !child.signalCode) throw new Error('Owned service did not stop: ' + child.tamarService);
};

const shutdown = async (exitCode = 0, reason = { type: 'requested' }) => {
    if (shuttingDown) return;
    shuttingDown = true;
    diagnostics.record('dev-tamar.shutdown-started', { exitCode, reason, firstFailure });
    try {
        for (const child of [...children].reverse()) await stopChild(child);
        // Startup failures belong to this instance's diagnostic log. They must
        // not replace a ready manifest belonging to an already running instance.
        let currentManifest;
        let skipReason = publishedReadyManifest ? null : 'ready-manifest-not-published';
        if (!skipReason) {
            try { currentManifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8')); }
            catch (error) { skipReason = error.code === 'ENOENT' ? 'manifest-missing' : 'manifest-unreadable'; }
            if (!skipReason && (currentManifest?.supervisorPid !== process.pid || currentManifest?.diagnosticLog !== diagnostics.file)) skipReason = 'manifest-owner-changed';
        }
        if (skipReason) diagnostics.record('dev-tamar.manifest-update-skipped', { reason: skipReason });
        else fs.writeFileSync(manifestFile, JSON.stringify({ supervisorPid: process.pid, status: 'stopped', stoppedAt: new Date().toISOString(), exitCode, reason, firstFailure, diagnosticLog: diagnostics.file }, null, 2));
        diagnostics.record('dev-tamar.shutdown-completed', { exitCode, reason, firstFailure });
        process.exit(exitCode);
    } catch (error) {
        process.stderr.write(diagnostics.record('dev-tamar.shutdown-failed', { error: diagnostics.error(error) }) + '\n');
        process.exit(1);
    }
};

const waitForHttp = async (url, timeoutMs = 20_000) => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        if (shuttingDown) throw new Error('Startup interrupted by supervisor shutdown');
        let response;
        try { response = await fetch(url, { signal: AbortSignal.timeout(Math.min(2000, Math.max(1, deadline - Date.now()))) }); }
        catch {}
        // A pending response may resolve after an intentional shutdown began.
        if (shuttingDown) throw new Error('Startup interrupted by supervisor shutdown');
        if (response?.ok) return;
        await new Promise((resolve) => setTimeout(resolve, 200));
    }
    throw new Error('Service did not become ready: ' + url);
};

const waitForExit = (child) => new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('exit', (code, signal) => {
        if (code === 0 && !signal) resolve();
        else reject(new Error(
            'Child exited with code ' + (code ?? 'null') + ' and signal ' + (signal ?? 'none')
        ));
    });
});

const main = async () => {
    if (process.env.MONGODB_DATABASE !== 'tamar_management' || !process.env.MONGODB_URI) {
        throw new Error('Explicit MONGODB_DATABASE=tamar_management and MONGODB_URI are required. Rehearse migration on an isolated replica; normal database cutover is a separate approval step.');
    }
    if (process.argv.includes('--reset')) throw new Error('Startup cannot reset databases. Use an explicitly verified and backed-up maintenance operation.');
    const signingKey = ensureStableSigningKey();
    diagnostics.addSecrets({ IDENTITY_SIGNING_KEY: signingKey });

    const backendEnvironment = {
        ...process.env,
        NODE_ENV: 'development',
        PORT: String(backendPort),
        CLIENT_ORIGINS: frontendOrigin,
        MONGODB_URI: process.env.MONGODB_URI,
        MONGODB_DATABASE: 'tamar_management',
        LOG_LEVEL: process.env.LOG_LEVEL || 'info',
        AUTH_MODE: 'access_token',
        TAMAR_AUTH_MODE: 'local-personal-number',
        SSO_ISSUER: localAuthUrl + '/',
        SSO_AUDIENCE: 'api://tamar-local-development',
        SSO_JWKS_URI: localAuthUrl + '/.well-known/jwks.json',
        SSO_PROVIDER_KEY: 'local-development',
        SSO_ALLOWED_ALGORITHMS: 'RS256',
        SSO_SUBJECT_CLAIM: 'sub',
        SSO_PERSONAL_NUMBER_CLAIM: 'personal_number',
        SSO_DISPLAY_NAME_CLAIM: 'name',
        SSO_EMAIL_CLAIM: '',
        SSO_PERSONAL_NUMBER_PATTERN: '^(?:[0-9]{7}|[0-9]{9})$',
        AUTH_CLOCK_TOLERANCE_SECONDS: '5',
        AUTH_TOKEN_MAX_LENGTH: '16384',
        IDENTITY_SIGNING_KEY: signingKey,
        LOCAL_AUTH_HOST: loopback,
        LOCAL_AUTH_PORT: String(localAuthPort),
        LOCAL_AUTH_ISSUER: localAuthUrl + '/',
        LOCAL_AUTH_AUDIENCE: 'api://tamar-local-development',
        LOCAL_AUTH_CLIENT_ORIGIN: frontendOrigin,
        LOCAL_AUTH_TOKEN_TTL_SECONDS: process.env.LOCAL_AUTH_TOKEN_TTL_SECONDS || '900'
    };

    if (process.argv.includes('--initialize') || process.argv.includes('--preflight')) {
        const bootstrap = spawnTracked(process.execPath,
            ['scripts/bootstrap-local-installation.js', process.argv.includes('--preflight') ? '--preflight' : '--initialize'],
            { cwd: backendRoot, env: backendEnvironment, service: 'bootstrap', required: false });
        await waitForExit(bootstrap);
        return;
    }
    if (process.argv.includes('--seed-only')) throw new Error('Demo seeding is not part of normal startup. Use npm run initialize:tamar-local explicitly.');
    await Promise.all([frontendPort, localAuthPort, backendPort].map(assertPortAvailable));

    const localAuth = spawnTracked(
        process.execPath,
        ['scripts/local-auth/server.js'],
        { cwd: backendRoot, env: backendEnvironment, service: 'localAuth' }
    );
    await waitForHttp(localAuthUrl + '/health');
    diagnostics.record('dev-tamar.child-ready', { service: 'localAuth', processId: localAuth.pid });

    const backend = spawnTracked(
        process.execPath,
        ['src/server.js'],
        { cwd: backendRoot, env: backendEnvironment, service: 'backend', attest: true }
    );
    await waitForHttp('http://' + loopback + ':' + backendPort + '/api/health');
    diagnostics.record('dev-tamar.child-ready', { service: 'backend', processId: backend.pid });

    const viteCli = path.join(frontendRoot, 'node_modules', 'vite', 'bin', 'vite.js');
    if (!fs.existsSync(viteCli)) {
        throw new Error('Vite is not installed. Run npm ci --prefix tamar-front in the project root.');
    }

    const frontend = spawnTracked(
        process.execPath,
        [viteCli, '--host', loopback, '--port', String(frontendPort), '--strictPort'],
        {
            cwd: frontendRoot,
            service: 'frontend',
            env: {
                ...process.env,
                VITE_API_PROXY_TARGET: 'http://' + loopback + ':' + backendPort,
                VITE_TAMAR_LOCAL_PERSONAL_NUMBER_LOGIN: 'true',
                VITE_TAMAR_LOCAL_AUTH_URL: localAuthUrl
            }
        }
    );
    await waitForHttp(frontendOrigin);
    diagnostics.record('dev-tamar.child-ready', { service: 'frontend', processId: frontend.pid });
    fs.mkdirSync(runtimeDirectory, {recursive:true});
    fs.writeFileSync(manifestFile, JSON.stringify({supervisorPid:process.pid,status:'ready',root:projectRoot,stopFile,frontend:frontendOrigin,backend:'http://'+loopback+':'+backendPort,localAuth:localAuthUrl,children:[localAuth,backend,frontend].map(child=>({service:child.tamarService,pid:child.pid})),startedAt:new Date().toISOString(),diagnosticLog:diagnostics.file},null,2));
    publishedReadyManifest = true;
    setInterval(() => { if(fs.existsSync(stopFile)) void shutdown(0, { type: 'stop-file', file: stopFile }); },500).unref();
    diagnostics.record('dev-tamar.ready', { children: [localAuth, backend, frontend].map(child => ({ service: child.tamarService, processId: child.pid })) });

    console.log(JSON.stringify({
        event: 'dev-tamar.ready',
        frontend: frontendOrigin,
        backend: 'http://' + loopback + ':' + backendPort,
        localIdentityProvider: localAuthUrl,
        database: 'tamar_management'
    }));

};

process.once('SIGINT', () => shutdown(0, { type: 'signal', signal: 'SIGINT' }));
process.once('SIGTERM', () => shutdown(0, { type: 'signal', signal: 'SIGTERM' }));

main().catch((error) => {
    // A readiness poll can observe an intentional signal/stop already being
    // handled. Preserve the initiating reason rather than inventing a failure.
    if (shuttingDown) return;
    const failure = { type: 'startup-error', error: diagnostics.error(error) };
    process.stderr.write(diagnostics.record('dev-tamar.failed', failure) + '\n');
    firstFailure ||= failure;
    void shutdown(1, firstFailure);
});
