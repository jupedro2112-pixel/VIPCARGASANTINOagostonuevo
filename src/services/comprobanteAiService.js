/**
 * comprobanteAiService.js
 *
 * Lee una imagen de comprobante con Claude (vision) y devuelve los datos
 * estructurados: si es un comprobante, monto, N° de operación, CBU/alias origen,
 * banco y fecha. Lo usa el flujo de chat para detectar comprobantes reutilizados.
 *
 * - Modelo por defecto: claude-haiku-4-5 (barato y suficiente para OCR de
 *   comprobantes). Configurable con la env COMPROBANTE_AI_MODEL.
 * - Usa axios directo contra la API de Anthropic (mismo patrón que los clientes
 *   de JUGAYGANA) para no sumar dependencias nuevas.
 * - Si NO está la ANTHROPIC_API_KEY (en process.env, cargada desde SSM en el
 *   bootstrap), isEnabled() devuelve false y el flujo de chat no hace nada
 *   (queda "dormido" sin romper).
 *
 * La key se lee en cada llamada (lazy), NO al require, porque los secrets se
 * cargan desde AWS SSM DESPUÉS del require (igual que JWT_SECRET).
 */
const axios = require('axios');
const logger = require('../utils/logger');

const ANTHROPIC_URL = 'https://api.anthropic.com/v1/messages';
const ANTHROPIC_VERSION = '2023-06-01';

function getApiKey() {
  return process.env.ANTHROPIC_API_KEY || null;
}

function getModel() {
  return process.env.COMPROBANTE_AI_MODEL || 'claude-haiku-4-5';
}

/** true si hay API key configurada (la detección está activa). */
function isEnabled() {
  return !!getApiKey();
}

