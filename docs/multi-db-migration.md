# Tamar multi-database migration

The regular installation uses the central multi-database architecture. Environment name migration and full acceptance are recorded under `artifacts/hebrew-env-db/20261006T155900Z/`. Earlier candidate results remain historical and do not establish acceptance of this source.

## Ownership and storage

The complete dirty working tree is preserved. Regular local services and isolated test replicas have separate ownership manifests; fixture suites never connect to the regular replica.

```text
tamar_users: users, memberships, accessRequests, userLifecycle
tamar_management: organizationRegistry, ticketDirectory, runtime, auditEvents
tamar_env_<safe-environment-name>_<id-suffix>:
  organizationNodes, settings, tickets, ticketMessages, events,
  boardCategories, userBoardState, slaPolicies, runtime
```

For N retained Environments, the target has N + 2 databases and 8 + 9N application collections. Inactive/archived Environments are retained and provisioned too. Stable ObjectIds determine names; display-name changes never rename databases. All collections have explicit names. The retained legacy source and isolated test resources are outside the active topology, never runtime fallbacks.

One shared MongoClient/replica set supplies database handles and transaction sessions. Registry records use `connectionKey: primary`, `databaseName`, `schemaVersion: 1` and provisioning readiness; no URI or password belongs in a registry record. Client-supplied database/connection names are not routing authority. Routing must follow authenticated service authorization and fresh registry validation, with immutable request/task context.

An actor cannot discover Rooms in an excluded Environment database. Such board reads return `404 BOARD_NOT_FOUND`, and settings writes return `404 ROOM_NOT_FOUND`; a denied operation on a discoverable Room can still return 403. Acceptance checks require the exact denial code, successful access to the actor's own Room, and unchanged foreign settings.

The ticket's **original Room Environment permanently owns its payload, messages and specialized history**. Cross-Environment transfer changes operational ownership and visibility, while the central directory routes to that original storage Environment. The directory contains IDs, display/sequence numbers and bounded routing/status references, never descriptions, messages or history. Permission checks still use current and visible Rooms; a directory entry alone grants no access. This avoids payload relocation and duplicate writable copies.

After service authorization, trusted ticket-reference contexts resolve only the ticket's required hierarchy references across its System. This supports cross-Environment transfer lineage and realtime audiences without expanding the actor's general payload access. SLA edit/reopen reads the original Room policy through the validated canonical storage Environment. Unrelated Systems remain outside these reference contexts.

`events` contains explicit `recordKind` values. Assignment and transfer documents retain their original IDs, specialized fields, state transitions, concurrency and replay behavior. `tickets.activeAssignments` and `tickets.currentTransfer` are bounded current-state projections updated atomically with those authoritative lifecycle records; they are not independent authorities. Ended assignments/resolved transfers remain only in history and disappear from the current projections. SLA's existing `kind` remains unchanged; `recordKind: SLA_EVENT` is a separate discriminator.

## Immutable readable Environment names

The centralized implementation is `tamar-server/src/persistence/environmentDatabaseName.js`. The prefix is English `tamar_env_`; only the display-name component contains Hebrew. NFKC normalization, lowercase Latin letters, Unicode letters/digits and collapsed underscores make the name portable. Quotes (including Hebrew quotes), punctuation, whitespace, path separators, control characters and symbols become a single separator; edge separators are removed. An empty component becomes `סביבה`.

The initial suffix is the first eight ObjectId hexadecimal characters. Provisioning checks both the central registry and existing physical databases, then tries 12, 16 and 24 characters in order. An atomic unique registry index resolves concurrent reservations. An unregistered database is never adopted. Bulk migration allocates in ObjectId order using the same naming function. Only the readable component is truncated at Unicode code-point boundaries to keep the complete UTF-8 name at most 63 bytes.

`databaseName` is immutable in the Environment model. Display renames change only `name`. All routing uses the persisted registry mapping and canonical IDs; storage IDs are never parsed from database names. A physical migration is explicit: stop API/auth/worker writers, snapshot BSON and collection metadata, create/copy/reconcile all nine collections, then transactionally switch the existing registry and provisioning receipt. Original IDs, values, timestamps, versions, indexes and validators are retained. No database rename primitive is assumed.

`node scripts/migrate-environment-database.js --environment=<id> --source=<exact-old-name> --replica-set=rs0 --backup=<new-directory> --maintenance-acknowledged` reads its explicit URI only from `TAMAR_ENV_MIGRATION_URI`. It refuses an existing backup/destination and retains the source. Removal is a separate operation allowed only after actual application smoke and write-routing verification. The previous local-reset backup must remain untouched.

