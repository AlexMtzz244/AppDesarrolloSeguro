# Manual · Demostraciones automatizadas de SecureCampus

Este manual explica cómo usar **`demos-securecampus.bat`**. El programa ejecuta, contra la aplicación en marcha, las **9 demostraciones** de la *Guía de demostraciones en vivo*. Cada demo se elige por separado, así que durante la exposición se lanza justo la que toca y quien presenta solo tiene que explicar.

| Archivo | Para qué sirve |
|---|---|
| `demos-securecampus.bat` | **Doble clic en Windows.** Abre el menú de demostraciones. |
| `demos-securecampus.sh` | Lo mismo para macOS / Linux (`./demos-securecampus.sh`). |
| `scripts/demos/demos.mjs` | El programa en sí (Node.js, sin dependencias externas). |

---

## 1. Requisitos

Es portable: funciona en cualquier equipo que tenga el proyecto y lo pueda levantar.

- **El proyecto SecureCampus** (este repositorio) con su archivo `.env`.
- **Docker Desktop** abierto, con los contenedores del proyecto.
- **Node.js 18 o superior** (el proyecto ya usa Node 22) y **pnpm** (solo para la demo 9).
- **La aplicación corriendo**: doble clic en `iniciar-securecampus.bat` y esperar la ventana *"SecureCampus - verificacion"* con **TODO FUNCIONA CORRECTAMENTE**.

No hace falta instalar nada más. El programa no descarga paquetes ni usa internet.

---

## 2. Cómo abrirlo

### Opción A: doble clic (recomendada)

1. Doble clic en **`demos-securecampus.bat`**, en la carpeta raíz del proyecto.
2. Primero comprueba el entorno. Si todo está bien, muestra **"✔ Entorno listo"**.
3. Aparece el menú:

```
  ╔══════════════════════════════════════════════════════════════╗
  ║        SecureCampus · Demostraciones de la presentación       ║
  ╚══════════════════════════════════════════════════════════════╝
   1  Login: no revela nada y se bloquea       Cesar   2:30
   2  MFA en operaciones sensibles             Cesar   2:00
   3  Cookie, recuperación y revocación        Cesar   3:00
   4  Estudiante contra otro estudiante        Diego   2:00
   5  Profesor y jefe fuera de su alcance      Diego   2:15
   6  Página maliciosa (CSRF)                  Diego   1:45
   7  Documentos                               Juanpa  1:45
   8  Auditoría y separación de funciones      Juanpa  2:00
   9  Pruebas y SAST                           Juanpa  1:30

   T  Todas, en orden      V  Verificar entorno      D  Desbloquear cuentas
   P  Pausas entre pasos: ACTIVADAS         S  Salir

  Elige una opción:
```

4. Escribe el **número de la demo** y pulsa **Enter**.

### Opción B: desde una terminal (para lanzar una demo directa)

```powershell
.\demos-securecampus.bat 4                 # solo la demo 4
.\demos-securecampus.bat 1 2 3             # varias, en ese orden
.\demos-securecampus.bat todas             # las 9
.\demos-securecampus.bat 4 --sin-pausas    # sin esperar Enter entre pasos
```

En macOS / Linux, igual con `./demos-securecampus.sh`.

### Opciones del menú

| Tecla | Qué hace |
|---|---|
| **1 – 9** | Ejecuta esa demostración. |
| **T** | Ejecuta las 9 en orden (ensayo general). |
| **V** | Vuelve a comprobar contenedores, API y base de datos. |
| **D** | Desbloquea todas las cuentas (borra los contadores de intentos de login en Redis). |
| **P** | Activa o desactiva las **pausas entre pasos**. |
| **S** | Sale. |

---

## 3. Cómo se ve al ejecutar una demo

Cada demo muestra un encabezado con número, título, quién presenta, tiempo previsto y objetivo. Luego avanza **paso por paso**:

```
▶ Paso 2. Cambia el ID de la URL por el de estudiante.b
  GET /api/perfiles/01M4CBTXT3FZ2KTEDR7Z70AQTV  como estudiante.a
  ← HTTP 403  (38 ms)  {"codigo":"ACCESO_DENEGADO","mensaje":"No tienes autorizacion..."}
  ✔ 403 ACCESO_DENEGADO
  [Enter] siguiente paso
```

| Símbolo / color | Significado |
|---|---|
| **▶ Paso N** (cian) | Qué se va a hacer: es el guion de lo que se explica. |
| `GET/POST …` (magenta) | La petición real a la API y **como qué usuario** se hace. |
| `← HTTP 403 (38 ms)` | La respuesta real del servidor, su tiempo y el cuerpo. |
| **✔ verde** | Se obtuvo el resultado esperado: el control funcionó. |
| **✘ rojo** | Algo no salió como se esperaba; muestra qué se esperaba y qué llegó. |
| texto gris | Notas y preparación automática. |
| **Conclusión** | Frase de cierre para decir al público. |

