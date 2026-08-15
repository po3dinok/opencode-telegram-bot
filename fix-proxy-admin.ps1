# Run as Administrator.

$nssm = "C:\Users\Student\AppData\Local\Programs\nssm\nssm.exe"
$proxyUrl = "http://127.0.0.1:8888"

Write-Host "=== 1. Configure the OpenCodeServer proxy ==="
& $nssm set OpenCodeServer AppEnvironment "HTTP_PROXY=$proxyUrl" "HTTPS_PROXY=$proxyUrl" "NO_PROXY=127.0.0.1,localhost"
if ($?) { Write-Host "  OK: environment updated" -ForegroundColor Green }

Write-Host "=== 2. Restart OpenCodeServer ==="
Restart-Service -Name OpenCodeServer -ErrorAction Stop
if ($?) { Write-Host "  OK: OpenCodeServer restarted" -ForegroundColor Green }

Write-Host "=== 3. Start the bot through the guarded launcher ==="
& "$PSScriptRoot\start-stack.bat"
if ($?) { Write-Host "  OK: guarded launcher completed" -ForegroundColor Green }

Write-Host "Done." -ForegroundColor Green
pause