## Complete source mapping

The source inventory is schema/raw-access based; the CLI also inspects actual namespaces, including empty ones. Unknown application collections block migration even when empty. All unchanged fields, IDs, versions, timestamps and historical actor references are copied without normalization unless an explicit transformation below says otherwise.

| Legacy collection | Target and transformation | Readers/writers, uniqueness and retention |
|---|---|---|
| `users` | `tamar_users.users`; preserve plaintext String, leading zeros and case; remove obsolete lookupHash/last4/migration-state fields | Identity/user services; global number and external provider/subject unique; permanent deletion remains physical |
| `organizationMemberships` | `tamar_users.memberships`, sole membership authority | Authorization/user lifecycle; active user/role/scope uniqueness; revoked history retained until account deletion policy |
| `accessRequests` | `tamar_users.accessRequests`; requester snapshots retain binding; obsolete identity fields removed | Access approvals; pending identity/role/scope uniqueness, decision history retained; completed requests with an unexpected full number block for explicit remediation |
| `userLifecycleLocks` | `userLifecycle`, `LIFECYCLE_LOCK` | Shared lifecycle fence/revision; durable, no TTL |
| `userDeletionReceipts` | `userLifecycle`, `DELETION_RECEIPT` | Signed deletion replay receipt; minimal actor/count/time data, no hidden account; durable |
| `deletedUserIdentities` | `userLifecycle`, `IDENTITY_REVOCATION` | Auth/local-auth cutoff; existing `external:<digest>` identity and time retained; no personal-number tombstone or TTL |
| `systems` | `organizationRegistry`, `SYSTEM` | Hierarchy/admin; globally unique system key; lifecycle/history retained |
| `environments` | `organizationRegistry`, `ENVIRONMENT`; add database reference, `primary`, readiness and schema version | Hierarchy/provisioning; key unique within System; inactive and archived rows retained |
| `subEnvironments` | Owning Environment `organizationNodes`, `SUB_ENVIRONMENT` | Hierarchy/permission batching; key unique within Environment; original IDs/lineage retained |
| `rooms` | Owning Environment `organizationNodes`, `ROOM` | Hierarchy/settings/workload; key unique within SubEnvironment, creation replay key; no Room database |
| `organizationSettings` | Room Environment `settings` | Settings/field/template services; scope/namespace unique, independent version; `''`, `false`, `0`, `[]` and absent values remain distinct |
| `tickets` | Original Room Environment `tickets`; add storage ID and bounded assignment/transfer projections; create minimal central directory | Ticket/query/dashboard services; global number and System sequence protected centrally; current/visible Room and SLA query indexes; no inquiry deletion |
| `ticketmessages` | Ticket storage Environment `ticketMessages` | Chat; original message ID, author/client-message dedup, chronological ordering/revisions/tombstones retained; one document per message |
| `ticketAssignments` | Ticket storage Environment `events`, `ASSIGNMENT`; active subset mirrored on ticket | Assignment/deletion services; unique active ticket/user; ended rows immutable; growing history remains separate documents |
| `ticketHistory` | Ticket storage Environment `events`, `TICKET_HISTORY` | Ticket history/audit; original event type/version/actor/metadata retained; append-only, no TTL |
| `ticketTransfers` | Ticket storage Environment `events`, `TRANSFER`; pending row mirrored on ticket | Transfer queues/accept/cancel; unique pending ticket and ticket/sequence, original states/reasons/versions retained; no TTL |
| `ticketSequences` | Central `runtime`, `TICKET_SEQUENCE` | System-scoped numbering; unique System, no reset, reuse or TTL |
| `ticketNumberReservations` | Central `runtime`, `NUMBER_RESERVATION` | Reservation/creation; existing reuse query, expiration TTL restricted to this kind; logical expiry checked regardless of TTL timing |
| `ticketBoardCategories` | Room Environment `boardCategories` | Boards; active room/board/normalized-name uniqueness, archival/version behavior retained |
| `ticketBoardItemStates` | Room Environment `userBoardState`, `ROOM_BOARD_ITEM` | Existing **shared Room-board-item state** retained; no invented personal ordering; one bounded item record and kind-specific ticket/transfer uniqueness |
| `slaPolicies` | Room Environment `slaPolicies` | SLA settings/activation; original Room ID, policy version/fence and values retained |
| `slaEvents` | Ticket storage Environment `events`, `SLA_EVENT`; policy-only events use their Room Environment | SLA/UI/history; original string dedup key, business `kind`, processed/threshold dates and details retained |
| `slaRuntime` | Central `runtime`, `MIGRATED_SLA_COORDINATION` | Retained **non-authoritative** snapshot of the former global coordinator; each Environment starts a separate `SLA_WORKER` lease. No live lease is duplicated |

