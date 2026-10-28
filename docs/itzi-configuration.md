# IT-Zi configuration and operations

The implemented external contract stays HTTP v2 / schemaVersion 2 / Field set 2. The `/me` resources and `linkedInquiryNumber` are extensions to coordinate with the C# client maintainer. They are not a claim about the deployed client.

## Enablement and identity trust

External access defaults to disabled (`ITZI_ENABLED` unset/false). Valid calls return `503 ITZI_DISABLED`. Internal scoped administration remains available to prepare destinations and managed fields before enablement.

```dotenv
ITZI_ENABLED=false
ITZI_RATE_LIMIT_PER_MINUTE=120
# Configure all four values together when organizational person identity is ready:
# ITZI_IDENTITY_ISSUER=https://approved-identity.example/issuer
# ITZI_IDENTITY_AUDIENCE=tamar-itzi
# ITZI_IDENTITY_JWKS_URI=https://approved-identity.example/keys
# ITZI_IDENTITY_PROVIDER=approved-provider
```

Production identity URLs must use HTTPS and cannot be loopback. Only approved asymmetric RS/PS/ES algorithms are accepted. The verifier checks signature, issuer, audience, expiry, issued-at, nonempty stable subject and `scope` containing `itzi:self`. It never infers identity from the request's personal number, name, machine, description or a user-selected URL parameter. Test fixtures can inject a public local JWKS into `config.itzi.identity.jwks`; they do not change deployment defaults or accept unsigned tokens.

Every external call uses `Authorization: Bearer <integration credential>`. Person-bound ingestion and `/me` additionally use `X-ITZI-User-Token: <signed person JWT>`. Do not send credentials or JWTs in query strings. Supported credential scopes are `intake:write`, `intake:read`, `inquiries:self` and the explicit `inquiries:self:close`; close scope requires `inquiries:self`. A person token also requires `inquiries:self`. A gateway's ingest-only credential never grants access to all its users' inquiries. `/me` receives no personalNumber/userId/logon selector. Existing clients are not automatically granted close authority.

Identity bindings store verified issuer+subject with a collision-resistant internal key. If an existing Tamar account has that trusted provider+subject, its account ID is recorded without creating memberships. Disabled/deleted bound accounts cannot read linked records. Deleted identity session cutoffs are reused from Tamar; credential revocation, per-client verified identity-key revocation, expired tokens, changed allowed environments, and removed trust are enforced on subsequent requests. Identity revocation keys are derived from proven issuer+subject; never from a personal number. An approved request without verified person binding remains explicitly unlinked and is absent from `/me`.

## Destination and fields

### Environment OU revision — 2026-10-27

New HTTP v2 / schemaVersion 2 intake requests require `ou`, an exact string of 1–10 ASCII digits (`^[0-9]{1,10}$`, with no whitespace including terminal newlines). The authoritative value lives on the existing ENVIRONMENT record in `management.organizationRegistry`; it is not an IT-Zi routing setting. Leading zeros are significant; `"1"` and `"01"` are distinct. `environmentName` is optional descriptive source text and never selects a destination.

Create Environment requires OU. The environment OU editor uses existing scoped SUPER_ADMIN / ENVIRONMENT_ADMIN permissions. `GET /api/environments/:environmentId/ou` returns the usual data envelope with `{environmentId,ou,version,canUpdate}`; missing legacy values are `null`. `PUT` accepts only `{ou:string}` and a quoted `If-Match: "<version>"`. Invalid values return `400 ENVIRONMENT_OU_INVALID`, duplicates `409 ENVIRONMENT_OU_CONFLICT`, stale versions `409 VERSION_CONFLICT`. Updating OU does not rename or move an environment or rewrite any existing Intake/Ticket association. OU versioning is separate from room/routing/email settings.

A global partial unique index on `{ou:1}` applies to ENVIRONMENT records whose OU has BSON string type. Existing environments without OU remain usable and receive no invented code; they cannot receive new externally routed intake until an administrator supplies the real OU. Mongo validates any present OU as a string of 1–10 digits. Concurrent assignment of one code can succeed once only.

Startup applies the additive registry index/validator through the existing topology preparation. For a controlled preflight, set explicit `ENVIRONMENT_OU_MIGRATION_URI` and run `node tamar-server/scripts/migrate-environment-ou.js` (read-only by default). Apply with `--apply --confirm-environment-ou-schema` after reviewing its result. Invalid existing OU, duplicates, and conflicting index definitions are reported without guessing repairs. The migration changes schema metadata only; it does not backfill OU, traverse environment stores, delete indexes or rewrite records. Repeated apply is idempotent.

