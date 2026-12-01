# Verifica que TODO SecureCampus funcione: contenedores, base de datos,
# Redis, MinIO, Mailpit, ClamAV, API (con un inicio de sesion real) y web.
# Lo lanza iniciar-securecampus.bat al terminar el arranque; tambien se puede
# correr solo con verificar-securecampus.bat. Guarda el resultado en
# logs\verificacion.log.

param([switch]$Pausar)

$ErrorActionPreference = 'Continue'
Set-Location $PSScriptRoot
$Host.UI.RawUI.WindowTitle = 'SecureCampus - verificacion'
New-Item -ItemType Directory -Force logs | Out-Null
$script:fallos = 0
$script:lineas = New-Object System.Collections.Generic.List[string]

function Escribir([string]$texto, [string]$color = 'Gray') {
    Write-Host $texto -ForegroundColor $color
    $script:lineas.Add($texto)
}
function Ok([string]$t) { Escribir "  [OK]    $t" 'Green' }
function Mal([string]$t) { Escribir "  [FALLA] $t" 'Red'; $script:fallos++ }
function Seccion([string]$t) { Escribir ''; Escribir $t 'Cyan' }

# Variables del .env (sin mostrarlas).
$entorno = @{}
Get-Content .env | Where-Object { $_ -match '^\s*([A-Za-z_][A-Za-z0-9_]*)=(.*)$' } |
    ForEach-Object { $entorno[$Matches[1]] = $Matches[2].Trim().Trim('"') }
$bdOwner = $entorno['POSTGRES_USER']; $bd = $entorno['POSTGRES_DB']
$bdApp = $entorno['POSTGRES_APP_USER']; $claveApp = $entorno['POSTGRES_APP_PASSWORD']

function Sql-Owner([string]$sql) {
    (& docker compose exec -T postgres psql -U $bdOwner -d $bd -tAc $sql 2>&1 | Out-String).Trim()
}
function Sql-App([string]$sql) {
    # Conecta por TCP como el rol de la aplicacion, igual que la API.
    (& docker compose exec -T -e "PGPASSWORD=$claveApp" postgres psql -h 127.0.0.1 -U $bdApp -d $bd -tAc $sql 2>&1 | Out-String).Trim()
}
function Http([string]$url) {
    try { (Invoke-WebRequest $url -UseBasicParsing -TimeoutSec 90).StatusCode }
    catch { if ($_.Exception.Response) { [int]$_.Exception.Response.StatusCode } else { 0 } }
}

Escribir ("Verificacion SecureCampus - " + (Get-Date -Format 'yyyy-MM-dd HH:mm:ss')) 'White'

# --- Contenedores -----------------------------------------------------------
Seccion 'Contenedores de Docker'
$estados = & docker compose ps --format '{{.Service}}|{{.Status}}' 2>$null
foreach ($s in 'postgres', 'redis', 'minio', 'mailpit', 'clamav') {
    $e = $estados | Where-Object { $_ -like "$s|*" }
    if ($e -and $e -like '*healthy*' -and $e -notlike '*unhealthy*') { Ok ($e -replace '\|', '  ') }
    elseif ($e -and $s -eq 'mailpit' -and $e -like '*Up*') { Ok ($e -replace '\|', '  ') }
    elseif ($e -and $s -eq 'clamav' -and $e -like '*starting*') { Escribir "  [ESPERA] $($e -replace '\|','  ')  (descarga firmas ~3 min)" 'Yellow' }
    else { Mal "$s  $(if ($e) { $e } else { 'no esta corriendo' })" }
}

# --- Base de datos ----------------------------------------------------------
Seccion 'Base de datos PostgreSQL (localhost:5433)'
$r = Sql-Owner 'select 1'
if ($r -eq '1') { Ok 'Acepta conexiones (rol propietario)' } else { Mal "No responde: $r" }

$r = Sql-App 'select current_user'
if ($r -eq $bdApp) { Ok "El rol de la aplicacion ($bdApp) inicia sesion con la clave del .env" }
else { Mal "El rol de la aplicacion no conecta: $r" }

$r = Sql-Owner "select count(*) from _prisma_migrations where finished_at is not null and rolled_back_at is null"
if ([int]$r -ge 2) { Ok "Migraciones aplicadas: $r" } else { Mal "Migraciones aplicadas: $r (se esperaban 2)" }

$r = Sql-Owner "select count(*) from information_schema.tables where table_schema='public'"
Ok "Tablas en el esquema public: $r"

$conteos = Sql-Owner "select (select count(*) from usuario)||'|'||(select count(*) from rol)||'|'||(select count(*) from permiso)||'|'||(select count(*) from evento_auditoria)"
$c = $conteos -split '\|'
if ($c.Count -eq 4 -and [int]$c[0] -gt 0) { Ok "Datos sembrados: $($c[0]) usuarios, $($c[1]) roles, $($c[2]) permisos, $($c[3]) eventos de auditoria" }
else { Mal "No hay datos sembrados ($conteos). Ejecuta: pnpm --filter api db:seed" }

