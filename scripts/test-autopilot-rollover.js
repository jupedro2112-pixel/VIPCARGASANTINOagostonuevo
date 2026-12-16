// Test: el piloto automático crea lotes con bono que pasan la validación de _createNotifBatchFromBody.
// Uso: node scripts/test-autopilot-rollover.js
const fs = require('fs');
const assert = require('assert');
const repo = process.argv[2] || require('path').join(__dirname, '..');
const src = fs.readFileSync(repo + '/server.js', 'utf8');
let ok = 0, fail = 0;
function t(name, fn) { try { fn(); ok++; console.log('✓ ' + name); } catch (e) { fail++; console.log('✗ ' + name + ' — ' + e.message); } }
// Recorto la validación del rollover y la ejecuto sobre varios bodies.
const m = src.match(/let rolloverX = 0;\n    if \(giftType === 'fixed' \|\| \(giftType === 'percent' && applyMode === 'auto'\)\) \{[\s\S]*?rolloverX = Math\.round\(rolloverX\);/);
t('se encuentra la validación', () => assert.ok(m));
const run = (b) => {
  const giftType = b.giftType, applyMode = b.applyMode;
  const res = { http: 200, body: null, status(c) { this.http = c; return this; }, json(o) { this.body = o; return this; } };
  const f = new Function('b', 'giftType', 'applyMode', 'res', m[0] + '\n }\n return { rolloverX };');
  const r = f(b, giftType, applyMode, res);
  return r && r.http ? { err: r.body.error } : r;
};
t('sin rolloverX (piloto viejo, payload guardado) → 0', () => assert.deepStrictEqual(run({ giftType: 'percent', applyMode: 'auto' }), { rolloverX: 0 }));
t('rolloverX vacío → 0', () => assert.deepStrictEqual(run({ giftType: 'percent', applyMode: 'auto', rolloverX: '' }), { rolloverX: 0 }));
t('rolloverX 5 → 5', () => assert.deepStrictEqual(run({ giftType: 'percent', applyMode: 'auto', rolloverX: 5 }), { rolloverX: 5 }));
t('rolloverX inválido → error', () => assert.ok(run({ giftType: 'percent', applyMode: 'auto', rolloverX: 'abc' }).err));
t('rolloverX 99 → error', () => assert.ok(run({ giftType: 'fixed', rolloverX: 99 }).err));
t('el piloto manda rolloverX: 0 en sus bonos', () => assert.ok(/applyMode: 'auto', applyScope: 'first', rolloverX: 0, title: fill\(title\)/.test(src)));
console.log(`${ok} OK · ${fail} fallas`);
process.exit(fail ? 1 : 0);
