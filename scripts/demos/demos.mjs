#!/usr/bin/env node
/**
 * SecureCampus - demostraciones automatizadas para la presentacion.
 *
 * Ejecuta, contra la aplicacion en marcha, las 9 demostraciones de la "Guia de
 * demostraciones en vivo". Cada demo se elige por separado desde un menu, asi
 * que se puede lanzar justo la que toca exponer.
 *
 * Uso:
 *   node scripts/demos/demos.mjs            menu interactivo
 *   node scripts/demos/demos.mjs 4          ejecuta solo la demo 4
 *   node scripts/demos/demos.mjs 1 2 3      ejecuta varias, en ese orden
 *   node scripts/demos/demos.mjs todas      ejecuta las 9
 *   node scripts/demos/demos.mjs 4 --sin-pausas   sin esperar Enter entre pasos
 *
 * Requisitos: el proyecto levantado (iniciar-securecampus.bat o setup.ps1),
 * Docker y Node 18+. No usa dependencias externas: solo modulos de Node.
 *
 * Todo lo que hace es sobre las cuentas semilla de DESARROLLO. Para dejar
 * cada demo repetible, restablece cosas de esas cuentas (bloqueos de login,
 * segundo factor de las cuentas que usa). Nunca debe apuntarse a produccion.
 */

import { spawn, spawnSync } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

// --- Configuracion -----------------------------------------------------------

const RAIZ = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const ENV = leerEnv(join(RAIZ, '.env'));
const API = `http://localhost:${ENV.API_PUERTO || 3001}/api`;
const WEB = `http://localhost:${ENV.WEB_PUERTO || 3000}`;
const ORIGEN_WEB = (ENV.CORS_ORIGENES_PERMITIDOS || WEB).split(',')[0].trim();
const MAILPIT = 'http://localhost:8025';
const COOKIE = ENV.SESION_COOKIE_NOMBRE || 'sc_sesion';
const CLAVE = 'SemillaDesarrollo!2026';
const DOMINIO = '@securecampus.edu.mx';
const cuenta = (c) => `${c}${DOMINIO}`;

const args = process.argv.slice(2);
let PAUSAS = !args.includes('--sin-pausas');
const pedidas = args.filter((a) => !a.startsWith('--'));

function leerEnv(ruta) {
  const datos = {};
  if (!existsSync(ruta)) return datos;
  for (const linea of readFileSync(ruta, 'utf8').split(/\r?\n/)) {
    const m = linea.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (m) datos[m[1]] = m[2].trim().replace(/^"(.*)"$/, '$1');
  }
  return datos;
}

// --- Salida en consola ---------------------------------------------------------

const C = {
  r: '\x1b[0m', b: '\x1b[1m', d: '\x1b[2m',
  rojo: '\x1b[31m', verde: '\x1b[32m', amarillo: '\x1b[33m',
  azul: '\x1b[34m', magenta: '\x1b[35m', cian: '\x1b[36m', gris: '\x1b[90m',
};
const out = (t = '') => process.stdout.write(t + '\n');
const corto = (v, n = 220) => {
  const s = typeof v === 'string' ? v : JSON.stringify(v);
  return s && s.length > n ? s.slice(0, n) + '…' : s;
};

let resultados = { ok: 0, falla: 0 };
let numeroPaso = 0;

function titulo(n, texto, quien, tiempo, objetivo) {
  numeroPaso = 0;
  out();
  out(`${C.b}${C.azul}${'═'.repeat(74)}${C.r}`);
  out(`${C.b}${C.azul}  DEMO ${n} · ${texto}${C.r}`);
  out(`${C.gris}  Presenta: ${quien}   ·   Tiempo previsto: ${tiempo}${C.r}`);
  out(`${C.azul}${'═'.repeat(74)}${C.r}`);
  out(`  ${C.b}Objetivo:${C.r} ${objetivo}`);
}

async function paso(texto) {
  numeroPaso++;
  await pausa();
  out();
  out(`${C.b}${C.cian}▶ Paso ${numeroPaso}. ${texto}${C.r}`);
}

const nota = (t) => out(`  ${C.gris}${t}${C.r}`);
const peticion = (metodo, ruta, extra = '') =>
  out(`  ${C.magenta}${metodo}${C.r} ${ruta}${extra ? `  ${C.gris}${extra}${C.r}` : ''}`);
const respuesta = (status, cuerpo, ms) =>
  out(`  ${C.gris}← HTTP ${C.r}${C.b}${status}${C.r}${ms != null ? C.gris + `  (${ms} ms)` + C.r : ''}${cuerpo !== undefined ? `  ${C.gris}${corto(cuerpo)}${C.r}` : ''}`);

function verificar(condicion, esperado, obtenido) {
  if (condicion) {
    resultados.ok++;
    out(`  ${C.verde}✔ ${esperado}${C.r}`);
  } else {
    resultados.falla++;
    out(`  ${C.rojo}✘ Se esperaba: ${esperado}${C.r}`);
    if (obtenido !== undefined) out(`  ${C.rojo}  Se obtuvo: ${corto(obtenido, 400)}${C.r}`);
  }
  return condicion;
}

function conclusion(texto) {
  out();
  out(`  ${C.b}${C.verde}Conclusión:${C.r} ${texto}`);
}

// --- Teclado ---------------------------------------------------------------------

const rl = createInterface({ input: process.stdin, output: process.stdout });
const lineas = [];
let esperando = null;
let entradaCerrada = false;
rl.on('line', (l) => (esperando ? (esperando(l), (esperando = null)) : lineas.push(l)));
rl.on('close', () => { entradaCerrada = true; if (esperando) esperando(''); });
function leer(mensaje) {
  process.stdout.write(mensaje);
  if (lineas.length) return Promise.resolve(lineas.shift());
  if (entradaCerrada) return Promise.resolve('');
  return new Promise((r) => (esperando = r));
}
// Se pausa tambien antes del paso 1: da tiempo de explicar el objetivo.
async function pausa() {
  if (!PAUSAS) return;
  await leer(`${C.amarillo}  [Enter] siguiente paso${C.r} `);
}

// --- HTTP con sesion ---------------------------------------------------------------

class Sesion {
  constructor(nombre) { this.nombre = nombre; this.cookie = null; this.ultimaSetCookie = null; }