$r = Sql-App 'select count(*) from usuario'
if ($r -match '^\d+$') { Ok 'El rol de la aplicacion puede LEER (select sobre usuario)' } else { Mal "El rol de la aplicacion no puede leer: $r" }

$r = Sql-App 'begin; update evento_auditoria set accion = accion where false; rollback;'
if ($r -match 'permission denied|permiso denegado') { Ok 'Bitacora protegida: el rol de la aplicacion NO puede hacer UPDATE (RNFS-031)' }
else { Mal "La bitacora acepta UPDATE del rol de la aplicacion: $r" }

$r = Sql-Owner "select count(*) from pg_trigger where tgname like 'evento_auditoria_sin_%'"
if ($r -eq '3') { Ok 'Triggers append-only de la bitacora presentes (update, delete, truncate)' } else { Mal "Triggers de bitacora: $r de 3" }

# --- Servicios de apoyo -----------------------------------------------------
Seccion 'Servicios de apoyo'
$r = (& docker compose exec -T redis redis-cli ping 2>&1 | Out-String).Trim()
if ($r -eq 'PONG') { Ok 'Redis responde PONG (localhost:6379)' } else { Mal "Redis: $r" }
$r = Http 'http://localhost:9000/minio/health/live'
if ($r -eq 200) { Ok 'MinIO API sana (localhost:9000); consola en http://localhost:9001' } else { Mal "MinIO: HTTP $r" }
$r = (& docker compose exec -T minio sh -c 'mc alias set v http://localhost:9000 "$MINIO_ROOT_USER" "$MINIO_ROOT_PASSWORD" >/dev/null && mc ls v' 2>&1 | Out-String)
$buckets = @($entorno['S3_BUCKET_DOCUMENTOS'], $entorno['S3_BUCKET_CUARENTENA']) | Where-Object { $_ }
$faltan = $buckets | Where-Object { $r -notmatch [regex]::Escape($_) }
if (-not $faltan) { Ok "Buckets privados presentes: $($buckets -join ', ')" } else { Mal "Faltan buckets: $($faltan -join ', ')" }
$r = Http 'http://localhost:8025'
if ($r -eq 200) { Ok 'Mailpit (correo de prueba) en http://localhost:8025' } else { Mal "Mailpit: HTTP $r" }

# --- API y web --------------------------------------------------------------
Seccion 'Aplicacion'
$r = Http 'http://localhost:3001/api/docs'
if ($r -eq 200) { Ok 'API y OpenAPI en http://localhost:3001/api/docs' } else { Mal "API: HTTP $r" }

if ($r -eq 200) {
    # Inicio de sesion real: prueba API -> Postgres (lectura del usuario y
    # escritura de la bitacora) -> Redis, de punta a punta.
    $antes = [int](Sql-Owner 'select count(*) from evento_auditoria')
    $cuerpo = '{"correo":"admin@securecampus.edu.mx","contrasena":"SemillaDesarrollo!2026"}'
    try {
        $resp = Invoke-WebRequest 'http://localhost:3001/api/auth/login' -Method Post -Body $cuerpo `
            -ContentType 'application/json' -Headers @{ Origin = 'http://localhost:3000' } -UseBasicParsing -TimeoutSec 60
        $codigo = $resp.StatusCode
    }
    catch { $codigo = if ($_.Exception.Response) { [int]$_.Exception.Response.StatusCode } else { 0 } }
    $despues = [int](Sql-Owner 'select count(*) from evento_auditoria')
    if ($codigo -eq 200) { Ok 'Inicio de sesion de admin@securecampus.edu.mx aceptado (la API lee la BD)' }
    else { Mal "El inicio de sesion de prueba respondio HTTP $codigo" }
    if ($despues -gt $antes) { Ok "La API escribio en la bitacora ($antes -> $despues eventos)" }
    else { Escribir "  [AVISO] La bitacora no cambio ($antes eventos)" 'Yellow' }
}

$r = Http 'http://localhost:3000'
if ($r -eq 200) { Ok 'Aplicacion web en http://localhost:3000' } else { Mal "Web: HTTP $r" }

# --- Resumen ----------------------------------------------------------------
Escribir ''
if ($script:fallos -eq 0) { Escribir '  TODO FUNCIONA CORRECTAMENTE' 'Green' }
else { Escribir "  HAY $($script:fallos) PROBLEMA(S). Revisa logs\api.log, logs\arranque.log o: docker compose logs <servicio>" 'Red' }
$script:lineas | Set-Content -Encoding utf8 logs\verificacion.log
Write-Host '  Resultado guardado en logs\verificacion.log'
if ($Pausar) { Read-Host '  Pulsa Enter para cerrar esta ventana' | Out-Null }
exit $script:fallos
