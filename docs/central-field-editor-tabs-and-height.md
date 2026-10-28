**Central field editor: five-value tabs and content height — 2026-09-24**

Implemented in the existing checkout and branch. Production changes are limited to `CentralFieldEditor.jsx` and `centralFieldEditor.css`. No backend, persistence, draft service, parent-field selector, surrounding panel, outer grid, or global-style changes were made. Nothing was pushed or deployed.

**Confirmed layout cause**

Computed styles and matched stylesheet rules were captured before editing, in the real React Settings page in Chrome at a 2008×1124 CSS viewport. The Settings content viewport ran from y=130 to y=1112; the editor began at y=136.

- `tamar-front/src/features/settings/styles/settingsFieldEditor.v4ao.css:20`: the desktop `.tamar-settings-fields-grid-v4ao` has `height: 100%`; normal grid alignment stretches its children. The editor host in `tamar-front/src/pages/SettingsPage/SettingsPage.jsx:394` consequently measured 968px high. Both files remain unchanged in this correction.
- `tamar-front/src/features/settings/styles/centralFieldEditor.css:4`: the editor's former `height: 100%; max-height: 100%` filled that host.
- The same file's `.tfe-body` rule used `flex: 1 1 auto`, allocating surplus space to the body and pushing the footer to y=1056. There were no spacer elements or automatic margins; minimum heights were already zero.
- Legacy `.tamar-settings-choice-editor-v4ap` fill rules do not match this editor. They were not the cause.

The corrected card uses intrinsic `height: auto`, a measured maximum height, and body `flex: 0 1 auto`. The footer retains its divider, normal-flow position, and fixed flex basis. Save is physically left and Delete Field right.

`useEditorViewport` in `CentralFieldEditor.jsx` calculates a cap from the existing Settings content viewport, editor position and visual viewport, leaving a 12px bottom gutter. Resize/scroll observers update that cap. When the remaining area cannot accommodate the header, footer and a usable body, existing outer scrolling remains available. Overflow is never hidden to manufacture a fit.

The reference `C:/Users/nehor/Downloads/tamar-field-editor.html` was used for its content-height/viewport-cap behavior (editor CSS around line 217 and sizing logic around line 1818); no outer page styles were imported.

**Parent-value tabs**

`PARENT_VALUES_PER_PAGE = 5` is the single parent-group size constant. One to five values appear without arrows. Larger lists retain configured order and advance in complete groups; 13 values produce 1–5, 6–10, 11–13. The final page has no placeholders. Previous is physically right with a right chevron, next physically left with a left chevron. Boundary arrows disable without cycling. The Hebrew count describes the visible range; the numeric range is isolated for correct bidi rendering.

The group is derived from the selected value's identity. Navigating groups selects its first value as local view state; clicking a tab displays that value's draft mapping. Neither action edits the draft or saves. Valid selection survives insertion and reorder; removal selects the first remaining value. A removed value does not silently regain selection if later restored.

Tabs have roving keyboard focus, RTL Left/Right movement, Home/End, selected state, full accessible labels and native title tooltips. Long names ellipsize in one row. Styling is scoped to `.tfe-parent-*` and shared arrow-button rules. Typography stays at 13px (18px editor heading); tab and arrow heights remain 28px. Input height remains 34px. No existing padding, gap, font size or control height was reduced in this correction. Child-option pagination remains 12 options per page.

**Measured before/after results**

All values below are CSS pixels at 2008×1124, DPR 1, normal fresh-context browser zoom, `visualViewport.scale = 1`, CSS zoom 1 and no card transform. Content bottom is the editable fieldset's bottom; overflow is body scrollHeight minus clientHeight. Light and dark results agree.

| State | Card height before → after | Content bottom before → after | Footer top before → after | Body overflow before → after |
| --- | ---: | ---: | ---: | ---: |
| Three parents / nine children, dependency | 968 → 561.5 | 641.5 → 641.5 | 1056 → 649.5 | 0 → 0 |
| Collapsed | 968 → 345.5 | 425.5 → 425.5 | 1056 → 433.5 | 0 → 0 |
| Preview open | 968 → 436.5 | 516.5 → 516.5 | 1056 → 524.5 | 0 → 0 |
| Thirty parents / fifty children, dependency | 968 → 669.5 | 740 → 749.5 | 1056 → 757.5 | 0 → 0 |

The footer gap is now 8px in all reference states, down from 414.5px for the default dependency state and 630.5px when collapsed. Reopening dependency returns to its original content height. The large-list content gains 9.5px for the quiet range caption but still fits without scrolling. All three 13-value groups measure 571px tall with zero body or page-horizontal overflow.

