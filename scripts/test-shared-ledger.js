// #251 Registro compartido entre apps (#137 de este repo). Corre el código REAL de server.js (bloques, hgcashAutoCarga y la
// ruta de carga manual) y el servicio REAL, con DOS apps simuladas sobre una misma base común de mentira.
// Uso: node scripts/test-shared-ledger.js
const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
const srv = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
let ok = 0, fail = 0;
const t = (n, c, extra) => { if (c) { ok++; console.log('✓ ' + n); } else { fail++; console.log('✗ ' + n + (extra !== undefined ? ' → ' + JSON.stringify(extra) : '')); } };
const cut = (a, b, inc) => { const i = srv.indexOf(a), j = srv.indexOf(b, i); if (i < 0 || j < 0) throw new Error('no encontré ' + a); return srv.slice(i, j) + (inc ? b : ''); };
const fnSrc = (head) => cut(head, '\n}\n', true);

// ── mini Mongo ──
const V = (x) => (x instanceof Date ? x.getTime() : x);
const get = (d, k) => k.split('.').reduce((o, p) => (o == null ? undefined : o[p]), d);
const hit = (d, q) => Object.keys(q || {}).every((k) => {
  if (k === '$or') return q.$or.some((s) => hit(d, s));
  const c = q[k], v = get(d, k);
  if (c === null) return v == null;
  if (c instanceof RegExp) return typeof v === 'string' && c.test(v);
  if (typeof c !== 'object' || c instanceof Date) return V(v) === V(c);
  return Object.keys(c).every((o) => { const x = c[o];
    if (o === '$in') return x.some((y) => (y === null ? v == null : V(y) === V(v)) || (Array.isArray(v) && v.includes(y)));
    if (o === '$nin') return !x.some((y) => (y === null ? v == null : V(y) === V(v)));
    if (o === '$ne') return x === null ? v != null : V(v) !== V(x);
    if (o === '$exists') return (v !== undefined) === x;
    if (v == null) return false;
    if (o === '$gte') return V(v) >= V(x); if (o === '$gt') return V(v) > V(x); if (o === '$lte') return V(v) <= V(x); if (o === '$lt') return V(v) < V(x);
    throw new Error('operador ' + o); });
});
const setp = (d, k, v) => { const p = k.split('.'); let o = d; while (p.length > 1) { const a = p.shift(); o = o[a] = o[a] || {}; } o[p[0]] = v; };
const apply = (d, u, ins) => { for (const k in (u.$set || {})) setp(d, k, u.$set[k]); for (const k in (u.$unset || {})) delete d[k]; for (const k in (u.$inc || {})) d[k] = (d[k] || 0) + u.$inc[k]; if (ins) for (const k in (u.$setOnInsert || {})) setp(d, k, u.$setOnInsert[k]); };
const dupErr = () => Object.assign(new Error('E11000'), { code: 11000 });
const cursor = (get0) => { const s = { sort(o) { s.o = o; return s; }, limit(n) { s.n = n; return s; }, select() { return s; }, lean() { return s; }, toArray: () => Promise.resolve(s.run()),
  run() { let r = get0(); if (Array.isArray(r)) { if (s.o) { const [k, dir] = Object.entries(s.o)[0]; r = r.slice().sort((a, b) => dir * ((V(a[k]) || 0) - (V(b[k]) || 0))); } if (s.n) r = r.slice(0, s.n); return r.map((x) => ({ ...x })); } return r ? { ...r } : null; },
  then(a, b) { return Promise.resolve().then(() => s.run()).then(a, b); } }; return s; };
function coll(uniq, rows) {
  rows = rows || [];
  const upd = (q, u, o) => { const d = rows.find((r) => hit(r, q)); if (d) { apply(d, u); return { d, modifiedCount: 1, matchedCount: 1 }; }
    if (o && o.upsert) { if (q[uniq] != null && rows.some((r) => r[uniq] === q[uniq])) throw dupErr(); const n = {}; for (const k in q) if (typeof q[k] !== 'object') n[k] = q[k]; apply(n, u, true); rows.push(n); return { d: n, modifiedCount: 0, matchedCount: 0 }; } return { d: null, modifiedCount: 0, matchedCount: 0 }; };
  const c = { rows, find: (q) => cursor(() => rows.filter((r) => hit(r, q))), findOne: (q) => cursor(() => rows.find((r) => hit(r, q)) || null),
    insertOne: async (d) => { if (uniq && d[uniq] != null && rows.some((r) => r[uniq] === d[uniq])) throw dupErr(); rows.push({ ...d }); return {}; }, create: async (d) => { await c.insertOne(d); return d; },
    updateOne: async (q, u, o) => upd(q, u, o), findOneAndUpdate: (q, u, o) => { const b = rows.find((r) => hit(r, q)), prev = b && { ...b }; const r = upd(q, u, o); const out = o && o.new === false ? prev : (r.d && { ...r.d }); const p = Promise.resolve(out || null); p.lean = () => p; return p; },
    deleteOne: async (q) => { const i = rows.findIndex((r) => hit(r, q)); if (i >= 0) rows.splice(i, 1); return { deletedCount: i >= 0 ? 1 : 0 }; },
    deleteMany: async (q) => { let n = 0; for (let i = rows.length - 1; i >= 0; i--) if (hit(rows[i], q)) { rows.splice(i, 1); n++; } return { deletedCount: n }; },
    countDocuments: async (q) => rows.filter((r) => hit(r, q)).length, bulkWrite: async (ops) => { for (const o of ops) upd(o.updateOne.filter, o.updateOne.update, { upsert: o.updateOne.upsert }); }, createIndex: async () => {} };
  return c;
}
let shared, sharedDown = false;
const freshShared = () => { const cs = {}; shared = { cs, collection: (n) => { if (sharedDown) throw new Error('mongodb+srv://u:CLAVE@x/y caída'); return cs[n] || (cs[n] = coll('_id')); } }; };

