import { configureOrganizationalContext } from '../tickets/boards/api/authenticatedHttpClient.js';
import { createSharePointCurrentUserAdapter } from './sharepoint/sharePointProfile.js';

const failure = code => Object.assign(new Error(code), { code });

export const createOrganizationalAuthentication = ({
    sharePoint = createSharePointCurrentUserAdapter(),
    getStorage = () => globalThis.sessionStorage
} = {}) => {
    const endedKey = 'tamar:organizational-session-ended:v1';
    const rememberEnded = ended => {
        try { if (ended) getStorage()?.setItem(endedKey, '1'); else getStorage()?.removeItem(endedKey); } catch { /* Cleanup remains effective in memory; reload persistence requires storage. */ }
    };
    let active = true;
    try { active = getStorage()?.getItem(endedKey) !== '1'; } catch { /* Restricted browser storage. */ }
    const resetCredentials = () => configureOrganizationalContext(null);
    resetCredentials();
    let lifecycleGeneration = 0;
    const clear = () => {
        lifecycleGeneration += 1;
        active = false;
        rememberEnded(true);
        resetCredentials();
        sharePoint.clear();
    };
    const refreshProfile = async ({ background = false } = {}) => {
        if (!active) throw failure('AUTH_TOKEN_UNAVAILABLE');
        const generation = lifecycleGeneration;
        if (!background) resetCredentials();
        const profile = await sharePoint.load();
        if (!active || generation !== lifecycleGeneration) throw failure('SP_REQUEST_SUPERSEDED');
        configureOrganizationalContext(profile.personalNumber);
        return sharePoint.getState();
    };
    return Object.freeze({
        mode: 'organizational-sso',
        hasAccessToken: () => active,
        getSharePointState: () => sharePoint.getState(),
        cancelProfile: () => { sharePoint.clear(); if (active) resetCredentials(); },
        // Cancelling superseded work must not remove the approved actor while
        // an already signed-in user continues working during a network outage.
        cancelPendingProfile: () => sharePoint.clear(),
        refreshProfile,
        clear,
        restore: async () => {
            const generation = ++lifecycleGeneration;
            active = true;
            rememberEnded(false);
            resetCredentials();
            sharePoint.clear();
            return active && generation === lifecycleGeneration;
        },
        logout: async () => {
            clear();
            return { localSessionEnded: true, serverSessionEnded: false };
        }
    });
};
