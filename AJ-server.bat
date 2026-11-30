@echo off
setlocal EnableExtensions
rem AJ-server.bat - HF7 scoped production launcher
rem This launcher uses scoped production lifecycle control; it never kills all Node listeners.
set "AJ_ROOT=%~dp0"
set "AJ_MODE=%~1"
if /I "%AJ_MODE%"=="-start" goto RUN_START
if /I "%AJ_MODE%"=="-trace" goto RUN_TRACE
if /I "%AJ_MODE%"=="-stop" goto RUN_STOP
goto USAGE

:RUN_START
set "AJ_MODE=start"
goto RUN

:RUN_TRACE
set "AJ_MODE=trace"
goto RUN

:RUN_STOP
set "AJ_MODE=stop"
goto RUN

:RUN
set "AJ_PS="
where pwsh.exe >nul 2>nul
if not errorlevel 1 set "AJ_PS=pwsh.exe"
if not defined AJ_PS (
  if exist "%ProgramFiles%\PowerShell\7\pwsh.exe" set "AJ_PS=%ProgramFiles%\PowerShell\7\pwsh.exe"
)
if not defined AJ_PS (
  echo ERROR: PowerShell 7 (pwsh.exe) is required. No Node process was started or stopped.
  exit /b 1
)
if not exist "%AJ_ROOT%AJ-Server-Production.ps1" (
  echo ERROR: AJ-Server-Production.ps1 is missing beside AJ-server.bat.
  echo Copy both HF7 source launcher files into the project root.
  exit /b 1
)
"%AJ_PS%" -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%AJ_ROOT%AJ-Server-Production.ps1" -Root "%AJ_ROOT%" -Mode "%AJ_MODE%"
set "AJ_RC=%ERRORLEVEL%"
exit /b %AJ_RC%

:USAGE
echo.
echo AJ-server command usage:
echo   AJ-server -start   Start/reuse this project's production services safely
echo   AJ-server -Trace   Start/reuse production services with AJ_PO_TRACE=1
echo   AJ-server -stop    Stop only PID-verified processes started by this launcher
echo.
echo Production serves the built dist assets. Vite development server is not started.
echo Existing shared HTTPS proxies and unrelated Node.js applications are never killed.
exit /b 2
