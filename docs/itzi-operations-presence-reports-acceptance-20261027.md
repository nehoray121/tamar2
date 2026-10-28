# Tamar Operations activity and HTML reports — local acceptance

Finalized: 2026-10-27T20:24:33.083Z. Local feature acceptance is complete; this is not a production release declaration. Tests ran on immutable isolated candidates, with a separately verified final routing-invalidation correction from the parallel Dashboard work. All candidate source hashes were unchanged during execution.

## Decision by boundary

| Boundary | Current status | Basis / remaining work |
| --- | --- | --- |
| Tamar feature E2E in a real browser, HTTP server and owned Mongo replica | **PASS** for the exercised feature scenarios | Primary browser run 11/11; no page errors; light/dark/RTL/narrow viewport, reports, presence, approval, close/reopen, stale/recovery behavior |
| Professional Operations API with a synthetic client | **PASS** | Real HTTP/Mongo plus signed synthetic identities; focused report/activity/migration checks below |
| Final full frontend suite/build | **PASS** | Validation candidate: 774 PASS / 0 FAIL / 0 SKIP; build exit 0; source hashes unchanged |
| Genuine Node 20.11.1 complete designated unit/runtime command | **PASS** | Final attempt 05: 650 PASS / 0 FAIL / 0 SKIP, exit 0, source unchanged; earlier validation fixture issues are resolved |
| Selected server regressions and final affected routes | **PASS** | 182 PASS / 0 FAIL / 0 SKIP on attempt 02; 30 PASS / 0 FAIL / 0 SKIP on final attempt 05 after the routing event correction; source unchanged in both |
| Real Operations application | **BLOCKED** | Source/repository unavailable; a reference CLI and HTTP simulation are not the real application |
| Organizational IdP and production configuration | **BLOCKED / NOT RUN** | No live provider login, professional claim issuance, token revocation feed or production deployment tested |
| Ordinary-instance preservation, final before/after comparison | **PASS** | Same running backend PID/source fingerprint, identical scoped data hashes, 33 unbound inquiries, zero clients, known external routes still `503 ITZI_DISABLED` |
| Full project server suite | **NOT RUN for this extension** | Prior local acceptance is a baseline; this extension runs selected server regressions, full frontend and the designated full Node 20 command, not a fresh all-project server-suite run |

This acceptance establishes working Tamar features and a tested simulated-client contract. It does **not** establish end-to-end organizational readiness, complete historical ownership, or all-project green status.

## Candidate identity and evidence integrity

- HEAD: `c37bff2b2009f224706e5dee3ceafa991467a5f6`; branch: `codex/tamar-hebrew-env-db-names-e2e`. The candidate includes local changes, so HEAD alone does not identify the tested source.
- Product candidate: `C:\Users\nehor\AppData\Local\Temp\tamar-operations-acceptance-2026-10-27T19-55-55-588Z`.
- Product source digest: **`a68eccda3a1f2f27f8ec9b92f82fd78b60aac149af01cd864291efa410639a22`**. [Manifest](../artifacts/itzi-operations-presence-reports-20261027/attempt-02/candidate.json), [initial Git state](../artifacts/itzi-operations-presence-reports-20261027/attempt-02/candidate-git-status-before.txt), [server regression command](../artifacts/itzi-operations-presence-reports-20261027/attempt-02/operations-command.json).
- Validation candidate: same path with suffix `-validation`; digest **`c9ebfe315566d630b6f9af8ddb2cc3c52a4a06d5f15a69100d5873d2994399e1`**. [Manifest](../artifacts/itzi-operations-presence-reports-20261027/attempt-03/candidate.json) states `productSourceIdenticalTo` the product digest, `copyVerified:true`, `secretsCopied:false`. Dependencies are pinned to the original isolated candidate, not the moving checkout.
- Exactly two validation-only amendments distinguish attempt 03: `tamar-server/scripts/verify-architecture.js` caches directory traversal, and `tamar-front/tests/settings-dashboard-ui.v1.test.cjs` adds the missing `ExcelButton` component import and CSS loader stub. Product files are unchanged. The Node 20 runtime timeout was not increased to disguise the slow checker; directory caching allowed completion in about 74 seconds.
- Runtime: Node **24.21.0**, npm **11.19.0** for ordinary checks; genuine **Node 20.11.1** for the dedicated compatibility command. Mongo runtime manifests, commands, logs, before/after hashes and shutdown records are retained per isolated run.
- Intermediate Node 20 validation candidate: same path with suffix `-validation-fixture`; digest **`36bb57d16fad7445a7f102a5efede8e9158989fa58e7483385be092c0d9b8f57`**. [Attempt 04 manifest](../artifacts/itzi-operations-presence-reports-20261027/attempt-04/candidate.json) adds only the Dashboard-export test fixture correction (`pipeline.find($facet)` instead of a fixed pipeline index) to attempt 03. Product source is identical through attempts 02 → 03 → 04; assertions remain intact. [Node 20 attempt 04 result](../artifacts/itzi-operations-presence-reports-20261027/attempt-04/node20-result.json) records unchanged before/after digest.

