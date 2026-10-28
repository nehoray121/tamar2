# IT-Zi revalidation evidence — 2026-10-26

This report records the new revalidation independently of the [original implementation evidence](itzi-test-evidence.md). Evidence is under `artifacts/itzi-revalidation-20261026/`. Earlier failures remain visible; later passing results are identified separately.

## Environments and source identity

The ordinary Chrome/Vite 5173/API instance was diagnosed and repaired by the coordinator. See the [normal-instance report](itzi-live-revalidation-20261026.md), [actual browser HTTP responses](../artifacts/itzi-revalidation-20261026/normal-browser-http.jsonl), [controlled restart](../artifacts/itzi-revalidation-20261026/normal-restart.json), and [database verification after actual UI save/reload](../artifacts/itzi-revalidation-20261026/normal-persistence.json). Those observations are distinct from isolated QA. The normal external-integration flag remains false.

Every isolated run creates a fresh owned MongoDB 8.3.11 replica on a new loopback port and checks process/storage/replica ownership. Only synthetic test data is written. Its API/Vite/browser instances are separate from normal development processes. The wrapper records commands, ownership, Mongo logs, results, shutdown and source manifests. It does not upgrade dependencies, reset the checkout or restart shared services. Test APIs use cryptographically signed identities. Browser re-login means a newly signed token in a new browser context without prior storage, supplied through the supported local authentication bridge; it does not claim interactive organizational-IdP login.

HEAD was `c37bff2b2009f224706e5dee3ceafa991467a5f6`, but the dirty checkout is identified by content hashes rather than HEAD alone. The [source-scope comparison](../artifacts/itzi-revalidation-20261026/source-scope-comparison.json) retains exact changed paths, byte counts and hashes, without rewriting original results.

- The first integrated runs began with full 719-file digest `cdc9db5cb51d3879f6c7e3896c9a5069ccc269c40e6cb692aca1d9a62f2391d8`. Concurrent user-authorized SLA work changed slaPresentation.js, SlaSettingsCard.jsx, its test, and later TicketModal.jsx. These edits were preserved.
- All 228 backend application files retained digest `624ece483ab653ee9f7f4d9a844f8cf3cd448a58eddd0d06ae41b888e158bb83` throughout the final API/migration/recovery runs. The frontend-independent 389-file backend/runtime/test scope also remained unchanged during those runs: `95f8ee8eb430a1449d54da7807c7beca595eb0c1036373be1b05d802199b8e07`.
- The repeated latest IT-Zi browser began with full digest `e0caed1bbcaa1b0a3fef6684c7206625ceb8ea86b0adf5eb41aee3067c9b15e2`. Only the SLA test changed during it. **All 480 application-source files, including updated TicketModal, were unchanged:** `2c29665b80c0d8f95c91eacd35cc8194f36dd1c01c002d8a4a4b27fa7c3ce775`.
- The customer-notification browser harness was corrected after the IT-Zi browser completed. Its affected 16-case suite then passed with **full sourceUnchanged:true**, digest `d2262ebee8192e58c4484e5a67a9c5468e0eac2fa8fb6337be12e2c44a31e2a4`. No application source changed for that repair.
- The coordinator subsequently clarified the OpenAPI ConfigurationInput paired-null/paired-ID schema. This documentation-only delta is retained in the comparison rather than attributed to an earlier unchanged full hash.

These are bounded tested snapshots, not a claim that an actively changing checkout remains universally green. Frontend full-suite/build snapshots and subsequent SLA test changes are detailed in the [frontend report](itzi-frontend-revalidation-20261026.md).

## Commands and actual runs

Run from the repository root in PowerShell:

```powershell
$env:TAMAR_ITZI_ARTIFACT_ROOT = 'artifacts/itzi-revalidation-20261026'
node e2e/itzi/run-isolated.cjs -- --test --test-concurrency=1 <the 23 files in command.json>
node e2e/itzi/run-isolated.cjs -- --test tamar-server/tests/multi-db-migration.integration.test.js
node e2e/itzi/run-isolated.cjs -- --test tamar-server/tests/itzi-process-recovery.integration.test.cjs
Remove-Item Env:TAMAR_ITZI_BROWSER_FILTER -ErrorAction SilentlyContinue
node e2e/itzi/run-isolated.cjs -- e2e/itzi/run-browser.cjs
node e2e/itzi/run-isolated.cjs -- --test tamar-server/tests/customer-notification-integration.test.js
```

The first command's full file list and executable are in the [integrated command manifest](../artifacts/itzi-revalidation-20261026/runs/2026-10-26T21-13-52-933Z-8ac509/command.json). Every other run has its own command.json. Final browser evidence has no filter or skipped scenario.

