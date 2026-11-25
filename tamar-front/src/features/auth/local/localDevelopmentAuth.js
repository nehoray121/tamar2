import { configurePersonalNumberContext } from '../../tickets/boards/api/authenticatedHttpClient.js';
import { readRuntimeConfiguration } from '../../../config/runtimeConfiguration.js';
import { isUserIdentifier as valid } from '../../../utils/userIdentifier.js';

const STORAGE_KEY = 'tamar:local-personal-number:v2';
const contextKey = readRuntimeConfiguration().contextKey;
const readSavedNumber = () => {
    try {
        const saved = JSON.parse(window.localStorage.getItem(STORAGE_KEY) || 'null');
        return saved?.contextKey === contextKey && valid(saved.personalNumber) ? saved.personalNumber : null;
    } catch { return null; }
};
let personalNumber = readSavedNumber();
configurePersonalNumberContext(personalNumber);

const clear = () => {
    personalNumber = null;
    configurePersonalNumberContext(null);
    try { window.localStorage.removeItem(STORAGE_KEY); } catch { /* In-memory logout still applies. */ }
};

if (typeof window !== 'undefined') window.addEventListener('storage', event => {
    if (event.key !== STORAGE_KEY && event.key !== null) return;
    personalNumber = readSavedNumber();
    configurePersonalNumberContext(personalNumber); // Fences HTTP responses from the previous actor.
    window.dispatchEvent(new Event('tamar:local-session-changed'));
});

export const localDevelopmentAuth = Object.freeze({
    mode: 'local-personal-number',
    // Compatibility method name; this is a candidate identity, never proof of access.
    hasAccessToken: () => Boolean(personalNumber),
    getPersonalNumber: () => personalNumber,
    login: async value => {
        if (!valid(value)) throw Object.assign(new Error('Invalid personal number'), { code: 'LOCAL_PERSONAL_NUMBER_INVALID' });
        clear();
        personalNumber = value;
        configurePersonalNumberContext(personalNumber);
        // The store now POSTs /api/auth/me and waits for the server's AUTHORIZED decision.
    },
    confirmAuthorized: value => {
        if (value !== personalNumber || !valid(value)) return;
        try { window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ contextKey, personalNumber })); } catch { /* Login can remain in memory. */ }
    },
    restore: async () => Boolean(personalNumber),
    logout: async () => { clear(); return { localSessionEnded: true, serverSessionEnded: false, identityAssurance: 'client-asserted' }; },
    clear
});