Final integrated feature candidate: **`300b6deb0aa023544e9ba14d2d26786de99022dbc0e0b025c31178e520a499e1`**, path `C:\Users\nehor\AppData\Local\Temp\tamar-operations-acceptance-2026-10-27T19-55-55-588Z-validation-fixture-realtime`. [Final manifest](../artifacts/itzi-operations-presence-reports-20261027/attempt-05/candidate.json), [final verification](../artifacts/itzi-operations-presence-reports-20261027/final-verification.json). Compared with attempts 02–04, the only product change is four lines in `ItziService.js`: routing invalidations carry system/sub-environment IDs, and old-room invalidations retain the old sub-environment. The new regression verifies authorized audience routing and absence of private payload. All other product files remain byte-identical. Frontend suite/build evidence therefore still applies unchanged. The final affected HTTP/Mongo suites and full Node 20 command were rerun. 49 feature product files match the live checkout; pinned isolated dependency trees retain their original hashes.

The browser runs occurred in the main checkout and record `sourceUnchanged:false` because unrelated Dashboard source and test files changed concurrently. This is explicitly retained in their result files, not hidden. A read-only hash cross-check against the primary browser `source-before.json` found **39 matching IT-Zi/Operations product/script files and zero differences** against the frozen product candidate. The broader frozen validation records remain the evidence for final-candidate checks; the browser runs are feature evidence, not proof of a globally immutable checkout.

## Completed runs

