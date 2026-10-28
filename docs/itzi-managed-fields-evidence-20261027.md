# IT-Zi managed fields — focused QA, 2026-10-27

The requested four existing managed fields are visible and optional in manual creation, empty saved details and editing. Actual browser edits persist under their existing field IDs. Values reviewed in IT-Zi reach the approved ordinary Ticket, while the original payload and diagnostic records remain unchanged. This report covers isolated verification. The completed normal-instance repair, exact saved destination, Chrome light/dark screenshots and two persisted manual Tickets are documented in the [normal-instance report](itzi-fields-live-20261027.md).

Final coordinator recheck: concurrent priority-rendering changes were preserved. The combined checkout passed **72/72 frontend tests**, a fresh **frontend build**, and **3/3 real browser cases** in run `2026-10-27T07-37-48-436Z-1664b2`. Its unchanged source digest is `8728836be62d3cf528cf6266980cefeb94fa8870e099ed577b594883b9db6946`; server sources still match the 35-case run below. See [final verification](../artifacts/itzi-fields-20261027/final-verification.json). Earlier hashes and execution details below are retained as historical evidence, not presented as the latest full-checkout hash.

## Executed checks

| Check | Actual result | Evidence |
|---|---|---|
| New HTTP/database/real-CLI cases | **4/4 PASS**, 0 skipped, 34.95 s | [First integration log](../artifacts/itzi-fields-20261027/fields-integration-first.log) |
| Relevant integrated regression: 22 existing IT-Zi acceptance + 4 new integration + 9 managed-field/CLI policy cases | **35/35 PASS**, 0 skipped, 136.44 s | [Final integration log](../artifacts/itzi-fields-20261027/fields-integrated-final.log); run `2026-10-27T07-20-46-248Z-04f3a2` |
| Real browser: empty manual create/details/edit/reload; populated manual create/edit/reload; intake review/approval/linked Ticket | **3/3 PASS**, 28.27 s including runner | [Final browser log](../artifacts/itzi-fields-20261027/fields-browser-verified.log), [report](../artifacts/itzi-fields-20261027/runs/2026-10-27T07-25-56-558Z-c61362/fields-browser-report.json) |
| Frontend field/layout/form/draft/settings focused tests | **69/69 PASS** | [Frontend log](../artifacts/itzi-fields-20261027/frontend-focused-final.log), [frontend report](../artifacts/itzi-fields-20261027/frontend-evidence.md) |
| Production frontend build | **PASS**, 302 modules, 32.60 s | [Build log](../artifacts/itzi-fields-20261027/frontend-build.log); existing chunk-size advisory retained |

These are focused follow-up tests. No complete project suite, fresh dark/mobile matrix, organizational IdP or real IT-Zi Windows client run is claimed. The earlier broad revalidation remains separately documented in [its report](itzi-revalidation-evidence.md).

## Requirements and assertions

| Requirement | Result | What was actually checked |
|---|---|---|
| Exactly four existing definitions, optional and visible | PASS | HTTP settings return all four source-key bindings with active/visible/new/details flags true, required false and cannotDelete true; no duplicated IDs on repeated provisioning. |
| Manual creation with omitted or explicitly empty values | PASS | Two actual HTTP creates succeed. Browser independently creates with four empty optional controls; existing required-field counter remains 5/5. |
| Empty managed fields remain visible in saved details and editing | PASS | Each existing field ID has a real rendered detail card with an empty marker and an editable blank control; page reload repeats the checks. |
| Manual values retain the existing field IDs | PASS | Browser POST payload, persisted API DTO and rendered details agree. Editing changes hostname and clears summary; reload shows the new value and empty summary under those same IDs. |
| Review values flow to the approved ordinary Ticket | PASS | All four fields changed through the real review UI, saved, reloaded, approved and opened through the linked Ticket. Each persisted Ticket field value equals the reviewed value. |
| Original payload and diagnostic records are immutable | PASS | Direct Mongo comparison before draft editing and after approval/ordinary Ticket editing: rawPayload, rawPayload.diagnostics, payloadFingerprint and managedBindings unchanged. Review values stay separate. |
| Deletion remains forbidden even to scoped super | PASS | Actual full settings PUT attempts by manager and scoped super both return 403 ITZI_FIELD_DELETE_FORBIDDEN; settings version and definitions remain unchanged. Existing policy regressions also cover metadata/type/layout/copy protection. |
| Existing-room repair is narrow and repeatable | PASS | Actual operator CLI dry-run, apply and repeat, against an owned replica; wrong-role service call returns 403 and stale expected version returns 409. Only four false/missing showInNewInquiry flags become true, with one settings version increment. |
| IDs/bindings/custom labels/order/layouts/ordinary fields survive repair | PASS | Fixture reverses field order, gives existing custom labels, includes an unrelated hidden ordinary field and one missing flag. Exact before/after settings-value comparison permits only the four flags to differ. |
| Repair never moves intake or rewrites inquiries | PASS | Complete Intake, Ticket and routing documents are equal before and after dry-run/apply/repeat. Repeated apply reports changed:false/applied:false and does not increment settings version. |
| Existing approval/routing/authentication/identity behavior | PASS | The 22 existing acceptance cases rerun against the changed implementation, including source/LOW separation, atomic approval rollback, races/idempotency, managed protection and verified-person isolation. |
| Room-specific drafts/settings and historical field values | PASS — focused frontend tests | Real draft autosaver and production form/detail component tests cover room A→B→A, stable field IDs, old-room late responses and versioned editing; details in frontend report. |
| Normal existing room and normal Chrome | Coordinator-owned | This QA agent did not read or write the normal database, control its browser or restart its services. Its real repair is recorded separately in the normal-room artifacts. |

