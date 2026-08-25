@echo off
setlocal EnableDelayedExpansion
title OpenCode Stack
chcp 1251 >nul
cd /d "%~dp0"

set "OC_PORT=4098"
set "HTTP_PROXY=http://127.0.0.1:8888"
set "HTTPS_PROXY=http://127.0.0.1:8888"
set "NO_PROXY=127.0.0.1,localhost"
:: Do not let unrelated global credentials configure this loopback server.
:: The bot loads its project .env after launch and passes matching credentials
:: when it starts a server itself.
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

:: === BOT INSTANCE GUARD (P1A) ===
:: Do NOT start a second bot if a live instance is already running.
:: The Startup-folder launcher and manual invocations can both call this
:: script — the guard makes the second invocation a no-op and prevents the
:: Telegram 409 Conflict (duplicate getUpdates) race.
:: NOTE: guard logic lives in bot-guard.ps1. The old inline PowerShell in
:: `for /f in ('...')` broke cmd.exe parsing (nested parens/pipes).
set "BOT_ALIVE_PID="
for /f "delims=" %%p in ('powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0bot-guard.ps1" -LockFile "%LOCK_FILE%" -LegacyLockFile "%LEGACY_LOCK_FILE%"') do set "BOT_ALIVE_PID=%%p"
if defined BOT_ALIVE_PID (
    echo [GUARD] Bot already running PID !BOT_ALIVE_PID!. Skipping stack start.
    echo [%date% %time%] BOT GUARD: already running PID !BOT_ALIVE_PID!, stack skipped >> "%LOG%"
    goto :end
)
echo       No live bot instance found. Continuing.

:: === CLEAN STALE ===
echo [1/4] Cleaning stale PID file...
:: NOTE: do NOT delete either instance lock here — the bot owns the canonical
:: shared lock and cleans stale locks after validating the owner PID.
:: Deleting it unconditionally lets a second instance start and causes
:: Telegram 409 Conflict (duplicate getUpdates).
del /f /q "%~dp0bot.pid" >nul 2>&1
echo       Done.

:: === START SERVER (without password - bot manages auth) ===
echo [2/4] Starting OpenCode server...
:: NOTE: proxy vars are inherited from this script's environment (set above).
:: Do NOT re-set them with "set VAR=%VAR% &&" inside cmd /c - the space before
:: "&&" becomes part of the value and breaks the proxy URL in the server.
start "OpenCode Server" /min cmd /c ""%OPENCODE_EXE%" serve --port %OC_PORT% --hostname 127.0.0.1"
echo [%date% %time%] Server started >> "%LOG%"

:: === WAIT FOR HEALTH (P2E: 60x2s = 120s window) ===
echo [3/4] Waiting for server to be ready (up to 120s)...
set WAIT=0
:check
curl.exe -s --max-time 3 --connect-timeout 2 http://127.0.0.1:%OC_PORT%/api/health >nul 2>&1
if errorlevel 1 (
    set /a WAIT+=1
    if !WAIT! lss 60 (
        timeout /t 2 /nobreak >nul
        goto check
    )
    echo   [ERROR] Server not ready after ~120s
    echo [%date% %time%] SERVER NOT READY - bot NOT started >> "%LOG%"
    goto :server_fail
)
echo       Server is healthy on port %OC_PORT%.
echo [%date% %time%] Server healthy >> "%LOG%"

:: === START BOT (only when server is healthy) ===
echo [4/4] Starting Telegram bot...
:: Same as server: proxy vars inherited, no "set ... &&" (trailing-space bug).
start "OpenCode Bot" /min cmd /c "node dist/index.js"
echo [%date% %time%] Bot started >> "%LOG%"

echo.
echo ========================================
echo   Stack started!
echo   Server: http://127.0.0.1:%OC_PORT%
echo   Bot:    @dgejfeshvjebuh_bot
echo ========================================
echo.
echo   Log: start-opencode.log
goto :end

:server_fail
echo.
echo   [ERROR] OpenCode server did not become healthy in time.
echo   Bot was NOT started to avoid a broken session.
echo   See: start-opencode.log
:end
exit /b 0