| Run / command | Result | Evidence |
| --- | --- | --- |
| Primary real-browser feature run | **11 PASS, 0 FAIL**, exit 0, no page errors; Chromium 156.0.4314.42, `http://127.0.0.1:54046` | [Browser report](../artifacts/itzi-operations-20261027/runs/2026-10-27T19-53-41-929Z-76653d/operations-browser-report.json), [run result](../artifacts/itzi-operations-20261027/runs/2026-10-27T19-53-41-929Z-76653d/result.json) |
| Supplementary browser screenshots/run | **11 PASS, 0 FAIL**, exit 0, no page errors; `http://127.0.0.1:59853` | [Browser report](../artifacts/itzi-operations-20261027/runs/2026-10-27T19-56-53-145Z-01288f/operations-browser-report.json), [result](../artifacts/itzi-operations-20261027/runs/2026-10-27T19-56-53-145Z-01288f/result.json) |
| Report service + content, owned Mongo | **9 PASS, 0 FAIL, 0 SKIP**, exit 0 | [Log](../artifacts/operations-reports-20261027/runs/2026-10-27T19-38-37-462Z-2aa1f1/test.log), [result](../artifacts/operations-reports-20261027/runs/2026-10-27T19-38-37-462Z-2aa1f1/result.json) |
| Activity service/HTTP scenarios | **9 PASS, 0 FAIL, 0 SKIP**, exit 0 | [Log](../artifacts/operations-activity-20261027/runs/2026-10-27T19-40-37-343Z-8f6f79/test.log) |
| Follow-up activity HTTP + identity-authority change/removal | **2 PASS, 0 FAIL, 0 SKIP**, source unchanged | [Log](../artifacts/operations-activity-20261027/runs/2026-10-27T19-52-37-324Z-33b73b/test.log), [result](../artifacts/operations-activity-20261027/runs/2026-10-27T19-52-37-324Z-33b73b/result.json) |
| HTTP upload/presence/authorization + additive migration | **3 PASS, 0 FAIL, 0 SKIP**, exit 0 | [Log](../artifacts/itzi-operations-presence-reports-20261027/runs/2026-10-27T19-37-08-565Z-94d925/test.log), [HTTP/database evidence](../artifacts/itzi-operations-presence-reports-20261027/runs/2026-10-27T19-37-08-565Z-94d925/operations-http-evidence.json) |
| Background expiry emits authorized socket invalidation without polling | **1 PASS, 0 FAIL, 0 SKIP**, source unchanged | [Log](../artifacts/itzi-operations-presence-reports-20261027/runs/2026-10-27T19-54-32-037Z-168db9/test.log), [result](../artifacts/itzi-operations-presence-reports-20261027/runs/2026-10-27T19-54-32-037Z-168db9/result.json) |
| Frozen attempt 02 selected server regressions | **182 PASS, 0 FAIL, 0 SKIP**, exit 0, 28 periodic source checks unchanged | [Result](../artifacts/itzi-operations-presence-reports-20261027/attempt-02/operations-result.json), [full log](../artifacts/itzi-operations-presence-reports-20261027/attempt-02/operations.log), [exact 30-suite command](../artifacts/itzi-operations-presence-reports-20261027/attempt-02/operations-command.json), [HTTP/Mongo evidence](../artifacts/itzi-operations-presence-reports-20261027/combined-server-run/operations-http-evidence.json) |
| Frozen attempt 03 `npm run test:front` | **774 PASS, 0 FAIL, 0 SKIP**, exit 0, source unchanged | [Result](../artifacts/itzi-operations-presence-reports-20261027/attempt-03/front-result.json), [log](../artifacts/itzi-operations-presence-reports-20261027/attempt-03/front.log), [command](../artifacts/itzi-operations-presence-reports-20261027/attempt-03/front-command.json) |
| Frozen attempt 03 `npm run build` | **PASS**, exit 0, source unchanged | [Result](../artifacts/itzi-operations-presence-reports-20261027/attempt-03/build-result.json), [log](../artifacts/itzi-operations-presence-reports-20261027/attempt-03/build.log), [command](../artifacts/itzi-operations-presence-reports-20261027/attempt-03/build-command.json) |
| Frozen attempt 03 `npm --prefix tamar-server run test:node20` — superseded diagnostic run | **647 PASS, 1 FAIL, 0 SKIP**, exit 1, source unchanged; resolved by attempt 04 | [Result](../artifacts/itzi-operations-presence-reports-20261027/attempt-03/node20-result.json), [log](../artifacts/itzi-operations-presence-reports-20261027/attempt-03/node20.log), [command](../artifacts/itzi-operations-presence-reports-20261027/attempt-03/node20-command.json) |
| Frozen attempt 04 `npm --prefix tamar-server run test:node20` — validation rerun | **648 PASS, 0 FAIL, 0 SKIP**, exit 0, 74.1 seconds, source unchanged | [Result](../artifacts/itzi-operations-presence-reports-20261027/attempt-04/node20-result.json), [log](../artifacts/itzi-operations-presence-reports-20261027/attempt-04/node20.log), [command](../artifacts/itzi-operations-presence-reports-20261027/attempt-04/node20-command.json) |
| Frozen attempt 05 affected routing/acceptance/board/Operations HTTP | **30 PASS, 0 FAIL, 0 SKIP**, exit 0, source unchanged | [Result](../artifacts/itzi-operations-presence-reports-20261027/attempt-05/realtime-result.json), [log](../artifacts/itzi-operations-presence-reports-20261027/attempt-05/realtime.log), [command](../artifacts/itzi-operations-presence-reports-20261027/attempt-05/realtime-command.json) |
| Frozen attempt 05 full designated Node 20 command | **650 PASS, 0 FAIL, 0 SKIP**, exit 0, source unchanged | [Result](../artifacts/itzi-operations-presence-reports-20261027/attempt-05/node20-result.json), [log](../artifacts/itzi-operations-presence-reports-20261027/attempt-05/node20.log), [command](../artifacts/itzi-operations-presence-reports-20261027/attempt-05/node20-command.json) |

