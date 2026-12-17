@echo off
chcp 65001 >nul
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\start-local-website.ps1"
if errorlevel 1 (
    pause
    exit /b 1
)
