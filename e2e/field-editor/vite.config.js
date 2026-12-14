import { createRequire } from 'node:module';
const frontendDependencies = createRequire(new URL('../../tamar-front/package.json', import.meta.url));
const { defineConfig } = frontendDependencies('vite');
const react = frontendDependencies('@vitejs/plugin-react');
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const harnessPages = new Set(['input-audit.html', 'search-audit.html', 'dependency-audit.html']);
const harnessDirectory = '/e2e/field-input-audit/';

export default defineConfig({
    root: resolve('tamar-front'),
    envDir: false,
    resolve: { alias: { react: resolve('tamar-front/node_modules/react'), 'react-dom': resolve('tamar-front/node_modules/react-dom') } },
    server: { host: '127.0.0.1', fs: { allow: [resolve('.')] } },
    plugins: [{
        name: 'isolated-field-fixtures',
        config(config) {
            return { cacheDir: resolve('artifacts', 'field-fixture-vite', String(config.server?.port || 'default')) };
        },
        configureServer(server) {
            server.middlewares.use(async (request, response, next) => {
                const pathname = new URL(request.url, 'http://127.0.0.1').pathname;
                if (/^\/(api|socket\.io)(\/|$)/.test(pathname)) {
                    response.writeHead(403).end('Synthetic fixture interception required');
                    return;
                }
                if (!pathname.startsWith(harnessDirectory) || !harnessPages.has(pathname.slice(harnessDirectory.length))) return next();
                try {
                    const html = readFileSync(resolve('.' + pathname), 'utf8')
                        .replace(/src="(\/e2e\/field-input-audit\/[^"]+\.jsx)"/, (_, script) =>
                            `src="/@fs/${resolve('.' + script).replaceAll('\\', '/')}"`);
                    response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
                        .end(await server.transformIndexHtml(pathname, html));
                } catch (error) {
                    next(error);
                }
            });
        }
    }, {
        name: 'isolated-editor-baseline', enforce: 'pre',
        load(id) {
            if (!id.endsWith('/SettingsPage.jsx?editor-baseline')) return;
            return readFileSync(resolve('.tamar-backups/central-field-editor-20260923/src/pages/SettingsPage/SettingsPage.jsx'), 'utf8');
        }
    }, react()],
    // The browser suite intercepts every API request. Never connect to a room DB.
    define: {
        'import.meta.env.VITE_TAMAR_LOGIN_MODE': '"LOCAL"',
        'import.meta.env.VITE_API_BASE_URL': 'window.location.origin'
    }
});
