@echo off
REM Start the watchdog script silently (no window).
REM Uses WScript to hide the PowerShell console window.
cd /d "%~dp0"
start /min "" powershell.exe -WindowStyle Hidden -ExecutionPolicy Bypass -File "%~dp0watchdog.ps1"
