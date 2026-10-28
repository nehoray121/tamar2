import { suspendAccessTokenProvider, resumeAccessTokenProvider } from '../tickets/boards/api/authenticatedHttpClient.js';
import { createSharePointCurrentUserAdapter } from './sharepoint/sharePointCurrentUser.js';

export const createOrganizationalAuthentication = ({
    sharePoint = createSharePointCurrentUserAdapter(),
    suspendTokens = suspendAccessTokenProvider,
    resumeTokens = resumeAccessTokenProvider,
    getHost = () => globalThis.__TAMAR_AUTH__
} = {}) => {
    let active = true;
    let lifecycleGeneration = 0;
    const clear = () => {
        lifecycleGeneration += 1;
        active = false;
        suspendTokens();
        sharePoint.clear();
    };
    // Discovery is informational: only /api/auth/me may authorize Tamar access.
    const refreshProfile = async () => {
        if (!active) return sharePoint.getState();
        try { await sharePoint.load(); } catch { /* Safe error codes remain available in the profile snapshot. */ }
        return sharePoint.getState();
    };
    return Object.freeze({
        mode: 'organizational-sso',
        hasAccessToken: () => active,
        getSharePointState: () => sharePoint.getState(),
        refreshProfile,
        clear,
        restore: async () => {
            const generation = ++lifecycleGeneration;
            active = true;
            resumeTokens();
            await refreshProfile();
            return active && generation === lifecycleGeneration;
        },
        logout: async () => {
            const host = getHost();
            clear();
            // Optional host-owned logout follows the organization's actual provider.
            // Without it, only Tamar's local runtime is cleared; SharePoint stays signed in.
            if (typeof host?.logout === 'function') { await host.logout(); return { hostSessionEnded: true }; }
            return { hostSessionEnded: false };
        }
    });
};
