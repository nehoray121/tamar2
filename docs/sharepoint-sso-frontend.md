# SharePoint frontend integration

The hosting model and organizational identity provider have not been supplied. Real SharePoint SSO acceptance remains **BLOCKED**. This adapter does not infer SharePoint Online, Entra ID, AD FS, Windows Authentication, or a gateway.

## Dynamic profile discovery

`tamar-front/src/features/auth/sharepoint/sharePointCurrentUser.js` resolves the site from the current page's `_spPageContextInfo.webAbsoluteUrl` or `webServerRelativeUrl`. A same-origin iframe may use its parent's context. The URL is constructed below that web's path as `/_api/web/currentuser?$select=Id,LoginName,Title,Email`; no organizational hostname or site path is embedded in product source.

Missing context, invalid URLs, cross-origin parent access, redirects, 401/403, HTML/invalid JSON, invalid users, network/CORS failures and timeout produce safe `SP_*` error codes. Organizational sites require HTTPS; HTTP is allowed only on loopback for controlled development. Requests use GET, no-store and manual redirect handling. Each load clears its previous profile; abort and generation checks prevent stale responses, including delayed JSON bodies, from restoring an old identity.

The trusted request context is resolved again after fetch and after JSON parsing. A different web, lost context or newly invalid origin rejects the pending profile with `SP_CONTEXT_CHANGED`. `getState()` is a snapshot of the last explicit load, not a navigation watcher; the host must clear/refresh the profile on SharePoint web navigation. An explicit deployment site remains authoritative over unrelated page-context changes.

The immutable profile contains only `id`, `loginName`, `displayName`, and `email`. Display name/email may be null. SharePoint roles, site-admin flags and arbitrary response fields are discarded. The profile is never merged into Tamar's `currentUser`, memberships, capabilities, personal number or API requests. `/api/auth/me` remains authoritative.

Session initialization and refresh invoke profile discovery independently. Inspect `getRuntimeAuthentication().then(runtime => runtime.getSharePointState())` for its status; a profile error does not replace the existing approved Tamar API token flow.

## Configuration

For a separate frontend or a host without page context, inject trusted deployment configuration **before** application bootstrap:

```js
globalThis.__TAMAR_SHAREPOINT_CONFIG__ = {
    siteUrl: approvedSiteUrl,
    allowedOrigins: approvedSharePointOrigins,
    allowCrossOriginCredentials: explicitlyApprovedCorsCredentials
};
```

These values must come from controlled deployment configuration, never query parameters, localStorage, user input, profile JSON or an untrusted message. The adapter reads only these three keys. Alternatively set build-time variables:

- `VITE_TAMAR_SHAREPOINT_SITE_URL`: the approved site URL; optional for page-context discovery.
- `VITE_TAMAR_SHAREPOINT_ALLOWED_ORIGINS`: comma-separated exact HTTPS origins, without paths, credentials, query, fragment or wildcard.
- `VITE_TAMAR_SHAREPOINT_CROSS_ORIGIN_CREDENTIALS`: `true` only after approving credentialed CORS for that deployment; default false.

Same-origin discovery requires no external-origin allowlist. An external site requires **both** explicit `siteUrl`, an exact allowlisted HTTPS origin, and explicit credential opt-in. Page context can never authorize an external origin. Credentialed cross-origin requests use browser `mode: 'cors'` and `credentials: 'include'`; the SharePoint server must approve the actual Tamar origin and credentials through CORS, and browser cookie/SameSite policies must permit the session. No proxy, cookie forwarding, permissive fallback, parent-origin bypass or no-cors request is implemented. A failed CORS request remains unavailable. Configuration support is not evidence that the organization's SharePoint supports that hosting arrangement.

## Tamar API identity and lifecycle

The existing `globalThis.__TAMAR_AUTH__.getAccessToken()` or `configureAccessTokenProvider(provider)` contract remains unchanged. The host must supply a token intended for the **Tamar Backend API**, with the approved signature/issuer/audience/claims validated there. SharePoint/Graph tokens and profile JSON are not substitutes. This frontend does not mint tokens or decode an unverified JWT to map users.

The token is requested for every HTTP request and Socket.IO handshake/reconnect, so refresh remains host-owned. Pending tokens and HTTP responses are rejected if the configured provider, host object/method or Tamar session changes. The host must coordinate account changes by ending the prior Tamar session before exposing the new identity; no provider-specific account event API is assumed.

For ordinary user-requested logout/account switching, use `useSessionStore.getState().logoutOrganizationalSession()` from `tamar-front/src/store/session.store.js`. It respects existing unsaved-settings navigation guards, invalidates in-flight session initialization, clears Tamar state/profile, closes the socket and suspends token fallback. Optional `__TAMAR_AUTH__.logout()` is called with the host as receiver. Absence returns `{hostSessionEnded:false}`; host logout failure does not restore Tamar access. Global SharePoint/provider logout is not claimed without that approved host implementation.

Awaiting that guarded action alone does not confirm logout: the draft guard may defer it, return `false` on cancellation or `undefined` if another transition is pending. Before exposing a new principal, the host must verify a successful result and that the runtime is suspended and the store cleared.

For an account change, logout or session loss that has **already occurred outside Tamar**, the approved host integration must call `useSessionStore.getState().invalidateOrganizationalSession()` immediately, including when the principal changes inside the same `getAccessToken` callback. This explicit Tamar action suspends token acquisition, fences pending HTTP/token/initialization work, closes Socket subscriptions, clears user/memberships/capabilities/hierarchy/selection and clears the loaded profile before returning to the event loop. It does not consult or wait for unsaved-draft navigation guards and does not call provider logout. When runtime initialization is pending, tokens and store are blocked synchronously and runtime cleanup completes through the returned promise. A stale draft decision or pending restore from the earlier identity cannot reauthorize or log out a newly restored identity. An established local-development session ignores this organizational action.

Import and retain the store API during the trusted host bootstrap; do not defer invalidation behind a dynamic import in the external identity event. Wire the action directly from the provider's approved account/session-loss callback, never an untrusted window message or profile response. No provider callback is invented or registered automatically here. Real provider event wiring and organizational end-to-end acceptance remain unverified.

After the host establishes a new approved identity, explicitly call `useSessionStore.getState().restoreOrganizationalSession()`. It restores token acquisition and reloads backend identity/permissions. Backend account-disable and permission-revocation checks continue to govern access. The frontend profile does not map SharePoint identifiers to personal numbers; an approved verified claim/mapping is required at the Backend and must preserve leading zeros.

## Local development and verification boundary

The existing explicit DEV + loopback + `VITE_TAMAR_LOCAL_PERSONAL_NUMBER_LOGIN=true` gate remains unchanged. It imports the local provider directly and performs no SharePoint profile discovery. `npm run dev:tamar`, persistent local session restoration and local token refresh retain their existing behavior. Organizational failure never activates local auth.

Controlled unit/browser tests use synthetic profiles and persistence. They validate the adapter contract, URL trust boundaries, token lifecycle and UI behavior; they are not real SharePoint, provider or physical MongoDB acceptance.

Primary references: [Microsoft SharePoint currentUser REST endpoint](https://learn.microsoft.com/en-us/previous-versions/office/sharepoint-visio/jj245893%28v%3Doffice.15%29), [SharePoint REST service](https://learn.microsoft.com/en-us/sharepoint/dev/sp-add-ins/get-to-know-the-sharepoint-rest-service), [Fetch credentialed CORS behavior](https://developer.mozilla.org/en-US/docs/Web/API/Fetch_API/Using_Fetch#including_credentials).
