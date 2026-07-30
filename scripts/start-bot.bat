@echo off
title OpenCode Telegram Bot

set "PROJECT_DIR=C:\Users\Student\Desktop\opencode-telegram-bot"
set "OC_PORT=4097"

cd /d "%PROJECT_DIR%"

echo ========================================
echo   OpenCode Telegram Bot
echo ========================================
echo.

if not exist "dist\index.js" (
    echo [1/2] Building...
    call npm run build
    if errorlevel 1 (
        echo [ERROR] Build failed
        pause
        exit /b 1
    )
    echo       Done
    echo.
) else (
    echo [1/2] Build is up to date
    echo.
)

:: Proxy check
netstat -ano | findstr "127.0.0.1:8888" >nul 2>&1
if errorlevel 1 (
    echo [WARN] Proxy 127.0.0.1:8888 not found
    echo       Start Tor + 3proxy first:
    echo       C:\Users\Student\Desktop\PROXY\scripts\start_tor.bat
    echo.
)

:: OpenCode server check
curl.exe -s --connect-timeout 2 http://127.0.0.1:%OC_PORT%/api/health >nul 2>&1
if errorlevel 1 (
    echo [WARN] OpenCode server on port %OC_PORT% is not responding
    echo       Bot can start it automatically, but start-opencode.bat
    echo       or start-stack.bat is recommended first
    echo.
)

echo [2/2] Starting bot...
echo.
node dist/index.js

echo.
echo [STOP] Bot exited with code %ERRORLEVEL%
pause