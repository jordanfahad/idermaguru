param([Parameter(Mandatory=$true)][string]$Name, [Parameter(Mandatory=$true)][string]$Program, [string[]]$Arguments)
$ErrorActionPreference = 'Continue'
$work = Join-Path (Get-Location) '.agent-bus/work/dg-release1-review-20261206'
if (Test-Path -LiteralPath '.agent-bus/state/STOP') { throw 'STOP present.' }
if ((git branch --show-current) -ne 'codex/dg-release1-review-20261206') { throw 'Unexpected branch.' }
$env:NODE_OPTIONS = '--require=' + (Join-Path $work 'offline.cjs')
$env:NO_COLOR = '1'
$started = [DateTime]::UtcNow
& $Program @Arguments *> (Join-Path $work ($Name + '.log'))
$code = $LASTEXITCODE
if (Test-Path -LiteralPath '.agent-bus/state/STOP') { throw 'STOP present; check finished but metadata not written.' }
@{ command = $Program; arguments = $Arguments; exit = $code; started = $started.ToString('o'); elapsedSeconds = ([DateTime]::UtcNow - $started).TotalSeconds } | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath (Join-Path $work ($Name + '.result.json')) -Encoding UTF8
Get-Content -LiteralPath (Join-Path $work ($Name + '.log')) -Tail 32
Write-Output ('Observed exit code: ' + $code)
exit $code