No legacy System-level settings collection/contract exists: `OrganizationSetting` currently supports ROOM only. System fields stay on the typed registry record; unexpected System-scoped settings block migration rather than becoming a second settings authority. Existing Control Center audit was derived from ticket history, not a stored central audit collection. Therefore migration does not fabricate historic administrative events. New administrative events use central `auditEvents`; combining them with authorized local history must dedupe stable event identities.

Auxiliary data is preserved at its actual existing boundary: local-auth sessions remain in the existing local file; drafts (including draft chat) remain browser storage keyed by user/Environment/SubEnvironment/Room; UI notifications remain in memory. No persistent MongoDB session/draft/internal-chat/notification collection was found in the application code. A discovered source namespace with any such name blocks apply until its real contract is mapped; it is never discarded or hidden in `runtime`.

## Indexes, validators and operational behavior

`tamar-server/src/persistence/topology.js` is the executable collection/validator/index contract. Provisioning creates every approved collection, including empty `auditEvents` and local `runtime`; Mongoose does not infer aliases. Existing schema indexes are installed on the actual target databases, with kind-aware partial uniqueness for consolidated schemas. Migration verification compares actual key definitions, uniqueness, partial filters, TTL and strict/error validators; declarations alone do not establish readiness.

Each collection has its normal `_id` index. Additional contracts cover: users number/binding; memberships active uniqueness/access/scope; requests pending uniqueness/reviewer queue/scope; registry typed key/lifecycle; directory global number/System-sequence, globally unique `creationRequestKey` and authorized routing references; nodes typed scoped key/creation replay/lineage; settings scope/namespace; tickets current/visible/creator/assignee/system/environment/subenvironment/status/SLA; messages client dedup/time/author/deletion; events specialized assignment/transfer/history/SLA chronology and dedup; categories active names/listing; board state item uniqueness/pin/category/reference; policies original Room identity; runtime typed counters/reservations and explicit coordination identity. Durable history, counters, revocations and deletion receipts have no TTL. Worker lease expiry is logical and fenced; it does not require immediate TTL removal.

Room boards stream matching item IDs, join Room-owned state/categories in batches of 100, retain ordering metadata for the requested page window and fetch final-page payloads within one read snapshot. General distributed pagination merges bounded cursor batches from authorized origins; paginated facets use sequential branches in a shared snapshot, so skipped payloads never form a single oversized MongoDB facet document. SLA uses independent Environment schedules and leases with bounded concurrent cycles, retains its five-minute cadence, and stops child workers removed from the READY registry set.

Index/query-plan and timing results must be reported from the isolated integrated run. Fewer collections do not imply faster queries or smaller storage. Calculation-scoped hierarchy reuse remains valid; caches must not survive permission changes or leak between Environments.

## CLI and safeguards

Run from `tamar-server` using `node scripts/migrate-multi-db.js` with the installed server dependencies and the Node version required by `tamar-server/package.json` (>=22.12.0). This direct invocation is the supported command; no npm migration alias is required. Supply the connection URI **only through a named environment variable**, not a command-line URL or evidence file. No default connection or source exists. With no `--phase`, the CLI performs dry-run. It uses only source reads and metadata inspection; it does not implicitly create a database.

```powershell
# URI value is supplied securely by the operator; never include it in logs.
node scripts/migrate-multi-db.js --source=legacy_synthetic --replica-set=owned_rehearsal --output=dry-run.json

# Replace <targetFingerprint> with the exact dry-run value and use unique output names.
node scripts/migrate-multi-db.js --phase=prepare --source=legacy_synthetic --replica-set=owned_rehearsal --run-id=rehearsal-001 --confirm-source=legacy_synthetic --confirm-target=<targetFingerprint> --maintenance-acknowledged --output=prepare.json
node scripts/migrate-multi-db.js --phase=copy --source=legacy_synthetic --replica-set=owned_rehearsal --run-id=rehearsal-001 --confirm-source=legacy_synthetic --confirm-target=<targetFingerprint> --maintenance-acknowledged --batch-size=100 --output=copy.json
node scripts/migrate-multi-db.js --phase=verify --source=legacy_synthetic --replica-set=owned_rehearsal --run-id=rehearsal-001 --confirm-source=legacy_synthetic --confirm-target=<targetFingerprint> --maintenance-acknowledged --output=verify.json
```

