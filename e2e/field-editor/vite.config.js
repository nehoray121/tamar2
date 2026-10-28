import { createRequire } from 'node:module';
const frontendDependencies = createRequire(new URL('../../tamar-front/package.json', import.meta.url));
const { defineConfig } = frontendDependencies('vite');
const react = frontendDependencies('@vitejs/plugin-react');
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

export default defineConfig({
    root: resolve('tamar-front'),
    resolve: { alias: { react: resolve('tamar-front/node_modules/react'), 'react-dom': resolve('tamar-front/node_modules/react-dom') } },
    server: { host: '127.0.0.1', fs: { allow: [resolve('.')] } },
    plugins: [{
        name: 'isolated-editor-baseline', enforce: 'pre',
        load(id) {
            if (!id.endsWith('/SettingsPage.jsx?editor-baseline')) return;
            return readFileSync(resolve('.tamar-backups/central-field-editor-20260923/src/pages/SettingsPage/SettingsPage.jsx'), 'utf8');
        }
    }, react()],
    // The browser suite intercepts every API request. Never connect to a room DB.
    define: { 'import.meta.env.VITE_TAMAR_LOCAL_PERSONAL_NUMBER_LOGIN': '"false"' }
});
