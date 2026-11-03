@echo off
rem Starts the local server, then opens the game in your default browser.
cd /d "%~dp0"
start "" /b cmd /c "timeout /t 3 /nobreak >nul & start http://127.0.0.1:5180/"
npx vite --logLevel warn
