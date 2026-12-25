param(
  [ValidateSet('start','stop','status','restart','continuous','foreground','import','package','shortcut','doctor','gemini')]
  [string]$Action = 'start',
  [string]$File,
  [string]$Account,
  [int]$Port = 0,
  [switch]$Install,
  [switch]$NoBrowser,
  [Alias('owner-import')][string]$OwnerImport = 'owner-import',
  [switch]$EnableStartup,
  [switch]$DisableStartup,
  [switch]$AtLogon
)
# ApplyPilot local program for Windows. Runs only on this computer
# (http://localhost:<port>, bound to 127.0.0.1; default port 8080, change it with
# -Port, which is saved in .env.local). Applications are prepared and submitted
# in your own signed-in Chrome or Edge through the ApplyPilot helper.
#
# Windows PowerShell 5.1 strips double quotes inside arguments passed to native
# programs, so this script never passes JavaScript source to node on the command
# line (no `node -p` / `node -e`). Keep it that way; checks/launcher.test.js
# enforces it.
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
$dataDir = Join-Path $PSScriptRoot 'data'
$envFile = Join-Path $PSScriptRoot '.env.local'
$pidFile = Join-Path $dataDir 'applypilot.pid'
$logFile = Join-Path $dataDir 'applypilot.log'
$utf8 = New-Object System.Text.UTF8Encoding $false

function Read-EnvLines { if (Test-Path -LiteralPath $envFile) { return [System.IO.File]::ReadAllLines($envFile) } return @() }
function Get-EnvValue([string[]]$lines, [string]$key) {
  foreach ($line in $lines) { if ($line -match ('^\s*' + [regex]::Escape($key) + '\s*=\s*(.*?)\s*$')) { return $Matches[1] } }
  return $null
}
function Set-EnvValues([System.Collections.IDictionary]$values) {
  $lines = New-Object 'System.Collections.Generic.List[string]'
  foreach ($existing in @(Read-EnvLines)) { $lines.Add([string]$existing) }
  foreach ($key in $values.Keys) {
    $found = $false
    for ($i = 0; $i -lt $lines.Count; $i++) {
      if ($lines[$i] -match ('^\s*' + [regex]::Escape($key) + '\s*=')) { $lines[$i] = "$key=$($values[$key])"; $found = $true }
    }
    if (-not $found) { $lines.Add("$key=$($values[$key])") }
  }
  # UTF-8 without a byte-order mark: Windows PowerShell 5.1's "utf8" adds one, which breaks the first setting.
  [System.IO.File]::WriteAllLines($envFile, [string[]]$lines, $utf8)
}
function New-Secret([int]$bytes) {
  $buffer = New-Object byte[] $bytes
  $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
  try { $rng.GetBytes($buffer) } finally { $rng.Dispose() }
  return (($buffer | ForEach-Object { $_.ToString('x2') }) -join '')
}
function Test-PortValue([int]$value) { return ($value -ge 1024 -and $value -le 65535) }

function ConvertFrom-GeminiKeyInput([string]$value) {
  # Keys are opaque tokens. In particular, current Google auth keys contain a
  # dot (AQ.); do not restrict them to the older standard-key character set.
  # Trim paste padding, but never allow embedded whitespace or env-file lines.
  $normalized = $value.Trim()
  if ($normalized.Length -ge 2 -and
      (($normalized.StartsWith('"') -and $normalized.EndsWith('"')) -or
       ($normalized.StartsWith("'") -and $normalized.EndsWith("'")))) {
    $normalized = $normalized.Substring(1, $normalized.Length - 2).Trim()
  }
  if (-not $normalized) { return '' }
  if ($normalized -cnotmatch '^[A-Za-z0-9_~+./-]{20,4096}={0,2}$') {
    throw 'The pasted text is not a single API key. Copy only the key from Google AI Studio. Nothing was saved.'
  }
  return $normalized
}

