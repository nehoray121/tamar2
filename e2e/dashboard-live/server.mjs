import fs from 'node:fs';
import path from 'node:path';
import { createServer } from '../../tamar-front/node_modules/vite/dist/node/index.js';
import react from '../../tamar-front/node_modules/@vitejs/plugin-react/dist/index.js';
import approvalFixtures from './pending-fixtures.cjs';
const root = path.resolve(import.meta.dirname, '../..');
const evidence = process.env.TAMAR_LIVE_OUTPUT;
if (!evidence) throw Error('TAMAR_LIVE_OUTPUT required');
const previewMode = process.env.LIVE_DASHBOARD_MODE || 'OPEN_ONLY';
if (!['OPEN_ONLY', 'PENDING_APPROVALS'].includes(previewMode)) throw Error('Invalid LIVE_DASHBOARD_MODE');
const port = Number(process.env.TAMAR_LIVE_PREVIEW_PORT || 5197);
const server = await createServer({
    configFile: false, root: path.join(root, 'tamar-front'), envFile: false,
    cacheDir: path.join(evidence, 'vite-cache'),
    resolve: { alias: { 'react-dom': path.join(root, 'tamar-front/node_modules/react-dom'), react: path.join(root, 'tamar-front/node_modules/react') } },
    define: { 'import.meta.env.VITE_TAMAR_LOGIN_MODE': '"PROD"', 'import.meta.env.VITE_API_BASE_URL': JSON.stringify('http://127.0.0.1:' + port) },
    plugins: [{ name: 'live-board-fixture', configureServer(vite) {
        vite.middlewares.use(async (req, res, next) => {
            if (req.url === '/approval-preview-data') {
                const { dashboard, rooms, transfer, intake } = approvalFixtures;
                res.setHeader('Content-Type', 'application/json');
                res.end(JSON.stringify({ payload: dashboard(previewMode), rooms, transfers: Array.from({ length: 8 }, (_, i) => transfer(i + 1)), intakes: Array.from({ length: 8 }, (_, i) => intake(i + 1)) })); return;
            }
            if (req.url.startsWith('/approval-preview?') || req.url === '/approval-preview') {
                res.setHeader('Content-Type', 'text/html; charset=utf-8');
                res.end(await vite.transformIndexHtml(req.url, '<!doctype html><html><head><meta charset="utf-8"><style>html,body,#root{height:100%;margin:0}#root{display:flex}.tamar-live-board-frame{display:block;flex:1;width:100%;min-height:0;border:0}</style></head><body><div id="root"></div><script type="module" src="/@fs/' + path.join(import.meta.dirname, 'pending-preview.jsx').replaceAll('\\', '/') + '"></script></body></html>')); return;
            }
            if (req.url === '/approved.html') { res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.end(fs.readFileSync(path.join(import.meta.dirname, 'fixtures/approved-board.html'))); return; }
            if (req.url === '/comparison') {
                res.setHeader('Content-Type', 'text/html; charset=utf-8');
                res.end(await vite.transformIndexHtml(req.url, '<!doctype html><html><head><meta charset="utf-8"><style>html,body,#root{height:100%;margin:0}#root{display:flex}.tamar-live-board-frame{display:block;flex:1;width:100%;min-height:0;border:0}</style></head><body><div id="root"></div><script type="module" src="/@fs/' + path.join(import.meta.dirname, 'harness.jsx').replaceAll('\\', '/') + '"></script></body></html>')); return;
            }
            // Test transport is supplied by Playwright, never proxy normal APIs.
            if (req.url.startsWith('/api/') || req.url.startsWith('/session/')) { res.statusCode = 503; res.end('Test transport required'); return; }
            next();
        });
    } }, react()],
    server: { host: '127.0.0.1', port, strictPort: true, proxy: {}, fs: { allow: [root] }, watch: { ignored: ['**/artifacts/**', '**/tamar-server/**'] } }
});
await server.listen();
console.log('Dashboard live fixture ready at http://127.0.0.1:' + port);
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, async () => { await server.close(); process.exit(0); });
