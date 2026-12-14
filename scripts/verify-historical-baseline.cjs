// Re-run broad unit suites against this task's exact pre-edit source, not Git HEAD.
const fs = require('node:fs'), path = require('node:path'), { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '..'), evidence = path.join(root, 'artifacts/historical-required-fields');
const target = fs.mkdtempSync(path.join(evidence, 'baseline-'));
const filter = file => !/(?:^|[\\/])(?:node_modules|dist|build|coverage|\.env[^\\/]*|\.git)(?:[\\/]|$)/.test(file)
    && !/historical(?:-required-fields|Fields)\.test\./.test(file)
    && !/historical-required-fields\.(?:unit|integration)\.test\./.test(file);
for (const dir of ['tamar-front', 'tamar-server', 'docs', 'e2e', 'scripts', 'tests']) fs.cpSync(path.join(root, dir), path.join(target, dir), { recursive: true, filter });
for (const file of fs.readdirSync(root)) if (/\.(?:json|[cm]?js)$/.test(file) && fs.statSync(path.join(root, file)).isFile()) fs.copyFileSync(path.join(root, file), path.join(target, file));
for (const dir of ['', 'tamar-front', 'tamar-server']) fs.symlinkSync(path.join(root, dir, 'node_modules'), path.join(target, dir, 'node_modules'), 'junction');
for (const file of JSON.parse(fs.readFileSync(path.join(evidence, 'original-files.json')))) fs.copyFileSync(path.join(evidence, 'before', file), path.join(target, file));
const discover = directory => fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => entry.isDirectory() ? discover(path.join(directory, entry.name)) : /\.unit\.test\.(js|cjs)$/.test(entry.name) ? [path.join(directory, entry.name)] : []);
const runs = [
    ['baseline-frontend-tests.log', ['scripts/run-tests.cjs'], path.join(target, 'tamar-front')],
    ['baseline-server-unit-tests.log', ['--test', '--test-concurrency=1', ...discover(path.join(target, 'tamar-server/tests'))], target]
];
const results = [];
for (const [name, args, cwd] of runs) {
    const log = fs.openSync(path.join(evidence, name), 'w');
    const result = spawnSync(process.execPath, args, { cwd, env: { ...process.env, NODE_ENV: 'test' }, windowsHide: true, stdio: ['ignore', log, log] });
    fs.closeSync(log); results.push({ name, status: result.status, error: result.error?.message });
}
fs.writeFileSync(path.join(evidence, 'baseline-results.json'), JSON.stringify({ target, results }, null, 2));
console.log(JSON.stringify({ target, results }));
