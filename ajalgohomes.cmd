@echo off
setlocal
set "AJ_LAUNCHER_DIR=%~dp0"

where node >nul 2>&1
if errorlevel 1 (
    echo AJ AlgoHomes: Node.js was not found on PATH.
    echo Install Node.js 18 or later, then reopen this terminal.
    exit /b 9009
)

node "%AJ_LAUNCHER_DIR%ajalgohomes.js" %*
exit /b %ERRORLEVEL%
