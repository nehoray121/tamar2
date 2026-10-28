// Isolated XLSX UI test host. No application startup, database or real auth service.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const root = path.resolve(__dirname, '../..');
const origin = 'http://127.0.0.1:5197';
if (!process.env.TAMAR_EXCEL_OUTPUT) throw Error('TAMAR_EXCEL_OUTPUT is required');
const evidence = path.resolve(process.env.TAMAR_EXCEL_OUTPUT);
const deny = () => { throw Error('XLSX_FIXTURE_OUTBOUND_NETWORK_FORBIDDEN'); };
require('node:net').Socket.prototype.connect = deny;
for (const module of ['node:http', 'node:https']) {
    require(module).request = deny;
    require(module).get = deny;
}
globalThis.fetch = deny;

(async () => {
    fs.mkdirSync(evidence, { recursive: true });
    const { createServer } = await import(pathToFileURL(path.join(root, 'tamar-front/node_modules/vite/dist/node/index.js')));
    const { default: react } = await import(pathToFileURL(path.join(root, 'tamar-front/node_modules/@vitejs/plugin-react/dist/index.js')));
    const plugin = {
        name: 'xlsx-isolated-fixture', enforce: 'pre',
        transformIndexHtml(html) {
            return html.replace('</body>', `<script type="module">
                import {useSessionStore} from '/src/store/session.store.js';
                window.__TAMAR_RESPONSIVE_TRANSITIONS__=[];
                window.__TAMAR_EXCEL_FIXTURE__={syntheticOnly:true};
                let attempts=0;
                const timer=setInterval(()=>{
                    const state=useSessionStore.getState();
                    if(state.authStatus==='authenticated'&&state.organizationHierarchy.rooms.length){
                        clearInterval(timer);
                        state.selectRoom(state.organizationHierarchy.rooms[0]);
                        useSessionStore.getState().navigate('dashboard');
                        window.__TAMAR_RESPONSIVE_TRANSITIONS__.push({reason:'fixture-selection-end'});
                    }else if(++attempts>100)clearInterval(timer);
                },100);
            </script></body>`);
        },
        configureServer(server) {
            server.middlewares.use((request, response, next) => {
                const pathname = new URL(request.url, origin).pathname;
                // Playwright owns synthetic API/auth/WebSocket responses. A missing
                // interception must fail closed, never fall through to a real service.
                if (/^\/(api|session|socket\.io)(\/|$)/.test(pathname) || !['GET', 'HEAD'].includes(request.method)) {
                    response.writeHead(403, { 'Content-Type': 'application/json' });
                    response.end(JSON.stringify({ error: 'SYNTHETIC_INTERCEPTION_REQUIRED' }));
                    return;
                }
                next();
            });
        }
    };
    const server = await createServer({
        configFile: false, envFile: false, root: path.join(root, 'tamar-front'),
        cacheDir: path.join(evidence, 'vite-cache'), plugins: [plugin, react()],
        define: {
            'import.meta.env.VITE_TAMAR_LOCAL_PERSONAL_NUMBER_LOGIN': '"true"',
            'import.meta.env.VITE_TAMAR_LOCAL_AUTH_URL': JSON.stringify(origin),
            'import.meta.env.VITE_API_BASE_URL': '""',
            'import.meta.env.VITE_SOCKET_URL': '""'
        },
        server: { host: '127.0.0.1', port: 5197, strictPort: true, proxy: {},
            fs: { strict: true, allow: [root] },
            watch: { ignored: ['**/artifacts/**', '**/tamar-server/**', '**/e2e/**'] } }
    });
    await server.listen();
    fs.writeFileSync(path.join(evidence, 'isolated-runtime.json'), JSON.stringify({
        startedAt: new Date().toISOString(), pid: process.pid, origin, root,
        node: process.version, syntheticOnly: true, outboundSocketFence: true,
        envFilesLoaded: false, applicationServerStarted: false, databaseConnection: false
    }, null, 2));
    console.log(`Synthetic XLSX host ready: ${origin}`);
    const close = async () => { await server.close(); process.exit(0); };
    process.on('SIGTERM', close); process.on('SIGINT', close);
})().catch(error => { console.error(error); process.exitCode = 1; });
