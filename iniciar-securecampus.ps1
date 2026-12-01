# Arranque completo de SecureCampus (lo llama iniciar-securecampus.bat).
#
# 1. Cierra una ejecucion anterior (API, web) si sigue abierta.
# 2. scripts\setup.ps1 -SinArrancar : contenedores, migraciones y semilla;
#    ademas deja cargado el .env en esta sesion (los procesos hijos lo heredan).
# 3. Arranca la API en su propia ventana (log en logs\api.log; si se cae, se
#    reinicia sola) y espera a que escuche en 3001.
# 4. Arranca la web en esta ventana. Cuando responde, abre una ventana con la
#    verificacion completa (verificar-securecampus.ps1) y el navegador.
#
# La API y la web no se arrancan a la vez con `pnpm dev` porque en un equipo
# de 8 GB, compilar Nest y Next en paralelo junto con Docker y ClamAV agota la
# memoria ("Fatal process out of memory").

$ErrorActionPreference = 'Continue'
Set-Location $PSScriptRoot
New-Item -ItemType Directory -Force logs | Out-Null

function Test-Puerto([int]$puerto) {
    [bool](Get-NetTCPConnection -LocalPort $puerto -State Listen -ErrorAction SilentlyContinue)
}

# Start-Process de PowerShell 5.1 no conserva las comillas de los argumentos;
# -EncodedCommand (UTF-16 en base64) llega intacto.
function Codificar([string]$comando) {
    [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($comando))
}

# --- 1. Ejecucion anterior -------------------------------------------------
$previos = @(Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like '*SecureCampus API*' })
foreach ($p in 3000, 3001) {
    $previos += @(Get-NetTCPConnection -LocalPort $p -State Listen -ErrorAction SilentlyContinue |
        ForEach-Object { Get-CimInstance Win32_Process -Filter "ProcessId=$($_.OwningProcess)" })
}
if ($previos) {
    Write-Host '  Cerrando la API/web de una ejecucion anterior...' -ForegroundColor Yellow
    foreach ($p in $previos) { taskkill /PID $p.ProcessId /T /F 2>$null | Out-Null }
    Start-Sleep -Seconds 2
}

# --- 2. Infraestructura, migraciones y semilla -----------------------------
& .\scripts\setup.ps1 -SinArrancar
if ($LASTEXITCODE -ne 0) { Write-Host 'setup.ps1 fallo; revisa el mensaje de arriba.' -ForegroundColor Red; exit 1 }

# --- 3. API ----------------------------------------------------------------
Write-Host ''
Write-Host '  Arrancando la API en otra ventana ("SecureCampus API", log en logs\api.log)...' -ForegroundColor Cyan
$comandoApi = @"
`$Host.UI.RawUI.WindowTitle = 'SecureCampus API'
Set-Location '$PSScriptRoot'
for (`$i = 1; `$i -le 5; `$i++) {
    "==== Arranque de la API `$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') (intento `$i) ====" | Tee-Object -FilePath logs\api.log -Append
    cmd /c 'pnpm --filter api dev 2>&1' | Tee-Object -FilePath logs\api.log -Append
    Write-Host 'La API se detuvo. Se reinicia en 5 segundos (cierra esta ventana para cancelar).' -ForegroundColor Yellow
    Start-Sleep -Seconds 5
}
Read-Host 'La API fallo 5 veces. Revisa logs\api.log y pulsa Enter para cerrar'
"@
Start-Process powershell -ArgumentList '-NoProfile', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', (Codificar $comandoApi)

$limite = (Get-Date).AddMinutes(8)
while (-not (Test-Puerto 3001) -and (Get-Date) -lt $limite) { Start-Sleep -Seconds 3 }
if (Test-Puerto 3001) { Write-Host '  ok   API escuchando en http://localhost:3001' -ForegroundColor Green }
else { Write-Host '  La API no abrio el puerto 3001 en 8 minutos; revisa su ventana o logs\api.log.' -ForegroundColor Red }

# --- 4. Web + verificacion ---------------------------------------------------
Write-Host ''
Write-Host '  Arrancando la web (Ctrl+C o cerrar esta ventana para detenerla)...' -ForegroundColor Cyan
Write-Host '  Cuando este lista se abriran la verificacion y http://localhost:3000.'
$comandoVerificar = @"
`$fin = (Get-Date).AddMinutes(10)
while ((Get-Date) -lt `$fin) {
    try { Invoke-WebRequest http://localhost:3000 -UseBasicParsing -TimeoutSec 90 | Out-Null; break }
    catch { if (`$_.Exception.Response) { break }; Start-Sleep 5 }
}
Start-Process 'http://localhost:3000'
Start-Process powershell -WorkingDirectory '$PSScriptRoot' -ArgumentList '-NoProfile','-ExecutionPolicy','Bypass','-File','verificar-securecampus.ps1','-Pausar'
"@
Start-Process powershell -WindowStyle Hidden -ArgumentList '-NoProfile', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', (Codificar $comandoVerificar)
cmd /c 'pnpm --filter web dev 2>&1'