Counts above are per run, not a sum of unique tests. Focused and final regression commands overlap intentionally. The final selected server command includes IT-Zi intake/OU/fields/binding/self-close/recovery, Operations, transfer, multi-database routing and notification-storage suites. It is not the complete server inventory. Build succeeds with the existing warning about chunks larger than 500 kB; this is a warning, not a test failure.

## Feature coverage matrix

| Requirement / boundary | Status | Concrete exercised evidence |
| --- | --- | --- |
| Unique professional opening count; two devices/tabs deduplicate by verified person | **PASS** | Activity service scenarios; primary browser O03 |
| Presence `VIEWING` / explicit `WORKING`; `WORKING` state wins across one person's sessions | **PASS** | Activity unit/integration coverage; browser O03 names/state popover |
| Poll/list/prefetch/heartbeat/report reads and Tamar opens do not increment view count | **PASS** | Activity and real HTTP checks; browser traffic/metadata assertions |
| Session UUID, monotonic sequence, exact retry, stale/conflicting command, terminal leave/expiry | **PASS** | Activity integration; reference-client tests preserve frozen command across restart and reject automatic resequencing |
| Active people count, last-session expiry, persistent cumulative count | **PASS** | Browser O07, activity expiry tests, autonomous socket-expiry run |
| Unknown/unmeasured versus real zero versus disconnected/stale display | **PASS** | Browser O01/O03b/O03c/O07; deliberate HTTP 500 must keep a stale marker instead of fabricate zero |
| Scoped batch metadata; names only on demand; no HTML in list or requester DTO | **PASS** | HTTP privacy assertions, browser O03/O08, metadata schema tests |
| Client scope and signed professional identity; requester cannot self-elevate | **PASS with synthetic identities** | Real HTTP 401/403 boundaries, body claim rejection, activity identity tests |
| Current/origin environment permissions, hierarchy disable, transfer and manual-binding revoke | **PASS** | Activity integration; report active-binding revoke; selected transfer regressions passed |
| Client/identity revoke, token expiry, identity-authority change/removal | **PASS locally** | Activity integration + follow-up authority tests; no live IdP introspection claim |
| Stable intake → normal inquiry identity and data continuity | **PASS** | Browser O04 and report/activity integration; no reset or copied report payload |
| Issue and treatment report slots; immutable external ID; parallel retries | **PASS** | Unique-index real Mongo tests; duplicate and changed-content/target/closure conflicts |
| Raw UTF-8 input, bounded original bytes, one gzip BinData, original hash/roundtrip | **PASS** | Real HTTP 413/415/error checks, report unit/Mongo tests and compression evidence below |
| Treatment report after close/reopen references the actual historical close | **PASS** | Browser O05/O06; late-report snapshot equality for Ticket, history, SLA, outbox, receipt/link and source |
| Sanitizer, sandbox, CSP, authenticated source/view, no remote resource loading | **PASS** | Malicious HTML tests; browser O02/O09; HTTP CSP/source assertions |
| Report preview preserves unsaved intake draft; escape/focus restoration | **PASS** | Browser O02/O09 |
| No badge or empty report section on an ordinary unlinked inquiry | **PASS** | Browser O08 and supplementary screenshot |
| RTL, light/dark, reduced motion, narrow viewer, stable row geometry | **PASS** | Browser O06/O07/O09 and screenshots below |
| Additive migration dry-run/apply/repeat, validators and TTL | **PASS in isolated Mongo** | HTTP migration evidence; selected regression migration checks passed |
| Normal-instance data and external-disable preservation after all work | **PASS** | Matching before/after scoped hashes and running source fingerprint; known external API calls still disabled |

