<#
.SYNOPSIS
    Supervisor for the watchdog itself.
    Checks if watchdog.ps1 is running; if not, starts it.
    Designed to run via Task Scheduler every 5 minutes.

    P1D: single-instance guard — .watchdog-supervisor.lock (JSON {pid}).
    Prevents two supervisor instances from racing and spawning a second
    watchdog (seen 02.08 16:41: two watchdogs, PIDs 17320 + 24168).
#>

$BOT_DIR = "C:\Users\Student\Desktop\opencode-telegram-bot"
$WATCHDOG_PS1 = Join-Path $BOT_DIR "watchdog.ps1"
$LOG = Join-Path $BOT_DIR "logs\watchdog-supervisor.log"
$HEARTBEAT_FILE = Join-Path $BOT_DIR "logs\watchdog-heartbeat.log"
$HEARTBEAT_STALE_MIN = 5   # если heartbeat старше 5 мин — watchdog завис
$SUPERVISOR_LOCK = Join-Path $BOT_DIR ".watchdog-supervisor.lock"

function Write-SupervisorLog {
    param([string]$Message)
    $timestamp = Get-Date -Format "yyyy-MM-dd HH:mm:ss"
    "$timestamp $Message" | Out-File -FilePath $LOG -Append -Encoding utf8
}

function Get-SupervisorLockPid {
    if (-not (Test-Path $SUPERVISOR_LOCK)) { return $null }
    try {
        $lock = Get-Content $SUPERVISOR_LOCK -Raw | ConvertFrom-Json
        return [int]$lock.pid
    } catch { return $null }
}

function Test-SupervisorLockAlive {
    $lockPid = Get-SupervisorLockPid
    if (-not $lockPid -or $lockPid -le 0) { return $false }
    $proc = Get-Process -Id $lockPid -ErrorAction SilentlyContinue
    return ($null -ne $proc -and $proc.ProcessName -match "powershell")
}

function Get-WatchdogProcs {
    return @(Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" |
        Where-Object { $_.CommandLine -match [regex]::Escape("watchdog.ps1") })
}

try {
    # === P1D: single-instance guard ===
    if (Test-SupervisorLockAlive) {
        Write-SupervisorLog "Another supervisor already running (PID $(Get-SupervisorLockPid)). Exiting."
        return
    }
    # Write own lock (removes any stale lock from a dead PID first)
    "{`"pid`": $PID}" | Out-File -FilePath $SUPERVISOR_LOCK -Encoding utf8

    $running = Get-WatchdogProcs

    if (-not $running) {
        Write-SupervisorLog "Watchdog not found. Starting..."
        Start-Process -WindowStyle Hidden -FilePath "powershell" -ArgumentList "-ExecutionPolicy Bypass -File `"$WATCHDOG_PS1`""
        return
    }

    # Watchdog процесс есть — но не завис ли он?
    $heartbeatAge = $null
    if (Test-Path $HEARTBEAT_FILE) {
        $heartbeatAge = ((Get-Date) - (Get-Item $HEARTBEAT_FILE).LastWriteTime).TotalMinutes
    }

    if ($null -eq $heartbeatAge -or $heartbeatAge -gt $HEARTBEAT_STALE_MIN) {
        Write-SupervisorLog "Watchdog heartbeat stale ($([math]::Round($heartbeatAge, 1)) min). Killing $($running.Count) stuck process(es) and restarting..."
        $running | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
        Start-Sleep -Seconds 2
        Start-Process -WindowStyle Hidden -FilePath "powershell" -ArgumentList "-ExecutionPolicy Bypass -File `"$WATCHDOG_PS1`""
        Write-SupervisorLog "Watchdog restarted after stale heartbeat."
    }
} catch {
    Write-SupervisorLog "Supervisor error: $_"
} finally {
    # P1D: release lock only if it is ours
    $lockPid = Get-SupervisorLockPid
    if ($lockPid -eq $PID) {
        Remove-Item $SUPERVISOR_LOCK -Force -ErrorAction SilentlyContinue
    }
}
