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
$STALE_THRESHOLD_MIN = 30        # если лог не обновлялся >30 минут — бот завис
$HUNG_CONSECUTIVE_LIMIT = 1      # сколько раз подряд лог должен быть stale, чтобы считать зависшим
$GRACE_SEC = 60                  # при старте ждём столько, чтобы VBS-стек успел подняться (P1C)
$OC_PORT = 4098                  # порт OpenCode-сервера из start-stack.bat (P1C)

$appHome = Join-Path ([Environment]::GetFolderPath("ApplicationData")) "opencode-telegram-bot"
$LOCK_FILE = Join-Path $appHome "run\bot-instance.lock"
$LEGACY_LOCK_FILE = Join-Path $BOT_DIR ".bot-instance.lock"
$HEARTBEAT_FILE = Join-Path $BOT_DIR "logs\watchdog-heartbeat.log"
$hungCount = 0

function Write-Heartbeat {
    (Get-Date -Format "yyyy-MM-dd HH:mm:ss") | Out-File -FilePath $HEARTBEAT_FILE -Encoding utf8
}

function Write-Log {
    param([string]$Message)
    $timestamp = Get-Date -Format "yyyy-MM-dd HH:mm:ss"
    "$timestamp $Message" | Out-File -FilePath $LOG -Append -Encoding utf8
}

# === Проверка 1: жив ли процесс по .bot-instance.lock (точный PID) ===
function Get-LockPid {
    param([string]$Candidate)
    if (-not (Test-Path -LiteralPath $Candidate)) { return $null }
    try {
        $item = Get-Item -LiteralPath $Candidate
        if ($item.PSIsContainer) {
            $ownerFiles = @(Get-ChildItem -LiteralPath $Candidate -File -Filter "*.json" |
                Where-Object { $_.Name -notlike ".reclaim-*" })
            if ($ownerFiles.Count -ne 1) { return $null }
            return [int]((Get-Content -LiteralPath $ownerFiles[0].FullName -Raw | ConvertFrom-Json).pid)
        }
        return [int]((Get-Content -LiteralPath $Candidate -Raw | ConvertFrom-Json).pid)
    } catch {
        return $null
    }
}

function Get-ExpectedBotPid {
    foreach ($candidate in @($LOCK_FILE, $LEGACY_LOCK_FILE)) {
        $lockPid = Get-LockPid -Candidate $candidate
        if ($lockPid) { return $lockPid }
    }
    return $null
}

function Is-ProcessAlive {
    param([int]$ProcessId)
    if ($ProcessId -le 0) { return $false }
    $proc = Get-Process -Id $ProcessId -ErrorAction SilentlyContinue
    return ($null -ne $proc -and $proc.ProcessName -eq "node")
}

# === Проверка 1b: жив ли node-процесс бота (не только по lock-файлу) ===
# После ребута lock может ещё не существовать, а VBS-стек уже поднимает бота.
# Ищем node.exe с dist/index.js в командной строке, НО исключаем чужие node-процессы
# (MCP-серверы, codegraph, npx-кэш), у которых тоже есть \dist\index.js в пути.
function Test-BotNodeProcessAlive {
    $procs = Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue |
        Where-Object {
            $_.CommandLine -match "dist[\\/]index\.js" -and
            $_.CommandLine -notmatch "node_modules|\.omo|npm-cache|_npx"
        }
    return ($null -ne $procs)
}

# === Проверка 1c: жив ли OpenCode-сервер на нашем порту ===
# Сервер считается живым, если он отдаёт ЛЮБОЙ HTTP-ответ. 200 — обычный
# health OK без auth; 401/403 — сервер отвечает, но требует авторизацию
# (OPENCODE_SERVER_USERNAME/PASSWORD) — это тоже живой сервер.
# Мёртвым считаем только сетевой отказ (нет соединения).
function Test-OpencodeServerAlive {
    try {
        $resp = Invoke-WebRequest -Uri "http://127.0.0.1:$OC_PORT/api/health" -TimeoutSec 3 -UseBasicParsing -ErrorAction Stop
        return $true
    } catch {
        $respErr = $_.Exception.Response
        if ($respErr) {
            Write-Log "OpenCode server answered (HTTP $([int]$respErr.StatusCode)) on port $OC_PORT - treating as alive (auth may be enabled)"
            return $true
        }
        return $false
    }
}

