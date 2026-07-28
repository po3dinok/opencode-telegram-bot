<#
.SYNOPSIS
    Restore PM2-managed processes (opencode-serve + opencode-bot) on Windows login.

.DESCRIPTION
    This script waits for the PM2 daemon to be ready, then restores the saved
    process list via `pm2 resurrect`. It is intended to be run:
      - Automatically via the registry entry created by `pm2-startup install`
      - Manually:  powershell -File pm2-startup.ps1

    Prerequisites:
      - pm2-windows-startup installed (npm install -g pm2-windows-startup)
      - pm2-startup install  (creates the auto-start registry entry)
      - pm2 save             (run after starting processes to persist the list)
#>

$pm2 = "$env:APPDATA\npm\pm2.cmd"

if (-not (Test-Path $pm2)) {
    Write-Error "PM2 not found at $pm2"
    exit 1
}

# PM2 daemon may take a moment to spawn; wait up to 10s for it
$daemonReady = $false
for ($i = 0; $i -lt 10; $i++) {
    $ping = & $pm2 ping 2>&1
    if ($LASTEXITCODE -eq 0) {
        $daemonReady = $true
        break
    }
    Start-Sleep -Seconds 1
}

if (-not $daemonReady) {
    Write-Error "PM2 daemon did not respond after 10s"
    exit 1
}

Write-Host "PM2 daemon ready. Restoring saved process list..."

& $pm2 resurrect

if ($LASTEXITCODE -eq 0) {
    Write-Host "Done. Processes restored:"
    & $pm2 status
} else {
    Write-Warning "pm2 resurrect returned exit code $LASTEXITCODE"
    Write-Warning "Run 'start-opencode.bat' to start processes from scratch."
}
