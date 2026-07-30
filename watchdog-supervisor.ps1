<#
.SYNOPSIS
    Supervisor for the watchdog itself.
    Checks if watchdog.ps1 is running; if not, starts it.
    Designed to run via Task Scheduler every 5 minutes.
#>

$BOT_DIR = "C:\Users\Student\Desktop\opencode-telegram-bot"
$WATCHDOG_PS1 = Join-Path $BOT_DIR "watchdog.ps1"
$LOG = Join-Path $BOT_DIR "logs\watchdog-supervisor.log"

try {
    $running = Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" |
        Where-Object { $_.CommandLine -match [regex]::Escape("watchdog.ps1") }

    if (-not $running) {
        $timestamp = Get-Date -Format "yyyy-MM-dd HH:mm:ss"
        "$timestamp Watchdog not found. Starting..." | Out-File -FilePath $LOG -Append -Encoding utf8
        Start-Process -WindowStyle Hidden -FilePath "powershell" -ArgumentList "-ExecutionPolicy Bypass -File `"$WATCHDOG_PS1`""
    }
} catch {
    $timestamp = Get-Date -Format "yyyy-MM-dd HH:mm:ss"
    "$timestamp Supervisor error: $_" | Out-File -FilePath $LOG -Append -Encoding utf8
}
