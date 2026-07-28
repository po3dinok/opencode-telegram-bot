# Restart OpenCode Telegram Bot in PM2
# Run this if the bot stops responding

$ErrorActionPreference = "Stop"
$botDir = "C:\Users\Student\Desktop\opencode-telegram-bot"

try {
    # Check if PM2 daemon is alive
    $pong = pm2 ping 2>&1
    if ($LASTEXITCODE -ne 0 -or $pong -notmatch "pong") {
        Write-Host "PM2 daemon not responding. Restarting..." -ForegroundColor Yellow
        pm2 kill 2>$null
    }
    
    # Check if bot is registered
    $list = pm2 list 2>&1
    if ($list -match "opencode-bot") {
        Write-Host "Restarting opencode-bot..." -ForegroundColor Cyan
        pm2 restart opencode-bot
    } else {
        Write-Host "Starting opencode-bot from ecosystem.config.cjs..." -ForegroundColor Cyan
        pm2 start "$botDir\ecosystem.config.cjs"
    }
    
    pm2 save
    Write-Host "Done! Bot is running." -ForegroundColor Green
} catch {
    Write-Host "Error: $_" -ForegroundColor Red
    exit 1
}