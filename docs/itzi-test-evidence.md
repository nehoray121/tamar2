# IT-Zi implementation test evidence — 2026-10-26

## Follow-up audit — current evidence

The initial results retained below are superseded by [the revalidation matrix and exact commands](itzi-revalidation-evidence.md), [actual ordinary Chrome/runtime/HTTP/Mongo evidence](itzi-live-revalidation-20261026.md), and [the frontend error-state and baseline-failure audit](itzi-frontend-revalidation-20261026.md). The normal instance's stale backend was identified by compiled-source hashes and restarted under its existing supervisor. Its original IT-Zi panel now loads correctly; a synthetic destination was saved through the actual UI and verified after reload and directly in Mongo. External integration remains disabled there.

The bounded full frontend closeout run now passes 735/735 and builds 302 modules; the final IT-Zi browser run passes 12/12. Additional isolated tests cover direct role boundaries, actual dropped HTTP responses after commit and atomic rerouting of 500 PENDING records with a failure after 250 real saves. The linked revalidation report records all combined-server and corrected regression runs separately without adding overlapping counts. Each run has source snapshots; concurrent unrelated SLA/shared-dialog edits and their revalidation are explicitly disclosed.

The following section describes the **earlier implementation execution only**. Its three frontend failures and split browser runs are historical evidence, not unresolved defects in the current audited IT-Zi revision.

## Initial implementation execution

This report distinguishes executable tests, real persistence, browser assertions and external integration limits. All business data was synthetic. No ordinary developer/production database, shared API process, organizational identity provider or real IT-Zi workstation was used.

## Reproduction and isolation

`node e2e/itzi/run-isolated.cjs -- --test --test-concurrency=1 <test files>` starts a fresh owned MongoDB 8.3.11 replica on an allocated loopback port. It checks executable hash, child PID, port, replica-set identity, empty application databases and fresh storage before tests run. The unchanged strict `tests/helpers/testDatabase.js` ownership guard remains active. Only the runner's own Mongo process is stopped. Every run retains `ownership.json`, `command.json`, `test.log`, `result.json`, `shutdown.json` and Mongo logs.

`node e2e/itzi/run-isolated.cjs -- e2e/itzi/run-browser.cjs` runs the real Vite application, Express routes, Socket.IO and Mongo persistence. Business API responses are not mocked. Only web fonts are served from the existing local test font assets. Browser: installed Microsoft Edge 156.0.4314.42, headless, Hebrew locale. Browser authentication uses signed synthetic JWTs and the existing test authentication bridge.

The API-process recovery test forks its own API child, pauses after actual uncommitted destination/intake/audit writes, kills that exact child, checks the committed old state, then starts another API child against the same owned replica. It does not administratively abort Mongo sessions; the real transaction timeout/retry protocol completes recovery.

## Final evidence index

Paths below are relative to `artifacts/itzi-20261026/`. Individual test names include requirement IDs; the detailed matrix follows.

| Evidence | Result and scope | Artifact |
|---|---|---|
| Integrated final server run | 128/128 passed, zero skipped: real HTTP, persistence, IT-Zi, migration, shared Ticket/assignment/boards, multi-database and SMTP/browser regressions | `final-master.log`; run `2026-10-26T20-34-48-395Z-4a22c7` |
| Owned API crash/restart | 1/1 passed, actual process death after uncommitted route/pending writes and successful retry in a fresh API process | `process-recovery-first.log`; run `2026-10-26T20-29-05-166Z-334569/process-recovery-evidence.json` |
| Legacy multi-database migration | 9/9 passed: dry-run, prepare, interrupted copy/resume, exact BSON verification, cutover/rollback rules and actual migrated application services | `legacy-migration-final.log`; run `2026-10-26T20-31-33-848Z-bd1885/legacy-migration-evidence.json` |
| Supplementary Intake lifecycle | 2/2 passed: category rename/archive/CAS and two different authenticated approvers | `board-lifecycle-verified.log`; run `2026-10-26T20-39-17-204Z-a29e6a` |
| Final IT-Zi browser, full run | 8/9 passed; remaining scenario stopped at an incorrect test-only membership import, before exercising its action. All 20 paired reference/Intake viewport screenshots and loaded form/source/approval/settings screenshots passed | `browser-acceptance-final.log`; run `2026-10-26T20-39-27-419Z-eadf1c/browser-report.json` |
| Final IT-Zi browser, corrected targeted run | 1/1 passed, other eight scenarios intentionally filtered: actual network offline/recovery and revoked membership clear retained rows. Together with the full run this verifies all nine distinct scenarios; it is not a claim of a single 9/9 run | `browser-disconnect-final.log`; run `2026-10-26T20-42-09-541Z-4ac5ce/browser-report.json` |
| Final managed-field UI refinement | 1/1 passed, other eight intentionally filtered: manager cannot delete, drag or reorder protected field; editor remains read-only | `browser-managed-final.log`; run `2026-10-26T20-43-22-026Z-b22088/browser-report.json` |
| Focused domain/backend regression | 56/56 passed; unit evidence, not a persistence claim | `backend-final-unit.log` |
| Coordinator domain/policy/notification checks | 27/27 passed, managed policy 6/6 separately | `itzi-domain-final.log`, `managed-fields-final.log` |
| Frontend final suite | 721/724 passed; three baseline failures described below | `frontend-final-integrated.log` |
| Final settings/admin checks | 50/50 passed after managed reorder controls were hidden for room managers | `settings-admin-final.log` |
| Production build | Passed after final settings UI refinement, 301 modules; existing chunk-size warning | `frontend-build-delivery.log` |
| Delivered request/client | Checked-in JSON consumed with only synthetic environmentName substitution; actual admin CLI issued credential; fake client submitted/recovered/listed; internal HTTP approval and external person detail returned the real Tamar number | Final integrated run `verified-example.json`, `verified-example-input.json` |

