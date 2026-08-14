<#
.SYNOPSIS
    Bot instance guard for start-stack.bat.
    Reads the .bot-instance.lock file and prints the bot PID only if
    the process is alive and is a node.exe process.

    Extracted from start-stack.bat: the old inline PowerShell inside
    `for /f in ('powershell -Command "...( ... )..."')` broke cmd.exe
    parsing ("Непредвиденное появление: ..") because of nested parens
    and pipes inside the command string.

.USAGE
    for /f "delims=" %%p in ('powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0bot-guard.ps1" -LockFile "%LOCK_FILE%"') do set "BOT_ALIVE_PID=%%p"
#>

param(
    [Parameter(Mandatory = $true)]
    [string]$LockFile
)

if (-not (Test-Path -LiteralPath $LockFile)) {
    exit 0
}

try {
    $lock = Get-Content -LiteralPath $LockFile -Raw | ConvertFrom-Json
    $pidValue = [int]$lock.pid
    $proc = Get-Process -Id $pidValue -ErrorAction SilentlyContinue
    if ($null -ne $proc -and $proc.ProcessName -eq "node") {
        Write-Output $pidValue
    }
} catch {
    # Invalid lock content — treat as no live bot.
    exit 0
}