For new requests the service authenticates the client, validates OU, resolves the exact available environment, then checks its internal ID against the client's authorized environments. Missing OU returns `422 ITZI_OU_REQUIRED`, invalid OU `422 INVALID_ITZI_OU`, unknown OU `404 ITZI_OU_NOT_FOUND`, and unauthorized environment `403 ITZI_ENVIRONMENT_FORBIDDEN`. An authorized environment without an explicit room remains `PENDING + NEEDS_CONFIGURATION`.

Retries resolve the existing client+externalRequestId directory entry first, recheck current authorization against its original environment, and compare the unchanged canonical body fingerprint. Old accepted FrozenBody without OU continues to replay; never add OU to that saved body. Editing or reassigning the current OU does not reroute accepted records. A changed replay body still conflicts, and a revoked or out-of-scope client cannot replay.

In Super Admin → Organization, select the environment and explicitly save a sub-environment and room. Even a single available room is never chosen automatically. Only a scoped SUPER_ADMIN or explicit global administrator can change it. Manager roles may review requests in their authorized destination, but cannot configure the integration.

Saving provisions four protected fields immediately. Customer fields map to existing `customerId`, `customerName`, `phone`; effective priority is LOW and description uses the system field. `ownerIntegration`, `protectedSourceKey`, `cannotDelete`, template version/hash and source-key bindings are server-owned settings metadata. Generic settings writes cannot add/remove/rebind that metadata. No role, including SUPER_ADMIN, can delete a managed field. Compatible display edits are available only to scoped super administrators. Ordinary fields remain editable by their existing managers. Copying a source room does not copy managed metadata or activate a destination.

Technical fields remain optional for manual tickets and are visible in the New Inquiry room-fields area from the moment they are prepared, including when empty. They also remain visible in inquiry details/editing when empty. Their values use the existing field IDs and ordinary Ticket value-edit permissions; protecting a field definition does not make its value read-only. List-row display remains governed by the room's configured columns. The diagnostic field is a defined summary: number of records followed by **all** diagnostic `code: result` pairs. Complete original diagnostic descriptions remain accessible in authorized intake details, unchanged; editing the review/Ticket summary does not rewrite them.

For rooms prepared with the former hidden-on-create default, `tamar-server/scripts/upgrade-itzi-field-visibility.js` provides a single-room repair. Set an explicit `ITZI_MIGRATION_URI` and supply `--actor-id`, `--environment-id` and `--room-id`; the default run is read-only. Apply additionally requires the reviewed settings version via `--expected-version`, `--apply` and `--confirm-itzi-field-visibility`. The operation verifies scoped super-admin authority and all four existing source bindings, then atomically changes only their `showInNewInquiry` flags with settings-version/audit metadata. It does not recreate fields, change routing or rewrite inquiry values. Reload the browser after using the standalone CLI. See the [field-display verification](itzi-managed-fields-evidence-20261027.md).

Changing or clearing the destination is one transaction with field preparation, configuration CAS, and every PENDING request move. All ingestion, approval and route changes write the same environment fence. A committed earlier approval stays in its original room; a later stale approval conflicts. No background memory timer is used. Failed preparation or process interruption rolls the transaction back, retaining the previous configuration. Very large queues that exceed Mongo transaction limits fail explicitly and preserve the prior state; operators should schedule changes at a manageable queue size rather than interpret a timeout as completion. Query the saved version after any lost response.

Moves preserve raw payload/fingerprint/received time and remap managed values by source key. Old ordinary draft values and prior board category/pin state are retained in `preservedDrafts`, shown in review. Old room category IDs are cleared. Final Intake records and existing Tickets remain unchanged. Clearing both IDs returns PENDING requests to the environment's “awaiting destination” queue. Former room fields remain protected indefinitely.

## Client administration

Use the authenticated API or `node tamar-server/scripts/itzi-client-admin.js`. The CLI does not access Mongo. Set `TAMAR_ITZI_ADMIN_URL` and a scoped super administrator's `TAMAR_ITZI_ADMIN_TOKEN` in a private shell. Example input for `create`:

```json
{"name":"IT-Zi isolated test","environmentIds":["<environment ObjectId>"],"scopes":["intake:write","intake:read","inquiries:self"]}
```

