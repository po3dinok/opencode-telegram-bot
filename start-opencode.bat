@echo off
title OpenCode Stack (PM2 managed)

setlocal enabledelayedexpansion

:: Working directory
set "PROJECT_DIR=C:\Users\Student\Desktop\opencode-telegram-bot"
set "OC_PORT=4097"

set "LOG=%PROJECT_DIR%\start-opencode.log"
echo [%date% %time%] === START === > "%LOG%"

echo ========================================
echo   OpenCode Stack (PM2 managed)
echo   Port: %OC_PORT%
echo ========================================
echo.
cd /d "%PROJECT_DIR%"

:: === PROXY CHECK ===
set "HTTP_PROXY=http://127.0.0.1:8888"
set "HTTPS_PROXY=http://127.0.0.1:8888"
set "NO_PROXY=127.0.0.1,localhost"

netstat -ano | findstr "127.0.0.1:8888" >nul 2>&1
if errorlevel 1 (
    echo [WARNING] Proxy port 8888 not detected. Bot won't connect to Telegram.
    echo   Start Tor + 3proxy first:
    echo     C:\Users\Student\Desktop\PROXY\scripts\start_tor.bat
    echo.
)

:: OpenCode server credentials
if not defined OPENCODE_SERVER_PASSWORD (
    set "OPENCODE_SERVER_PASSWORD=07068ea9-b329-41b9-b430-f3dd01aef158"
)

:: === CLEANUP ===
echo [1/4] Cleaning up...

:: Delete stale pinned session state
if exist "%APPDATA%\opencode-telegram-bot\pinned-state.json" (
    del /f "%APPDATA%\opencode-telegram-bot\pinned-state.json"
    echo       Deleted stale pinned session state
)

:: Stop any previously PM2-managed instances of our apps
echo       Stopping old PM2 instances...
call pm2 delete opencode-serve opencode-bot 2>nul

:: === BUILD ===
echo [2/4] Building Telegram bot...
call npm run build >> "%LOG%" 2>&1
if errorlevel 1 (
    echo [ERROR] Build failed. See %LOG% for details.
    echo [2] BUILD FAILED >> "%LOG%"
    goto :end
)
echo [2] Build OK >> "%LOG%"

:: === START via PM2 ===
echo [3/4] Starting processes via PM2...
call pm2 start ecosystem.config.cjs >> "%LOG%" 2>&1
if errorlevel 1 (
    echo [ERROR] PM2 start failed. See %LOG% for details.
    echo [3] PM2 START FAILED >> "%LOG%"
    goto :end
)
echo [3] PM2 started >> "%LOG%"

:: Save PM2 process list so pm2 resurrect works after reboot
echo [4/4] Saving PM2 process list...
call pm2 save >> "%LOG%" 2>&1
if errorlevel 1 (
    echo [WARNING] pm2 save failed (might need admin). PM2 will not auto-restart on reboot.
    echo [4] PM2 SAVE FAILED >> "%LOG%"
) else (
    echo [4] PM2 saved >> "%LOG%"
)

echo.
echo ========================================
echo   All services are running under PM2!
echo ========================================
echo.
echo   Commands:
echo     pm2 status              — view all processes
echo     pm2 logs                — tail logs
echo     pm2 stop opencode-bot   — stop bot only
echo     pm2 restart all         — restart everything
echo     pm2 save                — save current process list
echo.
echo   Server: http://127.0.0.1:%OC_PORT%
echo   Bot:    @dgejfeshvjebuh_bot
echo   PM2:    auto-restarts on crash; starts on Windows login
echo.

:end
echo.
echo ========================================
echo   Done. Check log: %LOG%
echo ========================================
timeout /t 3 /nobreak >nul