| Run | Actual result | Evidence |
|---|---|---|
| Integrated 23 server/unit/HTTP/browser files | **162/163 PASS, 1 FAIL**, 0 skipped;400.5s | [Log](../artifacts/itzi-revalidation-20261026/final-server.log), run 2026-10-26T21-13-52-933Z-8ac509. Sole stale email-UI assertion explained below; not relabeled all-pass. |
| Existing legacy topology migration | **9/9 PASS**, 0 skipped;17.8s | [Log](../artifacts/itzi-revalidation-20261026/final-legacy-migration.log), run 2026-10-26T21-13-52-959Z-a09bc5 |
| Actual child API death/recovery | **1/1 PASS**, 0 skipped;91.2s | [Log](../artifacts/itzi-revalidation-20261026/final-process-recovery.log), run 2026-10-26T21-13-52-987Z-b92f6d |
| First final IT-Zi browser | **12/12 PASS**,115.4s | [Log](../artifacts/itzi-revalidation-20261026/final-browser.log), run 2026-10-26T21-13-52-945Z-18fb64; followed by rerun after concurrent product changes |
| Latest IT-Zi browser, unchanged application sources | **12/12 PASS**,125.7s | [Log](../artifacts/itzi-revalidation-20261026/final-browser-current.log), [report](../artifacts/itzi-revalidation-20261026/runs/2026-10-26T21-19-03-768Z-172267/browser-report.json) |
| Customer browser/API/SMTP after test-contract repair | **16/16 PASS**, 0 skipped;79.5s | [Log](../artifacts/itzi-revalidation-20261026/final-customer-regression.log), [actual browser results](../artifacts/itzi-revalidation-20261026/runs/2026-10-26T21-22-16-719Z-fbb2f3/browser-results.json), full-source unchanged |
| Frontend closeout full suite/build | **735/735 PASS**, 0 skipped;35.43s. Build **302 modules PASS**,13.14s, identical product sources | [Closeout suite](../artifacts/itzi-revalidation-20261026/frontend-closeout-full.log), [latest build](../artifacts/itzi-revalidation-20261026/frontend-latest-concurrent-build.log), [source/failure accounting](itzi-frontend-revalidation-20261026.md). Closeout 337-file frontend before/after digest both fc9b11a273716f606471c41824b43ece89829cabafcc72319020873f594223d2; includes the final SLA test changes. |

After the OpenAPI-only clarification, `node --test tamar-server/tests/itzi-contract.unit.test.cjs` passed **12/12**, 0 skipped. The [contract log](../artifacts/itzi-revalidation-20261026/final-openapi-contract.log) retains the result. JSON parses and required-operation/person-boundary assertions pass. No full JSON Schema validator was available locally; a comprehensive standards-lint claim is not made. Paired-ID/null behavior itself is exercised through real HTTP by the revalidation suite.

The integrated suite includes 22 IT-Zi acceptance cases, 2 migration cases, 3 manual-binding cases, 3 revalidation cases, 2 response-loss cases, 1 access-boundary case and 2 board-lifecycle cases. It also covers phase 4 Ticket creation/update/numbering/resilience, phase 5 assignments, phase 8 original boards/transfers, reopen, multi-database and customer-notification checks. Node's 163 total includes all selected tests. Overlapping follow-up results are not added to fabricate a unique total. The 162/163 result followed by the corrected 16/16 is the actual sequence.

## Requirement-to-evidence results

“Integrated” below means real HTTP/Mongo tests in the 23-file run; “browser” means the latest 12-scenario run. PASS rows reflect executed assertions, not source inspection or business-response mocks.