// Construye el bloque de imagen para la API a partir del content del mensaje,
// que puede ser un data: URL (base64 inline) o un https:// URL (S3).
function buildImageBlock(content) {
  if (typeof content !== 'string' || !content) return null;
  if (content.startsWith('data:')) {
    const m = content.match(/^data:([\w\/+.-]+);base64,(.*)$/s);
    if (!m) return null;
    const mediaType = m[1];
    const data = m[2];
    // Sólo imágenes (no videos) — la API de visión no procesa video.
    if (!/^image\//.test(mediaType)) return null;
    return { type: 'image', source: { type: 'base64', media_type: mediaType, data } };
  }
  if (/^https:\/\//i.test(content)) {
    return { type: 'image', source: { type: 'url', url: content } };
  }
  return null;
}

const PROMPT = [
  'Sos un verificador de comprobantes de pago/transferencia bancaria de Argentina.',
  'Mirá la imagen y decidí si es un COMPROBANTE de pago o transferencia (de un banco,',
  'billetera virtual como Mercado Pago/Ualá/Brubank, o app bancaria). Las capturas de',
  'error de la página, fotos de personas, memes, fotos de pantallas de juego, etc. NO son',
  'comprobantes.',
  '',
  'Si ES un comprobante, extraé estos datos (lo que puedas leer; si algo no está, poné null):',
  '- numero_operacion: el número de operación / comprobante / referencia de la transacción',
  '  (string). MUY IMPORTANTE: NO uses el CBU, CVU, alias, número de cuenta NI el CUIT/CUIL',
  '  (formato XX-XXXXXXXX-X, ej: 30-71876498-6) como número de operación — el CUIT identifica a',
  '  una persona/empresa y se REPITE entre transferencias distintas. Si el comprobante NO muestra',
  '  un número de operación/referencia claro y distinto del CUIT/CBU, poné null.',
  '- codigo_coelsa: el CÓDIGO COELSA (ID de la transferencia en la red interbancaria). Es OTRO dato,',
  '  distinto del número de operación, y muchos comprobantes traen LOS DOS. Son 22 caracteres que',
  '  MEZCLAN letras mayúsculas y números, todo junto (ej. "LOEJWV9JXE856Q18NQMD0G",',
  '  "XJ8G7V957G41YMXDNEMPYR"). Aparece con etiquetas como "Código de identificación", "ID COELSA",',
  '  "Coelsa ID", "ID de transferencia", "Código de transacción", "Identificador de la operación",',
  '  "N° de transacción", o a veces sin etiqueta al pie. NO es un CBU/CVU (esos son 22 dígitos SIN',
  '  letras). Copialo carácter por carácter, sin espacios; cuidá O/0, I/1, S/5, B/8. Si el',
  '  comprobante trae un número de operación corto Y este código, van cada uno en su campo.',
  '  Si no hay un código así, null (string|null).',
  '- monto: el importe transferido, sólo el número sin símbolos ni puntos de miles (number).',
  '- titular_origen: nombre del que envió el dinero (string).',
  '- cbu_origen: CBU/CVU o alias de la cuenta de ORIGEN (string).',
  '- titular_destino: nombre del que RECIBE el dinero (string).',
  '- cbu_destino: CBU/CVU o alias de la cuenta de DESTINO (a quién se le transfirió) (string).',
  '- banco: banco o billetera (string).',
  '- fecha: fecha y hora que figura en el comprobante, tal cual (string).',
  '',
  'Respondé ÚNICAMENTE con un objeto JSON válido, sin texto adicional, sin markdown, con',
  'exactamente estas claves:',
  '{"es_comprobante": true|false, "confianza": 0..1, "numero_operacion": string|null,',
  ' "codigo_coelsa": string|null,',
  ' "monto": number|null, "titular_origen": string|null, "cbu_origen": string|null,',
  ' "titular_destino": string|null, "cbu_destino": string|null,',
  ' "banco": string|null, "fecha": string|null}'
].join('\n');

// #242 CBU por DNI: SOLO cuando el llamador lo pide (`opts.payerDoc`, función prendida) se suman dos campos al pedido: el
// documento del que ENVÍA y el del que RECIBE, por separado. Sin `opts.payerDoc` el pedido es byte a byte el de siempre.
// (Adaptación de este repo: acá el pedido es UN texto sin salida estructurada. Para que siga siendo UN pedido coherente —y no
// un agregado que contradiga "exactamente estas claves"— las dos viñetas van ANTES de "Respondé ÚNICAMENTE…" y la lista final
// de claves las incluye. Se arma a partir del texto de siempre por dos anclas; si alguien cambia el texto y un ancla ya no
// está, NO se tira al arrancar: no se piden documentos —el pedido de siempre— y queda un aviso en el log, una sola vez.)
const _DOCS_BULLETS = [
  '- documento_origen: CUIT, CUIL o DNI de quien ENVÍA el dinero (ordenante / pagador), tal cual está impreso. SOLO si figura',
  '  en el bloque del que envía o con un rótulo que deje claro que es suyo. Si no figura, si hay un solo documento y no queda',
  '  claro de quién es, o si dudás, null (string|null).',
  '- documento_destino: CUIT, CUIL o DNI de quien RECIBE el dinero (destinatario / beneficiario), con la misma regla; null si',
  '  no figura. Nunca repitas el mismo documento en los dos campos y nunca pongas el CUIT del banco o de la billetera',
  '  (string|null).'
].join('\n');
const _DOCS_ANCHOR_ASK = '\n\nRespondé ÚNICAMENTE con un objeto JSON válido';
const _DOCS_ANCHOR_END = ' "banco": string|null, "fecha": string|null}';
const _DOCS_KEYS_END = ' "banco": string|null, "fecha": string|null,\n "documento_origen": string|null, "documento_destino": string|null}';
function _buildDocsText(base) {
  try {
    if (typeof base !== 'string' || base.includes('documento_')) return null;
    const i = base.indexOf(_DOCS_ANCHOR_ASK);
    if (i === -1 || base.indexOf(_DOCS_ANCHOR_ASK, i + 1) !== -1) return null; // el ancla tiene que estar UNA vez
    if (!base.endsWith(_DOCS_ANCHOR_END)) return null;
    return base.slice(0, i) + '\n' + _DOCS_BULLETS + base.slice(i, base.length - _DOCS_ANCHOR_END.length) + _DOCS_KEYS_END;
  } catch (_) { return null; }
}
const USER_TEXT_DOCS = _buildDocsText(PROMPT); // null = no se pudo armar ⇒ no se piden documentos
let _docsWarned = false;

// #242: SOLO con documentos pedidos y cuando la lectura de siempre (`parseJsonLoose`) no pudo: el PRIMER objeto JSON
// balanceado del texto (respeta strings y escapes). Cubre "dos objetos" y "objeto + una frase", que con el pedido de siempre
// no pasan. Pedir documentos nunca puede dejar en error un comprobante que sin pedirlos se leía.
// Vale SOLO un objeto que sea la LECTURA (trae la clave principal `es_comprobante`): el primero que la traiga. Si ninguno la
// trae no hay rescate (queda como siempre: sin JSON válido). Los documentos salen solo de ESE objeto (si vinieron en otro
// aparte, no se toman: ante la duda, sin DNI).
function _firstJsonObject(text) {
  if (!text || typeof text !== 'string') return null;
  let start = -1, depth = 0, inStr = false, esc = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (start === -1) { if (ch === '{') { start = i; depth = 1; inStr = false; esc = false; } continue; }
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === '{') depth++;
    else if (ch === '}' && --depth === 0) {
      let o = null;
      try { o = JSON.parse(text.slice(start, i + 1)); } catch (_) { o = null; }
      start = -1;
      if (o && typeof o === 'object' && !Array.isArray(o) && Object.prototype.hasOwnProperty.call(o, 'es_comprobante')) return o;
    }
  }
  return null;
}

