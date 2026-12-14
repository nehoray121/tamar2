import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { recordBuild } from './build-provenance.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const args = process.argv.slice(2);
const outputName = args.length ? args[1] : 'dist';
if (args.length && (args.length !== 2 || args[0] !== '--outDir'
    || !/^dist(?:-[a-z0-9][a-z0-9-]*)?$/i.test(outputName || ''))) {
    throw new Error('Use --outDir dist or --outDir dist-<name> within tamar-front.');
}

const outDir = path.join(root, outputName);
async function verifyOutputDirectory(directory) {
    let info;
    try { info = await fs.lstat(directory); }
    catch (error) {
        if (error.code === 'ENOENT') return;
        throw error;
    }
    if (!info.isDirectory() || info.isSymbolicLink()) {
        throw new Error('Build output must be a regular directory in tamar-front.');
    }
    for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
        if (entry.isSymbolicLink() || /^(?:web\.config|\.env(?:\..*)?)$/i.test(entry.name)) {
            throw new Error('Existing deployment configuration is in the build directory. Use --outDir dist-<name> for a separate output.');
        }
        if (entry.isDirectory()) await verifyOutputDirectory(path.join(directory, entry.name));
    }
}

// Both commands run the same .env checks. The output may be staged beside an
// existing IIS directory without handing that directory to Vite's cleanup.
await verifyOutputDirectory(outDir);
process.env.NODE_ENV = 'production';
const { build } = await import('vite');
await build({ root, mode: 'production', build: { outDir, emptyOutDir: true } });
await recordBuild(root, outDir);

