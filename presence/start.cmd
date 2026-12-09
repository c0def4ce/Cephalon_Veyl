@echo off
cd /d "%~dp0"
node presence.mjs %*
if errorlevel 1 pause
