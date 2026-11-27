@echo off
REM Start the watchdog without opening a console window.
cd /d "%~dp0"
start "" /min powershell.exe -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "%~dp0watchdog.ps1"
exit /b 0
