@echo off
chcp 65001 >nul
cd /d "%~dp0"
node tools\visual-editor\start-cherchenie.mjs --device phone %*
if errorlevel 1 pause