  async pedir(metodo, ruta, { cuerpo, origen = ORIGEN_WEB, formulario, mostrar = true, crudo = false } = {}) {
    const cabeceras = {};
    if (origen) cabeceras.Origin = origen;
    if (this.cookie) cabeceras.Cookie = `${COOKIE}=${this.cookie}`;
    let body;
    if (formulario) body = formulario;
    else if (cuerpo !== undefined) { cabeceras['Content-Type'] = 'application/json'; body = JSON.stringify(cuerpo); }
    if (mostrar) peticion(metodo, ruta.startsWith('http') ? ruta : '/api' + ruta, `como ${this.nombre}${origen && origen !== ORIGEN_WEB ? ` · Origin: ${origen}` : ''}`);
    const inicio = Date.now();
    let r;
    for (let intento = 1; ; intento++) {
      try {
        r = await fetch(ruta.startsWith('http') ? ruta : API + ruta, { method: metodo, headers: cabeceras, body, redirect: 'manual' });
        break;
      } catch (e) {
        // Una conexion keep-alive que el servidor cerro por inactividad falla
        // con ECONNRESET/socket cerrado: se reintenta con una conexion nueva.
        if (intento < 3 && !formulario) { await new Promise((res) => setTimeout(res, 300)); continue; }
        throw new Error(`No se pudo conectar con ${API}. ¿Está corriendo la API? (${e.cause?.code || e.message})`);
      }
    }
    const ms = Date.now() - inicio;
    const setCookie = r.headers.getSetCookie?.() ?? [];
    for (const c of setCookie) {
      if (c.startsWith(COOKIE + '=')) {
        this.ultimaSetCookie = c;
        const valor = c.slice(COOKIE.length + 1).split(';')[0];
        this.cookie = valor || null;
      }
    }
    let datos = null;
    if (crudo) datos = Buffer.from(await r.arrayBuffer());
    else {
      const texto = await r.text();
      try { datos = texto ? JSON.parse(texto) : null; } catch { datos = texto; }
    }
    if (mostrar) respuesta(r.status, crudo ? `[${datos.length} bytes]` : datos ?? '', ms);
    return { status: r.status, datos, ms, cabeceras: r.headers };
  }

  get(ruta, o) { return this.pedir('GET', ruta, o); }
  post(ruta, cuerpo, o = {}) { return this.pedir('POST', ruta, { ...o, cuerpo }); }
  patch(ruta, cuerpo, o = {}) { return this.pedir('PATCH', ruta, { ...o, cuerpo }); }
}

// --- TOTP (RFC 6238) sin dependencias ----------------------------------------------

function base32(texto) {
  const alfabeto = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const ch of texto.replace(/=+$/, '').toUpperCase()) bits += alfabeto.indexOf(ch).toString(2).padStart(5, '0');
  const bytes = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(parseInt(bits.slice(i, i + 8), 2));
  return Buffer.from(bytes);
}
function totp(secreto, desfase = 0) {
  const contador = Math.floor(Date.now() / 1000 / 30) + desfase;
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(contador));
  const h = createHmac('sha1', base32(secreto)).update(buf).digest();
  const o = h[h.length - 1] & 0xf;
  const n = ((h[o] & 0x7f) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
  return String(n % 1_000_000).padStart(6, '0');
}

// --- Docker: Postgres y Redis ---------------------------------------------------------

function docker(argumentos, entrada) {
  const r = spawnSync('docker', ['compose', ...argumentos], { cwd: RAIZ, encoding: 'utf8', input: entrada });
  if (r.error) throw new Error('No se encontró Docker. Instálalo y abre Docker Desktop.');
  return { codigo: r.status, salida: (r.stdout || '').trim(), error: (r.stderr || '').trim() };
}
const sqlPropietario = (sql) =>
  docker(['exec', '-T', 'postgres', 'psql', '-U', ENV.POSTGRES_USER, '-d', ENV.POSTGRES_DB, '-tAc', sql]);
const sqlApp = (sql) =>
  docker(['exec', '-T', '-e', `PGPASSWORD=${ENV.POSTGRES_APP_PASSWORD}`, 'postgres', 'psql', '-h', '127.0.0.1',
    '-U', ENV.POSTGRES_APP_USER, '-d', ENV.POSTGRES_DB, '-tAc', sql]);
const redis = (...a) => docker(['exec', '-T', 'redis', 'redis-cli', ...a]);

function desbloquearTodo() {
  const claves = redis('--scan', '--pattern', 'sc:intentos:*').salida.split(/\r?\n/).filter(Boolean);
  for (const c of claves) redis('DEL', c);
  return claves.length;
}

/** Quita el segundo factor de una cuenta semilla para que la demo sea repetible. */
function quitarMfa(correo) {
  const sub = `(select id from usuario where correo='${correo.replace(/'/g, "''")}')`;
  sqlPropietario(`delete from codigo_recuperacion_mfa where usuario_id=${sub}; delete from credencial_totp where usuario_id=${sub};`);
}
// Secretos TOTP que este proceso configuro (para reutilizar la sesion con MFA).
const secretos = new Map();

/** Inicia sesion de forma silenciosa, resolviendo el MFA si hace falta. */
async function entrar(usuario, { conMfa = false } = {}) {
  const correo = cuenta(usuario);
  const s = new Sesion(usuario);
  let r = await s.post('/auth/login', { correo, contrasena: CLAVE }, { mostrar: false });
  if (r.status === 429) { desbloquearTodo(); r = await s.post('/auth/login', { correo, contrasena: CLAVE }, { mostrar: false }); }
  if (r.status !== 200) throw new Error(`No se pudo iniciar sesión como ${correo} (HTTP ${r.status}: ${corto(r.datos)})`);

  if (r.datos?.resultado === 'mfa-requerido') {
    const secreto = secretos.get(correo);
    if (secreto) {
      const v = await s.post('/auth/mfa/verificar', { desafio: r.datos.desafio, codigo: totp(secreto) }, { mostrar: false });
      if (v.status === 200) return conMfa ? s : s;
    }
    // MFA configurado fuera de este script (p. ej. en un telefono): se quita
    // para poder continuar la demo de forma automatica.
    nota(`(${correo} tenía un segundo factor desconocido para el script: se restablece para la demo)`);
    quitarMfa(correo);
    return entrar(usuario, { conMfa });
  }
  if (conMfa) {
    await activarMfa(s, correo, false);
    await s.post('/auth/logout', undefined, { mostrar: false });
    return entrar(usuario, { conMfa: false });
  }
  return s;
}

