param([Parameter(Mandatory=$true)][string]$RunPointer)
$ErrorActionPreference = 'Stop'
$tamarGuardRun = Get-Content -LiteralPath $RunPointer -Raw | ConvertFrom-Json
if ($tamarGuardRun.architecture -ne 'multi-db-v1') { throw 'Explicit multi-database acceptance run required' }
$tamarGuardPrivate = Join-Path $tamarGuardRun.output 'private'
$tamarGuardEvents = Join-Path $tamarGuardRun.output 'manifests\keep-awake.jsonl'
if (Test-Path -LiteralPath $tamarGuardEvents) { throw 'Guard evidence already exists' }
Add-Type @'
using System.Runtime.InteropServices;
public static class TamarMultiDbPower {
  [DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint flags);
}
'@
$tamarGuardStart = [DateTime]::UtcNow
$tamarGuardDeadline = $tamarGuardStart.AddHours(4)
# This owned thread only prevents idle system sleep while the bounded run works.
# It neither changes persistent power settings nor overrides an explicit lid/sleep action.
$tamarGuardPrevious = [TamarMultiDbPower]::SetThreadExecutionState([uint32]2147483649)
if ($tamarGuardPrevious -eq 0) { throw 'Execution-state request failed' }
try {
    [pscustomobject]@{runId=$tamarGuardRun.runId;pid=$PID;status='ACTIVE';at=$tamarGuardStart.ToString('o');deadline=$tamarGuardDeadline.ToString('o');systemIdleOnly=$true} | ConvertTo-Json -Compress | Add-Content -LiteralPath $tamarGuardEvents
    while ([DateTime]::UtcNow -lt $tamarGuardDeadline -and -not (Test-Path -LiteralPath (Join-Path $tamarGuardPrivate 'stop-keep-awake'))) { Start-Sleep -Seconds 5 }
} finally {
    [void][TamarMultiDbPower]::SetThreadExecutionState([uint32]2147483648)
    [pscustomobject]@{runId=$tamarGuardRun.runId;pid=$PID;status='STOPPED';at=[DateTime]::UtcNow.ToString('o');restoredThreadExecutionState=$true} | ConvertTo-Json -Compress | Add-Content -LiteralPath $tamarGuardEvents
}
