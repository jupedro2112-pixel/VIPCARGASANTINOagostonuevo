#!/usr/bin/env node
/**
 * Test en frío del BONUS DEL AGENTE en la carga manual con espera acotada (#129l) + barrido de pendientes sin cierre y guarda de
 * /api/admin/bonus (#129m, con control de mutación).
 * La carga ya entró; el bonus (crédito verificado por saldo, puede tardar ~45 s) se espera como mucho LOTE_MANUAL_WAIT_MS y, si no
 * terminó, se cierra en SEGUNDO PLANO. Recorta el bloque REAL de server.js (entre `// ===== #129l BONUS DEL AGENTE` y
 * `// ===== fin #129l BONUS DEL AGENTE =====`) y lo corre con dobles de la plataforma y de la base. No usa red ni node_modules.
 *   node scripts/test-agent-bonus-bounded.js
 */
'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const src = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
const A = src.indexOf('// ===== #129l BONUS DEL AGENTE');
const B = src.indexOf('// ===== fin #129l BONUS DEL AGENTE =====');
assert(A > 0 && B > A, 'no encontré el bloque #129l BONUS DEL AGENTE en server.js');
const block = src.slice(A, B);
assert(/Promise\.race\(\[_agSafe, new Promise\(r => setTimeout\(\(\) => r\(_AGPENDING\), LOTE_MANUAL_WAIT_MS\)\)\]\)/.test(block), 'el bonus del agente tiene que esperarse con tope (Promise.race + LOTE_MANUAL_WAIT_MS)');
assert(!/await plat\.creditUserBalance\(/.test(block), 'el bonus del agente no puede esperarse en línea sin tope');
// Después del bloque: la alerta de ambiguo y el log de fallo NO corren mientras sigue en segundo plano; la nota "reintentá" no va si es ambiguo.
const after = src.slice(B, B + 1500);
assert(/!bonusActuallyApplied && !_agentBonusBusy && bonusJgResult && bonusJgResult\.ambiguous/.test(after), 'la alerta 🛑 en línea no corre con el bonus en segundo plano');
assert(/if \(bonusRequested && !bonusActuallyApplied && !\(bonusJgResult && bonusJgResult\.ambiguous\)\) \{\s*try \{\s*const alertContent = `⚠️ BONUS NO APLICADO/.test(src), 'la nota "BONUS NO APLICADO… reintentá" no puede salir con el bonus ambiguo o en segundo plano');

const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const NAMES = ['plat', 'bonus', 'amount', 'user', 'req', '_pfName', '_depositTxId', 'LOTE_MANUAL_WAIT_MS', 'Transaction', 'uuidv4', '_giftMeta', '_giftMetaFields', 'claimDailyRoulettePercent',
  '_markDailySpinPctUsed', '_emitAdminOnlyChatNote', '_consumeStoryBonusManual', 'FireStreak', '_rollNote', 'renderSystemCommand', 'Message', 'io', 'notifyAdmins',
  '_alertMoneyAmbiguous', 'jugaygana', 'logger', 'setTimeout'];
const run = new AsyncFunction(...NAMES, 'let bonusJgResult = null, _agentBonusBusy = false;\n' + block + '\nreturn { bonusJgResult, _agentBonusBusy };');

const realST = setTimeout;
const fast = (fn, ms) => realST(fn, Math.max(1, Math.round(ms / 100))); // esperas ÷100
const sleep = (ms) => new Promise((r) => realST(r, ms));

function world(credit, o) {
  const opt = o || {};
  const w = { notes: [], alerts: [], txCreated: [], txUpdates: [], clientMsgs: [], hooks: [], creditArgs: null, depositTxExists: opt.depositTxExists !== false };
  const env = {
    plat: { creditUserBalance: (...a) => { w.creditArgs = a; return credit(); } },
    bonus: '300', amount: '1000', user: { id: 'u1', username: 'cli', jugayganaUserId: 77 }, req: { user: { userId: 'a1', username: 'agente', role: 'depositor' } },
    _pfName: 'JUGAYGANA', _depositTxId: 'dep-1', LOTE_MANUAL_WAIT_MS: 2000,
    Transaction: {
      create: async (d) => { w.txCreated.push(d); return d; },
      updateOne: async (q, u) => { if (!w.depositTxExists) return { matchedCount: 0 }; w.txUpdates.push({ q, u }); return { matchedCount: 1 }; }
    },
    uuidv4: () => 'id-' + Math.random().toString(36).slice(2, 8), _giftMeta: () => ({}), _giftMetaFields: () => ({}),
    claimDailyRoulettePercent: async () => { w.hooks.push('roulette'); return { claimed: false }; }, _markDailySpinPctUsed: async () => {},
    _emitAdminOnlyChatNote: async (uid, un, txt) => { w.notes.push(txt); },
    _consumeStoryBonusManual: async () => { w.hooks.push('story'); },
    FireStreak: { updateOne: async () => { w.hooks.push('fire'); return { modifiedCount: 0 }; } },
    _rollNote: () => '', renderSystemCommand: async (n, fb, vars) => fb.replace('{bonus}', vars.bonus),
    Message: { create: async (d) => { w.clientMsgs.push(d.content); return d; } }, io: { to: () => ({ emit: () => {} }) }, notifyAdmins: () => {},
    _alertMoneyAmbiguous: async (ctx, uid, un, amt, err) => { w.alerts.push({ ctx, amt, err }); },
    jugaygana: { errToString: (e) => (typeof e === 'string' ? e : JSON.stringify(e)) },
    logger: { info() {}, warn() {}, error() {} }, setTimeout: fast
  };
  w.go = () => run(...NAMES.map((n) => env[n]));
  return w;
}
const later = (ms, v, rej) => () => new Promise((ok, no) => realST(() => (rej ? no(v) : ok(v)), ms)); // ms REALES (la espera de la ruta acá es 20 ms)

let n = 0;
async function t(name, fn) { await fn(); n++; console.log('  ✓ ' + name); }

// ---------------------------------------------------------------------------------------------------------------------------
// #129m: (a) barrido de bonus pendientes sin cierre y (b) guarda de /api/admin/bonus. Bloque REAL de server.js contra una
// colección de transacciones en memoria (con el mínimo de consultas de Mongo que usa el bloque), más control de mutación.
// ---------------------------------------------------------------------------------------------------------------------------
const SA = src.indexOf('// ===== #129m BONUS DEL AGENTE');
const SB = src.indexOf('// ===== fin #129m BONUS DEL AGENTE pendientes =====');
assert(SA > 0 && SB > SA, 'no encontré el bloque #129m BONUS DEL AGENTE en server.js');
const sweepSrc = src.slice(SA, SB);
const GA = src.indexOf('// #129m GUARDA bonus pendiente');
const GB = src.indexOf('// Pasamos jugayganaUserId guardado para saltearse el lookup en ShowUsers.', GA);
assert(GA > 0 && GB > GA, 'no encontré la guarda #129m en /api/admin/bonus');
const guardSrc = src.slice(GA, GB);
assert(GA > src.indexOf("app.post('/api/admin/bonus'") && GA < src.indexOf('const depositResult = await plat.creditUserBalance(', GA) && GB < src.indexOf('const depositResult = await plat.creditUserBalance(', GA),
  'la guarda corre dentro de /api/admin/bonus y ANTES de acreditar');
// El barrido no mueve plata ni registra nada: solo lee, marca y avisa.
assert(!/plat\.|jugaygana\.(credit|deposit|withdraw)|Transaction\.create|makeBonus/.test(sweepSrc), 'el barrido NO acredita, NO reintenta y NO crea Transaction');
assert(/\.limit\(50\)\.maxTimeMS\(15000\)/.test(sweepSrc) && /type: 'deposit',\s*timestamp: \{ \$gte:/.test(sweepSrc), 'consulta del barrido acotada (rango de fecha, límite, maxTimeMS)');
// El cierre normal deja el vínculo que el barrido busca.
assert(/metadata: Object\.assign\(\{ depositTxId: _depositTxId \}, _giftMetaFields\(lr\)\)/.test(block), 'la bonificación del cierre tardío lleva metadata.depositTxId');

const getPath = (o, p) => p.split('.').reduce((a, k) => (a == null ? undefined : a[k]), o);
function matches(doc, q) {
  return Object.keys(q).every((k) => {
    const v = getPath(doc, k), c = q[k];
    if (c && typeof c === 'object' && !(c instanceof Date)) {
      return Object.keys(c).every((op) => {
        if (op === '$exists') return (v !== undefined) === c[op];
        if (op === '$gte') return v != null && new Date(v).getTime() >= new Date(c[op]).getTime();
        if (op === '$lte') return v != null && new Date(v).getTime() <= new Date(c[op]).getTime();
        throw new Error('operador no soportado en el doble: ' + op);
      });
    }
    return v === c;
  });
}
function setPath(o, p, val, del) {
  const ks = p.split('.'); let a = o;
  for (let i = 0; i < ks.length - 1; i++) { if (a[ks[i]] == null) { if (del) return; a[ks[i]] = {}; } a = a[ks[i]]; }
  if (del) delete a[ks[ks.length - 1]]; else a[ks[ks.length - 1]] = val;
}
function store(docs) {
  const st = { docs, created: 0, findFails: false, queries: [] };
  const chain = (run) => { const c = { select: () => c, sort: () => c, limit: (n) => { c._n = n; return c; }, maxTimeMS: (ms) => { c._ms = ms; return c; }, lean: async () => { await null; if (st.findFails) throw new Error('db caída'); return run(c); } }; return c; };
  st.T = {
    find: (q) => { st.queries.push(q); return chain((c) => st.docs.filter((d) => matches(d, q)).sort((a, b) => b.timestamp - a.timestamp).slice(0, c._n || 1e9).map((d) => JSON.parse(JSON.stringify(d), (k, v) => (k === 'timestamp' ? new Date(v) : v)))); },
    findOne: (q) => chain(() => st.docs.filter((d) => matches(d, q)).sort((a, b) => b.timestamp - a.timestamp)[0] || null),
    updateOne: async (q, u) => {
      await null;
      const d = st.docs.find((x) => matches(x, q)); if (!d) return { matchedCount: 0, modifiedCount: 0 };
      Object.keys(u.$set || {}).forEach((k) => setPath(d, k, u.$set[k])); Object.keys(u.$unset || {}).forEach((k) => setPath(d, k, null, true));
      return { matchedCount: 1, modifiedCount: 1 };
    },
    create: async () => { st.created++; }
  };
  return st;
}
function loadSweep(code, st, alerts) {
  // eslint-disable-next-line no-new-func
  return new Function('Transaction', 'logger', '_alertMoneyAmbiguous', 'setTimeout', 'setInterval',
    code + '\nreturn { _agentBonusPendingSweep, _agentBonusPendingFor };')(st.T, { info() {}, warn() {}, error() {} },
    async (ctx, uid, un, amt, err) => { alerts.push({ ctx, uid, un, amt, err }); }, () => {}, () => {});
}
const NOW = Date.UTC(2026, 11, 6, 15, 0, 0);
const MIN = 60000;
const dep = (id, userId, ageMs, meta) => ({ id, type: 'deposit', userId, username: 'cli-' + userId, amount: 1000, timestamp: new Date(NOW - ageMs), metadata: meta });
const PEND = () => ({ requestedBonus: 300, bonusAmbiguous: true, bonusPending: true });
function world2() {
  return [
    dep('d-viejo5', 'u1', 5 * MIN, PEND()),                                   // pendiente sin cierre → ALERTA
    dep('d-nuevo1', 'u2', 1 * MIN, PEND()),                                   // 1 min: el cierre normal puede estar corriendo → nada
    dep('d-4dias', 'u3', 4 * 24 * 60 * MIN, PEND()),                          // demasiado vieja → nada
    dep('d-cerrada', 'u4', 6 * MIN, { requestedBonus: 300, bonusLate: 'ambiguous', bonusAmbiguous: true }), // ya tiene cierre → nada
    dep('d-conTx', 'u5', 7 * MIN, PEND()),                                    // el cierre registró la bonificación pero no anotó la carga
    { id: 'b-1', type: 'bonus', userId: 'u5', username: 'cli-u5', amount: 300, timestamp: new Date(NOW - 6 * MIN), metadata: { depositTxId: 'd-conTx' } },
    dep('d-sinBonus', 'u6', 5 * MIN, null)                                    // carga común
  ];
}
// Qué tiene que pasar con el bloque SANO; devuelve la lista de cosas que no se cumplen (vacía = bien).
async function sweepProblems(code) {
  const bad = [];
  const st = store(world2()); const alerts = [];
  const i1 = loadSweep(code, st, alerts), i2 = loadSweep(code, st, alerts); // dos instancias sobre la misma base
  const [r1, r2] = await Promise.all([i1._agentBonusPendingSweep(NOW), i2._agentBonusPendingSweep(NOW)]);
  const ids = alerts.map((a) => a.uid).sort().join(',');
  if (ids !== 'u1') bad.push('alertas tras el barrido en dos instancias a la vez: [' + ids + '] (esperado: solo u1, UNA vez)');
  if (alerts[0] && (alerts[0].amt !== 300 || !/verificá/i.test(alerts[0].ctx))) bad.push('la alerta lleva el monto del bonus y pide verificar');
  if ((r1.alerted || 0) + (r2.alerted || 0) !== 1) bad.push('solo una instancia cuenta la alerta');
  await i1._agentBonusPendingSweep(NOW + 5 * MIN); await i2._agentBonusPendingSweep(NOW + 10 * MIN);
  const after = alerts.map((a) => a.uid).sort().join(',');
  if (after !== 'u1,u2') bad.push('pasadas siguientes: [' + after + '] (esperado: u1 no se repite; u2 recién cuando pasa los 2 min)');
  const d = (id) => st.docs.find((x) => x.id === id);
  if (!d('d-viejo5').metadata.bonusPendingAlertedAt) bad.push('la carga avisada queda marcada');
  if (d('d-conTx').metadata.bonusLate !== 'applied' || d('d-conTx').metadata.bonusPending !== undefined || d('d-conTx').bonus !== 300) bad.push('la carga con bonificación ya registrada se completa como aplicada, sin alerta');
  if (d('d-4dias').metadata.bonusPendingAlertedAt || d('d-cerrada').metadata.bonusPendingAlertedAt) bad.push('no toca cargas viejas ni cerradas');
  if (st.created !== 0) bad.push('el barrido creó una Transaction');
  if (st.docs.length !== 7) bad.push('el barrido cambió la cantidad de documentos');
  // base caída: no tira ni avisa
  const st2 = store(world2()); st2.findFails = true; const al2 = [];
  const r = await loadSweep(code, st2, al2)._agentBonusPendingSweep(NOW);
  if (al2.length || !r) bad.push('con la base caída no avisa ni tira');
  return bad;
}
async function guardRun(gcode, sweepCode, docs, body, userId, dbFails) {
  const st = store(docs); st.findFails = !!dbFails;
  const inst = loadSweep(sweepCode, st, []);
  const out = {};
  const res = { status: (c) => { out.status = c; return { json: (j) => { out.json = j; return 'BLOCKED'; } }; } };
  const fn = new AsyncFunction('req', 'res', 'bonusUser', 'resolvedUsername', 'bonusAmount', '_agentBonusPendingFor', 'logger', 'Date',
    gcode + "\nreturn 'PASS';");
  const FakeDate = class extends Date { static now() { return NOW; } };
  out.r = await fn({ body, user: { username: 'agente' } }, res, { id: userId }, 'cli-' + userId, 300, (id) => inst._agentBonusPendingFor(id, NOW), { info() {}, warn() {}, error() {} }, FakeDate);
  return out;
}
async function guardProblems(gcode, sweepCode) {
  const bad = [];
  const docs = () => [dep('g-5', 'u1', 5 * MIN, PEND()), dep('g-20', 'u2', 20 * MIN, PEND()), dep('g-cerr', 'u3', 3 * MIN, { requestedBonus: 300, bonusLate: 'applied' }),
    dep('g-avis', 'u4', 10 * MIN, Object.assign(PEND(), { bonusPendingAlertedAt: new Date(NOW - 5 * MIN) }))];
  let o = await guardRun(gcode, sweepCode, docs(), { userId: 'u1', amount: 300 }, 'u1');
  if (o.r !== 'BLOCKED' || o.status !== 409 || !(o.json && o.json.needsForce === true && o.json.code === 'BONUS_PENDING' && /\$300/.test(o.json.error) && /NO está confirmado/.test(o.json.error))) bad.push('bonus pendiente de hace 5 min ⇒ 409 con el motivo y needsForce');
  o = await guardRun(gcode, sweepCode, docs(), { userId: 'u1', amount: 300, force: true }, 'u1');
  if (o.r !== 'PASS') bad.push('con force:true pasa');
  o = await guardRun(gcode, sweepCode, docs(), { userId: 'u1', amount: 300, force: 'true' }, 'u1');
  if (o.r !== 'BLOCKED') bad.push('force tiene que ser el booleano true');
  o = await guardRun(gcode, sweepCode, docs(), { userId: 'u4', amount: 300 }, 'u4');
  if (o.r !== 'BLOCKED') bad.push('una carga ya avisada por el barrido sigue frenando (sigue sin cierre)');
  for (const u of ['u2', 'u3', 'u9']) { o = await guardRun(gcode, sweepCode, docs(), { userId: u, amount: 300 }, u); if (o.r !== 'PASS') bad.push('no frena a ' + u + ' (pendiente de hace 20 min / carga cerrada / sin cargas)'); }
  o = await guardRun(gcode, sweepCode, docs(), { userId: 'u1', amount: 300 }, 'u1', true);
  if (o.r !== 'PASS') bad.push('si no se puede leer la base, el bonus manual no queda frenado');
  return bad;
}
const mut1 = (code, from, to, name) => { assert.strictEqual(code.split(from).length - 1, 1, 'control de mutación "' + name + '": no encontré el texto a mutar — actualizar el test'); return code.replace(from, () => to); };

async function part2() {
  await t('#129m barrido: avisa UNA vez (dos instancias a la vez, pasadas repetidas), respeta los 2 min / 3 días, no acredita ni registra', async () => {
    assert.deepStrictEqual(await sweepProblems(sweepSrc), []);
  });
  await t('#129m guarda de /api/admin/bonus: 409 con bonus pendiente de menos de 15 min, salvo force:true', async () => {
    assert.deepStrictEqual(await guardProblems(guardSrc, sweepSrc), []);
  });
  const SWEEP_MUT = [
    ['avisa sin mirar si la marca la puso esta instancia', (c) => mut1(c, 'if (!mark || !(mark.modifiedCount || mark.nModified)) continue;', '', 'marca')],
    ['marca sin condición (otra instancia ya la puso)', (c) => mut1(c, "Object.assign({ id: row.id, 'metadata.bonusPendingAlertedAt': { $exists: false } }, AGENT_BONUS_OPEN),\n        { $set: { 'metadata.bonusPendingAlertedAt'", "({ id: row.id }),\n        { $set: { 'metadata.bonusPendingAlertedAt'", 'condición')],
    ['sin la espera de 2 minutos (pisa al cierre normal)', (c) => mut1(c, 'const AGENT_BONUS_PENDING_MIN_AGE_MS = 2 * 60 * 1000;', 'const AGENT_BONUS_PENDING_MIN_AGE_MS = 0;', 'espera')],
    ['sin tope de antigüedad', (c) => mut1(c, 'const AGENT_BONUS_PENDING_MAX_AGE_MS = 3 * 24 * 3600 * 1000;', 'const AGENT_BONUS_PENDING_MAX_AGE_MS = 300 * 24 * 3600 * 1000;', 'antigüedad')],
    ['alerta también las cargas que ya tienen cierre', (c) => mut1(c, "const AGENT_BONUS_OPEN = { 'metadata.bonusPending': true, 'metadata.bonusLate': { $exists: false } };", "const AGENT_BONUS_OPEN = { 'metadata.requestedBonus': 300 };", 'cierre')],
    ['no reconoce la bonificación ya registrada', (c) => mut1(c, 'if (closedTx) {', 'if (false) {', 'bonificación')]
  ];
  for (const [name, mk] of SWEEP_MUT) {
    await t('mutación del barrido "' + name + '" ⇒ detectada', async () => {
      const bad = await sweepProblems(mk(sweepSrc));
      assert(bad.length > 0, 'la mutación NO fue detectada');
    });
  }
  const GUARD_MUT = [
    ['la guarda no frena nunca', (g) => mut1(g, 'if (_pendDep) {', 'if (false) {', 'guarda'), null],
    ['force no deja pasar', (g) => mut1(g, 'if (!(req.body && req.body.force === true)) {', 'if (true) {', 'force'), null],
    ['force con cualquier valor', (g) => mut1(g, 'req.body.force === true', 'req.body.force', 'force laxo'), null],
    ['ventana de 15 min → sin ventana', null, (c) => mut1(c, 'const AGENT_BONUS_GUARD_WINDOW_MS = 15 * 60 * 1000;', 'const AGENT_BONUS_GUARD_WINDOW_MS = 15 * 24 * 3600 * 1000;', 'ventana')],
    ['frena también con la carga ya cerrada', null, (c) => mut1(c, "const AGENT_BONUS_OPEN = { 'metadata.bonusPending': true, 'metadata.bonusLate': { $exists: false } };", "const AGENT_BONUS_OPEN = { 'metadata.requestedBonus': 300 };", 'cerrada')]
  ];
  for (const [name, mg, ms] of GUARD_MUT) {
    await t('mutación de la guarda "' + name + '" ⇒ detectada', async () => {
      const bad = await guardProblems(mg ? mg(guardSrc) : guardSrc, ms ? ms(sweepSrc) : sweepSrc);
      assert(bad.length > 0, 'la mutación NO fue detectada');
    });
  }
  await t('panel: el botón Bonus muestra el motivo y pide confirmación para forzar (sin datos dentro de un onclick)', async () => {
    const adm = fs.readFileSync(path.join(__dirname, '..', 'public', 'adminprivado2026', 'admin.js'), 'utf8');
    const a = adm.indexOf('async function handleDirectBonus(force) {'); assert(a > 0);
    const fnTxt = adm.slice(a, adm.indexOf('\nasync function ', a + 10));
    assert(/const forceBonus = force === true;/.test(fnTxt), 'el click normal (que pasa el evento) no fuerza');
    assert(/response\.status === 409 && data && data\.needsForce === true && !forceBonus/.test(fnTxt));
    assert(/window\.confirm\(/.test(fnTxt) && /handleDirectBonus\(true\)/.test(fnTxt) && /force: true/.test(fnTxt));
    assert(!/onclick/.test(fnTxt) && !/innerHTML/.test(fnTxt), 'nada del servidor dentro de HTML / onclick');
  });
}

(async () => {
  await t('bonus rápido y OK → resultado en línea, nada en segundo plano', async () => {
    const w = world(async () => ({ success: true, data: { transfer_id: 9 } }));
    const r = await w.go();
    assert.strictEqual(r._agentBonusBusy, false); assert.strictEqual(r.bonusJgResult.success, true);
    assert.deepStrictEqual(w.creditArgs.slice(0, 3), ['cli', 300, 77]); assert.strictEqual(w.creditArgs[3].rolloverFlow, 'bonoManual');
    await sleep(60); assert.strictEqual(w.txCreated.length + w.notes.length + w.alerts.length, 0);
  });
  await t('bonus rápido y rechazado / ambiguo → resultado en línea tal cual', async () => {
    const w = world(async () => ({ success: false, ambiguous: true, error: 'VERIFICAR' }));
    const r = await w.go();
    assert.strictEqual(r._agentBonusBusy, false); assert.strictEqual(r.bonusJgResult.ambiguous, true); assert.strictEqual(w.alerts.length, 0, 'la alerta la pone la ruta, no el bloque');
  });
  await t('excepción rápida de la fachada → corta la request como antes', async () => {
    const w = world(async () => { throw new Error('ruteo'); });
    await assert.rejects(w.go(), /ruteo/);
  });
  await t('bonus LENTO que termina OK → la request sigue a los 20 s; después se registra, se consumen los premios y se avisa', async () => {
    const w = world(later(80, { success: true, data: { transfer_id: 77 } }));
    const t0 = Date.now(); const r = await w.go(); const ms = Date.now() - t0;
    assert(ms < 70, 'la request no espera al crédito (tardó ' + ms + ' ms)');
    assert.strictEqual(r._agentBonusBusy, true);
    assert.strictEqual(r.bonusJgResult.success, false); assert.strictEqual(r.bonusJgResult.ambiguous, true); assert.strictEqual(r.bonusJgResult.pending, true);
    assert(w.notes.length === 1 && /⏳/.test(w.notes[0]) && /NO repitas/.test(w.notes[0]), 'nota ⏳ "no repitas"');
    assert.strictEqual(w.txCreated.length, 0);
    await sleep(150);
    assert.strictEqual(w.txCreated.length, 1); assert.strictEqual(w.txCreated[0].type, 'bonus'); assert.strictEqual(w.txCreated[0].amount, 300); assert.strictEqual(w.txCreated[0].transactionId, 77);
    assert.strictEqual(w.txUpdates.length, 1); assert.deepStrictEqual(w.txUpdates[0].q, { id: 'dep-1' });
    assert.strictEqual(w.txUpdates[0].u.$set.bonus, 300); assert.strictEqual(w.txUpdates[0].u.$set['metadata.bonusLate'], 'applied'); assert(w.txUpdates[0].u.$unset['metadata.bonusAmbiguous']);
    assert.deepStrictEqual(w.hooks.sort(), ['fire', 'roulette', 'story']);
    assert(w.notes.some((x) => /✅ BONUS de la carga ACREDITADO/.test(x)));
    assert(w.clientMsgs.length === 1 && /\$300/.test(w.clientMsgs[0]), 'aviso aparte al cliente');
    assert.strictEqual(w.alerts.length, 0);
  });
  await t('bonus lento que termina AMBIGUO → alerta 🛑, sin "reintentá", sin transacción', async () => {
    const w = world(later(80, { success: false, ambiguous: true, error: 'no confirmó' }));
    const r = await w.go(); assert.strictEqual(r._agentBonusBusy, true);
    await sleep(150);
    assert.strictEqual(w.alerts.length, 1); assert.strictEqual(w.alerts[0].amt, 300);
    assert.strictEqual(w.txCreated.length, 0); assert.strictEqual(w.hooks.length, 0);
    assert.strictEqual(w.txUpdates[0].u.$set['metadata.bonusLate'], 'ambiguous');
    assert(!w.notes.some((x) => /reintentá/i.test(x)), 'nunca "reintentá" con un bonus que pudo entrar');
  });
  await t('bonus lento que termina en fallo LIMPIO → recién ahí la nota "reintentá"', async () => {
    const w = world(later(80, { success: false, error: 'Insufficient funds' }));
    await w.go(); await sleep(150);
    assert.strictEqual(w.alerts.length, 0); assert.strictEqual(w.txCreated.length, 0);
    assert(w.notes.some((x) => /BONUS NO APLICADO/.test(x) && /reintentá el bonus/.test(x) && /Insufficient funds/.test(x)));
    assert.strictEqual(w.txUpdates[0].u.$set['metadata.bonusLate'], 'failed');
  });
  await t('bonus lento que TIRA (envío posible) → ambiguo; con platformNotSent → fallo limpio', async () => {
    const w1 = world(later(80, new Error('socket'), true));
    await w1.go(); await sleep(150);
    assert.strictEqual(w1.alerts.length, 1); assert(!w1.notes.some((x) => /reintentá/i.test(x)));
    const e = new Error('no se pudo rutear'); e.platformNotSent = true;
    const w2 = world(later(80, e, true));
    await w2.go(); await sleep(150);
    assert.strictEqual(w2.alerts.length, 0); assert(w2.notes.some((x) => /BONUS NO APLICADO/.test(x)));
  });
  await t('la carga todavía no está guardada cuando cierra el bonus → espera y la anota igual', async () => {
    const w = world(later(40, { success: true, data: {} }), { depositTxExists: false });
    await w.go(); await sleep(120);
    assert.strictEqual(w.txUpdates.length, 0);
    w.depositTxExists = true; await sleep(200);
    assert.strictEqual(w.txUpdates.length, 1);
  });
  await part2();
  console.log('\nOK — ' + n + ' comprobaciones');
  process.exit(0);
})().catch((e) => { console.error('\nFALLÓ: ' + (e && e.stack || e)); process.exit(1); });