async function activarMfa(s, correo, mostrar = true) {
  const ini = await s.post('/auth/mfa/iniciar', undefined, { mostrar });
  if (ini.status !== 200) throw new Error(`No se pudo iniciar el alta de MFA (HTTP ${ini.status})`);
  secretos.set(correo, ini.datos.secreto);
  const conf = await s.post('/auth/mfa/confirmar', { codigo: totp(ini.datos.secreto) }, { mostrar });
  return { ini, conf };
}

async function idDe(usuario) {
  const s = await entrar(usuario);
  const r = await s.get('/auth/yo', { mostrar: false });
  return r.datos?.id;
}

// --- Comprobacion del entorno -----------------------------------------------------------

async function comprobarEntorno({ silencioso = false } = {}) {
  const problemas = [];
  if (!existsSync(join(RAIZ, '.env'))) problemas.push('No existe .env en la raíz del proyecto (ejecuta scripts/setup.ps1).');
  const ps = docker(['ps', '--format', '{{.Service}} {{.Status}}']);
  for (const s of ['postgres', 'redis', 'minio', 'mailpit']) {
    if (!new RegExp(`^${s} Up`, 'm').test(ps.salida)) problemas.push(`El contenedor ${s} no está corriendo.`);
  }
  try { const r = await fetch(API + '/docs'); if (r.status !== 200) problemas.push(`La API respondió ${r.status}.`); }
  catch { problemas.push(`La API no responde en ${API}.`); }
  if (!silencioso) {
    if (problemas.length === 0) out(`  ${C.verde}✔ Entorno listo: contenedores, API y base de datos.${C.r}`);
    if (!/^clamav Up.*\(healthy\)/m.test(ps.salida)) out(`  ${C.amarillo}! ClamAV aún no está sano: la demo 7 mostrará la falla segura.${C.r}`);
  }
  return problemas;
}

// =====================================================================================
//  DEMOSTRACIONES
// =====================================================================================

const DEMOS = [];
const demo = (n, nombre, quien, tiempo, fn) => DEMOS.push({ n, nombre, quien, tiempo, fn });

// --- Demo 1 ---------------------------------------------------------------------------
demo(1, 'Login: no revela nada y se bloquea', 'Cesar', '2:30', async () => {
  titulo(1, 'Login: no revela nada y se bloquea', 'Cesar', '2:30',
    'el login no permite enumerar cuentas y la fuerza bruta se corta.');
  nota(`Preparación: se limpian los contadores de intentos (${desbloquearTodo()} claves) para empezar de cero.`);
  const s = new Sesion('anónimo');

  await paso('Cuenta que NO existe: nadie@securecampus.edu.mx');
  const a = await s.post('/auth/login', { correo: cuenta('nadie'), contrasena: 'Cualquiera123!' });

  await paso('Cuenta que SÍ existe con contraseña equivocada: autoridad@');
  const b = await s.post('/auth/login', { correo: cuenta('autoridad'), contrasena: 'Equivocada123!' });
  verificar(a.status === b.status && a.datos?.mensaje === b.datos?.mensaje,
    `Mismo código (${a.status}) y mismo mensaje: "${b.datos?.mensaje}" → no se puede saber si la cuenta existe`,
    { inexistente: a.datos, existente: b.datos });

  await paso('Cuatro intentos fallidos más sobre autoridad@ (fallos 2 a 5): cada uno tarda más');
  nota('El límite es de 5 fallos POR CUENTA (LOGIN_MAX_INTENTOS_CUENTA); el intento con nadie@ cuenta para otra cuenta.');
  const tiempos = [b.ms];
  for (let i = 0; i < 4; i++) {
    const r = await s.post('/auth/login', { correo: cuenta('autoridad'), contrasena: `Equivocada${i}23!` });
    tiempos.push(r.ms);
  }
  out(`  Tiempos de respuesta: ${tiempos.map((t) => (t / 1000).toFixed(2) + ' s').join(' → ')}`);
  verificar(tiempos[4] > tiempos[1] && tiempos[3] > tiempos[0], 'El retardo crece con cada fallo (fuerza bruta cada vez más cara)', tiempos);

  await paso('Sexto intento con la contraseña CORRECTA');
  const c = await s.post('/auth/login', { correo: cuenta('autoridad'), contrasena: CLAVE });
  verificar(c.status === 429, `429 "${c.datos?.mensaje}" aunque la contraseña sea correcta`, c);

  await paso('Desbloqueo (la ventana de bloqueo es de 15 minutos)');
  nota('Equivale a: docker compose exec redis redis-cli DEL "sc:intentos:cuenta:autoridad@securecampus.edu.mx"');
  out(`  Claves de intentos eliminadas: ${desbloquearTodo()}`);
  conclusion('respuestas idénticas para cuenta inexistente y contraseña errónea, retardo progresivo y bloqueo a los 5 fallos.');
});

