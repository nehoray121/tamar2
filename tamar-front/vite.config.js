import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import path from 'node:path';
import { readRuntimeConfiguration } from './src/config/runtimeConfiguration.js';

const frontendRoot = fileURLToPath(new URL('.', import.meta.url));

export function createTamarConfig({ command, mode }, root = frontendRoot) {
  const extras = fs.readdirSync(root, { withFileTypes: true })
    .filter(entry => (entry.isFile() || entry.isSymbolicLink()) && /^\.env\./i.test(entry.name))
    .map(entry => entry.name);
  if (extras.length) throw new Error(`Only tamar-front/.env is active. Back up and consolidate: ${extras.join(', ')}`);
  if (!fs.existsSync(path.join(root, '.env'))) throw new Error('Create tamar-front/.env using ENV-GUIDE.md');
  const publicKeys = ['VITE_TAMAR_LOGIN_MODE', 'VITE_API_BASE_URL', 'VITE_SHAREPOINT_PROOF_FIELD'];
  const inherited = Object.fromEntries(Object.entries(process.env).filter(([key]) => key.startsWith('VITE_')));
  let env;
  try {
    for (const key of Object.keys(inherited)) delete process.env[key];
    // Use a fixed mode. Mode-specific files are rejected above, including when
    // the caller invokes Vite with a custom mode such as "example".
    env = loadEnv('tamar-runtime', root, 'VITE_');
  } finally {
    Object.assign(process.env, inherited);
  }
  for (const [key, value] of Object.entries(inherited)) {
    if (env[key] !== value) throw new Error(`Inherited ${key} conflicts with tamar-front/.env. Remove it from the launching shell.`);
  }
  const unsupported = Object.keys(env).filter(key => !publicKeys.includes(key));
  if (unsupported.length) throw new Error(`Unsupported public settings in tamar-front/.env: ${unsupported.join(', ')}`);
  const config = readRuntimeConfiguration(env);
  if (command === 'build' && config.loginMode === 'LOCAL') {
    throw new Error('LOCAL is development-only. Set VITE_TAMAR_LOGIN_MODE=PROD in tamar-front/.env before building.');
  }
  if (command === 'build' && !config.apiBaseUrl.startsWith('https://')) {
    throw new Error('A production build requires an HTTPS VITE_API_BASE_URL.');
  }
  return {
    root,
    // A staged build may share node_modules through a junction. Keep each
    // project's optimizer cache separate, including its React chunks.
    cacheDir: path.join(root, '.vite'),
    resolve: { dedupe: ['react', 'react-dom'] },
    optimizeDeps: { include: ['react', 'react-dom', 'react-dom/client', 'react-router-dom', 'react/jsx-runtime', 'react/jsx-dev-runtime'] },
    envDir: false,
    base: './',
    define: Object.fromEntries(Object.entries(env).map(([key, value]) => [`import.meta.env.${key}`, JSON.stringify(value)])),
    plugins: [react()],
    server: {
      host: '127.0.0.1', port: 5173, strictPort: true,
      hmr: mode === 'watch',
      // Keep Vite's module graph in sync even when automatic page updates are
      // disabled. watch:null leaves transformed source cached across reloads.
      watch: { ignored: ['**/artifacts/**', '**/dist*/**', '**/*Evidence*/**', '**/.tamar-*-backup-*/**', '**/__tests__/**', '**/tests/**'] }
    }
  };
}

export default defineConfig(createTamarConfig);
