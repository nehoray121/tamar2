# IT‑Zi implementation delivery — 2026-10-26

## Field visibility requirement — 2026-10-27

The explicit follow-up requirement supersedes the initial hidden-manual-field behavior recorded below. All four managed IT-Zi fields are now visible on manual creation by default and in details/editing even when empty. They remain optional and use the original field IDs, mappings and normal Ticket value-edit permissions. The old creation flags in the existing configured room were repaired with a scoped CAS update, without changing its name, destination, field IDs, layout or unrelated settings. [Current field-display evidence](itzi-managed-fields-evidence-20261027.md) and [ordinary-instance verification](itzi-fields-live-20261027.md) identify the actual room and tests.

## Current revalidation delivery

The follow-up audit repaired the ordinary development instance and additional defects, with detailed evidence in [normal-instance verification](itzi-live-revalidation-20261026.md), [revalidation scenarios and commands](itzi-revalidation-evidence.md), and [frontend audit](itzi-frontend-revalidation-20261026.md). The original 404 was a stale backend process: its compiled route registry predated IT-Zi. A controlled restart of the identified Tamar supervisor loaded the current routes. The same normal Chrome screen now receives 200 for config, unresolved queue and availability while external access stays disabled. Actual UI saving, reload and read-only Mongo verification also passed in a labeled synthetic environment.

The audit fixed destination validation so false/0/empty values cannot remove a route; both valid IDs or both explicit nulls are required. The OpenAPI ConfigurationInput now expresses that paired constraint. It also corrected frontend route/auth/network error handling, malformed successful HTTP envelopes, unknown availability counts and a failed background refresh that could display a false zero. The previous two VM test failures were repaired; the preview marker had already been corrected by intervening checkout work and was preserved. Exact changes and test ownership are listed in the linked reports.

The latest bounded frontend run passed **735/735**, with a successful **302-module** build; the final IT-Zi browser run passed **12/12**. The server run passed **162/163**; its sole stale customer-email UI test was corrected to the current five-field contract, then the affected suite passed **16/16**. This is not represented as one clean 163-case run. These counts belong to the exact manifests linked in the revalidation reports. The user confirmed concurrent SLA work, including changes to a shared Ticket dialog and SLA tests; those edits are preserved and subsequent bytes are not silently attributed to earlier test results. The old evidence below is retained as the **initial implementation record**, not the current final result. The normal-instance verification supersedes the initial statement that no ordinary development process/database was used; only its explicitly labeled synthetic entities were changed.

## Initial implementation record

## Scope and result

Implemented in the existing Tamar checkout: real administration and Intake screens, authenticated internal/external APIs, persistence, atomic approval and destination changes, protected fields, identity-bound public reads, additive migrations, operational tools and local acceptance tests. The existing React/Vite and Express/Mongoose applications remain the product entry points.

External access defaults to disabled. No deployment, ordinary-user database reset, organizational infrastructure change, C# client edit, or shared-server restart was performed. Data-changing verification uses synthetic records in owned, isolated Mongo replica sets. The harness records owned processes and shutdown evidence for each run.

**NOT VERIFIED AGAINST ORGANIZATIONAL IDP / REAL IT-Zi.** Local identity tests use signed test JWTs and a controlled JWKS, not the organizational identity provider. The `/me` endpoints and `linkedInquiryNumber` require coordination with the C# client maintainer.

## Product changes

