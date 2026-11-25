import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { existsSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

const require = createRequire(new URL('../../tamar-front/package.json', import.meta.url));
const frontend = fileURLToPath(new URL('../../tamar-front', import.meta.url));

export default {
    envDir: false,
    define: { 'import.meta.env.VITE_TAMAR_LOGIN_MODE': '"LOCAL"', 'import.meta.env.VITE_API_BASE_URL': '"http://127.0.0.1:35267"' },
    resolve: { alias: Object.fromEntries(['react/jsx-dev-runtime', 'react/jsx-runtime', 'react-dom/client', 'react-dom', 'react-router-dom', 'react'].map(name => [name, require.resolve(name)])) },
    css: { postcss: frontend },
    plugins: [{
        name: 'super-admin-ui-baseline',
        enforce: 'pre',
        load(id) {
            if (!process.env.TAMAR_UI_BASELINE || !id.replaceAll('\\', '/').includes('/tamar-front/src/')) return;
            const previous = join(process.env.TAMAR_UI_BASELINE, 'tamar-front', relative(frontend, id));
            if (existsSync(previous)) return readFileSync(previous, 'utf8');
        }
    }, require('@vitejs/plugin-react')()],
    server: { host: '127.0.0.1', hmr: false, watch: null }
};
