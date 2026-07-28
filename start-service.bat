@echo off
chcp 65001 >nul
set NSSM=C:\Users\Student\AppData\Local\Programs\nssm\nssm.exe
set WORKDIR=C:\Users\Student\Desktop\opencode-telegram-bot
set LOGDIR=%WORKDIR%\logs

echo Configuring and starting OpenCodeBot service...

"%NSSM%" set OpenCodeBot AppDirectory "%WORKDIR%"
"%NSSM%" set OpenCodeBot AppEnvironmentExtra NODE_ENV=production
"%NSSM%" set OpenCodeBot AppStdout "%LOGDIR%\service-out.log"
"%NSSM%" set OpenCodeBot AppStderr "%LOGDIR%\service-err.log"
"%NSSM%" set OpenCodeBot AppRestartDelay 3000
"%NSSM%" set OpenCodeBot AppNoConsole 1

net start OpenCodeBot
if %errorlevel% equ 0 (
    echo Service started successfully!
) else (
    echo Failed to start service.
    pause
    exit /b 1
)

sc query OpenCodeBot | findstr STATE
echo Done.
timeout /t 3 /nobreak >nul