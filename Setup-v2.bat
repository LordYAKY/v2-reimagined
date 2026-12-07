@echo off
set NODE_NO_WARNINGS=1
title VTuber Stage v2 Studio Editor
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js was not found on this PC.
  echo Install Node.js LTS from https://nodejs.org then open Setup-v2.bat again.
  pause
  exit /b 1
)

if not exist "node_modules" (
  echo Installing required packages ^(first run only, may take a minute^)...
  call npm install --no-audit --no-fund --loglevel=error --no-progress
  if errorlevel 1 (
    echo Package installation failed. Check your internet connection and try again.
    pause
    exit /b 1
  )
)

echo Starting VTuber Stage v2 Studio Editor ^(keep this window open while editing^)...
node src/v2/studio/v2-studio.mjs --open
pause
