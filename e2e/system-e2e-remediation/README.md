# Full Tamar system revalidation runner

Run from the complete integrated working tree, including its existing uncommitted and untracked application work. First preserve a complete `BASELINE.json` with `hashes` in a **new** output directory. Then:

```powershell
node e2e/system-e2e-remediation/run.cjs --output artifacts/system-e2e-revalidation/<run-id>
```

The command refuses prior acceptance output, `--visual-followup`, and `--grep`. It freezes application/server sources, all tests/e2e/scripts and root configuration, enumerates the complete selected browser suite without starting an app, and records `SELECTED-TESTS.json`. The enumeration-only metadata cannot execute a fixture. Only the two category component production files may differ from the complete starting working-tree baseline; previous accepted dirty source is preserved. Documentation and evidence are outside the frozen candidate. Build output goes to `private/build`; the user's root `tamar-front/dist` is hashed before/after and retained.

The final sequence is: enumeration; fresh runtime readiness; current frontend script; current server script; ten current server tests omitted from that script; focused remediation/input/editor tests plus remaining current frontend/root test files; supervision unit tests; one isolated production build; preview readiness; the complete browser suite; verified owned cleanup. Server tests use `tamar_test` on the same new private Mongo instance; UI journeys use freshly seeded `tamar_dev`. Primary successful business endpoints use real application/backend/persistence. Fault injections and observer probes are explicitly labeled.

Required installed tools/dependencies: Node and existing package dependencies, Chrome and Edge, and `C:/Program Files/MongoDB/Server/8.3/bin/mongod.exe`. The runner starts a new empty disposable Mongo replica set, supported local numeric authentication, actual backend/frontend and unmodified standalone SLA worker. It refuses occupied ports 38323–38327, records ownership, never connects to the normal development database, and never deletes retained temporary storage. Do not run two runtimes concurrently. No dependencies or Windows power settings are changed.

## Finite plan, progress, cancellation

`RUN-PLAN.json` is written before subprocess launch, then receives the selected count before runtime startup. Defaults in milliseconds:

| Stage | Absolute budget | Meaningful inactivity |
|---|---:|---:|
| Enumeration | 60000 | 60000 |
| Runtime startup | 120000 | Overall startup deadline |
| Frontend suite | 180000 | 90000 |
| Server suite | 360000 | 90000 |
| Additional current server tests | 360000 | 90000 |
| Focused/current remaining tests | 180000 | 90000 |
| Harness unit tests | 90000 | 90000 |
| Production build | 90000 | 90000 |
| Build preview startup | 30000 | Overall startup deadline |
| Complete browser suite | 3600000 | 480000 |
| Owned cleanup | 60000 | Aggregate deadline |
| Whole run, including cleanup reserve | 4800000 | Stage budgets above |

The prior 120 passing browser cases took 1329832ms (22m10s), excluding two historical host-sleep interruptions. The 60-minute browser cap includes expanded breakpoint/menu combinations, new workflows, collection and finite margin. SLA-F03 explicitly allows the genuine 300000ms worker cycle within its 420000ms test timeout; its potentially quiet wait is not classified as a hang by the 480000ms inactivity budget. Exact wall-clock deadlines are never renewed by child output or heartbeats. The overall work deadline reserves the final configured cleanup budget.

Set `TAMAR_E2E_<NAME>_MS` to override positive finite budgets (`ENUMERATE`, `RUNTIME_STARTUP`, `FRONTEND`, `SERVER`, `SERVER_EXTRA`, `FOCUSED`, `HARNESS`, `BUILD`, `PREVIEW`, `BROWSER`, `CLEANUP`, `OVERALL`, `INACTIVITY`, `BROWSER_INACTIVITY`). Accepted values are 1000..86400000ms. Preserve any overrides with the run plan. A stage's command deadline ends useful execution; a separate bounded stop operation records its shutdown duration.

`progress.jsonl` has approximately 30-second supervisor heartbeats plus meaningful child/scenario progress. Heartbeats never count as meaningful progress. Current scenario, completed/remaining counts, elapsed time and last meaningful time are separate. `stages.jsonl`/`attempts/commands.jsonl` record command, PID, start/end, exit code, budgets and log path; failures preserve the original nonzero exit. Timer gaps record possible host sleep/resume or scheduler starvation without pretending to prove which occurred.

Cancel with Ctrl+C or create `<output>/private/CANCEL`. Timeouts/cancellation produce bounded 32KiB log tails, `timeouts.jsonl`, `RUN-ERROR.json`, `RUN-RESULT.json` and `RESUME.md`; no timeout is converted to PASS. Every exit writes final hashes and root-dist preservation evidence. Replays require a fresh output and retain the original attempt's result.

Long-lived services use launch/readiness/registered ownership/stop separately from finite commands. Stops use owned ChildProcess handles; Windows descendants require a live root ancestry snapshot plus root creation-time validation, and every descendant PID/parent/creation identity is rechecked before stopping. No process is targeted by port/name. `OWNED-PROCESSES.json` records actual outcomes and remaining listeners; retained listeners are reported, never blindly terminated. Read-only bounded SLA lease polling precedes the test-only owned worker stop/restart control. The worker runs its original startup catch-up and five-minute cadence; no production worker or DB state is rewritten.

## Event collection boundary

Collectors attach before new browser contexts are returned, including auxiliary tabs and production-build smoke. Separately launched Chrome/Edge instances explicitly register with `observeBrowser`. Collection records page ownership, exact expected-denial declarations, console/page errors, unhandled rejections, failed requests, API/error responses and lifecycle. Fixture teardown closes every registered context before the final snapshot so canceled teardown requests remain visible. Any earlier navigation, failed teardown or unregistered browser remains an explicit coverage exclusion.

Settings requests additionally observe their existing AbortSignal in test-only instrumentation. Original fetch arguments, `this`, return promise, errors and cancellation remain unchanged. No payload, header, credential or token is collected. Each aborted request retains request ID, path, timing, nearby scenario markers/navigation/teardown and observed cancellation stack. Timing alone remains `UNKNOWN`; source/UI/persistence evidence must establish harmless cancellation separately. No blanket `ERR_ABORTED` ignore exists. Collector self-test pages carry `SYNTHETIC_OBSERVER_SELF_TEST` ownership labels and are not product-error evidence.

Native zoom remains a separate bounded supported-tool verification. Viewport emulation, OS scaling, CSS zoom or transforms cannot establish 125%/150% native browser zoom. The existing numeric local-auth contract remains unchanged; unsupported alphanumeric fixtures remain blocked.

Run focused harness checks without a database/browser:

```powershell
node --test e2e/system-e2e-remediation/supervision.test.cjs e2e/system-e2e-remediation/event-collector.test.cjs
```

The regression checks cover success, original nonzero exit, silent hangs, inactivity versus heartbeats, continuing-output hard deadlines, cancellation, throwing/hung shutdown callbacks, timer/listener cleanup and verified ancestry. Exit 0 from the full runner means command execution passed; product acceptance and coverage completeness still require the recorded scenario-group map, screenshots and independent review. Do not inherit historical PASS results.
