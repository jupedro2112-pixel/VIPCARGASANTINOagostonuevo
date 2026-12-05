/**
 * #129i — Datos IA calculaba el día ANTERIOR al pedido: el panel manda 'YYYY-MM-DD' y `new Date('YYYY-MM-DD')` es medianoche UTC
 * = 21:00 del día anterior en Argentina (análisis de un día, comparativa, "Cierre de ayer", base del panorama).
 *
 * Test en frío (sin DB ni red): las rutas REALES de server.js (recortadas) + el servicio REAL (`analyze` / `dailyRetained`, sin
 * dobles) sobre una base en memoria (`scripts/_mini-mongo.js`). Las fechas se mandan como las manda el panel y los montos se
 * comparan contra la cuenta hecha a mano (comentarios), con los bordes 23:30 y 00:10 hora argentina.
 * Uso: node scripts/test-datos-ia-day.js
 */
const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
const srv = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
const S = require(path.join(root, 'src', 'services', 'datosIaService'));
const MM = require('./_mini-mongo');
let ok = 0, bad = 0;
const t = (name, cond) => { if (cond) ok++; else { bad++; console.log('✗ ' + name); } };
const between = (a, b) => { const i = srv.indexOf(a); if (i < 0) return ''; const j = srv.indexOf(b, i + a.length); return j > i ? srv.slice(i, j) : ''; };
const mkRes = () => ({ code: 200, body: null, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } });

(async () => {
  const at = (key, hhmm) => new Date(key + 'T' + hhmm + ':00.000-03:00'); // hora ARGENTINA
  const D = '2026-11-10', PREV = '2026-11-09', NEXT = '2026-11-11';
  let n = 0;
  const tx = (u, type, amount, when, extra) => Object.assign({ id: 'tx' + (++n), userId: 'u-' + u, username: u, type, amount, status: 'completed', timestamp: when, metadata: null }, extra || {});
  const TX = [
    tx('nico', 'deposit', 10000, at(D, '23:30')),          // 23:30 ART del día D (en UTC ya es D+1): ES del día D
    tx('nico', 'deposit', 5000, at(NEXT, '10:00')),
    tx('olga', 'deposit', 20000, at('2026-11-01', '12:00')), // cliente de antes
    tx('olga', 'deposit', 7000, at(D, '00:10')),           // 00:10 ART del día D: ES del día D
    tx('olga', 'deposit', 600, at(PREV, '23:59')),         // 23:59 del día anterior: NO es del día D
    tx('olga', 'withdrawal', 3000, at(D, '15:00')),
    tx('olga', 'deposit', 999, at(D, '12:00'), { status: 'failed' }),
    tx('gina', 'deposit', 10000, at(D, '09:00'))
  ];
  const users = ['nico', 'olga', 'gina'].map((u) => ({ id: 'u-' + u, username: u, role: 'user', createdAt: at('2026-10-01', '12:00') }));
  const models = () => ({ Transaction: MM.collection('transactions', TX), User: MM.collection('users', users), RefundClaim: MM.collection('refundclaims', []), DailyRouletteSpin: MM.collection('spins', []), Message: MM.collection('messages', []), AppSession: MM.collection('appsessions', []), BankMovement: MM.collection('bankmovements', []), PendingPayout: MM.collection('pendingpayouts', []) });

  // ---- helper
  t('parseDay: YYYY-MM-DD = mediodía argentino de ese día', S.parseDay('2026-12-02').toISOString() === '2026-12-02T15:00:00.000Z');
  t('dateKeyART: un YYYY-MM-DD se devuelve tal cual; un instante se pasa a hora argentina', S.dateKeyART('2026-12-02') === '2026-12-02' && S.dateKeyART(new Date('2026-12-02T02:30:00Z')) === '2026-12-01' && S.dateKeyART(new Date('2026-12-02T03:00:00Z')) === '2026-12-02');
  t('el error de antes, tal cual: new Date("2026-12-02") cae en el día 1 argentino', S.dateKeyART(new Date('2026-12-02')) === '2026-12-01' && S.dateKeyART(S.parseDay('2026-12-02')) === '2026-12-02');
  t('parseDay: con hora se respeta; lo que no es texto ni número = inválida', S.dateKeyART(S.parseDay('2026-12-02T23:50:00-03:00')) === '2026-12-02' && isNaN(S.parseDay({ $gt: '' })) && isNaN(S.parseDay('')) && isNaN(S.parseDay(null)));

  // ---- rutas REALES recortadas de server.js
  const A = between("const _diaDay = (v) => datosIa.parseDay(v);", "app.get('/api/admin/datos-ia/spend'");
  const Dy = between("app.get('/api/admin/datos-ia/daily'", '// #461: historial de cálculos');
  const C = between("app.post('/api/admin/datos-ia/compare'", '// #468: GASTO TOTAL');
  t('server: bloques de análisis, comparativa y cierre encontrados', A.length > 800 && Dy.length > 400 && C.length > 300);
  t('server: ninguna fecha de afuera pasa por new Date(...) directo', !/new Date\((q\.|b\.|st\.since)/.test(A + Dy + C + between("app.get('/api/admin/datos-ia/projection'", "app.get('/api/admin/datos-ia/daily'")) && (srv.match(/_diaDay\(/g) || []).length === 6);
  const routes = {}; const app = { get: (p, h) => { routes['GET ' + p] = h; }, post: (p, h) => { routes['POST ' + p] = h; } };
  const cfg = { otherPageStats: [{ id: 'o1', label: 'Otra', from: D, to: D, firstDeposits: 5 }] };
  // eslint-disable-next-line no-new-func
  new Function('app', 'datosIa', '_datosIaModels', '_diaSpendByDay', '_diaPromoConfig', '_diaMoneyOpts', '_diaSnapshot', 'logger', 'getConfig', 'Transaction',
    A + '\n' + C + '\n' + Dy)(app, S, models, async () => ({ byDay: {}, total: 0 }), async () => null, () => ({ cur: 'ars', usdRate: 0 }), async () => 'snap', { info() {}, error() {}, warn() {} }, async (k, d) => (k in cfg ? cfg[k] : d), models().Transaction);
  const call = async (key, req) => { const res = mkRes(); await routes[key](Object.assign({ query: {}, body: {}, user: { username: 'jefe' } }, req), res); return res; };

  let r = await call('GET /api/admin/datos-ia/analysis', { query: { from: D, to: D, granularity: 'day', nosave: '1' } });
  let T = (r.body && r.body.totals) || {};
  t('análisis de UN día pedido como lo manda el panel: responde ESE día (antes: el anterior)', r.code === 200 && r.body.from === D && r.body.to === D && T.dias === 1);
  // cargas del día D: nico 10.000 (23:30) + olga 7.000 (00:10) + gina 10.000 = 27.000 en 3 cargas (afuera: 600 de ayer 23:59, la fallida, la de mañana)
  t('cargas del día = 3 por $27.000 (23:30 y 00:10 adentro; 23:59 de ayer afuera)', T.cargas === 3 && T.montoCargas === 27000);
  t('retiros del día = 1 por $3.000 · netwin 24.000 · primeras cargas 2 (nico y gina)', T.retiros === 1 && T.montoRetiros === 3000 && T.netwin === 24000 && T.primerasCargas === 2);
  r = await call('GET /api/admin/datos-ia/analysis', { query: { from: PREV, to: PREV, nosave: '1' } });
  t('el día anterior tiene SOLO lo suyo ($600)', r.body.from === PREV && r.body.totals.montoCargas === 600 && r.body.totals.cargas === 1);
  r = await call('GET /api/admin/datos-ia/analysis', { query: { from: PREV, to: NEXT, nosave: '1' } });
  t('rango de 3 días: from/to exactos y 32.600', r.body.from === PREV && r.body.to === NEXT && r.body.totals.montoCargas === 32600);
  r = await call('GET /api/admin/datos-ia/analysis', { query: { from: { $gt: '' }, to: D } });
  t('una fecha que no es texto: 400', r.code === 400);
  r = await call('GET /api/admin/datos-ia/daily', { query: { day: D, nosave: '1' } });
  // retenidos del día D: olga (7.000 − 3.000 = 4.000 de venta). Nuevos: nico y gina (20.000)
  t('"Cierre" de un día elegido: ESE día (antes: el anterior)', r.code === 200 && r.body.dia === D && r.body.hoy.dia === D);
  t('cierre del día: 1 retenido con venta 4.000 y 2 nuevos por 20.000', r.body.hoy.retenidos === 1 && r.body.hoy.ventaRetenidos === 4000 && r.body.hoy.nuevos === 2 && r.body.hoy.depositosNuevos === 20000);
  r = await call('GET /api/admin/datos-ia/daily', { query: { nosave: '1' } });
  t('cierre sin fecha = AYER en Argentina', r.body.dia === S.dateKeyART(new Date(Date.now() - 86400000)));
  r = await call('GET /api/admin/datos-ia/daily', { query: { day: 'cualquiera' } });
  t('cierre con una fecha inválida: 400 (antes: 500)', r.code === 400);
  r = await call('POST /api/admin/datos-ia/compare', { body: { otherId: 'o1' } });
  t('comparativa con las fechas de la entrada guardada: ESE día', r.code === 200 && r.body.ours.from === D && r.body.ours.to === D && r.body.ours.totals.montoCargas === 27000);
  r = await call('POST /api/admin/datos-ia/compare', { body: { otherId: 'o1', day: NEXT } });
  t('comparativa de un día elegido: ese día', r.body.ours.from === NEXT && r.body.ours.totals.montoCargas === 5000);

  console.log(bad ? `❌ DATOS IA (día): ${bad} con error (${ok} OK)` : `DATOS IA — DÍA ARGENTINO (#129i) OK · ${ok} verificaciones`);
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error('❌', e); process.exit(1); });
