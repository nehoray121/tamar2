# Tamar Server

Standalone Node.js backend for the Tamar React application.

## Current scope

The server includes verified identity, authorization, users and memberships, access requests, organization hierarchy, settings, tickets, assignments, transfers, chat, boards, analytics, SLA and customer notifications.

The production API accepts verified bearer Access Tokens. Local development authentication is isolated in `scripts/local-auth`; its issuer, seed and reset entry points are excluded from production packages. SharePoint profile JSON is not authentication proof, and provider role/group claims do not grant Tamar permissions.

## Source organization

`src` has exactly five directories; `app.js` and `server.js` remain its entry-point files:

```text
src/
  app.js
  server.js
  config/
  api/
    controllers/
    routes/
  modules/
    users/ memberships/ accessRequests/ organization/ tickets/
    settings/ sla/ analytics/ customerNotifications/
  infrastructure/
    database/
      migrations/
    socket/
    bootstrap/
  shared/
    auth/ middleware/ errors/ validation/ contracts/ utils/
```

Controllers adapt HTTP requests and responses; routes register endpoints and ordered middleware. Business services, models and repositories live in their owning modules. Ticket board, message and transfer subdomains retain their existing boundaries. Shared authentication and authorization policy has one canonical implementation under `shared/auth`.

Database connections, model routing, topology and transaction infrastructure live under `infrastructure/database`. The deferred model catalog preserves connection-specific registration and the existing 4/4/9 collection topology. `infrastructure/bootstrap/createServiceContainer.js` composes business services and HTTP controllers. `config/socket.js` supplies HTTP/socket CORS options; transport lifecycle and subscription authorization live in `infrastructure/socket`.

The API process owns customer notifications and, by default, the SLA worker. Approved external SLA mode uses `scripts/sla-worker.js`; it does not change module ownership. The explicit local installation bootstrap and operator-only global administrator grant workflow are not normal startup actions.

## Prerequisites

- Production backend: exactly Node.js 20.11.1 (fixed organizational runtime).
- Frontend builds run independently on a modern runtime; see [deployment instructions](../docs/production-deployment.md).
- npm.
- MongoDB running as a Replica Set.
- Approved organizational identity-provider metadata: issuer, audience, JWKS URI, claim names and asymmetric signing algorithms.
- A secret-manager value for IDENTITY_SIGNING_KEY.
- A separately controlled initial SUPER_ADMIN bootstrap process.

## Environment setup

Copy .env.example to a local .env and replace placeholders with approved values. Never commit .env or secrets. Startup fails closed when authentication configuration is missing or invalid. Production issuer and JWKS URLs must use HTTPS.

## Install and run

    npm ci
    npm run dev

Production-style startup:

    npm ci --omit=dev --ignore-scripts
    npm run check:deployment
    npm start

Use `.env.production.example` for production. The preflight opens no database or SMTP connections.
Starting the application performs the existing database topology/index/provisioning checks and may write:
do not start against an organizational database without the separate deployment/cutover approval.
Node.js 20 is end-of-life; deployment requires an explicit organizational security exception.

## Authentication

REST clients send the provider Access Token in the Authorization: Bearer header. Socket.IO clients send it only as handshake.auth.accessToken. Query-string tokens are rejected.

The server verifies signature through the configured remote JWKS, issuer, audience, expiration, issued-at time, key identifier and an asymmetric algorithm allowlist. Provider role or group claims are not trusted for Tamar authorization.

Protected endpoints:

- GET /api/auth/me
- GET /api/access-request-options
- GET /api/access-requests/me
- POST /api/access-requests
- GET /api/access-requests
- POST /api/access-requests/:id/approve
- POST /api/access-requests/:id/reject
- POST /api/access-requests/:id/cancel

Only GET /api/health and GET /api/health/ready remain public.

See docs/sso-access-token-phase2b.md, docs/access-request-api-phase2b.md, docs/identity-data-protection.md and docs/super-admin-bootstrap.md.

## Verification

    npm test
    npm run smoke
    npm run verify:architecture

The architecture verifier checks the five roots, canonical controllers/routes, relative import resolution and exact path casing, the unchanged deferred model catalog, duplicate model registration, dependency boundaries and new circular edges. It also retains the CommonJS/dynamic-JOSE and endpoint ordering/contract checks. It reads source without starting the application or connecting to MongoDB.

`npm run test:node20` verifies the exact Node.js 20.11.1 runtime with database connections blocked.
It uses unit tests and loopback HTTP/Socket/SMTP fixtures. It does not prove live database integration.
The full suite and smoke require NODE_ENV=test, explicit TEST_MONGODB_URI and matching
TAMAR_TEST_OWNERSHIP for a freshly owned isolated replica. Never use the regular database for these tests.
Do not bypass Windows Application Control restrictions on isolated MongoDB execution.

## MongoDB

The approved topology is tamar_users (4 collections), tamar_management (4 collections),
and one Hebrew-named Environment database (9 collections) per Environment.
Registry routing, shared-client cross-database transactions, validators and provisioning remain in place.
The replica-set server version, host, TLS settings and privileges must be verified independently.
The application does not create a production user or SUPER_ADMIN automatically.

## Graceful shutdown

SIGINT and SIGTERM stop new HTTP traffic, close Socket.IO, close the HTTP server and disconnect Mongoose. Shutdown is bounded by a timeout.
