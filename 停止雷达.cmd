@echo off
chcp 65001 >nul
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0radar\scripts\stop-radar.ps1"
if errorlevel 1 pause