# Port: -Port wins and is saved; otherwise .env.local; otherwise 8080.
# (PowerShell variable names are case-insensitive, so the resolved port is $appPort, not $port.)
$portRequested = $Port -ne 0
if ($portRequested -and -not (Test-PortValue $Port)) { throw 'Use a port between 1024 and 65535, for example -Port 8088.' }
$savedPort = 0
[void][int]::TryParse([string](Get-EnvValue @(Read-EnvLines) 'PORT'), [ref]$savedPort)
$appPort = if ($portRequested) { $Port } elseif (Test-PortValue $savedPort) { $savedPort } else { 8080 }
$url = "http://localhost:$appPort"

function Assert-Node {
  if (-not (Get-Command node -ErrorAction SilentlyContinue)) { throw 'Install Node.js 24 or newer from https://nodejs.org, then reopen ApplyPilot.' }
  $version = [string](& node --version)
  if ($version -notmatch '^v(\d+)\.') { throw "Could not read the Node.js version ($version)." }
  if ([int]$Matches[1] -lt 24) { throw "Node.js 24 or newer is required (found $version)." }
  if ($Install -or -not (Test-Path -LiteralPath 'node_modules')) {
    & npm.cmd ci --omit=dev
    if ($LASTEXITCODE -ne 0) { throw 'Dependency installation failed.' }
  }
}
function Initialize-Env {
  New-Item -ItemType Directory -Force -Path $dataDir | Out-Null
  if (-not (Test-Path -LiteralPath $envFile)) {
    $registrationCode = New-Secret 24
    Set-EnvValues ([ordered]@{ PORT = $appPort; BIND_HOST = '127.0.0.1'; PUBLIC_ORIGIN = $url; SERVICE_ORIGIN = $url; LOCAL_BROWSER_ONLY = 'true'; DATABASE_PATH = './data/applypilot.sqlite'; UPLOAD_DIR = './data/resumes'; SESSION_SECRET = (New-Secret 32); REGISTRATION_CODE = $registrationCode })
    Write-Host "Registration code for your new local account: $registrationCode"
    Write-Host 'It is saved in .env.local. Keep that file private.'
  } elseif ($portRequested -or (Get-EnvValue @(Read-EnvLines) 'PUBLIC_ORIGIN') -ne $url) {
    # Keep the port and the origins the server and helper use in step.
    Set-EnvValues ([ordered]@{ PORT = $appPort; PUBLIC_ORIGIN = $url; SERVICE_ORIGIN = $url })
  }
}
function Get-RunningProcess {
  if (-not (Test-Path -LiteralPath $pidFile)) { return $null }
  $raw = ([System.IO.File]::ReadAllText($pidFile)).Trim()
  $id = 0
  if (-not [int]::TryParse($raw, [ref]$id)) { Remove-Item -LiteralPath $pidFile -Force -ErrorAction SilentlyContinue; return $null }
  $p = Get-Process -Id $id -ErrorAction SilentlyContinue
  if ($p -and $p.ProcessName -match '^node') { return $p }
  Remove-Item -LiteralPath $pidFile -Force -ErrorAction SilentlyContinue
  return $null
}
function Test-Healthy {
  try { return (Invoke-WebRequest -UseBasicParsing -Uri "$url/api/health" -TimeoutSec 3).StatusCode -eq 200 } catch { return $false }
}
function Test-PortFree([int]$appPort = $script:appPort) {
  # Something answering on the port (for example a Docker service) means it is taken.
  $client = New-Object System.Net.Sockets.TcpClient
  try { if ($client.ConnectAsync('127.0.0.1', $appPort).Wait(700) -and $client.Connected) { return $false } } catch {} finally { $client.Dispose() }
  # Loopback only (a 0.0.0.0 test bind would raise a Windows Firewall prompt). The
  # connection test above covers services bound to 0.0.0.0, such as Docker ports.
  $listener = New-Object System.Net.Sockets.TcpListener ([System.Net.IPAddress]::Loopback), $appPort
  try { $listener.ExclusiveAddressUse = $true; $listener.Start() } catch { return $false } finally { try { $listener.Stop() } catch {} }
  return $true
}
function Build-Extension { & node package-extension.js; if ($LASTEXITCODE -ne 0) { throw 'Extension packaging failed.' } }
function Start-ApplyPilot([switch]$Initialized) {
  if (-not $Initialized) { Assert-Node; Initialize-Env; Build-Extension }
  if (Get-RunningProcess) { Write-Host "ApplyPilot is already running at $url" }
  else {
    # Never stop or reuse another program's port.
    if (-not (Test-PortFree)) { throw "Port $appPort is already used by another program on this PC. ApplyPilot leaves it running. Start ApplyPilot on a free port instead, for example: ApplyPilot.cmd start -Port 8088" }
    $p = Start-Process -FilePath (Get-Command node).Source -ArgumentList '--env-file=.env.local','start.js' -WorkingDirectory $PSScriptRoot -WindowStyle Hidden -RedirectStandardOutput $logFile -RedirectStandardError "$logFile.err" -PassThru
    [System.IO.File]::WriteAllText($pidFile, [string]$p.Id)
    for ($i = 0; $i -lt 30 -and -not (Test-Healthy); $i++) { Start-Sleep -Milliseconds 500 }
    if (-not (Test-Healthy)) { throw "ApplyPilot did not start. See $logFile and $logFile.err" }
    Write-Host "ApplyPilot is running at $url (log: $logFile)"
  }
  if ($appPort -ne 8080) { Write-Host "In the ApplyPilot helper popup choose This PC (localhost) and set the local port to $appPort." }
  Write-Host 'Use the Start/Stop switch on the dashboard to run or pause applications; it is remembered across restarts.'
  if (-not $NoBrowser -and $Action -ne 'continuous') { Start-Process "$url/setup" }
}
function Stop-ApplyPilot {
  $p = Get-RunningProcess
  if (-not $p) { Write-Host 'ApplyPilot is not running.'; return }
  Stop-Process -Id $p.Id
  Remove-Item -LiteralPath $pidFile -Force -ErrorAction SilentlyContinue
  Write-Host 'ApplyPilot stopped. Open applications in your browser are left as they are; nothing is submitted while it is stopped.'
}

