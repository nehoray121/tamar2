import config from '../../tamar-front/vite.config.js';

// Acceptance artifacts from concurrent workstreams may be locked on Windows.
// They are not application modules and must not be watched by this test server.
export default {
    ...config,
    server: {
        ...config.server,
        watch: { ignored: ['**/artifacts/**', '**/.tamar-backups/**', '**/codex-backups/**', '**/dist/**'] }
    }
};
