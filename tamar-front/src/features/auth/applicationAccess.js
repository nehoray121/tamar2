// AUTHORIZED is the server's effective-membership/global-authority decision.
// A verified identity that may request access is not admitted to the shell.
export const hasApplicationAccess = state => state.authStatus === 'authenticated'
    && state.authorizationStatus === 'AUTHORIZED';
export const mayRequestApplicationAccess = state => state.authStatus === 'authenticated'
    && ['ACCESS_REQUIRED', 'ACCESS_REQUEST_PENDING'].includes(state.authorizationStatus);
