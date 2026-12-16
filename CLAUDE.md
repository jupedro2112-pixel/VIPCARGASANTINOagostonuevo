# CLAUDE.md — Contexto del proyecto VIPCARGASANTINO

> ⚠️ **LEER PRIMERO (continuidad entre sesiones).** El owner trabaja en **Tails sin
> almacenamiento persistente**: al reiniciar la PC se borra TODO lo local y vuelve a
> clonar este repo desde GitHub. Por eso el contexto vive ACÁ (en el repo), no en la
> memoria local del asistente.
>
> **REGLA PERMANENTE (los 3 docs vivos):** tras cada cambio significativo (feature,
> fix importante, decisión de diseño) mantené actualizados:
>   1. `WORKLOG.md` — QUÉ se hizo y por qué (diario de sesiones, entrada numerada).
>   2. `docs/ARCHITECTURE.md` — CÓMO funciona (si el cambio altera un flujo, modelo,
>      endpoint o agrega una trampa nueva, reflejalo ahí; corregí lo que quede stale).
>   3. `CLAUDE.md` (este archivo) — solo si cambió algo del CONTEXTO de arranque
>      (estructura, gotchas de primer nivel, reglas de trabajo).
> Commiteá y pusheá a GitHub para que la próxima sesión pueda seguir donde se dejó.
> Esta regla aplica siempre, sin que el owner tenga que pedirlo cada vez. El objetivo:
> que una sesión nueva en Tails sepa TODO leyendo estos docs, sin re-analizar el repo.
>
> Al iniciar una sesión nueva: leé `WORKLOG.md` (estado actual) y `docs/ARCHITECTURE.md`
> (mapa completo de modelos, flujos, front y trampas — actualizado 2026-07-09 tras una
> lectura de punta a punta del repo). Antes de modificar un flujo central, leé además
> el código puntual del área. El código es la verdad; los docs son el mapa.

---

## Qué es

Backend de una **sala de juegos** (mercado argentino) que opera como wrapper sobre la
plataforma externa **JUGAYGANA** (`admin.agentesadmin.bet`). Capta usuarios, los crea
en JUGAYGANA por API, gestiona cargas/retiros vía CBU, reembolsos, ruleta, fueguito,
referidos y campañas/publicistas. UX en PWA con notificaciones push (FCM).

**Stack:** Node 20 · Express · MongoDB (Atlas) · Mongoose · Socket.IO (+ Redis adapter
para multi-instancia en AWS EB) · Firebase Admin (FCM) · AWS SNS (SMS OTP).
Deploy: AWS Elastic Beanstalk. Dominio público: vipcargas.com. Git user: jupedro2112-pixel.

