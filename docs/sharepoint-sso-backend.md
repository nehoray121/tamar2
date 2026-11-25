# Server verification for SharePoint sign-in

`POST /api/auth/me` receives an exact personal-number string in its JSON body. This value selects an account only after the server verifies the request identity. In its existing verified path the server compares the supplied number against the verified number before resolving a MongoDB user. Only enabled users with effective Tamar access can enter. Login creates no user.

The target deployment does not supply verified SharePoint proof to Tamar. PROD starts with AUTH_MODE=sharepoint and exposes health checks. The user routes require independent proof. The existing access-token verifier is retained for clients that already use it. The SharePoint frontend does not acquire or submit an organization-issued token. Until a trusted server-side identity source is approved and connected, PROD sign-in remains blocked. A user can type any number into a browser request, so the request value cannot replace verification.

The IT-Zi IIS bridge is scoped to its own connection and endpoints. Its service connection identifies neither the Tamar browser user nor that user's personal number. No Windows authentication was added to Tamar's user flow.

`tamar-server/.env` is loaded from the server directory. The LOCAL mode retains `NODE_ENV=development` and `AUTH_MODE=personal_number`. Its numeric or opaque identifiers are development assertions. Verify the actual proxy and database topology separately from the application tests.
