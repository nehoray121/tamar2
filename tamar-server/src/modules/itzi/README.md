# IT-Zi / Operations server module

This directory owns the IT-Zi integration. The reorganization changes paths only;
HTTP contracts, middleware order, exports, storage contracts and business behavior
are unchanged. The central API registry still mounts each router once.

| Location | Responsibility |
| --- | --- |
| `http/` | IT-Zi intake/internal routes, Operations routes and controller. |
| `operations/` | Professional access and inquiry actions, presence services/models/validators and realtime publisher. |
| `ItziService.js`, `models.js`, `managedFields.js` | Intake, explicit OU routing, approval/rejection, verified requester binding and protected room fields. These stable source paths are also consumed by existing E2E and repository auditing tools. |
| `ExternalUserIdentityVerifier.js`, `scopes.js`, `config.js` | Verified person identity, integration scopes and configuration. |
| `validation.js`, `storageContract.js` | Wire validation and storage contracts shared by intake and Operations. |
| `OperationsReport*.js`, `operationsReport*.js` | Report bridge used by both integrations and ordinary manual Tamar inquiries. Kept at their existing paths; these are not an integration-only closure implementation. |
| `migration.js`, `operationsMigration.js` | Existing explicit additive migration implementations, unchanged byte-for-byte. |
| `operationsActivityValidators.js` | Small compatibility export for the unchanged historical Operations migration; canonical definitions are in `operations/`. Both paths return the same module object. |

MongoDB connections/topology/transactions remain in `infrastructure`; ordinary
Ticket close/reopen, history, SLA, notification and socket infrastructure remain
in their existing shared modules. There is no new startup side effect or second
registration path.

## Existing commands and tests

Run from the repository root:

```text
node tamar-server/scripts/verify-architecture.js
node tamar-server/scripts/run-tests.js --list
node e2e/itzi/run-isolated.cjs -- "C:/Program Files/nodejs/node_modules/npm/bin/npm-cli.js" run test:server
```

Use the actual `npm-cli.js` belonging to the local Node installation. The existing
isolated harness creates an owned temporary Mongo replica and validates ownership;
never substitute the ordinary database. `npm --prefix tamar-server run test:node20`
requires genuine Node 20.11.1. Tests remain under `tamar-server/tests` to preserve
the recursive general runner, dedicated-runtime inventory and external E2E references.

Existing operator/client commands retain their paths under `tamar-server/scripts`:
`migrate-itzi-v2.js`, `migrate-itzi-operations.js`,
`upgrade-itzi-field-visibility.js`, `itzi-client-admin.js`,
`fake-itzi-client.js`, and `write-itzi-openapi.js` with its two contract helpers.
The OU migration remains an organization concern. Migration CLIs require an
explicit URI, default to dry-run and retain their original confirmation flags.
Do not run migrations, restart the ordinary server or enable external intake as
part of structural verification. Contract generation writes root documentation;
use a temporary candidate when testing it within this server-only task.

The separate structural report and path mapping are under
`tamar-server/artifacts/itzi-server-reorganization-20261028/`.
The accepted connection-completion report remains a separate, unchanged artifact.