// --- Demo 2 ---------------------------------------------------------------------------
demo(2, 'MFA en operaciones sensibles', 'Cesar', '2:00', async () => {
  titulo(2, 'El segundo factor protege lo sensible', 'Cesar', '2:00',
    'las operaciones administrativas exigen MFA verificado y la cookie no se emite hasta validar el código.');
  const correo = cuenta('admin');
  quitarMfa(correo);
  desbloquearTodo();
  nota('Preparación: se quita el MFA de admin@ para mostrar el flujo completo desde cero.');

  const s = new Sesion('admin');
  await paso('admin@ entra solo con contraseña');
  const l = await s.post('/auth/login', { correo, contrasena: CLAVE });
  verificar(l.datos?.resultado === 'autenticado', 'Entra, pero la sesión queda marcada SIN MFA verificado', l.datos);

  await paso('Sin MFA intenta listar usuarios (operación administrativa)');
  const u1 = await s.get('/usuarios');
  verificar(u1.status === 403, `403: "${u1.datos?.mensaje ?? ''}"`, u1);

  await paso('Configura el segundo factor (lo que hace Perfil → Segundo factor)');
  const { ini, conf } = await activarMfa(s, correo);
  out(`  Secreto TOTP generado: ${C.b}${ini.datos?.secreto}${C.r}  ${C.gris}(en la interfaz se registra en la app del teléfono)${C.r}`);
  out(`  Código de 6 dígitos calculado: ${C.b}${totp(ini.datos.secreto)}${C.r}`);
  verificar(conf.datos?.activado === true && conf.datos?.codigosRecuperacion?.length === 10,
    `MFA activado y se entregan ${conf.datos?.codigosRecuperacion?.length} códigos de recuperación`, conf.datos);

  await paso('Cierra sesión y vuelve a entrar con la contraseña');
  await s.post('/auth/logout');
  const s2 = new Sesion('admin');
  const l2 = await s2.post('/auth/login', { correo, contrasena: CLAVE });
  verificar(l2.datos?.resultado === 'mfa-requerido' && !s2.cookie,
    'Responde "mfa-requerido" con un desafío y NO entrega cookie de sesión todavía', { ...l2.datos, cookie: s2.cookie });

  await paso('Envía el código de 6 dígitos (pantalla "Verificación en dos pasos")');
  const codigo = totp(ini.datos.secreto);
  out(`  Código: ${C.b}${codigo}${C.r}`);
  const v = await s2.post('/auth/mfa/verificar', { desafio: l2.datos.desafio, codigo });
  verificar(v.status === 200 && Boolean(s2.cookie), 'Ahora sí se emite la cookie de sesión', v.datos);

  await paso('Con MFA verificado vuelve a listar usuarios');
  const u2 = await s2.get('/usuarios');
  const n = Array.isArray(u2.datos) ? u2.datos.length : u2.datos?.datos?.length ?? u2.datos?.elementos?.length;
  verificar(u2.status === 200, `200: lista ${n ?? 'las'} cuentas`, u2);
  conclusion('con solo la contraseña no se administra nada; el código TOTP se valida antes de emitir la sesión.');
});

// --- Demo 3 ---------------------------------------------------------------------------
demo(3, 'Cookie, recuperación y revocación', 'Cesar', '3:00', async () => {
  titulo(3, 'Cookie HttpOnly, recuperación de un solo uso y revocación', 'Cesar', '3:00',
    'el token no es accesible desde JavaScript, el enlace de recuperación sirve una vez y completar la recuperación expulsa las demás sesiones.');
  desbloquearTodo();
  // La API limita a RECUPERACION_MAX_SOLICITUDES_HORA (3) los enlaces por cuenta y
  // hora; se borran los tokens previos de estudiante.b para poder repetir la demo.
  sqlPropietario(`delete from token_recuperacion where usuario_id=(select id from usuario where correo='${cuenta('estudiante.b')}')`);
  nota('Preparación: se borran los enlaces de recuperación anteriores de estudiante.b (límite de 3 por hora).');

  await paso('estudiante.a inicia sesión: atributos de la cookie de sesión');
  const a = new Sesion('estudiante.a');
  quitarMfa(cuenta('estudiante.a'));
  await a.post('/auth/login', { correo: cuenta('estudiante.a'), contrasena: CLAVE });
  const sc = (a.ultimaSetCookie || '').replace(/=([^;]{6})[^;]*/, '=$1…');
  out(`  Set-Cookie: ${C.b}${sc}${C.r}`);
  verificar(/HttpOnly/i.test(a.ultimaSetCookie || ''), 'HttpOnly → document.cookie devuelve "" (un XSS no puede robarla)', a.ultimaSetCookie);
  verificar(/SameSite=(Lax|Strict)/i.test(a.ultimaSetCookie || ''), 'SameSite activo', a.ultimaSetCookie);

  await paso('estudiante.b tiene una sesión abierta en otro dispositivo');
  quitarMfa(cuenta('estudiante.b'));
  const b = await entrar('estudiante.b');
  const yo = await b.get('/auth/yo');
  verificar(yo.status === 200, 'La sesión de estudiante.b funciona', yo);

  await paso('Se pide recuperación para estudiante.b y para un correo que NO existe');
  const antes = await idsCorreos();
  const anon = new Sesion('anónimo');
  const r1 = await anon.post('/auth/recuperacion/solicitar', { correo: cuenta('estudiante.b') });
  const r2 = await anon.post('/auth/recuperacion/solicitar', { correo: cuenta('noexiste') });
  verificar(r1.status === r2.status && JSON.stringify(r1.datos) === JSON.stringify(r2.datos),
    'Respuesta idéntica en ambos casos ("Revisa tu correo"): no sirve para enumerar', { r1: r1.datos, r2: r2.datos });

  await paso('Correo recibido en Mailpit (http://localhost:8025)');
  const correo = await esperarCorreo(antes, cuenta('estudiante.b'));
  const nuevos = (await idsCorreos()).filter((id) => !antes.includes(id));
  verificar(Boolean(correo), `Llegó "${correo?.Subject ?? '—'}" a estudiante.b`, correo ? undefined : 'sin correo en 40 s');
  verificar(nuevos.length === 1, `Solo llegó ${nuevos.length} correo: para la cuenta inexistente no se envía nada`, nuevos.length);
  const token = correo && ((correo.Text || '') + (correo.HTML || '')).match(/token=([A-Za-z0-9_\-.%]+)/)?.[1];
  if (!token) throw new Error('No se encontró el enlace de recuperación en el correo.');
  out(`  Enlace: ${WEB}/recuperar/completar?token=${token.slice(0, 10)}…`);

  await paso('Se abre el enlace y se fija la nueva contraseña (la misma semilla)');
  const c1 = await anon.post('/auth/recuperacion/completar', { token: decodeURIComponent(token), contrasenaNueva: CLAVE });
  verificar(c1.datos?.completado === true, '"Tu contraseña se restableció"', c1.datos);

  await paso('Se vuelve a usar EXACTAMENTE el mismo enlace');
  const c2 = await anon.post('/auth/recuperacion/completar', { token: decodeURIComponent(token), contrasenaNueva: CLAVE });
  verificar(c2.datos?.completado === false, '"Este enlace ya no es válido" (un solo uso)', c2.datos);

  await paso('El otro dispositivo de estudiante.b intenta seguir navegando');
  const yo2 = await b.get('/auth/yo');
  verificar(yo2.status === 401, '401: la sesión fue revocada en el servidor → regresa a /ingresar', yo2);
  conclusion('cookie inaccesible a JavaScript, enlace de un solo uso y expulsión de cualquier intruso al recuperar la cuenta.');
});

