# IT-Zi frontend revalidation — 2026-10-26

## Coordinator closeout after the concurrent SLA test update

The final bounded full frontend execution passed **735/735**, zero failed/skipped, in **35.43 seconds**: [closeout log](../artifacts/itzi-revalidation-20261026/frontend-closeout-full.log). Command: `node scripts/run-tests.cjs` from `tamar-front`; exit 0. [Before](../artifacts/itzi-revalidation-20261026/frontend-source-closeout-before.json) and [after](../artifacts/itzi-revalidation-20261026/frontend-source-closeout-after.json) have the identical 337-file digest `fc9b11a273716f606471c41824b43ece89829cabafcc72319020873f594223d2`. This includes the later SLA test bytes previously marked untested below. No file changed during this closeout run.

The corresponding product source is identical to the successful latest **302-module** build, [13.14-second build log](../artifacts/itzi-revalidation-20261026/frontend-latest-concurrent-build.log). Only the concurrently updated SLA test changed during that earlier build, and the full closeout suite now covers it. The historical sequence below remains intact; its 733-case counts are separate earlier runs, not the final total.

## Earlier audit and concurrent-edit sequence

The frozen frontend revision identified below passed **733/733 tests**, with zero failures or skips, and its production build passed with **302 modules**. Subsequent concurrent SLA edits changed the source; the follow-up section at the end records their separate validation and unresolved test synchronization. The old 733/733 result is not attributed to those later bytes. The existing Vite warning about chunks larger than 500 kB remains. This report covers frontend source, automated component/state/API tests and the build; it does not substitute for the coordinator's normal development-instance evidence or QA's isolated browser/database runs.

## Tested source and commands

The frontend source, test harnesses, build inputs and architecture verifier have the same SHA-256 manifest digest before and after the final runs:

`b448584cc828aa4f486d604af49aae922d31ade73b10dd44c03d003c9d87ac99` — 337 files.

The manifest excludes credentials and runtime `.env` files. See [before](../artifacts/itzi-revalidation-20261026/frontend-source-final-before.json) and [after](../artifacts/itzi-revalidation-20261026/frontend-source-final-after.json). The coordinator records the broader backend/browser source separately. This IT-Zi audit made no further frontend product or test edits after these runs; source changes made by concurrent work are recorded separately below.

Commands below run from `tamar-front`, except the architecture check and snapshot script, which run from the repository root. Log redirection does not change the child exit code; both final full-suite and build processes exited 0.

| Command | Actual result | Evidence |
|---|---|---|
| `node scripts/run-tests.cjs` | PASS 733/733; 0 skipped; 35.55 s | [Final full suite](../artifacts/itzi-revalidation-20261026/frontend-delivery-full.log) |
| `npm run build` | PASS; 302 modules; 10.78 s; existing chunk-size warning | [Final build](../artifacts/itzi-revalidation-20261026/frontend-delivery-build.log) |
| `node --test src/features/itzi/__tests__/boardFailureState.test.js src/features/itzi/__tests__/availability.test.js src/features/tickets/boards/__tests__/runtimeIntegration.test.js` | PASS 37/37 | [Failure-state checks](../artifacts/itzi-revalidation-20261026/frontend-error-states.log) |
| `node --test src/features/tickets/notifications/__tests__/customerNotifications.test.js src/features/inquiries/__tests__/inquirySystemControls.test.js src/features/inquiries/__tests__/inquiryNavigation.test.js` | PASS 26/26 | [Current email/system-field contract](../artifacts/itzi-revalidation-20261026/customer-email-current-contract.log) |
| `node scripts/verify-real-data-integration.cjs` | PASS before changes and after audit; also executed by the final full suite | [Initial](../artifacts/itzi-revalidation-20261026/architecture-before.log), [audit](../artifacts/itzi-revalidation-20261026/architecture-final.log) |
| `node artifacts/itzi-revalidation-20261026/snapshot-frontend.cjs frontend-source-final-before.json` (and `frontend-source-final-after.json`) | Identical final digests | Manifests above |

Earlier runs remain available and are not presented as final: `frontend-full.log` had 731/732 because of the stale email expectation described below; `frontend-full-final.log` passed 732/732 before the additional cached-404 regression/fix. Their preceding build logs are not used to claim coverage of that later product change.

