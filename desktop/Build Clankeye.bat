@echo off
rem Rebuilds the Clankeye desktop app after code changes. Closes a running Clankeye first.
cd /d "%~dp0"
if not exist node_modules\@electron\packager call npm install --no-audit --no-fund || goto :fail
node build.mjs || goto :fail
echo.
echo Clankeye built. Start it from the Desktop / Start Menu shortcut or the taskbar pin.
pause
exit /b 0
:fail
echo.
echo Build FAILED - see the messages above.
pause
exit /b 1
