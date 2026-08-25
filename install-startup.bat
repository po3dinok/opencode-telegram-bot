@echo off
REM Install OpenCode Telegram Bot to Windows auto-start
REM
REM Startup folder (current user) is the only supported automatic launcher.
REM
REM Usage:
REM   install-startup.bat         — install to Startup folder
REM   install-startup.bat remove  — remove auto-start

set STARTUP=%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup
set SCRIPT=%~dp0opencode-bot-startup.cmd
set LEGACY_TASK=OpenCodeTelegramBot
set LEGACY_WATCHDOG_TASK=WatchdogSupervisor

if /i "%1"=="remove" goto remove

echo.
echo Installing to Startup folder...
copy "%SCRIPT%" "%STARTUP%\opencode-bot.cmd"
schtasks /Delete /TN "%LEGACY_TASK%" /F >nul 2>&1
schtasks /Delete /TN "%LEGACY_WATCHDOG_TASK%" /F >nul 2>&1
echo.
echo Done! The bot will start automatically when you log in.
echo To verify, check: %STARTUP%\opencode-bot.cmd
echo.
echo To remove: install-startup.bat remove
goto end

:remove
echo.
echo Removing auto-start...
if exist "%STARTUP%\opencode-bot.cmd" (
    del "%STARTUP%\opencode-bot.cmd"
    echo Removed from Startup folder.
)
schtasks /Delete /TN "%LEGACY_TASK%" /F >nul 2>&1
schtasks /Delete /TN "%LEGACY_WATCHDOG_TASK%" /F >nul 2>&1
echo Done.
goto end

:end
echo.
pause
