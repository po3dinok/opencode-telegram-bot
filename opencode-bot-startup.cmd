@echo off
REM Auto-start OpenCode Telegram Bot via PM2
REM Copy this file to shell:startup to enable auto-start on login

powershell.exe -ExecutionPolicy Bypass -File "%~dp0pm2-startup.ps1"
