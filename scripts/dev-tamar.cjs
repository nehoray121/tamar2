const { randomBytes } = require('node:crypto');
const { spawn } = require('node:child_process');
const { createServer } = require('node:net');
const fs = require('node:fs');
const path = require('node:path');

const projectRoot = path.resolve(__dirname, '..');
const backendRoot = path.join(projectRoot, 'tamar-server');
require('../tamar-server/node_modules/dotenv').config({ path: path.join(projectRoot, '.env.tamar.local'), quiet: true });
const runtimeDirectory = path.join(process.env.LOCALAPPDATA, 'Tamar', 'Runtime');
const stopFile = path.join(runtimeDirectory, 'stop-' + process.pid);
const manifestFile = path.join(runtimeDirectory, 'runtime.json');

const readPort = (name, fallback) => {
    const value = Number.parseInt(process.env[name] || String(fallback), 10);
    if (!Number.isInteger(value) || value < 1 || value > 65535) {
        throw new Error(name + ' must be a valid TCP port');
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
    const child = spawn(command, args, {
        cwd: options.cwd || projectRoot,
        env: options.env,
        stdio: options.stdio || ['inherit', 'inherit', 'inherit', 'ipc'],
        windowsHide: true
    });
    children.add(child);
    child.once('exit', () => children.delete(child));
    child.once('error', (error) => {
        console.error(JSON.stringify({
            event: 'dev-tamar.child-error',
            command: path.basename(command),
            message: error.message
        }));
    });
    return child;
};

const stopChild = async (child) => {
    if (!child || child.exitCode !== null || child.signalCode) return;
    const exited = new Promise(resolve => child.once('exit', resolve));
    if (child.tamarService === 'backend' || child.tamarService === 'localAuth') {
        if (child.connected) child.send({ type: 'system:local-shutdown' });
        await Promise.race([exited, new Promise(resolve => setTimeout(resolve, 12000))]);
    }
    if (child.exitCode === null && !child.signalCode) child.kill('SIGTERM');
    await Promise.race([exited, new Promise(resolve => setTimeout(resolve, 3000))]);
    if (child.exitCode === null && !child.signalCode) throw new Error('Owned service did not stop: ' + child.tamarService);
};

const shutdown = async (exitCode = 0) => {
    if (shuttingDown) return;
    shuttingDown = true;
    try {
        for (const child of [...children].reverse()) await stopChild(child);
        fs.mkdirSync(runtimeDirectory, { recursive: true });
        fs.writeFileSync(manifestFile, JSON.stringify({ supervisorPid: process.pid, status: 'stopped', stoppedAt: new Date().toISOString() }, null, 2));
        process.exit(exitCode);
    } catch (error) {
        console.error(JSON.stringify({event:'dev-tamar.shutdown-failed',message:error.message}));
        process.exit(1);
    }
};

const waitForHttp = async (url, timeoutMs = 20_000) => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        try {
            const response = await fetch(url);
            if (response.ok) return;
        } catch {}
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
            { cwd: backendRoot, env: backendEnvironment });
        await waitForExit(bootstrap);
        return;
    }
    if (process.argv.includes('--seed-only')) throw new Error('Demo seeding is not part of normal startup. Use npm run initialize:tamar-local explicitly.');
    await Promise.all([frontendPort, localAuthPort, backendPort].map(assertPortAvailable));

    const localAuth = spawnTracked(
        process.execPath,
        ['scripts/local-auth/server.js'],
        { cwd: backendRoot, env: backendEnvironment }
    );
    localAuth.tamarService = 'localAuth';
    await waitForHttp(localAuthUrl + '/health');

    const backend = spawnTracked(
        process.execPath,
        ['src/server.js'],
        { cwd: backendRoot, env: backendEnvironment }
    );
    backend.tamarService = 'backend';
    await waitForHttp('http://' + loopback + ':' + backendPort + '/api/health');

    const viteCli = path.join(projectRoot, 'node_modules', 'vite', 'bin', 'vite.js');
    if (!fs.existsSync(viteCli)) {
        throw new Error('Vite is not installed. Run npm install in the project root.');
    }

    const frontend = spawnTracked(
        process.execPath,
        [viteCli, '--host', loopback, '--port', String(frontendPort), '--strictPort'],
        {
            cwd: projectRoot,
            env: {
                ...process.env,
                VITE_API_PROXY_TARGET: 'http://' + loopback + ':' + backendPort,
                VITE_TAMAR_LOCAL_PERSONAL_NUMBER_LOGIN: 'true',
                VITE_TAMAR_LOCAL_AUTH_URL: localAuthUrl
            }
        }
    );
    frontend.tamarService = 'frontend';
    await waitForHttp(frontendOrigin);
    fs.mkdirSync(runtimeDirectory, {recursive:true});
    fs.writeFileSync(manifestFile, JSON.stringify({supervisorPid:process.pid,status:'ready',root:projectRoot,stopFile,frontend:frontendOrigin,backend:'http://'+loopback+':'+backendPort,localAuth:localAuthUrl,children:[localAuth,backend,frontend].map(child=>({service:child.tamarService,pid:child.pid})),startedAt:new Date().toISOString()},null,2));
    setInterval(() => { if(fs.existsSync(stopFile)) void shutdown(0); },500).unref();

    console.log(JSON.stringify({
        event: 'dev-tamar.ready',
        frontend: frontendOrigin,
        backend: 'http://' + loopback + ':' + backendPort,
        localIdentityProvider: localAuthUrl,
        database: 'tamar_management'
    }));

    for (const child of [localAuth, backend, frontend]) {
        child.once('exit', (code, signal) => {
            if (!shuttingDown) {
                console.error(JSON.stringify({
                    event: 'dev-tamar.unexpected-exit',
                    processId: child.pid,
                    code,
                    signal
                }));
                shutdown(1);
            }
        });
    }
};

process.once('SIGINT', () => shutdown(0));
process.once('SIGTERM', () => shutdown(0));

main().catch((error) => {
    console.error(JSON.stringify({
        event: 'dev-tamar.failed',
        message: error.message
    }));
    shutdown(1);
});