async function idsCorreos() {
  try {
    const r = await fetch(`${MAILPIT}/api/v1/messages?limit=200`);
    return ((await r.json()).messages || []).map((m) => m.ID);
  } catch { return []; }
}
async function esperarCorreo(antes, destinatario) {
  for (let i = 0; i < 40; i++) {
    const r = await fetch(`${MAILPIT}/api/v1/messages?limit=50`).then((x) => x.json()).catch(() => ({}));
    const m = (r.messages || []).find((x) => !antes.includes(x.ID) && (x.To || []).some((t) => t.Address === destinatario));
    if (m) return fetch(`${MAILPIT}/api/v1/message/${m.ID}`).then((x) => x.json());
    await new Promise((res) => setTimeout(res, 1000));
  }
  return null;
}

// --- Demo 4 ---------------------------------------------------------------------------
demo(4, 'Estudiante contra otro estudiante', 'Diego', '2:00', async () => {
  titulo(4, 'Un estudiante contra otro (IDOR y rol en el cuerpo)', 'Diego', '2:00',
    'cambiar el ID de la URL o mandar un rol no da acceso.');
  desbloquearTodo();
  const idB = await idDe('estudiante.b');
  const a = await entrar('estudiante.a');
  nota(`ID de estudiante.b (obtenido en la preparación): ${idB}`);

  await paso('estudiante.a consulta su propio perfil');
  const p1 = await a.get('/perfiles/me');
  verificar(p1.status === 200, '200: su perfil', p1);

  await paso('Cambia el ID de la URL por el de estudiante.b');
  const p2 = await a.get(`/perfiles/${idB}`);
  verificar(p2.status === 403 && p2.datos?.codigo === 'ACCESO_DENEGADO', '403 ACCESO_DENEGADO', p2);

  await paso('Prueba con un ID inventado');
  const p3 = await a.get('/perfiles/01ARZ3NDEKTSV4RRFFQ69G5FAV');
  verificar(p3.status === p2.status && p3.datos?.codigo === p2.datos?.codigo,
    'La MISMA respuesta: no se puede distinguir un ID existente de uno inventado', p3);

  await paso('Intenta entrar a la administración de usuarios');
  const u = await a.get('/usuarios');
  verificar(u.status === 403, '403: no autorizado (en la web: /panel/usuarios muestra el error)', u);

  await paso('Envía un rol de administrador dentro del cuerpo del PATCH');
  const pa = await a.patch('/perfiles/me', { telefono: '7221234567', rol: 'administrador', roles: ['administrador'] });
  verificar(pa.status === 200, '200: el teléfono se actualiza; los campos "rol"/"roles" se descartan', pa);

  await paso('¿Cambiaron sus roles?');
  const yo = await a.get('/auth/yo');
  verificar(JSON.stringify(yo.datos?.roles) === '["estudiante"]',
    `Sigue con roles ${JSON.stringify(yo.datos?.roles)} y ${yo.datos?.permisos?.length} permisos`, yo.datos);
  conclusion('la autorización se decide en el servidor por la relación con el recurso, no por lo que manda el cliente.');
});

// --- Demo 5 ---------------------------------------------------------------------------
async function prepararGrupoB() {
  const jefe = await entrar('jefe.isc');
  let { datos: gs } = await jefe.get('/grupos', { mostrar: false });
  let b = (gs || []).find((g) => g.clave === 'ISC-601-B');
  if (b) return b;
  const { datos: periodos } = await jefe.get('/periodos', { mostrar: false });
  const { datos: materias } = await jefe.get('/materias', { mostrar: false });
  const { datos: aulas } = await jefe.get('/aulas', { mostrar: false });
  const periodo = periodos.find((p) => p.clave === '2026-2') || periodos.find((p) => p.estado === 'abierto');
  const materia = materias.find((m) => m.clave === 'ISC-601') || materias[0];
  const aula = aulas.find((x) => x.clave === 'A-201') || aulas[0];
  const r = await jefe.post('/grupos', {
    clave: 'ISC-601-B', materiaId: materia.idPublico ?? materia.id, periodoId: periodo.id ?? periodo.idPublico,
    aulaId: aula.idPublico ?? aula.id, cupo: 30, motivo: 'Apertura de grupo adicional',
    horario: [{ dia: 'martes', horaInicio: '07:00', horaFin: '09:00' }],
  }, { mostrar: false });
  if (r.status >= 300) throw new Error(`No se pudo crear ISC-601-B: ${corto(r.datos)}`);
  ({ datos: gs } = await jefe.get('/grupos', { mostrar: false }));
  return gs.find((g) => g.clave === 'ISC-601-B');
}

