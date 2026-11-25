import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';

export async function recordBuild(root, dist = path.join(root, 'dist')) {
    const hash = createHash('sha256');
    async function visit(relative) {
        const full = path.join(root, relative), info = await fs.stat(full);
        if (info.isDirectory()) {
            for (const child of (await fs.readdir(full)).sort()) {
                if (!['__tests__', 'tests'].includes(child)) await visit(path.join(relative, child));
            }
        } else { hash.update(relative.replaceAll('\\', '/')); hash.update(await fs.readFile(full)); }
    }
    for (const source of ['src', 'vite.config.js', 'package.json', '.env', 'scripts/build-production.mjs', 'scripts/build-provenance.mjs']) await visit(source);
    for (const source of ['index.html', 'postcss.config.js', 'tailwind.config.js', 'postcss.config.cjs', 'tailwind.config.cjs', 'public']) {
        try { await visit(source); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    }
    const sourceHash = hash.digest('hex');
    const htmlPath = path.join(dist, 'index.html');
    const html = await fs.readFile(htmlPath, 'utf8');
    await fs.writeFile(htmlPath, html.replace('</head>', `<meta name="tamar-build-id" content="${sourceHash}"></head>`));
    const assets = [];
    for (const file of (await fs.readdir(path.join(dist, 'assets'))).sort()) {
        const bytes = await fs.readFile(path.join(dist, 'assets', file));
        assets.push({ path: 'assets/' + file, sha256: createHash('sha256').update(bytes).digest('hex') });
    }
    const receipt = { sourceHash, builtAt: new Date().toISOString(), inquiryTableVersion: 3, assets };
    await fs.writeFile(path.join(dist, 'tamar-build.json'), JSON.stringify(receipt, null, 2));
    console.log('TAMAR_BUILD_ID=' + sourceHash);
    return receipt;
}
