# Isolated responsive browser tests

These tests serve synthetic, in-memory data at **http://127.0.0.1:5195**. They do not run a backend, connect to MongoDB, authenticate as a real user, or test physical persistence. Do not point them at the normal application. The fixture server blocks outbound sockets/HTTP/fetch, rejects unknown API routes, and serves a test-only authentication provider. Browser tests reject external requests. Production authentication code is unchanged.

Use a separate source copy with the exact committed lockfile and its installed development dependencies. Chrome must be installed. Run from that copy with Node 24, using an output directory outside the watched source. The output environment variable is required, and each invocation needs a fresh directory to preserve failed evidence.

```powershell
$env:TAMAR_RESPONSIVE_OUTPUT = 'C:/temp/tamar-responsive/server'
node e2e/responsive-viewport/server.cjs
```

In a second terminal, while that owned fixture server is running:

```powershell
$env:TAMAR_RESPONSIVE_OUTPUT = 'C:/temp/tamar-responsive/final-browser'
$env:TAMAR_RESPONSIVE_PHASE = 'after'
$env:TAMAR_DRAWER_PHASE = 'after'
$env:TAMAR_RESPONSIVE_FINAL = '1'
node node_modules/@playwright/test/cli.js test --config playwright.responsive-viewport.config.cjs
```

The default is one worker, no retries. For two independent other-page shards, run `other-pages.spec.cjs --fully-parallel --workers=1 --shard=1/2` and `other-pages.spec.cjs --fully-parallel --workers=1 --shard=2/2` in separate terminals with distinct fresh output directories. Verify the union matches discovery exactly. The installed Playwright version caps this project at one worker even if global `--workers=2` is supplied. Keep native zoom and other browser suites serialized. `TAMAR_RESPONSIVE_FINAL=1` rejects application source changes during each case. JSON reports, screenshots, geometry, source manifests, transport events and failed traces are saved under the supplied output. For the eight original 1208-by-588/500 Dashboard baseline combinations, set `TAMAR_RESPONSIVE_PHASE=baseline` and explicitly select `dashboard.spec.cjs`; other test files are not disabled by that variable. Baseline mode is not full acceptance.

The main matrix has ten viewport sizes, both themes, and empty/populated data (40 cases). Populated fixtures contain 36 synthetic tickets and eight synthetic users. Additional cases cover 14 other page surfaces at five sizes in both themes, Control Center tabs/date filters/drawers, keyboard exclusion of closed drawers, maximum-axis value chips, repeated resizing/theme changes, short desktop New Inquiry field scrolling and local edits without publishing, and geometry policy fixtures. Mobile sidebar open/close is exercised only where the application supports that control; desktop layout is tested as implemented.

`native-zoom.spec.cjs` creates its own temporary Chrome profile outside the source tree, uses the real Chrome Appearance page zoom setting at 125% and 150%, verifies DPR/inner-width/unchanged outer bounds and screenshot pixels, then resets its own zoom and closes its own context. CSS scaling or deviceScaleFactor is not used as a substitute. This is a headed test and needs a desktop display. It does not alter the user's browser profile.

For manual review use `http://127.0.0.1:5195/?data=empty&theme=light` or `?data=populated&theme=dark`. A `view` query selects the supported synthetic screen. All fixture state is ephemeral. Stop only the server started by this command when finished.

Rubik and Assistant are served locally for identical automated and manual rendering. `font-assets/MANIFEST.json` records the original public Google Fonts CSS URL, each public woff2 URL, byte counts and SHA-256 hashes. The fixture-only Vite transform replaces the production Google Fonts import with those same downloaded font bytes; production font source is not changed. The public source families are available at https://fonts.google.com/specimen/Rubik and https://fonts.google.com/specimen/Assistant. The unaltered upstream SIL Open Font License 1.1 notices are bundled as [Assistant-OFL.txt](font-assets/Assistant-OFL.txt) and [Rubik-OFL.txt](font-assets/Rubik-OFL.txt). Their upstream URLs and hashes are recorded in `font-assets/LICENSE-PROVENANCE.json`.

The synthetic New Inquiry bootstrap reserves a display number in memory through its fixture endpoint. Tests record that exact reservation request and response, then assert that priority, description and template-picker interactions add no mutation request. Intentional ellipsized combobox values require an exact full title; audit cells require each full value to be accessible and visibly reachable in the row details. Unexpected transport failures remain failures. Control cases retain a passive caller-signal observer for diagnostics without filtering failures; it forwards the caller's fetch arguments, signal and promise unchanged. Its timestamps, abort stack, request IDs and completed responses distinguish a caller cancellation from a transport failure if one recurs.

The four shared PortalMenu consumer cases use only `fixture=portal`, adding twelve in-memory category records through GET responses. Cases without an explicit variant use the default fixture. These cases check sort, priority, category filtering and row category-menu reachability; they never assign a category or mutate a ticket. The current source disables its pin-filter dropdown (`showPinFilter=false`), whose absence is explicitly recorded instead of claiming that branch was exercised.

The board transition tests include a pure readiness policy case and one explicit cancellation mechanism case. Ordinary page audits wait for the selected board, completed current item/category bodies, every observed request generation to drain, and a 250ms fixture settle interval; they still reject unexpected failures. The separate negative case deliberately holds two synthetic Received responses before browser headers, switches to Sent, and asserts exactly two caller cancellations plus successful replacement data and no stale rendered ticket number after late release. Those raw expected cancellations are retained and are not treated as a blanket allowance or as a reproduction of historical post-header timing. It uses a 30-second budget, a 15-second emergency release watchdog that must not fire, and releases its own intercepted routes. Other test timeouts are unchanged.

Control date-axis tests measure the actual SVG text and per-character bounds after loaded fonts and real scrolling, including the screen transformation rather than nominal font size alone. Four endpoint cases cover 390×740 and 1208×500 in both themes. Six additional cases use GET-only `axis7`, `axis14`, and `axis30` fixture variants in both themes, resize from narrow to wide, and exercise every data marker's full date/value tooltip. Each tooltip must remain visible with the same values after two animation frames plus 100ms, with the pointer still hitting its interactive marker. Axis density may reduce ticks to keep labels readable, while retaining both endpoints and every datum/tooltip. The original chart height, `max(250px, width / 3)`, is also asserted. The default fixture is unchanged. These ten cases keep the existing 60-second budget and reject clipping, overlap, or effective text smaller than 10 CSS pixels in either axis.
