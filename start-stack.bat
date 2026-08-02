@echo off
setlocal EnableDelayedExpansion
title OpenCode Stack
chcp 1251 >nul
cd /d "%~dp0"

set "OC_PORT=4097"
set "HTTP_PROXY=http://127.0.0.1:8888"
set "HTTPS_PROXY=http://127.0.0.1:8888"
set "NO_PROXY=127.0.0.1,localhost"

set "LOG=%~dp0start-opencode.log"

echo [%date% %time%] === OpenCode Stack Start === > "%LOG%"

echo ========================================
echo   OpenCode Stack
echo   Port: %OC_PORT%
echo ========================================
echo.

:: === CLEAN STALE ===
echo [1/4] Cleaning stale PID file...
:: NOTE: do NOT delete .bot-instance.lock here — the bot itself cleans stale
:: locks (dead PID) and uses a live lock to refuse duplicate instances.
:: Deleting it unconditionally lets a second instance start and causes
:: Telegram 409 Conflict (duplicate getUpdates).
del /f /q "%~dp0bot.pid" >nul 2>&1
echo       Done.

:: === START SERVER (without password � bot manages auth) ===
echo [2/4] Starting OpenCode server...
:: NOTE: proxy vars are inherited from this script's environment (set above).
:: Do NOT re-set them with "set VAR=%VAR% &&" inside cmd /c - the space before
:: "&&" becomes part of the value and breaks the proxy URL in the server.
start "OpenCode Server" /min cmd /c "opencode serve --port %OC_PORT% --hostname 127.0.0.1"
echo [%date% %time%] Server started >> "%LOG%"

:: === WAIT FOR HEALTH ===
echo [3/4] Waiting for server to be ready...
set WAIT=0
:check
curl.exe -s --max-time 3 --connect-timeout 2 http://127.0.0.1:%OC_PORT%/api/health >nul 2>&1
if errorlevel 1 (
    set /a WAIT+=1
    if !WAIT! lss 30 (
        timeout /t 2 /nobreak >nul
        goto check
    )
    echo   [ERROR] Server not ready after ~90s
    echo [%date% %time%] SERVER NOT READY >> "%LOG%"
    goto :bot
)
echo       Server is healthy on port %OC_PORT%.
echo [%date% %time%] Server healthy >> "%LOG%"

:: === START BOT ===
:bot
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
