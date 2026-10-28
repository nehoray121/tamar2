import { createRequire } from 'node:module';
const frontendDependencies = createRequire(new URL('../../tamar-front/package.json', import.meta.url));
const { defineConfig, mergeConfig } = frontendDependencies('vite');
import editorConfig from '../field-editor/vite.config.js';

export default mergeConfig(editorConfig, defineConfig({
    optimizeDeps: { entries: ['index.html'] },
    // Parallel workspace tasks write evidence archives. They are not app
    // sources, and watching a locked ZIP can terminate Vite on Windows.
    server: { watch: { ignored: ['**/artifacts/**', '**/.tamar-backups/**', '**/codex-backups/**', '**/tamar-backups/**', '**/tamar-server/**'] } }
}));