## Three previously reported failures, checked individually

| Previous failure | Proven cause and comparison | Current outcome |
|---|---|---|
| `realDataArchitecture`: hardcoded business-data marker in `LiveDisplayPreview.jsx` | The old baseline and delivery logs both identify this file. The previous delivery manifest hashes it as `228b01db14138ca25fd5242fb845fd50dc1713dfdd17755c606d4f3f1882b603` (3042 bytes). At this revalidation's start it already contained the explicit sample label `טלפון לדוגמה`; current hash is `1a57c67a043fe64255388aeb4a741f20dfe37b51e7b82df24c50bfc6adabcdf5` (2832 bytes), mtime `2026-10-26T20:50:59.984Z`. This intervening change was preserved; it is not claimed as a fix made during this audit. The static guard passed before any new edits. A preview test now checks the sample label while retaining the inert preview boundary. | PASS in final full suite; product file untouched by this audit. |
| `manualChatAndTableUi`: removal/keyboard reorder | Both the old baseline and current-before-fix reproduction fail at `react-dom/index.js` with `ReferenceError: process is not defined`. `InquiryLayoutBuilder → TableColumnMenu → PortalMenu → react-dom` was bundled inside a component-only VM which intentionally has no Node `process`. Externalizing `react-dom` alongside `react` uses its actual host runtime and keeps editor logic under test. This exposed a second stale assertion expecting a native `<option>`, although the current editor uses `TableColumnMenu`. The repaired test checks that the removed field is available through that menu and can be added back, retaining field identity and unrelated settings. | PASS; no editor behavior was changed to satisfy the old assertion. |
| `manualChatAndTableUi`: drag reorder | The same `react-dom` VM initialization error prevented the drag test from running. The shared harness correction lets the original complete-selection/underlying-field-identity assertions execute. | PASS. |

[Old baseline](../artifacts/itzi-20261026/baseline-front-tests.log) was 702/705. [Current pre-fix harness reproduction](../artifacts/itzi-revalidation-20261026/frontend-harness-before.log) was 5/7 with the same two `process` errors. The old [integrated 721/724 run](../artifacts/itzi-20261026/frontend-final-integrated.log) also emitted two new IT-Zi clock-count diagnostics, so its exact static-verifier failure was broader than the initial baseline. The subsequent [old guard rerun](../artifacts/itzi-20261026/real-data-final.log) reduced that failure to the preview marker after the explicit clock allowances. That sequence is preserved rather than calling every old failure identical.

The current full-suite run also discovered a separate stale customer-email assertion introduced by intervening checkout work. [The current field-scope contract](detail-field-scope-20261026.md) and its production source intentionally limit native details to five real system controls and omit `customerEmail`. The old notification test still expected automatic email insertion. Only that test was changed: it now verifies absence from defaults and independently retains the legacy email renderer's optional/LTR/validation checks using an explicit field fixture. Current product behavior, historical field data and SMTP code were preserved.

## Architecture allowlist audit

No verifier source or allowlist was edited during this revalidation. Comparing the current verifier to repository HEAD shows three new exact `Date.now()` count entries:

| File | Allowed count | Reviewed purpose |
|---|---:|---|
| `tamar-server/src/shared/auth/AccessTokenVerifier.js` | 1 | Reject a signed access token whose numeric `iat` lies in the future beyond the configured tolerance. It does not generate a user or Ticket identifier. |
| `tamar-server/src/modules/itzi/ExternalUserIdentityVerifier.js` | 1 | Enforce the same future-issued-at bound after verified issuer/audience/algorithm/claims checks for an external person token. Identity remains derived from verified issuer/subject. |
| `tamar-server/src/modules/itzi/ItziService.js` | 1 | Credential-scoped in-memory one-minute request-rate window and expired-window cleanup. Receipt timestamps, external request IDs and Ticket numbers do not use this value. |

Other observed allowlist changes relocate existing paths to `tamar-front/src`, `modules/users`, `modules/accessRequests`, `infrastructure/database/migrations` and `infrastructure/socket` after the existing project restructuring. Their numerical allowances were not broadened. No new browser-storage or `Math.random()` allowance was added for IT-Zi. The verifier still scans both production trees, rejects production fixture/mock imports and known sample markers, and requires exact lexical counts. This static guard is a useful constraint, not a substitute for authorization or persistence tests.

