@echo off
rem Plays every multiplayer test in Chrome windows to watch. The results are kept in shots\multiplayer.log.
cd /d "%~dp0"
call npm run test:multiplayer
pause