| Area | Implemented behavior / primary files |
|---|---|
| Intake and identity | `tamar-server/src/modules/itzi/`: strict HTTP v2 / schemaVersion 2 / Field set 2; stable client+UUID idempotency; immutable source; separate verified issuer/subject binding; public DTO whitelist and permission filtering before cross-environment pagination. |
| Atomic business actions | `ItziService.js` and `modules/tickets/services/TicketService.js`: approval calls the normal ticket command in the same Mongo session as numbering, directory, history, notification outbox and one-to-one source link. Human approver is `createdBy`. Ticket starts LOW; replay preserves later authorized priority changes. Reject creates no Ticket. |
| Destination changes | Environment routing CAS and a shared transaction fence serialize ingest/approve/reconfigure. One commit prepares fields and moves every PENDING record. Old-room draft values and board state remain in history; room-specific category/pin assignments are cleared. Final Intake records and existing Tickets stay in place. |
| Managed fields | `modules/itzi/managedFields.js`, `SettingsService.js`, `RoomFieldCopyService.js`: four protected source-key bindings are provisioned when a destination is saved. Deletion, omission, metadata/type replacement, hiding, unauthorized layout changes and copy bypasses are rejected on the server. Unrelated fields remain editable. |
| Existing Ticket validation | Shared domain validation now enforces nonempty customer strings, description, priority and applicable dynamic required/options/date/time/dependent fields. Unchanged historical values remain compatible with unrelated edits. Existing manual creation, number reservations, publish-and-close, notifications and transfers have regression coverage. |
| Intake UI | Explicit INTAKE adapter in the existing `TicketListPage`, `InquiryListRow` and board hooks. Server search/sort/filter/counts, categories, pins, all-filtered selection and pagination retain shared behavior. Review uses existing drawer/form/field components; supports draft, approve, reject, immutable source, routing history, preserved edits and the real linked Ticket. |
| Administration and settings UI | `ItziEnvironmentSettings.jsx` inside `OrganizationTab`: explicit parent/room selection, preparation readiness, pending/unresolved queues, live authorized refresh, CAS conflicts and destination removal. Settings editors expose allowed super-admin display edits and disable managed deletion for every role. |
| Public manual bindings | A narrowly scoped super-admin operation requires an independently verified person JWT, explicit public text and Ticket/link versions. It can bind/revoke a manual Ticket without inferring ownership from customer strings. Public identity and established source cannot be reassigned. No historical backfill occurs. |

The initial delivery kept technical source fields out of manual creation/list rows and showed their details only when values existed. That manual/detail visibility behavior was superseded by the explicit 2026-10-27 requirement above; row columns still follow room settings. The diagnostic field contains a defined summary of all diagnostic codes/results; the complete immutable diagnostic records remain accessible in Intake details. Subject uses the source/review title when valid, otherwise `פנייה עבור <שם לקוח>` bounded by the existing 200-character contract; the raw source title is preserved.

## Source and runtime provenance

The checkout already contained extensive unrelated uncommitted changes, including the frontend move into `tamar-front`. These were preserved. Git HEAD alone is therefore not a complete source identifier.

- Starting HEAD: `c37bff2b2009f224706e5dee3ceafa991467a5f6`.
- Baseline: [revision](../artifacts/itzi-20261026/baseline-revision.txt), [working-tree status](../artifacts/itzi-20261026/baseline-git-status.txt), [lockfile hashes](../artifacts/itzi-20261026/baseline-lock-hashes.json).
- Runtime used: Node `v24.21.0`, npm `12.2.0`, MongoDB `8.3.11` replica sets, Chromium/Edge `156.0.4314.42` on Windows.
- Final source identity and unchanged-lockfile comparison: [SHA-256 inventory](../artifacts/itzi-20261026/final-source-sha256.json), reproducible with `node e2e/itzi/write-source-evidence.cjs`.
- Final source digest (704 inventoried files): `cec25e13dcabe5f8b196eeee9cdf18730f4be93c67b38aac4b16beac4497e9ee`. All three lockfiles match the task baseline.
- File groups changed for this task: [implementation file list](../artifacts/itzi-20261026/implemented-files.json). This is separate from preexisting checkout modifications.

## Physical schema and operations

The topology changes from **4 user / 4 management / 9 environment collections** to **4 / 6 / 13**. No legacy Ticket status or numbering format changes, and no extra legacy recordKind is introduced.

| Store | Added collection | Key constraints |
|---|---|---|
| Management | `integrationClients` | Stable client identity, credential digest only, scopes/environments/revocations, unique digest. |
| Management | `intakeDirectory` | Minimal locator; unique client+externalRequestId and Intake ID across stores. |
| Environment | `itziRouting` | One route per environment; version, readiness, template and shared transaction fence. |
| Environment | `intakeRequests` | Raw source, fingerprint, separate review/routing state, verified binding, board state and audit/history; unique client+externalRequestId and list/identity indexes. |
| Environment | `integrationTicketLinks` | Unique Ticket link; unique Intake link for ITZI source; explicit MANUAL links require verified identity. Public text is separate from internal ticket content. |
| Environment | `intakeCategories` | Separate INTAKE categories scoped to room; unique active normalized category name. |

Bindings/template version/hash are protected metadata in the existing room settings document. Intake pin/category state is embedded in Intake and never stored as a fake `ticketId`. Strict Mongoose models, Mongo validators, required indexes and new-environment provisioning are integrated.

