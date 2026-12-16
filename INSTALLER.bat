@echo off
title Installation du Gestionnaire Reseau V2
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0outils\installer.ps1"
echo.
pause
