# SharePoint identity and the Tamar Backend

The organizational SharePoint hosting mode and underlying identity provider remain **UNKNOWN**. The site URL is dynamic; it does not select an issuer, a JWKS URL, an audience or a personal-number mapping. No real organizational configuration was found during the 2026-10-12 source inspection. Real SharePoint SSO acceptance is **BLOCKED**.

## Implemented contract

Tamar remains a JWT access-token resource server. The host supplies an API access token through the existing frontend token-provider bridge. Both HTTP Bearer authentication and Socket.IO `handshake.auth.accessToken` use `AccessTokenVerifier`: configured asymmetric algorithm, signature through approved JWKS, exact issuer and intended audience, `exp`, `iat`, optional `nbf`, and bounded usable token timestamps. Provider-supplied key URLs are not used. Tokens for SharePoint, Graph or a frontend client are not Tamar API credentials.

The optional `SSO_TOKEN_TYPE` enforces the signed protected-header `typ`. The optional `SSO_SCOPE_CLAIM` and `SSO_REQUIRED_SCOPES` must be supplied together and enforce all exact space-separated delegated scopes from the verified payload. No provider-specific scope claim is assumed. If these checks are omitted, organizational approval must confirm that the dedicated Tamar API audience, issuer and key contract distinguish API access tokens from ID tokens and other token uses. These scopes do not grant any Tamar role.

The approved `SSO_PERSONAL_NUMBER_CLAIM` must be a String and follows the existing canonical personal-number contract, retaining leading zeros. `SSO_SUBJECT_CLAIM` must be an opaque nonempty String: it is never coerced, case-folded or Unicode-normalized. Padded/control-character subjects fail closed to preserve the existing storage contract. Configured claims use own properties only; literal URI/dotted claim names and nested paths are supported. Display names must be strings; email is optional.

`AuthenticatedIdentityService` correlates the existing personal number and provider/subject binding, rejects conflicts, and checks repository revocation. Existing active-user, membership and explicit `globalAdminGrant` rules determine authorization. There is no new account creation, mapping from SharePoint ID/LoginName/Email, or privilege derived from SharePoint administration. The backend does not accept SharePoint profile JSON, arbitrary identity headers, FedAuth/rtFa cookies, SAML assertions or a Windows principal as a substitute for its JWT proof.

The frontend same-origin current-user adapter supplies profile information only. Separate-origin hosting requires an approved identity provider or gateway token acquisition flow. An on-premises Windows, SAML or AD FS deployment requires an organization-approved server integration that issues the supported API proof, or a separately reviewed backend adapter; this release does not invent that integration.

## Required organizational configuration

Confirm the actual hosting topology, dynamic same-origin SharePoint site context or approved runtime configuration, and provider/protocol. Supply the approved exact issuer, Tamar API audience, JWKS endpoint/key rotation policy, asymmetric algorithms, stable provider key, stable subject claim, approved personal-number claim/mapping, display-name claim, optional email claim, personal-number format and any required token type/scopes. Supply host acquisition, refresh, identity-change and logout behavior, frontend/backend origins, TLS/proxy/WSS rules and permission-revocation operations. Never derive this trust from a SharePoint hostname.

Production configuration now rejects loopback issuer/JWKS URLs and the local-development provider key, in addition to the existing development-mode and HTTPS guards. The production template deliberately leaves unapproved provider/claim/algorithm values blank. Local `npm run dev:tamar` and its loopback identity provider retain their existing contract.

## Evidence classification

`sharepoint-sso-auth.unit.test.cjs` exercises signed synthetic tokens, mapping and configuration. `sharepoint-sso-http.test.cjs` exercises real ephemeral HTTP, remote JWKS, production authentication middleware/route and Socket.IO with a synthetic provider and in-memory repositories. It covers rejected proof, no profile/header/cookie trust, disabled/unprovisioned users, identity switching, new-token verification, repository revocation, membership revocation, socket reconnection and expiry. It never connects to MongoDB or a SharePoint deployment. Existing local-auth, P1/P2 and full executable regressions are rerun separately by the final candidate verification.

These tests do not certify an organizational refresh/logout endpoint, physical database persistence or real organizational session revocation. Host logout must clear the frontend session and disconnect sockets; signed bearer tokens are otherwise valid until expiry or backend revocation. Real provider acquisition/refresh/logout and approved isolated MongoDB acceptance remain blocked. Changing normalization of previously stored non-ASCII provider subjects may expose a binding mismatch; resolve through an approved identity mapping review, never an automatic rebind.

Reference basis: [Microsoft SharePoint current-user identity](https://learn.microsoft.com/en-us/sharepoint/dev/sp-add-ins/get-user-identity-and-properties-in-sharepoint) and [JWT validation and token-confusion guidance, RFC 8725](https://www.rfc-editor.org/rfc/rfc8725.html).
