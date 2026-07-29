@echo off
chcp 65001 >nul
title Rotate Identity - Tor NEWNYM + server restart

set "OC_PORT=4097"
set "LOG=C:\Users\Student\Desktop\opencode-telegram-bot\logs\rotate-identity.log"

echo [%date% %time%] === ROTATE START === > "%LOG%"

:: === Step 1: Change Tor identity (inline, no popup window) ===
echo [1/3] Changing Tor identity...
powershell -NoProfile -Command "$c=New-Object System.Net.Sockets.TcpClient('127.0.0.1',9051);$s=$c.GetStream();$w=New-Object System.IO.StreamWriter($s);$r=New-Object System.IO.StreamReader($s);$w.WriteLine('AUTHENTICATE \"opencode123\"');$w.Flush();$r.ReadLine()|Out-Null;$w.WriteLine('SIGNAL NEWNYM');$w.Flush();$r.ReadLine()|Out-Null;$c.Close()" >nul 2>&1
echo [1] Tor NEWNYM sent >> "%LOG%"

:: === Step 2: Kill old opencode serve (NOT Desktop) ===
echo [2/3] Restarting OpenCode server...

:: Find and kill only opencode serve (not Desktop GUI)
for /f "tokens=5" %%a in ('netstat -ano ^| findstr "LISTENING" ^| findstr "127.0.0.1:%OC_PORT%"') do (
    tasklist /fi "PID eq %%a" 2>nul | findstr "opencode" >nul 2>&1
    if errorlevel 1 (
        taskkill /f /pid %%a >nul 2>&1
        echo [2] Killed PID %%a on port %OC_PORT% >> "%LOG%"
    )
)

:: Also kill any orphan opencode serve windows
for /f "tokens=2 delims=," %%a in ('wmic process where "CommandLine like '%%opencode serve%%' and not CommandLine like '%%desktop%%'" get ProcessId /format:csv 2^>nul') do (
    taskkill /f /pid %%a >nul 2>&1
    echo [2] Killed opencode serve PID %%a >> "%LOG%"
)

timeout /t 2 /nobreak >nul

:: === Step 3: Start fresh server with proxy ===
echo [3/3] Starting OpenCode server on port %OC_PORT%...
set "HTTP_PROXY=http://127.0.0.1:8888"
set "HTTPS_PROXY=http://127.0.0.1:8888"
set "NO_PROXY=127.0.0.1,localhost"
start /min "OpenCode Server" cmd /c "opencode serve --port %OC_PORT% --hostname 127.0.0.1"
echo [3] opencode serve started >> "%LOG%"

:: Wait for health check
set "WAIT=0"
:check
timeout /t 2 /nobreak >nul
curl.exe -s --connect-timeout 2 http://127.0.0.1:%OC_PORT%/api/health >nul 2>&1
if errorlevel 1 (
    set /a WAIT+=1
    if !WAIT! lss 10 goto check
    echo [3] SERVER NOT READY >> "%LOG%"
    echo Server did not start after 20s.
    exit /b 1
)

echo [%date% %time%] Server is healthy >> "%LOG%"
echo Server restarted and healthy on port %OC_PORT%.
exit /b 0
