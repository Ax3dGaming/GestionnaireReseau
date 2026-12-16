@echo off
cd /d "%~dp0"
if not exist "apps\server\dist\index.js" (
  echo L'application n'est pas encore installee : double-cliquez d'abord sur INSTALLER.bat
  pause
  exit /b 1
)
wscript.exe "%~dp0outils\lancer-cache.vbs" %*