demo(5, 'Profesor y jefe fuera de su alcance', 'Diego', '2:15', async () => {
  titulo(5, 'Profesor y jefe fuera de su alcance', 'Diego', '2:15',
    'el rol correcto no basta: hace falta la relación (asignación vigente, programa, periodo abierto).');
  desbloquearTodo();
  const grupoB = await prepararGrupoB();
  nota(`Preparación: grupo ajeno ISC-601-B listo (id ${grupoB.id}).`);

  const prof = await entrar('profesor');
  await paso('El profesor solo ve sus grupos');
  const { datos: grupos } = await prof.get('/grupos');
  out(`  Grupos visibles: ${C.b}${(grupos || []).map((g) => g.clave).join(', ')}${C.r}`);
  verificar(!grupos.some((g) => g.clave === 'ISC-601-B'), 'ISC-601-B no aparece en su lista', grupos);
  const propio = grupos[0];
  const { datos: lista } = await prof.get(`/calificaciones/grupo/${propio.id}`, { mostrar: false });
  const estudianteId = lista?.[0]?.estudiante?.id;

  await paso('Intenta capturar una calificación en el grupo ajeno ISC-601-B');
  const c1 = await prof.post('/calificaciones/captura', { grupoId: grupoB.id, calificaciones: [{ estudianteId, valor: 100 }] });
  verificar(c1.status === 403 && c1.datos?.codigo === 'ACCESO_DENEGADO', '403 ACCESO_DENEGADO: no tiene asignación vigente en ese grupo', c1);

  await paso(`Captura 150 en su propio grupo (${propio.clave})`);
  const c2 = await prof.post('/calificaciones/captura', { grupoId: propio.id, calificaciones: [{ estudianteId, valor: 150 }] });
  verificar(c2.status === 400 && c2.datos?.codigo === 'VALIDACION', '400 VALIDACION: "La calificación máxima es 100"', c2);

  const jefe = await entrar('jefe.isc');
  await paso('El jefe intenta crear un grupo en un periodo CERRADO (2026-1)');
  const { datos: periodos } = await jefe.get('/periodos', { mostrar: false });
  const { datos: materias } = await jefe.get('/materias', { mostrar: false });
  const { datos: aulas } = await jefe.get('/aulas', { mostrar: false });
  const cerrado = periodos.find((p) => p.estado === 'cerrado');
  const g = await jefe.post('/grupos', {
    clave: 'ISC-601-X', materiaId: materias[0].idPublico, periodoId: cerrado.id, aulaId: aulas[0].idPublico,
    cupo: 30, motivo: 'Grupo en un periodo cerrado', horario: [{ dia: 'viernes', horaInicio: '07:00', horaFin: '09:00' }],
  });
  verificar(g.status === 409 && g.datos?.codigo === 'PERIODO_CERRADO', '409 PERIODO_CERRADO', g);

  await paso('El jefe intenta asignarse a sí mismo como profesor de ISC-601-B');
  const { datos: yo } = await jefe.get('/auth/yo', { mostrar: false });
  const as = await jefe.post(`/grupos/${grupoB.id}/asignaciones`, {
    grupoId: grupoB.id, profesorId: yo.id, desde: new Date().toISOString(), motivo: 'Me asigno este grupo a mi mismo',
  });
  verificar(as.status === 409 && as.datos?.codigo === 'AUTOASIGNACION_DOCENTE', '409 AUTOASIGNACION_DOCENTE', as);

  await paso('El jefe intenta ver las calificaciones del grupo');
  const vc = await jefe.get(`/calificaciones/grupo/${grupoB.id}`);
  verificar(vc.status === 403, '403: administrar grupos no da acceso a calificaciones', vc);
  conclusion('se bloquea la cadena "asignar → calificar" del escenario 5 y la escritura en grupos ajenos del escenario 1.');
});

// --- Demo 6 ---------------------------------------------------------------------------
const PAGINA_ATACANTE = `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Promocion de becas</title></head>
<body style="font-family:sans-serif;padding:40px"><h1>Ganaste una beca! Cargando...</h1>
<form id="f" method="POST" action="${API}/auth/logout"></form>
<script>setTimeout(function(){document.getElementById('f').submit()},1500)</script></body></html>`;

demo(6, 'Página maliciosa (CSRF)', 'Diego', '1:45', async () => {
  titulo(6, 'Una página maliciosa no actúa por ti (CSRF)', 'Diego', '1:45',
    'una página de otro origen no puede ejecutar operaciones con la cookie de la víctima.');
  desbloquearTodo();
  const a = await entrar('estudiante.a');

  await paso('La víctima (estudiante.a) tiene su sesión abierta');
  const y1 = await a.get('/auth/yo');
  verificar(y1.status === 200, 'Sesión activa', y1);

  await paso('La página atacante en http://localhost:8080 envía POST /auth/logout con la cookie de la víctima');
  nota('El navegador SÍ manda la cookie (8080 y 3000 son el mismo "sitio"); lo que decide es el servidor.');
  const x = await a.pedir('POST', '/auth/logout', { origen: 'http://localhost:8080' });
  verificar(x.status === 403 && x.datos?.codigo === 'ACCESO_DENEGADO', '403 ACCESO_DENEGADO: origen no permitido', x);
  nota('En el log de la API (logs\\api.log): "Peticion POST /api/auth/logout rechazada: origen-no-permitido:http://localhost:8080"');

  await paso('La víctima vuelve a la aplicación');
  const y2 = await a.get('/auth/yo');
  verificar(y2.status === 200, 'La sesión sigue activa: el ataque no tuvo efecto', y2);

  await paso('(Opcional) Versión visual en el navegador');
  const resp = PAUSAS ? (await leer(`  ¿Abrir la página atacante en el navegador? Necesitas sesión de estudiante.a en ${WEB} [s/N] `)).trim().toLowerCase() : 'n';
  if (resp === 's') await servirAtacante();
  else nota('Omitido.');
  conclusion('el servidor valida el Origin de toda petición que cambia estado (origen.guard.ts).');
});

function servirAtacante() {
  return new Promise((listo) => {
    const srv = createServer((_, res) => { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(PAGINA_ATACANTE); });
    srv.on('error', (e) => { out(`  ${C.amarillo}No se pudo usar el puerto 8080 (${e.code}).${C.r}`); listo(); });
    srv.listen(8080, async () => {
      out(`  Página atacante servida en ${C.b}http://localhost:8080${C.r}`);
      abrir('http://localhost:8080');
      await leer(`  ${C.amarillo}Cuando termines de mostrarla pulsa Enter (se detiene el servidor)${C.r} `);
      srv.close(); srv.closeAllConnections?.(); listo();
    });
  });
}
function abrir(url) {
  const cmd = process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]]
    : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  spawn(cmd[0], cmd[1], { detached: true, stdio: 'ignore' }).unref();
}

