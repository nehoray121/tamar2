'use strict';
const fs = require('node:fs/promises'), path = require('node:path'), http = require('node:http');
const { execFileSync } = require('node:child_process');
const { startAcceptanceBrowser, expect, id } = require('./acceptance-browser-runtime.cjs');
const root = path.resolve(__dirname, '../..');

// Real production build, unchanged compiled JS, real isolated API. The only
// network substitution maps the build's HTTPS test origin to the owned API.
async function startProductionBrowser(options = {}) {
    const env = await startAcceptanceBrowser(options);
    const buildRoot = path.join(env.output, 'production-source');
    let server;
    try {
        await fs.mkdir(buildRoot);
        for (const name of ['src', 'scripts', 'package.json', 'index.html', 'vite.config.js', 'postcss.config.cjs', 'tailwind.config.cjs']) {
            await fs.cp(path.join(root, 'tamar-front', name), path.join(buildRoot, name), { recursive: true });
        }
        for (const name of ['postcss.config.js', 'tailwind.config.js', 'public']) {
            try { await fs.cp(path.join(root, 'tamar-front', name), path.join(buildRoot, name), { recursive: true }); }
            catch (error) { if (error.code !== 'ENOENT') throw error; }
        }
        await fs.symlink(path.join(root, 'tamar-front/node_modules'), path.join(buildRoot, 'node_modules'), 'junction');
        const apiOrigin = options.apiOrigin || 'https://tamar-fixture.invalid';
        await fs.writeFile(path.join(buildRoot, '.env'), `VITE_TAMAR_LOGIN_MODE=PROD\nVITE_API_BASE_URL=${apiOrigin}\n`);
        // Test-only fault injection modifies the isolated build copy, never the workspace.
        if (options.transformProductionSource) await options.transformProductionSource(buildRoot);
        const childEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('VITE_')));
        execFileSync(process.execPath, ['scripts/build-production.mjs'], { cwd: buildRoot, env: { ...childEnv, NODE_ENV: 'production', npm_config_offline: 'true' }, stdio: 'inherit', windowsHide: true });
        const dist = path.join(buildRoot, 'dist');
        const receipt = JSON.parse(await fs.readFile(path.join(dist, 'tamar-build.json'), 'utf8'));
        server = http.createServer(async (req, res) => {
            const pathname = new URL(req.url, 'http://fixture').pathname.replace(/^\/tamar(?=\/)/, '');
            if (pathname.startsWith('/src/') || pathname.includes('..')) { res.writeHead(404); res.end(); return; }
            const relative = pathname.startsWith('/assets/') ? pathname.slice(1) : pathname === '/tamar-build.json' ? 'tamar-build.json' : 'index.html';
            try {
                const body = await fs.readFile(path.join(dist, relative));
                res.setHeader('Content-Type', relative.endsWith('.js') ? 'text/javascript' : relative.endsWith('.css') ? 'text/css' : relative.endsWith('.json') ? 'application/json' : 'text/html');
                res.setHeader('Cache-Control', relative === 'index.html' ? 'no-store' : 'public, max-age=31536000, immutable');
                res.end(body);
            } catch { res.writeHead(404); res.end(); }
        });
        await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
        const origin = 'http://127.0.0.1:' + server.address().port;
        env.runtime.config.clientOrigins.push(origin);
        return { ...env, origin, receipt, buildRoot,
            createPage: async ({ go = true, ...opts } = {}) => {
                const result = await env.createPage({ ...opts, go: false });
                if (!options.apiOrigin) await result.context.route(apiOrigin + '/**', async route => {
                    const url = new URL(route.request().url());
                    try { const response = await route.fetch({ url: env.runtime.baseUrl + url.pathname + url.search }); await route.fulfill({ response }); }
                    catch { await route.abort(); }
                });
                if (go) {
                    await result.page.goto(origin + '/?roomId=' + (opts.roomId || id(env.fixture.rooms[0])));
                    await expect(result.page.locator('.dashboard-page-v4b')).toBeVisible({ timeout: 30000 });
                }
                return result;
            },
            close: async () => { await env.close(); await new Promise(resolve => server.close(resolve)); }
        };
    } catch (error) { if (server) await new Promise(resolve => server.close(resolve)); await env.close(); throw error; }
}
module.exports = { startProductionBrowser };