// ── una app: server.js de verdad con todo lo demás de mentira ──
const CODE = [
  fnSrc('function _normName(s) {'), fnSrc('function _bankFromKey(fromName) {'), cut('function _digits(s)', '\n', true), fnSrc('function _amountsEqual(a, b) {'),
  cut('// ===== #251 REGISTRO COMPARTIDO =====', '// ===== fin #251'),
  fnSrc('async function hgcashAutoCarga({'), fnSrc('async function _hgManualCandidate('), fnSrc('async function hgcashConsumeOnManualDeposit('),
].join('\n');
const DEP = cut("app.post('/api/admin/deposit'", "\n});\n", true);
const COELSA = 'XJ8G7V957G41YMXDNEMPYR';
const mk = (id, o) => Object.assign({ movementId: id, provider: 'hgcash', direction: 'Inbound', matchStatus: 'pending', status: 'done', amount: 5000, fromName: 'JUAN PEREZ', coelsaCode: COELSA, createdAt: new Date(Date.now() - 2 * 60000) }, o);
const COMP = { id: 'c1', userId: 'u1', username: 'juan1', amount: 5000, originHolder: 'Juan Perez', isComprobante: true, bankMatchStatus: 'none' };
// Llaves: el archivo REAL con una base de mentira (para probar también qué pasa cuando la base no contesta).
const FF_SRC = fs.readFileSync(path.join(root, 'src/services/featureFlags.js'), 'utf8').replace("require('../models/Config')", 'CFG');
function mkApp(name) {
  delete require.cache[require.resolve('../src/services/sharedLedger')];
  const ledger = require('../src/services/sharedLedger'); ledger._reset(async () => { if (sharedDown) throw new Error('mongodb+srv://u:CLAVE@x/y caída'); return shared; });
  const W = { name, cfg: { features: { sharedLedger: true } }, notes: [], paid: [], tg: [], routes: {}, ledger, sent: 0, plat: async () => ({ success: true, data: {} }),
    mov: coll('movementId'), comp: coll('id'), tx: coll('id'), charge: coll('chargeKey'), user: coll('id', [{ id: 'u1', username: 'juan1', role: 'user', isActive: true }, { id: 'u2', username: 'otro2', role: 'user', isActive: true }]) };
  const base = (k) => { if (W.cfgDown) throw new Error('base'); return W.cfg[k]; };
  const mod = { exports: {} }; new Function('CFG', 'module', FF_SRC)({ get: async (k, d) => { const v = base(k); return v === undefined ? d : v; }, set: async (k, v) => { W.cfg[k] = v; } }, mod); W.ff = mod.exports;
  const stub = () => function () { return Promise.resolve(null); };
  const env = { process: { env: { BANK_SHARED_APP: name } }, console: { log() {}, error() {}, warn() {} }, Boolean, Date, Math, Number, String, Object, Array, Set, Map, Promise, JSON, Error, isNaN, parseInt, parseFloat, RegExp, undefined,
    sharedLedger: ledger, BankMovement: W.mov, Comprobante: W.comp, Transaction: W.tx, HgcashCharge: W.charge, User: W.user, Command: coll('name'), Message: coll('id'), FireStreak: coll('userId'),
    featureFlags: W.ff, Config: { findOne: (q) => ({ select: () => ({ lean: async () => { const k = Object.keys(W.cfg).find((x) => x.toLowerCase() === q.key); const v = base(k); return v === undefined ? null : { value: v }; } }) }) },
    getConfig: async (k, d) => (k in W.cfg ? W.cfg[k] : d), setConfig: async (k, v) => { W.cfg[k] = v; return true; }, onFeaturesChanged: (f) => { W.onFlags = f; },
    _emitAdminOnlyChatNote: async (id, u, c) => { W.notes.push(c); }, logger: { info() {}, warn(m) { W.warn = (W.warn || []).concat(m); }, error(m) { W.warn = (W.warn || []).concat(m); } }, telegramAlert: { isEnabled: () => true, esc: (x) => x, send: async (m) => { W.tg.push(m); } },
    _projectLabel: () => 'proyecto', _emitHgcashUpdate() {}, _bankLabel: () => 'hgcash', getHgcashConfig: async () => ({ enabled: W.bankOff !== true, minChargeARS: 2000, duplicateGuardMinutes: 8 }), getFinproConfig: async () => ({ enabled: false }),
    plat: { depositToUser: async (u, a) => { W.sent++; const r = await W.plat(u, a); if (r && r.success) W.paid.push([u, a]); return r; }, getUserBalanceWithRetry: async () => ({ success: false }), getUserBalance: async () => ({ success: false }) },
    hgcashHandleChargeFailure: async (m) => { W.retry = (W.retry || 0) + 1; await W.mov.updateOne({ movementId: m.movementId }, { $set: { matchStatus: 'pending' } }); }, hgcashHandleMigratingWait: async () => false,
    uuidv4: () => 'tx' + Math.random(), jugaygana: { errToString: (e) => String(e) }, setInterval() {}, setTimeout: () => ({ unref() {} }), io: { to: () => ({ emit() {} }) }, connectedUsers: new Map(), metaCapi: { track: async () => {}, valueCategory: () => null }, fbAdsWebhook: { notify() {} }, resolveSysContent: () => null,
    _generalBonusPlan: async () => null, _hgcashApplyAppBonus: async () => ({ applied: false }), _applyDailyRoulettePctOnDeposit: async () => ({ applied: false }), _applyStoryBonusOnDeposit: async () => ({ applied: false }), claimAutoPromoPercent: async () => ({ claimed: false }), getBankShown: async () => 'manual', _isPartnerUser: async () => true,
    adminMiddleware: 0, authMiddleware: 0, depositorMiddleware: 0, _alertMoneyAmbiguous: async () => { W.amb = (W.amb || 0) + 1; },
    app: { get: (p, ...h) => { W.routes['GET ' + p] = h[h.length - 1]; }, post: (p, ...h) => { W.routes['POST ' + p] = h[h.length - 1]; } } };
  const scope = new Proxy(env, { has: (o, k) => k !== 'arguments' && typeof k === 'string', get: (o, k) => (k === Symbol.unscopables ? undefined : (k in o ? o[k] : (o[k] = stub()))) });
  W.F = new Function('S', 'with (S) { ' + CODE + '\n' + DEP + '\nreturn { _sharedClaim, _sharedMode, _sharedSyncTick, _sharedReceiptCheck, _sharedNameHash, _sharedPeople, _hgManualCandidate, hgcashConsumeOnManualDeposit, hgcashAutoCarga }; }')(scope); W.env = env;
  W.call = async (route, body, role) => { const out = { code: 200 }; const res = { headersSent: false, status(c) { out.code = c; return res; }, json(j) { out.j = j; res.headersSent = true; return res; } }; await W.routes[route]({ body: body || {}, query: {}, params: {}, user: { role: role || 'admin', username: 'cajero', userId: 'a' } }, res); await tick(); return out; };
  // El aviso del banco con SU comprobante (en esta app toda carga automática necesita comprobante).
  W.load = async (m, comp) => { if (!W.mov.rows.some((x) => x.movementId === m.movementId)) W.mov.rows.push({ ...m }); const c = comp || { ...COMP, createdAt: new Date() }; if (!W.comp.rows.some((x) => x.id === c.id)) W.comp.rows.push({ ...c }); const r = await W.F.hgcashAutoCarga({ movement: m, comprobante: c, mode: 'auto' }); await tick(); return r; };
  W.m = (id) => W.mov.rows.find((x) => x.movementId === id);
  return W;
}
const pair = (mode) => { sharedDown = false; freshShared(); const a = mkApp('a.com'), b = mkApp('b.com'); if (mode) { a.cfg.sharedLedger = { mode }; b.cfg.sharedLedger = { mode }; } return [a, b]; };
const tick = () => new Promise((r) => setTimeout(r, 15));
const D = 'POST /api/admin/deposit';

