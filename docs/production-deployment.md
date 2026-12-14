# Tamar: independent frontend and backend deployment

Confirmed backend target: **Node.js 20.11.1**. Do not replace the organization's runtime.
Frontend has a separate modern runtime and keeps its existing React/Vite dependencies.
This procedure prepares deployment; it does not authorize deploying, running migrations,
changing database schemas/data, enabling SMTP, committing or pushing.

## Frontend output

In this checkout the package is `tamar-front/`; run frontend commands there.
The packaged `frontend/` release has the same internal layout. Configure its sole
`.env` file using the [environment guide](../ENV-GUIDE.md). Set VITE_TAMAR_LOGIN_MODE=PROD and set
VITE_API_BASE_URL to the real HTTPS Tamar API origin without /api. HTTP and Socket.IO
share this address; SharePoint JSOM continues using the hosting page context.

Run npm run build inside tamar-front (build:production uses the same checks).
LOCAL is rejected by builds and is available only through Vite development on loopback.
The output is tamar-front/dist/. Upload its contents, including index.html and assets/,
to the existing SharePoint application location, retaining the JSOM loader and routing.
Assets use relative paths. No ASPX host page or SharePoint configuration is generated.
npm run preview previews the output locally and does not supply SharePoint JSOM.

All VITE configuration is public and compiled at build time. Rebuild and redeploy after
changing it. See [the complete run/auth instructions](local-development-auth.md) for
backup, migration and independent start commands. The server uses
NODE_ENV=production, AUTH_MODE=sharepoint and actual SharePoint HTTPS
CLIENT_ORIGINS; remove TAMAR_AUTH_MODE. Preserve the MongoDB URI, tamar_management,
signing key and operational settings. Run npm start from tamar-server to load .env
before application modules.

Use an SPA fallback to index.html for browser refresh/navigation, with assets returning real 404s.
The nginx example is a template; actual hosting and proxy syntax have not been verified.

## Backend output

The backend package contains only backend source/runtime scripts, a backend-only lockfile,
the environment guide and deployment instructions.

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
3. Configure the required `.env` using the environment guide and approved values from the service secret manager.
4. Set `CLIENT_ORIGINS` to the exact HTTPS frontend origin(s), comma-separated, without paths or wildcards.
5. Set `MONGODB_URI` to the approved replica set, including replicaSet, credentials and organizational TLS/CA
   parameters as appropriate. Keep `MONGODB_DATABASE=tamar_management`; this is the entry database, not a
   replacement for the approved multi-database topology. Obtain host, version, setName, TLS and privileges first.
6. Use `AUTH_MODE=sharepoint` and configure the approved gateway with `SHAREPOINT_IDENTITY_SOURCE=gateway` and the existing `SSO_*` settings before releasing sign-in.
   The existing development-only personal-number mode is refused under `NODE_ENV=production`.
7. Preserve the existing private `IDENTITY_SIGNING_KEY`.
8. Fill `getSharePointCurrentUser()` in the frontend. The browser submits only the profile's personal number.
   Production sign-in remains blocked until server-side verification is available.
9. Run `npm run check:deployment` to check configuration and module loading. SharePoint mode without the gateway setting reports `SHAREPOINT_IDENTITY_NOT_VERIFIED`. Verify the real user credential on REST and Socket.IO through the deployed gateway.
10. **Only after separate deployment/cutover and security approvals**, supervise `npm start` with the
    organization's service manager, backend package as working directory, NODE_ENV=production and graceful
    SIGTERM/SIGINT handling. Allow at least 15 seconds before forced termination; the API's shutdown budget is 10 seconds.

Startup is not a read-only probe: existing connectToDatabase/prepareTopology/ensureRequiredIndexes and SLA storage
initialization may write migration acceptance, create/validate storage, indexes and validators. Do not use startup
to discover production MongoDB metadata without approval. No migration or schema upgrade has been run by this work.

SLA defaults to embedded. If an external SLA service is approved, set `TAMAR_SLA_WORKER_MODE=external` on the API
and supervise `npm run start:sla` separately with the same approved database/auth environment. Do not launch a
separate SLA service accidentally while assuming embedded mode is disabled. The customer-email worker consumes the committed notification outbox. Delivery uses the installation-owned sendEmail function.

## Cross-server contract

The installation supplies the SharePoint profile lookup. The browser sends the exact personal number to
`POST /api/auth/me`. The API needs independent proof before consulting MongoDB for the caller's access.
The existing verifier for signed clients remains available. The SharePoint browser flow has no confirmed
source of verified identity in the target deployment.

Preserve `/api/` and `/socket.io/` at the backend edge. Keep the configured HTTPS origins and support
WebSocket Upgrade and Connection headers. See the [frontend contract](sharepoint-sso-frontend.md) and
[server contract](sharepoint-sso-backend.md).

Socket client/server are both resolved to 4.8.3. Heartbeat defaults are 25s ping + 20s timeout; the proxy read timeout
must exceed 45s (example: 75s). Client connection timeout defaults to 20s; reconnection retries continue with
0.5–5s delay and the current bearer, with data refresh after reconnect. Identity/access failure stops automatic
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
all Environment routes, transaction durability, mail delivery or organizational identity verification. Monitor `sla.runtime.ready`,
SLA cycle logs and `customer_email.runtime.ready`/cycle failures as well. Check service-manager restart and logs.

Run `npm run test:node20` in the repository with dev dependencies to reproduce the database-free compatibility
suite on **exactly 20.11.1**. Run the full suite/smoke only on an explicitly approved, freshly owned isolated replica
using the existing TEST_MONGODB_URI/TAMAR_TEST_OWNERSHIP controls. Windows Application Control remains in force.
Never bypass it, use the regular replica as disposable data, or interpret database-free tests as real DB acceptance.

Production acceptance still needs actual SharePoint JSOM, proxy/TLS/WSS/browser refresh,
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