`tamar-server/scripts/migrate-itzi-v2.js` defaults to dry-run and requires an explicit `ITZI_MIGRATION_URI`; it never reads the ordinary `.env`. Apply additionally requires `--apply --confirm-additive-itzi-schema`. Preflight checks incompatible documents, duplicate unique keys and index conflicts before additive writes. Repeated apply preserves data. Existing-database upgrade, fresh provisioning and interruption recovery evidence are linked in the test report. Preserve Intake, directory, links and protected settings when disabling or restoring; do not drop integration collections after real writes.

Destination changes use one atomic transaction. Queues exceeding Mongo transaction/resource limits return a real failure and preserve the former configuration; there is no claimed unbounded background migration or in-memory completion timer. After any lost response, read the saved version or replay the same request identity. The process-kill test verified rollback followed by successful retry from a new process; its approximately 90-second recovery included Mongo expiring the dead transaction.

## Validation and evidence

These are separate executions, not an invented single combined test count. The full requirement-to-test mapping and exact final integration/browser outcomes are in [itzi-test-evidence.md](itzi-test-evidence.md). [UI parity](itzi-ui-parity.md) distinguishes active reference features, unit checks and real browser evidence.

| Layer | Result and evidence |
|---|---|
| Frontend production build of delivery source | PASS, 301 modules; existing chunk-size warning. [Build log](../artifacts/itzi-20261026/frontend-build-delivery.log). |
| Full frontend suite after UI integration | 721/724 PASS; the same three failing test names existed in baseline. [Final log](../artifacts/itzi-20261026/frontend-final-integrated.log), [baseline](../artifacts/itzi-20261026/baseline-front-tests.log). |
| Architecture diagnostic follow-up | New JWT issued-at and rate-window clock usages were explicitly documented in the existing exact-count allowlist. Recheck reports only the preexisting `LiveDisplayPreview.jsx` business-data marker. [Recheck](../artifacts/itzi-20261026/real-data-final.log). |
| Settings and organization UI harnesses after final control-availability fix | 50/50 PASS. [Log](../artifacts/itzi-20261026/settings-admin-final.log). |
| Domain, protected settings and notification command units | 27/27 PASS in one current run. [Log](../artifacts/itzi-20261026/itzi-domain-final.log). Additional backend regression: 56/56 PASS, [log](../artifacts/itzi-20261026/backend-final-unit.log); overlapping tests are not added together. |
| Final combined server integration | 128/128 PASS, zero skips: HTTP, persistence, migration, identity/manual binding, Ticket creation/numbering, assignment/board/multi-database regressions and real local SMTP/ordinary browser. [Log](../artifacts/itzi-20261026/final-master.log). |
| IT‑Zi browser, process recovery and supplementary board lifecycle | Separate fresh owned Mongo replica, Express and real browser runs; see [exact results and requirement mapping](itzi-test-evidence.md). No mocked business API is counted as end-to-end acceptance. |

The other two baseline frontend failures are the existing VM harnesses in `manualChatAndTableUi.test.mjs` (lines 122 and 136), which fail while loading React DOM because `process` is absent in their sandbox. They are reported rather than converted to successful tests. After the full suite, the final settings refinement hides unavailable protected-field reorder controls; the 50 settings/organization checks and production build were rerun for that refinement. The relevant real browser settings checks are reported separately.

Real browser comparison covers RTL, light/dark and 1440×900, 1366×768, 1208×588, 768×1024 and 390×844. Viewport changes are not described as browser zoom. Organizational SSO/certificates, the actual IT‑Zi executable and production capacity remain external verification work, not locally proven integration.

## Client delivery

- [OpenAPI](itzi-openapi.json): v2, `/me`, auth, request/response schemas, success/error examples and pagination.
- [Configuration and operating guide](itzi-configuration.md): explicit destinations, managed fields, readiness, identity trust, scopes, credential lifecycle, manual public bindings, migrations and recovery.
- [Synthetic request body](itzi-example-request.json) and `tamar-server/scripts/fake-itzi-client.js`: loopback-only test client.
- `tamar-server/scripts/itzi-client-admin.js`: authenticated administration; issued secrets are displayed once and not persisted in clear text.
- [Short Hebrew handoff for the IT‑Zi maintainer](itzi-client-handoff.md).
- The test report links `verified-example.json`, containing actual local PENDING receipt → approval → normal Tamar number → authenticated public record, with synthetic data only.
