@echo off
chcp 65001 >nul
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0radar\scripts\start-radar.ps1"
if errorlevel 1 pause
