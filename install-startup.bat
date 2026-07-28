@echo off
REM Install OpenCode Telegram Bot to Windows auto-start
REM
REM Options:
REM   1. Startup folder (current user) — runs when user logs in
REM   2. Task Scheduler — runs at boot, even before login (requires admin)
REM
REM Usage:
REM   install-startup.bat         — install to Startup folder (no admin)
REM   install-startup.bat task    — install via Task Scheduler (run as admin)
REM   install-startup.bat remove  — remove auto-start

set STARTUP=%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup
set SCRIPT=%~dp0opencode-bot-startup.cmd
set TASK_NAME=OpenCodeTelegramBot

if /i "%1"=="remove" goto remove
if /i "%1"=="task" goto task

echo.
echo Installing to Startup folder...
copy "%SCRIPT%" "%STARTUP%\opencode-bot.cmd"
echo.
echo Done! The bot will start automatically when you log in.
echo To verify, check: %STARTUP%\opencode-bot.cmd
echo.
echo To remove: install-startup.bat remove
echo To use Task Scheduler instead (runs at boot): install-startup.bat task
goto end

:task
echo.
echo Installing via Task Scheduler (admin required)...
schtasks /Create /TN "%TASK_NAME%" /TR "cmd /c \"%SCRIPT%\"" /SC ONLOGON /RL HIGHEST /F
if %ERRORLEVEL% equ 0 (
    echo Done! Task Scheduler entry created.
    echo The bot will start at user logon with highest privileges.
) else (
    echo Failed. Try running as Administrator.
)
goto end

:remove
echo.
echo Removing auto-start...
if exist "%STARTUP%\opencode-bot.cmd" (
    del "%STARTUP%\opencode-bot.cmd"
    echo Removed from Startup folder.
)
schtasks /Delete /TN "%TASK_NAME%" /F >nul 2>&1
if %ERRORLEVEL% equ 0 (
    echo Removed Task Scheduler entry.
)
echo Done.
goto end

:end
echo.
pause
