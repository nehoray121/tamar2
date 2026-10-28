**Central field editor: implementation and verification — 2026-09-23**

Latest UI correction (2026-09-24): [five-value parent tabs and content-driven card height](central-field-editor-tabs-and-height.md). That report supersedes the single-value parent navigation and card-height observations below and includes the current direct browser screenshots and measurements.

Implemented the central editor in the existing application. The reference HTML was read from `C:/Users/nehor/Downloads/tamar-field-editor.html`; its demo persistence and page layout were not imported. Existing local changes were preserved, with pre-edit copies of touched existing files in `.tamar-backups/central-field-editor-20260923/`.

The editor provides isolated drafts, explicit Save, guarded navigation, wrapping option tiles with pointer and keyboard reordering, exclusive accordion sections, dependency configuration, searchable/paginated large lists, and an interactive draft preview. Active/visible flags are preserved without an active-field control. The existing grid, navigation, header, tabs, template column, and existing-field column retain their presentation.

**File-by-file changes**

Paths below are relative to the repository root.

| File | Change |
| --- | --- |
| `tamar-front/src/pages/SettingsPage/SettingsPage.jsx` | Replaced only the old selected-field editor and its obsolete option/dependency components. Connected field/tab/template actions to the draft guard. Template creation now starts an unsaved draft. Retained the existing confirmed deletion path and LinkSettings controls. |
| `tamar-front/src/features/settings/components/CentralFieldEditor.jsx` | Native editor, required control, basic properties, exclusive sections, independent/dependent mode, parent selection, mapping search/pagination, and real-control preview. Earlier ancestors appear above the direct parent/child pair. |
| `tamar-front/src/features/settings/components/FieldOptionTiles.jsx` | Temporary stable UI keys over persisted strings; full-tile dragging with a six-pixel threshold, RTL row geometry, insertion feedback, cancellation, keyboard reordering, renaming, independent deletion, three-row summary and searchable full-list dialog. |
| `tamar-front/src/features/settings/components/FieldEditorDialog.jsx` | Reuses the application Modal; adds editor-owned focus trapping/restoration, inert background, Escape handling and Save/Discard/Keep Editing choices. |
| `tamar-front/src/features/settings/styles/centralFieldEditor.css` | Styles scoped to the editor and its dialogs. Shrinkable scrolling body, normal-flow footer, responsive controls and mapping grid. |
| `tamar-front/src/features/settings/hooks/useFieldEditorDraft.js` | Draft lifecycle, validation state, save lock, retained errors/drafts, pending navigation and native unload protection. |
| `tamar-front/src/features/settings/services/fieldEditorDraft.js` | Option/reference transformations, eligibility/cycle checks, validation, fresh-server property merge and explicit versioned saving. Conflicting properties are rejected. |
| `tamar-front/src/features/settings/services/settingsNavigationGuard.js` | Registers the editor's guard for explicit application/context transitions. |
| `tamar-front/src/features/settings/hooks/useRoomSettings.js` | Adds `commitFieldDraft`, coordinates with the existing save queue, updates committed state/version on acknowledgement and prevents older realtime reads from replacing newer results. Other sections retain autosave. |
| `tamar-front/src/features/inquiries/domain/fieldDependencies.js` | Extracts the existing option lookup without changing its semantics; adds preview-only transitive selection pruning. |
| `tamar-front/src/features/inquiries/components/RoomFieldsCard.jsx` | Exports the existing `DynamicField` and uses the extracted lookup. Its real form controls are reused by the preview. |
| `tamar-front/src/store/session.store.js` | Nonvisual guard wrappers around navigation, room/environment/sub-environment selection, environment switching and local logout. |
| `tamar-front/src/features/settings/__tests__/fieldEditorDraft.test.js` | New draft, merge/conflict, option-reference, validation, preview-chain and navigation tests. |
| `tamar-front/src/features/settings/__tests__/settingsContentFit.v4ap.test.cjs` | Updates obsolete old-editor source assertions to the new integration/layout boundaries. Browser tests now cover the interactions. |
| `tamar-front/src/features/tickets/boards/__tests__/externalPriority.v4ao.test.js` | Updates its editor-layout assertion to the new component; ticket-priority tests are retained. |
| `e2e/field-editor/field-editor.spec.cjs` | Full-application Chrome tests using isolated API fixtures, screenshots and pre-task outer-region comparisons. |
| `e2e/field-editor/vite.config.js` | Test-only Vite setup and optional pre-task editor source loader for screenshot comparisons. |
| `playwright.field-editor.config.cjs` | Local Chrome runner, isolated port, screenshots and JSON results. |

