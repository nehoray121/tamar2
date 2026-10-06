# User management acceptance harness

This harness uses real Chrome, HTTP endpoints and a fresh disposable MongoDB replica set. It must run only against the current checkout and its own runtime. It never connects to the usual developer database. The app uses the `tamar_dev` database name because the supported local synthetic seed requires that name; the Mongo process, port and storage are separate.

Required local tools: Node 24, installed root/server dependencies, installed Chrome and MongoDB at `C:/Program Files/MongoDB/Server/8.3/bin/mongod.exe`. Ports 38623 through 38627 must be free. Runtime startup checks them, starts an owned mongod, verifies its actual dbPath/port/replica set and an empty database inventory before seeding.

Create a new run pointer with an absolute output directory, never reuse a previous run's private database. For example from repository root in PowerShell:

```powershell
$qaStamp = (Get-Date).ToUniversalTime().ToString('yyyyMMddTHHmmssZ')
$qaOutput = Join-Path (Get-Location).Path "artifacts/user-management-delete-create/$qaStamp/candidate"
New-Item -ItemType Directory -Force "$qaOutput/private", "$qaOutput/assertions", "$qaOutput/screenshots", "$qaOutput/logs" | Out-Null
@{ runId = "$qaStamp-candidate"; output = $qaOutput } | ConvertTo-Json | Set-Content e2e/user-management-delete-create/active-run.json -Encoding utf8
node e2e/user-management-delete-create/runtime.cjs
```

The runtime remains in the foreground after its bounded startup reaches `ready`. In another terminal, against the same recorded source candidate:

```powershell
node e2e/user-management-delete-create/api-regressions.cjs
node node_modules/@playwright/test/cli.js test --config=e2e/user-management-delete-create/audit.config.cjs candidate.spec.cjs
node --test tamar-server/tests/user-management-delete-create-authorization.test.js
node e2e/user-management-delete-create/collect.cjs
node e2e/user-management-delete-create/stop.cjs
```

All fetches, browser actions, seed, transaction operations and startup stages have bounded deadlines. Run each command under a bounded external supervisor when automating the full run. `USEROPS_STAGE` can select one named API stage for diagnosis, and the JSON summary records the selection; selected-stage success is not full-suite acceptance.

`stop.cjs` verifies the run ownership file and writes a stop request to the owned temporary directory. The live runtime then stops its owned process handles. It neither kills by process name/port nor removes databases or files. Preserve the disposable directory privately if needed for investigation. Do not package it.

The baseline reproduction is `before.spec.cjs`, and additionally requires the recorded baseline source tree and a pointer whose runId ends in `-before`. The baseline tree is private and is not a dependency-free reconstruction artifact. Set `TAMAR_E2E_RUN_POINTER` and `TAMAR_E2E_APP_ROOT` before starting a separate baseline runtime; the candidate runtime must first be stopped because ports are exclusive. Do not run the baseline spec against the new production code.

The candidate browser tests inject only explicit transport 503 failures and response delay to exercise draft/confirmation recovery. All successful writes and persistence checks use the actual backend and MongoDB. The API tests perform actual unauthorized/invalid/concurrent requests. The refresh failure scenario restores only one obsolete synthetic session fixture in the owned temporary session file to model a crash before post-commit cleanup; its credential values remain in memory/private storage and are never evidence. Authorization unit tests are pure tests, separately labeled from integration.

Evidence JSON redacts token/identity fields and numeric identifiers. Screenshots mask personal-number form inputs. Logs must be collected with `collect.cjs`; never package raw logs, session storage, private runtime directories, environment secrets or raw databases. Synthetic fixture numbers in test source are test constants, not real-account input. Review every artifact before the acceptance ZIP.

At 2026-10-04T08:30Z final acceptance was paused because an unrelated concurrent identity migration changed production identity/hash contracts while the candidate server was already running. A source-consistent final restart and the complete suites remain required; see the run's `candidate/QA-REPORT.md`.
