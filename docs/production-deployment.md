# Tamar: independent frontend and backend deployment

Confirmed backend target: **Node.js 20.11.1**. Do not replace the organization's runtime.
Frontend has a separate modern runtime and keeps its existing React/Vite dependencies.
This procedure prepares deployment; it does not authorize deploying, running migrations,
changing database schemas/data, enabling SMTP, committing or pushing.

## Frontend output

In this checkout the package is `tamar-front/`; run frontend commands there.
The packaged `frontend/` release has the same internal layout. The production template
is shared at `deploy/frontend/.env.production.example` in the checkout; copy it to
`tamar-front/.env.production`. The guarded root command is `npm run build:production`,
and the checkout output is `tamar-front/dist`.

The frontend package contains source, its own package.json and package-lock.json,
the existing Vite configuration, a guarded build script, and a production environment template.
It intentionally has no final production build: the final URLs have not been supplied.

1. On the frontend build host run `npm ci` with the existing modern Node.js runtime.
2. Copy `deploy/frontend/.env.production.example` to `.env.production` beside package.json.
3. Set `FRONTEND_PUBLIC_ORIGIN` to the public HTTPS origin used by the hosting/proxy setup.
4. Set `VITE_API_BASE_URL` to the backend HTTPS **origin without /api**. Existing requests append `/api/...`.
5. Set `VITE_SOCKET_URL` to the backend HTTPS origin. The existing Socket.IO path is `/socket.io/`.
6. Keep `VITE_TAMAR_LOCAL_PERSONAL_NUMBER_LOGIN=false` and `VITE_TAMAR_LOCAL_AUTH_URL` empty.
7. Run `node scripts/build-production.mjs`, then serve `dist/` through the approved HTTPS web server.

The three required origins must be explicit; the guarded build rejects blank, loopback and test-only URLs.
`FRONTEND_PUBLIC_ORIGIN` is deployment metadata used by the build check, not an application runtime setting.
All `VITE_*` configuration is public and compiled at build time. **Rebuild and redeploy dist after changing it.**
Do not put API credentials, tokens, signing keys, MongoDB URIs or SMTP passwords in VITE variables.
The original `npm run build` remains available but does not enforce these deployment checks.

Use an SPA fallback to index.html for browser refresh/navigation, with assets returning real 404s.
The nginx example is a template; actual hosting and proxy syntax have not been verified.

## Backend output

The backend package contains only backend source/runtime scripts, a backend-only lockfile,
environment templates and deployment guidance. No frontend build tool or Node executable is bundled.

The canonical source directories are `src/config`, `src/api`, `src/modules`, `src/infrastructure`
and `src/shared`. `src/app.js` and `src/server.js` remain the application/process entry points.
HTTP handlers and registration are in `src/api/controllers` and `src/api/routes`; database routing,
transactions, topology and existing migration implementations are in `src/infrastructure/database`.
Dependency composition is in `src/infrastructure/bootstrap`; socket transport is in
`src/infrastructure/socket`. Business models remain inside their owning modules, including the
existing ticket chat, board and transfer subdomains. There are no old-path source compatibility trees.

Rebuild both packages from the reviewed integrated source with
`node scripts/package-split-deployment.cjs <new-output-directory>` at the repository root.
Do not reuse pre-refactor bundles. The packager copies all five source directories and preserves
`scripts/sla-worker.js`, `scripts/check-deployment.js` and the two runtime-safe local identity/session
helpers required for revocation. It excludes local issuer/seed/reset entry points, installed dependencies,
runtime executables and secrets. Use fresh extraction and independent installations for package verification;
source import checks must not fall back to the repository or a shared `node_modules` directory.

The backend package also includes the current IT-Zi/Operations OpenAPI and handoff documents under
`docs/`, plus `migrate-itzi-v2.js`, `migrate-environment-ou.js`, `upgrade-itzi-field-visibility.js`,
`itzi-client-admin.js` and the loopback-only `fake-itzi-client.js` under `scripts/`. Run these from the
backend package as `node scripts/<command>.js`; repository examples beginning with `tamar-server/`
refer to the same files before packaging. Database upgrades require the explicit URI and confirmation
arguments documented by each command; packaging never runs them. Verify dry-run, apply and repeat
against an owned restored copy before an authorized upgrade. Self-close requires an explicit client
scope grant; neither packaging nor migration enables it or assigns OU values automatically.

