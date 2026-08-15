@echo off
setlocal

rem Compatibility launcher. All starts flow through the guarded stack entrypoint
rem so manual, Startup, and watchdog launches cannot create independent pollers.
call "%~dp0..\start-stack.bat"
exit /b %ERRORLEVEL%
