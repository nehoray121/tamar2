# Operations: personal inquiries and closing an owned inquiry

This is a client integration contract, not a deployed Operations/C# implementation. Use the existing IT-Zi HTTP v2 API. The OU intake contract and `schemaVersion: 2` are unchanged by these operations.

Professional opening/presence reporting and optional replaceable HTML reports are an additional, separately authorized contract in [itzi-operations-presence-reports-handoff.md](itzi-operations-presence-reports-handoff.md). They do not follow from requester `itzi:self` access and do not change the personal DTOs below.

## Authentication and explicit enablement

Every call uses `Authorization: Bearer <integration credential>`. Personal reads and closes also use `X-ITZI-User-Token: <signed person JWT>` from the configured issuer/audience/JWKS, with person scope `itzi:self`. Never put credentials or JWTs in URLs. A reported personal number, display name, hostname or OU does not establish the requester identity.

Reading requires credential scope `inquiries:self`. Closing additionally requires `inquiries:self:close`; both are required. Existing clients receive no new permission automatically. A scoped SUPER_ADMIN authorized across every environment assigned to the client can explicitly update its complete scope set:

```http
PUT /api/itzi/clients/<clientId>/scopes
Authorization: Bearer <authorized Tamar administrator JWT>
Content-Type: application/json

{"expectedVersion":1,"scopes":["intake:write","intake:read","inquiries:self","inquiries:self:close"]}
```

Obtain the current client version from `GET /api/itzi/environments/<environmentId>/clients`. This PUT replaces the scopes array: include every existing scope that should remain. It preserves the stable client ID, credential, environment permissions, public bindings and intake retry namespace. Success uses the administrative envelope `{ "success": true, "data": { "client": { ... } } }`; no credential is returned or rotated. Stale client versions return `409 ITZI_VERSION_CONFLICT`. Close scope without read scope returns `400 INVALID_ITZI_CLIENT`. Removing close scope takes effect on subsequent requests.

The administrative CLI supports the same operation:

```powershell
# Private shell: TAMAR_ITZI_ADMIN_URL and TAMAR_ITZI_ADMIN_TOKEN are set by the operator.
node tamar-server/scripts/itzi-client-admin.js scopes client-scopes.json
```

The input file contains the body above plus `clientId`; never include a credential or token in the file.

## List, details and presentation

```http
GET /api/integrations/itzi/v2/me/inquiries?page=1&limit=25&status=OPEN
GET /api/integrations/itzi/v2/me/inquiries/<inquiryId>
```

The list returns `{ items, pagination }`; details return the inquiry object directly. Public success responses are not wrapped in the internal `success/data` envelope. Page through the list using `pagination`. Supported filters are `page`, `limit` (1–100), `search`, and `status` (`OPEN`/`CLOSED`). Only authorized records are included in search, ordering and counts. There are no person/room selectors or configurable public sort parameters.

Every inquiry object contains exactly:

| Field | Meaning |
|---|---|
| `id`, `ticketNumber` | The real Tamar Ticket ID and ordinary ticket number |
| `subject`, `description` | Requester-facing original source text, or an explicitly approved manual public summary |
| `status`, `priority` | Current canonical Ticket values |
| `createdAt`, `updatedAt` | Ticket timestamps |
| `source` | `ITZI` or `MANUAL` |
| `version` | Current positive integer Ticket version |
| `closedAt` | Closure timestamp, or `null` while open |
| `canClose` | Whether this caller may currently initiate close |

`version`, `closedAt` and `canClose` are additive contract fields for Operations. Update any generated or strict client DTO whitelist accordingly. Show a close action only when `canClose === true`. This is a presentation hint; the server checks identity, binding, scopes and current state again when the action is submitted. It is true only for an owned active public binding, permitted current and origin environments, an OPEN inquiry, no active transfer, and the explicit close scope.

Internal field values, raw diagnostics/payloads, staff review text, closure summaries, audit, notes, chat, identity metadata and SLA data are not in this DTO. The endpoint does not expose arbitrary Tamar tickets or grant room membership.

## Close command and retry behavior

Read the current detail, let the person confirm the close action, then send:

```http
POST /api/integrations/itzi/v2/me/inquiries/<inquiryId>/close
Authorization: Bearer <integration credential>
X-ITZI-User-Token: <signed person JWT>
Content-Type: application/json

{"expectedVersion":7,"closureSummary":"The requester confirms the issue is resolved."}
```

The body requires `expectedVersion` and `closureSummary` and permits optional `treatmentReport:{id,version}`. Omit the reference for summary-only closure; no file is mandatory or implicitly attached. An explicit reference must match the current report version and treatment cycle. See [the replacement and closure contract](itzi-replaceable-reports-client-handoff.md). `expectedVersion` must be a JSON integer from 1 through 9007199254740990 (`Number.MAX_SAFE_INTEGER - 1`), copied from the latest detail's `version`. The summary follows normal Tamar closure validation: Unicode NFKC normalization and trimming, then 3–5000 UTF-16 code units, without U+0000–U+001F or U+007F control characters. Client validation should use the same normalization and length convention; do not silently truncate. A .NET consumer can use `Normalize(NormalizationForm.FormKC).Trim()` and UTF-16 `string.Length`, while still treating server validation as authoritative.

