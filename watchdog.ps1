<# Watchdog for the guarded OpenCode Telegram stack. #>
$BOT_DIR = $PSScriptRoot
$LOG = Join-Path $BOT_DIR "logs\watchdog.log"
$HEARTBEAT_FILE = Join-Path $BOT_DIR "logs\watchdog-heartbeat.log"
$CHECK_INTERVAL_SEC = 60
$START_DELAY_SEC = 10
$GRACE_SEC = 60
$STALE_THRESHOLD_MIN = 30
$HUNG_CONSECUTIVE_LIMIT = 1
$startStack = Join-Path $BOT_DIR "start-stack.bat"
$OC_PORT = 4099
if (Test-Path -LiteralPath $startStack) {
    $portMatch = Select-String -LiteralPath $startStack -Pattern 'OC_PORT=(\d+)' -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($portMatch) { $OC_PORT = [int]$portMatch.Matches[0].Groups[1].Value }
}
$appHome = Join-Path ([Environment]::GetFolderPath("ApplicationData")) "opencode-telegram-bot"
$LOCK_FILE = Join-Path $appHome "run\bot-instance.lock"
$LEGACY_LOCK_FILE = Join-Path $BOT_DIR ".bot-instance.lock"
$hungCount = 0

function Write-Log { param([string]$Message); "$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') $Message" | Out-File -FilePath $LOG -Append -Encoding utf8 }
function Write-Heartbeat { (Get-Date -Format "yyyy-MM-dd HH:mm:ss") | Out-File -FilePath $HEARTBEAT_FILE -Encoding utf8 }
function Get-LockPid {
    param([string]$Candidate)
    if (-not (Test-Path -LiteralPath $Candidate)) { return $null }
    try {
        $item = Get-Item -LiteralPath $Candidate
        if ($item.PSIsContainer) {
            $owners = @(Get-ChildItem -LiteralPath $Candidate -File -Filter "*.json" | Where-Object { $_.Name -notlike ".reclaim-*" })
            if ($owners.Count -ne 1) { return $null }
            return [int]((Get-Content $owners[0].FullName -Raw | ConvertFrom-Json).pid)
        }
        return [int]((Get-Content $Candidate -Raw | ConvertFrom-Json).pid)
    } catch { return $null }
}
function Get-ExpectedBotPid { foreach ($candidate in @($LOCK_FILE, $LEGACY_LOCK_FILE)) { $value = Get-LockPid $candidate; if ($value) { return $value } }; return $null }
function Is-ProcessAlive { param([int]$ProcessId); if ($ProcessId -le 0) { return $false }; $proc = Get-Process -Id $ProcessId -ErrorAction SilentlyContinue; return ($null -ne $proc -and $proc.ProcessName -eq "node") }
function Test-BotNodeProcessAlive {
    $procs = Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue |
        Where-Object { $_.CommandLine -match '(?i)^\s*(?:"[^"]*node\.exe"|node)\s+dist[\\/]index\.js\s*$' }
    return ($null -ne $procs)
}
function Test-OpencodeServerAlive {
    try { $null = Invoke-WebRequest -Uri "http://127.0.0.1:$OC_PORT/api/health" -TimeoutSec 3 -UseBasicParsing -ErrorAction Stop; return $true }
    catch { return ($null -ne $_.Exception.Response) }
}
function Start-Bot { Start-Process -WindowStyle Hidden -FilePath "cmd.exe" -ArgumentList "/c", "`"$BOT_DIR\start-stack.bat`""; Write-Log "Bot restart triggered via start-stack.bat" }
function Test-WatchdogAlreadyRunning {
    $others = @(Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" -ErrorAction SilentlyContinue |
        Where-Object { $_.ProcessId -ne $PID -and $_.CommandLine -match '-File\s+"?[^" ]*watchdog\.ps1"?\s*$' })
    return ($others.Count -gt 0)
}

if (Test-WatchdogAlreadyRunning) { exit 0 }
Write-Log "=== Watchdog started (PID: $PID, port: $OC_PORT) ==="
Write-Heartbeat
$expectedPid = Get-ExpectedBotPid
if (-not ($expectedPid -and (Is-ProcessAlive $expectedPid))) {
    Write-Log "Bot not running on start. Waiting grace period ${GRACE_SEC}s..."
    Start-Sleep -Seconds $GRACE_SEC
    $expectedPid = Get-ExpectedBotPid
    if (-not ($expectedPid -and (Is-ProcessAlive $expectedPid)) -and -not (Test-BotNodeProcessAlive) -and -not (Test-OpencodeServerAlive)) {
        Start-Bot
        Start-Sleep -Seconds $START_DELAY_SEC
    }
}

while ($true) {
    Start-Sleep -Seconds $CHECK_INTERVAL_SEC
    Write-Heartbeat
    $expectedPid = Get-ExpectedBotPid
    if (-not ($expectedPid -and (Is-ProcessAlive $expectedPid))) {
        if (Test-BotNodeProcessAlive) { continue }
        Write-Log "Bot crashed; restarting through guarded stack"
        Start-Bot
        Start-Sleep -Seconds $START_DELAY_SEC
        continue
    }
    $logs = Get-ChildItem (Join-Path $BOT_DIR "logs") -Filter "bot-*_$expectedPid.log" -ErrorAction SilentlyContinue
    if ($logs) {
        $age = ((Get-Date) - [System.IO.File]::GetLastWriteTime($logs[0].FullName)).TotalMinutes
        if ($age -gt $STALE_THRESHOLD_MIN) {
            $hungCount++
            if ($hungCount -gt $HUNG_CONSECUTIVE_LIMIT) {
                Stop-Process -Id $expectedPid -Force -ErrorAction SilentlyContinue
                Start-Sleep -Seconds 3
                Start-Bot
                $hungCount = 0
            }
        } else { $hungCount = 0 }
    }
}