**Integration and persistence**

The render path remains `AppRoutes` → authorized `SettingsPage` → Inquiry Settings → `CentralFieldEditor`. The existing `LinkSettings`, `Icon`, `Modal`, theme variables and `RoomFieldsCard.DynamicField` are reused.

Save calls `useFieldEditorDraft.save` → `useRoomSettings.commitFieldDraft` → `saveFieldDraft` → existing `settingsRepository` → `settingsApi`/`authenticatedHttpClient`. It reloads the latest settings, merges only properties changed by the draft, then sends the existing `PUT /api/settings/rooms/:roomId` with that read's `If-Match` version. Same-property conflicts or removed fields stop the save. A concurrent change after the read remains protected by the backend's atomic version check. Success appears only after the request resolves. Errors retain the editor draft; fresh server truth is available when discarding and reopening.

The backend integration remains `SettingsService.authorize/save` and `OrganizationSetting.version`. No backend files, schemas, permissions, migrations or inquiry history were changed. No prototype localStorage settings persistence was introduced.

Options remain strings in the existing schema. Rename/delete operations update the edited field's mapping values and its children's mapping keys in the same draft. Reordering does not change mappings. Checkbox groups remain ineligible for dependencies. Empty maps, explicit empty values, parent visibility and cycle rules are retained. Existing multiselect-parent lookup coerces arrays into a string map key; the preview preserves that behavior instead of inventing union semantics.

Nonvisual wiring outside the center is limited to guarded actions, draft-only creation, explicit commit/refresh coordination and sharing the existing inquiry control/lookup. Other Settings sections and the existing-fields menu retain their persistence behavior. Security-driven access revocation continues to take precedence over draft navigation guards.

**Validation commands and results**

Run from `C:/Users/nehor/Desktop/tamar`:

```powershell
npm run build
npm test
node --test --experimental-test-isolation=none tamar-front/src/features/settings/__tests__/fieldEditorDraft.test.js tamar-front/src/features/settings/__tests__/settingsContentFit.v4ap.test.cjs tamar-front/src/features/tickets/boards/__tests__/externalPriority.v4ao.test.js tests/typed-fields.test.js
npx playwright test --config=playwright.field-editor.config.cjs
npx playwright test --config=playwright.field-editor.config.cjs --grep "reference viewport" --reporter=line
git diff --check -- tamar-front/src/pages/SettingsPage/SettingsPage.jsx tamar-front/src/features/settings/hooks/useRoomSettings.js tamar-front/src/store/session.store.js tamar-front/src/features/inquiries/components/RoomFieldsCard.jsx tamar-front/src/features/settings/__tests__/settingsContentFit.v4ap.test.cjs tamar-front/src/features/tickets/boards/__tests__/externalPriority.v4ao.test.js
```

Build: passed, with Vite's warning about a minified chunk larger than 500 kB. Existing suite: 112 passed. Focused/regression command: 30 passed. Full browser suite: 14 passed, recorded in `artifacts/field-editor/results.json`. The additional reference-size check and whitespace check passed. Windows sandbox subprocess restrictions required approved execution for Vite, Node test workers and Chrome. The installed Chrome was used; no browser or dependency upgrade was needed.

The browser suite covers no writes before Save; failure, retry, acknowledgement and duplicate suppression; preservation of newer unrelated server values; conflicts; keep/discard/save navigation; new fields; protected fields and confirmed deletion; all existing field types; hidden flags; rename/delete/reference stability; pointer/keyboard/cross-row RTL movement and cancellation; exclusive sections/mode changes; 30 parent values and 50 child options; filtering/paging/reordering; real parent/child controls and dependency chains; and nonmanager denial.