// --- Demo 7 ---------------------------------------------------------------------------
function pdfMinimo() {
  const objetos = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    null,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  const texto = 'BT /F1 18 Tf 72 760 Td (Constancia de estudios - demo SecureCampus) Tj ET';
  objetos[3] = `<< /Length ${texto.length} >>\nstream\n${texto}\nendstream`;
  let pdf = '%PDF-1.4\n';
  const offsets = [];
  objetos.forEach((o, i) => { offsets.push(pdf.length); pdf += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = pdf.length;
  pdf += `xref\n0 ${objetos.length + 1}\n0000000000 65535 f \n` + offsets.map((o) => String(o).padStart(10, '0') + ' 00000 n \n').join('');
  pdf += `trailer\n<< /Size ${objetos.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf, 'latin1');
}
function ejecutableFalso() {
  // Cabecera MZ/PE de un ejecutable de Windows, renombrado como .pdf
  const b = Buffer.alloc(4096, 0);
  b.write('MZ', 0, 'latin1'); b.writeUInt32LE(0x80, 0x3c); b.write('PE\0\0', 0x80, 'latin1');
  b.write('This program cannot be run in DOS mode.', 0x4e, 'latin1');
  return b;
}
const formularioArchivo = (buffer, nombre, mime) => { const f = new FormData(); f.append('archivo', new Blob([buffer], { type: mime }), nombre); return f; };
const listaDocs = (d) => (Array.isArray(d) ? d : d?.datos ?? d?.elementos ?? []);

demo(7, 'Documentos', 'Juanpa', '1:45', async () => {
  titulo(7, 'Documentos: contenido real, cuarentena y entrega privada', 'Juanpa', '1:45',
    'el tipo se decide por el contenido, nada se entrega sin antivirus y el documento ajeno no se descarga.');
  desbloquearTodo();
  const a = await entrar('estudiante.a');

  await paso('Sube "constancia.pdf", que en realidad es un ejecutable (.exe renombrado)');
  const r1 = await a.pedir('POST', '/documentos?tipo=constancia', { formulario: formularioArchivo(ejecutableFalso(), 'constancia.pdf', 'application/pdf') });
  verificar(r1.status >= 400, `Rechazado: "${r1.datos?.mensaje ?? ''}"`, r1);

  await paso('Sube un PDF real');
  const r2 = await a.pedir('POST', '/documentos?tipo=constancia', { formulario: formularioArchivo(pdfMinimo(), 'constancia-real.pdf', 'application/pdf') });
  verificar(r2.status === 201 || r2.status === 200, 'Aceptado y enviado a cuarentena', r2);
  const id = r2.datos?.id ?? r2.datos?.idPublico;

  await paso('Espera a que el antivirus (ClamAV) lo libere');
  let doc, estado;
  for (let i = 0; i < 30; i++) {
    const { datos } = await a.get('/documentos/mios', { mostrar: false });
    doc = listaDocs(datos).find((d) => (d.id ?? d.idPublico) === id) || listaDocs(datos)[0];
    estado = doc?.estadoAntivirus ?? doc?.estado;
    process.stdout.write(`\r  Estado: ${C.b}${estado}${C.r}      `);
    if (estado && !/cuarentena|pendiente|analizando/i.test(estado)) break;
    await new Promise((r) => setTimeout(r, 2000));
  }
  out();
  if (/limpio|disponible/i.test(estado)) verificar(true, `Pasó a "Disponible" (antivirus: ${estado})`);
  else verificar(/error/i.test(estado || ''), `Quedó retenido ("${estado}"): falla segura, sin antivirus no se entrega nada`, estado);

  await paso('estudiante.b intenta descargar el documento de estudiante.a');
  const b = await entrar('estudiante.b');
  const d = await b.pedir('GET', `/documentos/${id}/descargar`, { crudo: false });
  verificar(d.status === 403, '403: no es su documento', d);

  await paso('La dueña (estudiante.a) sí puede descargarlo');
  const d2 = await a.pedir('GET', `/documentos/${id}/descargar`, { crudo: true });
  if (/limpio|disponible/i.test(estado)) verificar(d2.status === 200, `200 con Content-Disposition: ${d2.cabeceras.get('content-disposition')}`, d2.status);
  else verificar(d2.status === 409, '409 DOCUMENTO_NO_DISPONIBLE (retenido por la falla de antivirus)', d2.status);
  conclusion('magic bytes en vez de extensión, cuarentena con antivirus y descarga autorizada por el servidor.');
});

// --- Demo 8 ---------------------------------------------------------------------------
demo(8, 'Auditoría y separación de funciones', 'Juanpa', '2:00', async () => {
  titulo(8, 'Auditoría, separación de funciones y bitácora inmutable', 'Juanpa', '2:00',
    'los intentos denegados quedan registrados, nadie acumula funciones incompatibles y nadie borra la bitácora.');
  desbloquearTodo();
  nota('Preparación: sesión de admin@ con MFA verificado (el script configura y calcula el código).');
  const admin = await entrar('admin', { conMfa: true });

  await paso('Auditoría filtrada por resultado "denegado"');
  const au = await admin.get('/auditoria?resultado=denegado&tamano=10');
  const eventos = listaDocs(au.datos);
  verificar(au.status === 200 && eventos.length > 0, `${eventos.length} eventos denegados recientes`, au);
  for (const e of eventos.slice(0, 8)) {
    out(`   ${C.gris}${String(e.creadoEl ?? '').slice(0, 19).replace('T', ' ')}${C.r}  ${(e.accion ?? '').padEnd(22)} ${(e.actorCorreo ?? '—').padEnd(34)} ${C.gris}${e.motivo ?? ''}${C.r}`);
  }

  const { datos: usuariosR } = await admin.get('/usuarios', { mostrar: false });
  const usuarios = listaDocs(usuariosR);
  const porCorreo = (c) => usuarios.find((u) => u.correo === cuenta(c));
  const jefe = porCorreo('jefe.isc'); const yo = porCorreo('admin');

  await paso('Asignar el rol "profesor" al jefe de carrera');
  const r1 = await admin.post(`/usuarios/${jefe?.id ?? jefe?.idPublico}/roles`, { rolClave: 'profesor', motivo: 'Cubrir una materia este semestre', hastaEl: null });
  verificar(r1.status >= 400 && /separacion/i.test(r1.datos?.mensaje ?? ''), `Rechazado: "${r1.datos?.mensaje}"`, r1);

  await paso('El administrador intenta asignarse un rol a sí mismo');
  const r2 = await admin.post(`/usuarios/${yo?.id ?? yo?.idPublico}/roles`, { rolClave: 'autoridad-academica', motivo: 'Necesito ver los reportes', hastaEl: null });
  verificar(r2.status >= 400 && /ti mismo/i.test(r2.datos?.mensaje ?? ''), `Rechazado: "${r2.datos?.mensaje}"`, r2);

  await paso('La aplicación intenta BORRAR la bitácora directamente en la base de datos');
  out(`  ${C.magenta}psql${C.r} -U ${ENV.POSTGRES_APP_USER} -c "DELETE FROM evento_auditoria;"`);
  const del = sqlApp('DELETE FROM evento_auditoria;');
  out(`  ${C.gris}${del.error || del.salida}${C.r}`);
  verificar(/permission denied|permiso denegado/i.test(del.error), 'ERROR: permission denied for table evento_auditoria', del.error || del.salida);

  await paso('Ni siquiera el propietario de la base puede modificarla (trigger)');
  out(`  ${C.magenta}psql${C.r} -U ${ENV.POSTGRES_USER} -c "UPDATE evento_auditoria SET motivo = 'x';"`);
  const up = sqlPropietario("UPDATE evento_auditoria SET motivo = 'x';");
  out(`  ${C.gris}${up.error || up.salida}${C.r}`);
  verificar(/solo insercion/i.test(up.error), 'ERROR: La bitácora de auditoría es de solo inserción', up.error || up.salida);
  conclusion('todo intento denegado deja rastro, la separación de funciones se evalúa sobre permisos acumulados y la bitácora es append-only.');
});

// --- Demo 9 ---------------------------------------------------------------------------
demo(9, 'Pruebas y SAST', 'Juanpa', '1:30', async () => {
  titulo(9, 'Pruebas y SAST sin detener la aplicación', 'Juanpa', '1:30',
    'los controles tienen pruebas que corren en segundos y el análisis estático está limpio.');
  await paso('Pruebas unitarias: pnpm test');
  const t = await correr('pnpm', ['test']);
  verificar(t.codigo === 0, `Pruebas en verde (${(t.ms / 1000).toFixed(1)} s)`, `código de salida ${t.codigo}`);
  await paso('Análisis estático de seguridad: pnpm sast');
  const s = await correr('pnpm', ['sast']);
  verificar(s.codigo === 0, `SAST sin errores ni avisos (${(s.ms / 1000).toFixed(1)} s)`, `código de salida ${s.codigo}`);
  nota('No se ejecuta pnpm test:int: vacía la base y exige detener la aplicación.');
  conclusion('cada control tiene prueba automatizada; un endpoint sin política hace fallar politicas-declaradas.spec.ts.');
});

function correr(cmd, argumentos) {
  return new Promise((r) => {
    out(`  ${C.magenta}$${C.r} ${cmd} ${argumentos.join(' ')}`);
    const inicio = Date.now();
    const p = spawn(cmd, argumentos, { cwd: RAIZ, stdio: 'inherit', shell: process.platform === 'win32' });
    p.on('close', (codigo) => r({ codigo, ms: Date.now() - inicio }));
    p.on('error', () => r({ codigo: -1, ms: 0 }));
  });
}

// =====================================================================================
//  MENU
// =====================================================================================

async function ejecutar(n) {
  const d = DEMOS.find((x) => String(x.n) === String(n));
  if (!d) { out(`${C.rojo}No existe la demo ${n}.${C.r}`); return; }
  resultados = { ok: 0, falla: 0 };
  const inicio = Date.now();
  try {
    await d.fn();
  } catch (e) {
    resultados.falla++;
    out(`\n  ${C.rojo}✘ La demo se interrumpió: ${e.message}${C.r}`);
  }
  const seg = Math.round((Date.now() - inicio) / 1000);
  const color = resultados.falla ? C.rojo : C.verde;
  out();
  out(`${color}${C.b}  Demo ${n}: ${resultados.ok} comprobaciones correctas, ${resultados.falla} fallidas · ${Math.floor(seg / 60)}:${String(seg % 60).padStart(2, '0')} min${C.r}`);
}

function menu() {
  out();
  out(`${C.b}${C.azul}  ╔══════════════════════════════════════════════════════════════╗${C.r}`);
  out(`${C.b}${C.azul}  ║        SecureCampus · Demostraciones de la presentación       ║${C.r}`);
  out(`${C.b}${C.azul}  ╚══════════════════════════════════════════════════════════════╝${C.r}`);
  for (const d of DEMOS) out(`   ${C.b}${d.n}${C.r}  ${d.nombre.padEnd(40)} ${C.gris}${d.quien.padEnd(7)} ${d.tiempo}${C.r}`);
  out();
  out(`   ${C.b}T${C.r}  Todas, en orden      ${C.b}V${C.r}  Verificar entorno      ${C.b}D${C.r}  Desbloquear cuentas`);
  out(`   ${C.b}P${C.r}  Pausas entre pasos: ${PAUSAS ? C.verde + 'ACTIVADAS' : C.amarillo + 'DESACTIVADAS'}${C.r}         ${C.b}S${C.r}  Salir`);
}

async function principal() {
  if (process.platform === 'win32') spawnSync('cmd', ['/c', 'chcp 65001 >nul'], { stdio: 'inherit' });
  out(`${C.gris}Proyecto: ${RAIZ}${C.r}`);
  const problemas = await comprobarEntorno();
  if (problemas.length) {
    out(`${C.rojo}${C.b}  El entorno no está listo:${C.r}`);
    for (const p of problemas) out(`  ${C.rojo}- ${p}${C.r}`);
    out(`  ${C.amarillo}Arranca el proyecto (iniciar-securecampus.bat o scripts/setup.ps1) y vuelve a intentarlo.${C.r}`);
    if (pedidas.length) { process.exitCode = 1; rl.close(); return; }
  }

  if (pedidas.length) {
    const lista = pedidas[0].toLowerCase() === 'todas' ? DEMOS.map((d) => d.n) : pedidas;
    for (const n of lista) await ejecutar(n);
    rl.close();
    process.exit(resultados.falla ? 1 : 0);
  }

  for (;;) {
    menu();
    const op = (await leer(`\n  ${C.b}Elige una opción:${C.r} `)).trim().toLowerCase();
    if (op === 's' || op === 'q' || op === 'salir' || entradaCerrada) break;
    if (op === 'p') { PAUSAS = !PAUSAS; continue; }
    if (op === 'v') { await comprobarEntorno(); continue; }
    if (op === 'd') { out(`  ${C.verde}Claves de bloqueo eliminadas: ${desbloquearTodo()}${C.r}`); continue; }
    if (op === 't') { for (const d of DEMOS) await ejecutar(d.n); }
    else if (DEMOS.some((d) => String(d.n) === op)) await ejecutar(op);
    else { out(`  ${C.amarillo}Opción no válida.${C.r}`); continue; }
    await leer(`\n  ${C.gris}[Enter] volver al menú${C.r} `);
    if (entradaCerrada) break;
  }
  rl.close();
  process.exit(0);
}

principal().catch((e) => { out(`${C.rojo}${e.stack || e.message}${C.r}`); process.exitCode = 1; rl.close(); });
