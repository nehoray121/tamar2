$ErrorActionPreference = 'Stop'
$auditRun = Get-Content -LiteralPath $env:TAMAR_E2E_RUN_POINTER -Raw | ConvertFrom-Json
$auditOut = $auditRun.output
foreach ($auditEvidence in @('manifests/process-stop-before.json','PROCESS-STOP.json')) { if (Test-Path -LiteralPath (Join-Path $auditOut $auditEvidence)) { throw 'Existing process-stop evidence; retry refused' } }
function Write-AuditNewJson($AuditPath, $AuditValue) {
  $auditBytes = [Text.UTF8Encoding]::new($false).GetBytes(($AuditValue | ConvertTo-Json -Depth 12))
  $auditStream = [IO.File]::Open($AuditPath, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write)
  try { $auditStream.Write($auditBytes, 0, $auditBytes.Length) } finally { $auditStream.Dispose() }
}
$auditRuntime = Get-Content -LiteralPath (Join-Path $auditOut 'RUNTIME-PROCESSES.json') -Raw | ConvertFrom-Json
$auditApp = Get-Content -LiteralPath (Join-Path $auditOut 'private/runtime.json') -Raw | ConvertFrom-Json
$auditReplicas = @('regression','migration') | ForEach-Object { Get-Content -LiteralPath (Join-Path $auditOut "private/runtime-$_.json") -Raw | ConvertFrom-Json }
if ($auditRuntime.runId -ne $auditRun.runId -or $auditApp.runId -ne $auditRun.runId -or $auditRuntime.ownerPid -ne $auditApp.pid) { throw 'Application ownership mismatch' }
$auditAppOwner = Get-Content -LiteralPath (Join-Path $auditApp.temporary 'owner.json') -Raw | ConvertFrom-Json
if ($auditAppOwner.runId -ne $auditRun.runId -or $auditAppOwner.pid -ne $auditApp.pid -or [IO.Path]::GetFullPath($auditRuntime.temporary) -ne [IO.Path]::GetFullPath($auditApp.temporary)) { throw 'Application owner file or temporary path mismatch' }
$auditProcesses = @(Get-CimInstance Win32_Process)
$auditOwners = @([pscustomobject]@{ ownerPid=$auditApp.pid; temporary=$auditApp.temporary; mongoPid=($auditRuntime.processes | Where-Object label -eq 'mongo' | Select-Object -First 1).pid; dbPath=(Join-Path $auditApp.temporary 'mongo'); script='system-users-acceptance/runtime.cjs' })
foreach ($auditReplica in $auditReplicas) {
  $auditStored = Get-Content -LiteralPath (Join-Path $auditReplica.temporary 'owner.json') -Raw | ConvertFrom-Json
  if ($auditReplica.runId -ne $auditRun.runId -or $auditStored.runId -ne $auditRun.runId -or $auditStored.ownerPid -ne $auditReplica.ownerPid -or $auditStored.mongoPid -ne $auditReplica.mongoPid) { throw 'Replica ownership mismatch' }
  $auditOwners += [pscustomobject]@{ ownerPid=$auditReplica.ownerPid; temporary=$auditReplica.temporary; mongoPid=$auditReplica.mongoPid; dbPath=$auditReplica.dbPath; script='system-users-acceptance/mongo-runtime.cjs' }
}
foreach ($auditOwner in $auditOwners) {
  $auditOwnerProcess = $auditProcesses | Where-Object ProcessId -eq $auditOwner.ownerPid
  $auditMongo = $auditProcesses | Where-Object ProcessId -eq $auditOwner.mongoPid
  if (-not $auditOwnerProcess -or $auditOwnerProcess.Name -ne 'node.exe' -or -not $auditOwnerProcess.CommandLine.Replace('\','/').Contains($auditOwner.script)) { throw 'Live owner identity unavailable or changed' }
  if (-not $auditMongo -or $auditMongo.Name -ne 'mongod.exe' -or $auditMongo.ParentProcessId -ne $auditOwner.ownerPid -or -not $auditMongo.CommandLine.Contains($auditOwner.dbPath)) { throw 'Live Mongo ownership unavailable or changed' }
  if ($auditOwner.mongoPid -eq 8676 -or $auditOwner.ownerPid -eq 8676) { throw 'Regular Mongo refused' }
  $auditStop = Join-Path $auditOwner.temporary 'stop'
  if (Test-Path -LiteralPath $auditStop) { throw 'Stop signal already exists; do not repeat cleanup' }
}
$auditRegularBefore = $auditProcesses | Where-Object ProcessId -eq 8676 | Select-Object ProcessId,ParentProcessId,Name,CreationDate
$auditRegularPortBefore = @(Get-NetTCPConnection -State Listen -LocalPort 27017 -ErrorAction SilentlyContinue | Select-Object LocalAddress,LocalPort,OwningProcess)
if (-not $auditRegularBefore -or -not ($auditRegularPortBefore | Where-Object OwningProcess -eq 8676)) { throw 'Regular Mongo baseline not present; stop audit for review' }
$auditTracked = @($auditOwners.ownerPid)
do {
  $auditDiscovered = @($auditProcesses | Where-Object { $_.ParentProcessId -in $auditTracked -and $_.ProcessId -notin $auditTracked } | Select-Object -ExpandProperty ProcessId)
  $auditTracked += $auditDiscovered
} while ($auditDiscovered.Count -gt 0)
$auditBefore = [ordered]@{ at=[DateTime]::UtcNow.ToString('o'); runId=$auditRun.runId; command=$MyInvocation.Line; script=$PSCommandPath; scriptSha256=(Get-FileHash -LiteralPath $PSCommandPath -Algorithm SHA256).Hash; hostExecutable=(Get-Process -Id $PID).Path; powerShellVersion=$PSVersionTable.PSVersion.ToString(); method='Verified live owner command, Mongo parent and unique dbPath; write only each owner temporary/stop. Owners stop their own child handles. No PID/name/port kill command.'; owners=$auditOwners; ownedProcesses=@($auditProcesses | Where-Object ProcessId -in $auditTracked | Select-Object ProcessId,ParentProcessId,Name,CommandLine,CreationDate); regularMongo=$auditRegularBefore; regularListeners=$auditRegularPortBefore }
Write-AuditNewJson (Join-Path $auditOut 'manifests/process-stop-before.json') $auditBefore
foreach ($auditOwner in $auditOwners) { $auditSignalBytes=[Text.UTF8Encoding]::new($false).GetBytes($auditRun.runId); $auditSignalStream=[IO.File]::Open((Join-Path $auditOwner.temporary 'stop'),[IO.FileMode]::CreateNew,[IO.FileAccess]::Write); try { $auditSignalStream.Write($auditSignalBytes,0,$auditSignalBytes.Length) } finally { $auditSignalStream.Dispose() } }
$auditDeadline = [DateTime]::UtcNow.AddSeconds(45)
do {
  $auditRemaining = @(Get-Process -Id $auditTracked -ErrorAction SilentlyContinue)
  if ($auditRemaining.Count -eq 0) { break }
  Start-Sleep -Milliseconds 250
} while ([DateTime]::UtcNow -lt $auditDeadline)
$auditAfter = @(Get-CimInstance Win32_Process)
$auditRegularAfter = $auditAfter | Where-Object ProcessId -eq 8676 | Select-Object ProcessId,ParentProcessId,Name,CreationDate
$auditPorts = @($auditApp.ports.PSObject.Properties.Value) + @($auditReplicas.port) + @($auditApp.smtpPort,38528)
$auditListenersRemaining = @(Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue | Where-Object LocalPort -in $auditPorts | Select-Object LocalAddress,LocalPort,OwningProcess)
$auditRegularPortAfter = @(Get-NetTCPConnection -State Listen -LocalPort 27017 -ErrorAction SilentlyContinue | Select-Object LocalAddress,LocalPort,OwningProcess)
$auditRetained = @($auditOwners | ForEach-Object { [pscustomobject]@{ path=$_.dbPath; exists=(Test-Path -LiteralPath $_.dbPath) } })
$auditSameRegular = $auditRegularAfter -and $auditRegularBefore.CreationDate -eq $auditRegularAfter.CreationDate -and $auditRegularBefore.ParentProcessId -eq $auditRegularAfter.ParentProcessId -and ($auditRegularPortAfter | Where-Object OwningProcess -eq 8676)
$auditResult = [ordered]@{ at=[DateTime]::UtcNow.ToString('o'); runId=$auditRun.runId; aggregate=$auditRun.aggregate; status=$(if ($auditRemaining.Count -eq 0 -and $auditListenersRemaining.Count -eq 0 -and $auditSameRegular -and -not ($auditRetained | Where-Object { -not $_.exists })) { 'PASS' } else { 'REVIEW_REQUIRED' }); beforeEvidence='manifests/process-stop-before.json'; signaledOwners=$auditOwners; remainingOwnedProcessIds=@($auditRemaining.Id); remainingOwnedPortListeners=$auditListenersRemaining; regularMongoUnchanged=[bool]$auditSameRegular; regularMongoAfter=$auditRegularAfter; regularListenersAfter=$auditRegularPortAfter; dataDirectoriesRetained=$auditRetained; deletionAttempted=$false; stopMechanism='Run-specific stop files; owner processes use their existing owned-child handles'; independentAuthDiagnosticStopped=(Get-Content -LiteralPath (Join-Path $auditOut 'assertions/isolated-local-auth-diagnostic.json') -Raw | ConvertFrom-Json).serverStopped }
Write-AuditNewJson (Join-Path $auditOut 'PROCESS-STOP.json') $auditResult
$auditResult | ConvertTo-Json -Depth 10
if ($auditResult.status -ne 'PASS') { exit 1 }