`WORKING` remains self-reported treatment presence, not a Ticket status, assignment, lock or SLA transition. Real active presence is computed from authorization and expiry; Mongo TTL only cleans retained session records. The periodic worker was tested without client polling, so expiry does not depend solely on a future UI read.

## Screenshots: exact primary and supplementary evidence

Primary feature run `2026-10-27T19-53-41-929Z-76653d`:

- [Issue report preview, light RTL](../artifacts/itzi-operations-20261027/runs/2026-10-27T19-53-41-929Z-76653d/operations-issue-preview-light.png).
- [Presence names/state popover](../artifacts/itzi-operations-20261027/runs/2026-10-27T19-53-41-929Z-76653d/operations-presence-popover-light.png).
- [Disconnected/stale state](../artifacts/itzi-operations-20261027/runs/2026-10-27T19-53-41-929Z-76653d/operations-presence-disconnected.png).
- [Normal inquiry, light](../artifacts/itzi-operations-20261027/runs/2026-10-27T19-53-41-929Z-76653d/operations-inquiry-light.png).
- [Treatment report preview](../artifacts/itzi-operations-20261027/runs/2026-10-27T19-53-41-929Z-76653d/operations-treatment-preview.png).
- [Dark RTL with reduced motion](../artifacts/itzi-operations-20261027/runs/2026-10-27T19-53-41-929Z-76653d/operations-inquiry-dark-reduced-motion.png).
- [Historical treatment after reopen](../artifacts/itzi-operations-20261027/runs/2026-10-27T19-53-41-929Z-76653d/operations-old-treatment-after-reopen.png).
- [Measured zero live professionals](../artifacts/itzi-operations-20261027/runs/2026-10-27T19-53-41-929Z-76653d/operations-measured-zero.png).
- [Narrow dark report viewer](../artifacts/itzi-operations-20261027/runs/2026-10-27T19-53-41-929Z-76653d/operations-report-narrow-dark.png).

Supplementary run `2026-10-27T19-56-53-145Z-01288f` adds the two explicitly requested combined/absent-file views:

- [Both issue and treatment report links together](../artifacts/itzi-operations-20261027/runs/2026-10-27T19-56-53-145Z-01288f/operations-both-report-links-light.png).
- [Inquiry without report files](../artifacts/itzi-operations-20261027/runs/2026-10-27T19-56-53-145Z-01288f/operations-inquiry-without-files.png).

## Storage, compression and source preservation

One central management collection, `operationsReports`, owns the compressed canonical file and immutable metadata. Slot uniqueness is `(resourceId,kind)`; retry uniqueness is `(integrationClientId,externalReportId)`. Each resource can contain only `ISSUE_REPORT` and `TREATMENT_REPORT`. Direct atomic attach writes bytes and metadata together after fresh transactional authorization, so there is no staged file/reference race or temporary orphan to clean up. No second rendered/source copy is stored in a Ticket, raw payload, audit or list response.

Measured synthetic fixtures, not a universal compression promise:

| Fixture | Original bytes | gzip bytes | Integrity result |
| --- | ---: | ---: | --- |
| Hebrew service test | 8,000 | 140 | Exact byte-for-byte restoration; SHA-256 `2ede9cf0536b8d644bd3373bf79fa2ac07abdd7e3c6d2a09779b5fa1c0d61087` |
| HTTP HTML fixture | 15,146 | 218 | `sourceRoundTrip:true`; SHA-256 `ac9c70ab326707e7157c909c80d11f5409c531ae2ed2253fc929bf5ab44c508d` |

The second measurement is recorded in [HTTP evidence](../artifacts/itzi-operations-presence-reports-20261027/runs/2026-10-27T19-37-08-565Z-94d925/operations-http-evidence.json). Report tests verify no Ticket/version/updatedAt/source/history/SLA/outbox/close-receipt mutation for late uploads, including after reopen. A treatment report retains its actual history event/version and is labelled historical when that closure is no longer current.

