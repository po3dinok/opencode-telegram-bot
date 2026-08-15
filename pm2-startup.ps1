<#
.SYNOPSIS
    Compatibility wrapper for the retired PM2 startup path.

.DESCRIPTION
    PM2 must not resurrect an independent Telegram poller. All starts now flow
    through start-stack.bat and the shared atomic instance lock.
#>

& "$PSScriptRoot\start-stack.bat"
exit $LASTEXITCODE
