@echo off
title NEXORA Messenger
cd /d "%~dp0"
echo Starting NEXORA...
call npm run dev -- --open
pause