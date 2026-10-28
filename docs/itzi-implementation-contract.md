# IT-Zi implementation contract (2026-10-26)

The supplied implementation specification is the accepted source of requirements. This document freezes internal integration boundaries for concurrent implementation, not an acceptance report.

OU amendment (2026-10-27): new external v2/schemaVersion2 requests require the exact string `ou` (1–10 ASCII digits), stored only on the authoritative Environment registry record. `environmentName` is descriptive only. Authentication precedes resolution, client environment-ID authorization follows resolution. Existing client+UUID retries retain original-environment lookup and unchanged FrozenBody compatibility, including accepted legacy bodies lacking OU. Existing environments lacking OU remain valid during transition, with no synthetic backfill. See `itzi-client-handoff.md` and `itzi-configuration.md` for errors and administration contract.

## Ownership

- Coordinator: this contract, managed-field provisioning/protection (`modules/itzi/managedFields.js`, SettingsService, RoomFieldCopyService), super-admin configuration UI and field-editor protections, final integration/evidence.
- Backend agent: all remaining server IT-Zi code, models, physical topology/modelFactory, API registry/container/config/auth wiring, TicketService shared transaction command and domain validation, migrations, OpenAPI and fake client.
- Inbox agent: frontend IT-Zi API/client/inbox/review, shared list adapters/components, navigation/AppRoutes, realtime invalidation, UI parity inventory. Do not edit superAdmin OrganizationTab or settings editors (coordinator owns these).
- QA agent: isolated replica harness, server integration/HTTP/security/race tests and browser acceptance. Do not edit product files without an explicit handoff.

## Internal HTTP v1 boundary

All internal responses use Tamar `{success:true,data}` envelopes and ETag where versioned. External HTTP v2 uses the specification's unwrapped receipt and public DTOs.

- `GET/PUT /api/itzi/environments/:environmentId/config`; PUT `{subEnvironmentId:null|string,roomId:null|string,expectedVersion:number}`. Configuration response: `{environmentId,environmentName,subEnvironmentId,roomId,version,routingVersion,readiness,fieldTemplateVersion,fields:[{sourceKey,fieldId,name,type,cannotDelete}],pendingCount,unresolvedCount,changedAt,changedBy}`. Absent configuration has version 0 and no automatic destination. Successful save migrates all pending atomically.
- `GET /api/itzi/environments/:environmentId/unresolved` returns `{items,pagination}` for scoped super administrators.
- `GET /api/itzi/rooms/:roomId/availability` returns `{enabled,pendingCount,capabilities}` after authorization. Enabled means the room is the active explicitly configured destination. No PII in availability.
- `GET /api/itzi/rooms/:roomId/items` query `status=PENDING|APPROVED|REJECTED`, `page,limit,search,sortBy,sortDirection,priority,categoryId,categoryMode,pinMode`. Return `{boardType:'INTAKE',roomId,items,pagination,capabilities,counts}`; pagination follows existing `totalItems/totalPages/hasNextPage/hasPreviousPage` contract. Each item is `{boardType:'INTAKE',roomId,itemType:'INTAKE',intake,boardState}`; never fake ticket or ticketId.
- Categories and item state mirror existing board API under `/api/itzi/rooms/:roomId`: `GET/POST categories`, `PATCH categories/:id`, `POST categories/:id/archive`, `GET/PATCH items/:id/state`. Existing board state/category DTOs and If-Match semantics apply, independently persisted from ticket boards.
- `GET /api/itzi/intake-requests/:id` returns an internal Intake with `id,externalRequestId,environmentId,subEnvironmentId,roomId,status,routeStatus,routingVersion,version,receivedAt,reportedAt,effectivePriority:'LOW',rawPayload,reviewDraft,identityLinked,linkedInquiryId,linkedInquiryNumber,fields,routeHistory,capabilities`. `fields` is the room's field definitions; capabilities include `canReview,canApprove,canReject`.
- `PATCH /api/itzi/intake-requests/:id` body `{expectedVersion,routingVersion,reviewDraft:{subject,description,fieldValues}}`.
- `POST /api/itzi/intake-requests/:id/approve` body `{expectedVersion,routingVersion,reviewDraft?}`; returns updated Intake with real linked inquiry id/number. `POST .../reject` body `{expectedVersion,routingVersion,reason}`. Required version/CAS conflict is 409.
- Bulk board selection follows existing server paging across all filtered results; each mutation has version and per-item outcome. Single-item business approval/rejection is sufficient where existing boards have no corresponding bulk action; document the distinction honestly.

## Managed fields service owned by coordinator

`require('./managedFields.js').ensureManagedFields({roomId,lineage,userId,session})` runs inside the caller's transaction, uses Settings CAS, and returns `{templateVersion,templateHash,bindings,fields,settingsVersion}`. Bindings map sourceKey to fieldId. Lineage is the current organization integrity result (`system/environment/subEnvironment/room`).

Field metadata: `ownerIntegration:'ITZI', protectedSourceKey, cannotDelete:true, templateVersion:1`. Persist binding contract as `value.itziManagedFields:{templateVersion,templateHash,bindings}` in the existing room settings document, preserving unrelated values. Supported types: `text` for hostname/os/appVersion and `longtext` for diagnostics summary. Updated explicit requirement (2026-10-27): no mandatory manual-ticket values; showInNewInquiry true and showInRow false by default, showInDetails true. Empty managed fields remain visible in details/editing. Use the existing IDs and normal Ticket value-edit permissions; definition protection must not disable value input. Previously prepared rooms can receive the narrow, version-checked visibility upgrade without choosing a destination again or recreating fields.

Source keys: `itzi.device.hostname`, `itzi.device.os`, `itzi.device.appVersion`, `itzi.diagnostics.summary`. Customer fields retain existing canonical ids. The metadata cannot be introduced/removed/modified through generic Settings APIs. Ordinary settings edits that preserve managed fields must work.

## Safety and evidence

Use current dirty checkout without resets, dependency upgrades or lockfile rewrites. No production operations or ordinary database fixture writes. All data tests require a fresh owned local replica. Do not claim browser/real persistence/organizational IdP/C# evidence from mocks or historical reports. Backend and inbox agents coordinate changes to this API contract through the coordinator.
