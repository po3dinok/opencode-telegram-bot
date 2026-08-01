<#
.SYNOPSIS
    Supervisor for the watchdog itself.
    Checks if watchdog.ps1 is running; if not, starts it.
    Designed to run via Task Scheduler every 5 minutes.
#>

$BOT_DIR = "C:\Users\Student\Desktop\opencode-telegram-bot"
$WATCHDOG_PS1 = Join-Path $BOT_DIR "watchdog.ps1"
$LOG = Join-Path $BOT_DIR "logs\watchdog-supervisor.log"
$HEARTBEAT_FILE = Join-Path $BOT_DIR "logs\watchdog-heartbeat.log"
$HEARTBEAT_STALE_MIN = 5   # если heartbeat старше 5 мин — watchdog завис

function Write-SupervisorLog {
    param([string]$Message)
    $timestamp = Get-Date -Format "yyyy-MM-dd HH:mm:ss"
    "$timestamp $Message" | Out-File -FilePath $LOG -Append -Encoding utf8
}

function Get-WatchdogProcs {
    return @(Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" |
        Where-Object { $_.CommandLine -match [regex]::Escape("watchdog.ps1") })
}

try {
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
}