(async () => {
  process.env.BANK_SHARED_URI = 'mongodb+srv://u:CLAVE@x/y';
  let a, b, r;
  // ── servicio ──
  [a, b] = pair('block'); const L = a.ledger;
  t('claves: COELSA normalizado + id del aviso', JSON.stringify(L.transferKeys(mk('m1', { coelsaCode: ' xj8g7v957g41ymxdnempyr ' }))) === '["c:XJ8G7V957G41YMXDNEMPYR","m:hgcash:m1"]');
  t('un "COELSA" numérico o corto no sirve de clave', L.normCoelsa('123456789012345678901234') === null && L.normCoelsa('ABC123') === null);
  r = await Promise.all(Array.from({ length: 20 }, (_, i) => (i % 2 ? a : b).ledger.claim(i % 2 ? 'a.com' : 'b.com', ['c:K'], {})));
  t('20 reclamos a la vez ⇒ una sola app', r.filter((x) => x.ok).length === 10 && r.filter((x) => x.taken).length === 10);
  await L.markCharged('a.com', ['c:Z'], {}); await L.release('a.com', ['c:Z'], 'x'); r = await L.forceRelease('c:Z');
  t('lo cargado no se suelta nunca', r.released === 0 && shared.cs.transfers.rows.some((x) => x._id === 'c:Z' && x.state === 'charged'));

  // ── compatibilidad entre apps: valores que da el código de AUTOREEMBOLSOS (#251). Si cambian, las apps dejan de reconocerse. ──
  t('compatibilidad: hash del titular', a.F._sharedNameHash('José  Pérez') === '726347e5198a48f1c66d206656247361c67e4f53c821783fa602407d21a68160' && a.F._sharedNameHash('JOSE PEREZ') === a.F._sharedNameHash('José  Pérez') && a.F._sharedNameHash('Ana Paz') === null);
  t('compatibilidad: hash de CBU (22) y CUIT (11)', JSON.stringify(a.F._sharedPeople({ fromCBU: '0000003100012345678901', fromCUIT: '20-30111222-3' })) === '["9fd66ab97a51196fca2cc948f35e3345c393a9f627185c5db97106259ce88a8b","ab4f5ef89e11d880c26fbd597267d0ca0b81cf6e0a99256a9d110dd56e1d0ee0"]' && a.F._sharedPeople({ fromCBU: '123', fromCUIT: '30111222' }).length === 0);
  t('compatibilidad: clave de Finpro (`fp:` del ingreso) y del webhook de hgcash (id tal cual)', JSON.stringify(L.transferKeys({ provider: 'finpro', movementId: 'fp:N1' })) === '["m:finpro:fp:N1"]' && /movementId: 'fp:' \+ key,\n    provider: 'finpro'/.test(srv) && /movementId: String\(p\.id\),/.test(srv));

  // ── carga automática en dos apps ──
  [a, b] = pair('block'); await Promise.all([a.load(mk('m1')), b.load(mk('m1'))]);
  t('FRENAR: la misma transferencia en dos apps a la vez ⇒ se paga UNA', a.paid.length + b.paid.length === 1, [a.paid, b.paid]);
  [a, b] = pair('block'); await a.load(mk('m1')); await a.F._sharedSyncTick(); r = await b.load(mk('otro-id'));
  t('FRENAR: mismo COELSA con otro id ⇒ tampoco (duplicada, con la app)', r.reason === 'shared_taken' && b.sent === 0 && b.m('otro-id').matchStatus === 'duplicate' && b.m('otro-id').sharedTakenBy === 'a.com' && b.comp.rows[0].bankMatchStatus === 'duplicate');
  t('FRENAR: deja nota con la app y el usuario, y suelta su candado local', /YA SE CARGÓ.*a\.com \(@juan1\)/.test(b.notes.join()) && b.charge.rows.length === 0);
  [a, b] = pair(); await a.load(mk('m1')); await a.F._sharedSyncTick(); await b.load(mk('m1'));
  t('MODO AVISO (de fábrica): carga igual y avisa', b.paid.length === 1 && b.m('m1').matchStatus === 'auto_charged' && /MODO AVISO/.test(b.notes.join()));
  await b.F._sharedSyncTick(); await b.F._sharedSyncTick();
  t('…y la carga doble se alerta UNA vez', b.notes.filter((n) => /POSIBLE CARGA DOBLE/.test(n)).length === 1 && b.tg.length === 1 && b.m('m1').sharedSync === 'conflict');
  [a, b] = pair('block'); a.cfg.features.sharedLedger = false; await a.load(mk('m1')); a.mov.rows.push(mk('m2', { amount: 7000, coelsaCode: null, matchedUserId: 'u1' })); await a.call(D, { userId: 'u1', amount: 7000 }); await a.F._sharedReceiptCheck({ imageHash: 'h', userId: 'u1' }); await a.F._sharedSyncTick();
  t('apagado: carga como siempre y no toca la base común', a.paid.length === 2 && a.m('m2').matchStatus === 'manual_charged' && Object.keys(shared.cs).length === 0 && !a.notes.some((n) => /🔗/.test(n)), [a.paid, Object.keys(shared.cs)]);

  // ── sin base común ──
  [a] = pair('block'); sharedDown = true; r = await a.load(mk('m1'));
  t('FRENAR + base caída: la automática va a revisión, con nota y sin candado', r.reason === 'shared_unavailable' && a.sent === 0 && a.m('m1').matchStatus === 'needs_review' && a.charge.rows.length === 0 && /no se pudo consultar/.test(a.notes.join()));
  r = await a.call(D, { userId: 'u1', amount: 5000 }); t('…y a mano se carga, con advertencia, y la transferencia queda consumida', r.code === 200 && a.paid.length === 1 && /SIN poder consultar/.test(a.notes.join()) && a.m('m1').matchStatus === 'manual_charged', r);
  t('la dirección de la base (con la clave) nunca sale en un log', a.warn.length > 0 && !/CLAVE/.test(JSON.stringify(a.warn) + JSON.stringify(a.notes) + JSON.stringify(a.ledger.status())), a.warn);
  [a] = pair(); sharedDown = true; await a.load(mk('m1')); t('MODO AVISO + base caída: carga normal', a.paid.length === 1 && a.m('m1').matchStatus === 'auto_charged');
  [a] = pair('block'); a.env.process.env = {}; r = await a.load(mk('m1')); t('sin nombre de app (falta PUBLIC_BASE_URL) ⇒ se trata como base caída', r.reason === 'shared_unavailable' && a.sent === 0);

  // ── resultado de la plataforma ──
  const then = async (plat) => { [a, b] = pair('block'); a.plat = plat; await a.load(mk('m1')); return b.load(mk('m1')); };
  await then(async () => ({ success: false, error: 'no' })); t('la plataforma rechazó ⇒ se suelta y la otra app puede', b.paid.length === 1);
  r = await then(async () => ({ success: false, ambiguous: true })); t('resultado dudoso ⇒ queda tomada: la otra NO carga (a revisión, no "duplicada")', r.reason === 'shared_taken' && b.sent === 0 && b.m('m1').matchStatus === 'needs_review' && /^tomada \(sin terminar\)/.test(b.m('m1').chargeError));
  r = await then(async () => ({ success: false, notConfirmed: true, error: 'timeout' })); t('la JUGAYGANA vieja no contestó claro ⇒ queda tomada (acá se reintenta como siempre)', r.reason === 'shared_taken' && b.sent === 0 && a.retry === 1 && a.charge.rows.length === 0);
  r = await then(async () => { throw new Error('corte'); }); t('excepción después de llamar a la plataforma ⇒ queda tomada (acá se reintenta como siempre)', r.reason === 'shared_taken' && b.sent === 0 && a.retry === 1);
  await then(async () => { throw Object.assign(new Error('x'), { platformNotSent: true }); }); t('excepción ANTES de enviar ⇒ se suelta', b.paid.length === 1);
  [a, b] = pair('block'); a.plat = async () => { throw new Error('corte'); }; await a.load(mk('m1')); a.comp.rows[0].bankMatchStatus = 'none'; a.plat = async () => ({ success: false, error: 'no' }); await a.load(a.m('m1')); await b.load(mk('m1'));
  t('un reintento rechazado no suelta el reclamo del intento dudoso', a.sent === 2 && b.sent === 0);
  [a, b] = pair('block'); a.plat = async () => { throw new Error('corte'); }; await a.load(mk('m1')); a.comp.rows[0].bankMatchStatus = 'none'; a.plat = async () => ({ success: true, data: {} }); await a.load(a.m('m1')); t('…y un reintento de la MISMA app no se frena a sí mismo', a.paid.length === 1 && a.m('m1').matchStatus === 'auto_charged');
  [a] = pair('block'); { const u = a.mov.updateOne; let n = 0; a.mov.updateOne = async (q, z) => { if (a.paid.length && !n++) throw new Error('base'); return u(q, z); }; } await a.load(mk('m1')); t('entró y falló la base al anotarla ⇒ el reclamo queda', shared.cs.transfers.rows.length === 2);
  await a.ledger.claim('a.com', ['c:VIEJA'], {}); shared.cs.transfers.rows.find((x) => x._id === 'c:VIEJA').at = new Date(Date.now() - 3600000);
  t('salida de emergencia: un reclamo viejo sin cargar se puede soltar', (await b.ledger.forceRelease('c:VIEJA')).released === 1);

  // ── jugaygana.js: `notConfirmed` es una marca, no cambia success/error ──
  const jg = fs.readFileSync(path.join(root, 'jugaygana.js'), 'utf8'), ji = jg.indexOf('async function depositToUser('), jsrc = jg.slice(ji, jg.indexOf('\n}\n', ji) + 3);
  const jdep = (resp, up) => { const e = { ensureSession: async () => !up, client: { post: async () => { if (resp instanceof Error) throw resp; return { status: 200, data: resp }; } }, toFormUrlEncoded: (x) => x, parsePossiblyWrappedJson: (x) => x, isHtmlBlocked: (x) => typeof x === 'string', isSessionError: () => false, console: { log() {}, error() {}, warn() {} } };
    return new Function(...Object.keys(e), 'let SESSION_TOKEN = "t", SESSION_COOKIE = null; ' + jsrc + '; return depositToUser;')(...Object.values(e))('u', 10, '', 5); };
  const js = [await jdep('<html>'), await jdep({}), await jdep(new Error('timeout of 20000ms exceeded')), await jdep({ error: 'saldo insuficiente' }), await jdep(null, true), await jdep({ success: true })];
  t('JUGAYGANA vieja: HTML, respuesta vacía y corte ⇒ sin confirmar; rechazo con motivo o sin sesión ⇒ no salió', js.map((x) => !!x.notConfirmed).join() === 'true,true,true,false,false,false' && js.slice(0, 5).every((x) => x.success === false && x.error) && js[5].success === true, js);

  // ── sincronización ──
  [a, b] = pair('block'); await a.load(mk('m1')); await a.F._sharedSyncTick(); b.mov.rows.push(mk('m1'), mk('m9', { coelsaCode: 'AAAAAAAAAAAAAAAAAAAAA9', matchStatus: 'needs_review', chargeError: 'AMBIGUO: verificar en la plataforma si la carga entró' }));
  await a.ledger.markCharged('a.com', ['m:hgcash:m9'], {}); await b.F._sharedSyncTick();
  t('lo pendiente que ya cargó otra app sale de la bandeja', b.m('m1').matchStatus === 'duplicate' && /ya cargada en a\.com/.test(b.m('m1').chargeError));
  t('una carga propia en duda NO se cierra sola', b.m('m9').matchStatus === 'needs_review' && b.m('m9').sharedTakenBy === 'a.com');
  t('la base común no guarda nombres en claro', shared.cs.people.rows.length > 0 && !/JUAN PEREZ/i.test(JSON.stringify(shared.cs.transfers.rows.concat(shared.cs.people.rows))));
  await a.F._sharedReceiptCheck({ imageHash: 'h1', userId: 'u1', username: 'juan1' }); await b.F._sharedReceiptCheck({ imageHash: 'h1', userId: 'u2', username: 'otro2' });
  t('el mismo comprobante en otra app ⇒ aviso', /MISMO comprobante.*a\.com/.test(b.notes.join()));

  // ── carga manual ──
  [a, b] = pair('block'); await a.load(mk('m1')); await a.F._sharedSyncTick(); b.comp.rows.push({ ...COMP, createdAt: new Date(), coelsaCode: COELSA });
  r = await b.call(D, { userId: 'u1', amount: 5000 }); t('manual sin transferencia: el COELSA del comprobante ya está en otra app ⇒ 409, se puede forzar', r.code === 409 && r.j.code === 'SHARED_TAKEN' && r.j.canForce === true && b.sent === 0, r);
  r = await b.call(D, { userId: 'u1', amount: 5000, sharedForce: true }); t('…forzada ⇒ carga', r.code === 200 && b.paid.length === 1, r);
  [a, b] = pair('block'); await a.load(mk('m1')); await a.F._sharedSyncTick(); b.mov.rows.push(mk('m1', { matchedUserId: 'u1' }), mk('viejo', { coelsaCode: null, amount: 999, matchedUserId: 'u1' }));
  r = await b.call(D, { userId: 'u1', amount: 5000 }); t('manual: la transferencia de este cliente ya la cargó otra app ⇒ 409 y queda duplicada', r.code === 409 && b.sent === 0 && b.m('m1').matchStatus === 'duplicate' && b.m('m1').sharedTakenBy === 'a.com', r);
  [a, b] = pair('block'); await a.ledger.claim('a.com', a.ledger.transferKeys(mk('m1')), {}); b.mov.rows.push(mk('m1', { matchedUserId: 'u1' }));
  r = await b.call(D, { userId: 'u1', amount: 5000 }); t('manual: tomada sin terminar ⇒ 409 y a la vista para soltarla', r.code === 409 && b.sent === 0 && b.m('m1').matchStatus === 'pending' && /^tomada \(sin terminar\)/.test(b.m('m1').chargeError), r);
  r = await b.call(D, { userId: 'u1', amount: 5000, sharedForce: true }); t('…forzada ⇒ carga pero NO consume la transferencia que tiene la otra app', b.paid.length === 1 && b.m('m1').matchStatus === 'pending', [r, b.m('m1')]);
  [a, b] = pair('block'); await a.ledger.claim('a.com', a.ledger.transferKeys(mk('m1')), {}); b.mov.rows.push(mk('m1', { matchedUserId: 'u1', matchStatus: 'needs_review', chargeError: 'AMBIGUO: verificar en la plataforma si la carga entró' })); await b.call(D, { userId: 'u1', amount: 5000 });
  t('manual: a una carga propia en duda no se le pisa el motivo', b.sent === 0 && /^AMBIGUO/.test(b.m('m1').chargeError));
  [a, b] = pair('block'); a.mov.rows.push(mk('m1', { matchedUserId: 'u1' })); await a.call(D, { userId: 'u1', amount: 5000 }); r = await b.load(mk('m1')); t('manual en una app ⇒ la automática de la otra no la paga', a.paid.length === 1 && a.m('m1').matchStatus === 'manual_charged' && b.sent === 0);
  [a, b] = pair('block'); a.mov.rows.push(mk('nueva', { matchedUserId: 'u1', createdAt: new Date() }), mk('vieja', { matchedUserId: 'u1', coelsaCode: null, createdAt: new Date(Date.now() - 3600000) })); { const f = a.plat; a.plat = async (...z) => { a.mov.rows.push(mk('recien', { matchedUserId: 'u1', coelsaCode: null, createdAt: new Date(Date.now() + 1000) })); return f(...z); }; } await a.call(D, { userId: 'u1', amount: 5000 });
  t('manual: se consume la MISMA transferencia que se reclamó, aunque haya entrado otra', a.m('nueva').matchStatus === 'manual_charged' && a.m('recien').matchStatus === 'pending' && a.m('vieja').matchStatus === 'pending');
  const man = async (plat) => { [a, b] = pair('block'); a.plat = plat; a.mov.rows.push(mk('m1', { matchedUserId: 'u1' })); r = await a.call(D, { userId: 'u1', amount: 5000 }); return shared.cs.transfers.rows.length; };
  t('manual rechazada ⇒ se suelta', (await man(async () => ({ success: false, error: 'no' }))) === 0 && r.code === 400 && a.m('m1').matchStatus === 'pending', r);
  t('manual ambigua ⇒ queda tomada', (await man(async () => ({ success: false, ambiguous: true }))) === 2 && r.code === 502);
  t('manual sin respuesta clara de la vieja ⇒ queda tomada', (await man(async () => ({ success: false, notConfirmed: true, error: 'x' }))) === 2 && r.code === 400);
  t('manual con excepción ⇒ queda tomada', (await man(async () => { throw new Error('corte'); })) === 2 && r.code === 500);
  t('manual con `platformNotSent` ⇒ se suelta', (await man(async () => { throw Object.assign(new Error('x'), { platformNotSent: true }); })) === 0 && r.code === 500);
  [a, b] = pair(); a.comp.rows.push({ ...COMP, createdAt: new Date() }); await a.call(D, { userId: 'u1', amount: 5000 }); await b.load(mk('m1'));
  t('manual sin transferencia ⇒ la otra app avisa al cargar la del mismo titular y monto', b.paid.length === 1 && /hicieron una carga A MANO/.test(b.notes.join()), b.notes);
  [a] = pair(); a.bankOff = true; a.mov.rows.push(mk('m1', { matchedUserId: 'u1' })); t('consumo manual: con los dos bancos apagados no busca (como siempre)', (await a.F._hgManualCandidate('u1', 5000)) === null && (await a.F.hgcashConsumeOnManualDeposit('u1', 'juan1', 5000)) === false);

  // ── casos de la auditoría del origen ──
  [a, b] = pair('block'); shared.collection('transfers'); const col = shared.cs.transfers, ins = col.insertOne; col.insertOne = async (d) => { await new Promise((z) => setTimeout(z, 3300)); return ins(d); };
  r = await a.ledger.claim('a.com', ['c:L1', 'm:L1'], {}); col.insertOne = ins; await new Promise((z) => setTimeout(z, 600)); t('M3: un reclamo que se inserta tarde no queda colgado', r.unavailable && col.rows.length === 0, col.rows);
  const t0 = Date.now(); r = await a.ledger.claim('a.com', ['c:L2'], {}); t('N5: tras una espera agotada hay pausa: la carga siguiente no demora', r.unavailable && Date.now() - t0 < 200);
  [a, b] = pair('block'); for (let z = 0; z < 450; z++) a.mov.rows.push(mk('h' + z, { matchStatus: 'auto_charged', sharedSync: 'ok', fromName: 'PERSONA NUMERO ' + z, createdAt: new Date(Date.now() - 90 * 86400000 + z) })); await a.F._sharedSyncTick();
  t('H5: el historial se lee entero, de a tandas', a.cfg.sharedledgerpeople.done === true && shared.cs.people.rows.length === 450, shared.cs.people.rows.length);
  [a, b] = pair('block'); a.plat = async () => ({ success: false, error: 'no' }); shared.collection('transfers'); const del = shared.cs.transfers.deleteMany; shared.cs.transfers.deleteMany = async (q) => { await new Promise((z) => setTimeout(z, 200)); return del(q); };
  a.mov.rows.push(mk('m1', { matchedUserId: 'u1' })); await a.call(D, { userId: 'u1', amount: 5000 }); a.plat = async () => ({ success: true, data: {} }); await a.call(D, { userId: 'u1', amount: 5000 }); await new Promise((z) => setTimeout(z, 300)); await b.load(mk('m1'));
  t('N3: reintento inmediato con la base lenta ⇒ sigue registrada y la otra app no carga', a.paid.length === 1 && b.sent === 0);
  [a, b] = pair(); await a.ledger.claim('a.com', a.ledger.transferKeys(mk('m1')), {}); await b.load(mk('m1')); await b.F._sharedSyncTick();
  t('M6: la carga hecha queda a nombre de quien la cargó, con alerta', shared.cs.transfers.rows.every((x) => x.app === 'b.com' && x.state === 'charged') && b.m('m1').sharedSync === 'conflict');
  // La base LOCAL no contesta: la llave y el modo valen lo último conocido.
  [a] = pair('block'); await a.F._sharedMode(); a.cfgDown = true; a.ff.invalidate(); t('base local caída: "frenar" no baja a "aviso" ni a "apagado"', (await a.F._sharedMode()) === 'block');
  a.cfgDown = false; a.ff.invalidate(); a.cfg.features = { sharedLedger: false }; t('…y al volver, apagada es apagada', (await a.F._sharedMode()) === 'off');
  a.cfgDown = true; a.ff.invalidate(); t('…una llave apagada no se prende por un corte', (await a.F._sharedMode()) === 'off');
  [a] = pair(); a.cfg.sharedledgerpeople = { done: true }; await a.onFlags({ changed: ['sharedLedger'], after: { sharedLedger: true } }); t('B2: al volver a prenderla relee el historial', !a.cfg.sharedledgerpeople.done);
  shared.collection('apps').rows.push({ _id: 'vieja.com', at: new Date(0) }, { _id: 'viva.com', at: new Date() }); t('solo se saca una app sin señal', (await a.ledger.removeApp('viva.com')).removed === 0 && (await a.ledger.removeApp('vieja.com')).removed === 1);

  // ── #137b (auditoría de esta réplica). C1–C8 = puntos de la auditoría ──
  const now = () => new Date(), CO = (n) => 'A'.repeat(20) + n;
  const two = () => [mk('m1', { matchedUserId: 'u1', coelsaCode: CO(1), createdAt: now() }), mk('m2', { matchedUserId: 'u1', coelsaCode: CO(2), createdAt: new Date(Date.now() - 60000) })];
  const taken = (w, m) => w.ledger.claim('a.com', w.ledger.transferKeys(m), {}), charged = (w, m) => w.ledger.markCharged('a.com', w.ledger.transferKeys(m), {});
  const rowsOf = (n) => ((shared.cs.transfers || {}).rows || []).filter((x) => x.app === n);
  [a, b] = pair('block'); await taken(a, two()[0]); b.mov.rows.push(...two()); r = await b.call(D, { userId: 'u1', amount: 5000, sharedForce: true });
  t('C1 forzada con otra transferencia igual LIBRE ⇒ usa la segunda y la reclama', b.paid.length === 1 && b.m('m1').matchStatus === 'pending' && b.m('m2').matchStatus === 'manual_charged' && rowsOf('b.com').length === 2, b.mov.rows);
  [a, b] = pair('block'); for (const m of two()) await charged(a, m); b.mov.rows.push(...two()); await b.call(D, { userId: 'u1', amount: 5000, sharedForce: true });
  t('C1 forzada con las DOS en otra app ⇒ no consume ninguna y deja nota de las dos', b.paid.length === 1 && ['m1', 'm2'].every((x) => b.m(x).matchStatus === 'duplicate') && b.notes.filter((n) => /YA SE CARGÓ/.test(n)).length === 2, b.mov.rows);
  const rc = (o) => ({ ...COMP, createdAt: now(), coelsaCode: COELSA, ...o });
  [a, b] = pair('block'); a.comp.rows.push(rc()); await a.call(D, { userId: 'u1', amount: 5000 }); r = await b.load(mk('m1'));
  t('C2 a mano ANTES del aviso del banco ⇒ la otra app ya no la carga', a.paid.length === 1 && b.sent === 0 && r.reason === 'shared_taken', [a.notes, r]);
  r = await a.load(mk('m1')); t('C2 …y en la misma app el registro no la frena', !r || r.reason !== 'shared_taken', r);
  for (const [n, rows, body] of [['forzada ("es otra")', [rc()], { sharedForce: true }], ['con dos comprobantes iguales', [rc(), rc({ id: 'c2', coelsaCode: CO(7) })], {}], ['con el monto sin leer', [rc({ amount: null })], {}]]) {
    [a] = pair('block'); a.comp.rows.push(...rows); await a.call(D, { userId: 'u1', amount: 5000, ...body }); t('C2 ' + n + ' ⇒ no anota nada', a.paid.length === 1 && !rowsOf('a.com').length); }
  [a, b] = pair(); await charged(a, mk('m1')); b.comp.rows.push(rc()); await b.call(D, { userId: 'u1', amount: 5000 }); t('C2 si ya figura cargada en otra app ⇒ alerta de carga doble', b.paid.length === 1 && /POSIBLE CARGA DOBLE/.test(b.notes.join()), b.notes);
  const sh = (o) => mk('m1', { matchedUserId: 'u1', matchStatus: 'shadow_matched', createdAt: now(), ...o });
  [a, b] = pair('block'); a.mov.rows.push(sh()); await a.call(D, { userId: 'u1', amount: 5000 }); r = await b.load(mk('m1')); t('C3 banco en sombra: la carga a mano la reclama y la consume', a.m('m1').matchStatus === 'manual_charged' && r.reason === 'shared_taken' && b.sent === 0, a.mov.rows);
  [a] = pair('block'); a.mov.rows.push(sh({ createdAt: new Date(Date.now() - 25 * 3600000) })); await a.call(D, { userId: 'u1', amount: 5000 }); t('C3 …de hace más de 24 h no', a.m('m1').matchStatus === 'shadow_matched');
  [a] = pair('block'); a.cfg.features.sharedLedger = false; a.mov.rows.push(sh()); await a.call(D, { userId: 'u1', amount: 5000 }); t('C3 …con el registro apagado, como siempre (no la toca)', a.paid.length === 1 && a.m('m1').matchStatus === 'shadow_matched');
  [a] = pair('block'); for (let z = 0; z < 250; z++) a.mov.rows.push(mk('v' + z, { coelsaCode: null, matchStatus: 'auto_charged', chargedAt: new Date(Date.now() - 7200000) })); a.mov.rows.push(mk('nueva', { coelsaCode: null, matchStatus: 'auto_charged', chargedAt: now() })); await a.F._sharedSyncTick();
  t('C4 con atraso se anota primero lo más nuevo', a.m('nueva').sharedSync === 'ok');
  // C5: mientras la plataforma contesta la carga a mano, la automática de la misma app toma la transferencia.
  for (const [n, fin] of [['rechazo', () => ({ success: false, error: 'no' })], ['excepción antes de enviar', () => { throw Object.assign(new Error('x'), { platformNotSent: true }); }]]) for (const busy of [true, false]) {
    [a, b] = pair('block'); a.mov.rows.push(mk('m1', { matchedUserId: 'u1' })); a.plat = async () => { if (busy) a.m('m1').matchStatus = 'claiming'; return fin(); }; await a.call(D, { userId: 'u1', amount: 5000 });
    t(`C5 ${n}: ${busy ? 'si la tomó la automática de acá, el reclamo queda' : 'si sigue igual, se suelta'}`, rowsOf('a.com').length === (busy ? 2 : 0)); }
  const try1 = { matchedUserId: 'u1', chargeAttempts: 1, chargeError: 'timeout' };
  [a, b] = pair('block'); await charged(a, mk('m1')); b.mov.rows.push(mk('m1', try1)); await b.F._sharedSyncTick(); await b.F._sharedSyncTick();
  t('C6 ciclo: con un intento propio sin resolver no la cierra y avisa UNA vez', b.m('m1').matchStatus === 'pending' && b.m('m1').sharedTakenBy === 'a.com' && b.notes.filter((n) => /POSIBLE CARGA DOBLE/.test(n)).length === 1, [b.m('m1'), b.notes]);
  r = await b.call(D, { userId: 'u1', amount: 5000 }); t('C6 a mano ⇒ 409 que lo dice, sin cerrarla', r.code === 409 && /SIN CONFIRMAR/.test(r.j.error) && b.m('m1').matchStatus === 'pending', r);
  await b.call(D, { userId: 'u1', amount: 5000, sharedForce: true }); t('C6 forzada ⇒ se cierra conservando la duda', b.paid.length === 1 && b.m('m1').matchStatus === 'duplicate' && /SIN CONFIRMAR/.test(b.m('m1').chargeError), b.m('m1'));
  r = await b.call(D, { userId: 'u1', amount: 5000 }); t('C6 …y no repite el 409', r.code === 200, r);
  [a, b] = pair('block'); await charged(a, mk('m1')); r = await b.load(mk('m1', try1)); t('C6 automática: no la cierra como duplicada, a revisión y con aviso', r.reason === 'shared_taken' && b.sent === 0 && b.m('m1').matchStatus === 'needs_review' && /SIN CONFIRMAR/.test(b.m('m1').chargeError) && /POSIBLE CARGA DOBLE/.test(b.notes.join()), b.m('m1'));
  for (const [n, pl] of [['ambigua', async () => ({ success: false, ambiguous: true })], ['con excepción', async () => { throw new Error('corte'); }]]) {
    [a, b] = pair('block'); b.mov.rows.push(mk('m1', { matchedUserId: 'u1' })); b.plat = pl; sharedDown = true; await b.call(D, { userId: 'u1', amount: 5000 }); sharedDown = false; const x = b.m('m1').chargeError; b.ledger._reset(async () => shared); await charged(a, mk('m1')); await b.F._sharedSyncTick();
    t('C7 a mano ' + n + ' con la base común caída ⇒ queda anotada y el ciclo la respeta', /^SIN CONFIRMAR: verificar en la plataforma/.test(x) && b.m('m1').matchStatus === 'pending' && b.m('m1').sharedTakenBy === 'a.com', [x, b.m('m1')]); }
  [a] = pair('block'); a.cfg.features.sharedLedger = false; a.mov.rows.push(mk('m1', { matchedUserId: 'u1' })); a.plat = async () => ({ success: false, ambiguous: true }); await a.call(D, { userId: 'u1', amount: 5000 }); t('C7 …apagado no anota nada', a.m('m1').chargeError === undefined);
  [a] = pair('block'); a.mov.rows.push(mk('m1', { matchedUserId: 'u1', chargeError: 'tomada (sin terminar) en a.com' }), mk('m2', { coelsaCode: null, amount: 70, matchedUserId: 'u1', chargeError: 'tomada (sin terminar) en a.com · SIN CONFIRMAR: x' })); await a.call(D, { userId: 'u1', amount: 5000 }); await a.call(D, { userId: 'u1', amount: 70 });
  t('C8 una carga a mano correcta limpia "tomada (sin terminar)" y conserva la duda propia', a.m('m1').matchStatus === 'manual_charged' && a.m('m1').chargeError === null && /^SIN CONFIRMAR/.test(a.m('m2').chargeError), a.mov.rows);
  { const [x] = pair('block'); x.comp.rows.push(rc(), rc({ id: 'c2' })); await x.call(D, { userId: 'u1', amount: 5000 }); await new Promise((z) => setTimeout(z, 30));
    t('el MISMO comprobante dos veces cuenta como uno y se anota', x.paid.length === 1 && shared.cs.transfers.rows.length === 1 && shared.cs.transfers.rows[0].state === 'charged', shared.cs.transfers);
    const [y] = pair('block'); y.mov.rows.push(mk('m1', { matchedUserId: 'u1' })); await y.ledger.claim('a.com', y.ledger.transferKeys(mk('m1')), {}); shared.cs.transfers.rows.forEach((z) => { z.at = new Date(0); }); const q = await y.call('POST /api/admin/shared-ledger/release', { movementId: 'm1' });
    t('"Soltar" no borra un reclamo de esta misma app', q.j.released === 0 && shared.cs.transfers.rows.length === 2, q); }
  const REL = 'POST /api/admin/shared-ledger/release', tk = () => mk('m1', { matchedUserId: 'u1', chargeError: 'tomada (sin terminar) en a.com' });
  [a, b] = pair('block'); b.mov.rows.push(tk()); r = await b.call(REL, { movementId: 'm1' }); t('C8 Soltar sin reclamo ⇒ limpia el texto y lo dice', r.j.released === 0 && r.j.free === true && b.m('m1').chargeError === null, r);
  [a, b] = pair('block'); await taken(a, mk('m1')); b.mov.rows.push(tk()); r = await b.call(REL, { movementId: 'm1' }); t('C8 Soltar uno reciente ⇒ ni lo suelta ni limpia', r.j.free === false && !r.j.charged && /^tomada/.test(b.m('m1').chargeError), r);
  await charged(a, mk('m1')); r = await b.call(REL, { movementId: 'm1' }); t('C8 Soltar uno ya cargado ⇒ lo dice', r.j.free === false && r.j.charged === true, r);
  // VIPCARGAS: qué es un rechazo seguro (jugaygana.io) y lectura directa de la llave.
  for (const [res, left] of [[{ code: 'http_403', httpStatus: 403 }, 2], [{ code: 'http_404', httpStatus: 404 }, 2], [{ code: 'forbidden', httpStatus: 403 }, 2], [{ code: 'x', httpStatus: 409 }, 2], [{ code: 'http_422', httpStatus: 422 }, 0], [{ code: 'player_not_found', httpStatus: 404 }, 0], [{ code: 'migrating' }, 0]]) {
    const pl = async () => ({ success: false, error: 'x', ...res }); [a] = pair('block'); a.plat = pl; await a.load(mk('m1')); const n1 = rowsOf('a.com').length; const n2 = await man(pl);
    t(`rechazo ${res.code}/${res.httpStatus || '-'} ⇒ ${left ? 'el reclamo queda' : 'se suelta'} (automática y a mano)`, n1 === left && n2 === left, [n1, n2]); }
  [a] = pair('block'); a.cfgDown = true; const m0 = await a.F._sharedMode(); a.cfgDown = false; t('primera lectura tras arrancar fallida ⇒ la siguiente ya lee bien (no 30 s apagado)', m0 === 'off' && (await a.F._sharedMode()) === 'block');

  // ── panel ──
  [a] = pair(); const R = Object.keys(a.routes).filter((k) => /shared-ledger/.test(k));
  let only = R.length === 5; for (const k of R) for (const role of ['depositor', 'withdrawer', 'publisher_admin', 'comunidad', 'rol_nuevo']) if ((await a.call(k, { mode: 'block' }, role)).code !== 403) only = false;
  t('las 5 rutas: solo el admin general', only, R);
  t('de fábrica: apagada y en Bancos', a.ff.DEFAULTS.sharedLedger === false && a.ff.BANK_KEYS.includes('sharedLedger') && !!a.ff.LABELS.sharedLedger);
  a.cfg.features = {}; a.ff.invalidate(); r = await a.call('GET /api/admin/shared-ledger'); t('apagada ⇒ 404 FEATURE_OFF (la tarjeta no aparece)', r.code === 404 && r.j.code === 'FEATURE_OFF');
  [a] = pair(); r = await a.call('POST /api/admin/shared-ledger', { mode: 'block' }); t('pasa a FRENAR con conexión', r.code === 200 && a.cfg.sharedLedger.mode === 'block' && (await a.F._sharedMode()) === 'block');
  [a] = pair(); sharedDown = true; r = await a.call('POST /api/admin/shared-ledger', { mode: 'block' }); t('no deja pasar a FRENAR sin conexión', r.code === 400 && !/CLAVE/.test(r.j.error)); sharedDown = false;
  [a, b] = pair('block'); await a.ledger.claim('a.com', a.ledger.transferKeys(mk('m1')), {}); await b.load(mk('m1')); shared.cs.transfers.rows.forEach((x) => { x.at = new Date(Date.now() - 3600000); });
  r = await b.call('POST /api/admin/shared-ledger/release', { movementId: 'm1' }); await b.call(D, { userId: 'u1', amount: 5000 });
  t('🔓 Soltar ⇒ la automática frenada se puede cargar a mano', r.j.released === 2 && b.paid.length === 1 && b.m('m1').matchStatus === 'manual_charged', [r, b.m('m1')]);
  const adm = fs.readFileSync(path.join(root, 'public/adminprivado2026/admin.js'), 'utf8'), htm = fs.readFileSync(path.join(root, 'public/adminprivado2026/index.html'), 'utf8');
  t('panel: ids y funciones de la tarjeta existen', ['sharedLedgerHeader', 'sharedLedgerForm', 'sharedLedgerState', 'sharedLedgerMode', 'sharedLedgerSaveBtn', 'sharedLedgerEvents'].every((x) => htm.split(`id="${x}"`).length === 2) && ['loadSharedLedger', 'saveSharedLedger', 'sharedRelease', 'sharedRemoveApp'].every((x) => adm.includes(`window.${x} = ${x}`)));
  { // 👥 lista de quiénes repiten comprobante (solo lectura)
    const [x, y] = pair('block'), hoy = (u, i, c) => ({ imageHash: i, userId: u, username: u, amount: c }), rep = async (z) => { const q = await z.call('GET /api/admin/shared-ledger/repeats'); return q.j || q.body || q.json; };
    let l = await rep(x); t('lista de repetidos: vacía si no hay', l && l.total === 0, l);
    await x.F._sharedReceiptCheck(hoy('ana', 'r1', 1000)); await x.F._sharedReceiptCheck(hoy('leo', 'r3', 50)); await y.F._sharedReceiptCheck(hoy('anab', 'r1', 1000)); await x.F._sharedReceiptCheck(hoy('ana', 'r2', 500)); await y.F._sharedReceiptCheck(hoy('anab', 'r2', 500)); await y.F._sharedReceiptCheck(hoy('otro', 'r9', 9));
    await new Promise((r) => setTimeout(r, 20)); l = await rep(y); const g = l.people[0];
    t('lista de repetidos: una persona, 2 cuentas, 2 veces, $1.500; quien no repitió no aparece', l.total === 1 && g.accounts.length === 2 && g.times === 2 && g.amount === 1500 && g.cases.every((c) => c.first.username === 'ana' && c.then.username === 'anab'), l);
    const [m, n] = pair('block'), cz8 = 'JMQKYZ9QGRLPG61VNV50P3', cc = (u) => ({ ...hoy(u, 'q' + u, 1000), coelsaCode: cz8, coelsaId: cz8 }), w20 = () => new Promise((r) => setTimeout(r, 20));
    await m.ledger.receipt('c.com', ['c:' + cz8], { username: 'ana' }); await Promise.all([m.F._sharedReceiptCheck(cc('anam')), m.F._sharedReceiptCheck(cc('anam'))]); await n.F._sharedReceiptCheck(cc('anan')); await w20(); l = await rep(m);
    t('lista de repetidos: el mismo comprobante en 3 apps y leído dos veces cuenta UNO, $1.000, 2 casos', l.total === 1 && l.people[0].accounts.length === 3 && l.people[0].times === 1 && l.people[0].amount === 1000 && l.people[0].cases.length === 2 && l.people[0].cases.every((c) => c.sent), l);
    for (const [via, total] of [['manual', 1], ['devolución', 0]]) { const [k, q] = pair('block'); await k.ledger.markCharged('a.com', ['c:' + cz8], { username: 'ana', via }); await q.F._sharedReceiptCheck(cc('otro')); await w20(); l = await rep(q);
      t(`lista de repetidos: allá solo está la transferencia (${via}) ⇒ ${total ? 'no dice que lo mandaron dos veces' : 'no aparece'}`, l.total === total && (!total || l.people[0].cases[0].sent === false), l); }
    x.flags ? (x.flags.sharedLedger = false) : (x.cfg.features.sharedLedger = false); t('lista de repetidos: apagado ⇒ 404', (await x.call('GET /api/admin/shared-ledger/repeats')).code === 404);
  }
  for (const [st, re] of [['charged', /YA SE CARGÓ en a\.com \(@ana\)/], ['claimed', /está tomada \(sin terminar\) en a\.com/]]) { // el comprobante llegó a la otra app ANTES de prender el registro: allá no quedó anotado, la transferencia sí
    const [x, y] = pair('block'), cz9 = 'D4RO172VPXOW8MKD2KJ3QE'; if (st === 'charged') await x.ledger.markCharged('a.com', ['c:' + cz9], { username: 'ana' }); else await x.ledger.claim('a.com', ['c:' + cz9], { username: 'ana' });
    await y.F._sharedReceiptCheck({ imageHash: 'zz', coelsaCode: cz9, userId: 'u2', username: 'otro2', amount: 7700 }); t(`comprobante de una transferencia que otra app tiene (${st}) ⇒ avisa al llegar`, y.notes.filter((n) => re.test(n)).length === 1 && y.notes.length === 1, y.notes); }
  console.log(`\n${ok} OK, ${fail} fallas`); process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
