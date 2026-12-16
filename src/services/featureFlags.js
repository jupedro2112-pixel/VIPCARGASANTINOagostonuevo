// #115 (owner 2026-10-26): INTERRUPTORES de las funciones replicadas de PICA ROJA (PICAROJA30).
// Todas arrancan APAGADAS y se prenden/apagan desde el panel → COMANDOS → "🧩 Funciones" (solo admin
// general). Viven en Config['features'] = { datosIa, fraudRadar, notifCenter, autopilot, stories, legacyNotifs, sorteos, dniCbu, sharedLedger }.
// Cache de 30 s por proceso (en AWS EB cada instancia refresca sola; apagar algo tarda como mucho 30 s).
// #130 (réplica del #242 de AUTOREEMBOLSOSjygactivo): `dniCbu` (🪪 CBU por DNI: CBU especial para un rango de DNI), APAGADA de fábrica.
// #137 (réplica del #251): `sharedLedger` (🔗 Registro compartido de transferencias entre apps), APAGADA de fábrica.
// #131 (réplica #245, owner): las de BANCO (`BANK_KEYS`: dniCbu, sharedLedger) se prenden en 🏛️ Bancos — Configuración → "🔌 Funciones de banco",
// no en COMANDOS (misma llave y misma ruta; solo cambia dónde se ve).
//
// `legacyNotifs` es el sistema de notificaciones automáticas ANTERIOR de esta página (estrategia programada
// `ScheduledNotif`, reglas `NotificationRule` y motor de encuesta): el owner lo dejó apagado al replicar el
// Centro de avisos + piloto automático nuevos. Los envíos MANUALES del panel (compositor, lotes, campañas del
// cronograma creadas a mano) NO dependen de este flag.
const Config = require('../models/Config');

const KEY = 'features';
const TTL_MS = 30 * 1000;

const DEFAULTS = Object.freeze({
  datosIa: false,      // panel → Datos IA 🔒 (+ ping de actividad de la app)
  fraudRadar: false,   // panel → Alertas de estafa
  notifCenter: false,  // panel → Centro de avisos (recorrido de retención, recordatorios de reembolso, preferencias)
  autopilot: false,    // cronograma → piloto automático de notificaciones (1 campaña/día a las 19 h)
  stories: false,      // historias (manuales + automáticas) en la app
  legacyNotifs: false, // sistema de notificaciones automáticas anterior (ScheduledNotif + reglas + encuesta)
  sorteos: false,      // #128 (réplica #271 de BUFFALOGIROX): sorteos con ranking, tickets y premios (app + panel + motor + aviso semanal)
  sharedLedger: false, // #251: 🔗 Registro compartido de transferencias entre apps (base aparte, BANK_SHARED_URI)
  dniCbu: false // #242: 🪪 CBU por DNI — a los clientes con DNI en un rango (o marcados a mano) se les muestra un CBU especial, sin carga automática
});

const LABELS = Object.freeze({
  datosIa: 'Datos IA 🔒 (análisis, comparativa, panorama, cierre e historial; mide el uso de la app)',
  fraudRadar: 'Alertas de estafa (cruce de CBU, celular, teléfono, bonos y retiros; caso completo y bloqueo)',
  notifCenter: 'Centro de avisos (recorrido de retención por cliente, tope diario/mensual, recordatorios de reembolso, qué avisos quiere cada uno)',
  autopilot: 'Notificaciones programadas automáticas (una campaña por día a las 19 h en 3 tandas, sólo a quien tiene la app)',
  stories: 'Historias (manuales con bono +X% y automáticas: 5 por día, partidos, slot de la semana)',
  legacyNotifs: 'Sistema de notificaciones automáticas ANTERIOR (estrategia programada + reglas + encuesta)',
  sorteos: 'Sorteos (mensual + Gran Sorteo: ranking por puntos, tickets numerados, sorteo verificable, SORTEO EXTRA en plata, aviso semanal y explicación en Soporte)',
  sharedLedger: 'Registro compartido entre apps (tarjeta 🔗 en 🏛️ Bancos — Configuración, solo admin general): todas las apps que compartan banco anotan en una base común qué transferencia ya cargaron, para que la misma no se cargue en dos apps. Arranca en MODO AVISO (avisa, no frena). Necesita la dirección de la base común en los secrets (BANK_SHARED_URI)',
  dniCbu: 'CBU por DNI (tarjeta 🪪 en 🏛️ Bancos — Configuración, solo admin general): a los clientes cuyo DNI cae en el rango que elijas (o a los que el equipo marque a mano) la app y el chat les muestran un CBU ESPECIAL, distinto del de todos. El DNI se toma solo: del CUIT/CUIL de quien transfiere (lo informa el banco) y del comprobante. Esa cuenta especial NO tiene carga automática: se acredita a mano, y el cajero ve un cartel "🏦 CBU ESPECIAL" en el chat. Además de esta llave hay que cargar el rango y la cuenta en la tarjeta. Apagado: todos ven el CBU de siempre y no se guarda ni se pide ningún dato nuevo'
});

// #245: llaves que se prenden desde 🏛️ Bancos — Configuración (el panel las saca de la lista de COMANDOS).
const BANK_KEYS = Object.freeze(['dniCbu', 'sharedLedger']);

let _cache = { at: 0, v: null };

function _normalize(raw) {
  const out = { ...DEFAULTS };
  if (raw && typeof raw === 'object') {
    for (const k of Object.keys(DEFAULTS)) if (typeof raw[k] === 'boolean') out[k] = raw[k];
  }
  return out;
}

async function getAll() {
  const now = Date.now();
  if (_cache.v && now - _cache.at < TTL_MS) return _cache.v;
  let raw = null, failed = false;
  try { raw = await Config.get(KEY, null); } catch (_) { failed = true; /* sin DB: todo apagado */ }
  _cache = { at: now, v: _normalize(raw), failed };
  return _cache.v;
}

async function isOn(name) {
  if (!Object.prototype.hasOwnProperty.call(DEFAULTS, name)) return false;
  const all = await getAll();
  return all[name] === true;
}

// #251: true = lo que está en memoria NO se pudo leer de la base (quedó todo "apagado"). Para quien no puede confundir un corte con "apagado".
function readFailed() { return _cache.failed === true; }

// `patch` = { flag: boolean, ... }; devuelve { before, after, changed:[flag...] }.
async function set(patch, updatedBy) {
  // Lectura ESTRICTA y SIN memoria (réplica del #225b de AUTOREEMBOLSOSjygactivo, auditoría 2026-12-15): con la memoria de 30 s
  // de otra instancia, guardar una llave reescribía las demás con su valor viejo; y con la base caída, `getAll()` daba los valores
  // de fábrica y se grababan TODOS. Ahora: se lee la base directo y, si no contesta, TIRA (la ruta responde error y no se guarda nada).
  invalidate();
  const before = _normalize(await Config.get(KEY, null));
  const after = { ...before };
  const changed = [];
  for (const k of Object.keys(DEFAULTS)) {
    if (patch && typeof patch[k] === 'boolean' && patch[k] !== before[k]) { after[k] = patch[k]; changed.push(k); }
  }
  if (changed.length) await Config.set(KEY, after, updatedBy || null);
  invalidate();
  return { before, after, changed };
}

function invalidate() { _cache = { at: 0, v: null }; }

module.exports = { BANK_KEYS, KEY, DEFAULTS, LABELS, getAll, isOn, readFailed, set, invalidate };
