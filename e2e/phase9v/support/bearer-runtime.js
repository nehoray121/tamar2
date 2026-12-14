import { configureAccessTokenProvider } from '/src/features/tickets/boards/api/authenticatedHttpClient.js';

// Only the local Playwright Vite server loads this entry. REST and Socket.IO
// send their usual Bearer tokens to the real server and its loopback JWKS.
const identity = window.__TAMAR_TEST_BEARER__;
const provider = identity ? () => Promise.resolve(identity.token) : null;

export async function getRuntimeAuthentication() {
    configureAccessTokenProvider(provider);
    return identity ? {
        mode: 'local-personal-number',
        hasAccessToken: () => true,
        getPersonalNumber: () => identity.personalNumber,
        clear: () => configureAccessTokenProvider(null)
    } : { mode: 'bearer-test-fixture' };
}

export const isExplicitLocalDevelopmentMode = () => false;
export const loadLocalAuthenticationUi = async () => null;