| Requested scenario | Status | Concrete evidence |
|---|---|---|
| Original normal 5173 screen/proxy/loaded API/controlled restart | PASS — coordinator | Normal-instance report and HTTP evidence above; isolated QA is separate |
| Internal management with external ingress disabled | PASS | Integrated revalidation: external POST 503 ITZI_DISABLED; authorized internal config/unresolved/availability/save 200; missing auth 401, wrong role 403, absent route 404 distinct. Fresh super browser session loads and reloads with external disabled. |
| Unconfigured environment, empty queue and failures distinguished | PASS | Acceptance B02/C01–C04; actual unresolved realtime count 11→12; frontend 37 failure-state checks ensure transport/401/403/404 do not become a successful zero list |
| Explicit target/no singleton auto-choice/immediate fields/idempotent save | PASS | B01–B03/B10 and first browser group; 4 managed fields and 5 canonical controls without duplicates; API/reload/fresh session preserve target |
| False/missing/mixed destination values | PASS after fix | backend-falsy-before.log records old false/false 200 silently clearing route. Final revalidation verifies malformed 400/no write, valid null/null clear/reselect. |
| Pending receipt/source immutable/effective LOW/no Ticket-number-email at intake | PASS | C01–C04 and strict-v2/legacy-replay cases; optional missing customer fields remain unfilled, draft separate from raw source |
| Draft reload and required customer/dynamic/LOW-dependent values | PASS | E01/E02 typed/dependent validation; actual browser draft reload and dependent child completion |
| Approval once/human creator/ordinary number/linked Ticket/later priority | PASS | Parallel/replay E03–E07/E10 preserves subsequent HIGH; browser opens actual linked Ticket |
| Rejection and terminal states survive retry/new login/reroute | PASS | E05/E08 and route-terminal preservation; fresh browser filters APPROVED/REJECTED and excludes both from PENDING |
| Pending reroute preserves IDs/time/raw and incompatible draft values | PASS | D01–D09 compares stored documents; browser invalidates old modal/room and new manager sees moved items |
| 500-record transition and rollback after 250 actual writes | PASS | [Measured evidence](../artifacts/itzi-revalidation-20261026/runs/2026-10-26T21-13-52-933Z-8ac509/large-queue-migration.json): 250 initially unresolved + 250 resolved; exact Intake/route/settings/Directory/Ticket/audit rollback; retry moves 500 in 642 ms; 2 final items/Ticket unchanged. Fixture timing is not production capacity. |
| Actual failed route transaction shown in UI/retry succeeds | PASS | Exception after actual managed-field writes returns 500; error/no false success, route/version unchanged, input retained; retry commits. Separate from 500-record API test. |
| Scoped super configures; managers review | PASS | B04/B05; separate ordinary/wrong-room-manager and 4 scoped manager/admin identities |
| Lists/counts/availability/search/draft/category/approve/bulk authorized | PASS | Access-boundary compares stored state after denied requests; no PII/count leakage or Category/Ticket. Bulk contract checks each selected ID; browser all-filtered 12 spans 2 pages. |
| Managed field deletion/full PUT omission/type/deactivation/metadata/copy protection | PASS | B06–B09/B12 and policy 6; ordinary fields editable; actual manager settings UI has no delete/reorder and disabled protected edits |
| Verified /me identity/no personal-number-name ownership/ingest-only denied | PASS | F01–F11 claims/time/signature/scope/account/revocation and whitelist; filtering before counts/pages across 2 environment stores |
| Explicit manual binding/scope/revoke; target repair state | PASS | 3 manual-binding tests verify signed bind, stale/unauthorized denial, access disappearance after revoke and NEEDS_REPAIR |
| Duplicate/concurrent ingest/same ID altered body | PASS | C07/C11/C12: one immutable receipt, conflict for altered body, other-client denial |
| Actual lost response after committed intake and approval | PASS | 2 response-loss tests: native HTTP relay receives completed upstream 201/200, destroys downstream socket; recovery/retry retains one Intake/Directory and Ticket/number/Link |
| Reroute races ingest/approve; credential rotation/name change/legacy replay | PASS | D03/D04 route fence, C08 and C10 global idempotency/compatibility |
| Mid-approval transaction rollback | PASS | E06/E09 injected after shared Ticket creation before link/intake update; Ticket/sequence/Directory/link/intake/audit compared. Not replaced with route-failure evidence. |
| Actual process interruption/restart | PASS | Owned child killed after uncommitted route/intake writes; restarted API reads coherent old state then retry commits. No shared service killed; not machine power loss. |
| Search/sort/filter/page/count/category/pin/multiple/all-filtered | PASS | Search beyond page 1, oldest sort, 7+5 pages, HIGH 0/LOW 7, pin/category persistence, all 12 mutation and selection reset; server isolates Ticket boards |
| Loading/errors/retry/conflict/offline/revoked access | PASS | True offline/reconnect and actual revocation/reroute in browser; stale API writers conflict; production hooks clear cached rows/counts on 401/403/404 and reject malformed success envelopes |
| RTL/light/dark/documented viewports/buttons/forms | PASS | 20 paired OPEN/INTAKE captures at 1208×588,1366×768,1440×900,768×1024,390×844. Phone/LOW and desktop bounds asserted; loaded reviews/actions retained. Viewport is not zoom. |
| Manual creation/update/history/numbering/required/close/reopen/assign/transfer | PASS | Integrated phase 4/5/8/reopen/multi-db plus corrected 16-case customer suite; actual UI edit/reload and close/history/SMTP |
| Existing/new migrations/indexes/validators/dry-run/rerun/data retention | PASS | IT-Zi migration 2 plus topology cases and legacy migration 9: real old topology/apply and no-write dry-run, not only new provisioning |
| Previous 3 frontend failures/architecture exceptions/full build | PASS at identified snapshots | Frontend report explains each original cause, harness corrections, preview marker and exact Date.now allowlist review; later SLA test bytes separately identified |
| Real external Windows IT-Zi/organizational IdP/SMTP | NOT TESTED | Local signed identities, Node integration example/fake client and local SMTP capture exercised; external deployments separate |
| Native browser zoom/machine power loss/production capacity | NOT TESTED | No local viewport/injected failure/fixture timing is presented as proof |

