const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const run = JSON.parse(fs.readFileSync(process.env.TAMAR_E2E_RUN_POINTER || path.resolve('artifacts/final-plaintext-identity/active-run.json')));
const root = process.env.TAMAR_E2E_APP_ROOT || path.resolve(__dirname, '../..');
const stage = process.argv[2];
const files = directory => fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const file = path.join(directory, entry.name);
    return entry.isDirectory() ? files(file) : /\.test\.(?:js|cjs)$/.test(file) ? [file] : [];
});
const backend = path.join(root, 'tamar-server');
const stages = {
    'backend-all': { cwd: backend, args: ['--test', '--test-concurrency=1', ...files(path.join(backend, 'tests')).sort()] },
    'backend-package': { cwd: backend, args: ['scripts/run-tests.js'] },
    'frontend-all': { cwd: path.join(root, 'tamar-front'), args: ['--test', '--test-concurrency=1', ...[...files(path.join(root, 'tamar-front/src')), ...files(path.join(root, 'tamar-front/tests'))].sort()] },
    'frontend-package': { cwd: root, args: ['--run', 'test'] },
    focused: { cwd: root, args: ['--test', '--test-concurrency=1',
        'tamar-server/tests/plaintext-personal-number-migration.integration.test.js', 'tamar-server/tests/plaintext-personal-number-qa.integration.test.js',
        'tamar-server/tests/phase2b-authentication.unit.test.js', 'tamar-server/tests/phase2b-http-access.integration.test.js', 'tamar-server/tests/phase2b-socket.integration.test.js',
        'tamar-server/tests/plaintext-personal-number-logging.test.js', 'tamar-server/tests/user-management-plaintext.unit.test.cjs', 'tamar-server/tests/user-search-regression.test.cjs',
        'tamar-server/tests/user-management-delete-create-authorization.test.js', 'tamar-server/tests/local-auth-persistence.unit.test.cjs',
        'tamar-front/src/features/inquiries/__tests__/personalNumberInput.test.js', 'tamar-front/src/features/inquiries/__tests__/fieldInputAudit.test.js', 'tamar-front/tests/user-management-frontend.test.js'] },
    architecture: { cwd: backend, args: ['scripts/verify-architecture.js'] },
    build: { cwd: root, args: ['--run', 'build'] },
    'production-auth': { cwd: root, args: ['scripts/verify-production-auth.cjs'] },
    controlled: { cwd: path.resolve(__dirname, '../..'), args: ['--test', '--test-concurrency=1', path.join(__dirname, 'controlled.test.cjs')] },
    browser: { cwd: path.resolve(__dirname, '../..'), args: ['node_modules/@playwright/test/cli.js', 'test', '--config=e2e/current-user-integration-verification/acceptance.config.cjs'] }
};
if (!stages[stage]) throw Error('Unknown verification stage');
const runtime = JSON.parse(fs.readFileSync(path.join(run.output, 'private/runtime.json')));
if (runtime.runId !== run.runId || !runtime.uri.startsWith('mongodb://127.0.0.1:38923/?replicaSet=finalidentity_')) throw Error('Owned isolated runtime required');
const { cwd, args } = stages[stage];
const logPath = path.join(run.output, 'logs', `final-${stage}.log`);
const log = fs.createWriteStream(logPath);
const startedAt = new Date().toISOString();
const child = spawn(process.execPath, args, { cwd, windowsHide: true, env: { ...process.env,
    NODE_ENV: stage === 'build' ? 'production' : 'test', TEST_MONGODB_URI: runtime.uri,
    LOCALAPPDATA: path.join(runtime.temporary, 'verification-sessions'),
    TAMAR_E2E_RUN_POINTER: process.env.TAMAR_E2E_RUN_POINTER || path.resolve('artifacts/final-plaintext-identity/active-run.json')
}, stdio: ['ignore', 'pipe', 'pipe'] });
child.stdout.pipe(log); child.stderr.pipe(log);
const timer = setTimeout(() => { child.kill(); }, 600000);
child.once('error', () => { clearTimeout(timer); process.exitCode = 1; });
child.once('exit', (code, signal) => {
    clearTimeout(timer);
    log.end(() => {
        const text = fs.readFileSync(logPath, 'utf8').replace(/\x1b\[[0-9;]*[A-Za-z]/g, '');
        const counts = Object.fromEntries(['tests','pass','fail','cancelled','skipped'].map(key => [key, Number(text.match(new RegExp(`(?:ℹ |# )${key} (\\d+)`))?.[1] || 0)]));
        if (stage === 'browser') {
            counts.pass = Number(text.match(/(?:^|\n)\s*(\d+) passed\b/)?.[1] || 0);
            counts.fail = Number(text.match(/(?:^|\n)\s*(\d+) failed\b/)?.[1] || 0);
            counts.tests = Number(text.match(/Running (\d+) tests/)?.[1] || 0);
        }
        const summary = { stage, status: code === 0 && !signal ? 'PASS' : 'FAIL', exitCode: code, signal, startedAt, endedAt: new Date().toISOString(), cwd, command: [process.execPath, ...args], counts };
        fs.mkdirSync(path.join(run.output, 'results'), { recursive: true });
        fs.writeFileSync(path.join(run.output, 'results', `${stage}.json`), JSON.stringify(summary, null, 2));
        console.log(JSON.stringify({ stage, status: summary.status, counts }));
        process.exitCode = code ?? 1;
    });
});
