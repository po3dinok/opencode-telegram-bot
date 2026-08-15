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
    [string]$LockFile,

    [string]$LegacyLockFile
)

$lockFiles = @($LockFile)
if ($LegacyLockFile) {
    $lockFiles += $LegacyLockFile
}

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

foreach ($candidate in $lockFiles) {
    $pidValue = Get-LockPid -Candidate $candidate
    if ($pidValue) {
        $proc = Get-Process -Id $pidValue -ErrorAction SilentlyContinue
        if ($null -ne $proc -and $proc.ProcessName -eq "node") {
            Write-Output $pidValue
            exit 0
        }
    }
}

exit 0