The latest successful isolated precursor acceptance run passed 22/22 (`acceptance-expanded.log`, run `2026-10-26T20-33-43-670Z-ef7281`). The separate real SMTP plus ordinary-ticket browser run passed 16/16 (`customer-notification-verified.log`, run `2026-10-26T20-33-33-522Z-7c39c6`). These precursor results are not added again to the integrated test count.

All final browser reports have zero uncaught page errors and zero API5xx responses. The offline test deliberately produces connection failures. The loaded final desktop/mobile Intake, approval, expanded source and protected-field screenshots were visually inspected. The final lists visibly retain the shared phone/LOW/date columns; the approval screenshot displays populated fields instead of a loading spinner. Native browser zoom was not exercised.

## Baseline and fixes found during verification

Before implementation the frontend suite passed 702/705 and its build passed. The same three failing test names remain in the final full frontend suite: the existing LiveDisplayPreview source marker check and two `manualChatAndTableUi` VM tests whose sandbox does not define `process`. The static verifier initially also detected two new, legitimate JWT-time/rate-window `Date.now` uses; their exact allowances and rationale were added. `real-data-final.log` now fails only on the original LiveDisplayPreview marker. No claim is made that the full frontend suite is green.

The focused server baseline passed 58/59; the existing global-admin unit file attempted an unconnected `organizationRegistry` query. The initial real persistence/HTTP baseline passed 25/25. The current integrated run, rather than that pre-change baseline, is the shared Ticket command regression evidence.

Real tests found and drove fixes to immutable Mongoose field hydration, Intake history restoration on refresh/back/forward, default row-column fallback and priority-dependent field options. Existing test fixtures were updated to supply the newly required customer strings and to expect the deliberate 4/6/13 physical topology. Legacy migration raw BSON comparison remains exact; only its API assertion recognizes the pre-existing mandatory-layout enrichment. Old failed attempts remain in artifacts and are not represented as final passes. Early screenshots captured a loading state and precede the row-column fix; use the final screenshots indexed above.

## Requirement → assertion → evidence

Abbreviations: **HTTP** = `tamar-server/tests/itzi-acceptance.integration.test.cjs`; **BIND** = `itzi-manual-binding.integration.test.cjs`; **MIG** = `itzi-migration.integration.test.cjs`; **CRASH** = `itzi-process-recovery.integration.test.cjs`; **BOARD** = `itzi-board-lifecycle.integration.test.cjs`; **UI** = `e2e/itzi/run-browser.cjs`. Their exact logs/run paths are indexed above. **REG** = the phase4/phase5/phase8 and multi-db suites in the integrated run. Policy/adapter tests are explicitly described as unit evidence.