No `Idempotency-Key` is required or used for close. This differs from intake submission. Save the submitted inquiry ID, version and summary locally until the result is known; `expectedVersion` is the concurrency fence.

Success is HTTP 200 with the updated public inquiry: `status: CLOSED`, a non-null `closedAt`, the resulting `version`, and `canClose: false`. Update both list and detail from this response. Normal Tamar close behavior, including its transaction and notification/history flow, is used.

| Situation | Result and client behavior |
|---|---|
| First valid close at current OPEN version | 200 with updated public inquiry |
| Response lost; identical saved close command retried while still CLOSED at that command's saved resulting version | 200; no duplicate close event |
| Already CLOSED and a valid request uses its current version | 200; no additional close event |
| Different summary with the old version | 409 `VERSION_CONFLICT` |
| Old retry after the ticket was reopened or otherwise edited | 409 `VERSION_CONFLICT`; never closes the newer state |
| Active transfer | 409 `TICKET_CLOSE_BLOCKED` |

On timeout or connection loss, retry the same saved command. Do not automatically replace `expectedVersion` with a freshly read version to make a failed action pass. On 409, reload details, display the current state and require a new deliberate action if closing is still available. An idempotent 200 still requires current valid identity and client permissions; revocation is not bypassed by retrying a saved command.

## Errors

Errors use `{ "success": false, "error": { "code", "message", ... } }`, with optional field errors and request ID. Do not treat them as an empty personal list.

| HTTP | Code / condition | Client handling |
|---|---|---|
| 400 | `VALIDATION_ERROR`, `INVALID_VERSION` | Correct the submitted version/summary/shape |
| 401 | `ITZI_USER_IDENTITY_REQUIRED`, invalid/expired person token or credential | Reauthenticate; do not infer ownership from reported customer data |
| 403 | `ITZI_SCOPE_FORBIDDEN` | Client lacks required read/close scopes |
| 403 | Revoked identity/client access or inactive scope | Stop the action and refresh authorized context |
| 404 | `ITZI_INQUIRY_NOT_FOUND` | Foreign, unbound, unavailable inquiry or a PENDING intake ID; no existence disclosure |
| 409 | `VERSION_CONFLICT`, `TICKET_CLOSE_BLOCKED` | Refresh state; do not retry with a newly invented version |
| 429 | Rate limit | Respect `Retry-After` |
| 503 | `ITZI_DISABLED` or service/identity trust unavailable | Explicit service failure; preserve the pending command for a controlled retry |

An intake request is not a Ticket. Continue to use `/me/intake-requests` for PENDING/APPROVED/REJECTED intake states. After approval, use `linkedInquiryId` for the normal inquiry and its close route; the intake record itself is not closed or rewritten.

## Manual history and deployment compatibility

Existing manual Tickets appear only after the existing explicit administrator binding flow: `PUT /api/itzi/clients/<clientId>/manual-inquiries/<inquiryId>/binding`, with verified person proof and approved public text. A live valid MANUAL binding participates in the same personal list/detail/close policy as ITZI. Matching a customer number/name never grants access. Unbound historical tickets are **not automatically backfilled**. Binding revocation immediately removes personal visibility and close authority; it retains the history and original Ticket.

The existing additive IT-Zi schema migration updates physical validators for the new scope and bounded private last-close receipt on a link. It adds no collection and grants no scope. Run the existing read-only preflight first and apply only through the deployment's authorized migration process. Existing clients and records remain valid; old read-only clients continue to read with `canClose: false`. No normal database migration is performed by providing this documentation.

For a local isolated test server, the fake client now supports:

```powershell
node tamar-server/scripts/fake-itzi-client.js inquiries
node tamar-server/scripts/fake-itzi-client.js inquiry <inquiryId>
node tamar-server/scripts/fake-itzi-client.js close <inquiryId> close-input.json
# Retry with the same saved file after a lost response; do not replace its version.
```

Set `ITZI_TEST_BASE_URL`, `ITZI_TEST_CREDENTIAL` and `ITZI_TEST_USER_TOKEN` in the private test process environment. The fake client remains restricted to loopback HTTP and synthetic data; its output is a status line followed by the response JSON. [OpenAPI](itzi-openapi.json) is the machine-readable contract; [configuration](itzi-configuration.md) covers deployment and administrative setup.

**NOT VERIFIED AGAINST ORGANIZATIONAL IDP / REAL IT-Zi / REAL OPERATIONS CLIENT.** Organizational identity trust, client rollout and acceptance remain deployment integration work. This handoff does not claim a C# or Operations UI implementation or a production deployment.