1. Verify `node -v` returns `v20.11.1`. Use the npm supplied/approved for this runtime (tested: npm 10.2.4).
2. In the backend package run `npm ci --omit=dev --ignore-scripts`.
   `.npmrc` enables engine-strict, and the lockfile pins resolved dependencies. Do not run a general update.
3. Copy `.env.production.example` to `.env`, or inject the same values through the service's secret manager.
4. Set `CLIENT_ORIGINS` to the exact HTTPS frontend origin(s), comma-separated, without paths or wildcards.
5. Set `MONGODB_URI` to the approved replica set, including replicaSet, credentials and organizational TLS/CA
   parameters as appropriate. Keep `MONGODB_DATABASE=tamar_management`; this is the entry database, not a
   replacement for the approved multi-database topology. Obtain host, version, setName, TLS and privileges first.
6. Supply approved `SSO_ISSUER`, `SSO_AUDIENCE`, `SSO_JWKS_URI`, `SSO_PROVIDER_KEY`, claim mappings,
   and asymmetric `SSO_ALLOWED_ALGORITHMS`. Issuer and JWKS must use HTTPS in production.
7. Set a stable secret-manager `IDENTITY_SIGNING_KEY` of at least 32 UTF-8 bytes, backend only.
8. Keep `AUTH_MODE=access_token`, `TAMAR_AUTH_MODE=organizational-sso` and `CUSTOMER_EMAIL_MODE=disabled`.
9. Run `npm run check:deployment`. It checks configuration/module loading without connecting to MongoDB or SMTP.
10. **Only after separate deployment/cutover and security approvals**, supervise `npm start` with the
    organization's service manager, backend package as working directory, NODE_ENV=production and graceful
    SIGTERM/SIGINT handling. Allow at least 15 seconds before forced termination; the API's shutdown budget is 10 seconds.

Startup is not a read-only probe: existing connectToDatabase/prepareTopology/ensureRequiredIndexes and SLA storage
initialization may write migration acceptance, create/validate storage, indexes and validators. Do not use startup
to discover production MongoDB metadata without approval. No migration or schema upgrade has been run by this work.

SLA defaults to embedded. If an external SLA service is approved, set `TAMAR_SLA_WORKER_MODE=external` on the API
and supervise `npm run start:sla` separately with the same approved database/auth environment. Do not launch a
separate SLA service accidentally while assuming embedded mode is disabled. The customer-email worker stays in
the API process and starts even when delivery is disabled; disabled mode may mark queued work SKIPPED and must
therefore not be pointed at a regular database as a harmless test. SMTP activation requires separate approval.
SMTP TLS/STARTTLS and certificate verification remain mandatory for real delivery.

## Cross-server contract

HTTP uses `Authorization: Bearer ...`; sockets use `handshake.auth.accessToken`. Query tokens are rejected.
Tamar does not use a backend session cookie for this flow. The browser's current HTTP client does not opt into
cross-origin cookies; do not assume an organizational login cookie will authenticate API calls.
The existing frontend token-provider contract is `globalThis.__TAMAR_AUTH__.getAccessToken()` or the configured
provider callback. No OAuth callback endpoint or redirect-URL environment variable is implemented here.
The existing organizational SSO integration must supply/refresh tokens and register the frontend callback/logout
URLs with the identity provider. Their exact paths must come from that integration, not invented Tamar settings.

HTTPS socket origins produce WSS. Preserve `/api/` and `/socket.io/` at the backend edge and forward WebSocket
Upgrade/Connection headers. Do not strip Origin or Authorization. CORS is enforced in the application for both
HTTP and WebSocket handshakes; ETag and X-Request-Id are explicitly exposed for the existing browser client.
No credentials, auth, TLS or socket authorization checks have been relaxed.

Socket client/server are both resolved to 4.8.3. Heartbeat defaults are 25s ping + 20s timeout; the proxy read timeout
must exceed 45s (example: 75s). Client connection timeout defaults to 20s; reconnection retries continue with
0.5–5s delay and token reacquisition, with data refresh after reconnect. Authentication failure stops automatic
reconnect and notifies the existing frontend auth-expiry flow. Node HTTP defaults on this runtime are a 300s
request-receive timeout, 60s headers timeout and 5s keep-alive; these do not bound application response time.
The proxy example bounds upstream response idle time to 75s. The current fetch client supports caller abort
signals but has no universal application-response deadline; validate latency/timeouts with the actual proxy.

