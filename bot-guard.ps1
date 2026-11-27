param(
    [Parameter(Mandatory = $true)] [string]$LockFile,
    [string]$LegacyLockFile
)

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
    } catch { return $null }
}

foreach ($candidate in @($LockFile, $LegacyLockFile)) {
    if (-not $candidate) { continue }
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
