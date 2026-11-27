@echo off
setlocal EnableDelayedExpansion
title OpenCode Stack
cd /d "%~dp0"

set "OC_PORT=4099"
set "HTTP_PROXY=http://127.0.0.1:8888"
set "HTTPS_PROXY=http://127.0.0.1:8888"
set "NO_PROXY=127.0.0.1,localhost"
set "OPENCODE_SERVER_USERNAME="
set "OPENCODE_SERVER_PASSWORD="
set "OPENCODE_EXE=%APPDATA%\npm\node_modules\opencode-ai\bin\opencode.exe"
if not exist "%OPENCODE_EXE%" set "OPENCODE_EXE=opencode"
set "LOG=%~dp0start-opencode.log"
set "APP_HOME=%APPDATA%\opencode-telegram-bot"
set "LOCK_FILE=%APP_HOME%\run\bot-instance.lock"
set "LEGACY_LOCK_FILE=%~dp0.bot-instance.lock"

echo [%date% %time%] === OpenCode Stack Start === > "%LOG%"
echo ========================================
echo   OpenCode Stack
echo   Port: %OC_PORT%
echo ========================================
echo.

call "%~dp0start-watchdog.bat"

set "BOT_ALIVE_PID="
for /f "delims=" %%p in ('powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0bot-guard.ps1" -LockFile "%LOCK_FILE%" -LegacyLockFile "%LEGACY_LOCK_FILE%"') do set "BOT_ALIVE_PID=%%p"
if defined BOT_ALIVE_PID (
    echo [GUARD] Bot already running PID !BOT_ALIVE_PID!. Skipping stack start.
    echo [%date% %time%] BOT GUARD: already running PID !BOT_ALIVE_PID!, stack skipped >> "%LOG%"
    goto :end
)

del /f /q "%~dp0bot.pid" >nul 2>&1
echo [1/4] Starting OpenCode server...
start "OpenCode Server" /min cmd /c ""%OPENCODE_EXE%" serve --port %OC_PORT% --hostname 127.0.0.1"
echo [%date% %time%] Server started >> "%LOG%"

echo [2/4] Waiting for server health (up to 120s)...
set WAIT=0
:check
curl.exe -s --max-time 3 --connect-timeout 2 http://127.0.0.1:%OC_PORT%/api/health >nul 2>&1
if errorlevel 1 (
    set /a WAIT+=1
    if !WAIT! lss 60 (
        timeout /t 2 /nobreak >nul
        goto check
    )
    echo [ERROR] Server not ready; bot not started.
    echo [%date% %time%] SERVER NOT READY - bot NOT started >> "%LOG%"
    goto :end
)
echo [3/4] Server is healthy on port %OC_PORT%.
echo [%date% %time%] Server healthy >> "%LOG%"
echo [4/4] Starting Telegram bot...
start "OpenCode Bot" /min cmd /c "node dist/index.js"
echo [%date% %time%] Bot started >> "%LOG%"

:end
exit /b 0
