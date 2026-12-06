#!/usr/bin/env node
/**
 * Test en frío del BONUS DEL AGENTE en la carga manual con espera acotada (#129l).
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
const NAMES = ['plat', 'bonus', 'amount', 'user', 'req', '_pfName', '_depositTxId', 'LOTE_MANUAL_WAIT_MS', 'Transaction', 'uuidv4', '_giftMeta', 'claimDailyRoulettePercent',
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
    uuidv4: () => 'id-' + Math.random().toString(36).slice(2, 8), _giftMeta: () => ({}),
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
  console.log('\nOK — ' + n + ' comprobaciones');
  process.exit(0);
})().catch((e) => { console.error('\nFALLÓ: ' + (e && e.stack || e)); process.exit(1); });
