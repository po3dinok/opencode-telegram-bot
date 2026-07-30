<#
.SYNOPSIS
    Watchdog for OpenCode Telegram Bot.
    Detects crashes (process missing) and hangs (log stale, PID alive).
    Designed to run via the existing Startup VBS launcher.

    Usage: powershell -ExecutionPolicy Bypass -File "%~dp0watchdog.ps1"
#>

$BOT_DIR = "C:\Users\Student\Desktop\opencode-telegram-bot"
$LOG = Join-Path $BOT_DIR "logs\watchdog.log"
$CHECK_INTERVAL_SEC = 60
$START_DELAY_SEC = 10
$STALE_THRESHOLD_MIN = 8         # если лог не обновлялся >8 минут — бот завис
$HUNG_CONSECUTIVE_LIMIT = 1      # сколько раз подряд лог должен быть stale, чтобы считать зависшим

$LOCK_FILE = Join-Path $BOT_DIR ".bot-instance.lock"
$hungCount = 0

function Write-Log {
    param([string]$Message)
    $timestamp = Get-Date -Format "yyyy-MM-dd HH:mm:ss"
    "$timestamp $Message" | Out-File -FilePath $LOG -Append -Encoding utf8
}

# === Проверка 1: жив ли процесс по .bot-instance.lock (точный PID) ===
function Get-ExpectedBotPid {
    if (-not (Test-Path $LOCK_FILE)) { return $null }
    try {
        $lock = Get-Content $LOCK_FILE -Raw | ConvertFrom-Json
        return [int]$lock.pid
    } catch { return $null }
}

function Is-ProcessAlive {
    param([int]$Pid)
    if ($Pid -le 0) { return $false }
    $proc = Get-Process -Id $Pid -ErrorAction SilentlyContinue
    return ($null -ne $proc -and $proc.ProcessName -eq "node")
}

# === Проверка 2: бот пишет в лог (не завис) ===
function Get-BotLogFile {
    param([int]$Pid)
    $logs = Get-ChildItem (Join-Path $BOT_DIR "logs") -Filter "bot-*_$Pid.log" -ErrorAction SilentlyContinue
    if ($logs) { return $logs[0] }
    return $null
}

function Test-BotResponding {
    param([int]$Pid)
    $logFile = Get-BotLogFile -Pid $Pid
    if (-not $logFile) {
        Write-Log "No log file for PID $Pid (may have rotated recently)"
        return $true   # не уверены — пропускаем
    }
    $now = Get-Date
    $age = ($now - $logFile.LastWriteTime).TotalMinutes
    if ($age -gt $STALE_THRESHOLD_MIN) {
        Write-Log "Bot PID $Pid alive, but log stale for $([math]::Round($age, 1)) min (threshold: ${STALE_THRESHOLD_MIN}m)"
        return $false
    }
    return $true
}

function Start-Bot {
    & "$BOT_DIR\start-stack.bat"
    Write-Log "Bot restart triggered via start-stack.bat"
}

# === MAIN ===
$myPid = $pid
Write-Log "=== Watchdog started (PID: $myPid, interval: ${CHECK_INTERVAL_SEC}s, stale: ${STALE_THRESHOLD_MIN}m) ==="

$expectedPid = Get-ExpectedBotPid
if ($expectedPid -and (Is-ProcessAlive -Pid $expectedPid)) {
    Write-Log "Bot running (PID: $expectedPid). Monitoring..."
} else {
    Write-Log "Bot not running on start. Triggering start..."
    Start-Bot
    Start-Sleep -Seconds $START_DELAY_SEC
}

while ($true) {
    Start-Sleep -Seconds $CHECK_INTERVAL_SEC

    $expectedPid = Get-ExpectedBotPid

    # === CRASH CHECK ===
    if (-not $expectedPid -or -not (Is-ProcessAlive -Pid $expectedPid)) {
        Write-Log "Bot crashed (PID: $expectedPid not found). Restarting..."
        $hungCount = 0
        Start-Bot
        Start-Sleep -Seconds $START_DELAY_SEC
        $newPid = Get-ExpectedBotPid
        if ($newPid -and (Is-ProcessAlive -Pid $newPid)) {
            Write-Log "Restart successful (PID: $newPid)"
        } else {
            Write-Log "Restart FAILED (check start-opencode.log)"
        }
        continue
    }

    # === HUNG CHECK ===
    if (-not (Test-BotResponding -Pid $expectedPid)) {
        $hungCount++
        Write-Log "Hung suspicion $hungCount/$($HUNG_CONSECUTIVE_LIMIT + 1)"
        if ($hungCount -gt $HUNG_CONSECUTIVE_LIMIT) {
            Write-Log "Bot hung (log stale). Killing PID $expectedPid and restarting..."
            Stop-Process -Id $expectedPid -Force -ErrorAction SilentlyContinue
            Start-Sleep -Seconds 3
            Start-Bot
            $hungCount = 0
            Start-Sleep -Seconds $START_DELAY_SEC
            $newPid = Get-ExpectedBotPid
            if ($newPid -and (Is-ProcessAlive -Pid $newPid)) {
                Write-Log "Restart after hang successful (PID: $newPid)"
            } else {
                Write-Log "Restart after hang FAILED"
            }
        }
    } else {
        if ($hungCount -gt 0) {
            Write-Log "Bot recovered (log updating again)"
            $hungCount = 0
        }
    }
}
