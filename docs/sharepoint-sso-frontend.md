# SharePoint profile and Tamar sign-in

In PROD, Tamar calls `getSharePointCurrentUser()` from `tamar-front/src/features/auth/sharepoint/sharePointCurrentUser.js`. The installation owns the body of that function, including JSOM and the mapping from SharePoint `UserName` to `personalNumber`. Return `{ personalNumber, displayName, email }`. Tamar preserves the personal number exactly as returned.

`sharePointProfile.js` validates the result, handles timeouts and discards superseded responses. An empty result ends the attempt with a profile-unavailable message. Temporary errors may be retried. After profile validation, `loadRuntimeOrganizationContext` sends `POST /api/auth/me` at `VITE_API_BASE_URL`, with a JSON body containing only `personalNumber`. Tamar's browser integration sends neither a SharePoint token nor a personal-number authentication header.

The server must independently verify identity before loading a MongoDB account and its permissions. The current target deployment provides no confirmed mechanism for that step, so the production API rejects the number-only request. The browser displays the denial and does not open the protected shell. A development response marked client-asserted cannot open the production shell.

LOCAL uses the existing loopback Vite form and its development API contract. To build the production bundle, set `VITE_TAMAR_LOGIN_MODE=PROD` and the HTTPS `VITE_API_BASE_URL` in `tamar-front/.env`.