## Failure accounting and visual inspection

The first integrated run's only failure was a timeout locating a customer-email detail input. The [failure DOM](../artifacts/itzi-revalidation-20261026/runs/2026-10-26T21-13-52-933Z-8ac509/browser-first-failure.txt) and screenshot show the correct five-field form. The [existing field-scope contract](detail-field-scope-20261026.md) deliberately excludes email, including legacy layout references. No product field was restored to satisfy a stale assertion.

The repaired test asserts email-control absence, edits customer name through UI and reloads, rejects invalid optional email via actual API without version change, accepts valid API email, then closes via UI and checks actual local SMTP recipient. Invalid draft, publish-and-close, double click, history/dashboard and transaction checks remain. Its 16/16 rerun proves these paths; it makes no claim of an email UI editor.

The latest IT-Zi browser recorded 662 actual API responses, zero page exceptions and zero unexpected API5xx. Six retained console errors are 2 intentional offline requests, 2 permission 403 responses after membership revocation, 1 expected old-room 404 after reroute and 1 injected-save 500. Twenty-three failed requests comprise 21 navigation/effect cancellations (ERR_ABORTED) and 2 explicit offline failures. These are not hidden or described as an empty console. All 12 scenarios completed and cleaned up.

QA visually inspected loaded review values, mobile light rows, protected settings and actual failed-save displays. No loading spinner substitutes for a completed form. Latest captures:

- [Saved target in fresh session while external disabled](../artifacts/itzi-revalidation-20261026/runs/2026-10-26T21-19-03-768Z-172267/admin-relogin-external-disabled.png)
- [Loaded review](../artifacts/itzi-revalidation-20261026/runs/2026-10-26T21-19-03-768Z-172267/review-loaded-fields.png)
- [Mobile light list](../artifacts/itzi-revalidation-20261026/runs/2026-10-26T21-19-03-768Z-172267/intake-light-390x844.png)
- [Failed save](../artifacts/itzi-revalidation-20261026/runs/2026-10-26T21-19-03-768Z-172267/destination-save-failure.png) and [successful retry](../artifacts/itzi-revalidation-20261026/runs/2026-10-26T21-19-03-768Z-172267/destination-save-retry.png)
- [Terminal states in fresh session](../artifacts/itzi-revalidation-20261026/runs/2026-10-26T21-19-03-768Z-172267/terminal-state-relogin.png)

## QA-owned changes

- e2e/itzi/sourceSnapshot.cjs: dirty-source hashes.
- e2e/itzi/run-isolated.cjs: artifact root and before/after source association; ownership guards retained.
- e2e/itzi/run-browser.cjs: real re-login/reload, external-disabled admin, terminal persistence, failed-save UI and explicit request/console evidence.
- tamar-server/tests/itzi-response-loss.integration.test.cjs: committed-response loss/replay 2.
- tamar-server/tests/itzi-access-boundaries.integration.test.cjs: scoped API/bulk authorization 1.
- e2e/customer-email-notifications/browser.cjs: current field contract plus actual UI-edit/API-email/SMTP regression.
- This report and artifact-only compare-run-source.cjs/source comparison.

Backend-owned itzi-revalidation.integration.test.cjs, frontend fixes and coordinator OpenAPI edits are listed in their reports. QA made no product-source edits. Original evidence and existing checkout changes remain preserved; isolated cleanup targets only each owned test process.

The coordinator's [24-file revalidation inventory](../artifacts/itzi-revalidation-20261026/revalidation-files.json) identifies ownership and hashes, and the [final source manifest](../artifacts/itzi-revalidation-20261026/final-source-sha256.json) preserves the broader dirty checkout. All 6 final owned Mongo PIDs were absent in the [read-only cleanup check](../artifacts/itzi-revalidation-20261026/final-owned-process-check.json). Shutdown EOF/ECONNRESET is retained in raw logs; it is not confused with a running database. No normal process was stopped by isolated QA.



