const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

exports.startIsolatedServer = settings => {
    const owner = JSON.parse(fs.readFileSync(process.env.TAMAR_TEST_OWNERSHIP, 'utf8'));
    if (settings.NODE_ENV !== 'test' || new URL(settings.MONGODB_URI).hostname !== '127.0.0.1'
        || owner.uri !== settings.MONGODB_URI || !owner.emptyApplicationDatabases) throw Error('Owned test replica required');
    const source = path.resolve(__dirname, '../..');
    const artifacts = path.join(source, 'artifacts');
    fs.mkdirSync(artifacts, { recursive: true });
    const fixture = fs.mkdtempSync(path.join(artifacts, 'isolated-server-'));
    const cleanup = () => {
        if (path.dirname(fs.realpathSync(fixture)) !== fs.realpathSync(artifacts)) throw Error('Unexpected fixture location');
        fs.rmSync(fixture, { recursive: true, force: true });
    };
    try {
        for (const name of ['src', 'scripts', 'package.json']) fs.cpSync(path.join(source, name), path.join(fixture, name), { recursive: true });
        // Callers pass only explicit synthetic settings; inherited host variables never go into the file.
        fs.writeFileSync(path.join(fixture, '.env'), Object.entries(settings).map(([k,v]) => {
            if (!/^[A-Z0-9_]+$/.test(k) || /[\r\n"#]/.test(v)) throw Error('Invalid fixture setting: ' + k);
            return k + '="' + v + '"';
        }).join('\n'));
        const child = spawn(process.execPath, [path.join(fixture, 'src/server.js')], {
            cwd: fixture, env: { ...process.env, ...settings }, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe', 'ipc']
        });
        child.once('close', cleanup);
        return child;
    } catch (error) { cleanup(); throw error; }
};