Desktop fit was checked at 1600×900 and 2008×1124. Smaller layouts include 1000×720, 1067×600, 600×700 and 420×740. The common three-parent/nine-child state fits without body scrolling. Light/dark rendering and 150% Chromium visual zoom were exercised. The 1067×600 CSS viewport additionally tests the layout space equivalent to 150% page zoom on a 1600×900 display.

Outer-region comparisons use the actual pre-task page source: both side columns, header/tabs and navigation have identical bounding boxes. Header/navigation pixels are identical; column screenshots allow at most one level per 8-bit color channel for Chromium shadow compositing. No layout or perceptible appearance difference was detected outside the center.

**Screenshots from the real application with isolated fixture responses**

- [Options](../artifacts/field-editor/options-default-dark.png)
- [Dependency configuration](../artifacts/field-editor/dependency-dark.png)
- [Interactive parent–child preview](../artifacts/field-editor/preview-dark.png)
- [Light theme](../artifacts/field-editor/dependency-light.png)
- [Reference width](../artifacts/field-editor/dependency-reference-2008.png)
- [Fifty-option manager](../artifacts/field-editor/options-manager.png)
- [Thirty-parent/fifty-child mapping](../artifacts/field-editor/large-mapping.png)
- [Narrow stacked preview](../artifacts/field-editor/preview-mobile.png)
- [Pre-task page](../artifacts/field-editor/baseline-before.png) and [implemented page](../artifacts/field-editor/current-after.png)

**First-pass verification limits (superseded by the acceptance pass below)**

Live authenticated backend/database and Socket.IO integration were not exercised: no isolated `TEST_MONGODB_URI` is configured. Browser requests are intercepted fixtures, including acknowledgements and failures; no real room data was seeded or modified. Native Chrome menu zoom was not automated; the checks use browser visual zoom and the reduced layout viewport described above. Tab close/reload uses the native browser unsaved-changes prompt; in-app navigation has the three explicit choices.

For a local smoke check, start the existing backend/auth environment and `npm run dev`, open Settings → Inquiry Settings in a disposable authorized room, edit a field, and observe that no PUT occurs until Save. Check Save/Discard/Keep Editing when choosing another field or tab; then test option drag/rename, mapping and preview. Use two sessions on that disposable room to check live version conflicts, and test Chrome's menu zoom manually. The isolated browser suite above is repeatable without any backend and stops its own Vite server when complete.

No push, deployment, reset, clean or dependency upgrade was performed.

**Acceptance pass and dependency UI refinement — 2026-09-23/24**

Continued in the same `nehoray-dev` checkout at `625805aba251f2c3e605fc889e6a4cd092820876`. The initial dirty working state was recorded before acceptance changes. The scoped diff in the acceptance ZIP compares against this continuation's starting files, rather than mixing unrelated work into a diff against HEAD.

The parent-value search, dropdown and tabs were replaced with one compact RTL arrow navigation row. It displays the current value and its position/count, with disabled arrows at the boundaries. Child-option pagination reuses the same `ArrowNavigation` component; previous/next names remain available to screen readers and tooltips. Mapping state is retained when moving between values and pages. Child-option filtering remains available for large option lists.

Spacing was tightened without reducing font sizes: dependency gaps 9→6 px, mapping row padding 6→4 px, section header padding 9→7 px, section bottom padding 8→5 px, mode padding 8→6 px, and body vertical padding 10→8 px. The child search/count now shares a row, with its input height reduced from 34 to 30 px. Arrow targets are 28×28 px. Save/Delete placement, outer layout and dependency semantics remain unchanged. Fallback scrolling remains available on smaller screens rather than clipping controls.

Live screenshots of the corrected application:

- [Same reference viewport, default three-parent/nine-option state](../artifacts/field-editor/acceptance/corrected-reference-default-dark.png)
- [2008×1124, dark, 30 parents/50 child options](../artifacts/field-editor/acceptance/corrected-dependency-2008-dark.png)
- [2008×1124, light](../artifacts/field-editor/acceptance/corrected-dependency-2008-light.png)
- [1600×900, dark](../artifacts/field-editor/acceptance/corrected-dependency-1600-dark.png)
- [1000×720](../artifacts/field-editor/acceptance/corrected-small-1000.png) and [420×740](../artifacts/field-editor/acceptance/corrected-small-420.png)

