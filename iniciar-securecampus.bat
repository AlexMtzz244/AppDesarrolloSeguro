@echo off
chcp 65001 >nul
cd /d "%~dp0"
title SecureCampus - arranque

echo ============================================================
echo  SecureCampus - arranque completo
echo ============================================================
git log --oneline -1 2>nul
echo.

REM --- 1. Docker Desktop -------------------------------------------------
docker info >nul 2>&1
if %errorlevel%==0 goto docker_ok
echo Docker no esta corriendo. Iniciando Docker Desktop...
if exist "%ProgramFiles%\Docker\Docker\Docker Desktop.exe" (
  start "" "%ProgramFiles%\Docker\Docker\Docker Desktop.exe"
) else (
  echo No encontre Docker Desktop. Abrelo manualmente y vuelve a ejecutar este archivo.
  pause
  exit /b 1
)
set /a intentos=0
:esperar_docker
timeout /t 5 /nobreak >nul
set /a intentos+=1
docker info >nul 2>&1
if %errorlevel%==0 goto docker_ok
if %intentos% geq 36 (
  echo Docker no respondio en 3 minutos. Revisa Docker Desktop y vuelve a intentar.
  pause
  exit /b 1
)
echo   esperando a Docker... (%intentos%/36)
goto esperar_docker
:docker_ok
echo Docker listo.
echo.

REM --- 2. Cerrar una ejecucion anterior (si no, su log queda bloqueado) -----
powershell -NoProfile -Command "Get-CimInstance Win32_Process | Where-Object { $_.ProcessId -ne $PID -and ($_.CommandLine -like '*iniciar-securecampus.ps1*' -or $_.CommandLine -like '*SecureCampus API*') } | ForEach-Object { taskkill /PID $_.ProcessId /T /F 2>$null | Out-Null }"
if not exist logs mkdir logs

REM --- 3. Infraestructura, migraciones, semilla, API y web -----------------
echo Se abriran tres ventanas: esta (web), "SecureCampus API" y, al final,
echo "SecureCampus - verificacion" con la comprobacion de todos los servicios.
echo NO cierres esta ni la de la API: al cerrarlas se detienen la web y la API.
echo Registros: logs\arranque.log, logs\api.log y logs\verificacion.log
echo.
powershell -NoProfile -ExecutionPolicy Bypass -Command "& '.\iniciar-securecampus.ps1' *>&1 | Tee-Object -FilePath '.\logs\arranque.log'"
echo.
echo El arranque termino (codigo %errorlevel%). Revisa el mensaje de arriba.
pause
