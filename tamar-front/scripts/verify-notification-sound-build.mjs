import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const work = await fs.mkdtemp(path.join(os.tmpdir(), 'tamar-audio-build-'));
const dependencies = path.join(work, 'node_modules');
let server;
try {
    for (const file of ['package.json', 'index.html', 'vite.config.js', 'src', 'scripts/build-production.mjs', 'scripts/build-provenance.mjs',
        'postcss.config.js', 'tailwind.config.js', 'postcss.config.cjs', 'tailwind.config.cjs']) {
        await fs.cp(path.join(root, file), path.join(work, file), { recursive: true });
    }
    await fs.writeFile(path.join(work, '.env'), 'VITE_TAMAR_LOGIN_MODE=PROD\nVITE_API_BASE_URL=https://tamar-audio.example.invalid\n');
    await fs.symlink(path.join(root, 'node_modules'), dependencies, process.platform === 'win32' ? 'junction' : 'dir');
    const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('VITE_')));
    const windows = process.platform === 'win32';
    execFileSync(windows ? 'cmd.exe' : 'npm', windows ? ['/d', '/c', 'npm.cmd run build'] : ['run', 'build'],
        { cwd: work, env: { ...env, npm_config_offline: 'true' }, stdio: 'inherit', windowsHide: true });
    const dist = path.join(work, 'dist');
    const files = await fs.readdir(path.join(dist, 'assets'));
    const scripts = files.filter(name => name.endsWith('.js'));
    const chunks = await Promise.all(scripts.map(name => fs.readFile(path.join(dist, 'assets', name), 'utf8')));
    assert.ok(chunks.some(chunk => chunk.includes('createOscillator') && chunk.includes('exponentialRampToValueAtTime')));
    const html = await fs.readFile(path.join(dist, 'index.html'), 'utf8');
    const entries = [...html.matchAll(/(?:src|href)="([^"]+)"/g)].map(match => match[1]);
    assert.ok(entries.length && entries.every(entry => entry.startsWith('./assets/')));
    const prefixes = ['/Tamar/', '/sites/IT/SiteAssets/Tamar/'];
    server = http.createServer(async (req, res) => {
        const relative = prefixes.find(prefix => req.url.startsWith(prefix));
        const resource = relative && req.url.slice(relative.length);
        if (resource === 'index.html') res.end(html);
        else if (files.some(name => 'assets/' + name === resource)) res.end(await fs.readFile(path.join(dist, resource)));
        else { res.statusCode = 404; res.end(); }
    });
    await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
    for (const prefix of prefixes) {
        const index = new URL(prefix + 'index.html', 'http://127.0.0.1:' + server.address().port);
        assert.equal((await fetch(index)).status, 200);
        for (const entry of [...new Set([...entries, ...scripts.map(file => './assets/' + file)])]) {
            const response = await fetch(new URL(entry, index));
            assert.equal(response.status, 200, entry);
            assert.ok((await response.arrayBuffer()).byteLength, entry);
        }
    }
    console.log('PASS production build, bundled Web Audio and nested HTTP asset paths');
} finally {
    if (server?.listening) await new Promise(resolve => server.close(resolve));
    // Unlink the dependency junction before removing the owned temporary build.
    try { await fs.unlink(dependencies); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    await fs.rm(work, { recursive: true, force: true });
}
