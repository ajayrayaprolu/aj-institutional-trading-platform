@echo off
setlocal EnableExtensions

rem AJ-server.bat
rem Place this file in the project root, beside package.json and start-server.js.

set "AJ_ROOT=%~dp0"
set "AJ_PID_FILE=%AJ_ROOT%.logs\aj-server.pid"
set "AJ_MODE=%~1"

if /I "%AJ_MODE%"=="-start" goto START_NORMAL
if /I "%AJ_MODE%"=="-trace" goto START_TRACE
if /I "%AJ_MODE%"=="-stop" goto STOP_SERVER
goto USAGE

:START_NORMAL
call :START_SERVER 0
exit /b %ERRORLEVEL%

:START_TRACE
call :START_SERVER 1
exit /b %ERRORLEVEL%

:START_SERVER
if not exist "%AJ_ROOT%package.json" (
    echo ERROR: package.json not found in "%AJ_ROOT%"
    exit /b 1
)

if not exist "%AJ_ROOT%node_modules" (
    echo ERROR: node_modules not found. Install dependencies first.
    exit /b 1
)

if exist "%AJ_PID_FILE%" (
    for /f "usebackq delims=" %%P in ("%AJ_PID_FILE%") do set "OLD_PID=%%P"
    if defined OLD_PID (
        tasklist /FI "PID eq %OLD_PID%" 2>nul | findstr /R /C:"[ ]%OLD_PID%[ ]" >nul
        if not errorlevel 1 (
            echo AJ server appears to be running already. PID: %OLD_PID%
            echo Use: AJ-server -stop
            exit /b 1
        )
    )
    del "%AJ_PID_FILE%" >nul 2>&1
)

if not exist "%AJ_ROOT%.logs" mkdir "%AJ_ROOT%.logs" >nul 2>&1

set "AJ_TRACE_VALUE=%~1"
if "%AJ_TRACE_VALUE%"=="1" (
    set "AJ_TITLE=AJ Server - TRACE MODE"
    set "AJ_COMMAND=set AJ_PO_TRACE=1&& cd /d ""%AJ_ROOT%"" && npm run server"
    echo Starting AJ server WITH PO tracing...
) else (
    set "AJ_TITLE=AJ Server"
    set "AJ_COMMAND=set AJ_PO_TRACE=&& cd /d ""%AJ_ROOT%"" && npm run server"
    echo Starting AJ server with tracing DISABLED...
)

rem Start a separate visible console. Save its PID so -stop can terminate
rem the console and all descendants (npm, node, start-server.js).
"C:\Program Files\PowerShell\7\pwsh.exe" -NoProfile -ExecutionPolicy Bypass -Command ^
 "$ErrorActionPreference='Stop';" ^
 "$root=$env:AJ_ROOT; $pidFile=$env:AJ_PID_FILE;" ^
 "$pwsh='C:\Program Files\PowerShell\7\pwsh.exe';" ^
 "$serverCommand='& { if ($env:AJ_TRACE_VALUE -eq ''1'') { $env:AJ_PO_TRACE = ''1'' } else { Remove-Item Env:AJ_PO_TRACE -ErrorAction SilentlyContinue }; Set-Location -LiteralPath $env:AJ_ROOT; npm run server }';" ^
 "$p=Start-Process -FilePath $pwsh -ArgumentList @('-NoExit','-NoProfile','-Command',$serverCommand) -WorkingDirectory $root -PassThru;" ^
 "Set-Content -LiteralPath $pidFile -Value $p.Id -Encoding ASCII;" ^
 "Write-Host ('AJ server PowerShell 7 console started. PID: ' + $p.Id);"
if errorlevel 1 (
    echo ERROR: Could not launch the AJ server console.
    exit /b 1
)

echo.
echo Server startup output will appear in the new AJ Server console.
echo Stop it later with: AJ-server -stop
exit /b 0

:STOP_SERVER
if not exist "%AJ_PID_FILE%" (
    echo No AJ server PID file found. The server may already be stopped.
    exit /b 0
)

set "AJ_PID="
for /f "usebackq delims=" %%P in ("%AJ_PID_FILE%") do set "AJ_PID=%%P"

if not defined AJ_PID (
    del "%AJ_PID_FILE%" >nul 2>&1
    echo PID file was empty. Removed it.
    exit /b 0
)

echo Stopping AJ server process tree (PID %AJ_PID%)...
taskkill /PID %AJ_PID% /T /F >nul 2>&1
if errorlevel 1 (
    echo Process was not running, or Windows could not terminate it.
) else (
    echo AJ server process tree stopped.
)

del "%AJ_PID_FILE%" >nul 2>&1
exit /b 0

:USAGE
echo.
echo AJ-server command usage:
echo   AJ-server -start   Start normally; tracing disabled
echo   AJ-server -Trace   Start with PO tracing enabled for this session
echo   AJ-server -stop    Stop the server process tree
echo.
exit /b 2
