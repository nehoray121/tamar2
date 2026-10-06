import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

export default defineConfig({
    plugins: [{
        name: 'isolated-editor-baseline', enforce: 'pre',
        load(id) {
            if (!id.endsWith('/SettingsPage.jsx?editor-baseline')) return;
            return readFileSync(resolve('.tamar-backups/central-field-editor-20260923/src/pages/SettingsPage/SettingsPage.jsx'), 'utf8');
        }
    }, react()],
    server: { host: '127.0.0.1' },
    // The browser suite intercepts every API request. Never connect to a room DB.
    define: { 'import.meta.env.VITE_TAMAR_LOCAL_PERSONAL_NUMBER_LOGIN': '"false"' }
});
