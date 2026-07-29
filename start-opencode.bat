@echo off
title OpenCode Stack

setlocal enabledelayedexpansion

:: Working directory
set "PROJECT_DIR=C:\Users\Student\Desktop\opencode-telegram-bot"
set "OC_PORT=4097"
set "LOG=%PROJECT_DIR%\start-opencode.log"

echo [%date% %time%] === START === > "%LOG%"

echo ========================================
echo   OpenCode Stack
echo   Port: %OC_PORT%
echo ========================================
echo.
cd /d "%PROJECT_DIR%"

:: === PROXY CHECK ===
set "HTTP_PROXY=http://127.0.0.1:8888"
set "HTTPS_PROXY=http://127.0.0.1:8888"
set "NO_PROXY=127.0.0.1,localhost"

netstat -ano | findstr "127.0.0.1:8888" >nul 2>&1
if errorlevel 1 (
    echo [WARNING] Proxy port 8888 not detected. Bot won't connect to Telegram.
    echo   Start Tor + 3proxy first:
    echo     C:\Users\Student\Desktop\PROXY\scripts\start_tor.bat
    echo.
)

:: OpenCode server credentials
if not defined OPENCODE_SERVER_PASSWORD (
    set "OPENCODE_SERVER_PASSWORD=07068ea9-b329-41b9-b430-f3dd01aef158"
)

:: === BUILD ===
echo [1/3] Building Telegram bot...
call npm run build >> "%LOG%" 2>&1
if errorlevel 1 (
    echo [ERROR] Build failed. See %LOG% for details.
    echo [1] BUILD FAILED >> "%LOG%"
    goto :end
)
echo [1] Build OK >> "%LOG%"

:: === CLEANUP old server ===
echo [2/3] Stopping old OpenCode server...
for /f "tokens=5" %%a in ('netstat -ano ^| findstr "LISTENING" ^| findstr "127.0.0.1:%OC_PORT%"') do (
    taskkill /f /pid %%a >nul 2>&1
    echo [2] Killed PID %%a on port %OC_PORT% >> "%LOG%"
)
timeout /t 2 /nobreak >nul

:: === START OpenCode server ===
echo [3/3] Starting OpenCode server with proxy...
start "OpenCode Server" /min cmd /c "opencode serve --port %OC_PORT% --hostname 127.0.0.1"
echo [3] opencode serve started >> "%LOG%"

:: Wait for health check
set "WAIT=0"
:check
timeout /t 2 /nobreak >nul
curl.exe -s --connect-timeout 2 http://127.0.0.1:%OC_PORT%/api/health >nul 2>&1
if errorlevel 1 (
    set /a WAIT+=1
    if !WAIT! lss 15 goto check
    echo [3] SERVER NOT READY >> "%LOG%"
    echo Server did not start after 30s.
) else (
    echo [%date% %time%] Server is healthy >> "%LOG%"
    echo Server is healthy on port %OC_PORT%.
)

:: === NSSM service ===
sc query OpenCodeBot >nul 2>&1
if errorlevel 1 (
    echo Bot service not installed. Run start-service.bat first.
) else (
    echo Bot service OpenCodeBot exists.
    echo Start with: net start OpenCodeBot
)

echo.
echo ========================================
echo   Stack is ready!
echo ========================================
echo.
echo   Server: http://127.0.0.1:%OC_PORT%
echo   Bot:    @dgejfeshvjebuh_bot
echo   NSSM:   net start/stop OpenCodeBot
echo.

:end
echo.
echo ========================================
echo   Done. Check log: %LOG%
echo ========================================
timeout /t 3 /nobreak >nul