| Requirement | Executable assertion and evidence |
|---|---|
| A01 | Recorded baseline and final frontend/server results, build logs and unchanged baseline failures above. |
| A02 | REG covers ordinary create, numbering/reservations, rollback, update/close/reopen, assignments, transfers across three environment stores, settings and shared boards. SMTP suite covers publish-and-close and real browser edits/reload. |
| A03 | Runner manifests verify fresh owned replicas and shutdown ownership; source/lock/runtime hashes are recorded in the coordinator's source evidence. Foreign-system authorization is exercised in HTTP and REG. |
| A04 | HTTP checks new physical collections/validators/indexes; MIG reconstructs the previous topology by dropping only verified-empty new collections, checks write-free dry-run, apply, idempotence, retained Ticket/Client and conflicting-index preflight. Legacy migration9/9 exercises the older full migration. |
| B01 | HTTP and UI: explicit save provisions four managed fields before any resolved intake; UI selects sub-environment and room. |
| B02 | HTTP leaves only one active room and still reports no destination; UI selectors initially empty until explicit save. |
| B03 | HTTP repeated save and concurrent same-version saves leave four fields and produce one CAS conflict. |
| B04 | HTTP rejects foreign room/sub-environment and inactive parent; BIND readiness test detects deactivated saved destination. |
| B05 | HTTP denies ordinary, room-manager, sub/environment-admin configuration and scoped super-admin access to another system. |
| B06 | HTTP full-setting deletion attempts fail for manager and super; unit managed policy is role-aware; UI confirms deletion controls disabled. |
| B07 | HTTP rejects omitted field, forged id/owner/sourceKey, type change, deactivation, hidden details and missing protected layout/binding map. Copy/import normalization and managed-reference guards have focused policy/copy unit evidence. |
| B08 | HTTP room manager adds a normal field while preserving all managed metadata. |
| B09 | HTTP manager rename denied and authorized super rename succeeds; protected type/source changes remain denied. |
| B10 | HTTP similarly named ordinary longtext field is retained alongside distinct managed text field. |
| B11 | HTTP injected provisioning failure rolls back settings/config/pending writes; retry succeeds. BIND computes NEEDS_REPAIR for inactive/missing protected state and leaves new input unresolved. |
| B12 | HTTP old/new room managed fields retained; approved/rejected historical rows remain in old room. |
| C01 | HTTP valid v2 POST returns201 PENDING with no linked inquiry. |
| C02 | HTTP persists effective LOW and exact immutable HIGH raw payload; UI row shows LOW and source panel shows reported HIGH. |
| C03 | HTTP asserts no Ticket, number reservation/sequence, CUSTOMER_EMAIL outbox or SLA_EVENT before approval. |
| C04 | HTTP unresolved record and administrative queue; UI live admin queue refresh sees an additional unconfigured submission before explicit destination save. |
| C05 | HTTP denies nonexistent/unauthorized environment and actual duplicate display names across two allowed environments. |
| C06 | HTTP tests invalid types/enums/date/unknown keys/header mismatch, oversized413 and prototype-key injection. Contract units cover bounded/schema corner cases. |
| C07 | HTTP six concurrent identical submissions produce one Intake/Directory; changed-body replay409. |
| C08 | HTTP rotates credential and renames environment without duplicating receipt; old credential/revoked client denied. |
| C09 | HTTP route transition preserves exact rawPayload/fingerprint/timestamp and draft changes are separate; adapter tests cover source immutability. |
| C10 | HTTP explicitly persisted legacy priority-less record replays; new priority-less input rejected. |
| C11 | Actual fake CLI recovers receipt by original external UUID after submission. |
| C12 | HTTP other integration client gets404 for receipt and different verified person gets404 for private linked inquiry. |
| D01 | HTTP moves resolved and previously unresolved pending records together. |
| D02 | HTTP preserves terminal rows, real Ticket location and an exact pending snapshot from another environment. |
| D03 | HTTP concurrent ingest/config change places every committed pending item under the new route/version. |
| D04 | HTTP approval/config race permits only approved-old-room or pending-new-room, with matching Ticket location. |
| D05 | HTTP old version approval conflicts; UI invalidates an open modal when route changes and old manager loses access. |
| D06 | HTTP old-room-only draft value survives in review/preserved drafts after field remapping. |
| D07 | UI old board emptied and availability count0/disabled; new destination manager sees pending items; actual Socket.IO invalidation. |
| D08 | CRASH kills actual owned API after real uncommitted writes and restarts it; old state remains exact then retry commits all. HTTP concurrent config CAS also exercises competing saves. |
| D09 | HTTP first saves real old-room category/pin then changes route; new state has null category and unpinned, with old state preserved historically. |
| E01 | HTTP missing fixed customer fields and required dynamic choice block Ticket; valid completion succeeds; UI edits fixed fields and saves draft. |
| E02 | HTTP actual approval checks LOW-dependent required options, invalid calendar/range/time, hidden-required exemption; UI completes required LOW-dependent select. |
| E03 | HTTP concurrent/replayed approval yields one LOW Ticket with normal per-system formatted number and Link. |
| E04 | HTTP verifies leading-zero customerId retained and Ticket number differs from external UUID. |
| E05 | HTTP concurrent/replayed approval, approve/reject race and transaction failure leave no duplicates; BOARD races two different authenticated human reviewers. |
| E06 | HTTP injection after actual in-session Ticket persistence verifies rollback of Ticket/Link/Intake/sequence and succeeds on retry. |
| E07 | HTTP actual Ticket.createdBy matches verified internal approver; source requester retained separately. |
| E08 | HTTP terminal reject replay remains REJECTED without Ticket; UI rejection persists internal reason. |
| E09 | HTTP injected rollback emits no created event and successful retry emits once. Real SMTP regression verifies shared create/close retry/outbox deduplication and transaction rollback. |
| E10 | HTTP source HIGH → Ticket LOW → authorized update HIGH → approval replay leaves HIGH unchanged. |
| F01 | HTTP A/B same-room records and five-record two-environment paging return only matching verified identity. |
| F02 | HTTP foreign detail404 and userId/personalNumber/logon query injection400; BIND refuses caller-supplied identity override. |
| F03 | HTTP ingest credential without person token cannot read personal API. |
| F04 | HTTP identical false reported personal number for A/B does not merge authorization. |
| F05 | HTTP external subjects without room memberships see their bound public item; operational room API rejects person token. |
| F06 | HTTP wrong signature/issuer/audience/expiry/scope, explicit revoked identity and inactive central account denied; client revoke and BIND public-link revoke tested. |
| F07 | HTTP detail/search/count/pagination filtered before response; no public export endpoint is provided. |
| F08 | HTTP public DTO excludes raw payload, fields, draft, identity, notes, messages, actor and database name; BIND publishes only approved explicit text. |
| F09 | HTTP stable global pages2/2/1 over two stores with five unique IDs; unauthorized search yields empty total0. Service/browser failures remain explicit errors, not fabricated empty success. |
| F10 | HTTP Intake statuses remain PENDING/APPROVED/REJECTED and actual Ticket list status OPEN. |
| F11 | HTTP separate signed subjects with identical displayName/reported number remain separate. |
| F12 | HTTP actual manual same-customer Ticket stays invisible; BIND explicitly links using signed-person proof and publishes reviewed text only, supports two manual records and revoke. |
| G01 | UI captures matched OPEN/INTAKE screenshots at all five required viewports in both themes. |
| G02 | UI search/sort/priority/default PENDING control/page navigation/category/pin/all-filtered bulk persistence; BOARD tests rename/archive/CAS and saved pins; HTTP checks isolated board storage. |
| G03 | UI searches the oldest item beyond initial page, selects all12 and confirms category persistence; changing search clears selection. |
| G04 | UI edits customer/description, saves, closes/reopens draft, approves, opens real Ticket and rejects another. |
| G05 | UI loaded form and expanded immutable full-source screenshots, preserved drafts/route history through API assertions and adapter tests. |
| G06 | UI disabled managed deletion and editor note; direct guarded API rejects the corresponding destructive changes. |
| G07 | UI reload/back/forward, actual network offline/recovery, stale route modal and revoked membership; BOARD actual two-reviewer race. |
| G08 | UI configured tab/badge and old-room invalidation with actual availability/socket path. |
| G09 | UI RTL/document-bound assertions and matched5×2 viewport/theme matrix; keyboard Tab focus stays in review and Escape works. This is viewport testing, not browser zoom. |
| G10 | UI real controls lead to persistence, desktop document does not gain outer scrolling; network/authorization errors render explicit panels and revoked rows disappear. |
| G11 | `docs/itzi-ui-parity.md` inventories current active reference features and links shared/adapter/browser tests; unavailable Ticket SLA and bulk business actions are explicit intentional differences. No active reference export/drag/resize is claimed. |

## Boundaries of the evidence

- Local signed JWTs exercise cryptographic verification, issuer/audience/scopes, revocation and identity separation. This is **not verified against organizational IdP / real IT-Zi**. Operational tenant/client/keys/scopes must be configured and tested with their owners.
- The delivered Node fake client is executed. No C# desktop changes or real workstation execution are claimed.
- Real SMTP delivery here means the existing isolated local SMTP capture server, including deliberate failure modes; no organizational email was sent.
- A process crash is covered, but machine power loss, cluster failover and production-volume migration are outside these local tests.
- Playwright headless exposes viewport sizing; native browser-menu zoom was not used or relabeled as viewport testing.
- This is targeted implementation acceptance plus broad related regressions, not a claim that every repository test is green. Baseline frontend failures remain explicitly reported.
