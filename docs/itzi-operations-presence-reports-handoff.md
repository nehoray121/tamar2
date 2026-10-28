# Operations professional activity and compressed HTML reports

Contract revision: 2026-10-27, replaceable-report policy. The report policy below supersedes immutable slots and post-close new uploads. Additive HTTP v2 extension; intake still uses `schemaVersion: 2` and exact string `ou`. The existing requester contract is in [itzi-operations-client-handoff.md](itzi-operations-client-handoff.md); the generated authoritative schema is [itzi-openapi.json](itzi-openapi.json). These APIs were implemented in Tamar and exercised with synthetic clients. Operations source and the organizational identity provider were not available for integrated verification. No production enablement is implied.

## Identity and permission setup

Every external call below requires both headers:

```http
Authorization: Bearer <integration credential>
X-ITZI-User-Token: <approved signed professional JWT>
```

The integration client needs explicit `professional:activity` for presence and `professional:reports` for report upload/professional target metadata. Neither follows from `intake:write`, `inquiries:self`, or `inquiries:self:close`. The person token must validate against the configured issuer, audience, algorithms and JWKS, and contain:

```json
{
  "iss": "https://identity.example.invalid/",
  "aud": "api://operations",
  "sub": "stable-professional-subject",
  "iat": 1793120400,
  "exp": 1793124000,
  "scope": "itzi:professional",
  "name": "איש מקצוע סינתטי",
  "itzi_environment_ids": ["123456789012345678901234"]
}
```

These are illustrative claims, not a usable token. `name` is a signed nonempty string of at most 200 characters without controls; `itzi_environment_ids` contains 1–100 environment ObjectIds. The verified issuer+subject is the deduplication identity, independently of device, integration client, display name and personal-number claims. A body/header claim of role or a requester token with `itzi:self` cannot elevate to professional access. Both the client and signed person grants must cover the inquiry's origin and current environments. Every write rechecks current hierarchy/binding, active client and scope, identity revocation, JWT lifetime and deleted/inactive local identity where one exists. The transactional client fence prevents an in-flight report from committing against a concurrently revoked scope.

An authorized Tamar SUPER_ADMIN updates scopes through the existing `PUT /api/itzi/clients/{clientId}/scopes`, with the current `expectedVersion` and **the entire desired scope list**. For example, retain the existing four scopes and add the two professional scopes. Do not blindly replace other permissions. Existing clients receive no new permission automatically.

## Stable target and view semantics

Use either external target prefix:

- `/api/integrations/itzi/v2/professional/intake-requests/{id}`
- `/api/integrations/itzi/v2/professional/inquiries/{id}`

An intake and the inquiry approved from it share `resourceId = intake:<original intake ID>`. Manual inquiries require an active, authorized verified binding and use `manual:<inquiry ID>`. Approval does not reset view totals, sessions or report slots; no double-counting arises from accessing the approved inquiry instead of the original intake. Unbound manual inquiries are not professional resources. Do not infer a binding from matching personal numbers.

Only reporting an actual Operations opening starts a session and adds a unique professional. List loading, prefetch, polls, heartbeats, reading metadata/HTML, and opening a record in Tamar do not increment the total. Active count is the number of distinct people with at least one valid session, not the number of tabs. If one person's sessions disagree, a live `WORKING` session takes precedence over `VIEWING`.

`WORKING` is an explicit client self-report of treatment mode. It does not assign or lock a ticket, alter its status or SLA, or prove work is occurring. Send it only after the professional explicitly enters that mode, and return to `VIEWING` when leaving it.

## Session protocol and recovery

After the user genuinely opens the record, generate a fresh UUID for that tab/device opening:

```http
POST /api/integrations/itzi/v2/professional/intake-requests/234567890123456789012345/presence/sessions
Authorization: Bearer <integration credential>
X-ITZI-User-Token: <signed professional JWT>
Content-Type: application/json

{"sessionId":"f1b97e54-5cfb-4d81-8db0-e65dd908ef75","sequence":1}
```

The response is a direct DTO, not `{success,data}`:

```json
{
  "sessionId": "f1b97e54-5cfb-4d81-8db0-e65dd908ef75",
  "sequence": 1,
  "state": "VIEWING",
  "status": "ACTIVE",
  "expiresAt": "2026-10-27T20:01:00.000Z",
  "serverTime": "2026-10-27T20:00:00.000Z",
  "heartbeatSeconds": 15
}
```

Open returns `201`, including an identical open retry. Subsequent actions use `POST <target>/presence/sessions/{sessionId}/{action}` and return `200` with the same DTO shape:

| Action | Exact JSON body example | Meaning |
| --- | --- | --- |
| `heartbeat` | `{"sequence":2}` | Renew this active foreground session |
| `state` | `{"sequence":3,"state":"WORKING","workingReason":"EXPLICIT_TREATMENT_MODE"}` | Explicitly enter treatment mode |
| `state` | `{"sequence":4,"state":"VIEWING"}` | Return this session to viewing |
| `leave` | `{"sequence":5}` | End only this tab/device session |

Sequences are positive safe integers below `Number.MAX_SAFE_INTEGER`, monotonically increasing per session; opens start at exactly `1`. Serialize the client's actions and retain each exact pending command until its result is known. Retrying the latest sequence with the identical canonical command returns the existing result without extending expiry or recounting. A different command at the same sequence or an older sequence returns `409 ACTIVITY_SEQUENCE_CONFLICT`. Do not hide that conflict by silently resequencing an old action.

Default heartbeat is 15 seconds, lease 60 seconds, reconciliation interval 5 seconds. The server caps the lease at JWT expiry. Stop heartbeats when the page becomes hidden/backgrounded; send leave on explicit navigation/close when possible. A network loss needs no special cleanup: expiry removes live presence. An ended/expired/revoked session cannot be revived (`409 PRESENCE_SESSION_ENDED`); after a genuine reopening create a new UUID. Multi-device sessions remain independent. There are at most 10 active sessions per person/resource and 200 per resource (`429 PRESENCE_SESSION_LIMIT`). Ended records are retained for 24 hours after expiry/end before Mongo TTL cleanup; live presence is determined from authorization and `expiresAt`, never from TTL deletion timing.

## Tamar UI reads, privacy and realtime

Existing Tamar employee authentication and target permissions protect these routes under `/api/itzi/operations`. Their JSON responses use `{ "success": true, "data": ... }`.

| Method/path | Input/result |
| --- | --- |
| `POST /activity/summaries` | `{"targets":[{"type":"intake","id":"..."},{"type":"inquiry","id":"..."}]}`; at most 100; returns `{items}` |
| `GET /{type}/{id}/activity` | Current summary plus on-demand `{displayName,state}` professionals |
| `GET /{type}/{id}/reports` | `{items:[report metadata]}`, at most two; no file bytes |
| `GET /{type}/{id}/reports/{reportId}/view?version=N` | Safe full HTML text, not JSON |
| `GET /{type}/{id}/reports/{reportId}/source?version=N` | Exact original bytes, authenticated download attachment |

`type` is lowercase `intake` or `inquiry`. Batch reads deduplicate requested targets and omit inaccessible ones. A linked summary contains `resourceId`, `available`, `totalUniqueProfessionals`, `activeCount`, `version`, `asOf`, `nextExpiryAt`. `linked:false` has no badge. Linked but `available:false` has null counts and should display an unavailable marker, not a fabricated zero. Once trusted reporting exists, zero active people is a real zero even while the cumulative total remains positive. Names are fetched only on detail/popover demand and never appear in batch/list responses.

Socket events `itzi:activity-changed` and `itzi:reports-changed` contain only `{resourceId,type,id}` and invalidate locally cached metadata. They do not carry names, credentials, identity keys or HTML. Each recipient is authorized against the current target before emission. Activity notifications coalesce, and heartbeat-only lease refreshes do not broadcast unless the visible aggregate changed. Reconnect performs fresh authorized reads; periodic reconciliation handles missed events, expiry and revoked grants. UI must discard superseded snapshots and never derive a count by adding realtime events.

## Optional replaceable HTML reports and explicit closure

