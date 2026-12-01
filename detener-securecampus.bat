@echo off
cd /d "%~dp0"
title SecureCampus - detener
echo Deteniendo la API (3001) y la web (3000)...
powershell -NoProfile -ExecutionPolicy Bypass -Command "Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like '*SecureCampus API*' } | ForEach-Object { taskkill /PID $_.ProcessId /T /F | Out-Null }; foreach($p in 3000,3001){ Get-NetTCPConnection -LocalPort $p -State Listen -ErrorAction SilentlyContinue | ForEach-Object { taskkill /PID $_.OwningProcess /T /F | Out-Null } }"
echo Deteniendo los contenedores de Docker (los datos se conservan)...
docker compose stop
echo.
echo SecureCampus detenido.
pause
