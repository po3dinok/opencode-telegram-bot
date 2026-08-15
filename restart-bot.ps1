# Compatibility restart wrapper. The NSSM bot service is retired; restart the
# current lock owner and route replacement startup through start-stack.bat.

$botDir = $PSScriptRoot
$canonicalLock = Join-Path ([Environment]::GetFolderPath("ApplicationData")) "opencode-telegram-bot\run\bot-instance.lock"
$legacyLock = Join-Path $botDir ".bot-instance.lock"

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

$botPid = Get-LockPid -Candidate $canonicalLock
if (-not $botPid) { $botPid = Get-LockPid -Candidate $legacyLock }

if ($botPid) {
    & "$botDir\restart-bot.bat" $botPid
} else {
    & "$botDir\start-stack.bat"
}
exit $LASTEXITCODE