// #242: con documentos pedidos, lo que se guarda como `rawText` (va a la base) se arma por LISTA BLANCA: solo las claves de
// siempre y solo con valores escalares. `null` si lo parseado no es un objeto plano con la clave principal (una lista, la
// lectura envuelta en otra clave) o si trae CUALQUIER valor anidado (ahí adentro podría venir un documento). Nunca el texto
// crudo de la IA (tampoco el del rescate): una clave inventada con un documento no llega a la base.
const _RAW_KEYS = ['es_comprobante', 'confianza', 'numero_operacion', 'codigo_coelsa', 'monto', 'titular_origen', 'cbu_origen', 'titular_destino', 'cbu_destino', 'banco', 'fecha'];
function _safeRawText(parsed) {
  try {
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    if (!Object.prototype.hasOwnProperty.call(parsed, 'es_comprobante')) return null;
    for (const k of Object.keys(parsed)) { if (parsed[k] !== null && typeof parsed[k] === 'object') return null; }
    const out = {};
    for (const k of _RAW_KEYS) {
      if (!Object.prototype.hasOwnProperty.call(parsed, k)) continue;
      const v = parsed[k];
      if (v === null || typeof v === 'string' || typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v))) out[k] = v;
    }
    return JSON.stringify(out);
  } catch (_) { return null; }
}

// Extrae el primer objeto JSON de un texto (tolera fences ```json ... ``` o texto suelto).
function parseJsonLoose(text) {
  if (!text || typeof text !== 'string') return null;
  let t = text.trim();
  // Quitar fences de markdown si vinieran
  t = t.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '');
  try { return JSON.parse(t); } catch (_) { /* seguir */ }
  const start = t.indexOf('{');
  const end = t.lastIndexOf('}');
  if (start !== -1 && end !== -1 && end > start) {
    try { return JSON.parse(t.slice(start, end + 1)); } catch (_) { /* nada */ }
  }
  return null;
}

// #125 (réplica #219 de AUTOREEMBOLSOSjygactivo) Código COELSA: 22 alfanuméricos con letras Y números
// (un CBU son 22 dígitos sin letras). Cualquier otra cosa → null (no se usa un código dudoso para
// buscar una transferencia).
function _normCoelsa(v) {
  const c = String(v == null ? '' : v).toUpperCase().replace(/[^A-Z0-9]/g, '');
  return (c.length === 22 && /[A-Z]/.test(c) && /\d/.test(c)) ? c : null;
}

/**
 * Analiza el content de un mensaje de imagen.
 * @returns {Promise<object>} { ok, isComprobante, confidence, operationNumber, coelsaCode,
 *   amount, originHolder, originCbu, bank, paymentDate, rawText, model } o
 *   { ok:false, error } si no se pudo analizar.
 */
