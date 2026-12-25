@echo off
setlocal
cd /d "%~dp0"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0start-local.ps1" continuous %*
if errorlevel 1 (
  echo.
  echo The local launcher stopped. Read the message above.
  pause
  exit /b 1
)
if "%~1"=="" pause
