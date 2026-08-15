@echo off
setlocal

rem The legacy NSSM bot service is retired. Keep this compatibility wrapper so
rem old shortcuts still use the one guarded startup path.
call "%~dp0start-stack.bat"
exit /b %ERRORLEVEL%