# A per-installation mutex covers both double-clicks and simultaneous sign-in
# launches. Account activation and startup registration are separate operations.
$rootHash = [System.Security.Cryptography.SHA256]::Create()
try {
  $rootBytes = [System.Text.Encoding]::UTF8.GetBytes($PSScriptRoot.ToUpperInvariant())
  $installKey = [BitConverter]::ToString($rootHash.ComputeHash($rootBytes)).Replace('-', '').Substring(0, 16)
} finally { $rootHash.Dispose() }

function Set-ContinuousStartup([bool]$enabled) {
  $folder = [Environment]::GetFolderPath('Startup')
  $linkPath = Join-Path $folder "ApplyPilot continuous $installKey.lnk"
  if (-not $enabled) {
    if (Test-Path -LiteralPath $linkPath) { Remove-Item -LiteralPath $linkPath }
    Write-Host 'Automatic startup at Windows sign-in is off.'
    return
  }
  $shell = New-Object -ComObject WScript.Shell
  $link = $shell.CreateShortcut($linkPath)
  $link.TargetPath = Join-Path $PSHOME 'powershell.exe'
  $scriptPath = Join-Path $PSScriptRoot 'start-local.ps1'
  $link.Arguments = '-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "' + $scriptPath + '" continuous -AtLogon -NoBrowser'
  $link.WorkingDirectory = $PSScriptRoot
  $link.Description = 'Start the local ApplyPilot service with its saved campaign state'
  $link.Save()
  Write-Host 'ApplyPilot will start at Windows sign-in and keep the saved campaign state.'
}

