const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync, fork } = require('node:child_process');
const { randomBytes, randomUUID } = require('node:crypto');
const { once } = require('node:events');
const fs = require('node:fs/promises');
const http = require('node:http');
const path = require('node:path');
const { setTimeout: sleep } = require('node:timers/promises');
const { assertTestIsolation } = require('./helpers/testDatabase.js');

const loopback = '127.0.0.1';
async function availablePort() {
    const server = http.createServer().listen(0, loopback);
    await once(server, 'listening');
    const port = server.address().port;
    await new Promise(resolve => server.close(resolve));
    return String(port);
}

for (const mode of ['LOCAL', 'PROD/iisnode', 'PROD/extractor-only']) {
    const production = mode !== 'LOCAL';
    test(mode + ' honors inherited variables, loads missing defaults and boots',
        { skip: production && process.platform !== 'win32', timeout: 60000 }, async () => {
            const owner = assertTestIsolation();
            const root = path.resolve(__dirname, '..');
            const artifacts = path.join(root, 'artifacts');
            await fs.mkdir(artifacts, { recursive: true });
            const cwd = await fs.mkdtemp(path.join(artifacts, 'env-test-'));
            let child, exited;
            try {
                await fs.cp(path.join(root, 'src'), path.join(cwd, 'src'), { recursive: true });
                if (mode === 'PROD/extractor-only') {
                    // Replace only the isolated fixture. No listener or AD dependencies.
                    await fs.writeFile(path.join(cwd, 'src/shared/auth/getVerifiedWindowsPersonalNumber.js'),
                        "module.exports = req => req.headers['x-iisnode-logon_user'].split('\\\\')[1];\n");
                }
                const port = production ? '\\\\.\\pipe\\' + randomUUID() : await availablePort();
                const organizationDomain = 'lab.example.test';
                const env = {
                    SystemRoot: process.env.SystemRoot, PATH: process.env.PATH, TEMP: process.env.TEMP, TMP: process.env.TMP,
                    PORT: port, NODE_ENV: production ? 'production' : 'development',
                    AUTH_MODE: production ? 'verified_personal_number' : 'personal_number',
                    MONGODB_URI: owner.uri, MONGODB_DATABASE: 'tamar_management', IDENTITY_SIGNING_KEY: randomBytes(32).toString('hex'),
                    CLIENT_ORIGINS: production ? 'https://tamar.example.test' : 'http://127.0.0.1:5173',
                    CUSTOMER_EMAIL_MODE: 'disabled', ITZI_ENABLED: production ? 'true' : 'false', TEST_EMPTY: '',
                    ...(production ? { ITZI_IIS_NATIVE_PROFILE: path.join(cwd, 'fixture-profile.json'),
                        ITZI_WINDOWS_OPERATIONS: 'true', ITZI_WINDOWS_REQUESTER: 'true' } : {}),
                    ...(production ? { IISNODE_VERSION: 'fixture', TAMAR_WINDOWS_AUTH_DOMAIN: 'LAB',
                        TAMAR_IIS_IDENTITY_KEY: randomBytes(32).toString('hex'), TAMAR_SESSION_SIGNING_KEY: randomBytes(32).toString('base64') } : {})
                };
                if (mode === 'PROD/extractor-only') env.TAMAR_LOGIN_WINDOWS_AUTH_DOMAIN = organizationDomain;
                await fs.writeFile(path.join(cwd, '.env'), [
                    'PORT=4000', 'NODE_ENV=invalid', 'AUTH_MODE=', 'IISNODE_VERSION=', 'MONGODB_URI=', 'IDENTITY_SIGNING_KEY=',
                    'TAMAR_IIS_IDENTITY_KEY=', 'TAMAR_SESSION_SIGNING_KEY=', 'TEST_EMPTY=file', 'LOG_LEVEL=info',
                    'ITZI_ENABLED=false', 'ITZI_IIS_NATIVE_PROFILE='
                ].join('\n'));
                execFileSync(process.execPath, ['-e', [
                    "const assert = require('node:assert/strict'), before = { ...process.env };",
                    "require('./src/config/loadActiveEnv.js');",
                    "for (const key of Object.keys(before)) assert.equal(process.env[key], before[key], key);",
                    "assert.equal(process.env.LOG_LEVEL, 'info');",
                    "const config = require('./src/config/env.js').loadEnvironment();",
                    "assert.equal(String(config.port), before.PORT);",
                    "assert.equal(config.auth.mode, before.AUTH_MODE);",
                    "assert.equal(config.itzi.enabled, before.ITZI_ENABLED === 'true');",
                    "if(config.itzi.enabled) assert.equal(config.itzi.iisNativeProfile, before.ITZI_IIS_NATIVE_PROFILE);",
                    "assert.equal(config.nodeEnv, before.NODE_ENV);"
                ].join('\n')], { cwd, env, windowsHide: true, timeout: 10000 });
                child = fork(path.join(cwd, 'src/server.js'), [], { cwd, env, silent: true, windowsHide: true, execArgv: [] });
                exited = once(child, 'exit');
                let log = '';
                child.stdout.on('data', chunk => { log += chunk; });
                child.stderr.on('data', chunk => { log += chunk; });
                for (let i = 0; !log.includes('server.listening'); i++) {
                    if (child.exitCode !== null || i >= 350) throw new Error('Boot failed: ' + log);
                    await sleep(100);
                }
                const target = production ? { socketPath: port } : { host: loopback, port };
                if (mode === 'PROD/extractor-only') {
                    const account = organizationDomain + '\\Z' + randomBytes(8).toString('hex');
                    const headers = {
                        Origin: env.CLIENT_ORIGINS, 'X-Iisnode-Auth_User': account, 'X-Iisnode-Logon_User': account,
                        'X-Iisnode-Auth_Type': 'Negotiate', 'X-Tamar-IIS-Identity-Key': env.TAMAR_IIS_IDENTITY_KEY
                    };
                    const call = (route, method, headers) => new Promise((resolve, reject) => {
                        const req = http.request({ ...target, path: route, method, headers, agent: false,
                            signal: AbortSignal.timeout(3000) }, res => {
                            let body = '';
                            res.setEncoding('utf8');
                            res.on('data', chunk => { body += chunk; });
                            res.on('end', () => {
                                const payload = JSON.parse(body);
                                resolve({ status: res.statusCode, code: payload.error?.code ?? payload.code });
                            });
                        });
                        req.on('error', reject);
                        req.end();
                    });
                    // The dotted domain reached the extractor and Mongo account lookup.
                    assert.deepEqual(await call('/api/auth/me', 'POST', headers),
                        { status: 403, code: 'USER_NOT_PROVISIONED' });
                    // The same account prefix is still rejected by IT-Zi's domain check.
                    assert.deepEqual(await call('/api/integrations/itzi/v2/catalog', 'GET', headers),
                        { status: 403, code: 'ITZI_WINDOWS_DOMAIN_FORBIDDEN' });
                    assert.deepEqual(await call('/api/auth/me', 'POST', { ...headers, Origin: 'https://other.example.test' }),
                        { status: 403, code: 'CORS_ORIGIN_DENIED' });
                }
                if (production) {
                    const status = await new Promise((resolve, reject) => {
                        http.get({ ...target, path: '/api/integrations/itzi/v2/catalog', agent: false,
                            signal: AbortSignal.timeout(3000) }, res => {
                            res.resume();
                            resolve(res.statusCode);
                        }).on('error', reject);
                    });
                    assert.equal(status, 401);
                }
                for (const route of ['/api/health', '/api/health/ready', '/socket.io/?EIO=4&transport=polling']) {
                    const status = await new Promise((resolve, reject) => {
                        const req = http.get({ ...target, path: route, agent: false, signal: AbortSignal.timeout(3000) }, res => {
                            res.resume();
                            resolve(res.statusCode);
                        });
                        req.on('error', reject);
                    });
                    assert.equal(status, 200, route);
                }
                child.send({ type: 'system:smoke-shutdown' });
                const [code] = await Promise.race([exited, sleep(12000, [null], { ref: false })]);
                assert.equal(code, 0);
            } finally {
                if (child && child.exitCode === null) { child.kill(); await exited; }
                if (path.dirname(await fs.realpath(cwd)) === await fs.realpath(artifacts)) {
                    await fs.rm(cwd, { recursive: true, force: true });
                }
            }
        });
}
