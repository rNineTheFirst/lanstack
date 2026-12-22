@echo off
setlocal
title LanStack host
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo   Node.js is not installed on this PC, so the LanStack host can't start.
  echo   Install Node.js 16 or newer, then double-click start-server.bat again.
  echo.
  pause
  exit /b 1
)

for /f "delims=" %%v in ('node -v') do set NODEVER=%%v
echo   Using Node.js %NODEVER%

if not exist "%~dp0server.js" (
  echo.
  echo   server.js is missing. Keep start-server.bat and server.js in the same folder.
  echo.
  pause
  exit /b 1
)

node "%~dp0server.js" %*

echo.
echo   The LanStack host has stopped.
pause
