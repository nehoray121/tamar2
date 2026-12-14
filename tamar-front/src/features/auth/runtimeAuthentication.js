import { createWindowsAuthentication } from './organizationalAuthentication.js';
import { assertLocalDevelopmentAvailable, readRuntimeConfiguration } from '../../config/runtimeConfiguration.js';

let runtimePromise;

export const isExplicitLocalDevelopmentMode = () => readRuntimeConfiguration().loginMode === 'LOCAL';

const prepareStoredContext = (contextKey) => {
    if (typeof window === 'undefined') return;
    let changed = true;
    try {
        const key = 'tamar:authentication-context:v1';
        changed = window.sessionStorage.getItem(key) !== contextKey;
        if (changed) {
            window.sessionStorage.removeItem('tamar:organizational-session-ended:v1');
            window.sessionStorage.removeItem('tamar:canonical-room-context:v1');
        }
        window.sessionStorage.setItem(key, contextKey);
    } catch { /* Storage restrictions must not prevent a fresh login. */ }
    try {
        // This issuer handle cannot be converted to a server-approved personal number.
        window.localStorage.removeItem('tamar:local-persistent-session:v1');
        if (changed) {
            const saved = JSON.parse(window.localStorage.getItem('tamar:local-personal-number:v2') || 'null');
            if (saved?.contextKey !== contextKey) window.localStorage.removeItem('tamar:local-personal-number:v2');
        }
    } catch { /* The local runtime also rejects corrupt or mismatched saved identities. */ }
};

export const getRuntimeAuthentication = async () => {
    if (!runtimePromise) {
        const config = readRuntimeConfiguration();
        if (config.loginMode === 'LOCAL') assertLocalDevelopmentAvailable();
        if (config.loginMode === 'PROD' && typeof window !== 'undefined' && window.location.origin !== config.apiBaseUrl) {
            throw Object.assign(new Error('PROD requires the same HTTPS origin for Tamar and its API'), { code: 'TAMAR_CONFIG_INVALID' });
        }
        prepareStoredContext(config.contextKey);
        runtimePromise = import.meta.env.DEV && config.loginMode === 'LOCAL'
            ? import('./local/localDevelopmentAuth.js').then(module => module.localDevelopmentAuth)
            : Promise.resolve(createWindowsAuthentication());
    }
    return runtimePromise;
};

export const loadLocalAuthenticationUi = async () => {
    if (!import.meta.env.DEV || !isExplicitLocalDevelopmentMode()) return null;
    assertLocalDevelopmentAvailable();
    return import('./local/LocalDevelopmentAuthUi.jsx');
};