function Start-Continuous {
  if ($EnableStartup -and $DisableStartup) { throw 'Choose one startup setting.' }
  if ($DisableStartup) { Set-ContinuousStartup $false; return }
  if ($AtLogon -and (Get-EnvValue @(Read-EnvLines) 'APPLYPILOT_LOCAL_CONTINUOUS') -ne 'true') { return }
  Assert-Node; Initialize-Env
  if ($appPort -eq 8081) { throw 'Port 8081 is reserved for local worker handoffs. Choose a different dashboard port.' }
  $current = Get-RunningProcess
  $headless = $false
  if ($current) {
    # A recycled PID or another application on this port must not be stopped.
    $listener = Get-NetTCPConnection -LocalPort $appPort -State Listen -ErrorAction SilentlyContinue |
      Where-Object { $_.OwningProcess -eq $current.Id -and $_.LocalAddress -eq '127.0.0.1' }
    $owned = Get-CimInstance Win32_Process -Filter "ProcessId = $($current.Id)" -ErrorAction SilentlyContinue
    if (-not $listener -or $owned.CommandLine -notmatch '--env-file=.env.local[" ]+start.js(?:[" ]|$)') {
      throw 'Could not verify the existing local ApplyPilot process. Check its status before changing execution mode.'
    }
    $health = Invoke-RestMethod -Uri "$url/api/health" -TimeoutSec 5
    $headless = $health.localContinuous -eq $true
  } elseif (-not (Test-PortFree)) {
    throw "Port $appPort is already used by another program. Choose another port with -Port."
  }
  if (-not $headless -and -not (Test-PortFree 8081)) {
    throw 'A process is already using local worker port 8081. Keep only one local ApplyPilot worker running.'
  }
  if (-not $AtLogon -and -not (Test-Path -LiteralPath $OwnerImport -PathType Container)) { throw "Private owner-import folder not found: $OwnerImport" }
  if (-not $AtLogon -or $Install) {
    # The locked dependency's installer reuses its versioned browser cache.
    & node node_modules/playwright/cli.js install chromium
    if ($LASTEXITCODE -ne 0) { throw 'Could not install the local Playwright Chromium browser.' }
    Build-Extension
  }
  # Force the local runtime even if cloud environment settings were inherited.
  # Use the same database, registration and upload settings as the normal launcher.
  Set-EnvValues ([ordered]@{ PORT = $appPort; BIND_HOST = '127.0.0.1'; PUBLIC_ORIGIN = $url; SERVICE_ORIGIN = $url; LOCAL_BROWSER_ONLY = 'false' })
  $env:BIND_HOST = '127.0.0.1'
  $env:PORT = [string]$appPort
  $env:PUBLIC_ORIGIN = $url
  $env:SERVICE_ORIGIN = $url
  $env:LOCAL_BROWSER_ONLY = 'false'
  foreach ($setting in @('DATABASE_PATH','UPLOAD_DIR','SESSION_SECRET','REGISTRATION_CODE')) {
    if (Get-EnvValue @(Read-EnvLines) $setting) { Remove-Item -LiteralPath "Env:$setting" -ErrorAction SilentlyContinue }
  }
  if (-not $AtLogon) {
    $activateArgs = @('--env-file=.env.local','activate-local-campaign.js','--owner-import',$OwnerImport)
    & node @activateArgs
    if ($LASTEXITCODE -ne 0) { throw 'Campaign activation stopped. Review the message above and rerun this launcher.' }
    Set-EnvValues ([ordered]@{ APPLYPILOT_LOCAL_CONTINUOUS = 'true' })
  }
  $env:APPLYPILOT_LOCAL_CONTINUOUS = 'true'
  if ($current -and -not $headless) {
    Stop-ApplyPilot
    if (-not $current.WaitForExit(10000)) { throw 'The previous local service is still closing. Run the launcher again.' }
  }
  Start-ApplyPilot -Initialized
  $healthyWorker = $false
  for ($i = 0; $i -lt 30 -and -not $healthyWorker; $i++) {
    try { $healthyWorker = (Invoke-RestMethod -Uri "$url/api/health" -TimeoutSec 3).localWorkerOnline -eq $true } catch {}
    if (-not $healthyWorker) { Start-Sleep -Seconds 1 }
  }
  if (-not $healthyWorker) { throw "The API is running but the local worker has not checked in. See $logFile.err." }
  if ($EnableStartup) { Set-ContinuousStartup $true }
  $dashboard = "$url/assistant?view=settings#automatic-campaign"
  Write-Host "The worker runs on this PC while Windows is awake. Dashboard: $dashboard"
  if (-not $AtLogon -and -not $NoBrowser) { Start-Process $dashboard }
}

