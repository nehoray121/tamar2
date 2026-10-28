# IT-Zi intake UI parity

Inventory from the current `tamar-front` source on 2026-10-26. This is a source inventory plus linked test plan; browser evidence belongs to the current isolated acceptance run and is not inferred from source reading.

The intake page mounts the existing `TicketListPage` with `viewType="intake"`. `useInquiryOrganization`, `useTicketBoard`, category controls, bulk selection, pagination, row activation and `InquiryListRow` remain shared. The explicit INTAKE adapter carries `intakeRequestId` and never manufactures `ticket`, `ticketId`, Ticket status, numbering or SLA.

| Existing active capability | Current source | Intake behavior | Validation |
|---|---|---|---|
| Server search with deferred query | `pages/TicketListPage/TicketListPage.jsx`, `useTicketBoard` | Same control; server searches external id, customer, phone, host and text across pages | `features/itzi/__tests__/intake.test.js`: server paging/query; browser search beyond first page |
| Three sort choices: number/new/old | `TicketListPage` | Receipt time/new/old and external request id; stable server tie-breaker | API contract test; browser sort |
| Priority filter | `TicketListPage` | Same shared dropdown, effective LOW; reported HIGH remains in source panel | Adapter test asserts LOW while raw source remains HIGH |
| SLA filter, SLA badge and refresh | `SlaFilter`, `SlaBadge`, `useSlaRefresh` | Replaced by Intake state selector and receipt time; no Ticket SLA refresh before approval | Adapter rejects fake Ticket/SLA identities; browser state filter |
| Category selection/create/rename/archive | `InquiryCategoriesDropdown`, `InquiryCategoryDialog`, `useTicketBoard` | Same controls and ETag API flow, separate room Intake category scope | Existing board API regressions; current browser category workflow |
| Category counters | `InquiryCategoriesDropdown` | Server counters for all/categorized/uncategorized/custom categories in current search/status/priority scope | API counts integration; browser category filtering |
| Pin/unpin row | `InquiryPinButton`, `useTicketBoard` | Same saved state control, independent Intake board state version | State adapter and API test; browser reload |
| Pin filter code exists but is disabled (`showPinFilter=false`) | `TicketListPage` | Kept disabled, matching the active reference UI; backend supports query | Source inventory; no claim of an active reference pin filter |
| Selection mode / individual / current page | `InquiryBulkActions`, `inquirySelectionModel`, `useInquiryOrganization` | Same controls, Intake identities | Browser selected row must not open details |
| Select all filtered results beyond visible page | `bulkTableSelectionService` | Same paginated server traversal; in-flight selection is aborted on filter/scope/invalidation change | Unit test traverses two pages and retains server filters; browser all-results operation |
| Bulk pin/category changes with partial failures | `updateSelectedBoardRows`, `InquiryBulkActions` | Same per-row If-Match and succeeded/failed/conflict summary | Unit test simulates one success and one conflict |
| Business actions | Existing row has individual close/reopen; no bulk close/approve workflow | Individual review/save/approve/reject; approval/dismissal is not offered as an unimplemented bulk control | Browser create one linked Ticket and reject another; backend concurrency tests |
| Category/selection/filter changes reset selection | `useInquiryOrganization` | Shared behavior plus cancellation of pending all-selection and realtime invalidation | Unit/API contract and browser filtering |
| Page length from room settings, server pagination | `useRoomSettings`, `TicketListPage` | Same room `inquiriesPerPage` and page controls | Multi-page selection test; browser next/previous |
| Configured row field order, first eight active visible definitions | `InquiryListRow` | Same configured columns and visibility; Ticket-only closure/handler/treatment columns omitted, time means receipt time. With no eligible configured columns, the shared priority/phone/date fallback remains intact | Presentation tests use actual default room settings, hidden definitions and custom order; final browser row-value check |
| Row single click, double click selection, keyboard | `createInquiryRowActivation`, `InquiryListRow` | Same activation controller; view icon also respects selection mode | Existing activation regressions; browser keyboard/selection |
| Row controls, menus and theme variables | `InquiryListRow`, `PortalMenu`, theme CSS | Same component classes; Intake state badge and a compact line for source title/customer/host/destination | Visual comparison at required viewport/theme matrix |
| Details, editing, dynamic fields | `InquiryDrawerShell`, `InquiryFormCanvas`, `DynamicField`, `InquiryFormField` | Same shells/renderers and dependent options; five fixed business fields, LOW read-only; no extra required title control | Required/dependency tests; browser completion and save |
| Details source and history | New Intake-only data panels | Full immutable source and diagnostics, verified identity status, route history, preserved old-room and unsaved local drafts | Unit source-preservation test; browser route conflict |
| Ticket opening after approval | `ticketsApi.get`, `TicketModal` | Normal Ticket authorization GET precedes opening the actual Ticket viewer | Browser linked number/view, permission denial integration |
| Loading/empty/error/stale/authentication | `deriveInquiryRuntimeState`, shared list panels | Same distinct states; revoked access clears rows and selection. Review conflicts block submission and offer explicit reload with local edits preserved separately | Existing runtime tests; current browser error/permissions tests |
| Scoped realtime and reconnect | Shared `boardSocket` connection | Minimal `itzi:changed` prompts authorized GET; availability, selection and details invalidate; disconnected state is visible | Browser route change and permission refresh |
| Tab visibility and pending badge | `AppShell`, `ResponsiveNavigation`, new `useItziAvailability` | Only server-enabled explicit destination; no client inference from room count | Browser old/new destination visibility |
| Refresh/back/forward | `session.store` | Read-only Intake tab restored only for matching validated room history; no new external deep-link contract | Browser refresh/back/forward |
| RTL/light/dark and inner scrolling | Existing list shell/theme plus `features/itzi/itzi.css` | Controls reuse theme; modal and mobile rows adapt without adding a desktop document scroller | Required browser viewport matrix |

