# Dashboard running display verification

The [October 31 verification report](../../artifacts/live-audit-20261031/report.html) includes the normal local environment, two-window workflows, screenshots, role checks and the timed continuous run.

The approved HTML is preserved in `fixtures/approved-board.html`. The PDF is not a visual reference. Production imports its CSS as a raw string inside an isolated iframe and renders data as React text nodes. No demo generator or demo SLA rules are shipped in the data adapter.

The mode state lives in `AppShell`. The compact switch occupies the same screen rectangle in both modes, using the existing live header as its reference. A noninteractive Shadow DOM copy of that header measures the original typography and available viewport; it has no data subscription or timers. The control is outside document flow and inside the application fullscreen root. Its measured anchor survives mode changes and loading, resets on resize/room/navigation changes, and keeps the mode-specific colors. The visible live header markup and board geometry are unchanged. There is no dedicated switch row or reserved height. While a new-ticket alert is visible, the control uses the alert header's existing empty space so it remains clickable without obscuring information. It defaults to data, resets on navigation/room change, and removes the sidebar and its margin only for a live dashboard. Fullscreen targets the complete application shell so returning to data also restores navigation in fullscreen.

## Data contract

The runtime content option `LIVE_DASHBOARD_MODE=OPEN_ONLY|PENDING_APPROVALS` is documented in [live-dashboard.md](../../docs/live-dashboard.md). It is validated by the server and returned with the authorized dashboard response; changing the option requires an API restart, not a client rebuild. Pending content combines incoming `PENDING_ACCEPTANCE` transfers and room-bound `PENDING` IT-Zi items, with all pages, existing queue authorization and source-qualified identities. The original open ticket metrics and rotation stay separate. The source card uses the existing information slot and Tamar icons; the exact intake tab label is reused from `BOARD_LABELS`.

- `GET /api/dashboard?roomId=…`, with the existing `Accept: application/json; tamar-export-details=1` contract. The complete `trend[].items` population is deduplicated by canonical ticket ID; the legacy limited `inquiries` array is deliberately not used.
- The adapter filters by selected room, uses canonical OPEN/CLOSED status and server SLA DTOs, and uses `exportSchema`/`exportValues` for visible customer name, phone and description. It does not substitute the creator for the customer or manufacture new/in-progress status.
- IT-Zi availability is reused from the existing shell hook. A successful authorization permits reading all pages of `PENDING` requests, including existing room-bound requests after routing is disabled. The items API checks permission independently. Incoming transfers use the existing `EXTERNAL_RECEIVED` queue and destination scope. Unavailable approval counts display an em dash. The demo's one-hour escalation is not a production business rule.
- Refreshes use Tamar's shared authenticated Socket.IO client for room ticket, transfer, assignment, intake and settings events. The next HTTP poll starts 15 seconds after the last read completes, backing off to 30/60 seconds on failure. Cleanup aborts requests and removes subscriptions/timers.
- Connection state combines transport state, authorized-read success and data age. Permission failures clear protected content. Initial load is a baseline, not a set of new-ticket alerts. New alerts queue for five seconds with the approved exit delay; new critical tickets take focus. Rotation is 14 seconds; attention/strip rotation is eight seconds.

## Repeat the checks

Use Node 24 and installed lockfile dependencies. Set `TAMAR_LIVE_OUTPUT` to an absolute evidence directory. The fixture serves source at `127.0.0.1:5197`, has no API proxy, and the integration harness intercepts requests with synthetic in-memory data. It must never be pointed at the normal database.

```powershell
$env:TAMAR_LIVE_OUTPUT = 'C:/absolute/evidence'
node e2e/dashboard-live/server.mjs
```

In another terminal with the same output setting:

```powershell
node --test e2e/dashboard-live/model.test.mjs
node --test e2e/dashboard-live/pending-model.test.mjs tamar-server/tests/live-dashboard-mode.unit.test.cjs
node e2e/dashboard-live/pending.cjs
node e2e/dashboard-live/visual.cjs
node e2e/dashboard-live/pixels.cjs
node e2e/dashboard-live/integration.cjs
node e2e/dashboard-live/placement.cjs
npm run build
```

`pending.cjs` adds 15 focused HTTP/socket checks with 106 transfer and 105 intake requests, lifecycle removal, permissions, late responses and room changes. `pending-visual.cjs` checks source cards/tags and long room names at 1920×1080 and 1366×768, against the same board sections in OPEN_ONLY. It requires two additional isolated fixture servers: port 5198 with `LIVE_DASHBOARD_MODE=OPEN_ONLY`, and port 5199 with `LIVE_DASHBOARD_MODE=PENDING_APPROVALS` (set `TAMAR_LIVE_PREVIEW_PORT` for each). No fixture writes to the normal database.

`visual.cjs` freezes clocks, uses identical source snapshots, viewport, Segoe UI fallback stack, zoom and pixel ratio, then compares normal and alert states at 1200×675, 1366×730 and 1920×1042. It asserts exact geometry/style equality for 30 selectors, including alert contents. `pixels.cjs` records every differing pixel with no masked regions; it is a diagnostic, not an assertion of perfect pixel identity. The integration suite verifies default/switch/sidebar behavior, intake pagination, canonical room retention, inert HTML-looking fields, rotation/pause, alert queuing/automatic close, fullscreen return, failed reads, stale state, reconnect, forbidden data removal, six repeated mode cycles, unmount cleanup and five viewport sizes.

The normal local app was also checked through the user's existing authenticated browser session: 31 open inquiries in the selected room, a connected indicator, no sidebar or frame overflow, and successful return to data/navigation. Existing records included previously created QA inquiries. No inquiry was created or modified for this verification; new-inquiry events were exercised only in the isolated fixture.

`placement.cjs` checks six viewports (1440×731, 1920×1080, 1366×768, 1208×500, 768×1024 and 390×844). It compares dashboard heading height/content position and the board's original header, room, clock, KPI, content and footer geometry with the control present versus removed. It also checks 32px dashboard switch height, one-row actions, non-overlap, sidebar removal and absence of overflow. The integration suite verifies that the switch is clickable during an alert and that adding it does not change the alert's geometry. Placement evidence and fresh real-app screenshots are saved in `artifacts/dashboard-toggle-placement-20261029`; the local development toolbar is intentionally unchanged.

On this machine the ordinary supervisor's 20-second startup deadline expired. `start-local-runtime.cjs` is an optional verification helper that changes only that deadline in memory to 120 seconds and runs the ordinary supervisor. It does not edit runtime source, seed, reset, grant access or alter authentication.

The final volume-test data and screenshots are indexed in `artifacts/ui-volume-20261030/final-acceptance/report.html`. The subsequent exact-position correction is verified in `artifacts/ui-volume-20261030/mode-position`: six actual UI cycles at 1920×1080 and 1366×768, with 0 px position/size delta and the existing 75 inquiries preserved. `placement.cjs` also compares against the original live switch rectangle with a fixed test clock.