> **MUDANZA a jugaygana.io (#129, 2026-12-05) — IMPLEMENTADA usuario por usuario, APAGADA por defecto.** Las dos plataformas
> conviven: `User.platform` (`'jugaygana'` | `'partner'`) dice cuál usa cada usuario y **`src/services/platform.js` (`plat` en
> server.js)** rutea. La mudanza de un usuario (retiro total en la vieja → carga en jugaygana.io, tope $200.000) se dispara al abrir la
> app, al tocar el botón del casino o al cargar, y se controla desde el panel **🚚 Mudanza** (solo admin general). Con el modo en
> "Apagada" nada cambia. Detalle en `docs/ARCHITECTURE.md` §14 y WORKLOG #129; la API en `docs/1girox/`. Al terminar la mudanza se
> **cierra la cuenta vieja** con una clave al azar que no se guarda: nada que necesite la clave del JUGADOR en la vieja puede asumir
> que un usuario `partner` la tiene. Las API keys NO van en ningún archivo del repo: se cargan desde el panel.
> **#129b:** bono general, sorteos, bono de historias y % de la ruleta ya funcionan con las dos plataformas (por la fachada). Un jugador
> NACIDO en jugaygana.io no tiene `jugayganaUserId`: nada nuevo puede exigir ese id a un usuario `partner` (usar `_isPartnerUser`).
> **#129c (auditorías):** con "usuarios nuevos en jugaygana.io" prendido, `/api/auth/register` y `/api/auth/register-quick` crean allá
> y **nunca vinculan** (nombre tomado → 400 `USERNAME_TAKEN`, sin cuenta local); el ítem 🚚 Mudanza lleva un **contador de atención**
> (`attention` de `GET /api/admin/platform/status`) porque acá no hay Telegram. **Pendientes de decisión del owner (NO tocar sin que lo
> pida):** (a) el registro público vincula una cuenta EXISTENTE de la JUGAYGANA vieja sin probar identidad y el login importa cuentas
> de la vieja (el gemelo lo cerró; con la mudanza quien tome una cuenta así se lleva el saldo trasladado); (b) en la vieja
> `depositToUser` / `withdrawFromUser` no verifican por saldo ni devuelven `ambiguous` (`creditUserBalance` SÍ desde el #129k). Detalle en
> `docs/ARCHITECTURE.md` §14.8–§14.9 y WORKLOG #129c.
> **#129d:** carrera del motor corregida (escrituras condicionales + sanación, §14.10), fueguito con reference estable y auditoría 3.
> **#129e:** auditoría 4 — invariante completo del motor (candados sin dueño, retiro que aterriza tarde) y salida a mano de los
> premios de fueguito frenados (§14.10).
> **#129f:** la memoria de retiro se mantiene al día con la plata que la app mueve en la vieja, reintento sin backoff largo, marca
> "saldo menor al esperado" (🔎 Mudanzas para mirar) y reembolsos que no liberan la reserva ante una excepción con envío posible (§14.10).
> Siguen pendientes de decisión del owner: lo de (a), más B3 / B4 / `verifyPending` sin pantalla (WORKLOG #129d).

## Estructura

- `server.js` (~15.7k líneas) — entry point. ~180 rutas, authMiddleware inline (~L2477),
  Socket.IO (~L7325), motores cron por setInterval (~L14100+), bootstrap async con SSM
  (final del archivo). Comentario dice "en migración" pero en la práctica sigue
  creciendo acá. (Los números de línea derivan con cada cambio — usar grep.)
- `config/database.js` — el `connectDB` que server.js realmente usa (TTL de mensajes,
  proxy a /src/models). **OJO: hay DOS connectDB** (este y `src/models/index.js`); el
  segundo NO se usa desde server.js. No tocar schemas en config/database.js (sólo
  define ExternalUser y UserActivity; el resto es proxy a /src/models).
- `jugaygana.js` — cliente principal a JUGAYGANA (sesión auto-renovable, proxy opcional).
- `jugaygana-movements.js` — endpoint alterno (deposit/withdraw/balance).
- `src/services/jugayganaService.js` — cliente refactorizado (lo usa referidos).
- `src/services/jugayganaPublisherSessions.js` — pool de sesiones por publicista.
- `src/services/finproService.js` — cliente de Finpro, el SEGUNDO banco con API (#123; hgcash es el primero). Detalle en `docs/ARCHITECTURE.md` §11.
- `src/services/platform.js` — fachada de plataforma + motor de mudanza (#129). `src/services/giroxService.js` — cliente de la
  Partner API (jugaygana.io). `src/models/PlatformMigration.js` — libro de la mudanza. `docs/1girox/` — documentación y código de
  referencia de la Partner API (no lo importa nadie).
- `src/services/dniCbu.js` + bloque `#242 CBU POR DNI` de `server.js` — 🪪 CBU por DNI (#130, réplica del #242 de AUTOREEMBOLSOSjygactivo;
  llave `dniCbu`, APAGADA de fábrica). Detalle en `docs/ARCHITECTURE.md` §15.
- `src/services/sharedLedger.js` + bloque `#251 REGISTRO COMPARTIDO` de `server.js` — 🔗 registro compartido de transferencias entre apps
  (#137, réplica del #251; llave `sharedLedger`, APAGADA de fábrica). Detalle en `docs/ARCHITECTURE.md` §16.
- `src/models/` — schemas Mongoose canónicos (fuente de verdad).
- `src/services/` — lógica (referidos, notificaciones, otp, metaCapi, fbAds, hgcash,
  comprobantes IA, analítica publicistas…).
- `public/` — PWA del cliente (namespace global `window.VIP`, SW único
  `firebase-messaging-sw.js`). `public/adminprivado2026/` — panel admin (~12k líneas
  de admin.js, cookie httpOnly, SW propio `admin-sw.js` con scope /adminprivado2026/).

## Cosas que NO hay que romper (gotchas)

- **Login sin clave fija (#136):** importar a un jugador de la JUGAYGANA vieja desde el login exige que JUGAYGANA confirme su clave
  (`jugayganaService.loginAsUser`, `transient` ⇒ 503) y se guarda la REAL; una cuenta importada antes con "asd123" solo entra con esa
  clave si JUGAYGANA la confirma. No volver a crear usuarios con una clave fija ni a aceptar "asd123" como atajo. Test: `node scripts/test-login-no-default.js`.
- **Página del casino (#120):** se cambia en COMANDOS → `/sys_casino_url` (solo admin general; vacío = jugaygana44.bet). La PWA la pide en
  `GET /api/config/casino-url`. JUGAYGANA no tiene login automático al casino: solo cambia el link. Usar `getCasinoPlayUrl()`, nunca el
  dominio fijo. Test: `node scripts/test-casino-url.js`.

- **JWT_SECRET y otros secrets** se cargan desde AWS SSM en el bootstrap async, NO al
  `require()`. Por eso hay lazy getters en `src/middlewares/auth.js` y rutas.
- **JUGAYGANA es flaky** (Cloudflare → responde HTML). Hay auto-retry + manejo de HTML
  en los clientes. No asumir respuestas inmediatas; reusar los clientes existentes.
- **Roles:** `user`, `admin` (todo), `depositor` (solo cargas), `withdrawer` (solo
  retiros), `publisher_admin` (solo crea usuarios de su publicista — lockdown via
  `PUBLISHER_ADMIN_ALLOWED_PATHS`).
- **Cambiar la clave o el celular con solo el JWT (#129h):** fuera del cambio obligatorio (`mustChangePassword`), `/api/auth/change-password`
  y `/change-password/pending` exigen `currentPassword` SIEMPRE (también con teléfono nuevo + OTP: ese código no prueba quién es el dueño),
  y `/pending` no toca un celular ya verificado. No agregar una ruta que cambie clave/celular sin esa prueba. Test: `node scripts/test-change-password-guard.js`.
- **Auth:** JWT por header Authorization O por cookie httpOnly `admin_api_session`
  (el panel admin usa cookie). Link de acceso de un solo uso `?acceso=<token>` (#112):
  sólo se guarda el hash; el canje (`POST /api/auth/access-link`) es atómico, vence a 72 h
  y fuerza `mustChangePassword`.
- **Mensajes automáticos al usuario** son editables desde la sección COMANDOS
  (comandos `/sys_*`). Usar el helper `renderSystemCommand(name, fallback, vars)` para
  cualquier mensaje automático nuevo.
- **Transaction** (cargas/retiros) es permanente (sin TTL). **Message** tiene TTL de 3
  días. La analítica de clientes se basa en Transaction.
- **Hay 4 clientes JUGAYGANA** con sesión propia cada uno: `jugaygana.js` (cargas/
  retiros/reembolsos, montos ×100 centavos), `jugaygana-movements.js` (balance +
  makeBonus; ⚠️ sus makeDeposit/makeWithdrawal NO multiplican ×100 — no usarlos para
  plata), `src/services/jugayganaService.js` (referidos/bonus/passwords) y
  `jugayganaPublisherSessions.js` (pool por publicista). Reusar el que use el flujo.
  ⚠️ Sus `.error` pueden venir como **objeto**: pasarlos SIEMPRE por `errToString()`
  (exportado por `jugaygana.js`) antes de concatenar/loguear, o sale `[object Object]`.
  Para decidir "existe / no existe" usar `lookupUserOrError` (tri-estado), nunca
  `getUserInfoByName` (colapsa "falló la API" con "no existe").
- **Fechas a JUGAYGANA (`royalty-statistics` = NETWIN de reembolsos y referidos):** el
  período es el día calendario ARGENTINO (`D 00:00:00-03:00` → `D 23:59:59-03:00`) y se
  manda SIEMPRE como **epoch en segundos** (`referralRevenueService` lo fuerza). Nunca
  fecha en texto ni `new Date(y, m, d)` (hora del server = UTC → ventana corrida 3 h).
  Rangos: helpers `get*RangeArgentinaEpoch` de `jugaygana.js`.
- **Plata SIEMPRE por `plat.*` (#129):** `plat.depositToUser / withdrawFromUser / creditUserBalance / creditUserBalanceVerified /
  makeBonus / getUserBalance(WithRetry) / getUserNetwinForDateRange` (misma firma que los clientes viejos + `opts` al final). No llamar
  a `jugaygana.depositToUser` ni a `girox.*` directo desde un flujo: se le manda plata a la plataforma equivocada. Si el flujo tiene un
  id natural, pasar `opts.reference` estable (`vip-<flujo>-<id>`); devolución o comisión → `ignoreGlobalRollover:true`. Un resultado
  `code:'migrating'` = la cuenta se está mudando: no se movió nada, tratarlo como fallo común. Para validar un retiro usar
  `plat.withdrawable(saldo)`, no `saldo.balance`; si el saldo viene con `migrating:true` es "reintentá en un minuto", nunca "saldo
  insuficiente". El candado `User.platformMigrating` solo se suelta donde no hay plata en tránsito. `jugaygana.withdrawFromUser`
  verifica por saldo SOLO con `opts.verifyByBalance` (lo usa el motor de mudanza): no quitarlo del motor.
  Test: `node scripts/test-platform-migration.js`.
- **Motor de mudanza = escrituras CONDICIONALES (#129d, carrera con plata retirada y no cargada):** el candado del usuario solo se
  suelta, y el libro solo pasa a `failed` / `held`, desde un estado donde NO hay plata en tránsito, y con una escritura condicional
  sobre el estado que se leyó. Todo código nuevo del motor usa `_migIf` / `_safeCond` / `_unlockUser(userId, lockAt)`; nunca un
  `updateOne({ userId }, { status… })` a secas ni un `running` sin `lockedAt`. Un `failed` / `held` con fase `withdrawn` / `depositing`
  es plata en tránsito: lo toma la sanación (`_healInTransit`), no se "limpia" a mano. Detalle en `docs/ARCHITECTURE.md` §14.10.
  Test: sección "17b" de `node scripts/test-platform-migration.js`.
- **Motor de mudanza — invariante completo (#129e, auditoría 4):** (1) el candado se suelta SIEMPRE con ficha (`_unlockUser(id, lockAt)`
  del que lo tomó, o `_readLock` antes de escribir + `_unlockUserAs` después; sin ficha no suelta nada); (2) tras una escritura
  condicional que NO matcheó nunca `_lockUser` a secas: `_lockIfTransit` (relee), y nunca candado a un `partner`; (3) todo candado
  tiene un dueño que el tick levanta (un estado nuevo con candado se suma a un paso del tick; el paso e levanta los sin dueño de más
  de 10 min); (4) toda cancelación con retiro dudoso/rechazado deja `wdFailBalance` / `wdFailAmount`, que solo se borran al pasar a
  `withdrawing`. No acortar `REVIEW_INTACT_GAP_MS` (dos lecturas intactas antes de cancelar sola). Test: sección "19".
- **Memoria de retiro al día (#129f):** toda operación de plata NUEVA de la fachada hacia la JUGAYGANA vieja llama a
  `_memAdjust(route, ±monto, resultado)` después del envío (si no, una carga puede tapar un retiro de mudanza que aterriza tarde).
  Con memoria pendiente la mudanza reintenta con la espera corta `_wdFailWaitMs` (no volver a aplicarle el backoff largo). La marca
  `wdGap*` ("saldo menor al esperado") solo la cierra una persona (`ackWdGap`). Los reclamos de reembolso liberan la reserva ante una
  excepción SOLO si es `platformNotSent`. Detalle en `docs/ARCHITECTURE.md` §14.10. Test: secciones "21" y "22".
- **Fueguito frenado (#129e):** un premio en `FireStreak.cashRewardHolds` solo sale por el reintento con la MISMA reference
  (jugaygana.io) o por `POST /api/admin/fire/holds/resolve` (solo admin general). No agregar otro camino que lo devuelva a pendiente
  ni acortar los 20 min de "no entró" en la vieja. Una excepción de `plat.*` sin `platformNotSent` = envío posible (frenar + alertar).
  El bloque de `server.js` va entre `// #129d FUEGUITO — premio FRENADO` y `// ===== fin #129e FUEGUITO frenados =====` (el test lo
  recorta por esos comentarios: no renombrarlos). Test: sección "20" de `node scripts/test-platform-migration.js`.
- **Fueguito con reference estable (#129d):** el premio en plata viaja con `vip-fire-<FireStreak.pendingCashRewardId>` (id guardado
  ANTES de llamar a la plataforma). `ambiguous` ⇒ `cashRewardHolds` + `_alertMoneyAmbiguous`, nunca de vuelta a "pendiente"; el
  reintento usa la MISMA reference. Un premio en plata nuevo sigue ese patrón. El bono manual (`/api/admin/bonus`) quedó como estaba.
- **Alta pública = nunca vincular (#135, réplica #279c de BUFFALOGIROX):** `/api/auth/register` y `/api/auth/register-quick` rechazan
  (400 `USERNAME_TAKEN`) un `alreadyExists` de la JUGAYGANA vieja ANTES de crear nada local; toda alta pública nueva hace lo mismo
  (las del personal pueden vincular). Test: `node scripts/test-signup-no-link.js`.
- **Altas en jugaygana.io nunca vinculan (#129c):** toda ruta que cree usuarios para clientes con `_newUsersOnPartner()` prendido usa
  la rama `_regOnPartner` de `/api/auth/register` (hoy también `/api/auth/register-quick`) y rechaza con 400 si
  `girox.createPlatformUser` no tuvo éxito (`USERNAME_TAKEN` si ya existe): jamás crear la cuenta local "vinculada" a un nombre que
  ya existe allá (es de otra persona). En el pago de un retiro, para un mudado la respuesta OK de jugaygana.io ya confirma el
  descuento (`_deductChipsAtConfirm`); no volver a exigirle la baja de saldo.
- **Avisos de la mudanza (#129c):** el motor avisa por socket SOLO a la sala `admins_general` (`kind:'mudanza'`) y lo que persiste
  es el contador del ítem 🚚 Mudanza (`plat.migrationAttention`, `GET /api/admin/platform/status[?only=attention]`). Un estado nuevo
  de la mudanza que necesite a una persona se suma a `migrationAttention` (con consulta por índice) y a `_mudAttentionPaint`.
- **Rollover por tipo de regalo (#129, #205 de la fuente):** todo regalo/bono nuevo pasa `opts.rolloverFlow` (`refund`/`fire`/
  `roulette`/`bonoAuto`/`bonoManual`/`sorteo`, o uno nuevo sumado a `GIFT_ROLLOVER_FLOWS` en server.js) a
  `plat.creditUserBalance(Verified)/makeBonus`; el owner lo prende/apaga en COMANDOS. Sin flujo cae al rollover global.
- **Regalo a un jugador con bono activo = UNIFICAR (#129, #222 de la fuente; solo jugaygana.io):** con rollover > 0,
  `girox.creditGift` otorga un bono por `bonus_locked + regalo` (`result.mergedOld` / `mergedTotal`); modo en
  `Config['bonusRolloverGlobal'].fallback` (`merge` | `deposit` | `bonus0`). **Nunca usar `mergedTotal` como monto del regalo** en la
  contabilidad local. Todo regalo nuevo guarda `..._giftMeta(result)` (o `_giftMetaFields` dentro de su `metadata`) y manda
  `opts.description` empezando por el TIPO en mayúsculas (`REEMBOLSO…`, `REGALO — …`, `BONO…`, `COMISIÓN…`, `DEVOLUCIÓN…`). Quien
  escriba `bonusRolloverGlobal` conserva `fallback`. Test: `node scripts/test-gift-fallback.js`.
- **Corte fijo 1-ene-2027 (#129, #204 de la fuente):** desde esa fecha un usuario mudado NO suma lo jugado en la JUGAYGANA vieja
  (reembolsos / referidos): `OLD_NETWIN_CUTOFF_MS` en `platform.js`, hardcodeado a pedido del owner ("irremovible"). No convertirlo
  en config ni moverlo sin que lo pida.
- **Plata automática nueva → `plat.creditUserBalanceVerified`** (#129; para un usuario de la vieja es
  `jugaygana.creditUserBalanceVerified`: verifica por
  saldo, nunca reenvía a ciegas). Si devuelve `ambiguous:true`: NO liberar la reserva,
  NO reintentar, llamar a `_alertMoneyAmbiguous`. **#129k:** `jugaygana.creditUserBalance` (reembolsos / ruleta / fueguito /
  bonus manual) ya NO reenvía a ciegas: es la misma función que la Verified y también devuelve `ambiguous` ⇒ todo llamador de
  `plat.creditUserBalance` / `plat.makeBonus` lo trata igual (frenar + alerta), sea de la vieja o de jugaygana.io. En un cliente de
  plata, HTML y toda respuesta sin formato se evalúan ANTES que `isSessionError` (da true para HTML): no volver a poner "sesión
  inválida → renovar y reenviar" primero. Test: `node scripts/test-credit-no-blind-resend.js`.
  **#129l:** ese crédito tiene un presupuesto de ~45 s (`CREDIT_BUDGET_MS`; agotado con un intento dudoso ⇒ `ambiguous`) y
  `ensureSession()` un enfriamiento de 30 s tras 3 logins fallidos: no quitarlos sin medir. Una ruta HTTP nueva que regale DESPUÉS de
  otra operación ya hecha (como el bonus del agente en la carga manual, bloque `// ===== #129l BONUS DEL AGENTE`, no renombrar) lo
  espera con tope (`LOTE_MANUAL_WAIT_MS` + cierre en segundo plano) y nunca dice "reintentá" si quedó ambiguo o pendiente.
  **#129m:** un pendiente que quedó sin cierre (el proceso murió) lo avisa UNA vez el barrido `_agentBonusPendingSweep` (bloque
  `// ===== #129m BONUS DEL AGENTE`, no renombrar): **solo marca y avisa — nunca hacerlo acreditar ni reintentar**, y no bajar los
  2 minutos de espera (pisaría al cierre normal). `/api/admin/bonus` contesta 409 `BONUS_PENDING` si el cliente tiene un bonus de
  carga sin cerrar (15 min) salvo `force:true`. Todo cierre nuevo de un bonus de carga deja `metadata.depositTxId` en su Transaction.
  Test: `node scripts/test-agent-bonus-bounded.js`.
- **Referidos** (#105): la comisión es % sobre el NETWIN y la tasa sale SIEMPRE de
  `referralTierService.resolveReferralRate(user)` (override > niveles por referidos
  activos > % plano editable). Nada de premios en plata por cantidad de referidos.
- **Ruleta diaria v2** (#113): premios/gates en `Config['dailyRoulette']` (`enabled` default
  OFF). El premio en % se canjea en la carga con `_applyDailyRoulettePctOnDeposit` (antes del
  lote; una carga = UN bono automático). Todo premio deja `Transaction` `source:'daily_roulette'`.
- **Lotes con regalo** (#103, `NotifBatch` + PromoBonus `sourceRuleCode:'lote'`): el %
  automático se engancha en `/api/admin/deposit` (solo si el agente NO puso bonus) y en
  `hgcashAutoCarga`; una carga = como mucho UN bono automático. Los bonos de lote están
  exentos del tope de 30%. Detalle en `docs/ARCHITECTURE.md` §5 y §9.
- **Bonos automáticos APAGADOS por flags** (owner 2026-06-24): `INACTIVIDAD_DISABLED`
  y `BONUS_STRATEGY_DISABLED` (server.js) + `CHARGE_BONUSES_DISABLED`
  (notificationRulesService) + bonos de encuesta con `bDays=[]`. Tope 30% en TODO lo
  automático (cap de lectura en `_getActivePromoBonus` incluido).
- **Bono general de carga (#127, réplica #267/#268/#270 de BUFFALOGIROX):** `Config['generalDepositBonus']` (COMANDOS → 🎉, APAGADO por
  defecto, fecha de fin obligatoria, se apaga solo; exento del tope 30% como los lotes). Se decide ANTES de cargar con `_generalBonusPlan`
  (va EL MAYOR contra el bonus del cajero o el primer bono de la cascada; tope de saldo con lectura de 3 s) y se acredita DESPUÉS con
  `_applyGeneralBonusOnDeposit` (crédito verificado aparte; ambiguo = alerta). Si gana, la cascada (bono app / ruleta / historia / lote)
  NO corre ni se consume. Un bono automático NUEVO en la carga tiene que sumarse a `_peekAutoBonusCompetitor` (mismo orden que la
  cascada) y respetar `_gbWin` / `_hgGbWin`. **#129b (dos plataformas):** el saldo previo se lee con `plat.getUserBalance` (un saldo con
  `migrating:true` = "SIN revisar", nunca $0); para un usuario `partner` el plan respeta `bonus.fixed_min` / `fixed_max` de jugaygana.io
  (`belowMinNote` / `clipNote`) y lleva `rolloverX` = el rollover PROPIO del bono general (`Config['generalDepositBonus'].rolloverX`,
  null = el del flujo `bonoAuto`; quien escriba esa config lo conserva). En la JUGAYGANA vieja no hay rollover. La Transaction guarda
  `giftMeta: _giftMetaFields(res)` y el monto contable es SIEMPRE el pedido. Test: `node scripts/test-general-bonus.js`.
- **Sorteos (#128, réplica #271–#271d de BUFFALOGIROX adaptada a JUGAYGANA):** interruptor `featureFlags.sorteos` (APAGADO de fábrica) +
  `Config['sorteos'].enabled` (también apagado). Todo el server vive en UN bloque (`// ===== #271 SORTEOS` … `// ===== fin #271 SORTEOS =====`,
  marcas de la fuente: el test lo corta por ahí): ruta/cron nuevo de sorteos va adentro y respeta `_sorteoGate` / `_sorteosOn()`. Los puntos
  salen del APOSTADO de JUGAYGANA (`royalty-statistics` → `total_bets`, UNA consulta por jugador, por
  `referralRevenueService.getUserWageredForDateRange` — función sólo de sorteos, estricta y sin logs; NO usar `getUserNetwinForDateRange`
  acá): en serie, tope CONSERVADOR por pasada (`SORTEO_STATS_MAX`=400, mismo host que mueve la plata) en UNA cola global entre sorteos
  (anotados primero, por "hace más que no se intenta"); una consulta que falla NO toca lo guardado y un 200 sin totales NO es "apostó 0" —
  no subir el tope ni paralelizar sin medir. Un regalo/bono nuevo tiene que entrar en `SORTEO_GIFT_MATCH` (los reembolsos y el bono manual
  se guardan sólo con `username`: el agregado ya suma por id y por nombre). La huella automática del 1° premio espera las lecturas finales
  de los ANOTADOS, como mucho 24 h (`FINAL_WAIT_H`); si se tocan esos tiempos, mantener `revealAt` ≥ huella + 12 h y las Bases al día. El registro
  `Config['sorteodraws']` se escribe POR CAMPO y condicional, nunca el objeto entero. **Premios en plata SOLO por
  `POST /api/admin/sorteos/:key/pay`** (por la fachada: `plat.creditUserBalanceVerified` con reference fija `vip-srt-…`,
  `rolloverFlow:'sorteo'`, `description` `REGALO — Premio del sorteo — …` y `noRetryAfterAmbiguous`; la reference solo deduplica en
  jugaygana.io, en la JUGAYGANA vieja NO): pago en pasos
  `sending` (antes de mandar) → `credited` → Transaction `srt-<ref>` → `paid`. Un resultado ambiguo / excepción / intento a medias / error que no sea un rechazo explícito
  (`SORTEO_CLEAN_REJECTS` y sin `hadAmbiguousAttempt`) deja el
  premio `blocked` (+ `payErr` VERIFICAR + `_alertMoneyAmbiguous`) y SOLO el admin general lo destraba con `…/pay-resolve` ("ya entró" /
  "no entró"). No agregar reintentos automáticos, no marcar `credited` sin confirmación, no soltar `sending` salvo rechazo limpio, no permitir
  "no entró" antes de 20 min del envío (`SORTEO_SENDING_FRESH_MS`) ni nunca con `blocked.entered`, no quitar el latido del lock del pago.
  Un id de JUGAYGANA faltante se busca con `jugaygana.lookupUserOrError` (no `resolveJugayganaUserId`: confunde "falló" con "no existe"). Detalle en
  `docs/ARCHITECTURE.md` §13. Tests: `node scripts/test-sorteos-{rules,server,front}.js`.
  **#129b (dos plataformas):** lo apostado de un jugador `partner` = jugaygana.io (por lote, `plat.getPartnerPlayStats`, `_sorteoPartnerStats`)
  + el tramo de la vieja anterior a su mudanza (misma cola y lector estricto de siempre; `plat.readsOldPlay` decide si se lee; desde el
  corte fijo 1-ene-2027 no). Queda en `SorteoScore.stat` (`oldWag` / `newWag`: **nunca bajan**; una lectura menor es una lectura fallida)
  y un jugador `platformMigrating` no se lee en esa pasada. En el pago: `code:'migrating'` o `User.platformMigrating` = no se mandó nada
  (502, sin frenar ni alertar); `duplicate` = ya había entrado (se anota, no es pago doble); un premio frenado guarda la plataforma del
  INTENTO (`blocked.platform`) y el panel avisa dónde verificar (`holdUsers`). Marca aparte `_sorteoEnteredGet(ref)`
  (`Config['srtentered_<ref>']` + memoria) cuando la plataforma confirmó y el acta no dejó anotar: **todo camino nuevo que libere o
  reintente un premio la consulta primero**. Test: `node scripts/test-sorteos-platform.js` (además de los tres de siempre).
- **Registro compartido entre apps (#137, réplica del #251 de AUTOREEMBOLSOSjygactivo; APAGADO de fábrica, llave `sharedLedger` +
  `Config['sharedLedger'].mode` `warn`|`block`):** todo camino NUEVO que acredite una transferencia del banco llama a `_sharedClaim` justo antes
  de `plat.depositToUser` y suelta (`_sharedRelease`) SOLO si la carga seguro no salió (`_sharedSureNotIn(result)`; a mano, por `_sharedReleaseManual`). No
  cerrar solo algo con `_sharedOwnDoubt` (#137b). Decide solo ENTRE apps: no reemplaza a `claiming` ni a `HgcashCharge`. `src/services/sharedLedger.js` es el protocolo común (copia byte a byte del origen) y
  `_normName` / `_bankFromKey` / el formato de `movementId` también: cambiarlos acá solo rompe el reconocimiento entre apps. `BANK_SHARED_URI` va
  en los secrets, nunca en el repo, el panel ni un log; cada app con nombre distinto. No renombrar `// ===== #251 REGISTRO COMPARTIDO` / su
  `fin`. Detalle en `docs/ARCHITECTURE.md` §16. Test: `node scripts/test-shared-ledger.js`.
- **CBU por DNI (#130, réplica del #242 de la fuente; APAGADO de fábrica, llave `dniCbu` + `Config['dniCbu']`):** todo lugar NUEVO que
  le muestre o le valide el CBU a un cliente pasa por la función central `_cbuForUser(userId)` (nunca `getConfig('cbu')` directo). El
  especial vive solo en `Config['dniCbu']`: no sumarlo a `Config['cbu']`, a la rotación ni a las cuentas de un banco (es una cuenta SIN
  carga automática). `User.dni` guarda SIEMPRE el DNI (nunca CUIT/CUIL), sale solo de `dniCbu.dniFromIdDoc` sobre un campo de ORIGEN,
  jerarquía manual > banco > comprobante, sin pisar. **Defensas que no se aflojan sin el owner:** el banco enseña solo con la carga
  AUTOMÁTICA de una entrante (`LINK_SOURCES` / `LINK_STATES`; acá = `auto_charged` + `matchedComprobanteId`, vía `_dniCbuLinkView`: **un
  camino nuevo que escriba `auto_charged` o vincule un comprobante a mano tiene que dejar su propio `chargeSource` ≠ `'auto'`**; nunca
  una carga a mano ni un saliente); el comprobante solo si el DESTINO leído es una cuenta nuestra y el origen / ordenante no somos
  nosotros; Finpro solo con clave de origen inequívoca o la marca `fromCUITSource`.
  Sin la lista automática de documentos NUESTROS (`own.autoOk === false`) ninguna fuente automática aprende (`own_unknown`, #242c/d).
  IA de comprobantes: con documentos pedidos `rawText` va por lista blanca (`_safeRawText` / `_RAW_KEYS`, nunca el texto crudo) y
  el rescate `_firstJsonObject` exige `es_comprobante`; el camino apagado y `parseJsonLoose` no se tocan. Aprender el DNI va SIN
  `await` en los flujos de carga. Los campos `dni*` / `cbuMode*` son `select:false`: no mandarlos a la app, a publicistas ni a un log en claro (`maskDni`); las
  notas internas del chat no llevan el DNI (las ve `comunidad`). No renombrar `// ===== #242 CBU POR DNI` /
  `// ===== fin #242 CBU POR DNI =====`. **#132 (réplica #244):** hasta 3 cuentas especiales con tope diario / mensual que rotan
  (`dniCbu.pickAccount`, sin estado); lo cargado sale de las cargas MANUALES marcadas con `_dniCbuDepositAcct` (`metadata.dniCbuAcct`):
  un flujo nuevo de carga manual tiene que marcarlas. Detalle en `docs/ARCHITECTURE.md` §15. Test: `node scripts/test-dni-cbu.js`.
- **Multi-instancia (AWS EB):** los crons son `setInterval` en CADA instancia; su
  idempotencia depende de índices únicos (EncuestaFire.slotKey, InactividadFire.fireKey,
  HgcashCharge.chargeKey, DailyRouletteSpin userId+dateKey). No quitar esos índices.
- **Front frágil:** cientos de `onclick` inline dependen de funciones en `window.*`
  (no renombrar exports sin actualizar el HTML/strings). Tabla de usuarios del panel
  acoplada a `USERS_LIST_FIELDS` del backend (columna nueva ⇒ sumar campo al select).
  Los script/link de `public/index.html` llevan `?v=N`: al cambiar HTML y JS JUNTOS,
  bumpear `?v` y `CACHE_VERSION` del SW al mismo número (sin eso, una carga corre
  HTML nuevo + JS viejo cacheado). Detalle completo en `docs/ARCHITECTURE.md` §7.

- **Interruptores de funciones (#115, réplica de PICA ROJA vía CARGASGIROX):** `src/services/featureFlags.js`
  → `Config['features']` `{datosIa, fraudRadar, notifCenter, autopilot, stories, legacyNotifs, sorteos, dniCbu, sharedLedger}`, **todo OFF por
  default**, se prende desde COMANDOS → "🧩 Funciones" (las de banco, `featureFlags.BANK_KEYS` = `dniCbu`, `sharedLedger`, desde 🏛️ Bancos —
  Configuración → "🔌 Funciones de banco", #131). Toda ruta/cron de esas funciones consulta
  `featureFlags.isOn()` (404 `FEATURE_OFF` / no-op). `legacyNotifs` gatea el sistema de notificaciones automáticas
  ANTERIOR (reglas, encuesta, `_runDueSchedules`); lo manual no depende de él. Registro:
  `Config['registrationMode']` `open` (default) | `invite` (403 `INVITE_ONLY` sin referido/campaña; aviso
  `/sys_register_invite`). `GET /api/config/access` es público y lo pide la PWA al arrancar.
  Tanda 2 (#116): `fraudRadar.js` (sin stats de juego: JUGAYGANA no tiene consulta por lote) y `datosIaService.js`
  (rutas `/api/admin/datos-ia/*` con clave propia `x-datos-pin`; configs con `getConfig`/`setConfig`).
  Tanda 3 (#117): **Historias** (`Story` + `storyAutopilot`/`storyImage`, sin slot de la semana ni VIP/deportes): el bono
  "+X%" de una historia se aplica en la carga con `_applyStoryBonusOnDeposit` (mismo contrato que el % de la ruleta:
  manual sin bonus del agente + hgcash, antes del lote; source `story_bonus`). En el panel `deleteStory`/`submitNewStory`
  son de las historias de INFLUENCERS: las de la app se llaman `*AppStory`. El SW reenvía `data.url` de la push (`vip-open`).
  Tanda 4 (#118): **Centro de avisos** (`notifCenter`: recorrido `retentionJourney`, avisos del reembolso con netwin POR
  JUGADOR vía `referralRevenueService`, revisión semanal, `User.notifPrefs` + `prefsFilter`) y **piloto automático**
  (`autopilot`: `ScheduledCampaign.autoKey`, 19 h, 3 tandas, `appOnly`). `_resolveNotifBatchAudience` es un wrapper
  (`appOnly/monthlyCap/dailyCap/rotGroup`) sobre `…Base`; `NotifBatch.giftType 'none'` = sólo aviso. Un lote/push automático
  nuevo tiene que llevar `data.kind` ('promo'|'personal') para respetar las preferencias del cliente.

- **Lotes y Cronograma (#110):** el POST `/api/admin/notif-batches` es un wrapper de
  `_createNotifBatchFromBody(body, user)`; cualquier validación/efecto nuevo del lote va en esa
  función (así lo heredan las campañas programadas). Las rutas del cronograma son
  `/api/admin/cronograma*` porque `/api/admin/campaigns` YA es de publicistas: no reusar ese path.
  El compositor push (`/api/notifications/send-batch`) es un wrapper de `sendBatchPush` en
  `notificationRoutes.js` (misma regla: lo nuevo del envío va en la función).
- **Cuentas hgcash (hasta 3, #121 — réplica #223/#223b de CARGASGIROXactivo):** hasta 3 cuentas cargadas desde el
  panel (cifradas en `Config['hgcashAccounts']` con clave derivada de JWT_SECRET; panel > SSM; lo de una sola cuenta de antes se
  migra solo a `a1`) y UNA activa que se rota con el botón "USAR ESTA" (card "🏦 Cuentas hgcash" de la sección **🏛️ Bancos — Configuración** del panel, #122, debajo de Comandos, solo admin general;
  la pueden tocar admin/depositor/withdrawer). La activa paga y es lo que ve el cliente (al activar se reescribe `Config['cbu']`);
  **las cargas entran por TODAS** (el webhook acepta cualquiera de los secretos y etiqueta `BankMovement.accountKey`) salvo que el
  panel diga "solo la en uso" o pause una cuenta (`incomingMode` / `incomingEnabled` → `_hgAccountReceives`; lo pausado queda pendiente en Movimientos del banco,
  no se carga solo — todo matcheo automático nuevo tiene que respetar `_hgMovementAutoOff(m)`). Un pago recuerda su cuenta
  (`hgAccountKey`): toda consulta nueva a hgcash sobre un pago existente tiene que pasar `_hgTokenFor(x.hgAccountKey)`, y todo
  flujo nuevo que pague tiene que guardar `hgAccountKey: _hgActiveKey`. No volver a leer `process.env.HGCASH_API_TOKEN` directo:
  usar `hgcashPay.getToken()` / `_hgcashWebhookSecretEntries()`.
- **Dos bancos con API: hgcash y Finpro (#123 — réplica #202–#216 de AUTOREEMBOLSOSjygactivo):** tres llaves en
  **🏛️ Bancos — Configuración → 🏦 Bancos automáticos**: por dónde ENTRAN las cargas (`hgcash.enabled` / `Config['finpro'].enabled`), por dónde
  SALEN los retiros (`getBankProvider()`) y qué cuenta VE el cliente (`getBankShown()`: solo ese banco reescribe `Config['cbu']`, y al
  reescribirlo NO se hereda nada de la cuenta anterior). Las cuentas Finpro (`Config['finproAccounts']`, cifradas, panel > SSM) funcionan como
  las de hgcash: una EN USO, las otras de respaldo. Reglas: un pago existente se consulta con **`_fpCtxFor(p.fpAccountKey)`**, nunca con la
  cuenta en uso; todo flujo nuevo que pague por Finpro guarda `fpAccountKey`; `_hgMovementAutoOff(m)` cubre los dos bancos (seguir usándolo);
  un `BankMovement` sin `provider` es de hgcash; **nunca se reenvía un lote de Finpro sin respuesta** (se consulta con `_finproSyncPayout`);
  un texto nuevo sobre una carga usa `_bankLabel(m.provider)`; `handlePayoutStatusWebhook(p, provider)` ignora avisos de un banco distinto
  a `payout.paidVia` (DONE cruzado = alerta "POSIBLE PAGO DOBLE") y un `ERROR` tardío solo actúa sobre pagos `paying`. Una cuenta no se guarda
  sin CBU/CVU de 22 dígitos + alias, y no se editan credenciales/CVU ni se borra una cuenta con pagos `paying` suyos. Las credenciales NO van
  en el repo. El HTML del panel no debe repetir ids (el bloque hgcash estuvo duplicado entre COMANDOS y Bancos — Configuración). En este repo
  NO hay `plat.*`, bandeja del banco, cierre diario ni Telegram (`telegramAlert` es un stub inerte): la plata va por los clientes JUGAYGANA
  de siempre. Detalle en `docs/ARCHITECTURE.md` §11. Tests: `node scripts/test-finpro-accounts.js` y `node scripts/test-finpro-webhook.js`
  (recortan bloques reales de server.js por marcadores de texto: `const FINPRO_DEFAULTS`, `async function _banksPayload`,
  `const _finproLastProcessByCvu`).
- **Pagos de retiros: candado anti pago doble (#125 — réplica #219–#221 de AUTOREEMBOLSOSjygactivo, incidente 2026-11-20 analizado allá):**
  la idempotencia del banco solo vale dentro de UNA cuenta. Todo camino que mande un retiro llama a `_payoutResendGuard(...)` antes de
  reclamarlo, `_payoutNoteSend(...)` justo antes del POST al banco y `_payoutNoteResult(...)` con la respuesta. En hgcash el token va
  EXPLÍCITO (`createCashOut({ token })`, cuenta fijada al empezar el pedido), nunca el global de "la cuenta en uso". No aflojar la espera de
  2 minutos ni dar por "rechazado" un envío sin respuesta clara. Test: `node scripts/test-payout-guard.js`.
- **Retiro "VERIFICANDO" (#125):** un envío a hgcash sin respuesta clara deja el retiro `failed` + `hgSendUnknown` + `verifyUntil` (3 min):
  el pago pudo haber salido. Toda ruta que pague, marque pagado, rechace o descarte un `PendingPayout` llama a `_payoutVerifyBlock(payout)`
  primero. El cartel del chat (`?status=chat`) muestra también EN PROCESO y FALLADO: no volver a esconderlos.
- **Salientes del banco SIEMPRE vinculados (#125):** una salida que el banco informa sin vínculo a un retiro (`outKind:'unknown'`; el webhook
  de hgcash la clasifica por el `externalID`) dispara `_alertUnknownOutbound` ("POSIBLE PAGO DOBLE" en el chat; acá sin Telegram: el stub).
  Todo flujo nuevo que saque plata del banco tiene que mandar su `externalID` / dejar `payoutId`, o va a alertar en falso. Un pago confirmado
  por Finpro manda `maybeSendFinproReceipt` (comprobante en texto con COELSA, `/sys_payout_receipt_finpro`). Detalle: ARCHITECTURE §11.9–11.13.
- **De qué cuenta sale un retiro (#126, #223 de la fuente):** lo decide `_payoutPickSource` (elegida para ese retiro >
  `Config['payoutSource']`: en uso / fija / la de más saldo) y queda en `req._paySrc`; los dos caminos de pago usan ESA cuenta, no "la
  que está en uso", y el candado recibe la cuenta REAL que paga. Un token de hgcash puede ver varias cuentas: la de un perfil la resuelve
  `_hgPickApiAccount` (fijada a mano > CBU > titular); nunca volver a tomar "la primera de la lista" ni saltar sola a otra cuenta tras
  un fallo. Todo envío pasa la cuenta REAL del banco a `_payoutNoteSend` / `_payoutResendGuard` (`lastSendAccountId`, #126c); un pago
  nunca usa "la cuenta del último movimiento" como respaldo; al cargar un token el id sale de `_hgIdForNewToken`. Para titulares usar
  `_hgNameKey` / `_hgNameContains` (no `_normName`, que es identidad bancaria). Detalle en `docs/ARCHITECTURE.md` §11.4b. Test: `node scripts/test-payout-source.js`.
- **Rotación automática de cuentas (#123, #207 de la fuente):** `_bankRotationTick` puede cambiar SOLA la cuenta en uso (y, entre bancos,
  `bankShown` / `bankProvider`). Nada debe asumir que la cuenta en uso es la misma que hace un rato: seguir usando `hgAccountKey` /
  `fpAccountKey` del pago. Un banco o cuenta nuevos se suman a `_rotSlots()` / `_rotProbe` / `_rotSlotBlocked`. Todo apagado por defecto;
  el tope del mes no da vueltas. Test: `node scripts/test-bank-rotation.js`.

## Flujo de trabajo del asistente

1. Leer `WORKLOG.md` al iniciar.
2. Hacer el cambio. Validar sintaxis (`node --check` en archivos tocados) **y, si se
   tocó `server.js`, correr `node scripts/check-tdz.js`** (detecta usos de nivel
   superior antes de su `require` y rutas antes de `const authMiddleware`: `node
   --check` NO los ve y tumban el server al arrancar). No hay node_modules local,
   así que no se puede correr el server; sólo syntax check.
3. Actualizar `WORKLOG.md`.
4. Commitear y pushear a `main` cuando el owner lo pida (o si pidió "todo seguido").

## Reglas permanentes del owner (valen en TODOS sus repos)

- **Todo lo de BANCO / CBU se activa desde 🏛️ Bancos — Configuración (owner, 2026-12-15):** "quiero que todo lo que sea BANCO, CBU,
  etc. se active desde BANCOS CONFIGURACION así está todo separado correctamente". Una llave o tarjeta nueva de banco / CBU va en esa
  sección, nunca en COMANDOS (llaves: sumar a `featureFlags.BANK_KEYS`, bloque "🔌 Funciones de banco"). Hoy: CBU por DNI (#131) y el registro compartido (#137).
- **CBU por DNI (owner, 2026-12-06):** el DNI del cliente se guarda SIEMPRE como DNI (nunca CUIT/CUIL) y solo del documento de QUIEN
  ENVÍA (nunca del titular / banco que recibe); ante la duda no se guarda nada. El comprobante es fuente válida y activa el CBU especial
  por sí solo ("no va a pasar nunca q fingan un dni falso"). Sin DNI conocido ⇒ el CBU de todos. No cambiarlo sin que el owner lo pida. Y nunca
  se le anota a un cliente el documento de una cuenta NUESTRA ni el de un tercero por un vínculo hecho a mano ("que no sea un descontrol").
- **Sorteos — quién ve y quién toca (owner, 2026-12-05):** la sección Sorteos del panel la pueden VER todos los roles del panel; configurar y acreditar premios, solo el admin general (sea o no el owner). No restringir la lectura ni abrir la escritura sin que lo pida.
- **Reenvío de webhooks de hgcash (owner, 2026-12-05):** el destino por defecto del reenvío (a otra app) es INTENCIONAL: sirve para usar la misma cuenta hgcash en dos apps. No quitarlo ni cambiarlo sin que el owner lo pida.

- **Bono general de carga: el % lo elige el owner (owner, 2026-12-04):** el bono general NO lleva el tope de 30% de los bonos
  automáticos ni ningún otro tope de % fuera del rango del panel (1–200%): se configura el bono que el owner quiera. Y va en TODA carga
  manual (también correcciones/devoluciones hechas desde el modal de carga): NO agregar un tilde "sin bono general". No cambiar ninguna
  de las dos cosas sin que el owner lo pida.
- **AUDITAR ANTES DE REPLICAR (owner, 2026-11-25):** cuando un cambio se va a replicar a los demás repos con subagentes,
  ANTES se lanza un subagente auditor independiente que revise errores al detalle y en profundidad sobre lo implementado en el
  repo de origen (se le da el diff y el código, no la conclusión). Recién con sus hallazgos corregidos se replica — y conviene
  hacerlo también antes de decirle al owner que despliegue. Motivo: un subagente que replicaba encontró un error ya desplegado
  (una `function` nueva con el mismo nombre que otra existente, que la pisaba por hoisting). Chequeo mínimo propio antes de cerrar
  un cambio en `server.js`: buscar declaraciones `function` duplicadas
  (`grep -oE '^(async )?function [A-Za-z0-9_$]+' server.js | awk '{print $NF}' | sort | uniq -d` tiene que salir vacío);
  ni `node --check` ni los tests lo avisan.
- **El "reembolso en vivo" (cashback acumulativo) NO se usa (owner, 2026-11-25):** está apagado en todas las apps y no se va a
  usar. No plantear riesgos, pendientes ni trabajo sobre ese flujo salvo que el owner lo pida.
- **NADA SOLO EN LA MEMORIA LOCAL (owner, 2026-11-25):** el owner trabaja en Tails y al reiniciar se borra todo lo local,
  incluida la memoria del asistente (`~/.claude/...`). Toda regla, preferencia o dato que el owner pida recordar se escribe
  en ESTE archivo (sección "Reglas permanentes del owner"), se commitea y se pushea en el momento — y si vale para todas sus
  apps, en el `CLAUDE.md` de TODOS sus repos. La memoria local sirve, a lo sumo, de copia dentro de la misma sesión.
