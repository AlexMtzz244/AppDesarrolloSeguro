@echo off
REM SecureCampus - demostraciones automatizadas de la presentacion.
REM Doble clic: abre el menu. Tambien acepta argumentos, por ejemplo:
REM   demos-securecampus.bat 4            solo la demo 4
REM   demos-securecampus.bat todas        las 9 en orden
REM   demos-securecampus.bat 4 --sin-pausas
chcp 65001 >nul
cd /d "%~dp0"
title SecureCampus - demostraciones

where node >nul 2>&1
if errorlevel 1 (
  echo No se encontro Node.js. Instala Node 18 o superior ^(el proyecto usa Node 22^).
  pause
  exit /b 1
)

node "scripts\demos\demos.mjs" %*
echo.
pause