The ordinary runtime's [before probe](../artifacts/itzi-operations-presence-reports-20261027/normal-before.json) and [after probe](../artifacts/itzi-operations-presence-reports-20261027/normal-after.json) identify backend `http://127.0.0.1:4000`, frontend `http://127.0.0.1:5173`, the same backend PID `13668` and compiled-source fingerprint `42c0f40fa4e0754baf14a2864533d6d7914d8e23ec7e5b4124b7bf4d7d5e1f50`. Scoped data snapshots/hashes match, including 33 inquiries without verified public binding, zero integration clients, and tested external requester routes returning `503 ITZI_DISABLED`. Environment `ראשית` still has no OU. The ordinary process continues its existing loaded source; disk changes are not claimed as deployed into that process. No normal-instance migration, automatic binding, OU assignment, target change or production deployment was performed.

## Scope, API contract, retry behavior and migration

External professional routes require both integration credential and signed person JWT. Activity requires client `professional:activity`; reports and professional target/closure metadata require `professional:reports`. The JWT needs `itzi:professional`, a trusted signed name and signed `itzi_environment_ids`. Existing clients gain no scopes automatically. Administration replaces the full scope list under `expectedVersion`; preserve other required scopes. `/me` remains requester-only and unchanged.

Presence commands preserve the latest exact body/sequence for retry; no automatic resequencing after 409. Report retries preserve UUID, bytes and closure version; changed files conflict rather than overwrite. Self-close continues its existing `expectedVersion` contract and is separate from treatment upload. The reference client keeps retry metadata without persisting tokens or another HTML copy; it supports foreground-aware heartbeat and an explicit new-session action after genuine reopening, not automatic conflict recovery.

Migration is additive and requires explicit target URI and confirmation: `tamar-server/scripts/migrate-itzi-operations.js`, `ITZI_OPERATIONS_MIGRATION_URI`, dry-run default, `--apply --confirm-additive-operations-schema` to apply. It adds three activity collections per environment and one management report collection; topology becomes 4 user collections / 7 management / 16 per environment. It does not seed fake views, infer ownership, move existing inquiries or fabricate report content. Only disposable owned test replicas were used for mutation scenarios.

## Changes and observed failures

Implemented product groups:

1. Shared professional authorization and presence: `OperationsAccessService.js`, `OperationsActivityService.js`, activity models/validators, `ExternalUserIdentityVerifier.js`, scopes/config.
2. Report persistence and safe rendering: `OperationsReport.js`, `OperationsReportService.js`, `operationsReportPolicy.js`, `operationsReportContent.js`; maintained pinned `xss@1.0.17` dependency/lock.
3. HTTP, lifecycle/realtime and schema: `ItziOperationsController.js`, `itziOperations.routes.js`, route index/bootstrap/server hooks, `OperationsRealtimePublisher.js`, topology/model-factory registration, `operationsMigration.js` and CLI.
4. Tamar UI: `features/itzi/operations/{OperationsActivity,OperationsReports}.jsx`, presentation/API/styles; intake review, inquiry row, ticket list and detail wiring.
5. Contract/client/tests: OpenAPI generator extension and generated JSON, [handoff](itzi-operations-presence-reports-handoff.md), existing requester handoff cross-link, `.env.operations.example`, reference professional client, browser runner and focused unit/HTTP/integration suites.

Do not attribute unrelated Dashboard product work or every dirty file in the checkout to this extension. The candidate manifest is the complete source inventory; the list above groups this extension's principal files and integration points.

Observed validation issues are retained rather than silently discarded:

- Browser verification found report links overlapping a field footer because the field retained full-height sizing. The shared form footer layout was corrected; the subsequent browser runs verified separated links, preserved draft/scroll state, both report types and the no-file layout.