Al final aparece el resumen: `Demo 4: 6 comprobaciones correctas, 0 fallidas · 0:02 min`.

### Control del tiempo

- **Con pausas (por defecto):** después de cada paso aparece `[Enter] siguiente paso`. Quien presenta explica el resultado y pulsa Enter cuando quiera avanzar. **Así se usa en la exposición.**
- **Sin pausas (`P` en el menú o `--sin-pausas`):** corre de corrido en segundos. Sirve para ensayar o para comprobar que todo funciona antes de entrar.

Sin las pausas, cada demo tarda entre **1 y 12 segundos**, salvo la 9 (~25 s, porque corre las pruebas). El resto del tiempo previsto es explicación.

---

## 4. Qué hace cada demostración

Todo lo de la columna "Preparación automática" lo hace el programa solo. **Ya no hace falta** preparar a mano lo que pedía la guía: el grupo ISC-601-B, los IDs copiados al bloc de notas, `constancia.pdf`, la carpeta `atacante` ni las ventanas de incógnito.

| # | Demo | Lo que muestra | Preparación automática |
|---|---|---|---|
| **1** | Login | Mismo mensaje y código (401) para `nadie@` y `autoridad@` con clave errónea; 5 fallos con retardo creciente (~0.4 → 0.6 → 1 → 2 → 4 s); el 6.º intento, **con la contraseña correcta**, da **429**. Al final desbloquea. | Limpia los contadores de intentos antes de empezar. |
| **2** | MFA | admin@ entra sin MFA → **403** en Usuarios; configura el TOTP (muestra el secreto y el código calculado) → 10 códigos de recuperación; al volver a entrar recibe `mfa-requerido` **sin cookie**; con el código → cookie → Usuarios **200**. | Quita el MFA de admin@ para empezar desde cero. |
| **3** | Cookie y recuperación | `Set-Cookie` con **HttpOnly** y **SameSite**; respuesta idéntica de recuperación para cuenta real e inexistente; **un solo correo** en Mailpit; el enlace funciona una vez (`completado: true`) y la segunda no (`false`); la otra sesión de estudiante.b queda **revocada (401)**. | Abre las dos sesiones y lee el correo de Mailpit. La contraseña nueva es la misma semilla. |
| **4** | IDOR | `/perfiles/me` → 200; ID de estudiante.b → **403**; ID inventado → **la misma** 403; `/usuarios` → 403; PATCH con `rol: administrador` → 200, pero `/auth/yo` sigue con `["estudiante"]` y 7 permisos. | Obtiene el ID de estudiante.b. |
| **5** | Profesor y jefe | El profesor solo ve ISC-601-A; calificar en ISC-601-B → **403**; 150 en su grupo → **400 VALIDACION**; el jefe en periodo cerrado → **409 PERIODO_CERRADO**; se autoasigna → **409 AUTOASIGNACION_DOCENTE**; ver calificaciones → **403**. | Crea el grupo ISC-601-B si no existe. |
| **6** | CSRF | POST `/auth/logout` desde `Origin: http://localhost:8080` con la cookie de la víctima → **403**; la sesión **sigue activa**. Opcional: abre en el navegador la página atacante "¡Ganaste una beca!". | Inicia la sesión de la víctima. |
| **7** | Documentos | Un **ejecutable renombrado a .pdf** → rechazado por su contenido real; un PDF real → cuarentena → antivirus **limpio** → disponible; estudiante.b lo descarga → **403**; la dueña → **200** como `attachment`. | Genera el ejecutable falso y el PDF; espera a ClamAV. |
| **8** | Auditoría | Lista de eventos **denegados** (de las demos anteriores); profesor al jefe → **separación de funciones**; admin se asigna un rol → rechazado; `DELETE` de la bitácora como la app → **permission denied**; `UPDATE` como propietario → **trigger "solo inserción"**. | Sesión de admin@ con MFA (configura y calcula el código solo). |
| **9** | Pruebas y SAST | `pnpm test` (contracts 81, web 4, api 119 en verde) y `pnpm sast` sin avisos, con la salida real en pantalla. | — |

### Versión visual de la demo 6 (opcional)

Con pausas activadas, al final la demo 6 pregunta: *"¿Abrir la página atacante en el navegador?"*.

1. Antes, inicia sesión en `http://localhost:3000` como **estudiante.a** en tu navegador.
2. Responde **s**. El programa sirve la página en `http://localhost:8080` y la abre.
3. Tras 1.5 s, la página envía el formulario y el navegador muestra el **403**.
4. Vuelve a `http://localhost:3000/panel`: la sesión sigue.
5. Pulsa **Enter** en el programa para apagar la página atacante.

### Cómo verlo también en la interfaz web

El programa hace las peticiones directamente a la API, igual que la consola de DevTools en la guía. Si quieren reforzar con pantallas:

- **Demo 3:** abre **Mailpit** (`http://localhost:8025`) para mostrar el correo de recuperación.
- **Demo 8:** en la web, como admin, **Panel → Auditoría → Resultado: denegado**. Ahí aparecen los mismos eventos que lista el programa.
- **Demo 6:** la línea de rechazo aparece en `logs\api.log` (`origen-no-permitido:http://localhost:8080`).

---

## 5. Recomendación para el día de la exposición

**El día anterior**

1. `iniciar-securecampus.bat` → esperar **TODO FUNCIONA CORRECTAMENTE**.
2. `demos-securecampus.bat` → **P** (sin pausas) → **T** (todas). Deben salir las 9 con **0 fallidas**.

**30 minutos antes**

1. Arrancar el proyecto y esperar la verificación en verde (ClamAV tarda ~3 min en quedar *healthy*).
2. Correr **T** sin pausas una vez como ensayo y luego **P** para volver a activar las pausas.
3. Dejar abierta la ventana de demos con el menú listo y la letra de la consola grande (Ctrl + rueda del ratón).

**Durante la exposición**

- Cada quien escribe el número de su demo, explica cada paso y pulsa **Enter** para avanzar.
- Si algo sale en rojo, se puede repetir la demo de inmediato: cada demo prepara su propio estado.

---

## 6. Lo que el programa modifica (importante)

Es una herramienta para el **entorno de desarrollo**. Para que cada demo sea repetible, cambia el estado de las **cuentas semilla**:

- **Borra los contadores de intentos de login** en Redis (desbloquea cuentas).
- **Quita el segundo factor** de admin@ (demo 2) y de las cuentas que use si tenían un MFA desconocido para el programa (por ejemplo, estudiante.b). **La entrada de SecureCampus que tengas en la app del teléfono deja de servir** para esas cuentas. Si después quieres MFA desde el teléfono, vuelve a configurarlo en *Perfil → Segundo factor*.
- **Restablece la contraseña de estudiante.b** (demo 3) a la misma semilla `SemillaDesarrollo!2026` y **borra sus enlaces de recuperación anteriores**. La API solo permite 3 solicitudes de recuperación por cuenta y hora (`RECUPERACION_MAX_SOLICITUDES_HORA`); sin ese borrado, la demo 3 no podría repetirse más de 3 veces por hora.
- **Crea el grupo ISC-601-B**, sube documentos de prueba de estudiante.a y cambia su teléfono a `7221234567`.
- Agrega eventos a la bitácora de auditoría. Es lo esperado: no se pueden borrar.

**Nunca lo apuntes a un entorno real o de producción.**

---

## 7. Si algo falla

| Mensaje | Qué hacer |
|---|---|
| `El entorno no está listo: La API no responde` | Arranca con `iniciar-securecampus.bat` y espera la verificación en verde. |
| `No se encontró Node.js` | Instala Node 18+ (el proyecto usa Node 22). |
| `No se encontró Docker` / contenedor no está corriendo | Abre Docker Desktop y vuelve a arrancar el proyecto. |
| Demo 7 dice *"Quedó retenido (error-analisis)"* | ClamAV todavía no está listo. La demo lo cuenta como **falla segura** (sin antivirus no se entrega nada), lo cual también es una buena explicación. Para ver el flujo completo, espera a que `docker compose ps` muestre clamav *healthy* y repite. |
| Una cuenta quedó bloqueada (429) | Opción **D** del menú. |
| A mitad de una demo: `No se pudo conectar … (ECONNREFUSED)` | La API se está reiniciando: en modo desarrollo se recompila sola si alguien guarda un archivo de `apps/api/src`. Espera ~15 s y repite la demo. **No editen código durante la exposición.** |
| Demo 9 falla en `devsecops.spec.ts` con *"no existe la etapa desarrollo"* | Pasa en checkouts de Windows con CRLF. Ya está corregido en `apps/api/src/config/devsecops.spec.ts`; asegúrate de tener ese cambio. |
| Cualquier otro ✘ | El programa muestra qué esperaba y qué obtuvo. El detalle del servidor está en `logs\api.log` (busca el `correlationId`). |

---

## 8. Diferencias respecto a la guía impresa

- **Demo 1:** la guía dice "repetir el paso 2 tres veces más (son 5 fallos)", pero así solo hay 4 fallos sobre autoridad@. El límite es de **5 fallos por cuenta** (`LOGIN_MAX_INTENTOS_CUENTA=5`) y el intento con nadie@ cuenta para otra cuenta. El programa hace los 5 fallos sobre autoridad@. Si la demo se hace a mano, hay que repetir **cuatro** veces.
- **Demo 2:** no hace falta teléfono: el programa calcula el código TOTP (RFC 6238) con el secreto que entrega la API, igual que el "Plan B" de la guía.
- **Demo 7:** el ejecutable falso se genera solo, con la cabecera `MZ`/`PE` de un .exe de Windows; no hace falta copiar `notepad.exe`.
- **Demo 9:** sin la corrección de CRLF, `pnpm test` fallaba en Windows con 11 pruebas de `devsecops.spec.ts`. Con la corrección pasan las 119.