Measured editor-body client/scroll dimensions match exactly in the large-list dependency state: 791×855 at the reference viewport and 745×631 at 1600×900, in both themes. Thus neither vertical internal scrolling nor horizontal overflow is present in those checked states. Smaller layouts retain reachable Save and option-dialog controls without document horizontal overflow. These are CSS viewport measurements, not native browser zoom claims.

**Real backend isolation and authentication**

The normal `scripts/dev-tamar.cjs` launcher was inspected but not executed: it targets the normal development database and can terminate an occupied frontend listener. Existing bootstrap tests also drop a hardcoded test database, so they were not run against any pre-existing instance.

`e2e/field-editor/live-runtime.cjs` instead starts the already installed MongoDB 8.3 executable with a newly created temporary data directory, a unique replica-set name, and loopback port 37223. It checks all four ports are free and verifies the new instance contains only MongoDB internal databases before seeding. Existing local-auth code requires the logical name `tamar_dev`; here that name exists solely inside the newly owned instance, physically separate from the normal development database. No reset command or existing database was used.

Run ID: `7a2cce2b-6259-423e-a650-b4f6eb2b9c05`. Temporary directory: `C:/Users/nehor/AppData/Local/Temp/tamar-field-editor-acceptance-CgEyFW`. Test ports: MongoDB 37223, local identity provider 37224, backend 37225, frontend 37226. The original seed script ran without `--reset` into the verified empty instance. Local identity-session storage was redirected to that owned temporary directory; the HMAC key was generated in memory. Startup created the existing application's indexes/storage only in this instance. The background SLA worker used the existing `external` setting; settings transaction guards remained enabled.

Tests log in through the actual local-development login UI with two different existing synthetic identities, obtain real signed tokens from the existing identity provider, and use the application's JWT verification, membership checks, API, SettingsService, version checks and MongoDB writes. They do not inject fake auth providers or mock settings responses. Two distinct identities are necessary because the existing local identity provider replaces an identity's prior persistent session on login. Real organizational SSO and production infrastructure were not exercised.

**Persistence, failure and concurrency evidence**

| Acceptance area | Result |
| --- | --- |
| Property edits, option rename/reorder, dependency edits, blur and accordion changes | No settings PUT before Save; GET unchanged. |
| Explicit Save | One acknowledged PUT, correct version increment, direct MongoDB value equals GET, persisted options/name reload correctly. |
| Parent rename/reference integrity | Existing child mapping keys rename atomically; unrelated fields, top-level settings, general settings and metadata compare equal. |
| Failed save/navigation | An outbound PUT was aborted at the transport boundary; no fabricated response. Draft remained, success was absent, Save-and-continue stayed blocked, retry succeeded. Keep/Discard/Save paths passed. |
| Repeated Save | Three immediate activations produced one settings write/version increment. |
| Preview | Uses unsaved mapping changes; switching the parent clears an invalid child selection. No settings/inquiry mutation requests, and ticket count remains zero. |
| Protected fields/authorization | Protected required/delete controls disabled; actual ROOM_USER PUT returned 403, missing-token PUT returned 401, database settings unchanged. |
| Two sessions, different fields | Both edits survived. Live Socket.IO was enabled. |
| Same property / overlapping mapping | Explicit conflict, local draft retained, stored winner unchanged. |
| Referenced parent option removed | Stale child mapping rejected with no overwrite. |
| Write between fresh GET and PUT | The first session's actual PUT was held, the second session committed, then the first PUT reached the real backend and returned 409. Draft remained; explicit retry merged fresh unrelated settings and returned 200. |
| Parent rename plus concurrently created child | Reproduced data loss, fixed it, then verified conflict and preserved stored mapping. |
| Arrow navigation | Boundary states and 30-value traversal passed; mappings persisted after changing values and child pages. |

