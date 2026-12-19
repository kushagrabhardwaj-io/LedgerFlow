# Starts LedgerFlow FastAPI server detached in the background so it keeps running
# even after closing your editor, terminal, or Antigravity session.
param(
    [string]$HostAddress = "127.0.0.1",
    [int]$Port = 8000
)

$ErrorActionPreference = "Stop"
$ProjectRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$DataDir = Join-Path $ProjectRoot "data"
$PidFile = Join-Path $DataDir "server.pid"
$OutLog = Join-Path $DataDir "server.log"
$ErrLog = Join-Path $DataDir "server.err.log"
$PythonExe = Join-Path $ProjectRoot ".venv\Scripts\python.exe"

if (-not (Test-Path $PythonExe)) {
    throw "Python virtualenv not found at $PythonExe. Run 'python -m venv .venv' and install requirements first."
}

New-Item -ItemType Directory -Force -Path $DataDir | Out-Null

# Check if already listening on the target port
$existing = Get-NetTCPConnection -LocalAddress $HostAddress -LocalPort $Port -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
if ($existing) {
    $existingPid = $existing.OwningProcess
    Set-Content -Path $PidFile -Value $existingPid -Encoding ASCII
    Write-Output "LedgerFlow is already running on http://${HostAddress}:${Port} (PID $existingPid)."
    exit 0
}

$argsList = @(
    "-m", "uvicorn", "backend.main:app",
    "--host", $HostAddress,
    "--port", "$Port"
)

$proc = Start-Process -FilePath $PythonExe `
    -ArgumentList $argsList `
    -WorkingDirectory $ProjectRoot `
    -WindowStyle Hidden `
    -RedirectStandardOutput $OutLog `
    -RedirectStandardError $ErrLog `
    -PassThru

Set-Content -Path $PidFile -Value $proc.Id -Encoding ASCII

# Wait briefly for readiness
$ready = $false
for ($i = 0; $i -lt 25; $i++) {
    Start-Sleep -Milliseconds 300
    if ($proc.HasExited) {
        $errText = if (Test-Path $ErrLog) { Get-Content $ErrLog -Raw } else { "" }
        throw "LedgerFlow exited unexpectedly (code $($proc.ExitCode)).`n$errText"
    }
    try {
        $resp = Invoke-WebRequest -Uri "http://${HostAddress}:${Port}/api/health" -UseBasicParsing -TimeoutSec 2
        if ($resp.StatusCode -eq 200) {
            $ready = $true
            break
        }
    } catch {
        # keep polling until ready
    }
}

if ($ready) {
    $listener = Get-NetTCPConnection -LocalAddress $HostAddress -LocalPort $Port -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
    $realPid = if ($listener) { $listener.OwningProcess } else { $proc.Id }
    Set-Content -Path $PidFile -Value $realPid -Encoding ASCII
    Write-Output "LedgerFlow started in background on http://${HostAddress}:${Port} (PID $realPid)."
    Write-Output "Logs: $OutLog | $ErrLog"
} else {
    Write-Output "LedgerFlow process started (PID $($proc.Id)), still initializing. Check logs at $ErrLog."
}