# === Проверка 2: бот пишет в лог (не завис) ===
function Get-BotLogFile {
    param([int]$ProcessId)
    $logs = Get-ChildItem (Join-Path $BOT_DIR "logs") -Filter "bot-*_$ProcessId.log" -ErrorAction SilentlyContinue
    if ($logs) { return $logs[0] }
    return $null
}

function Test-BotResponding {
    param([int]$ProcessId)
    $logFile = Get-BotLogFile -ProcessId $ProcessId
    if (-not $logFile) {
        Write-Log "No log file for PID $ProcessId (may have rotated recently)"
        return $true   # не уверены — пропускаем
    }
    $now = Get-Date
    # NOTE: do not use $logFile.LastWriteTime here — Get-ChildItem returns a
    # cached FileInfo in long-running processes, freezing the timestamp at the
    # first enumeration (false "stale log" kills every ~30 min).
    # Query the filesystem directly instead.
    $lastWriteTime = [System.IO.File]::GetLastWriteTime($logFile.FullName)
    $age = ($now - $lastWriteTime).TotalMinutes
    if ($age -gt $STALE_THRESHOLD_MIN) {
        Write-Log "Bot PID $ProcessId alive, but log stale for $([math]::Round($age, 1)) min (threshold: ${STALE_THRESHOLD_MIN}m)"
        return $false
    }
    return $true
}

function Start-Bot {
    # Асинхронный запуск: НЕ блокируем watchdog, иначе зависший bat вешает мониторинг.
    Start-Process -WindowStyle Hidden -FilePath "cmd.exe" -ArgumentList "/c", "`"$BOT_DIR\start-stack.bat`""
    Write-Log "Bot restart triggered via start-stack.bat (async)"
}

# === MAIN ===
$myPid = $pid
Write-Log "=== Watchdog started (PID: $myPid, interval: ${CHECK_INTERVAL_SEC}s, stale: ${STALE_THRESHOLD_MIN}m, grace: ${GRACE_SEC}s) ==="
Write-Heartbeat   # сразу, чтобы supervisor не счёл новый watchdog зависшим

$expectedPid = Get-ExpectedBotPid
if ($expectedPid -and (Is-ProcessAlive -ProcessId $expectedPid)) {
    Write-Log "Bot running (PID: $expectedPid). Monitoring..."
} else {
    # P1C: grace-период — дать VBS-стеку подняться после ребута, прежде чем
    # решить, что бот не запущен. Иначе watchdog и VBS стартуют стек дважды.
    Write-Log "Bot not running on start. Waiting grace period ${GRACE_SEC}s before deciding..."
    Start-Sleep -Seconds $GRACE_SEC
    $expectedPid = Get-ExpectedBotPid
    if ($expectedPid -and (Is-ProcessAlive -ProcessId $expectedPid)) {
        Write-Log "Bot running (PID: $expectedPid) after grace period. Monitoring..."
    } elseif (Test-BotNodeProcessAlive) {
        Write-Log "Bot node process detected after grace (lock not yet written). Monitoring..."
    } elseif (Test-OpencodeServerAlive) {
        Write-Log "OpenCode server already alive on port $OC_PORT (stack starting via VBS). Monitoring..."
    } else {
        Write-Log "No bot and no server after grace. Triggering start..."
        Start-Bot
        Start-Sleep -Seconds $START_DELAY_SEC
    }
}

while ($true) {
    Start-Sleep -Seconds $CHECK_INTERVAL_SEC
    Write-Heartbeat

    $expectedPid = Get-ExpectedBotPid

    # === CRASH CHECK ===
    if (-not $expectedPid -or -not (Is-ProcessAlive -ProcessId $expectedPid)) {
        # P1C: lock битый/отсутствует, но бот-процесс жив — не плодить второй стек.
        if (Test-BotNodeProcessAlive) {
            Write-Log "Lock for PID $expectedPid invalid, but bot node process is alive — NOT restarting (avoids duplicate start)."
            continue
        }
        Write-Log "Bot crashed (PID: $expectedPid not found). Restarting..."
        $hungCount = 0
        Start-Bot
        Start-Sleep -Seconds $START_DELAY_SEC
        $newPid = Get-ExpectedBotPid
        if ($newPid -and (Is-ProcessAlive -ProcessId $newPid)) {
            Write-Log "Restart successful (PID: $newPid)"
        } else {
            Write-Log "Restart FAILED (check start-opencode.log)"
        }
        continue
    }

    # === HUNG CHECK ===
    if (-not (Test-BotResponding -ProcessId $expectedPid)) {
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
            if ($newPid -and (Is-ProcessAlive -ProcessId $newPid)) {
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