`TAMAR_MIGRATION_URI` is the default variable name; `--uri-env=OTHER_NAME` selects another explicit variable. Actual replica-set membership participates in the target fingerprint. The source cannot overlap target names. Any pre-existing target namespace without the matching ownership checkpoint is refused; it is never adopted or cleared. Unknown source namespaces, ownerless records, broken lineage, unsupported schemas, duplicate uniqueness keys, merged-ID collisions, mismatched active projections and counters below issued/reserved numbers block copy. Hash-only identities require independently verified full-number backfill using the existing identity remediation procedure; last4 matching and fabricated values are forbidden.

All source collections, even empty ones, have count/index/metadata and canonical BSON hashes. Copy uses bounded sequential batches (1–500 source rows), with target writes and checkpoints in the same MongoClient transaction. Original IDs are preserved. Retry accepts only an identical existing target document; it never overwrites divergent data. Ctrl+C/SIGTERM requests interruption after the current bounded operation; committed checkpoints survive, and the next invocation revalidates source fingerprints before resuming. Output files use exclusive creation so original results are not overwritten.

Prepare, copy, verify, readiness and rollback share one atomically claimed operation lease. Long operations renew it every 30 seconds, state writes require its current owner, and release cannot clear a successor's lease. Concurrent commands are rejected; after a crashed process, resume must wait for the stored lease to expire and revalidate the same source/target fingerprints. A checkpoint never authorizes a different migration run to adopt the targets.

The maintenance acknowledgement is **not a write lock**. Before prepare/copy, the operator must pause every source writer, including API processes, seeds and jobs, and prevent relevant TTL expiration on both source and target until verification completes. Otherwise an expired reservation can disappear during reconciliation. In an owned disposable rehearsal, TTL may be paused by its supervisor; the CLI never changes normal server parameters. The source is fully fingerprinted again after copy and at verification. Any difference blocks acceptance and resume. This is a documented write-pause procedure, not a claim to copy a changing source consistently. Keep the source paused through final verification and operational switch.

Semantic verification compares every transformed target record by canonical BSON identity/content, not a single total. It also compares exact per-collection placement/counts, inactive data, hierarchy ownership, numbers/reservations, active-state projections, required actual indexes/validators and an unchanged source. Additional application/API/UI reconciliation and isolation tests are required on the integrated candidate.

## Later cutover and rollback boundary

**Do not run operational cutover against the normal database in this task.** Prerequisites are separate approval, verified backup/restore ownership, exclusive maintenance pause, an unchanged source fingerprint, successful copy/semantic reconciliation, fresh integrated tests and reviewed startup configuration. Substitute the real approved source and replica-set names only after that approval; never blindly reuse rehearsal identifiers.

```powershell
node scripts/migrate-multi-db.js --phase=cutover --source=<approvedLegacySource> --replica-set=<approvedReplicaSet> --run-id=<existingMigrationRun> --confirm-source=<approvedLegacySource> --confirm-target=<verifiedTargetFingerprint> --maintenance-acknowledged --approve-cutover --output=cutover-readiness.json
```

This command writes a **readiness receipt only**. It does not stop/start services, switch configuration or modify the source. During separately approved application startup, a compare-and-set operation requires `CUTOVER_READY`, the expected acceptance state and no active migration phase lease. It durably marks `targetWritesAccepted` **before any startup DDL or other target writes**, verifies that exactly one coordination record matched and preserves the original acceptance timestamp on restart. This conservatively prevents lossless rollback even if a later startup check fails.

Only after separate normal-database cutover approval, configure the application with `MONGODB_DATABASE=tamar_management` and `MONGODB_URI` pointing to the same verified replica set used for the approved migration. `TAMAR_MIGRATION_URI` belongs to the CLI and does not switch the application. Review the exact service owner, startup/restart command and readiness checks as part of that separate approval; the repository's direct server command is `node src/server.js` from `tamar-server` (`npm start` runs the same entry point). Do not execute a normal-service restart or alter normal configuration during this implementation task. There is no permanent normal-runtime dependency on legacy collections.

```powershell
node scripts/migrate-multi-db.js --phase=rollback --source=<approvedLegacySource> --replica-set=<approvedReplicaSet> --run-id=<existingMigrationRun> --confirm-source=<approvedLegacySource> --confirm-target=<verifiedTargetFingerprint> --maintenance-acknowledged --output=rollback-readiness.json
```

Before target writes, rollback requires unchanged source and exact target reconciliation, records withdrawal of the migration and retains both sides. It performs no database deletion or application switch. After target writes are accepted, the CLI refuses lossless rollback even if later content happens to match; reverse synchronization is not implemented or claimed. A post-write recovery needs a separately designed and verified reverse reconciliation before switching back. No source collections are deleted at any phase.
