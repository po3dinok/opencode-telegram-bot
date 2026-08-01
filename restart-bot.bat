@echo off
rem ============================================================
rem  restart-bot.bat - restart the Telegram bot (self-restart)
rem  Usage: restart-bot.bat <pid>
rem  Waits 2s, kills the current bot process and starts it
rem  again (node dist/index.js) with proxy env vars,
rem  same as start-stack.bat. Does NOT touch OpenCode server.
rem ============================================================
setlocal
set "PID=%~1"
if "%PID%"=="" (
    echo [ERROR] No PID given. Usage: restart-bot.bat ^<pid^>
    exit /b 1
)

powershell -NoProfile -Command "Start-Sleep -Seconds 2"
taskkill /f /pid "%PID%" >nul 2>&1

cd /d "%~dp0"
start "OpenCode Bot" /min cmd /c "set HTTP_PROXY=http://127.0.0.1:8888 && set HTTPS_PROXY=http://127.0.0.1:8888 && set NO_PROXY=127.0.0.1,localhost && node dist/index.js"
