/**
 * #135 (réplica #279c de BUFFALOGIROX) — alta pública ⇒ nunca vincular un jugador que ya existe en la plataforma.
 * `jugaygana.syncUserToPlatform` devuelve `{ success:true, alreadyExists:true }` cuando el nombre ya existe en la JUGAYGANA vieja;
 * el registro público lo VINCULABA a una cuenta local nueva con la clave del que se registraba (sin probar la del jugador):
 * cualquiera con un SMS propio se quedaba con la cuenta y el saldo de un jugador que todavía no usó la app.
 *
 * Test en frío (sin DB ni red): chequeos de texto sobre server.js.
 *  - /api/auth/register y /api/auth/register-quick rechazan `alreadyExists` ANTES del primer User.create / ChatStatus.create.
 *  - Las altas del PERSONAL (panel / publicista) no se tocaron: siguen pudiendo vincular.
 *  - El login no se tocó.
 * Uso: node scripts/test-signup-no-link.js
 */
const fs = require('fs'), path = require('path');
const srv = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
let ok = 0, bad = 0;
const t = (name, cond) => { if (cond) { ok++; console.log('✓ ' + name); } else { bad++; console.log('✗ ' + name); } };

function route(start) {
  const i0 = srv.indexOf(start);
  if (i0 < 0) return '';
  const i1 = srv.indexOf('\n});\n', i0);
  return i1 > i0 ? srv.slice(i0, i1 + 5) : '';
}

const PUBLIC = [
  "app.post('/api/auth/register', authLimiter, registerIpLimiter",
  "app.post('/api/auth/register-quick', authLimiter, registerIpLimiter",
];
for (const start of PUBLIC) {
  const r = route(start);
  const name = start.split("'")[1];
  t(`${name}: ruta encontrada`, r.length > 0);
  const iSync = r.indexOf('jugaygana.syncUserToPlatform(');
  const reject = /if \(jgResult\.alreadyExists\) \{[\s\S]{0,300}?return res\.status\(400\)\.json\(\{ error: 'Ese nombre de usuario ya está en uso\. Elegí otro\.'/.exec(r);
  const iRej = reject ? reject.index : -1;
  const iCreate = r.indexOf('User.create(');
  const iChat = r.indexOf('ChatStatus.create(');
  t(`${name}: llama a syncUserToPlatform (JUGAYGANA vieja)`, iSync > 0);
  t(`${name}: rechaza alreadyExists con 400`, iRej > 0);
  t(`${name}: el rechazo va DESPUÉS del alta en la plataforma`, iRej > iSync);
  t(`${name}: el rechazo va ANTES del User.create`, iCreate > 0 && iRej < iCreate);
  t(`${name}: el rechazo va ANTES del ChatStatus.create`, iChat < 0 || iRej < iChat);
  // ningún otro camino de "ya existe" llega al User.create: el único chequeo previo deja pasar alreadyExists solo hasta el rechazo
  const between = r.slice(iSync, iRej);
  t(`${name}: nada se crea entre el alta y el rechazo`, !/\.create\(|\.save\(\)|insertOne|updateOne/.test(between));
  // la rama jugaygana.io (#129c) sigue rechazando también
  t(`${name}: rama jugaygana.io sigue sin vincular (#129c)`, /if \(_regOnPartner && !jgResult\.success\)/.test(r));
}

// Altas del personal: se dejan como estaban (vinculan; las hace alguien del panel).
const STAFF = [
  "app.post('/api/users', authMiddleware, adminMiddleware",
  "app.post('/api/admin/publisher-admin/create-user', authMiddleware, publisherAdminMiddleware",
];
for (const start of STAFF) {
  const r = route(start);
  t(`${start.split("'")[1]}: alta del personal sin el rechazo nuevo`, r.length > 0 && !/#135 \(réplica #279c/.test(r));
}

// Login: no se tocó (sigue armando el usuario local desde JUGAYGANA).
const login = route("app.post('/api/auth/login', authLimiter");
t('login: sin cambios del #135', login.length > 0 && !/#135/.test(login));
t('login: sigue creando localmente al jugador de JUGAYGANA', /jugaygana\.getUserInfoByName\(username\)[\s\S]*?User\.create\(/.test(login));

console.log(`\n${ok} ok, ${bad} fallidos`);
process.exit(bad ? 1 : 0);
