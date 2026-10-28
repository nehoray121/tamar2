# Dashboard restoration checks

Run these only from an isolated copy with its own lockfile-exact frontend dependencies and Node 24. Use a fresh absolute evidence directory for every run. The synthetic fixture binds only `127.0.0.1:5195`; never point these tests at the normal application or database.

The fixture server denies outbound Node connections, serves local Rubik/Assistant font assets from `../responsive-viewport/font-assets`, and keeps each browser context's API/session state in a separate in-memory cookie session. `server.cjs` exercises the actual local login form and development toolbar with synthetic personal number `9090909`. It changes no authentication source and proves neither real authentication nor persistence. The standard variant is `../responsive-viewport/server.cjs` and uses the existing synthetic provider bootstrap.

In PowerShell, from the isolated source root:

```powershell
$env:TAMAR_RESPONSIVE_OUTPUT = 'C:/absolute/fresh/server-evidence'
node e2e/dashboard-restoration/server.cjs
```

In another terminal, select a fresh output and explicit mode:

```powershell
$env:TAMAR_RESPONSIVE_OUTPUT = 'C:/absolute/fresh/test-evidence'
$env:TAMAR_DASHBOARD_RESTORATION_MODE = 'candidate'
$env:TAMAR_DASHBOARD_LOCAL_LOGIN = '1'
$env:TAMAR_DASHBOARD_BASELINE = 'C:/absolute/matched/baseline-evidence'
$env:TAMAR_RESPONSIVE_FINAL = '1'
node node_modules/@playwright/test/cli.js test --config playwright.dashboard-restoration.config.cjs restoration.spec.cjs --workers=1
```

To capture the reference, use a separate source copy with only the Dashboard responsive import/class removed, retaining the original global and period styles, set mode `baseline`, and run the same 28 cases. Baseline completion records observations; original clipping is deliberately retained and is not reported as correct geometry. Local-toolbar and standard-provider runs require their own matching reference directories.

The 28-case matrix covers seven viewports, both themes and empty/populated data. It compares paint, typography, padding and gaps; desktop page/main/document remain fixed, with only necessary original-minimum stage scrolling allowed. Chart/list wheel tests require actual reachable content and fixed headers. Three explicitly reviewed compact legend changes at widths at most 420 are recorded individually: column gap 12→4px and each inline padding 14→10px. Every other measured appearance token remains exact. A separate scoped chart-shell spacing correction removes the original5px bottom gap only inside `.dashboard-main-v4b`, preventing padding-only scrollbars; computed top0px and left/right5px remain, and the full expanded period retains bottom5px. The tests record actual ancestry and all four padding values independently of the original appearance groups.

Run `interactions.spec.cjs` for four expansion, last-row, pagination, drilldown and resize scenarios; `stress.spec.cjs` for aggregate typography at 390/420/1208 with three/four-digit counts and 100%; and all three `*-policy.spec.cjs` files for positive and negative visibility/scroll fixtures. Run `short-toolbar.spec.cjs` separately for two additional 1208×500 empty/theme cases with the actual49px local toolbar, tick line-box checks and original432px stage-content budget; these are geometry/scroll checks without a same-size appearance baseline and do not change the28-case matrix. Stress changes only synthetic GET responses and makes no analytics-consistency claim. `focused-observation.spec.cjs` is diagnostic capture only: its successful completion is not layout acceptance.

All tests keep 60-second case limits, 15-second expectations and zero retries. Fresh contexts and per-context server sessions permit at most two explicitly coordinated workers. Preserve failed output and source identities before changing a candidate. The unchanged historical 45-case run and its failures are preserved in the recovery evidence. The three affected `responsive-viewport` scenario files now use an async restoration adapter at their six existing geometry assertion sites. Raw legacy measurements and every other assertion remain intact; exactly two whole-content/card containment rules require the stronger real scrollport, complete label/chip/pager reachability, edge-hit and fixed-outer proof. Run these amended 45 cases against the standard fixture, and run `affected-policy.spec.cjs` for positive scrolling plus hidden-port, unrelated-failure and cardinality rejection.

Stop only the fixture process launched for this run and its verified owned child processes. Do not enumerate or stop normal Tamar services. Font provenance and unmodified SIL OFL notices remain in [the existing fixture documentation](../responsive-viewport/README.md) and its font-assets directory.