The response shows the random credential once. Store it in your approved secret store, not source control. The database stores only SHA-256 of 256 random bits. Read/list APIs never return the secret/hash. Credential rotation retains the same stable client ID and idempotency namespace, revokes the old credential immediately for new requests, and does not alter existing requests. Rotation/revocation input is `{clientId,expectedVersion}`. Per-person revocation input also contains the verified identity key. Only administrators authorized for **every** environment on the client can rotate/revoke it. A revoked client cannot be reactivated through these endpoints.

To deliberately enable Operations close for an existing client, read its current version from the environment client list, then use `PUT /api/itzi/clients/:clientId/scopes` with `{expectedVersion,scopes}`. This replaces the complete scope set; include all permissions to retain, adding both `inquiries:self` and `inquiries:self:close` for personal close. Scope updates require scoped SUPER_ADMIN authority across every assigned environment, preserve the credential/stable client/bindings, and return `{success:true,data:{client}}` without a secret. Close scope without read scope returns `400 INVALID_ITZI_CLIENT`; stale client versions return `409 ITZI_VERSION_CONFLICT`. CLI: `node tamar-server/scripts/itzi-client-admin.js scopes input.json`, with `clientId` additionally in the input file.

## Schema upgrade, provisioning, and rollback

The physical topology is now **4 user collections / 6 management collections / 13 collections per environment**. Existing collections and canonical Ticket status/numbering stay intact.

| Store | New collection | Purpose / principal index |
|---|---|---|
| Management | integrationClients | Stable credentials, environment scopes, revocations; unique credential digest |
| Management | intakeDirectory | Minimal locator, no requester payload; unique client+externalRequestId and intake ID |
| Environment | itziRouting | Explicit destination, version and transaction fence; unique environment |
| Environment | intakeRequests | Immutable raw payload and review/route state; unique client+externalRequestId; room/status/time and verified identity indexes |
| Environment | integrationTicketLinks | One-to-one origin/public binding; unique intake ID and ticket ID |
| Environment | intakeCategories | Independent INTAKE board categories; unique active room+normalized name |

Managed field bindings are embedded in the existing settings record, protected with the same settings CAS. Intake pin/category/version is embedded in each Intake document and never uses TicketBoardItemState.ticketId. No new recordKind is added to legacy shared collections. Mongo JSON schema validators constrain state/link relationships; Mongoose schemas are strict and source/fingerprint are immutable. Existing database provisioning discovers the registered models and creates all required validators/indexes for new environments. The unique Intake→Ticket index applies only to source ITZI; source MANUAL has no intake ID and requires verified identity. The unique Ticket-origin index applies to both.

The additive migration requires an explicit URI and defaults to read-only:

```powershell
$env:ITZI_MIGRATION_URI = '<explicit approved database URI>'
node tamar-server/scripts/migrate-itzi-v2.js
# Only after reviewing preflight and obtaining the applicable operational authorization:
node tamar-server/scripts/migrate-itzi-v2.js --apply --confirm-additive-itzi-schema
```

Dry-run inspects registered stores, nonconforming data, unique-key duplicates and index-name/options conflicts before writes. Apply creates collections/validators/indexes without dropping any data or index. Repeated apply is safe; interruption can be resumed. The command never loads the ordinary `.env`, seeds fixtures, resets databases or guesses an unregistered environment store. Startup still performs the project's existing additive topology preparation; it does not initialize test data.

The Operations extension adds no collection: it expands the client scope validator and allows a bounded private last-self-close receipt on the existing public link. The same migration preflight detects required validator installation. Existing clients/links remain valid and retain their permissions; migration does not grant close scope or backfill person bindings.

Backup tools must include all collections in `topology.COLLECTIONS`, including these six additions and the protected settings metadata. To disable externally, unset `ITZI_ENABLED`; preserve all intake/directory/link/settings records. Do not “roll back” by deleting these collections after real writes. Restoring older settings that omit protected fields is intentionally rejected. Restore routing and data from a mutually consistent backup and preserve the unique external request namespace.

## Review and public behavior

The HTTP contract is in [itzi-openapi.json](itzi-openapi.json). Approvals execute the normal TicketService domain command within the Intake transaction: customer strings, description, priority and applicable typed/dependent room fields are validated server-side. Subject falls back to `פנייה עבור <שם לקוח>` when the source/review subject is too short for the internal ticket contract. The original title remains in raw payload. `createdBy` is the human approver. Number allocation, Ticket directory/history and notification outbox participate in the same transaction. Realtime publication occurs only after commit. No number, Ticket SLA or opening email exists at ingestion. Replaying approval never resets a later legitimate priority change.

