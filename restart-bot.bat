@echo off
rem ============================================================
rem  restart-bot.bat - restart the Telegram bot (self-restart)
rem  Usage: restart-bot.bat <pid>
rem  Waits 2s, kills the current bot process and starts it
rem  again through the single guarded stack entrypoint.
rem ============================================================
setlocal
set "PID=%~1"
if "%PID%"=="" (
    echo [ERROR] No PID given. Usage: restart-bot.bat ^<pid^>
    exit /b 1
)

powershell -NoProfile -Command "Start-Sleep -Seconds 2"
taskkill /f /pid "%PID%" >nul 2>&1

call "%~dp0start-stack.bat"
exit /b %ERRORLEVEL%