function Invoke-LocalAction {
switch ($Action) {
  'continuous' { Start-Continuous }
  'start'      { Start-ApplyPilot }
  'stop'       { Stop-ApplyPilot }
  'restart'    { Stop-ApplyPilot; Start-ApplyPilot }
  'status'     { if (Get-RunningProcess) { Write-Host ("Running at $url" + $(if (Test-Healthy) { '' } else { ' (not responding yet)' })) } else { Write-Host "Not running (configured for $url)." } }
  'foreground' {
    Assert-Node; Initialize-Env; Build-Extension
    if (-not (Test-PortFree)) { throw "Port $appPort is already used by another program on this PC. Use -Port with a free port, for example -Port 8088." }
    Write-Host "Open $url/setup in Chrome or Edge. Keep this window open."
    & node --env-file=.env.local start.js
  }
  'package'    { Assert-Node; Build-Extension }
  'import'     {
    if (-not $File) { throw 'Use: ApplyPilot.cmd import -File C:\path\to\applypilot-import.json' }
    Assert-Node; Initialize-Env
    $importArgs = @('--env-file=.env.local', 'import-local.js', $File); if ($Account) { $importArgs += $Account }
    & node @importArgs
    if ($LASTEXITCODE -ne 0) { throw 'Import failed.' }
  }
  'doctor'     { Assert-Node; Initialize-Env; & node --env-file=.env.local doctor.js }
  'gemini'     {
    # The key is typed into a hidden prompt and written only to .env.local (git-ignored).
    # It is never printed, logged or sent anywhere except Google's Gemini API.
    Initialize-Env
    while ($true) {
      $secure = Read-Host 'Paste your Gemini API key (input hidden; press Enter alone to cancel)' -AsSecureString
      $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
      try { $rawKey = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr); $secure.Dispose() }
      try { $key = ConvertFrom-GeminiKeyInput $rawKey }
      catch { $rawKey = $null; $key = $null; Write-Host 'That was not a single API key. Nothing was saved. Copy only the key from Google AI Studio, then try again.'; continue }
      $rawKey = $null
      if (-not $key) { Write-Host 'No change.'; return }
      break
    }
    Set-EnvValues ([ordered]@{ GEMINI_API_KEY = $key })
    $key = $null
    Write-Host 'Gemini key saved to .env.local (not shown). Run ApplyPilot.cmd restart, then turn on Gemini professional-fact drafting in your profile.'
  }
  'shortcut'   {
    $shell = New-Object -ComObject WScript.Shell
    $link = $shell.CreateShortcut((Join-Path ([Environment]::GetFolderPath('Desktop')) 'ApplyPilot.lnk'))
    $link.TargetPath = Join-Path $PSScriptRoot 'ApplyPilot.cmd'; $link.WorkingDirectory = $PSScriptRoot; $link.Save()
    Write-Host 'Desktop shortcut created.'
  }
}
}
$mutex = New-Object System.Threading.Mutex($false, "Local\ApplyPilot-$installKey")
$acquired = $false
try {
  try { $acquired = $mutex.WaitOne(30000) } catch [System.Threading.AbandonedMutexException] { $acquired = $true }
  if (-not $acquired) { throw 'Another ApplyPilot launcher is still working in this installation.' }
  Invoke-LocalAction
} finally {
  if ($acquired) { $mutex.ReleaseMutex() }
  $mutex.Dispose()
}