The header, sidebar and both neighboring panels retain exactly the same measured bounds before and after. The existing outside-center screenshot regression also compares unaffected page areas against the earlier implementation baseline.

Smaller viewports retain necessary scrolling. For example, the default dependency body has 242px overflow at 1340×480 and 187px at 420×740; both footer actions remain reachable and the real parent/child preview remains operable. This is deliberate accessible fallback, not a hidden overflow workaround.

**Direct browser evidence**

All PNGs are direct Playwright Chrome screenshots, stored at their captured dimensions without resizing. They are not captures of an image viewer. Reference images use 2008×1124; narrow images use their named CSS viewport dimensions. No viewport was enlarged to make a failing state fit, and no typography or application scaling was changed for capture.

| State | Dark | Light |
| --- | --- | --- |
| Three values, dependency | [PNG](../artifacts/field-editor/content-height/after/default-dark-dependency.png) | [PNG](../artifacts/field-editor/content-height/after/default-light-dependency.png) |
| Collapsed | [PNG](../artifacts/field-editor/content-height/after/default-dark-collapsed.png) | [PNG](../artifacts/field-editor/content-height/after/default-light-collapsed.png) |
| Preview | [PNG](../artifacts/field-editor/content-height/after/default-dark-preview.png) | [PNG](../artifacts/field-editor/content-height/after/default-light-preview.png) |
| Thirteen values, group 1 | [PNG](../artifacts/field-editor/parent-tabs/13-2008-dark-group-1.png) | [PNG](../artifacts/field-editor/parent-tabs/13-2008-light-group-1.png) |
| Thirteen values, group 2 | [PNG](../artifacts/field-editor/parent-tabs/13-2008-dark-group-2.png) | [PNG](../artifacts/field-editor/parent-tabs/13-2008-light-group-2.png) |
| Thirteen values, final group | [PNG](../artifacts/field-editor/parent-tabs/13-2008-dark-group-3.png) | [PNG](../artifacts/field-editor/parent-tabs/13-2008-light-group-3.png) |
| Thirty parents / fifty children | [PNG](../artifacts/field-editor/content-height/after/large-dark-dependency.png) | [PNG](../artifacts/field-editor/content-height/after/large-light-dependency.png) |
| Narrow, 420×740, group 2 | [PNG](../artifacts/field-editor/parent-tabs/13-420-dark-group-2.png) | [PNG](../artifacts/field-editor/parent-tabs/13-420-light-group-2.png) |

[Long-name truncation, 420×740](../artifacts/field-editor/parent-tabs/13-long-names-420-dark.png). Additional direct captures cover all groups in both themes at 1340×750 and 1000×720.

Raw evidence: `artifacts/field-editor/content-height/{before,after}/measurements.json`, the matched-layout-rule traces beside them, and `artifacts/field-editor/parent-tabs/measurements.json`. Starting file copies, hashes and status are in `artifacts/field-editor/content-height/`.

**Validation and limits**

- Focused Node regression suite: 43 passed, covering drafts, mappings, option identities, explicit-save merging, layout integration and preview dependencies. Two assertions that still referred to the retired editor markup were updated to check the current footer and ensure legacy fill classes remain absent.
- Project `npm test`: 112 passed.
- `npm run build`: passed. Vite retains its existing bundle-size advisory.
- Browser suite: 24 passed; see `artifacts/field-editor/content-height/browser-tests.log`. The suite covers counts 0, 1, 5, 6, 10, 11 and 13; all values reached without duplicates or omissions; complete forward/backward groups; partial final groups; mapped selection; no navigation writes; unsaved mappings retained across groups and committed only by Save; identity reconciliation; keyboard focus; themes; narrow layouts; content-driven accordion height; preview interactions; option drag/X deletion; permissions and guards; and the 30/50 case.
- The visual test's first attempt timed out trying to reach the theme control while the existing mobile sidebar was hidden. The harness now selects the theme at desktop size before entering each capture viewport. The rerun passed without an application workaround.
- The browser suite runs the actual application with isolated API fixtures. Live database integration was not rerun for these UI-only changes; previous workstream evidence remains in the earlier implementation report. Native Chrome menu zoom at 125%/150% and screen-reader narration remain unverified. Reduced CSS viewport and separate CDP visual-zoom coverage do not substitute for native browser-menu zoom validation.

Only the editor component and its stylesheet changed in production. Test selectors in the existing live/native-zoom harnesses were updated for the new tabs, without claiming those harnesses were executed in this pass.