The current complete report/Support/closure contract is [itzi-replaceable-reports-client-handoff.md](itzi-replaceable-reports-client-handoff.md). Both ISSUE_REPORT and TREATMENT_REPORT are optional. Intake, approval and a valid-summary closure work without files. A slot has one current gzip body; a new explicit operation may replace it using its observed report version. A slot ID, its current version and an operation UUID are separate identities.

Upload headers are X-ITZI-Report-Id (new operation UUID or frozen retry UUID), X-ITZI-Report-Version (0 for empty slot, otherwise observed version), and, for treatment only, X-ITZI-Treatment-Cycle (server-provided currentCycle). X-ITZI-Closure-Version is obsolete. New writes require a pending intake/open inquiry; treatment requires an OPEN inquiry in the correct cycle. No new treatment upload after close. An identical accepted operation can replay after close with fresh authorization and no write.

The direct external write DTO is {operation,current,replayed,superseded}; internal routes wrap it in {success,data}. A replay of A after replacement B returns A's receipt metadata and B as current, never restores A or calls B the result of A. Receipts hold no HTML. No automatic version refresh/retry after 409.

Professional metadata GET returns currentCycle, items with current versions, status, canWrite, maxOriginalBytes and replacedClosures. Presence is unaffected. Support has a separate credential-only intake:reports scope for ISSUE_REPORT of its own original intake, through /api/integrations/itzi/v2/intake-requests/{id}/reports. This grants no professional activity/read privilege. Staff can upload/replace on /api/itzi/operations/{type}/{id}/reports/{kind}, including authorized normal unbound inquiries and when external integration is disabled. Existing report visibility does not depend on current destination selection.

Closure still requires closureSummary and the normal close authority/version. Optional treatmentReport:{id,version} explicitly selects the exact current-cycle file. Omitting it closes without attaching an existing file implicitly. History keeps its hash/version only; replaced bytes are not retained. Reopen requires a fresh currentCycle for a new treatment write, and old-cycle reports do not automatically bind to the new close. Pending uploads block UI close; errors preserve the summary and previous report.

## Storage, safe views and migration

operationsReports contains at most one current gzip BinData body per (resourceId,kind). operationsReportReceipts contains immutable operation metadata without content. Read URLs require ?version=N and reject replaced content with 409 rather than serve the new body as an old version. Source/target authorization and version are rechecked after bounded decompression. No source/rawPayload/Ticket/event stores an HTML copy. The current original byte limit is 5 MiB by default, configurable using ITZI_REPORT_MAX_BYTES up to 8 MiB.

The maintained xss@1.0.17 sanitizer, inert allowlist, stripped source attributes, CSP, iframe sandbox, no remote resources/server fetching and authenticated attachment-only source download remain enforced. Rendering is on demand without a permanent second copy. The source gzip remains lossless and hash-verified. No temporary staged body is persisted: CAS content+metadata+receipt commit in one transaction.

The migration script tamar-server/scripts/migrate-itzi-operations.js requires explicit ITZI_OPERATIONS_MIGRATION_URI, defaults to dry-run, and applies only with --apply --confirm-additive-operations-schema. It adds receipt storage, backfills legacy version/receipt/cycle metadata while preserving report IDs/bytes/closure attribution, and converts only the recognized old external-report unique index to its partial form. Plan this DDL step in an authorized operational window. It does not grant scopes, enable integration or infer historical bindings.

## Reference clients and verification boundary

e2e/itzi/operations-professional-client.cjs preserves serialized presence sequence recovery and now exposes explicit report/replaceReport operations with expectedVersion and treatmentCycle, plus retryReport(operationId). It stores operation metadata and the original file path/hash without credentials or a second HTML body. e2e/itzi/support-report-client.cjs is the narrow token-only issue-report example. The new handoff gives commands and HTTP examples.

Earlier immutable/late-upload acceptance logs remain historical evidence only. New report replacement, HTTP/Mongo, closure-race and browser tests are recorded separately. The real Operations application and organizational IdP are still unavailable. No provider introspection or immediate upstream role-revocation feed is claimed; current local permissions, token validity and configured trust remain enforced. The ordinary instance remains unchanged and externally disabled; no deployment or migration there was performed.