async function analyzeComprobante(content, opts) {
  let wantDocs = !!(opts && opts.payerDoc === true); // #242
  if (wantDocs && !USER_TEXT_DOCS) {
    // #242: el texto del pedido cambió y no se pudo armar el pedido con documentos ⇒ el de siempre (sin DNI, la lectura sigue)
    wantDocs = false;
    if (!_docsWarned) { _docsWarned = true; logger.warn('[comprobante-ai] #242: no se pudo armar el pedido con documentos (cambió el texto base); se usa el pedido de siempre, sin documentos'); }
  }
  const apiKey = getApiKey();
  if (!apiKey) return { ok: false, error: 'ANTHROPIC_API_KEY no configurada' };

  const imageBlock = buildImageBlock(content);
  if (!imageBlock) return { ok: false, error: 'Contenido no es una imagen analizable' };

  const model = getModel();
  const body = {
    model,
    max_tokens: 600,
    messages: [{
      role: 'user',
      content: [imageBlock, { type: 'text', text: wantDocs ? USER_TEXT_DOCS : PROMPT }]
    }]
  };

  try {
    const resp = await axios.post(ANTHROPIC_URL, body, {
      headers: {
        'x-api-key': apiKey,
        'anthropic-version': ANTHROPIC_VERSION,
        'content-type': 'application/json'
      },
      timeout: 30000
    });

    // La respuesta trae content: [{type:'text', text:'...'}]
    const blocks = resp.data && resp.data.content;
    const textBlock = Array.isArray(blocks) ? blocks.find(b => b && b.type === 'text') : null;
    const raw = textBlock ? textBlock.text : '';
    let parsed = parseJsonLoose(raw);
    if (!parsed && wantDocs) parsed = _firstJsonObject(raw); // #242: dos objetos / objeto + frase ⇒ el primero (la carga no se pierde)
    if (!parsed) {
      logger.warn(`[comprobante-ai] respuesta sin JSON parseable: ${wantDocs ? '(no se registra: puede traer documentos)' : String(raw).slice(0, 200)}`);
      // #242: si se pidieron documentos, el texto crudo puede traerlos: no se devuelve (no se guarda un documento con la lectura).
      return { ok: false, error: 'Respuesta de IA sin JSON válido', rawText: wantDocs ? null : raw };
    }

    // #242: los documentos NO se guardan con la lectura (`rawText` va a la base): se devuelven aparte y se sacan del texto.
    let rawOut = raw, docs = null;
    if (wantDocs) {
      const _doc = (v) => ((typeof v === 'string' || (typeof v === 'number' && Number.isSafeInteger(v))) ? (String(v).trim() || null) : null); // texto o número entero; una lista, un objeto o un booleano no es un dato confiable
      const top = (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) ? parsed : {}; // solo el PRIMER nivel de un objeto plano
      const own = (k) => (Object.prototype.hasOwnProperty.call(top, k) ? top[k] : null);
      docs = { originDoc: _doc(own('documento_origen')), destDoc: _doc(own('documento_destino')) };
      rawOut = _safeRawText(parsed); // lista blanca; nunca el texto crudo
    }

    const amountNum = (parsed.monto === null || parsed.monto === undefined)
      ? null
      : (Number(String(parsed.monto).replace(/[^\d.,-]/g, '').replace(/\.(?=\d{3}\b)/g, '').replace(',', '.')) || null);

    return Object.assign(docs ? { payerDocs: docs } : {}, {
      ok: true,
      isComprobante: !!parsed.es_comprobante,
      confidence: typeof parsed.confianza === 'number' ? parsed.confianza : 0,
      operationNumber: parsed.numero_operacion ? String(parsed.numero_operacion).trim() : null,
      coelsaCode: _normCoelsa(parsed.codigo_coelsa), // #125 (#219 de la fuente)
      amount: amountNum,
      originHolder: parsed.titular_origen ? String(parsed.titular_origen).trim() : null,
      originCbu: parsed.cbu_origen ? String(parsed.cbu_origen).trim() : null,
      destHolder: parsed.titular_destino ? String(parsed.titular_destino).trim() : null,
      destCbu: parsed.cbu_destino ? String(parsed.cbu_destino).trim() : null,
      bank: parsed.banco ? String(parsed.banco).trim() : null,
      paymentDate: parsed.fecha ? String(parsed.fecha).trim() : null,
      rawText: rawOut,
      model
    });
  } catch (err) {
    const detail = err.response
      ? `HTTP ${err.response.status} ${JSON.stringify(err.response.data).slice(0, 200)}`
      : err.message;
    logger.error(`[comprobante-ai] error analizando comprobante: ${detail}`);
    return { ok: false, error: detail };
  }
}

module.exports = { _docsRequest: { USER_TEXT_DOCS, USER_TEXT: PROMPT }, isEnabled, analyzeComprobante, normCoelsa: _normCoelsa, getModel };