No active list export, drag ordering, grouping, or per-user resizable columns were found in this reference page. Dashboard export and field editor layout exist elsewhere; they are not claimed as existing open-list capabilities. `manualMode`/drag props exist in the row but are not enabled by `TicketListPage`.

## Focused automated checks

`tamar-front/src/features/itzi/__tests__/intake.test.js` covers source/draft separation, leading zeroes, explicit sourceKey mapping on reroute, dependent requiredness, managed fields in review versus manual details, isolated board route serialization, expected-version contracts, all-filtered server traversal and partial bulk conflicts. These are unit/adapter tests, not evidence of persistence or browser acceptance.

The final focused Intake suite passed **13/13**, including the canonical LOW dependency value used by existing dependent dropdowns and the shared priority/phone/date fallback for real default room settings. Configured field order/visibility are separately covered. The room/navigation suite passed **64/64**, including validated-room refresh/back/forward restoration for explicit and automatic room selection. Shared board/socket/runtime regression checks also passed (54/54 in the latest combined run before the additional LOW dependency and column fallback cases).

The final full frontend run in `artifacts/itzi-20261026/frontend-final-integrated.log` passed **721/724**, including the navigation, LOW dependency and column fallback refinements. Three baseline failures remain: the real-data static-verifier marker and two `manualChatAndTableUi` VM harness failures (`process is not defined`). After documenting the legitimate new security/rate-limit clock uses in the existing exact-count guard, `real-data-final.log` reports only the original LiveDisplayPreview marker. No claim is made that the full frontend suite is green.

The delivery Vite build in `artifacts/itzi-20261026/frontend-build-delivery.log` passed on Node v24.21.0 with 301 modules; the existing large-chunk warning remains. The final settings refinement hides unavailable managed-field reorder controls. The 50 settings/organization harness checks were rerun successfully (`settings-admin-final.log`) and the actual settings UI was rechecked in the focused browser run below.

## Real browser acceptance

The real frontend, Express API, Socket.IO and fresh owned Mongo replica were exercised in `artifacts/itzi-20261026/runs/2026-10-26T20-39-27-419Z-eadf1c/browser-report.json`. **Eight scenarios passed**; the ninth stopped on an incorrect test-only membership import before its action. After fixing that import, `2026-10-26T20-42-09-541Z-4ac5ce/browser-report.json` records the remaining offline/revocation scenario passing (1/1, eight intentionally filtered). The final managed-field control refinement also passed a targeted actual-browser rerun in `2026-10-26T20-43-22-026Z-b22088/browser-report.json`. These verify nine distinct scenarios across recorded runs, not one invented 9/9 execution. Reports have no browser console errors or HTTP5xx API errors.

| Passing scenario | Evidence |
|---|---|
| Explicit super-admin destination controls and unresolved queue migration | B01/B02/G04; `admin-routing-light.png` |
| RTL reference/intake comparison in dark theme at 1440×900, 1366×768, 1208×588, 768×1024 and 390×844 | G01/G09/G10; paired `open-dark-*.png` / `intake-dark-*.png` |
| Same five-viewpoint comparison in light theme | G01/G09/G10; paired `open-light-*.png` / `intake-light-*.png` |
| Global search, category creation, persisted pin after reload and selection of all filtered results | G02/G03; `search-category-bulk.png` |
| Actual draft save, approval, opening the linked Ticket and rejection | G04/G05/G07; `approved-linked-ticket.png`, `rejected-review.png` |
| Complete loaded form and expanded immutable source | G05; `review-loaded-fields.png`, `review-source-expanded.png` |
| Manager cannot delete, edit, drag or reorder a protected field | G06; latest focused run `managed-field-protected.png` |
| Complete a required option depending on canonical LOW priority | E02/G04; `low-dependent-approval.png` |
| Offline/recovery and membership revocation clear retained private rows | G07/G10; corrected targeted run `browser-report.json` |
| Destination change invalidates an open review and removes pending visibility in the old room | G07/G08; `old-room-route-invalidated.png` |

Screenshot names are relative to the main run directory unless identified as focused. The paired five-size/two-theme screenshots now include explicit phone/LOW assertions after fixing the default-column fallback. The coordinator visually inspected loaded desktop/mobile rows, complete source, approved detail with real Ticket link and protected settings. The final screenshots replace earlier loading-state/default-column images. Unit-only race/error cases are not represented as browser passes; see [the complete requirement evidence map](itzi-test-evidence.md).

## Browser selectors

- Navigation: `קבלת בקשות`; page `[data-testid="itzi-inbox"]`.
- Search: accessible name `חיפוש בקשות IT-Zi`; state: `intake-status-filter`.
- Rows: `[data-testid="board-item-row"][data-board-type="INTAKE"]`; action `בדיקת בקשה`.
- Review: `intake-review-dialog`; fixed field names `מספר אישי`, `שם לקוח`, `טלפון`, `תיאור`.
- Actions: `intake-save-draft`, `intake-approve`, `intake-reject`, `intake-rejection-reason`, `intake-confirm-reject`, `intake-open-linked`.
- Existing shared controls: `board-category-menu`, `board-category-create`, `board-item-category`, `board-item-pin`, `board-bulk-toggle`.
