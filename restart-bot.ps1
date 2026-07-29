# Restart OpenCode Telegram Bot (NSSM service)
# Run this if the bot stops responding

$botDir = "C:\Users\Student\Desktop\opencode-telegram-bot"
$nssm = "C:\Users\Student\AppData\Local\Programs\nssm\nssm.exe"

try {
    $service = Get-Service -Name "OpenCodeBot" -ErrorAction SilentlyContinue
    if (-not $service) {
        Write-Host "Service OpenCodeBot not found." -ForegroundColor Yellow
        Write-Host "Install first: start-service.bat" -ForegroundColor Cyan
        exit 1
    }

    Write-Host "Stopping OpenCodeBot..." -ForegroundColor Cyan
    Stop-Service OpenCodeBot -Force -ErrorAction SilentlyContinue
    Start-Sleep -Seconds 2

    # Update working directory and env
    & $nssm set OpenCodeBot AppDirectory "$botDir" 2>$null

    Write-Host "Starting OpenCodeBot..." -ForegroundColor Cyan
    Start-Service OpenCodeBot

    Start-Sleep -Seconds 3
    $status = Get-Service -Name "OpenCodeBot"
    if ($status.Status -eq "Running") {
        Write-Host "Done! Bot is running." -ForegroundColor Green
    } else {
        Write-Host "Service status: $($status.Status)" -ForegroundColor Yellow
    }
} catch {
    Write-Host "Error: $_" -ForegroundColor Red
    exit 1
}