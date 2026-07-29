# Запускать от АДМИНИСТРАТОРА (правый клик -> Run as Administrator)

$nssm = "C:\Users\Student\AppData\Local\Programs\nssm\nssm.exe"
$proxyUrl = "http://127.0.0.1:8888"

Write-Host "=== 1. Добавляем прокси в OpenCodeServer ==="
& $nssm set OpenCodeServer AppEnvironment "HTTP_PROXY=$proxyUrl" "HTTPS_PROXY=$proxyUrl" "NO_PROXY=127.0.0.1,localhost"
if ($?) { Write-Host "  OK: переменные записаны" -ForegroundColor Green }

Write-Host "=== 2. Перезапускаем OpenCodeServer ==="
Restart-Service -Name OpenCodeServer -ErrorAction Stop
if ($?) { Write-Host "  OK: OpenCodeServer перезапущен" -ForegroundColor Green }

Write-Host "=== 3. Включаем автозапуск OpenCodeBot ==="
Set-Service -Name OpenCodeBot -StartupType Automatic -ErrorAction Stop
if ($?) { Write-Host "  OK: тип запуска Automatic" -ForegroundColor Green }

Write-Host "=== 4. Запускаем OpenCodeBot ==="
Start-Service -Name OpenCodeBot -ErrorAction Stop
if ($?) { Write-Host "  OK: OpenCodeBot запущен" -ForegroundColor Green }

Write-Host ""
Write-Host "Готово!" -ForegroundColor Green
pause
