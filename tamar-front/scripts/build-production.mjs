import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, loadEnv } from 'vite';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const env = { ...loadEnv('production', root, ''), ...process.env };
for (const name of ['FRONTEND_PUBLIC_ORIGIN', 'VITE_API_BASE_URL', 'VITE_SOCKET_URL']) {
    let url;
    try { url = new URL(env[name]); } catch { throw new Error(`${name} must be set to an approved HTTPS origin`); }
    if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash
        || /^(localhost|127\..*|\[::1\])$/i.test(url.hostname) || /\.(invalid|test)$/.test(url.hostname)) {
        throw new Error(`${name} must be an approved non-loopback HTTPS origin without a path or credentials`);
    }
}
if (env.VITE_TAMAR_LOCAL_PERSONAL_NUMBER_LOGIN === 'true' || env.VITE_TAMAR_LOCAL_AUTH_URL) {
    throw new Error('Local authentication must be disabled for production');
}
// Build with the existing React/Vite dependency versions on the frontend host.
await build({ root, mode: 'production', define: {
    'import.meta.env.VITE_API_BASE_URL': JSON.stringify(env.VITE_API_BASE_URL),
    'import.meta.env.VITE_SOCKET_URL': JSON.stringify(env.VITE_SOCKET_URL),
    'import.meta.env.VITE_TAMAR_LOCAL_PERSONAL_NUMBER_LOGIN': JSON.stringify('false'),
    'import.meta.env.VITE_TAMAR_LOCAL_AUTH_URL': JSON.stringify('')
} });