Useful machine-readable proof:

- [Existing-room CLI repair and full before/after settings](../artifacts/itzi-fields-20261027/runs/2026-10-27T07-20-46-248Z-04f3a2/existing-managed-display-repair.json)
- [API approval round trip and unchanged raw payload](../artifacts/itzi-fields-20261027/runs/2026-10-27T07-20-46-248Z-04f3a2/managed-fields-approval-roundtrip.json)
- [Actual browser empty manual creation](../artifacts/itzi-fields-20261027/runs/2026-10-27T07-25-56-558Z-c61362/manual-empty-roundtrip.json)
- [Actual browser populated create/edit persistence](../artifacts/itzi-fields-20261027/runs/2026-10-27T07-25-56-558Z-c61362/manual-populated-roundtrip.json)
- [Browser review, approved Ticket and source equality](../artifacts/itzi-fields-20261027/runs/2026-10-27T07-25-56-558Z-c61362/review-approval-source-proof.json)

## Actual browser and visual evidence

The final run used Edge, the real Vite application, Express HTTP routes and a fresh owned Mongo replica. No business API responses were mocked. Only the repository's existing static local fonts replaced remote font downloads. Synthetic signed authentication used the normal application bridge.

The browser recorded **111 API responses: 107 HTTP200 and 4 HTTP201**, with **zero page exceptions**. Four failed requests are recorded as ERR_ABORTED during navigation/effect cleanup: two number reservations, one availability fetch and one intake fetch. No failed business response was hidden. The existing duplicate-customer native confirmation was accepted explicitly and recorded before the second manual create.

QA visually inspected the final captures. The focused detail images show all four values without a toast covering the last field; the toast was closed using its real close button. These captures are at a 1440×1000 viewport in light theme; the element screenshots are the live managed-field section, not edited images.

- [Empty manual controls](../artifacts/itzi-fields-20261027/runs/2026-10-27T07-25-56-558Z-c61362/manual-create-empty.png)
- [All four empty detail cards](../artifacts/itzi-fields-20261027/runs/2026-10-27T07-25-56-558Z-c61362/manual-details-empty-all-four.png)
- [Editable empty controls](../artifacts/itzi-fields-20261027/runs/2026-10-27T07-25-56-558Z-c61362/manual-edit-empty.png)
- [Populated manual creation](../artifacts/itzi-fields-20261027/runs/2026-10-27T07-25-56-558Z-c61362/manual-create-populated.png)
- [Edited ordinary Ticket after reload](../artifacts/itzi-fields-20261027/runs/2026-10-27T07-25-56-558Z-c61362/manual-edited-reloaded.png)
- [All four reviewed values in the approved Ticket](../artifacts/itzi-fields-20261027/runs/2026-10-27T07-25-56-558Z-c61362/approved-ticket-all-four-values.png)

The first browser attempt timed out waiting for external page resources before scenarios started. The harness then used local fonts and DOMContentLoaded. The next run passed empty creation and intake approval, but its populated-create test had no POST because Playwright automatically dismissed the existing duplicate-customer confirmation. The harness was corrected to accept only that known confirmation. Those unsuccessful logs remain as fields-browser-first.log and fields-browser-final.log; no product workaround was introduced. Subsequent three-case runs all passed. Further screenshot-only harness refinements were followed by the final complete three-case run above.

## Source association and reproduction

Every owned run retains source-before.json, source-after.json, command.json, result.json, ownership.json, mongo.log and shutdown.json. The [source comparison](../artifacts/itzi-fields-20261027/source-comparison.json) reports exact differences and scope definitions.

- The final browser's full source digest is **2d17514ee78f6995c651f2f2b84b97913296d85e41784cafb2b42113d862d0d8**, with sourceUnchanged:true.
- All 480 application-source files were unchanged across the focused runs: **5c27c7e48bd89401a4c3e32fac97fe6c558d9d640e36d16659c70d905e807090**.
- The 35-case integrated run reports sourceUnchanged:false solely because run-fields-browser.cjs was being repaired in parallel. That file is not executed by the integrated server command. Its 373-file backend/integration scope was unchanged: **8679e6260f0e533bbc5ab90948ad0226652f7409350a16472fed658d41738a32**. The full result was not rewritten to hide this difference.
- The frontend owner's 339-file before/after digest is **7ebfbc06bca81d7061e5f7e853a0f4af3a97ca8ac45e1deca7d46704ed9e71b7**, unchanged during its 69-test/build runs.

Run from the repository root in PowerShell:

```powershell
$env:TAMAR_ITZI_ARTIFACT_ROOT='artifacts/itzi-fields-20261027'
node e2e/itzi/run-isolated.cjs -- --test --test-concurrency=1 tamar-server/tests/itzi-managed-fields-visibility.integration.test.cjs tamar-server/tests/itzi-acceptance.integration.test.cjs tamar-server/tests/itzi-managed-fields.unit.test.cjs
node e2e/itzi/run-isolated.cjs -- e2e/itzi/run-fields-browser.cjs
```

The repair CLI is invoked by the integration test in a separate process with an explicit owned-replica URI and exact synthetic actor/environment/room IDs. Apply requires the confirmation flag and expected settings version; dry-run is the default. No normal URI is discovered from .env.

QA changed only the new test file, the new focused browser harness, this report and artifact-only comparison/cleanup evidence. No dependency, lockfile, normal data or product source was modified by QA. [Owned process cleanup](../artifacts/itzi-fields-20261027/owned-process-cleanup.json) records the completed test Mongo processes; retained databases are synthetic evidence.