## Error-state fixes and evidence

| Scenario | Result and behavior |
|---|---|
| Server `404 NOT_FOUND` | PASS: mapped to an unavailable service-route message, separately from `ITZI_INTAKE_NOT_FOUND` and missing environment/room. No raw backend error text is exposed. The coordinator owns the proof of the normal instance's actual missing-route cause. |
| Scoped management/review denied | PASS: actual `ITZI_CONFIGURATION_FORBIDDEN` and `ITZI_REVIEW_FORBIDDEN` codes have clear safe messages. Availability `403` hides the unauthorized tab and does not display a general outage banner. |
| No destination / external intake disabled | PASS at API error-boundary level: `ITZI_NEEDS_CONFIGURATION` and `ITZI_DISABLED` have different messages. Valid unconfigured config and successful empty lists are retained as real successes. Browser/backend evidence separately covers external-disabled internal management. |
| Network failure or interrupted response body | PASS: surfaced as failure with retry; an `AbortError` remains cancellation. Unknown availability count is `null`, not zero. |
| HTTP 200 HTML or incomplete JSON success envelope | PASS: `API_INVALID_RESPONSE` is thrown with actual HTTP status retained. Vite fallback HTML cannot become `data: undefined` and then a fabricated empty list. |
| Availability loading, initial failure, explicit retry | PASS: loading/error keep count unknown; only a real successful response can supply zero. Successful retry replaces the error and count. One timer and scoped subscription remain active. |
| Room switch/logout while availability is pending | PASS: old requests abort and late responses cannot restore the previous room's count. Timers/subscriptions are disposed. |
| Cached Intake list followed by 401/403/404 | PASS: rows, categories, capabilities and counts clear; `loaded=false` produces a blocking authorization/API error with recovery. Previously a 404 could clear rows yet retain `loaded=true`, producing a stale view showing a zero total. This audit fixed that branch. |
| Background network refresh with last-known rows | PASS: existing shared stale-state behavior remains explicit. Failed refresh does not become a successful empty result. |

Availability errors use the existing shell theme and a retry button (`data-testid="itzi-availability-error"`). The admin configuration panel was owned and reviewed by the coordinator, not modified by this frontend audit.

## Files changed by this frontend audit

Product files, relative to `tamar-front/src`:

- `components/layout/AppShell.jsx`
- `features/itzi/hooks/useItziAvailability.js`
- `features/tickets/boards/api/boardApiErrors.js`
- `features/tickets/boards/api/authenticatedHttpClient.js`
- `features/tickets/boards/hooks/useTicketBoard.js`

Tests:

- `tamar-front/tests/manualChatAndTableUi.test.mjs`
- `tamar-front/src/features/tickets/boards/__tests__/ticketBoardsApi.test.js`
- `tamar-front/src/features/itzi/__tests__/availability.test.js` (new)
- `tamar-front/src/features/itzi/__tests__/boardFailureState.test.js` (new)
- `tamar-front/src/features/tickets/notifications/__tests__/customerNotifications.test.js`

Evidence helpers: this report and `artifacts/itzi-revalidation-20261026/snapshot-frontend.cjs`. Existing dirty files, LiveDisplayPreview, room/system-field contracts, normal development databases and normal server/browser processes were preserved by this frontend work.

## Subsequent concurrent SLA edits — separate evidence

After the frozen 733-test run, another task changed exactly two production files: `features/sla/SlaSettingsCard.jsx` and `features/sla/slaPresentation.js`. Their modification times were `2026-10-26T21:14:03Z`. The frontend manifest changed from `b448584c…` to `60cff339308c955c01de10fd7b94ec7778d2bbd72355eb216f7150162a4b8f0d`. [The complete hash/byte delta](../artifacts/itzi-revalidation-20261026/frontend-concurrent-sla-changes.json) records both original and replacement hashes. The IT-Zi product files were unchanged.

Current SLA code adds client duration validation and lets the activation-labelled button request a preview when no preview exists; the actual activation branch still requires a preview and explicit confirmation. New select-option durations start blank, so they must be filled before a preview request. This audit preserved these unrelated edits and did not alter SLA product or tests.