One production logic defect was demonstrated before fixing: a child created by another session was absent from the first draft's rename transformations. Merging the parent rename with a fresh version succeeded, then repository normalization silently dropped that new child's old-key mapping. `concurrent-child-before-fix.json` records the failing live regression, including the lost mapping. The fix checks children of fields whose options changed, before normalization, and raises `FIELD_DRAFT_CONFLICT` for a remaining stale reference. It preserves the new child's stored mapping and the unsaved parent draft. No endpoint, schema, permission, or backend code was changed; no automatic overwrite/retry was added.

**Commands and final results**

Executed from the repository root (logs in `artifacts/field-editor/acceptance/`):

```powershell
node e2e/field-editor/live-runtime.cjs
npx playwright test --config=playwright.field-editor-live.config.cjs
npx playwright test --config=playwright.field-editor.config.cjs
node --test --experimental-test-isolation=none tamar-front/src/features/settings/__tests__/fieldEditorDraft.test.js tamar-front/src/features/settings/__tests__/settingsContentFit.v4ap.test.cjs tamar-front/src/features/tickets/boards/__tests__/externalPriority.v4ao.test.js tests/typed-fields.test.js
npm test
npm run build
git diff --check -- tamar-front/src/features/settings/__tests__/settingsContentFit.v4ap.test.cjs
```

Final results: 9/9 live browser/API/database tests (52.5 s), 14/14 fixture browser regressions (55.8 s), 31/31 focused tests, 112/112 existing tests, build passed. The existing Vite bundle-size warning remains. Sandbox EPERM failures for subprocess launch were retried with approved execution. No dependency or browser installation was required. Early acceptance-harness issues (a selector, collection-name casing, login readiness, and concurrent use of the same identity) were corrected without modifying authentication code.

Files changed in this continuation: `CentralFieldEditor.jsx`, `centralFieldEditor.css`, `fieldEditorDraft.js`, their two focused test files, `e2e/field-editor/field-editor.spec.cjs`, `playwright.field-editor.config.cjs`, and this report. New acceptance files: `live-runtime.cjs`, `live-helpers.cjs`, `live-acceptance.spec.cjs`, `native-zoom.cjs`, `package-acceptance.ps1`, and `playwright.field-editor-live.config.cjs`. The mock runner now explicitly selects its original test file, so it cannot accidentally execute live tests.

**Native zoom boundary and remaining manual check**

Native 100%, 125%, and 150% page zoom remain **unverified**. `node e2e/field-editor/native-zoom.cjs` opened a separate installed-Chrome window, but automatic approval review stopped Windows Computer Use because it could not determine the browser URL confidently enough to enforce policy. No further native UI inputs were issued. The owned test browser was closed. No pinch zoom, CSS zoom, device scaling, or smaller viewport is being counted as native zoom.

To close this remaining check manually, start the isolated runtime above, then `node e2e/field-editor/native-zoom.cjs`. In that owned Chrome window use the Chrome menu to verify 100%, 125%, and 150%; at each setting check both themes, Save/Delete reachability, parent arrows, child pagination, dropdowns, option/unsaved dialogs, preview, and horizontal overflow. For the automated measurements accompanying a manual zoom selection, write a new ID to `artifacts/field-editor/acceptance/native-command.json`, for example `{"id":"manual-125-dark","action":"check","zoom":125,"theme":"dark"}`. The helper checks actual device-pixel-ratio change with visual viewport scale remaining 1; it never sets zoom. A `size` command adjusts the native window only. Use `{"id":"manual-stop","action":"stop"}` to close its owned browser. Remove a stale stop command before starting a new manual run.

Cleanup completed: the owned backend, identity provider, frontend, MongoDB and test Chrome were stopped. All isolated service ports and the fixture Vite port were free. Both temporary runtime directories (including the initial sandbox-blocked attempt) were removed after verifying their absolute paths, owner run IDs and workspace root. No existing database or unrelated process was removed. A SHA-256 comparison of 957 starting files found only the eight expected changed files and no unexpected changes.

The final ZIP includes this report, scoped continuation diff, relevant test/source text, allowlisted screenshots and logs. Environment files, keys/tokens, database files/dumps, browser profiles, raw server/auth logs, dependencies, traces, unrelated source changes and backups are excluded. Resource cleanup and preservation checks are recorded in the ZIP's acceptance evidence.
