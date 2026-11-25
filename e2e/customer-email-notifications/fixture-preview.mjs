// Production-mode build for an owned test API on an ephemeral loopback port.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, preview } from '../../tamar-front/node_modules/vite/dist/node/index.js';
import react from '../../tamar-front/node_modules/@vitejs/plugin-react/dist/index.js';
const [portArg, apiArg, outDir] = process.argv.slice(2);
const port = Number(portArg), api = new URL(apiArg);
if (!(port > 0 && port < 65536) || api.protocol !== 'http:' || api.hostname !== '127.0.0.1' || !api.port || api.origin !== apiArg)
    throw Error('Expected an owned loopback API and frontend port');
const root = fileURLToPath(new URL('../../tamar-front/', import.meta.url));
const config = { root, configFile: false, envFile: false, envDir: false, plugins: [react()],
    define: { 'import.meta.env.VITE_TAMAR_LOGIN_MODE': '"PROD"', 'import.meta.env.VITE_API_BASE_URL': JSON.stringify(api.origin) },
    build: { outDir: path.resolve(outDir), emptyOutDir: false } };
await build(config);
await preview({ ...config, preview: { host: '127.0.0.1', port, strictPort: true } });