- Initial report integration harness treated a direct external DTO as an internal envelope; corrected the fixture, then all four real-Mongo report scenarios passed. No permission/atomicity assertion was removed.
- Attempt 02 full frontend: 766 PASS / 8 FAIL, all caused by the Dashboard toolbar test's unreviewed/missing `ExcelButton` component import and CSS loader stub. The validation-only harness correction produced attempt 03 **774/774 PASS** on identical product source.
- Attempt 02 Node 20 command ended at the existing 180-second timeout. The architecture check repeatedly traversed directories; validation-only directory caching fixed the runtime bottleneck without increasing the deadline. Attempt 03 completed in about 74 seconds.
- Attempt 03 Node 20: `dashboard-export-details.unit.test.cjs` “analytics export enriches the same authorized facet without changing counts or leaking raw fields” failed with TypeError reading `items` at line 80. The Dashboard owner corrected the fixture to locate the `$facet` stage rather than assume its position; assertions were preserved. The new immutable attempt 04 rerun is **648/648 PASS**, with identical product source.
- Browser O03c intentionally injects HTTP 500 to test stale-state recovery; that recorded 500 is expected evidence, not an unhandled final defect. Both browser reports have empty `pageErrors`.

## Runnable reference client

The [professional reference client](../e2e/itzi/operations-professional-client.cjs) reads credentials only from environment variables and persists frozen retry metadata. Configure `TAMAR_OPERATIONS_URL`, `ITZI_CREDENTIAL`, `ITZI_PROFESSIONAL_TOKEN`, `ITZI_TARGET_TYPE`, `ITZI_TARGET_ID`, and `ITZI_CLIENT_STATE_FILE` for a dedicated test target. Examples without secrets:

```powershell
node e2e/itzi/operations-professional-client.cjs open
node e2e/itzi/operations-professional-client.cjs working
node e2e/itzi/operations-professional-client.cjs heartbeat
node e2e/itzi/operations-professional-client.cjs report ISSUE_REPORT synthetic-issue.html
node e2e/itzi/operations-professional-client.cjs detail
# Use the actual latestClosureVersion returned for an already closed inquiry:
node e2e/itzi/operations-professional-client.cjs report TREATMENT_REPORT synthetic-treatment.html --closure-version 7
node e2e/itzi/operations-professional-client.cjs leave
```

`7` is illustrative, not a version to guess. For lost responses use `retry-presence` or `retry-report ISSUE_REPORT` with the same state file. Do not replace the pending body/sequence/UUID after a 409. In an application, use `startHeartbeats({isVisible})`, and leave on explicit navigation; the CLI commands alone do not constitute a complete Operations UI integration. See the handoff for full contract and activation/migration instructions.

## Organizational limitations and remaining checklist

- **Actual Operations: BLOCKED.** Its code was unavailable. Client UI visibility lifecycle, explicit treatment mode and real upload/retry integration remain unverified there; a runnable example and synthetic HTTP client are not substitutes.
- **Organizational identity: BLOCKED.** Tested JWTs were signed by synthetic test keys. No real organization login, professional authorization issuance, JWKS lifecycle or provider revocation integration was exercised. Signed authorization claims remain effective until JWT expiry unless Tamar independently revokes the client/person, disables/deletes the linked local identity, changes/removes trust configuration, or rejects current hierarchy/binding access. There is **no live provider introspection** that immediately observes every upstream role revocation.
- **Historical ownership: NOT MIGRATED.** The before probe's 33 unbound inquiries are a deliberate exposure gap; no personal-number matching was used to link them.
- **Message delivery: NOT RUN.** Tests prove notification intent/source preservation and absence of duplicate lifecycle writes, not actual SMTP delivery to recipients.
- **Production: NOT RUN.** No production deployment, ordinary-instance scope grant, external-enable toggle or organization trust setup was performed.
- **No final test failure or skip remains in the reported runs.** This feature acceptance uses selected server suites, the complete designated Node 20 suite, the full frontend suite/build and real browser checks. It is not a fresh complete all-project server-suite run. Broader unrelated Dashboard changes were validated by their owner and are not claimed as part of this frozen feature candidate.