Use one API instance initially unless an approved Socket.IO shared adapter and load-balancer affinity design is
supplied. The existing in-memory socket rooms and realtime publishers are per process. Multiple workers use
existing database leases; this does not make realtime multi-instance routing automatic.

## Database and readiness gates

Current topology: tamar_users/4 collections, tamar_management/6, and one Hebrew-named Environment DB/13 per Environment;
registry routing, indexes, validators, provisioning and same-client cross-database sessions/transactions.
Mongoose 8.24.5 uses MongoDB driver 6.20.0, compatible with the fixed Node runtime. A replica set is confirmed by
the user, but version, FCV, host, TLS, privileges and successful commit/rollback across real databases remain unverified.

After authorized startup, check `GET /api/health` and `GET /api/health/ready` directly and through the public HTTPS
backend. Ready requires an active connection and successful database ping; it is not proof of worker progress,
all Environment routes, transaction durability, SMTP delivery or SSO integration. Monitor `sla.runtime.ready`,
SLA cycle logs and `customer_email.runtime.ready`/cycle failures as well. Check service-manager restart and logs.

Run `npm run test:node20` in the repository with dev dependencies to reproduce the database-free compatibility
suite on **exactly 20.11.1**. Run the full suite/smoke only on an explicitly approved, freshly owned isolated replica
using the existing TEST_MONGODB_URI/TAMAR_TEST_OWNERSHIP controls. Windows Application Control remains in force.
Never bypass it, use the regular replica as disposable data, or interpret database-free tests as real DB acceptance.

Production acceptance still needs actual proxy/TLS/WSS/browser refresh, SSO redirects and token refresh,
multi-DB commit/rollback, permissions, user/inquiry workflows, worker crash recovery and graceful restart.
The source and configuration packages can be reviewed independently while these infrastructure gates are open.

## Security approval

Node.js 20 reached EOL on 2026-04-30 according to the [official release schedule](https://github.com/nodejs/Release/blob/main/schedule.json).
20.11.1 is also an old patch level. The fixed runtime is preserved, but requires documented organizational risk
acceptance, compensating controls, responsible owner and a review/retirement date. A passing compatibility suite
does not remove that risk. Review the separate npm audit evidence before approval; compatibility work does not
silently apply unrelated security dependency updates.

## Backend dependency security follow-up — 2026-10-12

The current Backend lockfile resolves proxy-addr 2.0.8, engine.io 6.6.10,
socket.io-parser 4.2.7 and qs 6.16.0 without direct dependency changes or overrides.
An independent clean production installation on genuine Node 20.11.1 passed with
zero npm audit findings. The final authorization candidate was included in the
combined regressions. See the [remediation report](../artifacts/backend-security-remediation/20261012T102500Z/REPORT.md)
for installed-version evidence, limits and reproduction commands.

The shared development node_modules and previously generated release ZIPs retain
their historical contents. Use the current lockfile with the approved clean-install
procedure in an owned directory; do not treat those old packages as remediated.
The subsequent integrated release work repairs fixable Frontend dependency advisories with narrow,
tested dependency changes, preserving React, Vite, Tailwind and Socket.IO versions. The full build-tool
audit also identifies an unpatched braces advisory; reviewed build inputs and the final security
assessment remain required. Use the final release
source/lock manifests and fresh installed-tree audits in
`artifacts/tamar-final-authorization-acceptance/20261012T104000Z/REPORT.md`; earlier reports and ZIPs
describe their own historical candidates. Packaging itself does not run or certify a dependency audit.
Node runtime security acceptance and approved
physical MongoDB/proxy/SSO integration remain required; this update does not authorize production deployment.

The five-folder integration evidence is recorded separately in
`artifacts/tamar-five-folder/20261012T181944Z`. Its final release report and `RESULTS.json` identify
the actual tested source, package hashes, fresh-install audits, runtime and blocked physical/SSO gates.
Earlier report results describe their own historical candidates; they do not approve this source or a running process.
