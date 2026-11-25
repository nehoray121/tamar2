// Used by the offline PowerShell installer. Never changes the active .env or dist.
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
const root = fileURLToPath(new URL('..', import.meta.url));
const manifest = process.argv[2];
if (!manifest || !path.isAbsolute(manifest)) throw Error('Supply an absolute staging manifest path');
const stage = await fs.mkdtemp(path.join(os.tmpdir(), 'tamar-display-release-'));
for (const name of ['src', 'scripts', 'package.json', 'index.html', 'vite.config.js', 'postcss.config.cjs', 'tailwind.config.cjs', '.env']) {
    await fs.cp(path.join(root, name), path.join(stage, name), { recursive: true });
}
for (const name of ['postcss.config.js', 'tailwind.config.js', 'public']) {
    try { await fs.cp(path.join(root, name), path.join(stage, name), { recursive: true }); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
}
await fs.symlink(path.join(root, 'node_modules'), path.join(stage, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir');
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('VITE_')));
execFileSync(process.execPath, ['scripts/build-production.mjs'], { cwd: stage, env: { ...env, npm_config_offline: 'true' }, stdio: 'inherit', windowsHide: true });
await fs.writeFile(manifest, JSON.stringify({ dist: path.join(stage, 'dist'), stage }));