Public inquiry DTOs expose only real Ticket identity/number, original requester-facing subject/description (or an explicitly approved manual public summary), current canonical status and priority, creation/update times, source ITZI or MANUAL, current positive `version`, nullable `closedAt` and boolean `canClose`. Internal review text, closure summary, room fields, audit, notes, chat, identity metadata and SLA are excluded. `/me/intake-requests` returns separate intake states and the link after approval. Permission filtering and search/status filters run before globally ordered pagination/count across registered environments. A valid empty list differs from authentication, authorization and service errors.

Personal close uses `POST /api/integrations/itzi/v2/me/inquiries/:inquiryId/close` with exactly `{expectedVersion,closureSummary}` and both person/read and close scopes. It rechecks an owned active public binding, both current/origin environment permissions and operational state. `canClose` is true only while OPEN with no active transfer and close permission; the server rechecks it at submission. This invokes normal Tamar closure behavior, not a separate Ticket status update. `expectedVersion` is the fence; there is no close idempotency header. A successful replay does not create duplicate close events. An identical prior command replays only at its saved resulting CLOSED version; changed old commands or retries after reopen/edit return `409 VERSION_CONFLICT`. A valid already-CLOSED request at the current version is a no-op 200. See the [Operations handoff](itzi-operations-client-handoff.md) for exact validation, response, errors and retry instructions.

Configuration GET computes `NEEDS_REPAIR` if the current target/parent is inactive, its lineage changed or its protected template/fields are missing. This is read-only: it does not silently change configuration versions. Incoming reports then remain PENDING+NEEDS_CONFIGURATION; approval waits for repaired valid configuration.

## Explicit public binding for a manual inquiry

An existing manual Ticket is never exposed by matching customerId/name. A scoped SUPER_ADMIN can explicitly verify a person's signed token and approve requester-facing text through `PUT /api/itzi/clients/:clientId/manual-inquiries/:inquiryId/binding`. Authorization must cover the current and origin environment; the active client must also include both and have inquiries:self. Supply the signed person JWT in `X-ITZI-User-Token`, not a raw issuer/subject or personal number. Body:

```json
{"expectedVersion":0,"expectedTicketVersion":1,"publicSubject":"Public title reviewed by the administrator","publicDescription":"Explicit requester-facing summary"}
```

The operation uses a real Ticket CAS write and one transaction with the protected link and audit. It increments Ticket.version while retaining its content, number, status, priority and assignments. The link stores source MANUAL; existing ITZI origins and established person identities cannot be replaced. Revoke with `POST .../binding/revoke` and `{expectedVersion,expectedTicketVersion}`. Revocation removes public visibility while retaining the link/audit. Binding another manual Ticket is a separate deliberate operation, never an inferred history migration.

CLI equivalents are `bind-manual` and `revoke-manual` in `itzi-client-admin.js`. Add `clientId` and `inquiryId` to the input file; for bind-manual place the signed token in private `ITZI_BINDING_USER_TOKEN`. The administrator's normal access token remains `TAMAR_ITZI_ADMIN_TOKEN`. No secret/token is written to the repository by these commands.

Limits: JSON body ≤262144 UTF-8 bytes; string length limits count UTF-16 code units, matching JavaScript/.NET string length. Immutable payload fingerprint is SHA-256 over recursively sorted object keys; array order and string content remain significant. New requests without priority fail explicitly; an already persisted identical legacy request can still replay. After a lost receipt, reuse the same body and UUID or use the scoped external-ID receipt lookup. Do not replace the UUID merely because the response was lost.

## Isolated client and verification

`docs/itzi-example-request.json` contains only synthetic data. `fake-itzi-client.js` permits loopback HTTP test servers only. Set `ITZI_TEST_BASE_URL`, an issued `ITZI_TEST_CREDENTIAL`, and optionally `ITZI_TEST_USER_TOKEN`; invoke `submit <payload.json>`, `receipt <id>`, `recover <original UUID>`, `inquiries`, `pending`, `inquiry <id>`, or `close <id> <close-input.json>`. Personal reads and close require the signed person token. Intake retries use the same saved JSON/UUID; close retries use the same saved expectedVersion/summary and no idempotency header.

Use `node e2e/itzi/run-isolated.cjs -- --test --test-concurrency=1 tamar-server/tests/itzi-acceptance.integration.test.cjs` for the fresh owned replica harness. Actual current-run results belong to the implementation report/evidence, not this configuration guide.

**NOT VERIFIED AGAINST ORGANIZATIONAL IDP / REAL IT-Zi.** The organizational trust values, certificate/SSO deployment and the C# client's adoption of documented extensions require coordination with their owners.
