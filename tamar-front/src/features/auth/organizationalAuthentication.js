import { configureOrganizationalContext, configurePersonalNumberContext, configureWindowsContext, getWindowsSessionToken } from '../tickets/boards/api/authenticatedHttpClient.js';
import { createSharePointCurrentUserAdapter } from './sharepoint/sharePointProfile.js';
import { getSharePointCurrentUser } from './sharepoint/sharePointCurrentUser.js';
import { getApiBaseUrl } from '../../config/runtimeConfiguration.js';

const failure = code => Object.assign(new Error(code), { code });

export const createWindowsAuthentication = ({
    getStorage = () => globalThis.sessionStorage, fetchImpl = (...args) => globalThis.fetch(...args)
} = {}) => {
    const endedKey = 'tamar:organizational-session-ended:v1';
    let active = true;
    let approvedUserId;
    try { active = getStorage()?.getItem(endedKey) !== '1'; } catch { /* Browser storage is optional. */ }
    const setActive = enabled => {
        active = enabled;
        approvedUserId = undefined;
        configureWindowsContext(false);
        try {
            if (active) getStorage()?.removeItem(endedKey);
            else getStorage()?.setItem(endedKey, '1');
        } catch { /* The current page still observes explicit logout. */ }
    };
    configureWindowsContext(false);
    const channel = typeof window !== 'undefined' && typeof window.BroadcastChannel === 'function'
        ? new window.BroadcastChannel('tamar:windows-session') : null;
    channel?.addEventListener('message', ({ data }) => {
        if (data !== 'logout') return;
        setActive(false);
        window.dispatchEvent(new Event('tamar:authorization-recheck'));
    });
    return Object.freeze({
        mode: 'organizational-sso',
        prepareRequest: () => {
            if (!active) throw failure('AUTH_TOKEN_UNAVAILABLE');
            configureWindowsContext(true);
        },
        acceptAccessDecision: decision => {
            const userId = decision.user?.id ?? decision.actorId;
            if (approvedUserId && approvedUserId !== userId) {
                configureWindowsContext(false);
                configureWindowsContext(active);
            }
            approvedUserId = userId;
        },
        clear: () => setActive(false),
        restore: async () => { setActive(true); return true; },
        logout: async () => {
            const token = getWindowsSessionToken();
            const end = async () => {
                try {
                    const response = await fetchImpl(getApiBaseUrl() + '/api/auth/logout', {
                        method: 'POST', credentials: 'include', redirect: 'error', keepalive: true,
                        mode: 'same-origin',
                        headers: { 'X-Tamar-Request': '1', ...(token ? { 'X-Tamar-Access-Token': token } : {}) }
                    });
                    return response.ok;
                } catch { return false; }
            };
            setActive(false);
            channel?.postMessage('logout');
            const locks = globalThis.navigator?.locks;
            const serverSessionEnded = locks ? await locks.request('tamar:windows-session', end) : await end();
            return { localSessionEnded: true, serverSessionEnded };
        }
    });
};

export const sharePointProofFromProfile = (profile, field = import.meta.env?.VITE_SHAREPOINT_PROOF_FIELD) =>
    profile && field && Object.hasOwn(profile, field) ? profile[field] : undefined;

export const createOrganizationalAuthentication = ({
    sharePoint,
    getStorage = () => globalThis.sessionStorage
} = {}) => {
    let proofAttempt;
    sharePoint ||= createSharePointCurrentUserAdapter({
        getCurrentUser: async () => {
            const attempt = proofAttempt;
            const profile = await getSharePointCurrentUser();
            if (attempt) attempt.proof = sharePointProofFromProfile(profile);
            return profile;
        }
    });
    const endedKey = 'tamar:organizational-session-ended:v1';
    const rememberEnded = ended => {
        try { if (ended) getStorage()?.setItem(endedKey, '1'); else getStorage()?.removeItem(endedKey); } catch { /* Cleanup remains effective in memory; reload persistence requires storage. */ }
    };
    let active = true;
    try { active = getStorage()?.getItem(endedKey) !== '1'; } catch { /* Restricted browser storage. */ }
    let currentNumber = null;
    let sharePointCompatibility = false;
    let sharePointSession = false;
    const resetCredentials = () => {
        currentNumber = null;
        sharePointCompatibility = false;
        sharePointSession = false;
        configureOrganizationalContext(null);
    };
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
        const attempt = {};
        proofAttempt = attempt;
        let profile;
        try { profile = await sharePoint.load(); }
        finally { if (proofAttempt === attempt) proofAttempt = null; }
        if (!active || generation !== lifecycleGeneration) throw failure('SP_REQUEST_SUPERSEDED');
        if (profile.personalNumber !== currentNumber) sharePointCompatibility = false;
        currentNumber = profile.personalNumber;
        if (!sharePointCompatibility) configureOrganizationalContext(currentNumber);
        const state = sharePoint.getState();
        return attempt.proof === undefined ? state : { ...state, profile: { ...state.profile, proof: attempt.proof } };
    };
    return Object.freeze({
        mode: 'organizational-sso',
        acceptAccessDecision: decision => {
            sharePointCompatibility = decision.identityAssurance === 'client-asserted';
            sharePointSession = decision.authenticationMode === 'sharepoint_session';
            if (sharePointCompatibility) configurePersonalNumberContext(currentNumber);
            else configureOrganizationalContext(currentNumber);
        },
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
            const usedSession = sharePointSession;
            clear();
            if (usedSession && typeof window !== 'undefined' && window.location.origin === getApiBaseUrl()) {
                try {
                    const response = await fetch('/api/auth/logout', { method: 'POST', keepalive: true, redirect: 'error' });
                    return { localSessionEnded: true, serverSessionEnded: response.ok || response.status === 401 };
                } catch { /* The local shell remains closed. */ }
            }
            return { localSessionEnded: true, serverSessionEnded: false };
        }
    });
};
