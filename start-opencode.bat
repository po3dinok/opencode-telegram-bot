@echo off
title OpenCode Stack (standalone bot)

setlocal enabledelayedexpansion

:: Working directory
set "PROJECT_DIR=C:\Users\Student\Desktop\opencode-telegram-bot"

set "LOG=%PROJECT_DIR%\start-opencode.log"
echo [%date% %time%] === START === > "%LOG%"

echo ========================================
echo   OpenCode Server + Telegram Bot
echo   (standalone, from source)
echo   Log: %LOG%
echo ========================================
echo.
cd /d "%PROJECT_DIR%"

:: === PROXY CHECK ===
:: Proxy (for Telegram bot only, server doesn't need it)
set "HTTP_PROXY=http://127.0.0.1:8888"
set "HTTPS_PROXY=http://127.0.0.1:8888"
:: Exclude localhost from proxy — OpenCode server and bot API on :4096 must go direct
set "NO_PROXY=127.0.0.1,localhost"

:: Quick check — proxy should be running on port 8888 (Tor + 3proxy stack)
netstat -ano | findstr "127.0.0.1:8888" >nul 2>&1
if errorlevel 1 (
    echo [WARNING] Proxy port 8888 not detected. Bot won't connect to Telegram.
    echo   Start Tor + 3proxy first:
    echo     C:\Users\Student\Desktop\PROXY\scripts\start_tor.bat
    echo.
)

:: OpenCode server credentials (fallback if global env not set)
if not defined OPENCODE_SERVER_PASSWORD (
    set "OPENCODE_SERVER_PASSWORD=07068ea9-b329-41b9-b430-f3dd01aef158"
)
set "AUTH_CRED=opencode:%OPENCODE_SERVER_PASSWORD%"

:: Check if opencode is in PATH
where opencode >nul 2>&1
if errorlevel 1 (
    echo [ERROR] opencode not found in PATH. Install it first.
    echo [ERROR] opencode not found in PATH >> "%LOG%"
    goto :end
)

:: === CLEANUP ===
echo [1/4] Cleaning up...

:: Kill ALL opencode processes (not just by port — stale orphans accumulate)
taskkill /f /im opencode.exe >nul 2>&1

:: Kill any Telegram bot node processes (match by the local project path)
for /f "tokens=2 delims=," %%a in ('wmic process where "CommandLine like '%%opencode-telegram-bot%%'" get ProcessId /format:csv 2^>nul ^| findstr /r "^[0-9]"') do (
    taskkill /f /pid %%a >nul 2>&1
)

:: Kill stale processes on our ports (belt-and-suspenders)
for /f "tokens=5" %%a in ('netstat -ano ^| findstr "LISTENING" ^| findstr "127.0.0.1:4096"') do (
    taskkill /f /pid %%a >nul 2>&1
)
for /f "tokens=5" %%a in ('netstat -ano ^| findstr "LISTENING" ^| findstr "127.0.0.1:4097"') do (
    taskkill /f /pid %%a >nul 2>&1
)

:: Delete stale pinned session state — forces bot to start fresh (no dead session reattach)
if exist "%APPDATA%\opencode-telegram-bot\pinned-state.json" (
    del /f "%APPDATA%\opencode-telegram-bot\pinned-state.json"
    echo       Deleted stale pinned session state
)

:: Wait for ports to release
timeout /t 3 /nobreak >nul

:: Start OpenCode server
echo [2/4] Starting OpenCode server (port 4096)...
start "OpenCode Server" cmd /c "opencode serve --port 4096 --hostname 127.0.0.1"
echo [2] opencode serve started >> "%LOG%"

:: Wait for server with auth health check
echo [3/4] Waiting for OpenCode server...
set "retries=0"
:check
set /a retries+=1
if !retries! gtr 30 (
    echo [ERROR] OpenCode server failed to start after 30 retries.
    echo [3] TIMEOUT opencode serve not ready after 30 retries >> "%LOG%"
    goto :end
)
curl -s -u "%AUTH_CRED%" http://127.0.0.1:4096/global/health >nul 2>&1
if errorlevel 1 (
    timeout /t 2 /nobreak >nul
    goto check
)
echo       OpenCode server is ready!
echo [3] opencode serve is healthy >> "%LOG%"

:: Build the bot from source
echo [4/4] Building and starting Telegram bot...
call npm run build >> "%LOG%" 2>&1
if errorlevel 1 (
    echo [ERROR] Build failed. See %LOG% for details.
    echo [4] BUILD FAILED >> "%LOG%"
    goto :end
)
echo [4] Build OK >> "%LOG%"

:: Start bot — creates its own console window
echo [4] Starting bot... >> "%LOG%"
start "OpenCode Telegram Bot" cmd /c "node ."
timeout /t 3 /nobreak >nul

echo.
echo ========================================
echo   All services are running!
echo   Close this window to stop everything.
echo ========================================
echo.
echo   Server:     http://127.0.0.1:4096
echo   Auth:       Basic (opencode:xxx)
echo   Bot:        @dgejfeshvjebuh_bot
echo   Working dir: %PROJECT_DIR%
echo   Log:        %LOG%
echo.

:end
echo.
echo ========================================
echo   Press any key to close this window.
echo   Check log for details: %LOG%
echo ========================================
pause
