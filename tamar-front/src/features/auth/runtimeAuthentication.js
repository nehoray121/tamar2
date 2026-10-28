import { createOrganizationalAuthentication } from './organizationalAuthentication.js';
import { createSharePointCurrentUserAdapter } from './sharepoint/sharePointCurrentUser.js';

const isLoopbackHostname = (hostname) => ['localhost', '127.0.0.1', '::1', '[::1]'].includes(String(hostname).toLowerCase());

let runtimePromise;

const sharePointConfiguration = () => {
    const configured = globalThis.__TAMAR_SHAREPOINT_CONFIG__;
    if (configured) return {
        siteUrl: configured.siteUrl,
        allowedOrigins: configured.allowedOrigins,
        allowCrossOriginCredentials: configured.allowCrossOriginCredentials
    };
    return {
        siteUrl: import.meta.env.VITE_TAMAR_SHAREPOINT_SITE_URL || undefined,
        allowedOrigins: String(import.meta.env.VITE_TAMAR_SHAREPOINT_ALLOWED_ORIGINS || '').split(',').map((value) => value.trim()).filter(Boolean),
        allowCrossOriginCredentials: import.meta.env.VITE_TAMAR_SHAREPOINT_CROSS_ORIGIN_CREDENTIALS === 'true'
    };
};

export const isExplicitLocalDevelopmentMode = () => (
    typeof window !== 'undefined'
    && import.meta.env.DEV
    && import.meta.env.VITE_TAMAR_LOCAL_PERSONAL_NUMBER_LOGIN === 'true'
    && isLoopbackHostname(window.location.hostname)
);

export const getRuntimeAuthentication = () => {
    if (import.meta.env.DEV && isExplicitLocalDevelopmentMode()) {
        runtimePromise ??= import('./local/localDevelopmentAuth.js')
            .then((module) => module.localDevelopmentAuth);
        return runtimePromise;
    }

    runtimePromise ??= Promise.resolve(createOrganizationalAuthentication({
        sharePoint: createSharePointCurrentUserAdapter({
            // The deployment may inject trusted runtime configuration before bootstrap.
            // Page context can select a same-origin site, never a trusted external origin.
            ...sharePointConfiguration()
        })
    }));
    return runtimePromise;
};

export const loadLocalAuthenticationUi = () => {
    if (!import.meta.env.DEV || !isExplicitLocalDevelopmentMode()) return Promise.resolve(null);
    return import('./local/LocalDevelopmentAuthUi.jsx');
};
