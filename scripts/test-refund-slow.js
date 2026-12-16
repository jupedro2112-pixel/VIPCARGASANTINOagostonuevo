#!/usr/bin/env node
/**
 * test-refund-slow.js — #133 REEMBOLSO-LENTO (réplica #278 de BUFFALOGIROX): la pantalla de reembolsos muestra la última lectura
 * buena si la plataforma tarda (no $0) y el reclamo (que paga) NUNCA usa esa lectura vieja; al cobrar, UN intento acotado.
 * Cubre las dos plataformas: jugaygana.io (giroxService.getPlayerStats) y la JUGAYGANA vieja (plat.getUserNetwinForDateRange).
 * Corre sin node_modules (axios / uuid / logger / modelos simulados). Uso: node scripts/test-refund-slow.js
 */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const Module = require('module');

process.env.GIROX_API_URL = 'https://partner.example.test';
process.env.GIROX_API_KEY = 'master-key-test';
process.env.GIROX_STATS_CACHE_MS = '1'; // que el cache corto no tape la prueba

let ok = 0, bad = 0;
async function t(name, fn) {
  try { await fn(); ok++; console.log('✓ ' + name); } catch (e) { bad++; console.log('✗ ' + name + ' — ' + e.message); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const silent = { info() {}, warn() {}, error() {}, debug() {} };
const origLoad = Module._load, origResolve = Module._resolveFilename;
const from = new Date('2026-11-01T03:00:00Z'), to = new Date('2026-12-01T02:59:59Z');

// ====================================================================================================
// PARTE 1 — giroxService real con axios simulado
// ====================================================================================================
let mode = 'ok';
const calls = [];
function fakeAxios(cfg) {
  calls.push(cfg);
  if (mode === 'timeout') {
    const e = new Error('timeout of ' + cfg.timeout + 'ms exceeded'); e.code = 'ECONNABORTED';
    return Promise.reject(e);
  }
  return Promise.resolve({ status: 200, data: {
    player: { id: 7, username: 'grande1' }, from: 'x', to: 'y',
    totals: { wagered: 900000, netwin: 120000, payout: 780000, bets_count: 5000 },
    categories: { casino: { wagered: 900000, netwin: 120000, payout: 780000, bets_count: 5000 } },
    bonus: { granted: 0, still_locked: 0 }
  } });
}
Module._load = function (request) {
  if (request === 'axios') return fakeAxios;
  if (request === 'uuid') return { v4: () => 'uuid-test' };
  if (/utils\/logger$/.test(request)) return silent;
  return origLoad.apply(this, arguments);
};
const girox = require('../src/services/giroxService');
Module._load = origLoad;

// ====================================================================================================
// PARTE 2 — la fachada real (platform.js) con la vieja / jugaygana.io / base simuladas
// ====================================================================================================
function q(val) { const o = { select: () => o, lean: () => o, sort: () => o, limit: () => o, then: (a, b) => Promise.resolve(val).then(a, b), catch: (b) => Promise.resolve(val).catch(b) }; return o; }
const users = [];
const User = { findOne: (f) => q(users.find((u) => (f.username && u.username === f.username) || (f.usernameLower && u.username.toLowerCase() === f.usernameLower)) || null), find: () => q([]), updateOne: () => q({ matchedCount: 0 }), countDocuments: async () => 0, aggregate: async () => [] };
const emptyModel = { findOne: () => q(null), find: () => q([]), updateOne: () => q({ matchedCount: 0 }), findOneAndUpdate: () => q(null), countDocuments: async () => 0, aggregate: async () => [] };
let oldMode = 'ok';
const oldCalls = [];
const rrs = {
  getUserNetwinForDateRange: async (u, jgId, f, tt, label, opts) => {
    oldCalls.push({ u, jgId, label, opts });
    if (oldMode === 'timeout') return { success: false, error: 'timeout of 30000ms exceeded', totalGgr: 0 };
    return { success: true, totalGgr: 50000, totalBets: 400000, totalWins: 350000, totalsFound: true };
  }
};
const giroxCalls = [];
let giroxMode = 'ok';
const giroxStub = {
  setKeyResolver() {}, isEnabled: () => true, errToString: (e) => String(e || ''),
  getPlayerStats: async (u, f, tt, label, opts) => {
    giroxCalls.push({ u, label, opts });
    if (giroxMode === 'timeout') return { success: false, error: 'timeout', code: 'timeout' };
    return { success: true, netwin: 30000, casinoNetwin: 30000, wagered: 100000, payout: 70000 };
  }
};
const stubs = {
  uuid: { v4: () => 'u' + Math.random().toString(36).slice(2) },
  [path.resolve(__dirname, '../src/utils/logger.js')]: silent,
  [path.resolve(__dirname, '../jugaygana.js')]: { errToString: (e) => (typeof e === 'string' ? e : JSON.stringify(e || '')) },
  [path.resolve(__dirname, '../jugaygana-movements.js')]: {},
  [path.resolve(__dirname, '../src/services/jugayganaService.js')]: {},
  [path.resolve(__dirname, '../src/services/referralRevenueService.js')]: rrs,
  [path.resolve(__dirname, '../src/services/giroxService.js')]: giroxStub,
  [path.resolve(__dirname, '../src/models/User.js')]: User,
  [path.resolve(__dirname, '../src/models/Config.js')]: emptyModel,
  [path.resolve(__dirname, '../src/models/PlatformMigration.js')]: emptyModel
};
Module._load = function (request, parent, ...rest) {
  if (stubs[request]) return stubs[request];
  let resolved = null; try { resolved = origResolve.call(Module, request, parent, ...rest); } catch (_) {}
  if (resolved && stubs[resolved]) return stubs[resolved];
  return origLoad.call(Module, request, parent, ...rest);
};
const plat = require('../src/services/platform');
Module._load = origLoad;

users.push({ username: 'viejo1', platform: 'jugaygana', jugayganaUserId: 11 });
users.push({ username: 'viejo2', platform: 'jugaygana', jugayganaUserId: 12 });
users.push({ username: 'mudado1', platform: 'partner', jugayganaUserId: 13, platformMigratedAt: new Date('2026-11-15T00:00:00Z') });
const CLAIM = { fresh: true, retryable: false, timeoutMs: 35000, maxQueueWaitMs: 5000 };

(async () => {
  // ----------------------------- jugaygana.io (giroxService) -----------------------------
  await t('girox: lectura buena se devuelve normal (sin `stale`)', async () => {
    mode = 'ok';
    const r = await girox.getPlayerStats('grande1', from, to, 'refund-monthly', { staleOk: true });
    assert.strictEqual(r.success, true); assert.ok(!r.stale); assert.strictEqual(r.casinoNetwin, 120000);
  });
  await sleep(5);
  await t('girox: pantalla con lectura guardada contesta AL INSTANTE, sin llamar a la plataforma', async () => {
    mode = 'timeout'; calls.length = 0;
    const t0 = Date.now();
    const r = await girox.getPlayerStats('grande1', from, to, 'refund-monthly', { staleOk: true });
    assert.strictEqual(r.success, true); assert.strictEqual(r.casinoNetwin, 120000);
    assert.strictEqual(calls.length, 0, 'no llamó'); assert.ok(Date.now() - t0 < 1000);
  });
  await t('girox: pantalla SIN lectura guardada → UNA lectura larga de fondo (50 s, sin reintentos); dos aperturas no duplican', async () => {
    mode = 'timeout'; calls.length = 0;
    const [r1, r2] = await Promise.all([
      girox.getPlayerStats('nuevo5', from, to, 'refund-monthly', { staleOk: true }),
      girox.getPlayerStats('nuevo5', from, to, 'refund-monthly', { staleOk: true })
    ]);
    assert.strictEqual(r1.success, false); assert.strictEqual(r2.success, false);
    assert.strictEqual(calls.length, 1, 'una sola lectura'); assert.strictEqual(calls[0].timeout, 50000);
  });
  await t('girox: la lectura larga que termina deja el valor para la próxima apertura', async () => {
    mode = 'ok'; calls.length = 0;
    const r1 = await girox.getPlayerStats('nuevo6', from, to, 'refund-monthly', { staleOk: true });
    assert.strictEqual(r1.success, true);
    mode = 'timeout'; calls.length = 0;
    const r2 = await girox.getPlayerStats('nuevo6', from, to, 'refund-monthly', { staleOk: true });
    assert.strictEqual(r2.success, true); assert.strictEqual(calls.length, 0);
  });
  await t('girox: reclamo con cola corta + timeout propio llega a la llamada', async () => {
    mode = 'ok'; calls.length = 0;
    const r = await girox.getPlayerStats('grande1', from, to, 'refund-monthly', CLAIM);
    assert.strictEqual(r.success, true); assert.strictEqual(calls[0].timeout, 35000);
  });
  await t('girox: reclamo con retryable:false → UN solo intento', async () => {
    mode = 'timeout'; calls.length = 0;
    const r = await girox.getPlayerStats('grande1', from, to, 'refund-monthly', CLAIM);
    assert.strictEqual(r.success, false); assert.strictEqual(calls.length, 1); assert.strictEqual(calls[0].timeout, 35000);
  });
  await t('girox: se corta + fresh (aunque venga staleOk) → NUNCA la lectura vieja', async () => {
    mode = 'timeout';
    const r = await girox.getPlayerStats('grande1', from, to, 'refund-monthly', { fresh: true, staleOk: true, retryable: false });
    assert.strictEqual(r.success, false);
  });
  await t('girox: sin opts → la espera de siempre', async () => {
    mode = 'ok'; calls.length = 0;
    await girox.getPlayerStats('grande1', from, to, 'refund-monthly', { fresh: true });
    assert.strictEqual(calls[0].timeout, Number(process.env.GIROX_TIMEOUT_MS || 20000));
  });

  // ----------------------------- JUGAYGANA vieja (fachada) -----------------------------
  await t('vieja: pantalla, primera vez → lee (espera larga de fondo 50 s) y guarda', async () => {
    oldMode = 'ok'; oldCalls.length = 0;
    const r = await plat.getUserNetwinForDateRange('viejo1', 11, from, to, 'refund-monthly', { staleOk: true });
    assert.strictEqual(r.success, true); assert.strictEqual(r.totalGgr, 50000);
    assert.strictEqual(oldCalls.length, 1); assert.strictEqual(oldCalls[0].opts.timeoutMs, 50000);
  });
  await t('vieja: pantalla con lectura guardada → al instante, sin llamar (aunque la vieja esté caída)', async () => {
    oldMode = 'timeout'; oldCalls.length = 0;
    const r = await plat.getUserNetwinForDateRange('viejo1', 11, from, to, 'refund-monthly', { staleOk: true });
    assert.strictEqual(r.success, true); assert.strictEqual(r.totalGgr, 50000); assert.strictEqual(oldCalls.length, 0);
  });
  await t('vieja: RECLAMO (fresh) con la vieja caída → falla, NUNCA la lectura guardada; timeout propio llega', async () => {
    oldMode = 'timeout'; oldCalls.length = 0;
    const r = await plat.getUserNetwinForDateRange('viejo1', 11, from, to, 'refund-monthly', CLAIM);
    assert.strictEqual(r.success, false); assert.strictEqual(oldCalls.length, 1); assert.strictEqual(oldCalls[0].opts.timeoutMs, 35000);
    const r2 = await plat.getUserNetwinForDateRange('viejo1', 11, from, to, 'refund-monthly', { fresh: true, staleOk: true });
    assert.strictEqual(r2.success, false, 'fresh + staleOk tampoco');
  });
  await t('vieja: sin opts (cron / referidos) → igual que siempre (sin cache, sin timeout propio)', async () => {
    oldMode = 'timeout'; oldCalls.length = 0;
    const r = await plat.getUserNetwinForDateRange('viejo1', 11, from, to, 'refund-monthly');
    assert.strictEqual(r.success, false); assert.strictEqual(oldCalls.length, 1); assert.strictEqual(oldCalls[0].opts, null);
  });
  await t('vieja: pantalla SIN lectura guardada y vieja caída → falla (no inventa) y dos aperturas leen UNA vez', async () => {
    oldMode = 'timeout'; oldCalls.length = 0;
    const [a, b] = await Promise.all([
      plat.getUserNetwinForDateRange('viejo2', 12, from, to, 'refund-monthly', { staleOk: true }),
      plat.getUserNetwinForDateRange('viejo2', 12, from, to, 'refund-monthly', { staleOk: true })
    ]);
    assert.strictEqual(a.success, false); assert.strictEqual(b.success, false); assert.strictEqual(oldCalls.length, 1);
  });

  // ----------------------------- mudado (jugaygana.io + tramo viejo) -----------------------------
  await t('mudado: pantalla → girox con { staleOk } solo; tramo viejo por la cache de la fachada', async () => {
    giroxMode = 'ok'; oldMode = 'ok'; giroxCalls.length = 0; oldCalls.length = 0;
    const r = await plat.getUserNetwinForDateRange('mudado1', 13, from, to, 'refund-monthly', { staleOk: true });
    assert.strictEqual(r.success, true); assert.strictEqual(r.totalGgr, 80000);
    assert.deepStrictEqual(giroxCalls[0].opts, { staleOk: true });
  });
  await t('mudado: RECLAMO → girox fresh + un intento + timeout + cola corta, SIN staleOk; vieja con el mismo timeout', async () => {
    giroxMode = 'ok'; oldMode = 'ok'; giroxCalls.length = 0; oldCalls.length = 0;
    const r = await plat.getUserNetwinForDateRange('mudado1', 13, from, to, 'refund-monthly', CLAIM);
    assert.strictEqual(r.success, true); assert.strictEqual(r.totalGgr, 80000);
    assert.deepStrictEqual(giroxCalls[0].opts, { fresh: true, timeoutMs: 35000, retryable: false, maxQueueWaitMs: 5000 });
    assert.strictEqual(oldCalls[0].opts.timeoutMs, 35000);
  });
  await t('mudado: RECLAMO con la vieja caída → falla entero (no se paga con la mitad de los datos)', async () => {
    oldMode = 'timeout';
    const r = await plat.getUserNetwinForDateRange('mudado1', 13, from, to, 'refund-monthly', CLAIM);
    assert.strictEqual(r.success, false); assert.ok(/JUGAYGANA/.test(r.error));
  });
  await t('mudado: sin opts → girox { fresh:true } como siempre', async () => {
    giroxMode = 'ok'; oldMode = 'ok'; giroxCalls.length = 0;
    await plat.getUserNetwinForDateRange('mudado1', 13, from, to, 'refund-monthly');
    assert.deepStrictEqual(giroxCalls[0].opts, { fresh: true });
  });

  // ----------------------------- server.js -----------------------------
  const srv = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  await t('server: la pantalla usa staleOk en las 4 lecturas', async () => {
    for (const k of ['daily', 'weekly', 'monthly', 'tier']) assert.ok(new RegExp(`'refund-${k}', \\{ staleOk: true \\}\\)`).test(srv), k);
  });
  await t('server: los reclamos (3 períodos + 2 rangos) leen con _REFUND_CLAIM_READ_OPTS y SIN staleOk', async () => {
    const n = (srv.match(/_REFUND_CLAIM_READ_OPTS\)/g) || []).length;
    assert.strictEqual(n, 3, 'períodos daily / weekly / monthly');
    assert.strictEqual((srv.match(/'refund-tier', _REFUND_CLAIM_READ_OPTS/g) || []).length, 2, 'rangos daily / weekly');
    assert.ok(/const _REFUND_CLAIM_READ_OPTS = Object\.freeze\(\{ fresh: true, retryable: false, timeoutMs: _REFUND_CLAIM_STATS_TIMEOUT_MS, maxQueueWaitMs: 5000 \}\)/.test(srv));
    assert.ok(/t >= 5000 && t <= 40000 \? t : 35000/.test(srv), 'tope 40 s, default 35 s (lectura + crédito < 60 s de nginx)');
    assert.ok(!/fresh: true[^}]*staleOk|staleOk[^}]*fresh: true/.test(srv), 'nada mezcla fresh con staleOk');
    // ningún reclamo pasa staleOk
    for (const p of ['daily', 'weekly', 'monthly']) {
      const i = srv.indexOf(`app.post('/api/refunds/claim/${p}'`);
      assert.ok(i > 0, p);
      const j = srv.indexOf('app.', i + 10);
      assert.ok(!/staleOk/.test(srv.slice(i, j)), `claim/${p} sin staleOk`);
    }
  });
  await t('server: el rango del reclamo se pide antes del período (en paralelo) y se espera después', async () => {
    for (const p of ['daily', 'weekly']) {
      const i = srv.indexOf(`app.post('/api/refunds/claim/${p}'`);
      const blk = srv.slice(i, srv.indexOf('app.', i + 10));
      const a = blk.indexOf('const _tierP = _refundTierReadEarly('), b = blk.indexOf(`'refund-${p}', _REFUND_CLAIM_READ_OPTS`), c = blk.indexOf('const tierRes = await _tierP;');
      assert.ok(a > 0 && b > a && c > b, p);
    }
  });

  console.log(`\n${ok} OK · ${bad} fallas`);
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
