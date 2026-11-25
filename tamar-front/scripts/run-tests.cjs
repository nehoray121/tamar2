const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const collect = directory => fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const file = path.join(directory, entry.name);
    return entry.isDirectory() ? collect(file) : /\.test\.(?:js|cjs|mjs)$/.test(entry.name) ? [file] : [];
});
const child = spawn(process.execPath, ['--import', './tests/helpers/vite-test-env.mjs', '--test', '--test-concurrency=1',
    ...collect(path.join(root, 'src')), ...collect(path.join(root, 'tests'))], {
    cwd: root, stdio: 'inherit', windowsHide: true
});
child.once('error', error => { console.error(error.message); process.exitCode = 1; });
child.once('exit', code => { process.exitCode = code ?? 1; });
