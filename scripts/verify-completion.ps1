param(
  [switch]$Once,
  [int]$Attempts = 12,
  [int]$IntervalSeconds = 30,
  [string[]]$BaseUrls = @(
    "https://cephalon-veyl.c0def4ce.workers.dev",
    "https://ordis-bot.c0def4ce.workers.dev"
  ),
  [string]$StatusPath = ""
)

Set-StrictMode -Version Latest

$repo = Split-Path -Parent $PSScriptRoot
if (-not $StatusPath) {
  $StatusPath = Join-Path ([System.IO.Path]::GetTempPath()) "cephalon-veyl-verification.json"
}

function Get-Tail([string]$text, [int]$length = 400) {
  if (-not $text) { return "" }
  $clean = ($text -replace "\s+", " ").Trim()
  if ($clean.Length -le $length) { return $clean }
  return $clean.Substring($clean.Length - $length)
}

function Add-Result {
  param(
    [System.Collections.Generic.List[object]]$Results,
    [string]$Name,
    [bool]$Passed,
    [string]$Detail = ""
  )
  $Results.Add([pscustomobject]@{
    name = $Name
    passed = $Passed
    detail = (Get-Tail $Detail)
  }) | Out-Null
  $label = if ($Passed) { "PASS" } else { "FAIL" }
  Write-Host "[$label] $Name$(if ($Detail) { " :: $(Get-Tail $Detail 180)" })"
}

function Run-Command {
  param([string]$Name, [string]$File, [string[]]$Arguments)
  $output = & $File @Arguments 2>&1 | Out-String
  $code = $LASTEXITCODE
  Add-Result $Results $Name ($code -eq 0) "exit=$code $(Get-Tail $output 300)"
}

function Test-LiveUrl {
  param([System.Collections.Generic.List[object]]$Results, [string]$BaseUrl)

  try {
    $health = Invoke-RestMethod -Uri "$BaseUrl/health" -TimeoutSec 15
    Add-Result $Results "health $BaseUrl" ($health.status -eq "ok") "status=$($health.status) source=$($health.worldStateSource)"
  } catch {
    Add-Result $Results "health $BaseUrl" $false $_.Exception.Message
  }

  try {
    $cacheBust = [DateTime]::UtcNow.Ticks
    $html = (Invoke-WebRequest -Uri "$BaseUrl/?verify=$cacheBust" -UseBasicParsing -TimeoutSec 15).Content
    $dark = $html -match 'content="#08090b"'
    $skip = $html -match 'skip-link'
    $main = $html -match 'id="mainContent"'
    Add-Result $Results "theme $BaseUrl" ($dark -and $skip -and $main) "dark=$dark skipLink=$skip mainContent=$main"
  } catch {
    Add-Result $Results "theme $BaseUrl" $false $_.Exception.Message
  }

  try {
    $cacheBust = [DateTime]::UtcNow.Ticks
    $html = (Invoke-WebRequest -Uri "$BaseUrl/?verify=$cacheBust" -UseBasicParsing -TimeoutSec 15).Content
    $noPersonalInvite = $html -notmatch 'discord\.gg/4m3Ya3Yqz9'
    $hasInstallLink = $html -match 'discord\.com/oauth2/authorize\?client_id=1579898887999725610'
    $noWidget = $html -notmatch 'discord\.com/widget\?id=1580170561798283457'
    Add-Result $Results "discord link $BaseUrl" ($noPersonalInvite -and $hasInstallLink -and $noWidget) "noPersonalInvite=$noPersonalInvite installLink=$hasInstallLink noWidget=$noWidget"
  } catch {
    Add-Result $Results "discord link $BaseUrl" $false $_.Exception.Message
  }

  try {
    $world = Invoke-RestMethod -Uri "$BaseUrl/api/worldstate" -TimeoutSec 15
    $ok = ($null -ne $world.alerts) -and ($null -ne $world.fissures) -and ($null -ne $world.sortie)
    Add-Result $Results "worldstate $BaseUrl" $ok "alerts=$($world.alerts.Count) fissures=$($world.fissures.Count) sortie=$($null -ne $world.sortie)"
  } catch {
    Add-Result $Results "worldstate $BaseUrl" $false $_.Exception.Message
  }
}

function Invoke-Verification {
  $Results = [System.Collections.Generic.List[object]]::new()

  Run-Command "syntax app.js" "node" @("--check", (Join-Path $repo "app.js"))
  Run-Command "syntax worker index.js" "node" @("--check", (Join-Path $repo "bot/src-workers/index.js"))
  Run-Command "syntax clan.js" "node" @("--check", (Join-Path $repo "bot/src-workers/clan.js"))
  Run-Command "syntax commands/clan.js" "node" @("--check", (Join-Path $repo "bot/src-workers/commands/clan.js"))
  Run-Command "syntax clan-interactions.js" "node" @("--check", (Join-Path $repo "bot/src-workers/clan-interactions.js"))

  $testOutput = & npm --prefix (Join-Path $repo "bot") test 2>&1 | Out-String
  $testCode = $LASTEXITCODE
  Add-Result $Results "full bot test suite" ($testCode -eq 0) "exit=$testCode $(Get-Tail $testOutput 300)"

  $siteOutput = & node --test (Join-Path $repo "bot/test/site-design.test.js") 2>&1 | Out-String
  $siteCode = $LASTEXITCODE
  Add-Result $Results "site design tests" ($siteCode -eq 0) "exit=$siteCode $(Get-Tail $siteOutput 300)"

  foreach ($baseUrl in $BaseUrls) {
    Test-LiveUrl -Results $Results -BaseUrl $baseUrl.TrimEnd("/")
  }

  $allPassed = -not ($Results | Where-Object { -not $_.passed })
  $status = [pscustomobject]@{
    checkedAt = (Get-Date).ToUniversalTime().ToString("o")
    allPassed = $allPassed
    passed = @($Results | Where-Object { $_.passed }).Count
    failed = @($Results | Where-Object { -not $_.passed }).Count
    results = @($Results)
  }
  $status | ConvertTo-Json -Depth 6 | Set-Content -Path $StatusPath
  Write-Host "Status written to: $StatusPath"
  return $allPassed
}

$attempt = 0
while ($true) {
  $attempt++
  Write-Host "Verification attempt $attempt"
  if (Invoke-Verification) {
    Write-Host "ALL CHECKS PASSED"
    exit 0
  }
  if ($Once -or $attempt -ge $Attempts) {
    Write-Host "CHECKS FAILED after $attempt attempt(s)"
    exit 1
  }
  Write-Host "Retrying in $IntervalSeconds seconds..."
  Start-Sleep -Seconds $IntervalSeconds
}