The follow-up command was:

`node --test src/features/sla/__tests__/sla-contracts.v1.test.js src/features/sla/__tests__/sla-settings-card.v2.test.cjs tests/settings-dashboard-ui.v1.test.cjs`

It produced **65/71 passed, 6 failed** against the then-current old assertions. [Log](../artifacts/itzi-revalidation-20261026/frontend-sla-followup-tests.log). The six exact failures and examined causes were:

| Test | Failure cause in that run |
|---|---|
| `manager gets rendered actions; editing and preview never activate; explicit confirmation submits exact version/token` | Expected activation-labelled button disabled before preview; current handler instead requests preview. |
| `date/select controls retain supported units, and editing invalidates preview and confirmation` | Expected button disabled after editing clears preview; current handler requests a fresh preview. |
| `server validation failure keeps draft editable and successful retry still needs confirmation` | Empty select durations now fail client validation, so the injected server error is never requested or displayed. |
| `activation 409 preserves draft and requires new preview and confirmation` | Expected disabled button after failed activation invalidates preview; current button allows requesting a new preview. |
| `activation 503 preserves draft and requires new preview and confirmation` | Same old disabled-button expectation after preview invalidation. |
| `duplicate clicks cannot send duplicate requests and saving room settings invalidates an in-flight preview` | Expected disabled activation-labelled button after room settings finish saving and preview is absent; current button can request a preview. |

The follow-up `npm run build` **passed**, 10.57 s, with the same pre-existing chunk warning. [Build log](../artifacts/itzi-revalidation-20261026/frontend-sla-followup-build.log). Product hashes were stable during that build. During the follow-up, the other task updated `sla-settings-card.v2.test.cjs` at `2026-10-26T21:17:25Z`; the resulting manifest digest became `d6d4dfa5e4075379ac2fbc69b1c8cf8de21d8d4f0d3bf84b66fa95a69a51e4df`. [Before](../artifacts/itzi-revalidation-20261026/frontend-source-sla-before.json) and [after](../artifacts/itzi-revalidation-20261026/frontend-source-sla-after.json) show that test-only in-run change. This follow-up does not claim the updated SLA tests have passed. A new combined run is required after the concurrent owner finishes, and will be recorded separately.

### One latest combined snapshot while parallel work continues

The user confirmed that parallel SLA work was still in progress. One bounded latest full-suite run was made, without changing or taking ownership of those files. It **passed 733/733**, zero skips, 38.96 s. [Log](../artifacts/itzi-revalidation-20261026/frontend-latest-concurrent-full.log). Its [before](../artifacts/itzi-revalidation-20261026/frontend-source-latest-before.json) and [after](../artifacts/itzi-revalidation-20261026/frontend-source-latest-after.json) manifests both have digest `56d0f86b7f53427876a0195739860f5487597fbb8c9c30a2ab40b099640e7eb2`. This proves that the first SLA test update resolved the six earlier expectation failures at that snapshot.

Before this latest full-suite run, concurrent work also changed `pages/TicketListPage/TicketModal.jsx` (27488 → 27495 bytes, mtime `2026-10-26T21:18:52Z`); this was the only additional file delta since the first SLA follow-up build. [Exact hashes](../artifacts/itzi-revalidation-20261026/frontend-sla-latest-changes.json). The latest full suite covers those TicketModal bytes.

A latest `npm run build` then **passed**, 302 modules, 13.14 s. [Log](../artifacts/itzi-revalidation-20261026/frontend-latest-concurrent-build.log). Product files remained unchanged during this build, but the parallel task edited `sla-settings-card.v2.test.cjs` again (13392 → 16001 bytes). The [post-build manifest](../artifacts/itzi-revalidation-20261026/frontend-source-latest-build-after.json) therefore has digest `fc9b11a273716f606471c41824b43ece89829cabafcc72319020873f594223d2`; [the exact in-build delta](../artifacts/itzi-revalidation-20261026/frontend-latest-build-concurrent-changes.json) contains only that test file. Those newest test bytes were **NOT TESTED by this audit**. No continuously changing checkout is claimed to remain green; the passing full-suite and build results are limited to their explicit source snapshots. Further SLA edits and their validation belong to the ongoing parallel work.
