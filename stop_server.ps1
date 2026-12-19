# Stops the detached LedgerFlow background server started by start_server.ps1.
param(
    [int]$Port = 8000
)

$ErrorActionPreference = "Stop"
$ProjectRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$PidFile = Join-Path $ProjectRoot "data\server.pid"

$stopped = $false

if (Test-Path $PidFile) {
    $rawPid = (Get-Content $PidFile -Raw).Trim()
    if ($rawPid -match '^\d+$') {
        $procId = [int]$rawPid
        $proc = Get-Process -Id $procId -ErrorAction SilentlyContinue
        if ($proc) {
            Stop-Process -Id $procId -Force
            Write-Output "Stopped LedgerFlow process PID $procId."
            $stopped = $true
        }
    }
    Remove-Item $PidFile -Force -ErrorAction SilentlyContinue
}

if (-not $stopped) {
    $conn = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($conn) {
        Stop-Process -Id $conn.OwningProcess -Force
        Write-Output "Stopped process PID $($conn.OwningProcess) listening on port $Port."
        $stopped = $true
    }
}

if (-not $stopped) {
    Write-Output "No running LedgerFlow server found."
}
