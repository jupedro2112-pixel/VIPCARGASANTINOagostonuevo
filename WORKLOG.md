# WORKLOG — Estado vivo del proyecto

> Se actualiza tras cada cambio significativo (ver regla en `CLAUDE.md`). El detalle
> commit por commit está en `git log --oneline`. Esto captura decisiones, umbrales de
> negocio y pendientes que NO se ven leyendo el código.
>
> **Última actualización: 2026-12-16**

## Sesión 2026-12-16

### 👥 Registro compartido: lista de quiénes usan el mismo comprobante en varias apps (2026-12-17)

Pedido del owner: ver quiénes son, SIN bloquear a nadie. Botón en la tarjeta del registro (🏛️ Bancos — Configuración), solo admin general:
`GET /api/admin/shared-ledger/repeats` → `sharedLedger.repeats()`. Es la misma lista en todas las apps conectadas. Sale de los avisos
(`events`, 60 días) y de la colección nueva `repeats` (180 días) de la base común. Cuenta comprobantes (`ref`), no avisos; distingue "lo mandaron
en las dos" de "la transferencia ya la tenía la otra app"; las devueltas no entran. Solo lectura: no colgarle bloqueos sin que el owner lo
pida. No cubre: dos cuentas de la MISMA app, ni la segunda cuenta de una app con un comprobante ya repetido ahí (eso sale como nota en el chat).
Auditado; las correcciones de la auditoría se probaron pero no se re-auditaron. Sin probar contra un Mongo real ni en un navegador.

### 🔗 Registro compartido: avisa al llegar el comprobante si esa transferencia ya se cargó en otra app (2026-12-17)

Prueba del owner: el mismo comprobante en PICAROJA (23:29) y en PAUTANUEVA (23:46), los dos en "frenar": la segunda no avisó y decía "cargá a
mano". `_sharedReceiptCheck` solo miraba si el COMPROBANTE estaba anotado en otra app (los que llegaron antes de prender el registro no están).
Ahora mira también la TRANSFERENCIA por su COELSA (`lookup`): "YA SE CARGÓ / está tomada en X". Solo avisa: el freno de la carga no cambió.

### 137b. 🔗 Registro compartido: correcciones de la auditoría independiente (réplica del #251d y puntos propios). Sigue APAGADO

- **Forzar con dos transferencias iguales:** cada una se reclama antes de usarla (`excludeIds`, lista); las tomadas se saltean con su nota.
- **A mano ANTES del aviso del banco:** con UN solo comprobante de ese monto y con COELSA, queda anotada como cargada (no si se forzó).
- **Banco en modo sombra:** con el registro prendido, la carga a mano también cuenta lo `shadow_matched` de las últimas 24 h. Apagado, nunca.
- **Atraso en la sincronización:** se anota primero lo más nuevo.
- **La carga a mano no suelta un reclamo que está usando la automática de acá:** suelta solo si la transferencia sigue como la vio.
- **Intento propio sin resolver** (`chargeAttempts > 0` o texto de duda) que otra app ya cargó: no se cierra como duplicada; queda con aviso
  "POSIBLE CARGA DOBLE" (una vez) y el 409 lo dice. Si el cajero fuerza, se cierra conservando la duda.
- **Carga a mano sin respuesta clara:** deja "SIN CONFIRMAR: verificar en la plataforma" en la transferencia.
- **"🔓 Soltar"** limpia el texto si la otra app ya la había soltado, y dice si está libre, cargada o tomada hace poco. La carga a mano
  correcta también limpia "tomada (sin terminar)…".
- **Rechazo seguro** (`_sharedSureNotIn`): no lo es un código `http_…` (salvo 422) ni un HTTP 403 / 408 / 409 / 425 / 429 de jugaygana.io.
- **`_sharedMode` lee la llave directo de la base:** una primera lectura fallida ya no deja la función apagada 30 s. Se quitó `readFailed()`.
- **Quedan:** el caso `rate_limited_local` tras un envío sin respuesta (el owner decidió dejarlo); una carga a mano en duda SIN transferencia en la
  bandeja no deja nada en el registro; entre mirar la transferencia y soltar el reclamo hay un instante sin candado.
- Test: `node scripts/test-shared-ledger.js` (100). Panel v69.
- **Segunda auditoría (aprobada: apagado, aviso y, tras unos días en aviso, frenar).** Últimos dos detalles: el MISMO comprobante mandado
  dos veces cuenta como uno al anotar su COELSA, y "Soltar" solo libera reclamos de OTRAS apps (uno propio puede ser de una carga en duda).

### 137. 🔗 Registro compartido de transferencias entre apps (réplica del #251 / #251b / #251c de AUTOREEMBOLSOSjygactivo) — APAGADO de fábrica

Las apps del owner comparten banco y ninguna sabía si otra ya había cargado la misma transferencia. Ahora todas anotan en una base de
Mongo chica y aparte (`BANK_SHARED_URI`, en los secrets) qué transferencia están cargando o ya cargaron. Llave `sharedLedger` en 🏛️ Bancos
— Configuración; modo `warn` (de fábrica: avisa y carga igual) o `block` (frena). Apagada, las cargas son las de siempre.
- **Protocolo igual al del origen:** `src/services/sharedLedger.js` es copia byte a byte; claves `c:<COELSA>` / `m:<banco>:<movementId>` y
  hash del titular con los mismos valores (el test los tiene fijos).
- **Reclama:** la carga automática (hgcash, Finpro y sus reintentos, todas por `hgcashAutoCarga`) y la carga manual. Suelta solo si seguro no salió.
- **Distinto del origen (esta app no tiene asignación desde la bandeja ni se elige la transferencia en la carga manual):**
  - Lo frenado queda en revisión y se resuelve con una **carga a mano** a ese cliente por el mismo monto (o "🔓 Soltar" antes).
  - La manual busca la transferencia con el criterio de siempre (`_hgManualCandidate`, solo lectura), la reclama antes de la plataforma y
    consume ESA; forzada, no la consume. El cajero siempre puede confirmar que es otra transferencia.
  - La JUGAYGANA vieja acá contesta "fallo" también cuando no se sabe: `jugaygana.depositToUser` marca esos casos con `notConfirmed`
    (marca inerte) y el reclamo NO se suelta.
  - `featureFlags.isOn` contesta "apagado" si la base falla: el registro conserva el último modo conocido (ver 137b).
  - Los avisos por Telegram no salen (esta app no tiene): quedan en el chat y en la tarjeta 🔗.
- **No se replicó** la carga sin comprobante (#252) ni el #253: el reintento tras una excepción en `hgcashAutoCarga` sigue como estaba.
- **Límites:** transferencias sin vincular al cliente y sin comprobante legible, cargas por una suma de varias transferencias, modo sombra
  (`shadow_matched` no se consume al cargar a mano: ya era así) y Finpro sin COELSA con distinto id en cada app.
- **Para prenderlo:** `BANK_SHARED_URI` en los secrets y `PUBLIC_BASE_URL` (o `BANK_SHARED_APP`) propio; modo aviso primero, con todas las apps
  conectadas; después frenar. Test: `node scripts/test-shared-ledger.js` (64). Panel v68.

### 136. 🔐 Login — nadie entra a una cuenta de la JUGAYGANA vieja con la clave fija "asd123"

**Hallazgo (auditoría del #279c, 2026-12-16; el owner pidió arreglarlo).**
- **Importación desde JUGAYGANA (`/api/auth/login`):** antes, un username que existía en la JUGAYGANA vieja y no en la base se
  creaba con la clave FIJA `asd123` y el login la aceptaba (atajo `bcrypt.compare('asd123')`): alcanzaba con saber un username para
  quedarse con la cuenta y el saldo. Ahora (réplica del fix de AUTOREEMBOLSOSjygactivo 2026-08-13): sin contraseña no se importa;
  la clave se valida con `jugayganaService.loginAsUser` ANTES de crear nada y se guarda la REAL; plataforma caída ⇒ 503
  (`transient`, sumado a `loginAsUser` igual que en AUTOREEMBOLSOS). Se borró el atajo `asd123`.
- **Cuentas importadas ANTES con `asd123`:** el hash guardado sigue siendo el de `asd123`, así que esa clave les abría la cuenta a
  cualquiera. Mientras no la hayan cambiado (`passwordChangedAt` vacío, `source:'jugaygana'`, rol user, no mudadas), entrar con
  `asd123` exige que JUGAYGANA la confirme como su clave real (`loginAsUser`; rechazo ⇒ 401, sin respuesta ⇒ 503). Un usuario ya
  mudado a jugaygana.io no tiene cuenta usable en la vieja.
**#136b (auditoría, ALTA):** ese mudado (o mudándose) con el hash de `asd123` entraba igual con `asd123` sin ninguna verificación (y
el login le copiaba esa clave a jugaygana.io). Ahora `asd123` NO le alcanza: 401 `RESET_REQUIRED` ("tocá ¿Olvidaste tu contraseña?
o escribinos a soporte"). Pendiente para el owner: si la clave REAL en JUGAYGANA también es `asd123` (el sistema crea jugadores así en
algunos caminos), la confirmación no distingue al dueño de otro; cerrarlo pediría un SMS al entrar.
Test: `node scripts/test-login-no-default.js` (8 OK).

### 135. 🔒 Registro público — nunca VINCULAR un jugador que ya existe en JUGAYGANA (toma de cuentas) — réplica #279c de BUFFALOGIROX

**Agujero:** `jugaygana.syncUserToPlatform` contesta `{ success:true, alreadyExists:true }` cuando el nombre ya existe en la
JUGAYGANA vieja, y `/api/auth/register` y `/api/auth/register-quick` (abierta acá: pide un `campaignCode` activo, sin SMS) creaban
igual la cuenta local "vinculada" con la clave de QUIEN SE REGISTRABA, sin probar la del jugador: cualquiera se quedaba con la
cuenta y el saldo de un jugador que todavía no usó la app. **Arreglo:** en las dos rutas, `alreadyExists` ⇒ 400 `USERNAME_TAKEN`
"Ese nombre de usuario ya está en uso. Elegí otro." antes de crear User / ChatStatus / ReferralEvent. La rama jugaygana.io ya
rechazaba (#129c). No hay `/api/landing/signup` en este repo. **Sin cambios:** altas del personal (`/api/users`,
`/api/admin/users`, `/api/admin/publisher-admin/create-user`), `/api/users/:id/sync-jugaygana` (admin), login, `platform.js`.
**⚠️ Pendiente para el owner (no tocado, la tarea excluía el login):** `/api/auth/login` crea localmente a un jugador de JUGAYGANA
que no está en la base con clave local `asd123`, SIN validar su clave de la plataforma: quien entre con ese nombre y `asd123`
queda adentro — el mismo tipo de toma de cuentas por otro camino. Test: `node scripts/test-signup-no-link.js` (20 OK).

### 134. 🤖 Cronograma — el PILOTO AUTOMÁTICO dejaba en "Error" todas sus campañas con bono

**Incidente (VIPCARGAS, reportado por un encargado 2026-12-15):** en 🗓️ Cronograma, del 2 al 14-dic las campañas del piloto con
bono (19:00 / 19:30 / 20:00) quedaron en rojo; los avisos sin regalo y lo cargado a mano salieron bien. **Causa:** el lote
con % automático exige `rolloverX` (#263b) y el armador del piloto (`_autopilotMonthItemsRaw` → `bono()`) no lo mandaba:
`Number(undefined)` = NaN ⇒ 400 "El rollover debe ser un número entre 0 y 50" en cada tanda. El panel manda 0 con el campo vacío.
**Arreglo:** en `_createNotifBatchFromBody` un `rolloverX` ausente o vacío = 0 (igual que el panel; un valor inválido sigue dando
error), y el piloto manda `rolloverX: 0` explícito. Lo primero también arregla las campañas YA programadas (el payload quedó
guardado sin el campo): las que siguen en azul salen bien desde el despliegue; las rojas ya pasaron (no se reenvían solas).
No cambia lotes armados a mano. Test: `node scripts/test-autopilot-rollover.js` (7 OK; con el código anterior falla).
Revisado en las demás apps: BUFFALOGIROX y CARGASGIROX ya tomaban vacío = 0; giroxNARDO, SANTINO y PICAROJA no exigen rollover
al % automático; el piloto de AUTOREEMBOLSOS solo manda avisos sin regalo.

### 133. ⏱️ Reembolsos — la pantalla muestra la última lectura buena (no $0) y el cobro, UN intento acotado — réplica #278 de BUFFALOGIROX

**Problema (en la fuente):** a los jugadores que más juegan, la lectura del período entero (sobre todo el mes) tardaba más de 20 s:
la pantalla `/api/refunds/status` mostraba $0 y el reclamo fallaba una y otra vez ("probá en unos minutos") o, con los reintentos,
pasaba el corte de 60 s de nginx (el cliente veía "error" y la plata entraba igual).

- **Pantalla = "stale ok":** las 4 lecturas del status (diario, semanal, mensual y el rango del mes en curso) van con
  `{ staleOk: true }`. Con una lectura buena guardada del MISMO rango se contesta al instante; si tiene > 10 min se refresca de fondo
  (un intento de 50 s; tras un fallo, pausa de 3 min por clave). Sin lectura guardada: UNA lectura larga por clave (50 s, sigue aunque
  la pantalla ya haya contestado), la pantalla espera ~18 s y si no llegó contesta `pending` (ese período en $0 esa vez).
- **Dos plataformas:** jugaygana.io lo resuelve en `giroxService.getPlayerStats` (port literal del #278: `staleOk`, `timeoutMs`,
  `retryable`, `maxQueueWaitMs` hasta `_request` / `_acquireSlot`); la JUGAYGANA vieja, en la fachada (`_oldNwRead` en
  `platform.js`, misma regla) + `timeoutMs` opcional en `referralRevenueService.getUserNetwinForDateRange` (sin él, los 30 s de
  siempre). Para un mudado, el tramo viejo y el de jugaygana.io ahora se leen EN PARALELO (antes en serie). El corte #204 queda igual.
- **Reclamos:** `_REFUND_CLAIM_READ_OPTS` = `fresh`, un intento, 35 s (env `REFUND_CLAIM_STATS_TIMEOUT_MS`, 5–40 s), ≤ 5 s de cola.
  Diferencia con la fuente: acá el diario y el semanal leen además el RANGO del mes (`refund-tier`): se pide en paralelo con el
  período (`_tierP`, se espera en el mismo lugar de antes) para que lectura + crédito entren en 60 s.
- ⚠️ **Una lectura guardada NUNCA llega a un pago:** los reclamos no pasan `staleOk`, y con `fresh` se ignora. Sin opts (cron de
  recordatorios de reembolso, panel de referidos, comisiones) todo igual que antes. No se tocó el motor de mudanza (solo la función
  de lectura `getUserNetwinForDateRange` de la fachada).
- Test nuevo `node scripts/test-refund-slow.js` (20 comprobaciones: girox, vieja, mudado y el cableado de server.js). Suite completa
  OK salvo `test-sorteos-server.js` (falla B3 que ya estaba antes de este cambio).

## Sesión 2026-12-15

### 132. 🪪 CBU por DNI — hasta 3 CUENTAS ESPECIALES con tope diario / mensual y rotación (APAGADO de fábrica, dentro de #130) — réplica #244 de AUTOREEMBOLSOSjygactivo — admin-sw v67

**Pedido del owner (2026-12-15, en la fuente):** que el CBU especial pueda tener hasta 3 cuentas "como en todos", que roten según lo
que entra, con el tope en la configuración; como la cuenta no tiene API, se mide lo que entra por lo que se CARGÓ A MANO. Decisiones
del owner: (1) cuando todas llegan al tope se ELIGE en la tarjeta: ver el CBU de todos o arrancar otra vuelta; (2) tope diario y/o
mensual; (3) cada cuenta con su propio tope; (4) sin aviso por Telegram por ahora. (El #131 decía que el #244 no se replicaba: ahora
sí se replica, a pedido.)

- **Config** (`Config['dniCbu']`, tarjeta 🪪 de 🏛️ Bancos — Configuración, solo admin general): `accounts[]` hasta 3 —
  `{ key 's1'|'s2'|'s3', cbu, alias, titular, banco, limitDay, limitMonth, paused }` — + `onAllFull: 'normal' | 'restart'`. La clave
  es la FILA del panel (una fila vacía en el medio no corre a la de abajo). Lo guardado con la forma vieja (una sola cuenta) se lee
  como `s1` sin topes; el valor nuevo repite arriba la 1ª cuenta SIN pausar (compatibilidad). Tope vacío / 0 = sin tope; "3.000.000"
  vale, decimales no.
- **Qué cuenta ve el cliente** (`dniCbu.pickAccount`, sin estado ⇒ igual en todas las instancias): la PRIMERA sin pausar que no llegó
  a su tope. Todas llenas: `normal` ⇒ el CBU de todos (`why:'full'`); `restart` ⇒ otra vuelta (tope DIARIO × vuelta; el MENSUAL es
  duro). Sin poder leer lo cargado ⇒ la primera sin pausar. `_cbuForUser` anota la cuenta mostrada (`User.cbuShownKey` /
  `cbuShownCbu` / `cbuShownAt`, select:false, sin esperar, condicional).
- **Cómo se mide lo que entró:** `_dniCbuDepositAcct` en `/api/admin/deposit`, ANTES del `Transaction.create` (nunca frena la carga;
  cualquier falla ⇒ no cuenta), marca `metadata.dniCbuAcct` + `dniCbuCbu`: cuenta del comprobante reciente (24 h) del cliente a una
  especial (`Comprobante.dniCbuAcct` / `dniCbuCbu`, se graban al nacer `special_cbu`) o, si al cliente le corresponde el especial, la
  última que se le mostró (sin registro: la primera), siempre por CBU. Después del create, `_dniCbuUsageTouch()`. `_dniCbuUsage` suma
  hoy / mes ARGENTINO las marcadas sin `metadata.movementId`, por cuenta y CBU; memoria 20 s con generación, 5 s sin reintentar tras
  un fallo; índice parcial `dniCbuAcct_ts` en Transaction.
- **Panel:** 3 filas (banco, titular, CBU, alias, tope diario, tope mensual, pausada) con "Hoy $X de $Y (n cargas) · Mes … · 🟢 EN USO
  (vuelta N)", selector "Cuando TODAS llegan al tope", avisos (todas llenas / mes lleno / lectura fallida). Cartel del chat: qué cuenta
  se le mostró al cliente. Lo NUESTRO (`_dniCbuOwn`) y el destino de un comprobante miran TODAS las cuentas (pausadas incluidas).
- **Adaptaciones respecto de la fuente:**
  - La carga manual de este repo no tiene selector de origen (`_bankOrigin`) ni vínculo con un movimiento del banco
    (`_bankClaimed` / `_bankMovementId`): se llama `_dniCbuDepositAcct(user, null, null)` (origen null = cuenta). La marca se suma a
    `_depositTxMeta` solo si hay cuenta (sin marca, `metadata` queda como antes, incluso `null`). Si algún día se replica el selector
    de origen o la bandeja, pasarle esos valores (las reglas puras ya excluyen `hgcash` / `movementId`).
  - Sin PEPEPAY (no hay `_ppOurCbuSet`) ni IA de auditoría (`_systemFactsForAi`): esos dos enganches no aplican.
  - Solo se marca `/api/admin/deposit` (igual que la fuente). Las otras rutas que crean `type:'deposit'` no son carga manual de plata
    del cliente: devolución de retiro rechazado (`/api/admin/payouts/:id/cancel`) y `/api/movements/deposit` (el propio usuario del
    staff, sin Transaction). La carga automática hgcash nunca se marca.
- **Límites conocidos (de la fuente):** mide lo CARGADO, no lo que llegó a la cuenta; un cliente que transfiere a un CBU viejo después
  de rotar suma en ese viejo; con la memoria de 20 s y varias instancias una cuenta puede pasarse del tope por las cargas de esos
  segundos; una carga "sin transferencia" de un cliente del especial (p. ej. una corrección) también suma (lado seguro: rota antes).
  Además en este repo, sin vínculo carga↔movimiento, una carga manual de un cliente del especial cuenta aunque la plata haya entrado
  por otra cuenta (lado seguro).
- **Despliegue:** durante un despliegue por tandas NO tocar la tarjeta 🪪 (una instancia vieja guardaría la forma de una sola cuenta)
  y las cargas atendidas por instancias viejas no se marcan.
- Tests: `node scripts/test-dni-cbu.js` → 465 OK (sección 11 del #244 portada: reglas, rotación, atribución, server con dobles,
  enganches; el enganche de la carga adaptado a `(user, null, null)`; sin el de PEPEPAY). Del resto, solo `test-sorteos-server.js`
  falla, igual que en el HEAD anterior.

### 131. 🔌 CBU por DNI se prende en 🏛️ Bancos — Configuración (no en COMANDOS) — réplica #245 de AUTOREEMBOLSOSjygactivo — admin-sw v66

> **Auditoría 2026-12-15 (réplica del #225b de AUTOREEMBOLSOSjygactivo):** `featureFlags.set` leía las llaves de la memoria de 30 s
> (`getAll()`) y grababa el objeto completo: guardar una llave podía devolver a su valor viejo otra cambiada hace segundos en otra
> instancia, y con la base caída se grababan los valores de fábrica en TODAS. Ahora lee la base directo (`invalidate()` +
> `Config.get`) y, si no contesta, tira: la ruta responde error y no se guarda nada.


**Pedido del owner (2026-12-15):** "que lo del CBU POR DNI se active en BANCOS CONFIGURACION y no desde COMANDOS, quiero que todo lo
que sea BANCO, CBU, etc. se active desde BANCOS CONFIGURACION así está todo separado correctamente." (réplica en todos los repos).
- La tarjeta 🪪 CBU por DNI (la de UNA cuenta, #130 — sin las 3 cuentas del #244 de la fuente, que no se replica) se movió tal cual de
  COMANDOS a 🏛️ Bancos — Configuración, debajo de "💳 Datos de pago". Arriba de ella, bloque nuevo **🔌 Funciones de banco — prender /
  apagar** (solo admin general, oculto hasta que `loadBankFeatures()` lo muestra) con la llave `dniCbu`.
- Misma llave (`Config['features']`) y misma ruta (`/api/admin/features`): solo cambia DÓNDE se ve. `featureFlags.BANK_KEYS = ['dniCbu']`;
  el GET la devuelve como `bankKeys` y COMANDOS → 🧩 Funciones ya no la lista (ni en "Prendidas") ni pide la tarjeta 🪪. El bloque 🔌
  manda SOLO las llaves que el admin cambió respecto de lo dibujado y redibuja con la respuesta del POST sin releer (corrección de la
  auditoría de la fuente: con varias instancias una relectura podía volver con el valor viejo); recarga la tarjeta solo si cambió su llave.
  El mensaje "CBU por DNI está apagado" y el texto de la llave apuntan a Bancos.
- Adaptación: este repo no tiene PEPEPAY ⇒ `BANK_KEYS` / `_BANK_FEATURE_KEYS` = solo `dniCbu`.
- Regla para adelante (CLAUDE.md): toda función NUEVA de banco / CBU se prende desde Bancos — Configuración (sumarla a `BANK_KEYS`).
- Tests: `test-dni-cbu.js` 409 OK (3 nuevos del #245; el enganche "tarjeta con la llave" ahora mira `loadBankFeatures`). Del resto,
  solo `test-sorteos-server.js` falla (B3 "pasada automática dentro de los 50 min"), igual que en el HEAD anterior: no es de este cambio.

## Sesión 2026-12-06

### 130. 🪪 CBU por DNI — a los clientes de un rango de DNI se les muestra un CBU ESPECIAL (APAGADO de fábrica) — réplica adaptada del #242 / #242b / #242c / #242d de AUTOREEMBOLSOSjygactivo — admin-sw v65
**Estado: rama `dni-cbu` (réplica auditada; incluye las correcciones 130b, 130c y el #242d de la fuente). Apagado de
fábrica: desplegar no cambia nada. No toca `platform.js`, `jugaygana.js` ni sorteos. PWA sin cambios (sigue v69).**

**Pedido del dueño (2026-12-06):** identificar a cada cliente por su DNI; los que caen en un rango configurable ven un CBU especial
(cuenta SIN carga automática: se acredita a mano y el cajero ve un cartel); el resto y los de DNI desconocido ven el CBU de siempre.
Con opción manual por cliente. Textual: "siempre hay q agarrar el DNI si o si" y "q no confunda el dni del q envia con el banco
titular y lo anote mal al cliente".

**Qué quedó (igual que la fuente; en el código se conservan las marcas `#242`):**
- **Dos llaves:** `featureFlags.dniCbu` (COMANDOS → 🧩 Funciones nuevas) + `Config['dniCbu']` (`enabled, desde, hasta, cbu, alias,
  titular, banco, ownDocs, updatedBy/At`; tarjeta "🪪 CBU por DNI" en COMANDOS, solo admin general). Llave apagada o config incompleta ⇒
  todo igual que antes: no se escribe ningún campo nuevo, no se consulta al usuario en el camino del CBU, el pedido a la IA es el mismo.
- **Reglas puras en `src/services/dniCbu.js`** (copiado tal cual de la fuente); bloque de `server.js` entre `// ===== #242 CBU POR DNI` y
  `// ===== fin #242 CBU POR DNI =====` (el test lo recorta por esos textos: no renombrarlos).
- **Función central `_cbuForUser(userId)` → `{ cbu, special, why }`.** Las CUATRO salidas del CBU hacia el cliente que tiene este repo
  pasan por ahí: `GET /api/config/cbu`, `POST /api/cbu/request`, `POST /api/messages/welcome` (`{cbu}`) y el botón CBU del panel
  (`POST /api/admin/send-cbu`). No hay otras (se buscó `getConfig('cbu'`, `{cbu}`, `/sys_*`, rutas de `src/`, landing y publicistas):
  los demás lectores de `Config['cbu']` son del panel / bancos / sorteos. Cualquier falla ⇒ el CBU de todos. El especial vive SOLO en
  `Config['dniCbu']`: la rotación y "USAR ESTA" no lo tocan.
- **De dónde sale el DNI (siempre el DNI, nunca CUIT/CUIL — `dniCbu.dniFromIdDoc`):** jerarquía manual (admin general) > banco >
  comprobante; el primero queda, uno distinto de igual o menor jerarquía se anota aparte (`dniOther*` + contador), el banco reemplaza
  al del comprobante (`dniPrev*`). Escrituras condicionales (multi-instancia).
  1. **banco**: SOLO una transferencia ENTRANTE que la carga AUTOMÁTICA vinculó con el comprobante que mandó ese mismo cliente.
     hgcash = `BankMovement.fromCUIT`. Finpro = clave inequívoca de origen en el aviso o `fromCUIT` con la marca
     `fromCUITSource:'coelsa:<doc>'` (la pone el webhook cuando consultó a Coelsa por el CVU de origen); sin marca ⇒ se consulta a
     Coelsa en el momento o no se aprende;
  2. **comprobante** (IA): con la función activa se piden `documento_origen` y `documento_destino` por separado. Se aprende SOLO si es
     una transferencia HACIA nosotros (destino leído = un CBU/alias nuestro), origen que NO es una cuenta nuestra, nombre del ordenante
     leído y que no se parece al de un titular nuestro ni al del destinatario, y con la lista de documentos propios del banco leída
     (`autoOk`, #242c; desde el #242d esa misma condición vale también para la fuente banco y la recorrida — ver 130d). El comprobante SÍ activa el CBU especial por sí solo (decisión del dueño).
  Siempre se descarta un documento igual al del destinatario o a uno NUESTRO (`ownDocs` + CUIT de las cuentas Finpro + los que el
  banco informa solos, `_dniCbuOwnAuto`, memoria 15 min).
- **Alertas para el admin general** (`Config['dnicbualerts']`, últimas 30, DNI enmascarado): DNI ya en 3 cuentas (`SHARED_MAX`, no se
  asigna a la siguiente) y el MISMO documento distinto 3 veces (`OTHER_ALERT_AT`). Ninguna frena cargas.
- **Comprobante al CBU especial:** nace `bankMatchStatus:'special_cbu'` (valor nuevo del enum), fuera del matcheo con el banco con API,
  con nota al cajero. Los avisos y el DNI van después de crear el comprobante y SIN `await`.
- **Panel:** cartel en el chat (`#chatDniCbuBanner`), distintivo en Usuarios (`cbuSpecial`), tarjeta en COMANDOS. **Roles (lista de
  permitidos):** ver cartel y DNI = admin, depositor, withdrawer; cambiar modo = admin, depositor; DNI a mano, config y recorrida =
  admin. `comunidad`, publicistas y clientes: nada (las notas internas del chat NO llevan el DNI, ni enmascarado).
- **Recorrida** (`POST /api/admin/dni-cbu/backfill`, botón, solo admin general): cargas automáticas ya hechas, de la más vieja a la
  más nueva, tandas de 300 / 25 s, sin consultas al banco ni notas. No corre sola.
- **Privacidad:** los 16 campos nuevos de `User` son `select:false` y sin default; DNI enmascarado en logs; ninguna ruta de cliente
  recibe DNI ni modo; con documentos pedidos, lo que se guarda de la lectura de la IA (`rawText`) se arma por lista blanca (130c). Índices parciales `dni_exists_1` / `cbuMode_exists_1`
  (se crean solos al arrancar; con casi ningún usuario con el campo son instantáneos). Nunca escribir `dni: null` (`$unset`).

**Qué DIFIERE de la fuente (y por qué):**
1. **Vínculo "automático" del banco.** Acá no existe la bandeja del banco ni `BankMovement.chargeSource`. El estado `auto_charged` lo
   escribe UN solo punto (`hgcashAutoCarga`), siempre junto con el comprobante de ese mismo cliente (`matchedComprobanteId`); una carga a
   mano deja `manual_charged`. `dniCbu.js` no se tocó: el bloque le pasa el movimiento por `_dniCbuLinkView(m)`, que agrega
   `chargeSource:'auto'` SOLO si es `auto_charged` + comprobante vinculado, y respeta un `chargeSource` propio si algún día se replica
   la bandeja. La recorrida filtra por `matchedComprobanteId` en vez de `chargeSource`. El enganche en `hgcashAutoCarga` va sin el
   `if (!assign)` (acá no hay `assign`). **No se escribe ningún campo nuevo en `BankMovement` con la llave apagada.**
2. **IA de comprobantes.** Acá el pedido es UN texto (sin `system` ni salida estructurada). `USER_TEXT_DOCS` es UN pedido
   coherente: las dos viñetas de los documentos van ANTES de "Respondé ÚNICAMENTE…" y la lista final de claves las incluye
   (`_buildDocsText(PROMPT)`, por dos anclas; `_docsRequest` exporta `{ USER_TEXT_DOCS, USER_TEXT }`). Sin `opts.payerDoc` el pedido
   es byte a byte el de `main` (el test lo compara contra `git show main:`). Si el modelo no devuelve las claves ⇒ sin documentos.
   **130b (corrección de la auditoría):** la primera versión pegaba las claves al FINAL, contradiciendo "exactamente estas claves":
   si la IA contestaba dos objetos u objeto + frase, `parseJsonLoose` daba null ⇒ comprobante en `error` y la transferencia quedaba
   `pending` (apagada, cargaba sola). Ahora: (a) el pedido coherente de arriba; (b) si un ancla del texto base no aparece, NO tira
   al arrancar: no se piden documentos (pedido de siempre) y un `logger.warn` una sola vez; (c) solo con documentos pedidos y si
   `parseJsonLoose` falló, `_firstJsonObject(raw)` lee el primer objeto JSON balanceado (respeta strings y escapes; entre varios, el
   que trae `es_comprobante`) — los documentos salen solo de ESE objeto. `parseJsonLoose` no se tocó (camino apagado idéntico).
   **Regla:** pedir documentos nunca puede dejar en error un comprobante que apagado se leía; ante la duda, sin DNI.
   **130c (`rawText` por lista blanca + rescate estricto):** con documentos pedidos, `rawText` (va a la base) ya no es "lo parseado
   menos las dos claves": lo arma `_safeRawText(parsed)` SOLO con las 11 claves de siempre y solo con valores escalares; es `null`
   si lo parseado es una lista, viene envuelto en otra clave / sin `es_comprobante`, o trae cualquier valor anidado. Nunca el texto
   crudo de la IA (tampoco en el rescate): una clave inventada con un documento (`"cuit_ordenante": …`) no llega a la base. Los
   documentos se leen solo del primer nivel de un objeto plano. Y `_firstJsonObject` EXIGE la clave principal: si ningún objeto
   suelto trae `es_comprobante` no rescata nada (queda "sin JSON válido", como siempre; antes caía al primer objeto cualquiera).
   Sin documentos pedidos nada de esto corre (se guarda el texto de la IA tal cual, como en `main`).
3. **No hay IA de auditoría de atención** (`_systemFactsForAi` / `_factsCache`): esos dos puntos de la fuente no existen acá.
4. **Textos:** se quitó la indicación de cargar "eligiendo el origen «otro banco»" / el cierre diario (acá la carga manual no tiene
   selector de origen ni hay cierre diario del banco): `_DNI_CBU_HAND` y el cartel dicen "cargá a mano". El confirm de la recorrida
   dice "Las cargadas a mano no se usan".
5. **No existe `_comprobanteForeignCbu` / `other_cbu`** en este repo: un comprobante a un CBU ajeno queda como siempre (`none`).
6. `getConfig('cbu'` en `server.js`: 11 (en la fuente 13). admin-sw v63 → v64 (v65 con el 130d). Ningún otro test del repo mira la
   versión del SW del panel (solo `test-dni-cbu.js`).

**130d — réplica del #242d de la fuente (`ffd2128`): sin la lista de documentos NUESTROS ninguna fuente automática aprende.**
- **Qué:** `_dniCbuOwn` ya devolvía `autoOk` (= `_dniCbuOwnAuto` pudo leer del banco, al menos una vez en esta instancia, qué
  documentos son nuestros). Hasta acá solo lo miraba el comprobante. Ahora también la fuente BANCO: `_dniCbuLearnFromMovement`
  devuelve `{ op:'none', skip:'own_unknown' }`, y la recorrida contesta 503 `OWN_UNKNOWN` ANTES de buscar la tanda y sin avanzar
  (no saltea ninguna transferencia). El panel muestra ese motivo y no lo tapa con "Listo: 0 transferencias…".
- **Avisos en la tarjeta:** con la función activa y `autoOk:false` ⇒ "NO se toma ningún DNI solo…"; si la lista se leyó pero hace
  más de 1 h que no se puede releer (`DNI_CBU_OWN_STALE_MS`, `failSince` = primer fallo de la racha) ⇒ "Hace N h que no se pueden
  releer…" (se sigue usando la última lista: `autoOk` no cambia).
- **Una sola lectura en curso por instancia** (`_dniCbuOwnAutoBusy` → `_dniCbuOwnAutoRead`): los que llegan mientras tanto esperan
  la misma promesa. Verificado en este repo: todo lo que puede fallar está dentro del `try` de `_dniCbuOwnAutoRead`, las dos
  agregaciones llevan `.option({ maxTimeMS: 8000 })` y la conexión que usa `server.js` (`config/database.js`) tiene
  `socketTimeoutMS: 45000` (una lectura colgada no deja la promesa pendiente para siempre).
- **Por qué (criterio del dueño):** ante la duda NO se guarda ningún DNI ("q no confunda el dni del q envia con el banco titular").
- **Qué se recupera y qué no:** lo salteado del BANCO vuelve tocando "🔎 Tomar DNI de transferencias anteriores" (la recorrida
  camina `BankMovement`; acá filtra `auto_charged` + `matchedComprobanteId`). Lo salteado de un COMPROBANTE no lo recupera nadie:
  ese cliente sigue con el CBU de todos (lado seguro) o se le carga el DNI a mano.
- **Límite conocido (no se cambia):** `autoOk`, `failSince` y los dos avisos son de LA INSTANCIA que atiende la tarjeta; con varias
  instancias la tarjeta puede no mostrar el problema de otra. `autoOk` arranca en `false` tras cada deploy: la primera lectura se
  hace en la primera carga automática (sin `await`, no demora la carga) y, si falla, se reintenta al minuto.
- El enganche de `hgcashAutoCarga` sigue SIN `await`. No se agregaron campos, índices ni rutas.

**Límites conocidos (los de la fuente):** el DNI "por el banco" es el de QUIEN PAGÓ (si paga otra persona queda el de esa persona hasta
que el admin general lo corrija; la alerta de "documento distinto repetido" ayuda); una carga hecha a mano no enseña DNI; un
comprobante que no muestra el CBU/alias de destino no enseña; si hgcash no manda `fromCUIT` el DNI sale del comprobante o a mano (la
tarjeta muestra la cobertura por banco); un cliente cuyo nombre se parece al de un titular nuestro no aprende por comprobante; cargar
"Documentos NUESTROS" en la tarjeta al activar; los comandos escritos a mano con un CBU tipeado son texto fijo.

**Verificación:** `node --check` de lo tocado; `node scripts/check-tdz.js` OK; `function` duplicadas en `server.js` y `admin.js`: ninguna;
`node scripts/test-dni-cbu.js` 408 OK (con control de mutación; 316 en la primera versión, 339 con el 130b; el resto son los casos
del #242d — incluidos `autoOk` / `own_unknown`, la lectura compartida y los avisos con reloj falso —, la lista blanca de `rawText`
y el distintivo de Usuarios por rol); los 19 `scripts/test-*.js` exit 0. E2E local con el server REAL
(mongod en memoria, JUGAYGANA / IA falsas en 127.0.0.1): llave apagada = 17 salidas idénticas a `main` (CBU por las 4 vías, carga por
banco, pedido a la IA byte a byte, sin campos nuevos); prendida 29/29 (sin DNI → normal; carga automática con CUIT en rango → especial;
95M → normal; modo manual en los dos sentidos; roles; privacidad; comprobante al especial fuera del matcheo; comprobante de un pago
nuestro NO enseña; DNI repetido; recorrida; apagar de nuevo); y con la IA falsa contestando dos objetos / objeto + frase /
```json la transferencia carga sola igual que con la llave apagada. **No verificado:** el #242d con el server real y la base
caída (solo tests en frío con el bloque real y dobles, igual que en la fuente); el webhook de Finpro de punta a punta (solo regla +
ingreso con dobles), el panel en un navegador real (el bloque se ejecuta en el test con un DOM mínimo) y la IA real.

### 129k. 🛑 Pago DOBLE de regalos en la JUGAYGANA vieja: el `creditUserBalance` histórico reenviaba a ciegas (réplica adaptada del #240 de AUTOREEMBOLSOSjygactivo)
**Estado: rama `fix-p0`, con DOS pasadas de auditoría independiente (visto bueno en la segunda) + una 3ª ronda chica (#129m); va a `main` tras esta ronda. Todavía no desplegado. Toca `jugaygana.js`, `server.js` (bonus del agente en la carga manual: espera acotada, barrido de pendientes y guarda del botón Bonus + comentarios), panel (`admin.js`, admin-sw v63) + 2 tests nuevos. No toca `platform.js` ni la PWA.**

**El defecto.** Acá había DOS funciones de regalo. `creditUserBalanceVerified` (lotes, % de la ruleta, bono general, historias,
sorteos) ya verificaba por saldo. Pero la **histórica `creditUserBalance`** — la que usan reembolsos (diario / semanal / mensual),
premio en plata de la ruleta y su reintento, fueguito (`makeBonus`), bono manual, bono de la carga manual y la parte bono de la
devolución de un retiro — ante un HTML esperaba 5 s y REENVIABA, ante "sesión inválida" (`isSessionError` da true también para HTML)
renovaba y REENVIABA, y ante un timeout o una respuesta vacía / de texto volvía a intentar: hasta 3 vueltas, todo sin mirar el saldo.
Un `DepositMoney` procesado que contestaba HTML / vacío / cortaba la conexión entraba dos veces o más. Era el "riesgo aceptado #101" y
el pendiente (b) del #129c; el owner aprobó cerrarlo. Medido con el test nuevo contra la versión anterior: `PAGO DOBLE: 2 depósitos aplicados`.

**El arreglo (`jugaygana.js`).**
- `creditUserBalance(username, amount, jugayganaUserId, opts)` pasa a ser **la misma función** que `creditUserBalanceVerified`
  (delega): un solo criterio. HTML ⇒ ambiguo (se verifica por saldo; solo con "saldo sin cambios" se reenvía) · `success` · cuerpo
  vacío / texto plano / JSON sin `success` ni `error` ⇒ ambiguo · JSON de rechazo por sesión ⇒ renovar y reintentar (único reintento
  sin verificar) · otro rechazo JSON ⇒ fallo común. Si no puede confirmar devuelve `{ success:false, ambiguous:true }`.
- En `creditUserBalanceVerified` (afecta a las dos): ante un HTML la sesión se invalida para que la lectura de saldo
  y el reintento salgan con sesión nueva (antes un HTML de sesión vencida se repetía 3 veces); con la sesión invalidada el reintento
  no espera el backoff. Los textos de `error` que usa Sorteos (`SORTEO_CLEAN_REJECTS`) no cambiaron.
- Diferencia chica para quien llamaba a la histórica SIN id: la búsqueda del usuario ahora es tri-estado (`lookupUserOrError`): si
  falla la búsqueda el error dice que no se pudo buscar, en vez de "Usuario no encontrado".

**Llamadores revisados (todos tratan `ambiguous` como "frenar + alerta", ya lo hacían por la rama de jugaygana.io del #129):**
reembolsos ×3 (`server.js` ~8745 / ~8954 / ~9145: reserva conservada + `verifyPending` + `_alertMoneyAmbiguous`), bono de la carga
manual (~9496: alerta, sin reintento), bono manual `/api/admin/bonus` (~10330: 502 + alerta), fueguito (~12758 y reintento ~12622:
`cashRewardHolds`), devolución de retiro rechazado (~19260: alerta + nota "NO la repitas a ciegas"), ruleta (~20869 y reintento
~21033: `credit_failed` con `VERIFICAR:` y el reintento exige `force`). No hubo que corregir ninguno; se actualizaron los tres
comentarios de reembolsos que decían "en la vieja no devuelve `ambiguous`".
**Límites conocidos, sin tocar:** (1) un reembolso que queda `verifyPending` sigue SIN pantalla para resolverlo (pendiente del
#129d): ahora puede pasar también con usuarios de la vieja — se resuelve a mano en la base o por el chat del cliente (la nota 🛑
queda en su chat). (2) Acá no hay Telegram: la alerta es la nota interna en el chat + `security_alert` a los admins conectados.
(3) En la ruleta, una EXCEPCIÓN de `plat.creditUserBalance` se anota como fallo común (sin `VERIFICAR:`); el cliente de la vieja no
tira después de enviar, así que hoy no abre un pago doble, pero no sigue la regla del fueguito / reembolsos.
(4) Los comentarios de `src/services/platform.js` (~L441 y ~L451) todavía describen a `jugaygana.creditUserBalance` como "la SIMPLE /
histórica": quedaron viejos a propósito (no se toca el motor en este cambio); el ruteo es el mismo.

**Costo (decirlo claro).** (1) Más resultados **ambiguos / premios frenados** que resuelve una persona: lo que antes "se arreglaba
solo" reenviando, ahora — si el saldo no se puede leer o se movió distinto porque el cliente está jugando — queda en verificación con
alerta 🛑 (reembolso `verifyPending`, giro `VERIFICAR`, fueguito frenado, bono manual con error 502). (2) **Unos segundos más**: un
HTML ya no se reenvía a los 5 s sino después de verificar (medido: procesado ⇒ confirmado en ~3 s; sin procesar ⇒ reenvío a los
~8 s; tres HTML sin procesar ⇒ fallo limpio a los ~23 s; saldo ilegible ⇒ ambiguo a los ~45 s, el tope de punta a punta desde el
#129l; tras un timeout se piden 4 lecturas iguales ≈ 18,5 s). El cliente que reclama un reembolso / gira la ruleta espera eso con la plataforma inestable.


**#129l — 2ª ronda (correcciones del auditor, misma rama).** Medido con el arnés del auditor (JUGAYGANA falsa, axios real, esperas ×25):
| Escenario (un regalo) | 1ª versión (#129k) | ahora |
|---|---|---|
| HTML en el envío + saldo ilegible después | ~123 s, ambiguo | **~45 s**, ambiguo |
| Cloudflare sostenido tras el envío (login incluido) | ~150 s, **54 logins**, ambiguo | **~7 s, 3 logins**, ambiguo |
| 8 regalos a la vez, Cloudflare sostenido | ~150 s, 54 logins | **~7 s, 3 logins** |
| corte / 500 / 403 sin procesar, tres veces | ~62 s, 3 envíos, fallo limpio | **~43 s, 2 envíos, AMBIGUO** |
| HTML procesado / sin procesar ×1 / ×3 | ~3 s / ~8 s / ~23 s | igual |
- **Presupuesto de tiempo** (`CREDIT_BUDGET_MS` 45 s) en `creditUserBalanceVerified` (= `creditUserBalance`): todo corre contra el
  presupuesto; pasados 30 s no se empieza un envío nuevo; agotado con un intento sin respuesta clara ⇒ `ambiguous:true` (+
  `hadAmbiguousAttempt`). **Costo propio de este repo:** tras un timeout / corte acá se piden 4 lecturas iguales (~18,5 s), así que un
  timeout completo (20 s) ya no deja tiempo para reenviar ⇒ queda AMBIGUO a los ~40 s (antes reenviaba y, si andaba, pagaba a los ~40 s+).
- **Enfriamiento del login** (`LOGIN_COOLING`, 30 s, en `ensureSession`): tras 3 logins fallidos no se insiste por 30 s; lo que necesita
  sesión falla ANTES de enviar y la verificación de un regalo se corta como saldo ilegible; después se recupera solo. **Costo:** tras
  una caída del login, cargas / retiros / regalos de TODOS fallan rápido durante 30 s aunque la plataforma haya vuelto en ese rato.
- **La invalidación de la sesión ante un HTML se queda** (medido: sin ella una sesión vencida que contesta HTML en todo deja los
  regalos ambiguos a los 45 s; con ella, 1 login y sigue). La de 401 / 403 del #129k se quitó (redundante).
- **Bonus del agente en la carga manual (`server.js`, bloque `// ===== #129l BONUS DEL AGENTE`):** se esperaba en línea y sin tope
  DESPUÉS de que la carga ya había entrado (con la función nueva podía tardar más que el corte del balanceador ⇒ el agente veía error
  con la carga hecha y la repetía). Ahora espera como mucho `LOTE_MANUAL_WAIT_MS` (20 s), igual que los bonos automáticos de la ruta;
  si no terminó: nota ⏳ "NO repitas ni la carga ni el bonus", la respuesta dice `bonusPending:true` y el cierre en segundo plano
  (`_agentBonusLate`) deja el resultado — OK: Transaction `bonus`, `bonus` + `metadata.bonusLate:'applied'` en la carga, consume % de
  ruleta / historia / fueguito como en línea, nota ✅ y aviso al cliente (`/sys_deposit_bonus_late`, editable en COMANDOS);
  ambiguo: `_alertMoneyAmbiguous`; fallo limpio: recién ahí la nota "reintentá el bonus". No cambia qué se acredita.
  De paso: la nota "BONUS NO APLICADO… reintentá" y el toast del panel ya NO salen cuando el bonus quedó ambiguo (decían "reintentá"
  junto a la alerta 🛑 que dice lo contrario) — panel `admin.js` + admin-sw **v62**. Test: `node scripts/test-agent-bonus-bounded.js`.
- **#129m — 3ª ronda (lo que marcó la 2ª auditoría): bonus del agente PENDIENTE sin cierre.** El cierre en segundo plano vive en
  memoria: si el proceso muere antes (deploy / reinicio), la carga quedaba con `metadata.bonusPending:true` para siempre, sin aviso,
  y nada impedía que el agente repitiera el bonus a mano. Bloque `// ===== #129m BONUS DEL AGENTE` de `server.js`:
  - **(a) Barrido `_agentBonusPendingSweep`** (a los 90 s de arrancar y cada 5 min, en cada instancia): cargas `type:'deposit'` con
    `bonusPending` sin `bonusLate`, de más de 2 min y menos de 3 días (índice `{type, timestamp}`, tope 50, `maxTimeMS` 15 s). Marca
    `metadata.bonusPendingAlertedAt` con un update CONDICIONAL (sigue pendiente, sin cierre, sin marca) y SOLO quien la puso llama a
    `_alertMoneyAmbiguous` ("verificá en la plataforma si entró ANTES de repetirlo") ⇒ una vez entre instancias y reinicios.
    **No acredita, no reintenta, no crea Transaction.** Si el cierre llegó a registrar la bonificación (ahora la Transaction `bonus`
    del cierre lleva `metadata.depositTxId`) y solo faltó anotar la carga, el barrido completa la anotación y no alerta.
    Por qué 2 min alcanzan: la carga se guarda ≥ 20 s después de empezar el crédito y el crédito tiene 45 s de presupuesto ⇒ un cierre
    vivo anota a lo sumo ~25–30 s después de guardada la carga, corra en la instancia que corra.
    Límite: si la alerta misma falla después de marcar (base caída), no se repite — queda el `logger.error` con la carga.
  - **(b) Guarda en `/api/admin/bonus`:** carga del cliente con bonus pendiente sin cerrar en los últimos 15 min ⇒ **409**
    (`code:'BONUS_PENDING'`, `needsForce:true`, texto con monto y minutos) salvo `force:true` (booleano) en el body. Si no se puede
    leer la base, el bonus manual NO queda frenado (se loguea). Panel: el botón Bonus muestra el texto y pregunta con un cuadro de
    confirmación; al aceptar reenvía con `force:true` (nada del servidor dentro del HTML) — admin-sw **v63**.
  - **Test:** `scripts/test-agent-bonus-bounded.js` suma el barrido (dos instancias a la vez sobre la misma base, pasadas repetidas,
    base caída) y la guarda, con 11 mutaciones detectadas: 22 comprobaciones. `scripts/test-credit-no-blind-resend.js` suma los 3
    huecos de la auditoría (dos rechazos lentos + envío colgado ⇒ AMBIGUO; corte de los 30 s; espera de la verificación con
    presupuesto) y sus 3 mutaciones: 71 comprobaciones.
- **Otras rutas que esperan el regalo en línea** (revisado, sin tocar): reembolsos ×3, ruleta (giro y reintento), fueguito, bono
  manual y sorteos esperan UNA llamada ⇒ ≤ ~45 s. La devolución de un retiro rechazado hace fichas (`depositToUser`, hasta 20 s) +
  parte bono (≤ 45 s) en serie: puede pasar de 60 s con la plataforma caída.
- **Test:** `scripts/test-credit-no-blind-resend.js` suma presupuesto, enfriamiento, sesión vencida con HTML en todo, regalo de $1 y 4
  mutaciones más: 62 comprobaciones.

**LÍMITES CONOCIDOS, sin corregir (decisión del dueño):**
- **"Aplicado tarde".** Si la plataforma procesa el primer envío DESPUÉS de que se vio el saldo sin cambios (medido: HTML o corte y
  el crédito entra a los 9 s / 30 s), el reenvío también entra = pago doble. Solo lo cubre `opts.noRetryAfterAmbiguous` (corta como
  ambiguo en vez de reenviar), que hoy usan únicamente los premios de sorteos; prenderlo para todos = más premios frenados.
- **Verificar por saldo se puede equivocar.** Falso "confirmado": el regalo NO entró pero el cliente gana jugando (o recibe una carga)
  por justo ese monto durante la verificación ⇒ se informa como pagado. Falso "no entró": el regalo entró y el cliente apuesta justo
  ese monto ⇒ saldo "igual" ⇒ se reenvía (doble). Dos regalos del MISMO monto al mismo cliente a la vez: un solo crédito puede
  confirmar a los dos. Son ventanas de segundos y montos exactos; no hay otra fuente (la JUGAYGANA vieja no tiene reference).

**Revisado en los otros clientes de la vieja — INFORMADO, sin tocar (siguen siendo el pendiente (b), decisión del owner):**
- `jugaygana.depositToUser`: no reenvía a ciegas ante HTML (lo evalúa antes que la sesión) pero **no verifica por saldo**: HTML,
  timeout, cuerpo vacío o texto se informan como fallo LIMPIO aunque la carga haya entrado (el agente la repite ⇒ carga doble).
- `jugaygana.withdrawFromUser` sin `verifyByBalance`: igual (solo el retiro del motor de mudanza verifica).
- `src/services/jugayganaService.js` → `bonus()` (comisión de referidos de un usuario de la vieja): sin verificación por saldo; HTML /
  timeout ⇒ fallo común y el pago se puede repetir aunque haya entrado; con 401 / 403 de cuerpo no reconocible reenvía una vez.
- `jugaygana-movements.js`: `makeBonus` delega en `creditUserBalance` (cubierto). `makeDeposit` / `makeWithdrawal` no se usan para plata.
- `jugayganaPublisherSessions.js`: solo crea usuarios.

**Test nuevo:** `node scripts/test-credit-no-blind-resend.js` (el mismo archivo que en el gemelo): JUGAYGANA falsa en 127.0.0.1 que
cuenta los `DepositMoney` recibidos y aplicados; 20 casos × las 2 funciones + control de mutación (tres copias con el defecto repuesto
tienen que pagar doble). `JG_TEST_FILE=<copia vieja>` muestra el fallo de antes.

**Despliegue:** no toca `platform.js` (sin protocolo de pausa de la mudanza). Mirar las primeras horas el log por `AMBIGUO` /
`[verify-saldo]` y las notas 🛑 en los chats.

## Sesión 2026-12-05

### 129. 🚚 MUDANZA a jugaygana.io usuario por usuario (APAGADA por defecto) — réplica #197 → #205 y #222 de AUTOREEMBOLSOSjygactivo — PWA v68 · admin-sw v55 (v56 con el #129b, v57 con el #129c, v58 con el #129d, v59 con el #129e)

**Qué es.** Las dos plataformas conviven: `User.platform` (`'jugaygana'` | `'partner'`) dice cuál usa cada usuario y la fachada
`src/services/platform.js` (`plat` en server.js) rutea toda la plata y las lecturas. La mudanza de un usuario (retiro total en la
JUGAYGANA vieja → carga en jugaygana.io, tope $200.000) se dispara al abrir la app, al tocar el botón del casino o al cargarle, y se
maneja desde el panel **🚚 Mudanza** (solo admin general). **Con el modo en "Apagada" (así sale de fábrica) y sin plataforma nueva
cargada, todo se comporta como antes.** Las API keys NO van en el repo: se cargan desde el panel (cifradas en `Config['platformPartner']`).

**De dónde sale.** Estado final de estos commits de AUTOREEMBOLSOSjygactivo: `3558b10` (#197), `24da11e`, `19b48fa` (#198 cierre de la
cuenta vieja), `331b577` (#199 recuadro MUDADO), `4d2e2a9` (#200 botón del casino), `19aa8ba` (#201 blindaje), `1a1cb61` (#203),
`49e1d7b` (#204 corte 1-ene-2027), `dc31918` (#205 rollover por tipo de regalo), `b94972e` / `c3d8e27` (#222 unificar bono), más lo de
plataforma de `0d3e8bd`, `90fad99`, `004f11a`, `2ef81ad`, `bdb3d2c` y `363eba4`.

**Backend — archivos nuevos (copiados de la fuente):** `src/services/platform.js` (adaptado, ver abajo), `src/services/giroxService.js`,
`src/models/PlatformMigration.js`, `src/utils/bonusRollover.js`, `docs/1girox/**`, `scripts/test-platform-migration.js` (+6 casos
propios), `scripts/test-gift-fallback.js`.

**Backend — archivos tocados:** `server.js`, `jugaygana.js`, `src/models/User.js` (`platform`, `platformMigratedAt`,
`platformMigrating(At)`, `partnerPasswordSynced`, `partnerTeam`), `src/models/BankMovement.js` (`migWaitNoted`),
`src/models/RefundClaim.js` (`verifyPending`), `src/services/referralRevenueService.js` (`totalsFound`, `getDateFormat`),
`src/services/referralCalculationService.js` y `referralPayoutService.js` (netwin y comisión por la fachada),
`scripts/test-general-bonus.js` (los dobles y las aserciones ahora miran `plat.*`; no se quitó ninguna prueba).

**Qué pasa por la fachada en `server.js`:** carga manual (`/api/admin/deposit`, con su bono del cajero y el lote), retiro manual,
bonificación manual, `hgcashAutoCarga` (carga + bono app + lote), `_deductChipsAtConfirm` y la cancelación de un retiro, reembolsos
(estado, 3 reclamos, recordatorio), fueguito, ruleta diaria (giro y reintento), regalos de lotes de notificaciones, saldo y movimientos
(`/api/balance*`, `/api/movements*`, `/api/admin/balance/:username`), pedido de retiro (`plat.withdrawable`), netwin de referidos,
cambio de contraseña, registro (`newUsersOnPartner`), login / `auth/verify` (disparo de la mudanza), `platform-login` (410 para un mudado).
Bonos propios de este repo que también quedaron por la fachada: bono de historias, % de la ruleta en la próxima carga y bono general
de carga (los tres con `plat.creditUserBalanceVerified`, `rolloverFlow:'bonoAuto'` y reference estable).
`GET /api/admin/transactions` suma `summary.giftsAsDeposit / mergedBonus`; `USERS_LIST_FIELDS` suma `platform platformMigrating platformMigratedAt`.

**Adaptaciones respecto de la fuente (y por qué):**
- **`plat.creditUserBalanceVerified` (nuevo, no existe en la fuente).** Este repo tiene DOS funciones de crédito en `jugaygana.js`:
  la histórica `creditUserBalance` (reenvía ante HTML/timeout) y `creditUserBalanceVerified` (verifica por saldo). La fachada respeta
  cuál usaba cada flujo: un usuario de la vieja sigue yendo a la misma función de antes; uno mudado va a `girox` en los dos casos.
- **`jugaygana.withdrawFromUser(..., opts)` con `opts.verifyByBalance`.** El retiro de este repo no verificaba por saldo ni devolvía
  `ambiguous` (acá no se portó el #151 de la fuente). El motor de mudanza NECESITA saber si el retiro quedó dudoso, así que la
  verificación por saldo se activa solo cuando la pide el motor; el resto de los retiros se comporta igual que antes.
- **Sin Telegram.** `telegramAlert` es un stub en este repo: las alertas de la mudanza y de anomalías salen por log + evento de socket
  `security_alert` a los admins (+ nota interna en el chat con `_alertMoneyAmbiguous` donde hay usuario).
- **hgcash sin bandeja.** Este repo no tiene "asignar desde la bandeja": la espera de una cuenta que se está mudando
  (`hgcashHandleMigratingWait`) no lleva la rama `assign`.
- **`_deductChipsAtConfirm`** mantiene una sola lectura de saldo y busca al usuario por nombre en la vieja (como antes); la rama de
  "rechazado por fondos / rollover" solo aplica a un mudado.
- **Estado de reembolsos:** un usuario de la vieja sigue leyendo su saldo con `getUserInfoByName` (igual que antes).
- **Carga manual:** sin `_appFirst` (no existe acá); la descripción del bono es la propia de este repo.

**Front (otro agente, misma numeración #129).** Panel: ítem y sección **🚚 Mudanza** (conexión, equipos, modo, lista, tope, crear
faltantes, usuarios nuevos, cierre de la cuenta vieja, pausa, rollover general, mudar ahora, tabla), card COMANDOS **🔒 Rollover de
regalos y bonos**, recuadro 🚚 MUDADO / ⏳ MUDÁNDOSE en la cabecera del chat y en Usuarios (`platformBadgeHtml`), tarjetas
`giftsAsDeposit` / `mergedBonus` en Transacciones. PWA (`public/js/ui.js`): `goToPlatform` con sesión pasa SIEMPRE por
`POST /api/platform/session` y abre solo la `url` que devuelve. Adaptación: las fechas de la sección usan `_mudFechaHoraAR` (24 hs)
porque el `fmtFechaHoraAR` de este repo sigue en 12 hs. `blockFromFraud` lee el username como primera palabra de `#chatUsername`.
Versiones: `public/index.html` `?v=68`, `CACHE_VERSION` v68 (PWA) y v55 (admin-sw). `scripts/test-casino-url.js`: una aserción
actualizada. (El selector de rollover del bono general y los avisos de plataforma de sorteos entraron con el #129b.)

**129b. Funciones propias de este repo con las dos plataformas (paso 2 de la mudanza) — admin-sw v56.** Lo que el #129 dejó
pendiente quedó resuelto; con la mudanza apagada y para un usuario de la JUGAYGANA vieja el comportamiento es el de antes.
- **Sorteos (#128) — lo de plataforma del #225 de la fuente, sin reemplazar el bloque de acá.** Lo apostado de un `partner` =
  jugaygana.io por lote (`_sorteoPartnerStats` → `plat.getPartnerPlayStats`) + el tramo de la vieja anterior a su mudanza (misma cola
  y lector estricto de siempre, si `plat.readsOldPlay`); queda en `SorteoScore.stat` y nunca baja; un jugador mudándose no se lee en
  esa pasada; un nacido en jugaygana.io (sin id) no se busca en la vieja. Pago por `plat.creditUserBalanceVerified` con reference fija
  `vip-srt-…`, `rolloverFlow:'sorteo'`, descripción `REGALO — Premio del sorteo — …`; `code:'migrating'` = no se mandó nada (502, sin
  frenar); `duplicate` = ya entró; el premio frenado recuerda la plataforma del intento. Marca aparte `_sorteoEntered*`
  (`Config['srtentered_<ref>']`) que `pay` y `pay-resolve` consultan. Las Bases dicen el rollover que le toca a ese cliente
  (`sorteosRules.prizeRolloverText`; con rollover 0, el texto de siempre). `GET /api/admin/sorteos` suma `holdUsers` y `prizeRollover`.
  **No se aflojó ninguna espera ni se agregó ningún reintento.** Decisión: el tramo viejo de un mudado usa el lector propio
  (`_sorteoWageredOf`), no `plat.getOldWagered / oldDayEnd` de la fuente.
- **Bono general (#127) — lo de plataforma del #224 de la fuente.** Saldo previo por `plat.getUserBalance` (3 s; `migrating` ⇒ "SIN
  revisar"); límites `bonus.fixed_min / fixed_max` de jugaygana.io para un `partner` (`belowMinNote` / `clipNote`); rollover propio
  `Config['generalDepositBonus'].rolloverX` (GET con `flowRollover` / `rolloverOptions`, POST validado, se conserva al apagar; selector
  `gbRollover` en la card); descripción `BONO general de carga — …`; `_giftMetaFields` en su Transaction; nota de rollover al cliente.
- **Historias y % de la ruleta en la carga:** sus Transaction guardan `_giftMetaFields(res)` (vía `giftMeta` de `_recordAppliedBonusTx`);
  el monto contable es el pedido.
- **Jugador nacido en jugaygana.io (sin `jugayganaUserId`):** `_isPartnerUser` — el reclamo de reembolso diario / semanal / mensual ya
  no le responde "cuenta no vinculada", `_refundRemindRun` lo incluye y `_referralNetwinMonth` lo lee (todo por la fachada, sin id).
- **Front:** selector de rollover del bono general; en Sorteos, plataforma donde verificar un premio frenado, aviso si el cliente se
  mudó después del intento, rollover de los premios y "en jugaygana.io" en el pagado. `public/admin-sw.js` v56 (la PWA no cambió).
- **Tests:** nuevo `scripts/test-sorteos-platform.js` (réplica del de la fuente; parte 2b adaptada al formato de fechas fijo `epoch_s`;
  sin la parte 3, que prueba otra función). `test-sorteos-server.js`: dobles de `plat` + sección "#129b MUDANZA". `test-general-bonus.js`:
  el doble del saldo pasa a `plat.getUserBalance`, la aserción "no existe `rolloverX`" pasa a "existe y se valida", + casos de mudado.
  `test-sorteos-rules.js`: la aserción "no existe `prizeRolloverText`" pasa a "con rollover 0 devuelve el texto de siempre".
- **Verificación (2026-12-05):** los 13 `scripts/test-*.js` pasan, `check-tdz.js` limpio, sin funciones duplicadas. E2E con `server.js`
  real + mongod en memoria + las dos plataformas falsas (todo en 127.0.0.1): (1) el e2e completo de sorteos del #128 (solo JUGAYGANA
  vieja, mudanza apagada) sigue dando 221 / 221; (2) e2e nuevo con un mudado a mitad del período, uno de la vieja y uno nacido en
  jugaygana.io: 43 / 43 (apostado vieja + nueva, lectura final, huella y revelado del EXTRA, premio en cada plataforma, cuenta
  mudándose, premio dudoso → "No entró" a los 20 min → pago único, respuesta perdida → "Ya entró", bono de historia, % de ruleta
  unificado con un bono activo, bono general con rollover propio / unificado / sin confirmar).
- **Quedaba igual que en el #129 (resuelto en el #129c):** en la carga MANUAL los bonos automáticos (historia, % ruleta, general)
  iban con reference al azar (`vip-gift-…`) y `/api/refunds/status` de un nacido en jugaygana.io buscaba su usuario en la vieja.
- **No verificado de punta a punta:** la carga AUTOMÁTICA del banco con bono general para un mudado (el e2e no arma un movimiento +
  comprobante); está cubierta en frío (`_applyGeneralBonusOnDeposit` con `origin:'hgcash'` y los enganches de `hgcashAutoCarga`).
- **Límite conocido:** premio dudoso en la JUGAYGANA vieja de un ganador que se mudó después ⇒ se verifica en el HISTORIAL de la vieja
  (el saldo ya se trasladó); el panel lo avisa.

**129c. Correcciones de las dos auditorías de la mudanza (plata + motor / rutas / front) — admin-sw v57.** Con la mudanza apagada
y para un usuario de la JUGAYGANA vieja todo sigue como antes; cada punto dice a quién le cambia algo.
- **Registro con "usuarios nuevos en jugaygana.io" y nombre YA tomado allá → 400 `USERNAME_TAKEN`, sin cuenta local**
  (`/api/auth/register`). Antes el guard heredado (`!success && !alreadyExists`) lo dejaba pasar y creaba una cuenta local "vinculada"
  en la plataforma VIEJA con el nombre de una cuenta ajena de jugaygana.io: la cadena probada terminaba con la plata de un cliente en
  la cuenta de otro y la clave pisada. **En la rama de jugaygana.io el registro nunca vincula** (igual que la fuente). La vinculación
  de una cuenta existente de la JUGAYGANA vieja (interruptor apagado) NO se tocó: es decisión del dueño (ver pendientes).
- **`/api/auth/register-quick` respeta el interruptor** (en la fuente esa ruta está cerrada; acá sigue abierta): misma rama que el
  registro común (regla del nombre de jugaygana.io, `girox.createPlatformUser`, `platform:'partner'`, `platformMigratedAt`,
  `partnerPasswordSynced`, `partnerTeam`, `jugayganaSyncStatus:'not_applicable'`) y el mismo rechazo `USERNAME_TAKEN`. Antes mandaba
  SIEMPRE a la vieja aunque el dueño hubiera pedido usuarios nuevos en jugaygana.io. Apagado: idéntico a antes.
- **`_deductChipsAtConfirm`: para un mudado la respuesta OK de jugaygana.io ya confirma el descuento**
  (`if (!deducted && w.success && w.platform === 'partner') deducted = true`). Antes, si la lectura de saldo posterior fallaba (o el
  cliente ganaba una apuesta entre las dos lecturas), el pago quedaba "Descuento no confirmado" con las fichas YA descontadas y
  "Pagar nuevamente" lo cancelaba por saldo insuficiente (se le cerraba el chat al cliente con la plata descontada y sin pagar).
  Solo plataforma nueva: en la vieja el anti-fantasma por saldo queda igual.
- **`PromoBonus.rolloverX` NO se declaró en el schema (queda igual que AUTOREEMBOLSOSjygactivo).** La auditoría vio que el lote manda
  `rolloverX` al crear el bono y el schema (strict) lo descarta, así que el % automático de un lote entra en jugaygana.io con el
  rollover del tipo `bonoAuto` de COMANDOS, aunque el formulario del lote diga "SIN rollover (retirable)" (el panel manda 0).
  Declarar el campo lo dejaría SIN rollover: cambia plata y difiere de A, así que queda **pendiente de decisión del owner**
  (corregir el texto del formulario, o darle un selector al lote y declarar el campo; en los dos repos).
- **`_alertMoneyAmbiguous` nombra la plataforma** donde hay que mirar: 6º parámetro opcional `platform` (lo pasa sorteos: es la del
  INTENTO); sin él se resuelve adentro (error de la fachada que empieza con "jugaygana.io no confirmó" → nueva; si no, `User.platform`).
  Para un usuario de la vieja el texto es el de siempre. Ningún llamador cambió de firma.
- **Retiro del motor de mudanza (`jugaygana.withdrawFromUser` con `verifyByBalance`):** una respuesta que no es un OK ni un objeto con
  rechazo explícito (`success:false` / `error`) —cuerpo vacío, texto de un proxy, `null`, objeto sin `success`— ahora es DUDOSA y se
  verifica por saldo (mismo criterio `isRejection` que `creditUserBalanceVerified`; se evalúa ANTES que el chequeo de sesión, para no
  renovar y reenviar a ciegas). Tras un timeout / corte se exigen 4 lecturas estables (antes 2) para darlo por no hecho. Antes eso
  caía como rechazo común y la mudanza seguía con la plata ya descontada de la vieja. **Sin la opción el retiro no cambió.**
- **Avisos de la mudanza que no se pierden (acá no hay Telegram):**
  (1) sala de socket nueva `admins_general` (rol `admin`): el aviso del motor (`plat.setHooks.alert`) va SOLO ahí, con
  `kind:'mudanza'` — los cajeros ya no lo reciben; (2) el panel lo muestra ENTERO (sin el corte a 400 caracteres) y fijo hasta que se
  lo toca (`_mudAlertToast`); (3) **contador persistente en el ítem 🚚 Mudanza** (`#mudAttentionBadge`, solo admin general): mudanzas en
  revisión + con la carga pendiente + frenadas (`held`, con cuántas por el tope) + residuos a medias (más de 2 min) + equipos en pausa
  (+ la pausa general si la mudanza no está apagada). Sale de `attention` en `GET /api/admin/platform/status` (`plat.migrationAttention`,
  conteos por índice; índice nuevo `{ residualPhase: 1 }`); el panel usa la consulta liviana `?only=attention` al cargar y cada 3
  minutos. Con la mudanza apagada, sin plataforma nueva y sin ninguna mudanza registrada responde `idle:true` sin contar nada y el
  panel deja de preguntar. La alerta de plata dudosa (`_alertMoneyAmbiguous`) sigue yendo a todos los roles: es operativa.
- **Carga manual: los bonos automáticos quedan atados a SU carga.** `/api/admin/deposit` genera `_depositTxId` al empezar (igual que
  la fuente): es el `id` de la Transaction de la carga y viaja como `depositTxId` al bono general, al % de la ruleta y al bono de
  historia → references `vip-genbono-<id>` / `vip-rpct-<id>` / `vip-story-<id>` (antes al azar, `vip-gift-…`) y `metadata.depositTxId`
  en la Transaction del bono. Es un id nuevo por request: no deduplica entre dos cargas, solo identifica. El % de LOTE de la carga
  manual sigue sin reference propia (igual que la fuente).
- **Reembolsos de un NACIDO en jugaygana.io: no se lo busca en la vieja** (`_refundJgId`: `platform:'partner'` + sin id guardado +
  `jugayganaSyncStatus:'not_applicable'` ⇒ `null`, sin llamar a `resolveJugayganaUserId`). Se aplicó al estado y a los tres reclamos:
  además de la consulta de más, el "backfill" por nombre podía guardarle el id de una cuenta AJENA de la vieja con el mismo nombre y
  sumarle al reembolso lo jugado por esa otra persona (el tramo anterior a su alta). Para todos los demás es `resolveJugayganaUserId`.
- **Tests:** `scripts/test-platform-migration.js` suma dos secciones "#129c": el `jugaygana.js` REAL con un `axios` de mentira (cuerpo
  vacío / texto de proxy / `null` / objeto sin `success`, con el retiro aplicado y sin aplicar; rechazo explícito; timeout con el
  retiro aplicado tarde; y los mismos casos SIN la opción = resultado de siempre) y `_deductChipsAtConfirm` recortada de `server.js`
  (mudado con lectura posterior fallida / con una ganancia en el medio; vieja con lectura fallida, con retiro fantasma y normal).
- **Verificación (2026-12-05):** los 13 `scripts/test-*.js` pasan, `check-tdz.js` limpio, sin funciones duplicadas. E2E con el
  `server.js` real + mongod en memoria + las dos plataformas falsas (127.0.0.1): e2e nuevo de estas correcciones (registro y
  register-quick con nombre tomado / libre / interruptor apagado, pago de un mudado con todas las lecturas posteriores fallando,
  contador con cada tipo, aviso por socket solo al admin general, reference del bono general en la carga manual, nota "VERIFICAR EN
  jugaygana.io") y los dos e2e anteriores (37 y 43 casos) otra vez sobre el árbol final.
- **⚠️ PENDIENTES DE DECISIÓN DEL OWNER (no se tocaron):**
  (a) **El registro público de este repo VINCULA una cuenta EXISTENTE de la JUGAYGANA vieja sin probar identidad** (basta el nombre) y
  **el login importa cuentas de la vieja**. La fuente cerró las dos cosas. Con la mudanza se agrava: quien tome así una cuenta ajena
  se lleva el saldo que la mudanza traslada a jugaygana.io (y la clave replicada). Conviene portar esos cierres ANTES de mudar en masa.
  (b) **En la JUGAYGANA vieja de este repo `depositToUser`, `withdrawFromUser` (sin `verifyByBalance`) y el `creditUserBalance`
  histórico no verifican por saldo ni devuelven `ambiguous`** (la fuente sí, su #151): ante HTML / timeout contestan "falló" aunque la
  plata haya entrado. Las ramas `ambiguous` nuevas solo se activan con usuarios mudados o con las funciones que ya verificaban.

**129d. 🛑 Carrera del motor de mudanza (plata retirada y no cargada) + fueguito con reference estable + auditoría 3 — admin-sw v58.**
Con la mudanza apagada nada cambia.

- **LA CARRERA (crítica; ⚠️ también existe en AUTOREEMBOLSOSjygactivo — se corrige allá aparte).** Qué pasaba: el mismo usuario
  disparaba la mudanza dos veces casi a la vez (botón del casino dos veces, o botón + abrir la app; con UNA sola instancia alcanza).
  El primero (P1) creaba el libro `running`, pero el libro nacía SIN latido (`lockedAt`). El segundo (P2) lo leía, lo tomaba por una
  mudanza "colgada" y `_recoverStale` escribía `failed` + soltaba el candado **sin mirar el estado actual**, con P1 vivo. P1 retiraba
  igual en la vieja; después `_finishDeposit` exigía `status:'running'`, no encontraba el libro y **no cargaba**. Quedaba `failed` +
  `withdrawn`; en la entrada siguiente la mudanza arrancaba de cero, leía saldo 0 en la vieja y terminaba "hecha" por $0: **la plata
  retirada no se cargaba nunca**. Reproducido con el e2e `c7b-race.js` sobre el árbol anterior: 3 de 6 usuarios afectados en una
  corrida (13.000 de plata de prueba sin cargar).
  Arreglo en `src/services/platform.js` (capas a–f):
  - **a.** el libro nace con `status:'running'`, `phase:'check'` y `lockedAt` en el mismo upsert: no existe un `running` sin latido.
  - **b.** un `running` ajeno con latido fresco (`lockedAt || updatedAt || startedAt` < 10 min) ⇒ `busy`. Vencido ⇒ primero se RECLAMA
    con una escritura condicional sobre el `lockedAt` leído (uno solo gana) y recién el ganador llama a `_recoverStale`.
  - **c.** `_recoverStale` RELEE el libro y cada salida es condicional sobre lo que leyó; nunca escribe `failed` sobre una fase con
    plata en tránsito (`withdrawing` → revisión; `withdrawn` / `depositing` → termina la carga).
  - **d.** el dueño pasa a `withdrawing` con una escritura condicional (`running` + `check`): si no matchea NO retira (`_lostTurn`).
    Con el retiro confirmado, anota `withdrawn` aunque otro le haya tocado el libro (`_ownerWithdrawn`: la plata salió, eso manda); si
    ni eso puede, deja el candado y avisa a una persona. Retiro dudoso → `_ownerWithdrawDoubt` (revisión). El `catch` decide por la
    etapa REAL en la que iba (`stage`), no por lo que diga el libro.
  - **e. Sanación:** un libro `failed` / `held` con fase `withdrawn` / `depositing` (plata en tránsito) se pasa a `deposit_pending` con
    candado, alerta "🩹 … SANADA" y se termina la carga con la reference de siempre (`vip-mig-<userId>-r<round>`: si ya había entrado,
    jugaygana.io contesta `duplicate`); con fase `withdrawing` → revisión. Corre al entrar el usuario (`_healInTransit`) y en el tick
    (paso b2, hasta 20 por pasada). Así también se arreglan solos los libros que hubieran quedado mal ANTES de este arreglo.
  - **f. Detección de daño ya hecho:** `plat.migrationSuspects()` / `GET /api/admin/platform/migration/suspects` (solo admin general;
    solo informa, no mueve plata): libros `done` por menos de $1 con un id de retiro guardado (`oldTransferId`) = sospecha FUERTE; con
    más de 60 s entre inicio y fin = sospecha DÉBIL; más `healPending` (los que la sanación todavía tiene que tomar).
  Además: `_hold`, `_failSoft`, `_toReview`, `_reviewToHuman`, `resolveReview` y los residuales (`moveOldResidual`, `resolveResidual`,
  `retryResidualDeposit`) escriben condicionado al estado leído, y el candado del usuario se suelta con el "token" con el que se tomó
  (`platformMigratingAt`): si el candado ya es de otro intento, no se toca. Residuales: token `claimAt`, paso a `withdrawing`
  condicional (si no matchea no se retira), `resolveResidual` no actúa sobre uno en vuelo (< 10 min sin alerta) y `retryResidualDeposit`
  sube `round` con `$max` (no puede reusar una reference vieja). Tiempos de espera y camino normal: sin cambios.
  **Regla que queda escrita en el código (comentario "#129d INVARIANTE DEL MOTOR"):** el candado del usuario solo se suelta, y el libro
  solo pasa a `failed` / `held`, desde un estado donde NO hay plata en tránsito, y esa decisión se toma con una escritura condicional
  sobre el estado que se leyó.
- **Saldo mientras se muda:** `_pendingBalance` ahora también cubre la fase `withdrawing` (el cliente ve el monto que se está
  trasladando, marcado `migrating:true`, en vez de un saldo que baja a 0 un instante). No se cuenta doble (durante esa fase reemplaza
  la lectura de la vieja). El pedido de retiro ya contestaba "reintentá en un minuto" con `migrating`; la confirmación del descuento
  de un pago (`_deductChipsAtConfirm`) pide la lectura real con `rawDuringWithdraw`.
- **Fueguito (`POST /api/fire/claim-reward`) — reference ESTABLE:** cada premio en plata tiene un id propio (`FireStreak.pendingCashRewardId`,
  se guarda ANTES de llamar a la plataforma; lo pone el hito al crearse y, si falta, el reclamo) y viaja como `vip-fire-<id>`. Un
  resultado `ambiguous` ya NO devuelve el premio a "pendiente": queda FRENADO en `FireStreak.cashRewardHolds` + `_alertMoneyAmbiguous`
  nombrando la plataforma + 409 `{ held:true }`. El reintento del cliente (`_fireRetryHeldReward`) usa la MISMA reference: en
  jugaygana.io "duplicate" = ya estaba pagado (se cierra sin pagar de nuevo). En la JUGAYGANA vieja no hay reference: un frenado no se
  reintenta solo (lo verifica una persona); el resto del comportamiento en la vieja es el de antes. `code:'migrating'` ⇒ se devuelve
  a pendiente con el mismo id. `/api/fire/status` muestra un frenado de jugaygana.io como pendiente para que el cliente pueda reintentar.
- **Bono manual (`/api/admin/bonus`):** se deja como está (reference por pedido; un ambiguo ya alerta y no se reintenta solo).
- **Auditoría 3 — aplicado:**
  - **M1** `POST /api/users/:id/sync-jugaygana`: 400 para un usuario `partner` o mudándose (le pisaba `not_applicable` con el id de una
    cuenta ajena de la vieja / reabría la cuenta cerrada).
  - **M2** bono general: el plan se arma antes de la carga y la carga puede MUDAR al usuario. `_applyGeneralBonusOnDeposit` relee la
    plataforma y, si el plan era "de la vieja" y ahora está en jugaygana.io, aplica mínimo / máximo de bono y ajusta el rollover
    (`_generalBonusPartnerAdjust`): menor al mínimo ⇒ no se da (nota interna); mayor al máximo ⇒ se recorta (el monto contable es lo acreditado).
  - **M3** tabla 🚚 Mudanza del panel: los botones ya no llevan el usuario dentro del `onclick` (un nombre con comillas se ejecutaba
    como código): van en `data-*` y los lee `mudAct(this)`. `POST /api/admin/users` valida el nombre con `validateUsername`.
  - **B1** carga manual: un % de ruleta / historia AMBIGUO frena los bonos automáticos siguientes (`_autoBonusAmbiguous`); queda
    anotado en la Transaction de la carga (`metadata.autoBonusAmbiguous`, o `autoBonusPending` si seguía confirmándose).
  - **B2** carga por banco: las references de general / ruleta / historia salen de la transferencia (`chargeKey || movementId`), no
    de un uuid por corrida (un reproceso de la misma transferencia no puede pagar dos veces en jugaygana.io).
  - **B5** reembolso semanal y mensual: el crédito tiene su propio `try` (igual que el diario): una excepción libera la reserva.
  - **B6** bono general ambiguo / fallado: rastro durable `metadata.generalBonus { status, amount, reference, at }` en la Transaction
    de la carga (`_generalBonusTrace`) y la reference en la alerta.
  - **B7** sorteos: la lectura FINAL de la vieja de un mudado no se toma antes de 3 h desde que se mudó (lo último jugado tarda en figurar).
  - **B8** `_refundRemindRun` y `_referralNetwinMonth` resuelven el id de la vieja con `_refundJgId` (igual que los reclamos).
  - **B9** textos que decían "JUGAYGANA" fijo para un mudado: ahora nombran la plataforma del usuario.
  - **B10** docs y comentarios viejos corregidos (avisos del motor a `admins_general`, versiones de SW).
- **Panel:** los avisos de mudanza son UN solo cartel (contador "N avisos de mudanza" + el último texto; tocarlo = ir a 🚚 Mudanza, ✕ =
  cerrar) y el contenedor de avisos ya no intercepta clics fuera de cada aviso (tapaban botones de las tablas).
- **Auditoría 3 — NO aplicado (pendiente de decisión del owner; igual que la fuente):** B3 (un error de Mongo al rutear se trata como
  excepción / "ambiguo": lado seguro); B4 (alta en jugaygana.io con respuesta perdida ⇒ `USERNAME_TAKEN` y jugador huérfano allá, sin
  plata); el login que importa cuentas de la vieja con clave fija y el registro público que vincula una cuenta existente de la vieja
  (los dos permiten tomar una cuenta ajena: **decidir antes de mudar en masa**); `verifyPending` de reembolsos sin pantalla para resolver.
- **Tests:** `test-platform-migration.js` suma la sección "17b) #129d CARRERA" (la carrera exacta en cada fase, turno perdido, sanación
  por entrada y por tick, excepciones por etapa, residuales, sospechosos) y el doble de Mongo aprende `$max`. `test-general-bonus.js`
  suma M2 / B6 / B2 / B1 y los dos helpers nuevos al recorte. **Cambios a tests existentes (ninguno afloja nada):**
  `test-sorteos-server.js` — por el B7 la lectura final de un recién mudado ahora se espera 3 h: los mismos asserts se corrieron a
  después de las 3 h, se agregaron los de "todavía no" y las horas fijas de las pruebas de premios posteriores se corrieron 2 h 30;
  `test-general-bonus.js` — el assert estático de la cascada manual busca la condición nueva (más estricta, con `!_autoBonusAmbiguous`).
- **Verificación (2026-12-05, árbol final):** los 13 `scripts/test-*.js` pasan, `check-tdz.js` limpio, sin funciones duplicadas.
  E2E con el `server.js` real + mongod en memoria + las dos plataformas falsas (todo en 127.0.0.1): carrera `c7b-race.js` ×5 → 0
  usuarios afectados de 12 en cada corrida (con el motor anterior: 4, 5, 4, 3 y 4 de 12); `c7-two.js` (2 instancias) ×5 → 12/12 cada
  una (con el motor anterior fallaba 4 de 5 corridas); banco 30/30, reembolsos 34/34, flujos 62/63 (el único que falla es el bono
  manual sin reference estable, que se dejó así a propósito), casos nuevos M1 / M2 / B1 14/14, regresión con todo apagado contra HEAD
  = mismas llamadas a JUGAYGANA y mismos saldos, y los e2e anteriores 37/37, 43/43 y 32/32 (este último tenía fijada la versión
  v57 del SW del panel: se actualizó a v58 en la copia del arnés). NO probado: navegador real (el cartel único y `mudAct` solo con un
  DOM simulado), ni nada contra las plataformas reales.
- **Riesgos que quedan:** (1) la sospecha "fuerte" de `migrationSuspects` depende de que la JUGAYGANA real devuelva un id de retiro
  (si no lo devuelve, solo queda la "débil"; búsqueda manual: libros `done` con `amount < 1` y, en JUGAYGANA, un retiro de ese usuario
  cerca de `startedAt`). (2) Un candado de usuario colgado con el libro quieto se sigue pisando recién a los 10 min (igual que antes).
  (3) Nada de esto se probó contra las plataformas reales ni con un navegador real.

**129e. 🔒 Auditoría 4 del motor de mudanza: candado que nadie soltaba, retiro dudoso que aterriza tarde, candados sin dueño + fueguito frenado con salida a mano — admin-sw v59.**
Con la mudanza apagada no cambia nada (el tick ni corre sin jugaygana.io conectada). Cada hallazgo se reprodujo primero con el
explorador de intercalados del auditor (`audit4/ilv.js`, copia de trabajo en el scratchpad) y se volvió a correr con la misma semilla.

- **A1 (ALTO) — usuario YA mudado con candado para siempre.** La carga entraba, `User.platform='partner'`, y la escritura final
  `done` se aplicaba pero su respuesta se perdía (error de base): el `catch` de `migrateUser` hacía una escritura condicional que no
  matcheaba (el libro ya estaba `done`) y re-ponía el candado igual. Nadie lo soltaba. **Arreglo (`platform.js`):** tras una escritura
  condicional sin match ya no hay `_lockUser` a secas: `_lockIfTransit` relee el libro y pone candado solo si hay plata en tránsito
  (`catch` de `migrateUser`, `_ownerWithdrawn`, `_ownerWithdrawDoubt`); `_lockUser` no le pone candado a un `partner`; y red de
  seguridad en el tick (paso e).
- **A2 (ALTO, heredado del #201, igual en la fuente) — retiro dudoso que aterriza TARDE se perdía sin alerta.** El tick veía UNA vez
  el saldo intacto, cancelaba la mudanza sin memoria y soltaba; el retiro aterrizaba después y la entrada siguiente mudaba "$0".
  **Arreglo:** (a) la cancelación sola exige DOS lecturas intactas separadas por 5 min (`REVIEW_INTACT_GAP_MS`; la primera queda en
  `PlatformMigration.reviewIntactAt`; una lectura distinta la borra); (b) toda cancelación (tick y `resolveReview(false)`) deja la
  memoria `wdFailBalance` / `wdFailAmount`, que ya no se borra en los frenos por tope/pausa (solo al pasar a `withdrawing`): si el
  saldo después bajó ese monto, el intento siguiente va a REVISIÓN por ese monto; (c) `resolveReview(false)` lee el saldo: si ya bajó
  el monto del retiro responde `BALANCE_DROPPED` (409) y el panel pide confirmación (`confirmDropped`). No se acortó ningún tiempo.
- **A3 (MEDIO) — candado zombi** (usuario con candado y libro quieto o sin libro; aparece si la base falla justo tras tomar el
  candado). **Arreglo:** paso **e** del tick: usuarios con candado de más de 10 min cuyo libro no tiene dueño (sin libro · `failed` /
  `held` en `check` · `review` ya pasada a una persona · `done` de un `partner`) ⇒ se sueltan con su ficha; tope 20 por pasada con
  cursor. Consulta por el índice parcial nuevo de `User`. Y si el alta del libro falla justo después de tomar el candado, el dueño lo suelta en el momento (`catch` de `migrateUser` y `_lostTurn`).
- **A4 (BAJO) — `_unlockUser` sin ficha.** Ya no existe: sin ficha no suelta nada. Quien no tomó el candado lee la ficha antes de
  escribir el libro (`_readLock`) y suelta con ella (`_unlockUserAs`): `_recoverStale`, `_reviewToHuman`, tick b0,
  `resolveReview(false)`, `_hold` previo al candado.
- **A5 (BAJO):** el texto de la revisión por memoria avisa que el saldo pudo bajar porque el cliente jugó/retiró y que hay que mirar
  el historial antes de responder "sí se hizo" (`WDFAIL_WARN`, también en el aviso a la persona) · `retryResidualDeposit` valida monto
  y reference contra el libro · paso **c4** del tick: un residuo en `claiming` vencido se libera solo.
- **Comentario "INVARIANTE DEL MOTOR" reescrito** con las 4 partes (soltar / poner / dueño / memoria). Ver `docs/ARCHITECTURE.md` §14.10.
- **F1 (MEDIO) fueguito — premio perdido si `plat.makeBonus` tiraba una excepción.** `try/catch` propio en
  `POST /api/fire/claim-reward`: excepción de RUTEO (la fachada la marca `platformNotSent`: no salió nada) ⇒ el premio se restaura;
  cualquier otra ⇒ frenado + `_alertMoneyAmbiguous`.
- **F2 (MEDIO) — premio frenado sin salida.** Rutas nuevas SOLO admin general: `GET /api/admin/fire/holds` y
  `POST /api/admin/fire/holds/resolve` ("ya entró" ⇒ pagado y registrado sin acreditar; "no entró" ⇒ vuelve a pendiente con la misma
  reference). Espera antes de "no entró": 2 min desde el último intento en jugaygana.io (ahí la reference deduplica: si la persona se
  equivoca, el reclamo contesta `duplicate`), 20 min en la JUGAYGANA vieja (no deduplica). Card "🔥 Premios de fueguito frenados" en
  el panel 🚚 Mudanza + contador de atención. Rechazo definitivo de jugaygana.io en el reintento ⇒ vuelve a pendiente. Un premio nuevo
  pendiente se cobra aunque haya un frenado viejo, y con varios frenados uno trabado no tapa al siguiente.
- **F3 / F4:** reintento del frenado con reclamo atómico (`cashRewardHolds.$.retryAt`, 2 min) · `pendingCashRewardId` se limpia al frenar.
- **Matiz de B7 (sorteos):** quien se muda después del cierre y ya tenía su lectura final de la vieja no pide otra; si no la tenía,
  la espera tiene tope total a 6 h del cierre (antes: 3 h más por cada uno que se mudaba).
- **Índices nuevos (se crean solos al arrancar, `autoIndex` de Mongoose):** `users { platformMigratingAt: 1 }` parcial
  (`platformMigrating: true`) y `firestreaks { 'cashRewardHolds.id': 1 }` parcial. Campo nuevo `PlatformMigration.reviewIntactAt`.
- **Archivos:** `src/services/platform.js`, `src/models/{PlatformMigration,User,FireStreak}.js`, `server.js` (fueguito, ruta resolve
  de la mudanza, estado/atención, `_sorteoPrep`), `public/adminprivado2026/{index.html,admin.js}`, `public/admin-sw.js` (v59),
  `scripts/test-platform-migration.js` (secciones 19 y 20), `scripts/test-sorteos-server.js`.
- **Explorador de intercalados** (`fix129e/ilv.js` = el del auditor + invariantes nuevos: "al final no queda ningún usuario con
  candado", "ningún `partner` con candado y libro `done`", tras 2 h 30 de ticks no queda candado que dependa de que el usuario entre;
  y dos perfiles nuevos: `lateadm` = "no se hizo" a mano + retiro que aterriza tarde, `residx` = residuos intercalados). 16 perfiles ×
  1.600 semillas contra el `platform.js` final: **0 violaciones** en los 16 (con el motor del 129d, mismo arnés: pure 1, pure2 1, db
  118, db2 144, full 39, full2 39, kill 68, kill2 67, late 91, late2 94, resid 37, resid2 36, lateadm 169, lateadm2 169, residx 79,
  residx2 79). Con el arnés ORIGINAL del auditor (12 perfiles × 1.600): 0 en todos salvo late 60 / late2 62, todas del tipo "candado
  suelto con el libro `failed`/`check`" tras un rechazo de la vieja que en realidad aterriza: ninguna pierde plata (la memoria lo manda
  a revisión en la entrada siguiente; el arnés original no conoce la memoria). Semillas de los hallazgos (db2 516 y 558, full2 685,
  late2 17): violación antes, 0 después, con los dos arneses.
- **Triage de `full2`** (corridas con diferencia de plata / libro previo `failed`+`withdrawn`): defecto de contabilidad del arnés (no
  ponía el "esperado" en el monto del libro previo); con la cuenta corregida, 0 violaciones también con el motor del 129d. No era del motor.
- **Tests en frío:** `test-platform-migration.js` secciones 19 (A1–A5, F1 fachada) y 20 (fueguito F1–F4 con el código real recortado
  de `server.js`); 3 aserciones previas (prueba 7 y 17b) actualizadas a la regla de dos lecturas. `test-sorteos-server.js`: matiz de B7.
  Las aserciones nuevas fallan contra el motor / server del 129d (comprobado). Los 13 `scripts/test-*.js` pasan; `check-tdz.js` limpio; sin
  funciones duplicadas.
- **E2E** (`server.js` real + mongod en memoria + las dos plataformas falsas, todo en 127.0.0.1, copia nueva del árbol final):
  casos nuevos `d129e.js` 39/39 (índices creados al arrancar y usados — IXSCAN, 0 documentos examinados sin candados/frenados —;
  fueguito frenado → "ya entró" / "no entró" en las dos plataformas, "no entró" por error ⇒ `duplicate`, rechazo definitivo, tres
  reclamos a la vez ⇒ una llamada; falla de la base inyectada en cada lectura de `users` del reclamo ⇒ el premio nunca se pierde y la
  de ruteo lo restaura; `BALANCE_DROPPED`; el tick suelta los candados sin dueño y deja los que tienen dueño). Carrera `c7b-race.js`
  ×5 → 0 afectados; `c7-two.js` ×5 → 12/12; banco 30/30; reembolsos 34/34; flujos 62/63 (el de siempre: bono manual sin reference
  estable, a propósito); `d129d` 14/14; regresión con todo apagado contra HEAD: 19 pasos iguales y los mismos 8 con valores al azar
  que en el 129d; e2e anteriores 37/37, 32/32 (con el assert del SW en v59) y 43/43 (la primera corrida dio 42/43: `gb.amb` mira la
  alerta 4 s después de la respuesta y esa vez se registró unos 3 s después, al límite; repetida, 43/43 — es una espera justa del arnés, no se tocó ese flujo).
  Panel: las funciones nuevas (`loadFireHolds`, `fireHoldAct`, `mudResolve` con `BALANCE_DROPPED`) solo con un DOM simulado.
- **Riesgos que quedan:** (1) la verificación de un retiro dudoso es por SALDO: un crédito por exactamente el monto retirado entre el
  retiro y la lectura lo hace ver intacto, y una carga del cliente en la vieja entre un retiro cancelado que aterriza tarde y su
  entrada siguiente puede tapar la baja; (2) con la memoria en más caminos habrá más revisiones "falsas" (cliente que perdió todo
  después de un retiro cancelado): por eso el texto pide mirar el historial antes de responder; (3) "no entró" en un premio frenado de
  la JUGAYGANA vieja lo vuelve a pagar si la persona se equivocó (ahí nada deduplica): 20 min de espera + confirmación; (4) un candado
  con `platformMigratingAt` nulo no lo levanta el paso e (ningún camino actual lo escribe así). NO probado: navegador real, nada
  contra las plataformas reales.

**129f. 🔎 Retiro de mudanza que aterriza tarde tapado por plata que entra a la vieja (N1) + reembolsos ante una excepción (N2) + cursor de candados (N3) — admin-sw v60.**
Ronda corta sobre el 129e, a partir de la auditoría 5. Con la mudanza apagada lo único que cambia es el N2 (reembolsos ante una
excepción); el resto es del motor de mudanza.

- **N1 (MEDIO, confirmado con el explorador del auditor, perfil `holeb`, semillas 296 / 547 / 1422).** Secuencia: retiro de la mudanza
  dudoso → dos lecturas intactas → se cancela sola y deja la memoria (`wdFailBalance` / `wdFailAmount`) → el retiro ATERRIZA tarde →
  antes de que el usuario vuelva a pasar por la mudanza le entra plata a la vieja (una carga, un regalo) → el chequeo
  `saldo ≤ wdFailBalance − wdFailAmount + 1` ya no se cumple → se mudaba "lo que había", se borraba la memoria y el monto del retiro
  se perdía sin alerta. El backoff de `failed` (2 min → 1 h) agrandaba la ventana. Tres cambios en `platform.js`:
  - **(i) Reintento YA.** Un libro `failed` con memoria no espera el backoff largo: solo `_wdFailWaitMs` (10 s por falla seguida, tope
    1 min). No hay bucle en caliente contra una plataforma caída: el cortacorriente (`_breakerOpen`, 3 fallas de API ⇒ 2 min) sigue
    cortando antes, un rechazo vuelve por `_failSoft` (que suma `attempts` ⇒ la espera crece hasta 1 min) y dentro de la espera corta
    una ráfaga de pedidos no dispara nada. Sin memoria el backoff es el de siempre.
  - **(ii) Memoria al día.** Cada operación de plata de la fachada hacia la vieja que sale bien (`depositToUser`,
    `creditUserBalance`, `creditUserBalanceVerified`, `makeBonus`, `withdrawFromUser`) corre `wdFailBalance` ± el monto con una
    escritura condicional (`{ userId, wdFailAmount: { $gte: 1 } }`, `timestamps:false`) — `_memAdjust`. **Costo cero sin memorias:**
    bandera en memoria por instancia (`_memAny`); "no" solo lo dice el sondeo del tick (`_memProbe`, una consulta por vuelta con el
    índice parcial nuevo `{ wdFailAmount: 1 }`); "sí" lo dice todo punto que escribe o lee una memoria (`_memNote`); sin jugaygana.io
    conectada siempre "no"; recién arrancada / sondeo fallido / sondeo de más de 3 min ⇒ ante la duda se escribe. Caso límite entre
    instancias: una memoria escrita por la instancia A la ve la B en su próximo tick (≤ ~1 min) o antes si ese usuario pasa por
    `migrateUser` en B (toda carga pasa); en esa ventana un crédito hecho por B que no pasa por `migrateUser` (reembolso, fueguito,
    bono) no ajusta. Un resultado AMBIGUO tampoco ajusta (no se sabe si entró).
  - **(iii) Marca "saldo menor al esperado".** Para lo que queda afuera (ganó / perdió en el casino viejo): si al mudar hay memoria y
    el saldo es menor al esperado sin llegar al umbral, la mudanza sigue pero el libro queda marcado (`wdGapOpen`, `wdGapAt`,
    `wdGapBalance`, `wdGapExpected`, `wdGapAmount`) en la misma escritura que borra la memoria, sale un aviso "🔎 … PARA MIRAR" con qué
    mirar, cuenta en el contador de atención (`wdGap`) y aparece en `migrationSuspects` (`memoryGaps`) y en la card nueva
    "🔎 Mudanzas para mirar" de 🚚 Mudanza, con "Ya lo miré" (`GET /api/admin/platform/migration/gaps`,
    `POST /api/admin/platform/migrations/:userId/gap-ack`, solo admin general; no mueve plata).
- **N2 (BAJO): reembolsos.** Los tres reclamos (diario, semanal, mensual) liberaban la reserva `RefundClaim` ante CUALQUIER excepción
  de `plat.creditUserBalance`. Ahora, como el fueguito: se libera solo si la excepción viene marcada `platformNotSent` (falló el
  ruteo, no salió nada); cualquier otra ⇒ ambiguo (reserva conservada + `verifyPending` + `_alertMoneyAmbiguous`, el cliente no puede
  volver a reclamar). Verificado leyendo `jugaygana.js`: el `creditUserBalance` de la vieja NO tira después de enviar (todos sus
  envíos van dentro de su propio try, en el bucle de 3 intentos); solo puede tirar ANTES (sesión, búsqueda del usuario, armado del
  pedido). **Cambio de comportamiento respecto de HEAD:** en HEAD los tres reclamos llamaban a `jugaygana.creditUserBalance` sin try
  propio: una excepción caía en el `catch` general, que respondía "Error del servidor" con `canClaim:true` pero dejaba la reserva
  puesta, sin marca ni aviso (el cliente no podía volver a reclamar y nadie se enteraba). El #129 lo había pasado a "liberar la
  reserva ante cualquier excepción". Desde ahora, ante una excepción que no es de ruteo, la reserva queda puesta (como en HEAD) pero
  marcada `verifyPending`, con alerta de plata y con `canClaim:false`. Es el lado seguro; el caso real hoy es una excepción ANTES de
  enviar (p. ej. no se pudo iniciar sesión en la vieja), que una persona tiene que liberar tras mirar.
- **N3:** el cursor del paso e del tick retrocede 1 ms al pasar de página: candados con la misma marca de tiempo que el último de una
  página llena ya no se saltean una vuelta.
- **Test tocado fuera de la sección nueva:** `scripts/test-gift-fallback.js` tenía dos aserciones estáticas con el texto
  `return jugaygana.creditUserBalance(…)` / `return jugayganaMovements.makeBonus(…)`; la fachada ahora espera el resultado
  (`await`) para poder ajustar la memoria: se actualizaron esos dos textos (los argumentos que recibe la vieja son los mismos).
- **Demostración (explorador de intercalaciones, motor final).** Explorador del auditor (`ilv2.js`, perfil `holeb`): semillas 296,
  547 y 1422 → 0 violaciones (con el motor del 129e: las tres con pérdida de plata); 2.000 semillas de `holeb` → 0 pérdidas de plata
  y 1 semilla (1103) con el aviso "candado suelto con N en tránsito", que es el criterio ya aceptado de `late` / `late2` (cancelación
  tras dos lecturas intactas con la memoria escrita; termina en revisión y con la plata exacta: vieja 0 / nueva 1000). Mi explorador
  (`fix129e/ilv.js`, que conoce la memoria): 16 perfiles × 1.600 semillas → 0 en todos. El original (`ilv-orig.js`): 12 perfiles ×
  1.600 → 0 en diez; `late` 74 y `late2` 78 (con el motor del 129e: 60 y 62), todas del mismo tipo aceptado "candado suelto … (libro
  failed/check)", ninguna de plata — cambian de cantidad porque el reintento ahora llega antes dentro del escenario.
- **Tests en frío:** secciones nuevas 21 (N1 i / ii / iii, N3; costo cero contando las consultas al libro) y 22 (N2, con los tres
  bloques reales recortados de `server.js`): 50 aserciones; las de comportamiento nuevo fallan contra el motor / server del 129e
  (comprobado). Los 13 `scripts/test-*.js` pasan (por código de salida); `check-tdz.js` limpio; sin funciones duplicadas.
- **E2E** (copia nueva del árbol final, todo en 127.0.0.1): nuevo `d129f.js` 16/16 (índices creados y usados — IXSCAN, 0 documentos
  sin datos —; carga con memoria pendiente ⇒ muda YA; control sin memoria ⇒ backoff normal; carga a la vieja ⇒ memoria 1000 → 1200;
  retiro tardío ⇒ revisión por $1.000; marca + contador + lista + 403 + "ya lo miré"); `c7b-race` ×3 → 0 afectados; `c7-two` ×3 →
  12/12; reembolsos 34/34; `d129e` 39/39; núcleo 37/37; regresión con todo apagado contra HEAD: 19 pasos iguales y los mismos 8 con
  valores al azar. Panel: `loadMudGaps` / `mudGapAck` solo con un DOM simulado.
- **Riesgos que quedan:** (1) sigue sin verse lo que el jugador gana o pierde en el casino viejo, una operación AMBIGUA que en
  realidad entró, plata movida por fuera de la app y un crédito de otra instancia en el minuto en que todavía no vio la memoria; la
  marca (iii) solo avisa cuando el saldo quedó por DEBAJO del esperado; (2) el ajuste de la memoria se escribe después de la
  operación en la vieja: en ese instante otra entrada del mismo usuario puede ver saldo nuevo con memoria vieja (revisión o marca
  falsa; antes del 129f pasaba siempre); (3) con memoria pendiente y una vieja que rechaza siempre el retiro, cada usuario activo
  genera hasta un intento por minuto (antes: uno por hora); (4) el N2 no tiene e2e propio (no hay forma limpia de hacer tirar a la
  fachada después de enviar): solo test en frío con el código real; y un reembolso que queda `verifyPending` sigue sin pantalla para
  liberarlo (pendiente de decisión del owner desde el #129d). NO probado: navegador real, nada contra las plataformas reales.

**129g. Dos detalles de la auditoría del #226 de AUTOREEMBOLSOSjygactivo (2026-12-05).** (1) Fueguito: la plataforma del usuario se
lee ANTES de enviar el premio; ante una excepción el frenado se anota con esa plataforma solo si después del envío sigue igual y no
hay mudanza en curso, si no queda `'unknown'` (espera de 20 min y decisión de una persona, sin reintento automático). Antes se leía
después: una mudanza terminada en el medio dejaba el frenado como `partner` y el reintento por reference podía pagar de nuevo lo que
ya había entrado en la vieja. (2) `POST /api/admin/users`: el nombre se guarda ya recortado (se validaba con trim y se guardaba con
los espacios). Comentario de `FIRE_HOLD_FRESH_MS` corregido (20 minutos). Test: `scripts/test-platform-migration.js` (+5 asserts de
fueguito, fallan contra el código anterior). Los 13 `scripts/test-*.js` pasan; `node --check`, `check-tdz` y funciones duplicadas, limpio.
Sin e2e nuevo. No cambia el panel ni la PWA (sin bump de versiones).

**129i. 🧠 Datos IA calculaba el día ANTERIOR al pedido — YA ESTABA DESPLEGADO (2026-12-05) — rama `fix-datosia-dia`, sin commitear.**
Hallazgo de la auditoría de la réplica del #116 en AUTOREEMBOLSOSjygactivo (allá #233); acá el código tenía la misma forma. El panel
manda las fechas como `YYYY-MM-DD` y el server hacía `new Date('2026-12-02')` = medianoche UTC = **21:00 del día 1 en Argentina**;
después el servicio lo pasaba a día argentino y quedaba el día anterior. Efecto visible: el análisis de un día mostraba el anterior
(medido en la réplica: pidió 2026-12-02 y respondió 2026-12-01, $600 en vez de $37.000), "Últimos N días" no incluía hoy, el
**"Cierre de ayer" mostraba anteayer**, la comparativa comparaba un día corrido y la base del panorama "desde el inicio" arrancaba un
día antes de la fecha guardada. **No toca plata**: son solo los números que se muestran en 🧠 Datos IA; los cálculos guardados en el
historial antes del arreglo quedan con el día corrido (la etiqueta dice el día que realmente se calculó).
- **Arreglo:** un helper único. `datosIaService.parseDay(v)`: `YYYY-MM-DD` ⇒ mediodía ARGENTINO de ese día (`T12:00:00-03:00`);
  cualquier otra fecha, como antes; lo que no es texto ni número ⇒ inválida. `dateKeyART('YYYY-MM-DD')` devuelve el texto tal cual.
  En `server.js`, `_diaDay` (= `parseDay`) en TODAS las entradas de fecha de Datos IA: `/analysis` (from / to), `/compare`
  (day / from / to y las fechas de la entrada guardada), `/projection` (`adSpendTotal.since`) y `/daily` (day; ahora una fecha
  inválida responde 400 en vez de 500). `_diaSpendByDay` ya trabajaba por clave de día: no cambió.
- **Test nuevo:** `node scripts/test-datos-ia-day.js` (18): rutas REALES recortadas + servicio REAL (sin dobles de `analyze`) sobre
  una base en memoria (`scripts/_mini-mongo.js`, helper, no es un test), fechas como las manda el panel, montos contra la cuenta a
  mano, bordes 23:30 y 00:10 hora argentina. Control por mutación: 5 de 5 detectadas. Los 15 `scripts/test-*.js` pasan; `node --check`,
  `check-tdz` y funciones duplicadas, limpio. **Sin e2e** en este repo (el e2e con mongod se corrió en la réplica, mismo servicio).
- No se tocó el panel ni la PWA (sin bump). **Queda igual (no pedido):** los botones de rango del panel arman "hoy" con la fecha
  UTC de la PC (`_diaD` = `toISOString`), así que entre las 21:00 y las 24:00 de Argentina "hoy" es el día siguiente; y los modelos
  `AppSession` / `DatosIaSnapshot` declaran `index: true` + índice TTL sobre el mismo campo, con lo que el TTL no se crea (en la
  réplica se corrigió; acá hay que decidirlo aparte porque el índice simple ya existe en producción).
- **Panel (admin-sw v61), tras la 2ª auditoría:** los días del panel de Datos IA se arman en hora argentina (`_diaD`; antes UTC: con
  el server ya corregido, de 21 a 24 h "Cierre de ayer" pedía HOY y los rangos terminaban en mañana) y el "día al azar" de la
  comparativa cae dentro del rango.
- **TTL de `appsessions` / `datosiasnapshots` (mismo defecto que el A3 de AUTOREEMBOLSOS, acá YA desplegado):** los modelos tenían
  `index:true` además del índice TTL ⇒ en producción existe el índice simple y nada se borra. Se quitó el `index:true`, pero Mongoose
  NO reemplaza el índice existente (falla en silencio con `IndexOptionsConflict`). **Mantenimiento, UNA vez, en la base de VIPCARGAS
  (mongosh; MongoDB ≥ 5.1; convierte el índice sin borrarlo):**
  `db.runCommand({ collMod: 'appsessions', index: { keyPattern: { startedAt: 1 }, expireAfterSeconds: 15552000 } })` y
  `db.runCommand({ collMod: 'datosiasnapshots', index: { keyPattern: { createdAt: 1 }, expireAfterSeconds: 63072000 } })`.
  (En una versión anterior: `db.appsessions.dropIndex('startedAt_1')`, `db.datosiasnapshots.dropIndex('createdAt_1')` y reiniciar.)
  Al aplicarlo Mongo borra las sesiones de más de 180 días y el historial de más de 2 años (lo que el diseño siempre dijo).
  El orden respecto del despliegue es indistinto. Los cálculos guardados en el historial antes del arreglo quedan con el día corrido.

**129j. 🔐 Seguridad: el rol `comunidad` podía cambiar la contraseña de CUALQUIER cuenta (réplica #236 de AUTOREEMBOLSOSjygactivo).**
`POST /api/admin/change-password` frenaba a `withdrawer` y limitaba a `depositor`, pero `comunidad` (que pasa `adminMiddleware`) no
tenía límite: podía cambiarle la clave al admin general y entrar con ella. Ahora es una lista de permitidos: llegan admin /
depositor / comunidad, y una cuenta que no es `role:'user'` la cambia solo el admin general. Depositor y comunidad siguen pudiendo
resetear la clave de un cliente. Test: `node scripts/test-admin-change-password.js`. Sin front.
**Pendiente para el owner (igual en AUTOREEMBOLSOS, auditoría del #236):** otras rutas del panel que hoy puede usar CUALQUIER rol
(depositor / withdrawer / comunidad): `POST /api/admin/cbu` (el CBU que ven los clientes), `…/users/:id/login-without-password`,
`…/users/:id/verify-phone`, `POST/DELETE /api/admin/commands` sobre `/sys_*`, `…/roulette/:id/retry-credit` con `force`.

**129h. 🔐 Seguridad (M1): el cambio VOLUNTARIO de contraseña exige SIEMPRE la contraseña actual — también con celular nuevo + SMS y
en la "entrada temporal"; la entrada temporal ya no le saca el celular verificado a nadie — PWA v69 (2026-12-05).** Hallazgo de la
auditoría de la réplica del #114 en AUTOREEMBOLSOSjygactivo (allá es el #230); acá el código tenía la misma forma. Con solo un token
válido (robado) se podía dejar afuera al dueño sin saber su clave: (1) `POST /api/auth/change-password/pending` cambiaba la clave sin
OTP ni contraseña actual también en el cambio voluntario, devolvía un código de acceso temporal y, sobre una cuenta con celular
verificado, ponía `phoneVerified=false` y reemplazaba `phone` dejando el `phoneKey` del número anterior; (2)
`POST /api/auth/change-password` con un teléfono nuevo + su código SMS no pedía la contraseña actual (ese código solo prueba que quien
pide el cambio tiene ESE teléfono). **Arreglo:** en las dos rutas, si `user.mustChangePassword !== true` se exige `currentPassword`
(mismo bloque `bcrypt.compare`, 401 `BAD_CURRENT_PASSWORD`); en la principal el chequeo va ANTES del SMS (no gasta el código). En
`/pending`, una cuenta con celular YA verificado no se toca (se cambia solo la clave: `phoneKept:true`, sin modo temporal ni código);
no se escribe `phoneKey` desde una ruta sin SMS porque es la clave de "un celular = una cuenta" y solo vale para un número verificado.
**El cambio OBLIGATORIO (`mustChangePassword`: alta por agente, link de acceso) sigue igual**, con o sin celular y con entrada temporal.
PWA (`auth.js`): "Contraseña actual" se exige en TODO cambio voluntario, se guarda en el estado pendiente y viaja en el paso del código
y en la entrada temporal; con `phoneKept` cierra como un cambio común. Qué nota la gente: quien cambia la clave desde ⚙️ y además carga
un celular ahora tiene que poner su contraseña actual (el campo ya estaba a la vista); con la app en caché vieja ese caso muestra "La
contraseña actual es incorrecta" hasta recargar. Archivos: `server.js`, `public/js/auth.js`, `public/index.html` (`?v=69`),
`public/firebase-messaging-sw.js` (v69). Test nuevo: `node scripts/test-change-password-guard.js` (ejecuta las dos rutas reales con
dobles y recorre `auth.js` con un DOM simulado; 17 verificaciones fallan contra el código anterior). E2E en 127.0.0.1 (server real +
mongod en memoria): 12/12 de M1. No cambia el panel (sin bump de admin-sw).
**Tras la auditoría independiente — mismo escenario por otro camino, ARREGLADO:** un celular YA verificado no se reemplaza desde la app: `verify-phone/send-otp` y `verify-phone/confirm` responden 403 `PHONE_ALREADY_VERIFIED` (antes de mandar / consumir el SMS). Con una sesión robada alcanzaba con verificar un número propio y después "Recuperar contraseña" por SMS dejaba afuera al dueño (el auditor lo ejecutó de punta a punta). No rompe ninguna pantalla: todas las entradas a verify-phone de la PWA son para cuentas SIN celular verificado; el que cambió de número sigue yendo a soporte, como hasta ahora. La primera verificación y la cuenta en modo temporal siguen igual. 
**⚠️ QUEDA ABIERTO — decisión del owner:** una cuenta SIN celular verificado: con una sesión robada se le puede verificar un celular ajeno (primera verificación) y después recuperar la clave por SMS y retirar. Cerrarlo exige pedir la contraseña actual en la primera verificación (cambia tres pantallas y deja sin retiro por su cuenta a los que entran "solo con usuario"). También queda igual que antes: en el cambio OBLIGATORIO la ruta principal acepta un celular nuevo con su SMS sin contraseña actual (inherente a ese estado). Aclaración: en el cambio OBLIGATORIO por "entrada temporal" con celular ya verificado, ahora solo se cambia la clave (antes desverificaba el celular).
**Registro por invitación (#115), arreglado de paso:** un aviso `/sys_register_invite` VACIADO en COMANDOS hacía que el modo "sólo con invitación" dejara pasar a todos; ahora cae al texto de fábrica. (Sigue igual: un error de base al validar deja pasar.)

**Riesgos conocidos (iguales a la fuente salvo el primero):**
- Para usuarios de la VIEJA, `depositToUser` y el `creditUserBalance` histórico siguen sin devolver `ambiguous` (estado previo de este
  repo). Las ramas `ambiguous` nuevas solo se activan con usuarios mudados o con las funciones que ya verificaban.
- ~~Fueguito: un resultado ambiguo en jugaygana.io devuelve el premio a "pendiente" y la reference no es estable~~ — resuelto en el
  #129d (reference `vip-fire-<id>`, premio frenado). Reintento de la ruleta: tras un ambiguo pide `force`, y el panel no tiene ese botón.
- ~~Un usuario creado directo en jugaygana.io (sin `jugayganaUserId`) no puede reclamar reembolsos~~ — resuelto en el #129b / #129c.

**Verificación.** `node --check` de todos los archivos tocados; `node scripts/check-tdz.js` OK; sin `function` duplicadas en
`server.js`; los 12 `scripts/test-*.js` pasan. Prueba de humo con el `server.js` real (mongod en memoria + JUGAYGANA falsa +
jugaygana.io falsa, todo en 127.0.0.1): 37/37 — arranque limpio, apagada = todo a la vieja, key cifrada, mudanza por botón del
casino / al abrir la app / al cargar / a mano, operar un mudado (carga, saldo, bono, retiro, reembolsos, 410 en platform-login),
carga con jugaygana.io caída → 502 `ambiguous`. NO probado: navegador real, ni nada contra las plataformas reales.

## Sesión 2026-12-04

### 128c. Segunda auditoría de SORTEOS (#128b): id tri-estado, premio que "ENTRÓ", latido del pago, "hasta ayer" — admin-sw v54
- **#128f (prueba real de CARGASGIROX):** un quincenal del mes anterior sin pagar (siempre pasa con el de los últimos días: se revela el 1°) no aparecía en el panel ⇒ no había botón "Acreditar" (la ruta sí pagaba). `GET /api/admin/sorteos` devuelve además `prevMidDraws` (actas `mid` del período anterior) y el panel las muestra en "Quincenales del mes anterior".
- **#128e (prueba real en giroxNARDO):** el titular propio también se reconoce con las palabras en otro orden ("MARTINEZ LUCIA BELEN" = "Lucia Belen Martinez"). OJO con la lista a mano de titulares propios: el modelo Config guarda las keys en minúsculas, así que cargada a mano en la base la key es `ourholders` (con `ourHolders` no se lee).
- **#128d bis (prueba real):** el titular PROPIO de la casa se reconoce aunque el banco lo informe con otra puntuación o espacios ("S.A." vs "SA"): `_holderCompactEq`. Antes, clientes con una transferencia cuyo origen era nuestra cuenta podían quedar excluidos del sorteo como "multicuenta por banco".
- **#128d (hallado por la prueba real de punta a punta):** el admin inicial que siembra el arranque en una base NUEVA no podía entrar ("Credenciales inválidas"): la clave se hasheaba dos veces (`bcrypt.hash` en el arranque + el pre-save del modelo). Ahora va en claro al `create`. No afecta a una base con el admin ya creado.
- **#128d bis (prueba real de punta a punta: server real ×2 + mongod real + JUGAYGANA simulada, 218/224):** (1) `jugaygana.lookupUserOrError` existía pero NO estaba exportada ⇒ el motor de sorteos fallaba al buscar el id de todo jugador sin `jugayganaUserId` (nunca sumaban lo apostado y contaban como falla). Exportada. (2) Riesgo de pago doble dentro de `creditUserBalanceVerified`: un envío sin respuesta que se aplicaba TARDE (después de ~18 s de saldo sin cambios) + el reintento interno = dos acreditaciones. Nueva opción `opts.noRetryAfterAmbiguous` (la usa sólo el pago de premios): en ese caso no reenvía, corta como ambiguo (premio en VERIFICAR + alerta). Los demás flujos siguen igual (decisión del owner si quiere lo mismo en lotes / bonos).
- **Por qué:** segunda revisión independiente (commit 3ddfecd). Nada grave; se verificó y corrigió cada punto. Todo sigue APAGADO.
- **M1 — buscar el id.** `resolveJugayganaUserId` (`getUserInfo`) devuelve null tanto para "no existe" como para HTML / timeout: una
  falla marcaba `noJg` (24 h sin leer, fuera del corte y de la espera de la huella). Los sorteos ahora usan
  `jugaygana.lookupUserOrError` (`_sorteoResolveJgId`): sólo `not_found` (o un username que no coincide exacto) es "sin id"; `error` es
  una lectura fallida común. El id encontrado se guarda en el User como lo hace `jugayganaUserLinkService`.
- **B1 — "ENTRÓ".** Crédito confirmado pero `credited` sin escribir ⇒ el bloqueo guarda `blocked.<uid>.entered = true` y `pay-resolve`
  rechaza "no entró" para siempre (400 `PRIZE_ENTERED`). Panel: "💰 ENTRÓ — falta anotarlo", sin botón "No entró".
- **B2 — latido del pago.** Mientras el pedido de pago sigue vivo, el lock `pay-<ref>` se renueva cada 2 min (sólo si sigue siendo del
  dueño); `pay-resolve` toma el mismo lock ⇒ 409. Se corta en el `finally`.
- **B3 — rechazo "limpio".** `creditUserBalanceVerified` suma un campo ADITIVO `hadAmbiguousAttempt:true` (sólo cuando algún intento de
  esa llamada no tuvo respuesta clara; si no, el resultado es idéntico). En sorteos un rechazo es limpio sólo si es uno de los errores
  explícitos Y ese campo no está. Revisados los 7 llamadores: ninguno copia ni compara el resultado entero.
- **B4 — día de lo jugado.** Si la última lectura buena es de un día ART anterior (o nunca hubo), primero se pide "hasta ayer 23:59:59
  ART" (una consulta más, contada en el tope) y esa diferencia va al día de ayer; después "hasta ahora". Varios días sin leer siguen
  juntándose en ayer (recortado por el techo): las Bases lo dicen.
- **B5 — lock del motor** renovado por tiempo (cada 2 min); si la renovación falla (otra instancia lo tomó) la pasada se corta SIN puntuar.
- **B6:** "No hay sesión válida" corta la pasada al primer aviso · índices `BankMovement.fromCUIT` y `fromName` · el panel refresca con
  `GET /api/admin/sorteos/diag` (liviano) y deja de consultar al salir de la sección · el PREMIO de un sorteo (`metadata.source:
  'sorteo_prize'`) ya no cuenta como regalo en `SORTEO_GIFT_MATCH`.
- **Decidido NO hacer:** una consulta por día en B4 (se pidió simple: una sola "hasta ayer"); test del cambio de `jugaygana.js` contra
  la función real (necesita axios; se cubre del lado de sorteos con el campo simulado).
- **Sin verificar:** Mongo / JUGAYGANA reales; que `royalty-statistics` corte bien un rango que termina a las 23:59:59 ART (misma
  convención de epoch que ya usa el netwin); si falla también la escritura del bloqueo (base caída) `entered` no queda guardado y sólo
  protege la alerta + `sending`; la primera pasada después de este cambio cuesta el doble por jugador (lectura "hasta ayer").

### 128b. Correcciones de la auditoría de SORTEOS (#128): motor de puntos, cierre y pago — PWA v67 · admin-sw v53
- **Por qué:** auditoría independiente del #128 (commit 6d72dd8). No encontró camino de pago doble, pero sí defectos en el motor de
  puntos. Se verificó cada uno contra el código y se corrigió. Sigue todo APAGADO de fábrica (`featureFlags.sorteos`).
- **C1 — regalos sin `userId`.** Los reembolsos (diario / semanal / mensual) y `/api/admin/bonus` guardan la Transaction sólo con
  `username`: el agregado de regalos agrupaba por `userId` y nunca los restaba de `realShare`. Ahora agrupa por `{userId, username}` y
  suma por id + por username (minúsculas). Revisados TODOS los creadores: el resto de los regalos y TODAS las cargas llevan `userId`
  (las cargas no se perdían).
- **C2 / P4 — una cola GLOBAL y carga conservadora.** El motor quedó en 3 pasos (`_sorteoPrep` → cola `_sorteoQueuePick` +
  `_sorteoStats` → `_sorteoScoreOne`): el tope ya no se gasta en orden fijo (el Gran Sorteo no se queda sin lecturas). Tope 400
  consultas HTTP por pasada (antes 1.500; cuenta cada tramo y cada búsqueda de id), pausa 150 ms, ANOTADOS primero y 15% reservado al
  resto. Los logs `info` por consulta se fueron: los sorteos usan `referralRevenueService.getUserWageredForDateRange` (función nueva,
  aparte; `getActiveToken({quiet:true})`). `getUserNetwinForDateRange` (reembolsos / referidos) NO cambió.
- **P1 — jugadores que siempre fallan.** Todo intento anota `statTryAt` y la cola ordena por `max(statAt, statTryAt)`; 3 fallas seguidas
  ⇒ se reintenta cada 6 h; "sin id de JUGAYGANA" (`noJg`) no cuenta para el corte de 25 fallas y se vuelve a buscar una vez por día.
- **P2 — un 200 sin `totals` ya no es "apostó 0".** La función nueva exige `totals` (sin `ARS` = 0 válido; sin `totals`, HTML, `total_bets`
  inválido = lectura fallida). Además un 0 donde antes se leyó apostado (`SorteoScore.segMax`) se descarta: no marca lectura final ni
  guarda el tramo cerrado en 0.
- **P3 / C4 — cierre.** Lectura FINAL = hasta el fin del período y tomada ≥ 3 h después del cierre. La huella automática espera sólo a
  los ANOTADOS con id sin lectura final, como mucho 24 h (antes: a todos, 3 días) ⇒ sale entre +6 h y +24 h; las Bases y el panel lo
  dicen. `revealAt` del acta = `max(fecha nominal, huella real + 12 h)` y la app muestra la del acta. A mano: 409 `PENDING_FINAL` con
  la cantidad y `confirm` en el panel (`force`); el panel muestra cuántos faltan.
- **C3 — "Recalcular" en segundo plano** (202 al instante; el panel refresca solo con `diag.running`). Toast corregido ("1girox").
- **C5 / P5 / P6 — pago.** Acreditado pero `credited` no escrito ⇒ se relee; si no está, `blocked` + `_alertMoneyAmbiguous` (antes sólo
  una nota). "No entró" se rechaza hasta 20 min después del envío (409 `SENDING_FRESH`, dice cuántos minutos faltan). Un
  `success:false` sin `ambiguous` sólo es rechazo limpio si es uno de 4 errores explícitos (`SORTEO_CLEAN_REJECTS`); cualquier otro va a
  VERIFICAR (bloqueado), porque `creditUserBalanceVerified` devuelve sólo un texto y no se puede distinguir un rechazo de negocio de un
  corte. No se tocó `jugaygana.js`.
- **C6** anotados leídos después de las lecturas + `joined` sólo-verdadero en período en curso. **C7** `notifPrefs` + `fcmTokenContext`
  en los selects de pay / pay-resolve. **C8** titulares propios: + `hgcash.accountName`, + `Config['ourHolders']` (array, sin UI), +
  CUIT de cuentas Finpro; CUIT consultado con y sin guiones.
- **C9 — Comunidad.** El comentario "esta app no tiene Comunidad" era falso: se restauró el requisito (apagado de fábrica) con el link
  `Config['communityConfig'].channelUrl`. Sin link no se pide ni se puede tildar.
- **Decidido NO hacer:** tocar `jugaygana.creditUserBalanceVerified` para que exponga el tipo de error (función central de plata: se
  prefirió ser conservador del lado de sorteos); UI para `Config['ourHolders']`; normalizar `fromCUIT` en la colección.
- **Archivos:** `server.js` (bloque SORTEOS), `src/services/referralRevenueService.js` (función nueva + `quiet`), `src/services/sorteos.js`,
  `src/models/SorteoScore.js` (`statTryAt`, `statFails`, `noJg`, `segMax`), `public/js/sorteos.js`, `public/index.html`,
  `public/firebase-messaging-sw.js`, `public/admin-sw.js`, `public/adminprivado2026/admin.js`, `scripts/test-sorteos-{rules,server,front}.js`,
  docs.
- **Sin verificar (no hay node_modules ni acceso a JUGAYGANA):** el formato real de `royalty-statistics` para un jugador SIN juego (si
  viniera sin `totals`, esos jugadores quedarían como lectura fallida: no pierden puntos, pero un anotado así haría esperar la huella
  las 24 h); el ritmo real de 400 consultas; las escrituras condicionales contra Mongo real; el panel en un navegador.

### 128. 🏆 SORTEOS (mensual + Gran Sorteo) — réplica #271 → #271d de BUFFALOGIROX adaptada a JUGAYGANA, APAGADOS de fábrica — PWA v66 · admin-sw v52
- **Qué es:** dos sorteos con ranking ('mensual' y 'gran'): 1° premio por TICKETS numerados (rifa verificable: huella + semilla sobre una
  lista CONGELADA), 2° y 3° por ranking de PUNTOS, SORTEO EXTRA en plata y quincenales, aviso semanal (lunes) y explicación desde Soporte.
  Se replicó el estado FINAL de BUFFALOGIROX (commit `ce9d8ae`, que pasó 3 auditorías y una corrida real), no la historia.
- **Dos interruptores, los dos APAGADOS:** `featureFlags.sorteos` (COMANDOS → "🧩 Funciones nuevas — prender / apagar") y, adentro de la
  sección, `Config['sorteos'].enabled` ("Sorteos visibles en la app"). Con la función apagada: `GET /api/sorteos` → `{enabled:false, off:true}`,
  el resto de las rutas 404 `FEATURE_OFF`, motor y aviso inertes, botón 🏆 de la barra / tarjetas del inicio / ítem del panel / botón del chat ocultos.
- **Archivos nuevos:** `src/services/sorteos.js` (reglas puras), modelos `SorteoEntry/Score/Ticket/Counter/Image`, `public/js/sorteos.js`,
  `public/css/sorteos.css`, tests `scripts/test-sorteos-{rules,server,front}.js`. **Tocados:** `server.js` (bloque entre `// ===== #271 SORTEOS`
  y `// ===== fin #271 SORTEOS =====` — se conservaron las marcas de la fuente para que el test lo recorte —, `features.sorteos` en
  `/api/config/access`, `metadata` en `GET /api/messages/:userId`, 4 comandos `/sys_sorteo_*`, `link` de los lotes), `featureFlags.js`,
  `NotifBatch.link`, índice `BankMovement {matchedUserId, matchStatus}`, PWA (`index.html`, `ui.js`, `chat.js`, `stories.js`, SW) y panel
  (`index.html`, `admin.js`, `admin.css`, `admin-sw.js`).
- **LO QUE CAMBIA RESPECTO DE BUFFALOGIROX (y por qué):**
  1. **De dónde salen los puntos.** Allá: stats de 1girox por LOTE (100 jugadores por request, apostado + bono otorgado). Acá JUGAYGANA
     no tiene consulta por lote ni un "apostado por día": lo que hay es `royalty-statistics` (la fuente del netwin de reembolsos/referidos),
     que devuelve `totals.ARS.total_bets` por jugador y rango de fechas. Se usa ESO (`referralRevenueService.getUserNetwinForDateRange` →
     `totalBets`), el acumulado del período, y la apuesta por día sale — igual que en la fuente — de la diferencia entre acumulados guardados
     (`SorteoScore.cum`). No se inventa ningún dato de apuestas.
  2. **Costo / JUGAYGANA flaky.** Una consulta por jugador ⇒ en serie, con pausa de 120 ms y un TOPE de 1.500 consultas por pasada entre
     todos los sorteos (`SORTEO_STATS_MAX`), primero los que hace más que no se leen (ronda: lo que no entra, entra en la próxima hora). No se
     vuelve a leer a quien se leyó hace menos de 45 min ni a quien ya tiene la lectura final de un período cerrado. 25 fallas seguidas ⇒ se
     da por caída y no se manda nada más en esa pasada. Una consulta que falla NO toca lo guardado de ese jugador (puntos de juego, apostado
     y tickets quedan; los puntos por cargas se recalculan igual porque son locales). Períodos de más de 31 días (Gran Sorteo) van en tramos
     y el tramo cerrado se guarda (`SorteoScore.segs`). Campos nuevos: `statAt`, `statUntil`, `segs`.
  3. **Cierre.** La huella automática del 1° premio ESPERA a que todos los jugadores del período tengan la lectura final (`pendingFinal`
     en el diag), hasta 3 días después del cierre (después sale con lo guardado). Los quincenales no esperan.
  4. **"Los bonos no suman".** JUGAYGANA no informa bonos: la proporción `cargas / (cargas + regalos)` usa los regalos que ESTA app acreditó
     en el período (Transaction `bonus` / `refund` / `fire_reward` + "cargas" que son regalos: `SORTEO_GIFT_MATCH`).
  5. **Pago de premios en plata.** Allá: `girox.creditGift` con reference idempotente. Acá: `jugaygana.creditUserBalanceVerified` (la función
     que manda CLAUDE.md), que NO tiene reference: la garantía de UN pago es local y en pasos — lock `pay-<ref>` → marca `sending` condicional
     en el acta ANTES de mandar → crédito → `credited` apenas se confirma → Transaction con id fijo `srt-<ref>` → `paid` condicional. Rechazo
     limpio ⇒ se suelta `sending`, 502, se reintenta a mano. **Ambiguo, excepción, intento que quedó a medias o "acreditado sin poder
     anotarlo" ⇒ el premio queda BLOQUEADO** (`blocked` + `payErr` "VERIFICAR…" + `_alertMoneyAmbiguous`, sin `credited`): ningún click lo
     vuelve a pagar y nada se reintenta solo.
  6. **Acción nueva "✅ Ya entró / ↩️ No entró"** (`POST /api/admin/sorteos/:key/pay-resolve`, sólo admin general): "ya entró" marca
     acreditado + Transaction + pagado SIN mandar plata; "no entró" quita el bloqueo para volver a tocar 💸 Acreditar. Queda registrado en
     `resolutions` y en una nota interna del chat.
  7. **Sin rollover.** JUGAYGANA no tiene multiplicador: se sacó `payout.rolloverX` (config, panel, Transaction, aviso) y ni las Bases ni
     `/sys_sorteo_paid` lo nombran ("se acreditan directamente en tu saldo").
  8. **Sin lo que esta app no tiene:** equipos (marca fija `VIPCARGAS` en las Bases, sin staff de equipo), Comunidad (el requisito
     `telegram` queda forzado en apagado y sin tilde en el panel), `STAFF_SECTION_API` (no existe acá: el acceso es `adminMiddleware` + "sólo
     admin general" = rol `admin` para editar / sortear / acreditar / resolver), `_giftMeta`, `_sendUserSystemMessage` (el bloque trae su
     `_sorteoSendUserMsg`), `_ourHolderNames` (el bloque trae `_sorteoOurHolders`).
  9. **Multicuenta por banco.** Acá `fromKey` sólo lo llena Finpro: la identidad es el CUIT de origen (hgcash) o, sin CUIT, el nombre
     normalizado (`fromKey` / `_bankFromKey(fromName)`).
  10. **PWA.** No hay menú ☰: el acceso es un botón 🏆 en la barra de arriba (mismo id `menuSorteosBtn`). Textos: "se actualiza varias
      veces por día" (no "cada hora": la lectura es en ronda), sin "plata real" suelto.
- **Validación:** `node --check` en todo lo tocado, `node scripts/check-tdz.js`, grep de funciones duplicadas vacío (server.js y admin.js),
  y TODOS los `scripts/test-*.js` en verde (los 3 de sorteos + los 7 que ya había). El de server cubre el camino ambiguo y la resolución.
- **NO probado (no hay node_modules ni base acá):** el server real, Mongo real (las escrituras condicionales del acta se probaron contra un
  simulador), el `total_bets` real de `royalty-statistics` (el campo se parsea desde siempre pero nadie lo usaba para decidir nada: mirar el
  primer "↻ Recalcular" con un jugador conocido antes de prender "Sorteos visibles"), y el ritmo real de 1.500 consultas por hora.
- **Antes de prender:** cargar premios/fechas, revisar las Bases en la app con un usuario de prueba, y mirar en la sección el renglón del
  motor ("apostado leído de JUGAYGANA: X de Y consultas").

### 127b. Correcciones de la auditoría del #127 (bono general de carga) + dos bugs viejos de bonos en la carga — admin-sw v51
- **Contexto:** la auditoría independiente del #127 no encontró nada grave; se corrigen los detalles que marcó. Sin cambios de diseño:
  NO se agrega un "sin bono general" en la carga manual ni se le pone el tope 30% (las dos cosas, decididas por el owner 2026-12-04: así como está).
- **Toast del panel tras una carga manual:** antes armaba `monto + bonus tipeado` aunque el general lo hubiera reemplazado. Ahora
  `/api/admin/deposit` devuelve también `generalBonusStatus` (`applied` / `pending` / `ambiguous` / `failed` / `unknown` / null) y
  `replacedAgentBonus`, y el toast muestra el bono REAL: con `data.generalBonus` → "incluye BONO GENERAL +X%: $Y (en lugar de tu bonus de
  $Z)"; si sigue en segundo plano / ambiguo → aviso amarillo "todavía NO está confirmado, no cargues nada a mano" (no afirma que entró el
  bonus tipeado); fallo limpio sin bonus tipeado → aviso amarillo. El caso "reemplazó al del cajero y falló limpio" sigue con el toast rojo.
- **POST `/api/admin/general-deposit-bonus`:** APAGAR nunca falla. Con `enabled !== true` se guarda `enabled:false` sobre la config ACTUAL
  (no se mira ni se valida lo que vino del formulario), así un % o tope fuera de rango no impide cortar un bono que regala plata.
- **Card en COMANDOS para cajeros/retiros/comunidad:** el GET usa `adminMiddleware` (la ven), pero guardar es solo del admin general. Ahora
  la card queda en SOLO LECTURA para esos roles (campos deshabilitados, sin botón "Guardar", nota 🔒) y `saveGeneralDepositBonusCfg` corta
  antes de pegarle al backend.
- **Bug viejo (carga manual):** el bono de HISTORIA consumía el premio pendiente del FUEGUITO (`pendingNextLoadBonus`) porque la condición no
  excluía `_storyClaim`. Ahora queda excluido igual que la ruleta, el lote y el general.
- **Bug viejo (hgcash):** un bono app AMBIGUO devolvía `applied:false` sin `blockOthers` y la cascada podía acreditar además ruleta /
  historia / lote: una carga con DOS bonos posibles. Ahora `_hgcashApplyAppBonus` marca `blockOthers` (y `ambiguous`) en ese caso — y
  también si salta una excepción DESPUÉS de pedir el crédito (p. ej. falla la Transaction con el bono ya acreditado). El alerta 🛑 sigue,
  nada se reintenta y el cupón 100% no vuelve. Un fallo LIMPIO sigue dejando correr la cascada (no entró nada) y devuelve el cupón.
- **Validación:** `node --check` (server.js, admin.js, admin-sw.js, test), `node scripts/check-tdz.js`, grep de funciones duplicadas vacío
  y los 7 `scripts/test-*.js` en verde. `scripts/test-general-bonus.js` pasa de 68 a 80 casos (fueguito con historia, estado del general
  en la respuesta, apagar antes de validar, toast y solo lectura del panel, y `_hgcashApplyAppBonus` corrido con dobles: ambiguo /
  excepción / excepción post-crédito ⇒ `blockOthers`; fallo limpio ⇒ sigue la cascada; OK ⇒ applied). Se verificó que los casos nuevos
  fallan con el código anterior.
- **NO probado:** el panel en un navegador, el server levantado ni JUGAYGANA real (no hay node_modules).

### 127. 🎉 Bono general de carga: un % en TODAS las cargas hasta una fecha, sin cargarlo a mano — réplica #267/#268/#270/#270b de BUFFALOGIROX — admin-sw v50
- **Pedido (owner, en BUFFALOGIROX):** "un 20% en todas las cargas hasta el 30 sin que se tenga que cargar manual; si tiene varios bonos, el
  mayor; tope de plata por carga y un % para el resto" (#267) + "si ya tiene cierto saldo, esa carga va sin bono" (#268), con las
  correcciones de sus dos auditorías (#270/#270b). Replicado acá adaptándolo a JUGAYGANA.
- **Qué se hizo:** `Config['generalDepositBonus'] = { enabled, pct, capArs, excessPct, untilDate, maxBalanceArs }`, APAGADO por defecto,
  fecha de fin obligatoria (vale hasta las 23:59:59 ART de ese día, máx. ~3 meses; fechas inexistentes rechazadas), se apaga solo. Card
  "🎉 Bono general de carga" en COMANDOS (debajo de "Bonos automáticos hgcash"); `GET/POST /api/admin/general-deposit-bonus` (POST solo admin
  general). Dos comandos nuevos editables: `/sys_deposit_general_bonus` (línea en el mensaje de la carga) y `/sys_general_bonus_late`
  (aviso aparte si JUGAYGANA tardó).
- **Cómo se engancha (adaptación — acá no hay `_pendingBonusFor`):** el bono en JUGAYGANA es una operación de plata APARTE de la carga.
  `_generalBonusPlan` decide ANTES de cargar (va EL MAYOR contra el bonus que tipeó el cajero o contra el primer bono que la cascada iba a
  dar: [hgcash: bono app] → ruleta → historia → lote, leído con `_peekAutoBonusCompetitor` sin reservar nada; empate ⇒ queda lo de antes) y
  lee el saldo previo si hay tope de saldo (3 s; sin respuesta va CON el bono y avisa). `_applyGeneralBonusOnDeposit` lo acredita DESPUÉS
  con `creditUserBalanceVerified` (ambiguo ⇒ `_alertMoneyAmbiguous`, sin reintento; fallo limpio ⇒ nota "aplicalo a mano") y deja la
  Transaction `bonus` `general_deposit_bonus`. Si gana, la cascada NO corre (aunque el general falle) y ningún otro bono se reserva ni se
  consume (cupón 100% de la app, ruleta, historia, lote, promo vigente, premio del fueguito: siguen vivos para la próxima).
  - Carga manual: el general reemplaza a un bonus MENOR tipeado por el cajero (no se cargan los dos; nota interna); uno mayor o igual va como
    siempre. Mismo esquema de espera/segundo plano que la ruleta (`LOTE_MANUAL_WAIT_MS`). El toast rojo "reintentá el bonus" solo sale si el
    general que reemplazó al del cajero falló LIMPIO. Vale también para las cargas "sin transferencia" (decisión del owner en la fuente).
  - Carga automática (`hgcashAutoCarga`, hgcash y Finpro): el plan va después del candado `HgcashCharge` y de la red de seguridad.
- **No aplica de la fuente (y por qué):** rollover propio (JUGAYGANA no tiene multiplicador: el campo no existe acá); límites
  `fixed_min/fixed_max` del bono (#270: eran de 1girox, que rechazaba la carga entera); el camino "carga devuelta como duplicada" (#270b): acá
  la plataforma no devuelve "duplicate", una transferencia repetida la frena `HgcashCharge` ANTES de cargar y el bono es otra operación, así
  que no hay "bono informado por la plataforma" que comparar. Reserva atómica: no hay cupón que reservar (el general es una regla, no un
  premio del cliente); cada carga lo llama una sola vez.
- **Tope 30% de lo automático:** el general queda EXENTO, igual que los lotes: lo configura a mano el admin general, con fecha de fin, y
  el pedido del owner era justamente elegir el %. Si se quiere el tope, es una línea en `getGeneralDepositBonusConfig` / el POST.
- **De paso:** en la carga manual el bono de HISTORIA se registraba DOS veces en Transacciones (su `story_bonus` + "Bonificación incluida en
  depósito"): la condición ahora excluye `_storyClaim` (y `_generalClaim`). Quedaban sin tocar el fueguito consumido por la historia y el
  bono app AMBIGUO de hgcash que no frenaba la cascada: los dos se corrigieron en el #127b.
- **Validación:** `node --check` (server.js, admin.js, admin-sw.js), `node scripts/check-tdz.js`, grep de funciones duplicadas vacío y los
  7 `scripts/test-*.js` en verde; nuevo `scripts/test-general-bonus.js` (68 casos: fechas, cálculo, config, "va el mayor" contra cajero /
  ruleta / historia / lote / bono app, tope de saldo con JUGAYGANA colgada, crédito OK / ambiguo / excepción / fallo limpio, y el enganche
  en los dos llamadores).
- **NO probado:** contra JUGAYGANA real, con una carga real, el panel en un navegador ni el server levantado (no hay node_modules). La lectura
  de saldo usa `getUserInfoByName`, que colapsa "falló" con "no existe": en los dos casos el bono va igual y queda el aviso. Dos cargas
  simultáneas del mismo cliente leen el mismo saldo previo (como en la fuente). La PWA no muestra ningún cartel del bono general.

## Sesión 2026-11-25

### 126. 💸 ¿De qué CUENTA salen los retiros? — en uso / fija / la de más saldo, saldos a la vista y "🏦 Elegir cuenta" en cada retiro — réplica #223 de AUTOREEMBOLSOSjygactivo — admin-sw v48
- **Owner:** replicar acá el #223 de AUTOREEMBOLSOSjygactivo (commit `683908f`), que el owner ya probó en producción en aquel repo. El
  reporte original: se puso una cuenta de hgcash EN USO para que pague y el retiro salió de OTRA cuenta. Pidió además elegir de qué
  cuenta se paga, o que pague sola la que más plata tenga, poder elegir otra si una falla, y ver el saldo de cada cuenta.
- **Causa (leída en el código; en ESTE repo no se confirmó con logs ni contra hgcash):** un token de hgcash puede ver VARIAS cuentas
  (`GET /accounts`). Al cargar un perfil se guardaba como suya "la primera en pesos" (`_hgValidateCreds` → `apiAccountId`) y, al pagar,
  `resolveHgcashAccountId` buscaba por CBU y si no coincidía caía en ese id guardado → varios perfiles con el mismo usuario de hgcash
  terminaban debitando de la misma cuenta. La nota interna decía el nombre del PERFIL, no la cuenta real.
- **Qué se hizo (igual que la fuente; los comentarios del código conservan el número `#223` de la fuente):**
  - `_hgPickApiAccount(perfil, lista, moneda)`: la cuenta de un perfil es, en orden: la **fijada a mano** (`payAccountId`, campo nuevo
    del perfil en `_hgNormStored` / `_hgAccountPublic`) → única → la de su **CBU** → la de su **titular** (nombre normalizado, UNA sola
    coincidencia) → el id guardado → recién ahí adivina (`how:'guess'`). `resolveHgcashAccountId` la usa; una cuenta adivinada con
    varias a la vista ya NO se guarda en el perfil. Al cargar/editar un perfil con token nuevo que ve varias cuentas tampoco se toma
    "la primera" y se limpia `payAccountId`.
  - **`Config['payoutSource'] = { mode, fixed }`** (`getPayoutSource`): `active` (default, lo de siempre: la cuenta EN USO del banco de
    retiros) · `fixed` (siempre esa cuenta, `hgcash:a2` / `finpro:f1`) · `richest` (la de más saldo en el momento, entre las cuentas de
    los DOS bancos que pueden pagar: `_paySlots()`; saldos por `_paySlotInfo`, caché 20 s).
  - `_payoutPickSource(body, monto)`: `body.source` (elegida a mano para ESE retiro) > `body.provider` (panel viejo cacheado) > el modo.
    `/api/admin/payouts/:id/pay` deja el resultado en `req._paySrc`; el camino de hgcash (`_hgKeyPay` / `_hgAcctPay`) y
    `_payPayoutViaFinpro` pagan con ESA cuenta. El candado anti pago doble (#125), `hgAccountKey` / `fpAccountKey`, `externalID` /
    `process_id` y el recibo NO se tocaron: ya trabajaban por cuenta y reciben la cuenta real que paga.
  - Endpoints: `GET /api/admin/payout-sources` (quien paga retiros), `POST /api/admin/payout-sources` y
    `POST /api/admin/hgcash/accounts/:key/pay-account` (solo admin general). Listado de pagos: `payFrom`, `paySources`, `payFromReady`.
  - Panel (🏛️ Bancos — Configuración → 🏦 Bancos automáticos): bloque **"💸 ¿De qué CUENTA salen los retiros?"** con los tres modos, la
    lista de cuentas con su saldo y la cuenta REAL que debita cada perfil (si el token ve varias, un selector para fijarla). En el
    cartel del retiro, **"🏦 Elegir cuenta"** abre la lista con saldos (reemplaza "Pagar con otro banco" cuando hay más de una cuenta).
    La nota interna agrega `— debitó de "X"` cuando la cuenta real no se llama como el perfil (`_hgDebitNote`).
- **Diferencia con la fuente (más estricto, a propósito):** si la cuenta elegida / fija deja de existir entre la elección y el pago, la
  fuente caía en silencio a la cuenta en uso (y en hgcash el candado y `hgAccountKey` habrían anotado la cuenta elegida mientras
  debitaba la otra). Acá el pago se corta con un 400 ANTES de reclamar el retiro y de descontar fichas, en los dos bancos.
- **Otros lugares que mandan un retiro al banco:** ninguno. El único `createCashOut` y el único `createCvuTransfer` están en
  `/api/admin/payouts/:id/pay`; `pay-other-bank` solo marca "pagado por fuera" y `_pollPayingPayouts` / `sync` solo consultan.
- **Lo que NO cambia:** con el modo por defecto todo sale como antes, salvo que la cuenta de hgcash ahora se identifica por titular
  antes que por el id guardado. "La de más saldo": si ninguna cuenta alcanza, el pago se frena ANTES de descontar fichas; si no se
  puede leer ningún saldo usa la cuenta en uso. Nunca se salta sola a otra cuenta tras un fallo. Las bajadas siguen por la cuenta en uso.
  La ruta legacy `/api/admin/hgcash/credentials` (panel viejo) sigue guardando "la primera" como id (igual que la fuente): con token
  que ve varias cuentas hay que mirar el bloque nuevo y fijarla.
- **Validación:** `node --check` (server.js, admin.js, admin-sw.js), `node scripts/check-tdz.js` y los 6 `scripts/test-*.js` en verde
  (los 5 que había pasaban antes y siguen pasando; nuevo `test-payout-source.js`, 29 casos).
- **NO probado:** contra hgcash ni Finpro reales, ni el panel en un navegador, ni el server levantado (no hay node_modules). No se
  conoce la forma exacta de `GET /accounts` cuando el token ve varias cuentas (se asume que trae `name` y `netBalance`/`balance`): lo
  primero a mirar tras el deploy es el bloque nuevo del panel, que muestra qué cuenta real debita cada perfil.

**#126c — correcciones de las DOS auditorías independientes del #126 (2026-11-25, réplica #223c de AUTOREEMBOLSOSjygactivo, commits
`0f22895` y `c01b064` de la fuente) — admin-sw v49:**
- *Titulares (`_hgPickApiAccount`, `_hgDebitNote`):* fijada > única > CBU > titular IGUAL en forma compacta ("S.A." = "SA"; vale
  titular, accountName y etiqueta) > titular CONTENIDO por PALABRAS ENTERAS (`_hgNameWords` / `_hgNameContains`; solo titular y
  accountName, nunca la etiqueta) > id guardado > adivinar. Antes "JUANA" matcheaba "JUAN ALVAREZ" y un titular exacto perdía si otra
  cuenta lo contenía.
- *Alta / edición de perfil:* `_hgValidateCreds` conserva `cbu`/`cvu`/`accountNumber`/`holderName`/`alias` de cada cuenta que ve el
  token; `_hgIdForNewToken(prof, v)` decide el id (la única, o la que se identifica por CBU / titular; si no, null + aviso) en el
  alta/edición Y en la ruta legacy `/api/admin/hgcash/credentials`, que ya NO guarda "la primera" (limpia `payAccountId`; el
  `accountId` global de `Config['hgcash']` queda null si el token ve varias). Esto cierra lo que la entrada de arriba dejaba anotado
  como pendiente de la ruta legacy.
- *Pago doble (lo más importante):* (a) `resolveHgcashAccountId({ acct })` — un pago con perfil fijado ya NO usa "la cuenta del
  último movimiento" como respaldo si hgcash no responde (podía ser de otra cuenta y el `externalID` no deduplica entre cuentas):
  sin cuenta cierta, el pago no sale; (b) `PendingPayout.lastSendAccountId` + `_payoutNoteSend(…, realAccountId)` +
  `_payoutResendGuard(…, realAccountId)`: "misma ruta" exige también la misma cuenta REAL del banco → mismo perfil con otra cuenta
  real = espera de 2 min + confirmación; el reintento por 403 actualiza la cuenta anotada; Finpro no pasa cuenta real (queda null,
  se comporta como antes); (c) `_payoutPickSource(body, monto, prev)`: en "la de más saldo", un REINTENTO con envío anterior no
  rechazado con claridad vuelve por la MISMA cuenta (`why:'retry-same'`) si sigue existiendo; cambiar de cuenta en un reintento solo
  lo hace una persona con "🏦 Elegir cuenta"; (d) `_paySlotNoWebhook`: un perfil hgcash sin secreto propio queda fuera de la elección
  automática SOLO si otro perfil tiene secreto (si ninguno tiene, los avisos entran por el de AWS y todas participan); el panel lo marca.
- *Otros:* alcanza con que la cuenta ELEGIDA tenga token (antes exigía `hgcashPay.isEnabled()` = la cuenta en uso); la respuesta del
  pago trae `paidFrom` (hgcash y Finpro) y el aviso muestra "SALIÓ POR …" (escapado); el selector de cuenta a fijar muestra moneda y estado.
- *Llamadores revisados:* `_payoutNoteSend` y `_payoutResendGuard` tienen 2 cada uno (hgcash y Finpro, los dos dentro de `/pay`);
  `_payoutPickSource` y `resolveHgcashAccountId` solo se llaman desde `/pay`. Con el modo por defecto (`active`) todo sale como antes;
  no se tocó `externalID` / `process_id`, la espera de 2 minutos ni ninguna confirmación.
- **Queda SIN hacer:** no hay alarma de "posible pago doble" entre dos cuentas del MISMO banco (solo entre bancos); un retiro fallado
  ANTES de este deploy no tiene `lastSendAccountId` (el candado lo trata como antes: mirarlo en el banco antes de reintentar por otra
  cuenta real); los perfiles con id guardado de antes que no matcheen por CBU / titular siguen con ese id → revisarlos UNA vez en
  "¿De qué CUENTA salen los retiros?".
- **Validación:** `node --check` de los archivos tocados, `check-tdz`, los 6 `scripts/test-*.js` antes y después en verde
  (`test-payout-source.js` 30 → 47 casos, incluye "ninguna función declarada dos veces en server.js"; `test-payout-guard.js` 12 → 14).
  Chequeo de funciones duplicadas en server.js y admin.js: vacío antes y después.
- **NO probado:** contra hgcash ni Finpro reales, ni el panel en un navegador, ni el server levantado (no hay node_modules). Sigue sin
  conocerse la forma real de `GET /accounts` con un token que ve varias cuentas (se asume que trae `cbu`/`cvu` y `name`).

## Sesión 2026-11-22

### 125. 🛑 Candado anti PAGO DOBLE + retiro "VERIFICANDO" + alerta de pagos hechos por FUERA de la app + comprobante Finpro + la IA lee el COELSA + cuenta fuera de la rotación — réplica #219, #220 y #221 de AUTOREEMBOLSOSjygactivo — admin-sw v47
- **Owner:** replicar acá todo lo hecho el 22/11 en AUTOREEMBOLSOSjygactivo (commits b9a92ed, 5e75dab, 2798db2, 541fe6c). El **análisis del
  incidente del 20/11** (tres retiros pagados dos veces, $2,4M) se hizo EN AQUEL REPO con los logs de AWS: cada retiro pasó UNA sola vez por
  `POST /api/admin/payouts/:id/pay`; el segundo pago fue una transferencia cargada **por fuera de la app, directo en hgcash** (saliente sin
  `externalID`). Detalle, ids y horarios: WORKLOG #219/#220 de AUTOREEMBOLSOSjygactivo. Acá solo se trajo el código.
- **Candado anti pago doble (#219 de la fuente):** `_payoutResendGuard` (server.js, antes de `_payPayoutViaFinpro`), llamado por los DOS
  caminos de pago antes de reclamar el retiro: (1) ya hay una salida del banco con el id de ese retiro → no se paga otra vez, ni confirmando;
  (1b) desde que se pidió el retiro salió el mismo monto al mismo CBU por fuera de la app → pide confirmación antes del primer envío;
  (2) después del envío anterior salió el mismo monto al mismo CBU sin ligar a otro retiro → pide confirmación; (3) reintento por OTRA cuenta
  u OTRO banco → espera 2 minutos (`PAYOUT_RESEND_COOLDOWN_MS`) y, si el envío anterior no fue un rechazo claro, pide confirmación. Por la
  misma cuenta no espera. Cada envío se anota ANTES de mandarlo (`_payoutNoteSend` / `_payoutNoteResult` → `PendingPayout.lastSendAt/Bank/
  Account/Result` + `sendLog`, últimos 20).
- **hgcash, cuenta fija durante el pedido:** perfil + token + `accountId` se fijan al empezar (`_hgAcctPay` / `_hgTokPay`):
  `createCashOut({ token })`, `lookupAlias(alias, token)`, `resolveHgcashAccountId({ force, acct })` (si el token ve varias cuentas usa la
  del CBU o id de ESE perfil, no "la primera").
- **Operador:** nota interna "💸 Retiro ENVIADO por <banco · cuenta>"; el cartel de confirmación dice **SALE POR: <banco · cuenta>**; la nota
  de fallo aclara si el pago PUDO haber salido.
- **Retiro "VERIFICANDO" (#221 de la fuente):** envío a hgcash sin respuesta clara (red / 5xx / 408 / 429) → `failed` + `hgSendUnknown` +
  `verifyUntil` = ahora + 3 min (`PAYOUT_VERIFY_MS`). Mientras dura (`_payoutVerifyBlock`): `/pay` (los dos bancos), `/pay-other-bank`,
  `/cancel` y `/dismiss` devuelven 409. Si el banco avisa (webhook de estado → rama `_wasUnknown` de `handlePayoutStatusWebhook`, o la SALIDA
  con nuestro `externalID` en el webhook de movimientos) el retiro pasa solo a en proceso / pagado; un ERROR claro libera la ventana; a los
  3 min sin aviso, nota "ya se puede reintentar". Un 4xx claro sigue siendo 400 ("El banco RECHAZÓ el pago (no salió)").
  Cartel del chat (`loadPayoutBanner`, `GET /api/admin/payouts?status=chat`): RETIRO PENDIENTE / 🛑 VERIFICANDO (sin botones, cuenta
  regresiva) / ⏳ PAGO EN PROCESO ("🔄 Consultar estado") / PAGO FALLADO (dice si fue rechazo o sin respuesta). Se refresca con el evento de
  socket `payout_update` y cada 15 s. Los errores de pago ahora son `alert`.
- **Pagos por fuera de la app (#220 de la fuente):** `_alertUnknownOutbound` — cuando el banco informa una salida `outKind:'unknown'` que
  coincide en monto + CBU con un retiro de las últimas 48 h, nota interna roja en el chat ("🛑 POSIBLE PAGO DOBLE" / "⚠️ RETIRO PAGADO POR
  FUERA DE LA APP"). Espera 20 s (y reintenta a 60 / 120 s) por si el vínculo con un pago nuestro llega después. Una alerta por movimiento
  (`raw._extAlertAt`). Log `[bank-out-externo]`. Hooks: webhook de hgcash y saliente de Finpro (`/api/finpro/webhook`).
- **Comprobante Finpro (#220):** `maybeSendFinproReceipt` — al confirmarse un pago por Finpro el cliente recibe un comprobante en TEXTO
  (monto, fecha, titular de la cuenta que pagó, destino, CBU, código COELSA). Editable en COMANDOS: `/sys_payout_receipt_finpro` (vacío = no
  se envía). Idempotente por `receiptSentAt`.
- **COELSA del comprobante (#219):** la IA devuelve además `codigo_coelsa` (`comprobanteAiService.normCoelsa`: 22 alfanuméricos con letras
  y números) → `Comprobante.coelsaCode`; lo usan `_finproVerifyInputFor` (ya lo leía) y `_comprobanteMatchesMovement` (regla 1b). Si Finpro
  no lo encuentra por código se prueba también por monto. **Bug de fondo corregido:** una búsqueda por MONTO no concluyente ya no deja el
  comprobante en `needs_review` (el aviso del banco que llega después lo puede cargar solo). Texto "✅ Comprobante verificado — no es
  duplicado" → "Comprobante NO repetido… que la plata ENTRÓ lo confirma el aviso CARGA AUTOMÁTICA o el banco".
- **Cuenta fuera de la rotación (#219):** tilde "entra en la rotación" por cuenta (`bankRotation.limits[id].skip`).
- **Adaptaciones de este repo (lo que NO es igual a la fuente):**
  - **Clasificación de salientes de hgcash (nueva acá):** el webhook de hgcash de este repo no etiquetaba las salidas (en la fuente lo hace el
    #155, bandeja del banco). Se agregó lo mínimo: `Outbound` con `externalID` → `outKind:'payout'` + `payoutId`; sin `externalID` →
    `'unknown'`; `sweep-…` (reenviado de un proyecto hermano) → `'sweep'` solo como etiqueta. Sin eso ni la alerta ni el "sí salió" del #221
    funcionan. Los salientes de hgcash guardados ANTES de este cambio no tienen `outKind` (no alertan ni cuentan para el paso 1b).
  - **Sin bajadas:** no existe `BankSweep` → se quitó ese chequeo de `_alertUnknownOutbound`.
  - **Sin Telegram:** `telegramAlert` es el stub inerte de siempre → la alerta de saliente externo acá es SOLO el log + la nota en el chat
    (cuando coincide con un retiro). Un saliente externo que no coincide con ningún retiro solo deja el log.
  - **IA de comprobantes:** el servicio de este repo es el viejo (un solo prompt, sin esquema de salida): `codigo_coelsa` se sumó a ese prompt.
  - **Arreglo sobre la fuente:** en `loadPayoutBanner` la fuente quedó con `title=""Sale por …` (comilla de más, rompe el tooltip del botón
    Pagar); acá se dejó `title="Sale por …`. Avisado para corregirlo allá.
  - No aplica nada de `plat.*` / mudanza (este repo no los tiene).
- **Validado:** `node --check` (server.js, admin.js, admin-sw.js, modelos, comprobanteAiService, tests), `check-tdz`, `test-payout-guard`
  (12), `test-bank-rotation` (21), `test-finpro-accounts` (43), `test-finpro-webhook` (17), `test-casino-url` (9). Funciones nuevas comparadas
  con `diff` contra la fuente (iguales salvo lo de arriba). **NO probado** en navegador, contra los bancos ni con la IA real: mirar el cartel
  en el primer pago real tras el deploy y si el aviso interno muestra "COELSA …".
- **Límites (iguales a la fuente):** la app avisa, no impide un pago hecho en el panel del banco. hgcash no tiene consulta por nuestro id:
  en la ventana de 3 min solo se ESPERA su aviso; "no informó ninguna salida" no prueba que no salió.

## Sesión 2026-11-20

### 124. 🏦 Cambiar la cuenta en uso desde cualquier pantalla (todos los roles menos comunidad) + registro de quién la cambió — admin-sw v46
- **Pedido del owner (2026-11-20):** que TODOS los roles del panel puedan cambiar la cuenta en uso, salvo `comunidad`, y que quede
  registro de quién, con qué rol y a qué hora se hizo cada cambio manual.
- **Botón fijo "🏦 <cuenta>"** (abajo a la izquierda, `bankQuickChip` en `admin.js`, se dibuja solo): abre un cuadro con el selector de
  todas las cuentas de los dos bancos + "USAR ESTA" + el registro. No depende de ninguna sección, así que lo ven los encargados aunque no
  entren a 🏛️ Bancos — Configuración. Usa `GET/POST /api/admin/bank-in-use`, ahora con `_bankCanSwitch` (cualquier rol del panel menos
  `comunidad` / `publisher_admin`).
- **Registro:** `Config['bankSwitchLog']` (últimos 200: `at, by, role, bank, account, from, via`), escrito por `_bankSwitchLog` desde la
  barra y desde el "USAR ESTA" de las cards de hgcash y de Finpro. Se lee con `GET /api/admin/bank-in-use/log`. La rotación AUTOMÁTICA
  sigue en su propio "Últimos cambios".
- Validado solo con `node --check`, `check-tdz` y los tests de bancos; **no probado en navegador**.

### 123. 🏛️ BANCOS completo: Finpro (segundo banco con API, hasta 3 cuentas) + 🏦 Bancos automáticos + rotación automática + pagar por el otro banco — réplica #202, #207–#210, #212–#214 y #216 de AUTOREEMBOLSOSjygactivo — admin-sw v45
- **Owner:** replicar acá "tal cual quedó" todo lo de bancos de AUTOREEMBOLSOSjygactivo. Este repo ya tenía las 3 cuentas hgcash (#121) y la
  sección 🏛️ Bancos — Configuración (#122); faltaba Finpro entero y todo lo posterior. El código de bancos quedó IGUAL al de la fuente
  (bloques comparados con `diff`), salvo las adaptaciones de abajo. NO se trajo la mudanza a jugaygana.io ni `plat.*`: la plata sigue por
  los clientes de siempre (`jugaygana.depositToUser` en `hgcashAutoCarga`, `_deductChipsAtConfirm` en el retiro).
- **Finpro (#202):** `src/services/finproService.js` (nuevo, idéntico a la fuente). Hasta 3 cuentas en `Config['finproAccounts']` (cifradas con
  `_credEncrypt`; panel > SSM `FINPRO_*`), una EN USO y las otras de respaldo. Cargas: webhook `POST /api/finpro/webhook` (firmado, fail-closed
  en producción sin secreto) → `_finproIngestIncoming` → `BankMovement` con `provider:'finpro'` + `accountKey` → el MISMO pipeline de hgcash
  (`hgcashMatchFromMovement` / `hgcashAutoCarga`); respaldo: verificación del comprobante (`_finproVerifyComprobante`, re-verifica cada 2 min
  hasta 90 min). Retiros: `_payPayoutViaFinpro` (un lote por pago, `fpProcessId`/`fpTransactionId`/`fpAccountKey`), estado por
  `_finproSyncPayout` (poll, botón, callback `POST /api/finpro/callback`). `handlePayoutStatusWebhook(p, provider)` sirve a los dos bancos.
- **🏦 Bancos automáticos (tres llaves, #202):** por dónde ENTRAN las cargas (`hgcash.enabled` / `Config['finpro']`), por dónde SALEN los
  retiros (`Config['bankProvider']` → `getBankProvider()`) y qué cuenta VE el cliente (`Config['bankShown']` → `getBankShown()`: solo ese
  banco reescribe `Config['cbu']`). Defaults = todo por hgcash, o sea **sin tocar nada el comportamiento es el de antes**.
- **Rotación automática (#207, #210, #213, #216):** card 🔁 en Bancos — Configuración, TODO apagado por defecto. `Config['bankRotation']` +
  `_bankRotationTick` (cada 2 min): rota la cuenta en uso por caída (N controles) o por tope día/mes de plata entrante; destino elegible por
  cuenta ("Al rotar pasa a"); otro banco solo con `crossBank`; `movePayouts` mueve también los retiros (solo por caída); vueltas (`loop`,
  `Config['bankRotationLap']`) cuando todas llegan al tope del DÍA (el del mes no da vueltas); candado `Config['bankRotationLock']`.
  Nota interna "transfirió a una cuenta que NO es la que está en uso" en la carga automática (#207).
- **Barra única (#208):** `GET/POST /api/admin/bank-in-use` (admin/depositor/withdrawer) con las cuentas de los dos bancos.
  ⚠️ **Adaptación:** en la fuente vive en la sección 🏦 Banco (bandeja), que este repo NO tiene → acá quedó arriba de 🏛️ Bancos —
  Configuración (solo admin general la ve). `loadBanksConfigSection()` la carga y `bankUseAccount()` refresca las cards de abajo.
- **Retiros desde el chat (#213/#214):** `POST /api/admin/payouts/:id/pay` acepta `body.provider` (pagar ESE retiro por el otro banco) y
  `confirmOtherBank` (409 `needsConfirm` si hubo un intento anterior dudoso por el otro banco). Botones: **💸 Pagar / 🔁 Pagar nuevamente** ·
  **🏦 Pagar con otro banco** (solo si el otro banco está listo) · **✅ Ya lo pagué por fuera** (el botón viejo que marca pagado a mano).
- **#212:** `POST /api/admin/hgcash/accounts` y `/finpro/accounts` exigen CBU/CVU de 22 dígitos + alias (alta y edición), y al reescribir
  `Config['cbu']` ya no se hereda nada de la cuenta anterior. **#209:** sin carteles de "URL de desarrollo" de Finpro.
- **Arreglo que vino con el #202:** el bloque de hgcash estaba DUPLICADO en `index.html` (seguía en COMANDOS además de Bancos —
  Configuración: 36 ids repetidos, `getElementById` agarraba el de COMANDOS, oculto). Se sacó el de COMANDOS, como hizo la fuente.
- **Adaptaciones por lo que este repo no tiene** (bandeja del banco / cierre diario / bajadas #155, alertas por Telegram, auditoría IA,
  "CBU de otro proyecto"): `handlePayoutStatusWebhook` sin la rama de bajadas; `telegramAlert` es un stub inerte (los avisos de rotación y
  de "posible pago doble" quedan solo en nota interna del chat y log); helpers nuevos `_cbuSameAccount`, `_bankFromKey`,
  `getPublicBaseUrl()` (= `PUBLIC_BASE_URL`); `BankMovement` suma `provider`, `processedEvents`, `fromKey`, `resolutionNote`, `outKind`,
  `payoutId`; `Comprobante` suma `finproVerifyStatus/finproVerify`; `PendingPayout` suma `fp*` y `hgSendUnknown`. No hay barra de Finpro en
  🏦 Banco ni `finproEnabled` en la bandeja (no existen acá).
- **Datos de producción:** no se renombró ninguna clave de `Config`. Claves nuevas: `finpro`, `finproAccounts`, `bankProvider`, `bankShown`,
  `bankRotation`, `bankRotationLap`, `bankrotationlock`. Los `BankMovement` viejos no tienen `provider` (= hgcash; se filtra con
  `{ $in: ['hgcash', null] }`).
- **Pendiente del owner:** cargar las cuentas de Finpro en el panel (API key/secret, secreto del webhook, nuestro CVU + alias), dar de alta
  en Finpro el webhook `<dominio>/api/finpro/webhook` (el callback de retiros viaja en cada pago). Las credenciales NO van en el repo.
  ⚠️ Las cuentas hgcash ya cargadas SIN CBU de 22 dígitos o sin alias no se van a poder EDITAR hasta completarlos (#212); siguen funcionando.
- **Validado:** `node --check` (server.js, admin.js, admin-sw.js, modelos, finproService, tests), `node scripts/check-tdz.js`,
  `node scripts/test-finpro-accounts.js` (43), `test-finpro-webhook.js` (17), `test-bank-rotation.js` (19), `test-casino-url.js` (9).
  **No probado** contra los bancos reales ni con el server levantado (no hay node_modules acá).

## Sesión 2026-11-04
- **Guard de fichas (réplica AUTOREEMBOLSOS #217):** el `/pay` por hgcash lleva `debitConfirmed !== true`, igual que el de Finpro: reintentar un pago que ya descontó fichas no vuelve a descontar.

### 122. Sección propia "🏛️ Bancos — Configuración" debajo de COMANDOS (réplica del #224 de CARGASGIROXactivo) — admin-sw v44
- **Owner:** "lo de separar bancos de comandos, la última modificación de CARGASGIROXactivo, implementala en todas". Es el mismo cambio del #224
  de CARGASGIROXactivo: solo panel, sin cambios de back ni de endpoints.
- `index.html`: ítem de menú `data-section="banksConfig"` (`.nav-item-banks-config`, solo admin general) debajo de Comandos y
  `<section id="banksConfigSection">` con TODO lo de bancos movido tal cual desde COMANDOS (mismos ids y funciones): datos de pago que ve
  el cliente (card CBU, ahora con nota de que USAR ESTA la completa sola), 🏦 Banco automático (hgcash) con sus credenciales, 🏦 Cuentas hgcash, 🔁 reenvío de avisos y 🏦 Movimientos del banco. COMANDOS queda con lo demás (título "Comandos y Configuración").
- `admin.js`: `switchSection('banksConfig')` → `loadBanksConfigSection()` (= `loadCBUConfigOnly()` + `loadHgcashConfig()`, que a su vez
  carga credenciales, cuentas, fan-out y movimientos); `loadCBUConfig()` (COMANDOS) ya no llama `loadHgcashConfig()`;
  `_hgcashPanelVisible` mira `banksConfigSection` (antes `commandsSection`) para el refresco en vivo de movimientos; al activar una cuenta
  se recarga la card CBU solo si la sección está abierta.
- Docs: ARCHITECTURE (panel: dónde vive lo de bancos), CLAUDE.md (gotcha de cuentas hgcash: dónde está).

### 121. Hasta 3 cuentas hgcash a la vez + cuenta ACTIVA rotable con un botón + qué cuentas cargan solas (réplica #223/#223b de CARGASGIROXactivo) — admin-sw v43
- **Owner:** "replicá lo de hgcash nuevo de poner más de 1 hgcash disponible en los 8 repos; prolijo, sin romper nada". Antes había UNA sola
  cuenta hgcash cargada desde el panel (un token, un secreto, un titular/CBU) y rotar era pegar credenciales nuevas cada vez.
- **Modelo:** `Config['hgcashAccounts'] = { accounts: [{ key 'a1'|'a2'|'a3', label, tokenEnc/tokenLast4, secretEnc/secretLast4, accountId,
  accountName, cbu, alias, bank, titular, incomingEnabled, updatedBy/At }], activeKey, switchedBy, switchedAt, incomingMode 'all'|'active' }`
  (cifrado con la misma clave derivada de JWT_SECRET que las credenciales de antes). **Migración automática:** la primera lectura sin
  `hgcashAccounts` convierte `Config['hgcashCredentials']` + `hgcash.accountName/cbu/accountId` + `Config['cbu']` en la cuenta `a1` activa →
  no hay que reconfigurar nada tras el deploy.
- **Qué manda la cuenta ACTIVA:** `hgcashPay.setTokenOverride(activa.token)` (retiros, saldo, alias-lookup); al activar,
  `_hgApplyActiveToConfigs` escribe `hgcash.accountName/cbu/accountId` (matcheo) y `Config['cbu']` (titular/banco/CBU/alias que ve el cliente).
  Si la cuenta no tiene titular/CBU/alias cargados, avisa y deja el CBU anterior.
- **Las cargas entran por TODAS (default):** `_hgcashWebhookSecretEntries()` devuelve `[{key, secret}]` de todas las cuentas (sin ninguna → SSM,
  regla de siempre); el webhook identifica por cuál secreto entró (`matchedKey`) y lo guarda en `BankMovement.accountKey` (campo nuevo);
  `ensureHgcashAccountIdSaved(accountId, key)` guarda el `accountId` en ESE perfil y solo cachea en `hgcash.accountId` si es la activa;
  `_comprobanteToOurBank` reconoce el CBU/titular de cualquiera. **Qué cuentas cargan solas:** `incomingMode` `'all'` | `'active'` (solo la en
  uso) y `accounts[].incomingEnabled` (pausa por cuenta) → `_hgAccountReceives(a)`; `_hgMovementAutoOff(m)` da el motivo: la transferencia a una
  cuenta que no recibe se registra igual pero queda `pending` en Movimientos del banco con `chargeError` explicativo (`hgcashMatchFromMovement` no la carga,
  `hgcashMatchFromComprobante` no la toma de candidata, `_comprobanteToOurBank` ignora su CBU/titular); cargarla a mano desde el chat sigue andando.
- **Pagos atados a su cuenta:** `PendingPayout.hgAccountKey` (campo nuevo) guarda qué perfil pagó; `hgcashService`
  acepta `token` opcional en TODAS las llamadas y las consultas de estado/recibo pasan `_hgTokenFor(hgAccountKey)` → un pago hecho desde A se
  sigue consultando con el token de A aunque se rote a B. El pago llama `_loadHgcashCredentials()` antes de resolver la cuenta (el
  cambio desde otra instancia aplica al instante; la recarga periódica bajó de 60 s a **15 s**). `resolveHgcashAccountId` usa el `accountId` del
  perfil activo como fallback y lo cachea ahí cuando lo resuelve por API.
- **Endpoints:** `GET /api/admin/hgcash/accounts` (admin/depositor/withdrawer; `canEdit` solo admin), `POST` (admin: upsert con `key?`, label,
  token?, webhookSecret?, titular, cbu 22 díg. o vacío, alias, bank; prueba el token contra `GET /accounts` y toma `accountId`; máximo 3; cuenta
  nueva exige token; sin secreto avisa), `DELETE /:key` (admin; la activa no se borra si hay otras), `POST /:key/activate` (admin/depositor/withdrawer
  = **el encargado rota**), `POST /accounts/incoming-mode {mode}` y `POST /:key/incoming {enabled}` (avisan si no queda ninguna cuenta recibiendo).
  Legacy `POST /api/admin/hgcash/credentials` escribe sobre la activa (o crea `a1`); `DELETE` borra TODAS y vuelve a SSM. Los movimientos del
  panel llevan `hgAccount {key,label,active}`.
- **Panel:** la card 🔐 de una sola cuenta pasó a **"🏦 Cuentas hgcash (hasta 3)"** (mismo lugar, Comandos → Banco automático): lista con ● ACTIVA,
  token/secreto …últimos 4, datos de pago, estado de cargas (⚡ recibe / ⏸️ pausada / ⚪ no carga sola por el modo), botones **🔁 USAR ESTA** /
  ⏸️ Pausar cargas / ▶️ Reanudar / ✏️ Editar / 🗑️, radio "⚡ Cargas automáticas: por todas / solo por la cuenta en uso", formulario Agregar/Editar y
  "Borrar todas y volver a AWS".
  Movimientos del banco muestran una etiqueta con la cuenta por la que entró (`_hgAccountTag`, verde = en uso).
- **Pendiente del owner tras el deploy:** cada cuenta hgcash nueva necesita el webhook dado de alta en hgcash apuntando a la MISMA URL
  (`/api/hgcash/webhook`) con su propio secreto; cargar titular/CBU/alias en cada cuenta para que el cliente vea los datos correctos al rotar.
- Validado con `node --check` (server.js, hgcashService, modelos, admin.js, admin-sw) + `check-tdz`. Docs: ARCHITECTURE (auto-carga hgcash),
  CLAUDE.md (gotcha de cuentas hgcash).

## Sesión 2026-10-29

### 120. 🎰 La página del CASINO se cambia desde COMANDOS (`/sys_casino_url`) (réplica #247 de SANTINOGANAMOS) — SW v65 / ui.js?v=65
- **Owner:** el link principal del casino puede cambiar (bloqueo, dominio nuevo); un encargado lo tiene que poder cambiar desde COMANDOS y
  que todos los clientes entren al nuevo. Antes estaba fijo en el código (`https://www.jugaygana44.bet` en `ui.js` y en `/api/auth/platform-login`).
- **JUGAYGANA NO tiene login automático al casino** (revisado 2026-10-29): el botón abre el modal que copia usuario y clave y "🎰 Abrir Casino"
  abre la página; el `jugayganaToken` que devuelve el login se guarda en sessionStorage pero NADIE lo usa para entrar. Por eso, como en
  GANAMOS, cambia SOLO el link (en los repos de 1girox el mismo comando re-apunta el dominio del SSO).
- **Hecho:** comando **`/sys_casino_url`** (tipo info, arranca vacío = `JUGAYGANA_PLAY_URL` o `https://www.jugaygana44.bet`). server.js:
  `getCasinoPlayUrl()`, `_cleanCasinoUrl` (http/https con dominio; `jugaygana55.bet` → `https://jugaygana55.bet`; texto inválido ⇒ 400) y
  `_refreshCasinoUrl()` (al arrancar, cada 60 s para las otras instancias de EB y al guardar el comando en esta). 🔒 **Solo el admin general**
  lo puede guardar (403 para cajeros): acá el POST de comandos está abierto a todos los roles del panel y el modal del casino le muestra al
  cliente su clave — un link falso se la robaría. Público `GET /api/config/casino-url` (sin caché); `/api/auth/platform-login` devuelve
  `platformUrl` = la de COMANDOS.
- **PWA:** `VIP.ui._loadCasinoUrl()` al cargar `ui.js` y cada vez que se abre el modal del casino; `goToPlatform` abre `VIP.ui._casinoUrl`
  (window.open dentro del toque, sin esperar el fetch, para que el bloqueador de pop-ups no lo frene). Sin respuesta = la de siempre.
- **No cambia:** los textos de COMANDOS que mencionan jugaygana44.bet / jugaygana.bet (`/sys_deposit*`, `/sys_bonus`, `/sys_welcome`): se editan a mano.
  Para "borrar" el comando: dejar el texto VACÍO y guardar (los `/sys_*` no se pueden eliminar acá).
- Test en frío: `node scripts/test-casino-url.js` (9). `node --check` + `check-tdz` OK. **Necesita deploy EB.** PROBAR: COMANDOS →
  `/sys_casino_url` = la página nueva → esperar 1 min → abrir el casino desde la app → "Abrir Casino" abre la nueva.

## Sesión 2026-10-26

### 119. 📣 Meta: la CARGA AUTOMÁTICA del banco ahora manda el `Purchase` (antes el píxel recibía el registro pero no la venta)
- **Qué pasaba:** `hgcashAutoCarga` (transferís y se acredita sola) no llamaba a `metaCapi.track('Purchase')` ni al aviso de fb-ads:
  sólo lo hacían la carga manual del agente y la autogestionada. Como casi todas las cargas entran por el banco, Meta (píxel propio y
  píxeles de publicistas) veía registros y casi ninguna compra. PAUTANUEVAsantino lo había arreglado el 2026-08-24; acá nunca se pasó.
- **Fix (réplica del de PAUTA):** en el camino de éxito de `hgcashAutoCarga`, `Purchase` con `content_name 'deposit_hgcash'`, `value/currency`,
  `order_id` = id de la operación, `externalId` del cliente (así va al píxel de SU publicista según el alcance), **IP y navegador del registro**
  (`metaCapiService.buildUserData` ahora usa `userInfo.clientIp/clientUserAgent` cuando no hay request) y `eventSourceUrl` = su landing.
  Esta página no tiene `_isFirstDeposit` ni filtro FTD en el servicio ⇒ se manda cada carga.
  Fire-and-forget dentro de try/catch: nunca frena la acreditación. Sólo servidor (sin SW). Archivos: `server.js`, `src/services/metaCapiService.js`.
- **Ojo (Meta):** si un píxel tiene cargado un "código de prueba" (`META_TEST_EVENT_CODE_n` o el campo del panel), TODOS sus eventos salen como
  prueba y no cuentan como conversiones: dejarlo vacío fuera de las pruebas.

### 118. RÉPLICA DE PICA ROJA — tanda 4: 🧭 CENTRO DE AVISOS (recorrido, avisos de reembolso, preferencias, revisión semanal) y 🤖 PILOTO AUTOMÁTICO de notificaciones (en OFF, dos interruptores en COMANDOS)
- **Interruptores:** `notifCenter` (recorrido por cliente + avisos "reclamá tu reembolso" + revisión semanal + preferencias del
  cliente) y `autopilot` (campaña masiva diaria). Rutas de panel admin-only con `_ncGate(flag)` (404 `FEATURE_OFF` apagado).
  Al **apagar** el piloto se borran sus campañas futuras (`_autopilotClearFuture`, hook `onFeaturesChanged`); al prenderlo se
  programa al toque. **No usan IA:** son reglas (`src/services/retentionJourney.js`, `weeklyReview.js`, `src/utils/arCalendar.js`,
  copiados de CARGASGIROX #211 y rebrandeados a VIPCARGAS; sin "niveles VIP", "misiones" ni "sorteos" en los textos).
- **Lotes: tope único y filtros de audiencia.** `_resolveNotifBatchAudience` ahora envuelve al resolver de siempre (`…Base`, que acá
  arranca con el caso `segment`) con `appOnly`, `monthlyCap`, `dailyCap` y `rotGroup{n,k}` (hash estable del id ⇒ los nuevos entran
  solos a un grupo). Contadores `_notifDayCounts/_notifMonthCounts` sobre `NotifBatch.recipients` (también cuentan los lotes a mano).
  `NotifBatch.giftType 'none'` (sólo aviso, `amount 0`, sólo modo `window`): `_createNotifBatchFromBody` lo acepta,
  `_notifBatchChatContent` manda sólo el mensaje y el motor NO activa PromoBonus para 'none'.
- **Preferencias del cliente** (`User.notifPrefs {level all|mine|none, fatigue}`): `GET/POST /api/notifications/prefs`; en la PWA
  la fila "🎚️ Qué avisos querés recibir" dentro de **⚙️ Configuración** (`settingsModal`; acá no hay "Mi perfil" como en el gemelo)
  → `VIP.notifPrefs.paint/set` (bloque al final de `app.js`); se ve sólo con el Centro prendido. Lo aplican `prefsFilter` en
  `sendNotificationToAllUsers` ('promo') y `sendNotificationToUsernames` ('personal'), y `sendPushIfOffline` (data.kind).
  **Fatiga:** 10 promos sin abrir la app pausan las masivas; el ping de actividad la resetea (aunque Datos IA esté apagado). Los
  lotes "Recorrido ·" van como 'personal', el resto 'promo'.
- **Recorrido de retención** (`_journeyTick`, cada 20 min, corre 17–19 h ART una vez por día, lock `_cronClaim('journey')`):
  segmenta por días desde la última carga real (nuevo / enfriando 7–13 / inactivo 14–29 / perdido 30–89 / lejano 90–180),
  un paso por día por cliente, regalos crecientes (% en la próxima carga o FICHAS según el valor del cliente: $2.000/$5.000/
  $10.000 × multiplicador) ⇒ un lote (`NotifBatch`) por paso vía `_createNotifBatchFromBody` (modo ventana, `dailyCap:1`,
  `monthlyCap`). Marca `User.journey.sent`. ⚠️ Con el flag prendido **regala plata real** a inactivos. Clientes con `fraudFlags`
  o `notifPrefs.level 'none'` quedan afuera. **Adaptación JUGAYGANA:** `rolloverX: 0` (JUGAYGANA no usa multiplicador; las fichas
  van libres) y `{daily}` = % diario más alto de `getRefundTiers()`. Panel → "🧭 Centro de avisos" (`/api/admin/notif-center`
  GET/PUT/run): fuentes con tilde, tope mensual, segmentos de hoy, "lo que le toca hoy" con ▶ Mandar ahora, y los pasos.
- **Avisos del reembolso** (`_refundReminderTick`, 15 min, 11–21 h): diario (a quien perdió AYER y no reclamó `RefundClaim
  daily:<día>`), semanal (lunes y jueves, `weekly:<lunes>`) y mensual (1 y 8, `monthly:YYYY-MM`) — mismas `periodKey` que el
  reclamo de este repo. **Adaptación JUGAYGANA (decisión):** allá "quién perdió" salía del batch de 1girox; acá se resuelve con
  la MISMA fuente del reclamo (`referralRevenueService.getUserNetwinForDateRange` → royalty-statistics), UNA llamada por
  jugador en serie (150 ms de pausa), sólo para quienes cargaron en los últimos 15/30/60 días y no reclamaron, tope 300 por
  pasada; si la API falla para un jugador se saltea (si falla para todos, se reintenta en la próxima pasada). Rangos de fecha
  de `jugaygana.get*RangeArgentinaEpoch()`. Push `kind:'personal'` con `url:'/?open=refund'` ⇒ la app abre Reembolso (app.js,
  también por el mensaje `vip-open` del SW). Textos editables: `/sys_refund_reminder`, `/sys_refund_reminder_weekly`,
  `/sys_refund_reminder_monthly` (sembrados). Estado `refundRemindLast`.
- **Revisión semanal** (`_weeklyReviewTick`, lunes 10–14 h, lock): mide la semana (`_weeklyMetrics`: cargadores, volvieron,
  **regalado/depositado desde Transaction** (este repo no tiene `DailyClose`: cargas reales de `SCHED_ADAPTER.realDepositMatch()`
  vs tipos `bonus|refund|fire_reward`), conversión de cada paso del recorrido y de la campaña masiva, reembolsos, app, avisos
  bajados) y decide con `weeklyReview.decide` ⇒ `Config['journeyTuning']` (nivel −2…+3 ⇒ ×% y ×fichas del recorrido, ± puntos del
  piloto). Panel → "📏 Revisión semanal" (`/api/admin/weekly-review` + `/run`, 📋 copiar informe). Sin cohortes.
- **Piloto automático** (`_autopilotTick`, cada 3 h, arranca a los 5 min): pre-programa `ScheduledCampaign` con `autoKey
  'ap-YYYY-MM-DD'` (índice único sparse) para el mes en curso y el que viene: 19:00, 3 tandas cada 30 min, sólo app
  (`appOnly`), tope 8/mes (o el del Centro), grupos que rotan, feriados/fechas comerciales argentinas (`arCalendar`) y cierre
  de mes para todos, bono AUTOMÁTICO 4 h (`applyMode auto`, con el tope del lote; sin rollover) o aviso (día 10 y 20). Si
  Historias está prendido, los miércoles no manda (ese día sale la historia con bono). Textos de servicio rebrandeados (sin el
  tema "niveles VIP"; el del casino dice "PÁGINA CASINO AQUÍ"). Panel → Cronograma → card "🤖 Piloto automático"
  (`/api/admin/cronograma-autopilot`, visible sólo con el flag) con el plan del año mes por mes; las campañas aparecen en el
  calendario de siempre y las corre `_schedTick` (→ `_createNotifBatchFromBody`, que ya acepta `giftType 'none'`).
- Modelos: `User.notifPrefs`, `User.journey`; `ScheduledCampaign.autoKey`; `NotifBatch.giftType 'none'` / `amount min 0`.
  `NOTIF_BATCH_USER_SELECT` + `notifPrefs`. Configs con `setConfig`/`getConfig` (`notifCenter`, `journeyTuning`, `journeyLast`,
  `refundRemindLast`, `weeklyReview`); `_cronClaim` usa `Config` directo con clave `cronlock_<name>` (ya en minúsculas).
  `?v=64` / SW `v64`; admin-sw `v41`. `node --check` + `check-tdz` OK; `require` en frío de los 3 servicios nuevos OK.
- **Riesgo conocido:** si se prende `legacyNotifs` junto con `notifCenter`, las reglas viejas de reembolso duplican los avisos.
  `_cronClaim` es fail-open (si Mongo falla devuelve true): el `dailyCap:1` por lote limita el daño. El aviso del reembolso
  consume llamadas a JUGAYGANA (hasta 300 por pasada, una vez por día/período): si la plataforma está lenta, la pasada tarda.
- **No se trajo:** ofertas de bienvenida por días (#886 de PICA ROJA), historia "pagos de la semana" (#971, usaba sorteos),
  cohortes de INICIO, stats de juego por lote (JUGAYGANA no las tiene).
- **Cierre de la réplica (4 tandas, #115–#118):** todo OFF salvo el registro (abierto). Para probar: COMANDOS → 🧩 Funciones →
  prender de a una. Pendiente operativo del owner: elegir qué prender en producción.

### 117. RÉPLICA DE PICA ROJA — tanda 3: 📽️ HISTORIAS manuales + 📖 automáticas (en OFF, interruptor en COMANDOS)
- **Qué es:** historias estilo Instagram en la app: botón **"Historias"** en el header (antes del grupo de la derecha,
  oculto hasta que la función esté prendida), **anillo** en la pantalla de ingreso debajo del logo (historias públicas)
  y **visor** a pantalla completa (`#storyViewer`: barras, tocar derecha/izquierda, mantener = pausa, reacciones
  🔥❤️😂👍 una por cliente, toques al botón). Archivos nuevos: `src/models/Story.js`, `src/services/storyAutopilot.js`,
  `src/services/storyImage.js` (SVG 1080×1920 server-side, sin sharp/canvas), `public/js/stories.js`,
  `public/images/games/*.jpg` (10 fotos de slots). Copiados de CARGASGIROX #210 y **rebrandeados a VIPCARGAS**
  (logo = `icons/icon-192x192.png`, "JUGAYGANA" donde allá decía 1Girox).
- **Manuales** (panel → Nuevo → "📽️ Historias", `#storiesSection`, solo admin general): imagen/video/texto, botón
  (https, / o `app:cargar|retirar|ruleta|reembolso|referidos|verificar|soporte|instalar|juegos|casino`), horas visibles,
  repetir semanal, compositor "🎨 armar la foto" (canvas, `stMakeArt`) y **"⚡ Historia de bono en 1 toque"** (sólo % y
  horas; la imagen la arma el server; push a todos). Funciones `loadAppStories/publishAppStory/extendAppStory/
  toggleAppStory/deleteAppStory/saveAppStoriesConfig` (prefijo App porque `deleteStory`/`submitNewStory` ya son de las
  historias de INFLUENCERS de este panel). Rutas `GET/POST /api/admin/stories`, `POST …/config`, `PATCH/DELETE …/:id`.
- **Automáticas** (panel → Notificaciones → "📖 Cronograma historias", `#cronohistSection`): `_storyAutoTick` cada 5 min
  (arranca 2 min después del boot): 5 historias de SERVICIO por día a las 00:05–00:09 que rotan sin repetir las de ayer
  (temas: cómo funciona, carga, retiros, reembolso, soporte, referidos, juegos, instalar la app, seguridad), miércoles
  19:00 el **bono semanal +100 % por 3 h con push a todos**, partidos del día (ESPN público) sólo con la llave
  `Config['storyAutoMatches']` (default apagada). Las de ayer se apagan al salir las de hoy. `Story.autoKey` único ⇒
  multi-instancia. Diagnóstico en `Config['storyAutoDiag']`. Rutas `GET /api/admin/stories-autopilot`,
  `POST …/remove|republish-today|matches`. Repetición semanal de las manuales: `_storiesRepeatTick` (1 h).
- **Adaptaciones JUGAYGANA (decisiones):** (1) **sin "slot de la semana"**: JUGAYGANA no tiene catálogo público de
  juegos → `favoriteSlot()` se quitó del servicio y `_storyAutoCtx` pasa `favorite:null`; (2) **sin temas "niveles VIP"
  ni "Deportes"** (esta PWA no los tiene) → se podaron de `THEMES`/`ALTS`, `STORY_APP_LINK_RE` y la ayuda del panel; los
  partidos (si se prende la llave) enlazan `app:casino`; (3) **sin rollover**: JUGAYGANA no usa multiplicador en el
  crédito → fuera las notas "se juega ×{rx}" y `rolloverX:null`; (4) **sin bono fijo de 1ª carga** (`firstPct:0` ⇒ el
  tema "primera" no sale; el bono hgcash de 1ª carga depende de app+notifs y no se promete en una historia);
  (5) links `app:*` del visor mapeados a lo que ESTA app tiene: casino → `VIP.ui.openPlatformModal()` ("PÁGINA CASINO
  AQUÍ"), instalar → `VIP.appTest.doInstall()` / `VIP.ui.showInstallInstructions()`, cargar → `depositModal`, retirar →
  `VIP.withdraw.openWithdrawModal()`, reembolso → `VIP.refunds.showRefundModal('daily')`, referidos →
  `VIP.ui.openReferralModal()`, verificar → `verifyPhoneModal`, ruleta → `VIP.roulette.open()`, soporte → foco en el chat;
  (6) configs con `setConfig`/`getConfig` (`storiesConfig`, `storyAutoMatches`, `storyAutoDiag`).
- **Bono de la historia en la carga (lo central):** `POST /api/stories/:id/claim-bonus` deja `User.storyBonus {storyId,
  pct,label,claimedAt,expiresAt}` (bloqueados o con `fraudFlags` no pueden). Allá se integraba a
  `_pendingBonusFor/_settlePendingBonuses`, que acá no existen: se replicó **el pipeline del % de la ruleta de este repo**
  (#113). `_applyStoryBonusOnDeposit(ctx)` = mismo contrato que `_applyDailyRoulettePctOnDeposit`: reserva atómica
  (`_claimStoryBonus`: `storyBonus.pct → 0` sólo si no venció) → tope con la regla del lote (`_loteBonusAmount` +
  `_loteCfgFor(null, getHgcashAppBonusConfig())`) → `jugaygana.creditUserBalanceVerified` → `_recordAppliedBonusTx`
  kind **`story_bonus`** (Transaction `bonus`, `metadata.source:'story_bonus'`, `appliedOnDeposit:true`) + contadores de
  la Story (`bonusUses/bonusUsedTotal/bonusDepositTotal`) + nota interna. Fallo limpio → `_revertStoryBonus` (sigue
  pendiente hasta vencer); ambiguo → consumido + `_alertMoneyAmbiguous`. **Enganches:** carga manual sin bonus del agente
  (después de la ruleta y antes del lote, con la misma carrera `LOTE_MANUAL_WAIT_MS` y cierre en segundo plano:
  `_storyClaim/_storyBusy`) y `hgcashAutoCarga` (después del bono app y la ruleta, antes del lote; `appBonus.kind='story'`,
  mensaje al cliente "📽️ Incluye tu regalo de la historia" y nota del agente). Una carga = como mucho UN bono automático.
  Si el agente carga bonus **a mano** (y no fue ruleta/lote/historia automático), el bono de historia pendiente queda
  consumido (`_consumeStoryBonusManual`). Si lo aplicó la ruleta o el lote, la historia queda para la próxima carga.
- **Push que abre la historia:** `sendNotificationToAllUsers(User, t, b, { url:'/?story=<id>', … })` → el SW
  (`notificationclick`) ahora lee `data.url`: con la app abierta manda `{type:'vip-open', url}` (stories.js la abre), si
  no abre esa URL. Sin URL sigue abriendo `/`. (Lo reutiliza el Centro de avisos con `/?open=refund` en la tanda 4.)
- **Interruptor** `featureFlags.stories`: `_storiesGate` (404 `FEATURE_OFF`) en todas las rutas; `/api/stories/active`
  responde `{items:[], off:true}` ⇒ la app esconde el botón; `/api/config/access` publica `features.stories` para el
  anillo del ingreso (`auth.js` → `VIP.stories.loadPublic`); los crons salen sin hacer nada. Menú del panel con
  `data-feature="stories"`. `User.storyBonus` nuevo. `?v=63` / SW `v63`; admin-sw `v40`. `node --check` + `check-tdz` OK.
- **No se trajo:** slot de la semana (sin catálogo), temas VIP/Deportes, `app:play:<ruta>`, bono de bienvenida por días
  (#886 de PICA ROJA), las migraciones #845/#911/#931 y todo lo de Render.

### 116. RÉPLICA DE PICA ROJA — tanda 2: 🚨 ALERTAS DE ESTAFA y 🧠 DATOS IA 🔒 (ambas en OFF, interruptor en COMANDOS)
- **Alertas de estafa** (`src/services/fraudRadar.js`, copiado 1:1 de CARGASGIROX #209 / PICA ROJA #873/#877/#952): reglas
  que cruzan los datos (CBU de carga/retiro compartido, mismo celular por token de push o ID del celular, mismo número de
  teléfono, terceros que cargan, retiro a nombre de otro, abuso de bonos, retiro casi sin jugar, cuenta nueva con retiro
  grande, ciclo carga→retiro, granja de referidos, marcas previas, sin teléfono) y suman PUNTAJE (60+ alto, 30–59 medio)
  con la evidencia. **Nada se bloquea solo.** Rutas `GET /api/admin/fraud/alerts?days=&fresh=` (cache 5 min),
  `GET /api/admin/fraud/case/:id` (caso completo), `POST /api/admin/fraud/review/:id` (legit/watch/clear →
  `User.fraudReview` + `fraudNotes`). Bloquear usa el `/api/admin/users/:id/block` de siempre. **Solo admin general**
  (`_fraudGate`) y `featureFlags.fraudRadar` (apagado ⇒ 404 `FEATURE_OFF`). Sin crons. Panel: menú "🚨 Alertas de estafa"
  (`data-feature="fraudRadar"`, oculto si está OFF), sección `#fraudSection`, caso en `#frCaseModal`.
  **Adaptación JUGAYGANA (decisión):** en el gemelo las reglas de JUEGO usan `girox.getPlayersStatsBatch` (apostado/netwin
  por lote). Acá el netwin sale de `royalty-statistics` (`referralRevenueService.getUserNetwinForDateRange`), UNA llamada
  por jugador con sesión flaky → el radar corre **sin `deps.stats`** (el servicio lo contempla: `wag == null`): las reglas
  "retira casi sin jugar", "cuenta nueva con retiro grande" y "ciclo carga→retiro" se evalúan sólo con la plata y el abuso
  de bonos no se descarta por juego. Si algún día hay una fuente por lote, se inyecta `stats` y listo.
- **Datos IA** (`src/services/datosIaService.js` + modelos `AppSession` (TTL 180 d) y `DatosIaSnapshot` (TTL 2 años),
  copiados 1:1; **no usa IA**: son agregaciones de Mongo). Pestañas Panorama (inversión y proyección con calibración),
  Cierre de ayer (base retenida), Análisis por fechas (KPIs, informe con semáforos, escalera post 1ª carga, serie, gasto
  en pauta), Comparativa con "la otra página" (números a mano) e Historial. Rutas bajo `/api/admin/datos-ia/*` con un
  `app.use` que exige: función prendida (`featureFlags.datosIa`) → admin general → **clave propia** si está cargada
  (`Config['datosIaPinHash']` sha256, header `x-datos-pin`, 423 `PIN_REQUIRED`; 6 fallos ⇒ 15 min 429). Clave en COMANDOS
  → "🔒 Clave de Datos IA" (`/api/admin/datos-ia-pin`). Cotización USDT manual o de criptoya (público, sin clave). Las
  configs (`usdtRate`, `adSpend`, `adSpendTotal`, `otherPageStats`, `projectionCalibration`, `datosIaPinHash`) se guardan
  con `setConfig`/`getConfig` de este repo (allá era `Config.set`).
  **Adaptación JUGAYGANA de `_diaPromoConfig`:** bono 1ª carga = bono automático hgcash de primera carga
  (`getHgcashAppBonusConfig().firstPct` hasta `firstCapARS` + `firstExcessPct`), bono automático por carga = `allPct`
  mientras siga vigente (`HGCASH_APP_BONUS_20_UNTIL`), reembolsos = % más alto de los rangos por tipo (`getRefundTiers()`
  daily/weekly/monthly), ruleta = promedio ponderado de los premios en % (igual que allá). Todo entre try/catch.
  Campos que usa el servicio y existen acá: `Transaction.timestamp/status/metadata.source`, `RefundClaim.claimedAt`,
  `DailyRouletteSpin.spunAt/prizeARS`, `Message.senderRole/timestamp`, `BankMovement`, `PendingPayout`. Los tipos de
  Transaction que acá no existen (`roulette`, `rakeback`, `vip_levelup`, `install_gift`, `mission`) simplemente no
  matchean (la ruleta acá es tipo `bonus` con `source:'daily_roulette'`, así que igual cuenta como regalo).
- **Medidor de uso de la app**: `public/js/activity.js` pinguea `POST /api/activity/ping` cada 60 s con la app visible
  (sesión nueva si pasan >3 min) + `window.VIP_DEVICE` (modelo/OS/pantalla, bloque inline en index.html) + ID propio
  del celular (`localStorage.vip_device_id`) → `User.lastDevice` y `User.deviceIds` (últimos 6), que también cruzan las
  Alertas de estafa. Con Datos IA apagado el server responde `{ok:false, off:true}` y la app deja de pinguear en esa
  sesión. (`homePanelMode` no existe acá → `mode` viaja null.)
- `User`: + `lastDevice`, `deviceIds` (index), `fraudFlags`, `fraudNotes`, `fraudReview`. Panel: `admin.css` suma las
  reglas `.dia` con las variables `--p-*` mapeadas al tema oscuro + `#fraudSection .card` (este panel no tenía `.card`);
  `authFetch` agrega `x-datos-pin` a `/api/admin/datos-ia/`; `datosIaGate` pide la clave una vez por sesión
  (sessionStorage `datos_pin`); `_featureOnOrToast` avisa si se entra a una sección apagada. `?v=62` / SW `v62`,
  admin-sw `v39`. `node --check` + `check-tdz` OK.
- **No se trajo (igual que en el gemelo):** la sección INICIO de PICA ROJA, "clave para Datos/Datos 2.0/Cierres" y
  `STAFF_DENY_MUTATIONS` (acá se resolvió con admin-only en las rutas nuevas).

### 115. RÉPLICA DE PICA ROJA (PICAROJA30) — tanda 1: interruptores en COMANDOS, registro abierto / sólo con invitación, sistema de notificaciones anterior APAGADO y al fondo del menú
- **Owner:** replicar de `PICAROJA30` seis cosas (Datos IA, Centro de avisos, Alertas de estafa, notificaciones
  programadas nuevas, registro activado/desactivado, historias) en los 7 repos, **todo en OFF** salvo el registro
  (ON = abierto) y **todo prendible/apagable desde COMANDOS**. Se trabaja sobre la réplica ya hecha en el gemelo
  `CARGASGIROX` (#208–#211, plataforma 1girox) adaptando lo que acá es distinto (**esta página corre sobre
  JUGAYGANA**, marca "VIPCARGAS"). Se hace en 4 tandas; esta es la primera.
- **Hallazgo clave (igual que en el gemelo):** ni "Datos IA" ni las "notificaciones con IA" usan inteligencia
  artificial: son reglas sobre los datos de la base. No hay claves, SSM ni dependencias npm nuevas.
- **Interruptores** — `src/services/featureFlags.js` (nuevo, copiado 1:1 del gemelo): `Config['features']` =
  `{ datosIa, fraudRadar, notifCenter, autopilot, stories, legacyNotifs }`, **todos `false` por default**, cache 30 s
  por proceso. Rutas `GET/POST /api/admin/features` (POST solo admin general; `onFeaturesChanged(fn)` para hooks, p. ej.
  borrar las campañas futuras del piloto automático al apagarlo). Panel → COMANDOS → card **"🧩 Funciones (réplica de
  PICA ROJA)"** con un tilde por función (`loadFeaturesCard` / `saveFeatures`). Un ítem del menú con
  `data-feature="x"` se ve sólo si `x` está ON (`applyFeatureNav`, se llama al entrar y al guardar).
- **Sistema de notificaciones ANTERIOR apagado** (`legacyNotifs`, default OFF): `_runNotifRulesEvaluator` (reglas),
  `_runEncuestaTick` (encuesta) y `_runDueSchedules` (estrategia programada `ScheduledNotif`, en
  `notificationRoutes.js`) retornan sin hacer nada mientras el flag esté apagado. Inactividad (`INACTIVIDAD_DISABLED`)
  y estrategia de bonos (`BONUS_STRATEGY_DISABLED`) ya estaban apagadas por constante y siguen igual. **Lo manual sigue
  funcionando** (compositor, lotes con regalo, campañas del cronograma creadas a mano): no depende del flag. Menú:
  "Notificaciones (manual)", "Encuesta" e "Inactivos" bajaron al grupo "No se usa (sistema anterior · apagado en
  COMANDOS)"; **Cronograma queda arriba** porque va a alojar el piloto automático nuevo (tanda 4).
- **Registro de clientes** — `Config['registrationMode']` = `'open'` (default, como hasta ahora) | `'invite'`.
  `_inviteOnlyBlocks(referralCode, campaignCode)`: con `invite`, `POST /api/auth/register` **y**
  `POST /api/auth/send-register-otp` (ruta legacy del alta con SMS; la PWA de acá registra directo sin OTP, pero se
  gatea igual para no gastar SMS si alguien la llama) responden `403 {code:'INVITE_ONLY', error:<aviso>}` salvo que
  venga un código de referido de un cliente real (`User.referralCode`) o una campaña activa (`Campaign.isActive`).
  La landing de publicistas no cambia (ya exige campaña). Iniciar sesión siempre abierto. Aviso editable:
  `/sys_register_invite` (sembrado en `initializeData`). Panel → COMANDOS → card **"👤 Registro de clientes"**
  (`loadRegistrationMode` / `saveRegistrationMode`, `GET/POST /api/admin/registration-mode`; se guarda con
  `setConfig`/`getConfig` de `config/database.js`, igual que el resto de las configs de este repo).
- **`GET /api/config/access` (NUEVO acá, público, `Cache-Control: no-store`):** este repo no lo tenía (en el gemelo
  venía del #197 con el prefijo de usuarios). Devuelve `{registrationMode, registerInviteText, features:{stories}}`.
  `auth.js` lo pide al cargar el módulo (`_applyRegistrationMode`): pone `body.reg-invite` → se esconde
  "Registrarse" (`#registerBtnWrap` y `#adServiceRegisterBtn`) y se muestra `#lgInviteNote`, salvo que haya
  `?ref=`/`window._vipRefLocked`/código de referido cargado o atribución de pauta (`VIP.campaign.getActive()`).
  Emite el evento `vip:access-config` (lo van a usar las historias en la tanda 3). Exporta
  `VIP.auth.getRegistrationMode()` / `getAccessConfig()`.
- **Diferencias con el gemelo CARGASGIROX, a propósito:** acá el registro es usuario + clave (sin SMS obligatorio) →
  la card dice eso; no hay `usernamePrefix` (`/api/config/access` no lo devuelve); no hay `check-tdz.js` → se copió
  `scripts/check-tdz.js` del gemelo (chequeo estático de TDZ y de rutas antes de `authMiddleware`) y se suma al flujo.
- `?v=61` / SW `v61`; admin-sw `v38`. Sin cambios de modelos. `node --check` + `node scripts/check-tdz.js` OK.
- **Pendiente de las próximas tandas:** 2) Alertas de estafa + Datos IA · 3) Historias · 4) Centro de avisos +
  piloto automático.

## Sesión 2026-10-19

### 114. 🔐 Cambio de contraseña: teléfono OPCIONAL (solo lo exige el retiro) + "Cerrar todas las sesiones" ya no desloguea al que lo tilda — réplica #157 de PAUTANUEVAsantino
- **Owner (captura del modal "Cambio de Contraseña Obligatorio"):** "pide el número obligatoriamente;
  que solo lo pida en el retiro y en el cambio sea opcional. Si ya tiene número verificado que no lo
  vuelva a pedir. Y que 'cerrar sesión' cierre a todos menos al que pide el cambio, porque antes también
  deslogueaba al que cambiaba la contraseña. Chequeá si en VIP ya lo cambié o sigue igual."
- **Chequeo:** (1) teléfono verificado → VIP YA lo ocultaba (`prepareChangePasswordModal`), nada que hacer;
  (2) teléfono obligatorio → seguía obligatorio (front rechazaba el submit sin número); (3) cerrar
  sesiones → seguía el comportamiento viejo: subir `tokenVersion` mataba también el JWT de la request y el
  front se deslogueaba solo (`removeItem('userToken')` + reload). El retiro ya exigía `phoneVerified`
  (`/api/withdrawal/request` → `PHONE_VERIFICATION_REQUIRED`), así que la exigencia queda solo ahí.
- **Backend (`/api/auth/change-password` y `/change-password/pending`):** con `closeAllSessions`, además
  de subir `tokenVersion`, emiten un **token fresco** (mismo payload que el login, 30 d) y lo devuelven como
  `token`. El server ya aceptaba el cambio sin teléfono (sin OTP exige `currentPassword` salvo en el cambio
  obligatorio) — no cambió esa lógica.
- **PWA (`auth.js`, `app.js`, `index.html`, `?v=60` / SW v60):**
  - Campo "Número de WhatsApp (opcional)" sin `required`; botón "⏭ Omitir por ahora (lo verificás cuando
    quieras retirar)" (solo si no hay teléfono verificado). Submit sin número → guarda la clave sin
    teléfono, toast "para RETIRAR vas a tener que verificar tu teléfono" y refresca el banner de
    verificación. Si escribe un número → OTP como antes.
  - "Contraseña actual" se muestra en TODO cambio voluntario (sin `required`): se exige en el submit cuando
    no hay teléfono nuevo con OTP (mismo criterio que el server).
  - `_commitPasswordChange` y la entrada temporal guardan el `token` fresco (`VIP.state.currentToken` +
    localStorage) y muestran "Se cerraron las sesiones en los demás dispositivos. La tuya sigue activa."
    Fallback: si el back fuera viejo y no devolviera `token`, relogin como antes (nunca queda con un JWT
    muerto).
- **Probar tras deploy:** cambiar clave con el tilde puesto → seguir navegando sin reloguear; otro
  dispositivo con la misma cuenta → al próximo request lo saca. Cambio obligatorio sin teléfono → entra;
  intentar retirar → pide verificar SMS.

### 113. 🎰 Ruleta diaria v2: premios configurables (% EXTRA / saldo / sin premio), gates editables y Transacciones del premio — réplica #254/#293/#303/#305/#306 de PAUTANUEVAsantino
- **Owner:** "en PAUTA cuando reclaman un regalo de la ruleta diaria aparece el detalle en Transacciones;
  acá no aparece ni el saldo ni el bono. Que quede como en PAUTA: que aparezca quién reclama bono en plata,
  los que tienen bono en porcentaje y quién reclama ese bono; que se pueda poner cargas mínimas y en
  cuántos días, y exigir o no app instalada."
- **Diagnóstico:** la ruleta de VIP era la v1: tabla fija de premios en $, gate hardcodeado (app instalada
  + >10 cargas/30d), y el crédito del premio NO dejaba `Transaction` (el regalo era invisible en el panel).
- **Modelos:** `DailyRouletteSpin` reemplazado por el de PAUTA (`prizeType` cash|percent|none, `prizePct`,
  estados `percent_pending|percent_used|percent_expired`, `usedAt/usedBy/usedOnAmount/usedBonusARS`).
  `User` suma `dailyRoulettePendingPct`, `dailyRoulettePendingLabel`, `dailyRouletteWonAt`.
- **Config (`Config['dailyRoulette']`, `GET/POST /api/admin/daily-roulette`, POST solo admin general):**
  `enabled` (default **OFF** — hay que prenderla desde el panel), `requireDeposits` (cargas mínimas
  reales, sin regalos), `depositDays` (ventana; 0 = histórico), `requireAppInstalled` (default off) y
  `prizes[]` {label, type, value, weight} (máx. 12). Se guarda con `setConfig` (clave camelCase).
  Default sembrado: 10% (40) / 20% (14) / $500 (10) / $1.000 (5) / 50% (1) / sin premio (30).
- **Giro (`POST /api/roulette/spin`):** gates desde la config (`needsAppNotifs` / `needsDeposit` con
  `minDeposits`+`depositDays` en el 403). Premio **cash** → `jugaygana.creditUserBalance` (camino
  histórico) + **`Transaction` tipo bonus** "Ruleta diaria — premio en saldo (label)" con
  `metadata.source:'daily_roulette'` + `spinId` + nota interna. Premio **percent** → queda PENDIENTE en el
  User (vence 24 h; cron `_expireDailyRoulettePct` cada 15 min + chequeo lazy) + nota interna. Budget
  pacing sigue igual (solo afecta premios cash; degrada a "sin premio" o al primer %). Sin cooldown de 24 h:
  se mantiene 1 giro por día calendario ART.
- **Canje del % en las cargas (`_applyDailyRoulettePctOnDeposit`):** reserva atómica
  (`claimDailyRoulettePercent`) → tope con la MISMA regla del lote (`_loteBonusAmount` con la config global
  de hgcash) → `creditUserBalanceVerified` → `Transaction` bonus "Ruleta diaria — {label} aplicado en carga
  de $X" (`metadata.appliedOnDeposit:true, depositTxId, pct`) + giro `percent_used` (quién/cuándo/sobre
  qué carga/cuánto) + nota interna. Fallo limpio → se devuelve el % pendiente; ambiguo → queda usado
  "(VERIFICAR)" + `_alertMoneyAmbiguous`. Enganches: carga manual **sin bonus del agente** (antes del
  lote, con la misma carrera `LOTE_MANUAL_WAIT_MS` y cierre en segundo plano) y `hgcashAutoCarga` (después
  del bono app, antes del lote; `appBonus.kind='roulette'`). Una carga = como mucho UN bono automático.
  Si el agente carga bonus **a mano**, el % pendiente queda consumido (`usedBy:'bonus manual de X'`,
  bono 0) para no regalar dos veces. El bono de ruleta NO consume PromoBonus ni fueguito y NO crea la
  Transaction genérica "Bonificación incluida en depósito" (ya tiene la suya).
- **Panel (sección 🎰 Ruleta diaria):** card "PREMIOS DE LA RULETA DIARIA" (activada, cargas mínimas, días,
  exigir app, lista de premios con tipo/valor/peso y probabilidades) + caja "REINICIAR RULETA PARA UN
  USUARIO" (`POST /api/admin/roulette/reset-user`: borra su giro de hoy y su % pendiente). Stats: cards
  "% EXTRA aplicados / ganados · vencidos" y "$ Bono por % EXTRA"; por día columnas "% aplic./ganados" y
  "$ Bono %"; "por premio" ahora agrupa por etiqueta (los % ya no se mezclan con "sin premio"); historial
  con badges 🎁 % PENDIENTE / ✅ % APLICADO (quién, cuándo, sobre qué carga, cuánto) / ⌛ % VENCIDO. El
  giro de prueba muestra también los premios en %. Reintento de crédito deja la Transaction si faltaba.
- **PWA (`roulette.js`):** la card 🎰 se muestra si la ruleta está activada (aunque todavía no pueda
  girar: el modal explica "necesitás N cargas en los últimos D días" o "instalá la app"). Resultado % con
  cuenta regresiva de 24 h, estados aplicado/vencido, chips con los premios posibles. `?v=59` / SW v59;
  admin-sw v37.
- **Pendiente operativo:** entrar al panel → 🎰 Ruleta diaria → tildar "Ruleta diaria ACTIVADA" y guardar
  (sin eso la ruleta queda invisible para los clientes).

### 112. 🔗 Link de acceso de UN SOLO USO (entra sin contraseña) — réplica #111 de PAUTANUEVAsantino
- **Owner (capturas del panel de AUTOREEMBOLSOS):** "agarrá de PAUTANUEVAsantino el link de inicio de
  sesión automático y replicalo acá: que se genere solo al crear un usuario nuevo y aparezca para copiar
  y pegar, y que desde Usuarios se pueda regenerar".
- **Modelo (`User`):** `accessLinkHash` (sha256 del token, indexado) + `accessLinkCreatedAt`. Nunca se
  guarda el token en claro (un dump de la base no regala logins).
- **Backend (`server.js`, bloque "LINK DE ACCESO DE UN SOLO USO" después del alta de usuarios):**
  - `issueAccessLinkFor(userId)` → token de 24 bytes random base64url (192 bits), guarda el hash + fecha
    y devuelve `${PUBLIC_BASE_URL}/?acceso=<token>`. Regenerar pisa el hash → el anterior muere.
  - `POST /api/admin/users/:userId/access-link` — **admin general y depositor**; solo cuentas `role:'user'`
    activas y no bloqueadas. Devuelve `{link, username, expiresInHours:72}`.
  - `POST /api/admin/publisher-admin/users/:userId/access-link` — el publicista SOLO para usuarios que él
    creó (`createdByEmployeeId`), mismo doble check que su change-password; cae bajo el prefijo del lockdown.
  - `POST /api/auth/access-link` (público, `authLimiter`): canje **single-use a prueba de carreras** — el
    `findOneAndUpdate` exige `accessLinkCreatedAt ≥ ahora − 72 h`, borra el hash y setea
    `mustChangePassword:true` + `lastLogin` en el MISMO paso (dos aperturas simultáneas → una sola gana).
    Emite el mismo JWT de 30 d del login. Error 401 genérico (no revela si existió, venció o está bloqueada).
  - **Alta:** `POST /api/admin/users` (solo `role:'user'`) y `POST /api/admin/publisher-admin/create-user`
    generan el link y lo devuelven como `accessLink` (si falla, el usuario igual queda creado).
- **PWA (`?v=58`, SW v58):** `VIP.auth.tryAccessLink()` corre PRIMERO en el arranque (app.js): lee
  `?acceso=`, lo saca de la URL con `replaceState` ANTES de cualquier request (conserva `?ref=`/`?p=`),
  canjea, cierra la sesión previa del dispositivo si la había, guarda el JWT y deja que `verifyToken()`
  complete la sesión — el flujo existente de `mustChangePassword` abre solo el recuadro obligatorio de
  contraseña nueva (en este repo, sin teléfono verificado pide teléfono + OTP, como cualquier primer ingreso).
- **Panel (admin-sw v36):** al crear un cliente (admin/depositor) se abre el modal "🔗 Link de acceso"
  (usuario, textarea con el link, "Mandale este link por WhatsApp", leyenda de un solo uso/72 h, botones
  Cerrar / 📋 Copiar de nuevo; intenta copiar solo al abrirse). En la tabla de Usuarios, botón 🔗 por
  cliente (= regenerar, con confirm). Publicista: el alta muestra el mismo modal y "Mis usuarios" tiene
  "🔗 Link" por usuario (`paGenerateAccessLink`).
- **Diferencias respecto del origen:** PAUTANUEVA no vence el link y trae lógica de landing/casino (#309,
  `ir=casino`, discard/account-replaced) que acá no existe → no se portó. El vencimiento de 72 h sale de
  las capturas del owner (versión de AUTOREEMBOLSOS).
- **Validado:** `node --check` OK (server.js, User.js, auth.js, app.js, admin.js, ambos SW). Sin runtime.
  **Back necesita redeploy.** PROBAR: crear un cliente desde el panel → se abre el modal con el link →
  abrirlo en incógnito (entra logueado + recuadro de contraseña) → abrirlo de nuevo (rechazado) → 🔗 en
  Usuarios regenera y el link viejo ya no sirve; lo mismo desde una cuenta publicista.

## Sesión 2026-10-16

### 111. Programar desde "✉️ Redactar notificación" + calendario con TODAS las notificaciones (réplica #191 de AUTOREEMBOLSOSjygactivo)
- **Owner:** que el compositor (aviso simple sin regalo) también se pueda programar por fecha, que
  eso aparezca en el calendario, y que el 📅 Cronograma muestre TODAS las notificaciones. Igual en
  los 7 repos.
- **Backend:** `src/routes/notificationRoutes.js`: el handler de `POST /api/notifications/send-batch`
  pasó a `sendBatchPush(body)` (stub de `res` → `{http, body}`), la query del segmento a
  `_pushSegmentQuery` y hay `countPushSegment`; exportados en el router. `ScheduledCampaign.kind` =
  `'lote' | 'push'` (+ `manual`, `parts.note`). Cronograma: `SCHED_ADAPTER.sendPush/countPush`;
  `POST /api/admin/cronograma` acepta `kind:'push'` (`{title, body, segment, batchSize, usernames}`,
  sin tandas: sale en lotes de N con pausa de 1,5 s); `_schedRunPart` recorre los chunks hasta
  `remaining = 0` y guarda `note`; `PUT` edita `payload.body` para push.
- **Calendario con todo (`GET /api/admin/cronograma?month=`):** además de las campañas, ítems de
  sólo lectura: lotes enviados A MANO (✋), plantillas automáticas habilitadas (`ScheduledNotif`, 🤖)
  y envíos manuales del compositor (hook `setPushLogHook` → campaña push `manual:true`; lotes
  sucesivos del mismo aviso en 6 h se acumulan). Históricos del compositor previos no existen.
- **Panel (admin-sw v35):** en "Redactar notificación", bloque "📅 Cuándo sale" (ahora / programar
  fecha-hora AR); los botones de enviar pasan a "📅 Programar…". En el cronograma: ícono por tipo
  (🎁 lote · 📱 push · 🤖 automática · ✋ a mano), filas de sólo lectura con "🔎 Ver lote", leyenda.
- **Validado:** `node --check` OK, HTML balanceado. **PROBAR:** programar un aviso a +2 min desde
  el compositor y ver la chip 📱; mandar un lote a mano desde el compositor y ver ✋ en el día.

### 110. 📅 CRONOGRAMA: campañas programadas (fecha/hora AR), calendario mensual, tandas, rangos de días/fechas y comparativo semanal (réplica #190 de AUTOREEMBOLSOSjygactivo)
- **Owner:** "entrar a principio de mes, preparar todas las campañas (bonos, regalos, avisos, activos,
  inactivos, fechas fuertes), revisar todo y dejar el mes completo programado". Igual en los 7 repos.
- **Diseño (plataforma JUGAYGANA):** CAPA encima de los lotes, sin tocar la mecánica del regalo.
  `ScheduledCampaign` (`src/models/ScheduledCampaign.js`) guarda el MISMO body que acepta
  `POST /api/admin/notif-batches` (`payload`) + `parts[]` (tandas: `runAt`, `status`, `usernames`,
  `batchId`, `count`, `error`). El cuerpo del POST se extrajo a **`_createNotifBatchFromBody(body,
  user)`** (stub de `res` → `{http, body}`); el endpoint real sólo la llama y el programador la usa
  tal cual (código, tope, claim, motor de envío: todo vale igual para lo programado).
- **Programador `_schedTick` (60 s, cada instancia):** claim atómico por tanda (`findOneAndUpdate`
  posicional `scheduled → sending`), crea el lote, marca `sent` (batchId, code, count) o `error`
  (texto visible + Telegram si está configurado). Tanda `sending` colgada >15 min → `error`.
  **Tandas:** la audiencia se resuelve UNA vez al correr la primera y se reparte round-robin en N
  listas sin repetir (el cupo limita el total); cada tanda sale como lote `audienceType:'list'`. En
  modo código la 1ª usa el código elegido y las demás generan uno propio. Estado derivado: scheduled
  | sending | sent | paused | error | cancelled. Reanudar reprograma tandas vencidas a +2 min.
- **Rangos:** `_resolveNotifBatchSegment`: `audienceDaysMax` ("entre X y Y días") o `dateFrom/dateTo` (AAAA-MM-DD, hora AR, ≤400 días) para las 3 bases: último ingreso, última carga y "cargaron" (= ≥1 carga DENTRO del rango vía `win` de `_notifBatchDepositStats`). Con rango, los que nunca entraron NO entran.
- **Endpoints** (prefijo `/api/admin/cronograma`, no `campaigns` que es de publicistas): `GET ?month=`,
  `GET /:id`, `POST` ({name, payload, runAt | parts:[{runAt}]}; estima la audiencia HOY y rechaza
  si queda vacía), `PUT /:id` (nombre, título, mensaje, notas, fechas de tandas no enviadas), `POST
  /:id/pause|resume|run-now|duplicate`, `DELETE /:id` (si nada salió se borra; si ya salió una tanda,
  cancela las pendientes y queda en el historial), `GET /api/admin/cronograma-report?month=`.
- **Comparativo:** entran TODOS los NotifBatch del mes. Por lote: avisados, les llegó, canjearon,
  acreditados, usaron el bono, **cargaron en 48 h** (clientes y $ reales), conversión =
  cargaron/avisados, costo = bono $ + fichas, x = $ cargado / costo. Semanas por día del mes (1–7,
  8–14, 15–21, 22–28, 29+). Recomendaciones heurísticas (lotes ≥30 destinatarios): REPETIR (top 3),
  REVISAR (≤ mitad de la mediana), mejor franja horaria, mejor regalo, mejor segmento, mejor vs
  peor semana.
- **Panel (admin-sw v34):** en el formulario del lote, bloque "📅 Cuándo sale" (ahora / programar fecha-hora AR,
  dividir en 1–12 tandas con una hora por tanda; sin tandas para código público) — el botón pasa a
  "📅 Programar" y manda `{name, payload, parts}` al cronograma. En la audiencia: "hasta Y días
  (opc.)" y "o entre fechas". Sección nueva **📅 Cronograma**: calendario del mes (chips por tanda
  por estado, tocar un día filtra), lista con Editar / Pausar-Reanudar / Enviar ahora / Duplicar /
  Eliminar, "ver lote", tarjeta de edición y "📊 Comparativo del mes".
- **Validado:** `node --check` OK (server.js, admin.js, admin-sw, modelos), HTML balanceado, rutas
  después de `authMiddleware` (TDZ). Sin runtime. **PROBAR tras deploy:** programar un lote de prueba
  a +2 min (1 tanda y 3 tandas), pausar/reanudar, duplicar, borrar; abrir el comparativo del mes.

## Sesión 2026-10-15

### 109. Tope PROPIO por lote: "100% hasta $X y el resto al Y%" configurable en cada lote (réplica #189 de AUTOREEMBOLSOSjygactivo)
- **Owner:** que un lote con bono % se pueda limitar ESE bono: hasta cierto monto el % completo y
  el resto a otro %, en la carga automática por banco y en la manual, marcando el bono usado.
- **Antes:** el % de lote usaba sólo el tope GLOBAL del bono de primera carga / instalar la app
  (réplica #172). Ahora cada lote puede traer el suyo; vacío = global.
- **Modelos:** `NotifBatch.capARS` / `capExcessPct` y `PromoBonus.capARS` / `capExcessPct` (null =
  global; `capARS` 0 = sin tope; `capExcessPct` 0 = el excedente no recibe bono).
- **Backend (plataforma JUGAYGANA):** `_loteCfgFor(src, globalCfg)` devuelve el tope efectivo con
  la forma de config que usa ESTE repo; lo usan los hooks de carga (banco automático y manual) en
  `_loteBonusAmount` / `_loteCapTxt`, el texto al cliente y el `capTxt` del cartel del agente. El
  claim del lote devuelve `capARS/capExcessPct`; al activar el bono se copian del lote;
  `POST /api/admin/notif-batches` los valida (0–100M / 0–200) sólo para % (si mandan sólo el %
  excedente, el tope se fija al global de hoy). Marcar usado / contar usos: sin cambios.
- **Panel (admin-sw v32 → v33):** bloque "💰 Tope de ESTE bono: % completo hasta $ [ ] · % sobre lo que excede [ ]" con ejemplo en vivo, visible con % automático; el historial de lotes muestra "tope $X +Y% resto" / "sin tope".
- **Validado:** `node --check` OK (server.js, admin.js, admin-sw, modelos); HTML del panel
  balanceado. Sin runtime. Redeploy (back + panel). **PROBAR:** lote 100% automático con tope
  $20.000 y 10% resto → carga de $30.000 = $21.000 de bono (auto y manual), bono usado; lote sin
  tope propio → sigue el global.

## Sesión 2026-10-15

### 108. Tres cards del gemelo portadas: 🎁 Bonos automáticos hgcash (app + notifs), 🏅 Rangos con % por tipo, 📲 Soporte del LOGIN en COMANDOS
- **Owner (capturas del panel de AUTOREEMBOLSOSjygactivo):** "agregá estas 3 cosas" en este repo.
- **1) Bonos automáticos hgcash (réplica #110/#111/#164 del gemelo).** Acá no existía el bono
  app: `Config['hgcashAppBonus']` sólo servía de tope del % de lote. Nuevo
  `_hgcashApplyAppBonus` (+ `_installBonusDeviceFree`, `_hgcashFirstBonusAmount`,
  `HGCASH_APP_BONUS_20_UNTIL`, `HGCASH_APP_BONUS_SKIP_BALANCE_ARS`) copiado del gemelo con el
  crédito VERIFICADO de este repo (`creditUserBalanceVerified`; ambiguo = cupón consumido + 🛑).
  Hook en `hgcashAutoCarga` antes del lote (el lote sólo si no hubo bono app); la Transaction
  de la carga guarda `bonus`; nota interna "🎁 + BONO AUTOMÁTICO …"; aviso al cliente sin app
  `/sys_deposit_no_app_20` (+ `/sys_deposit_no_bonus_saldo`, sembrados). `preBalance` acá va
  null (este flujo no lee saldo previo → el 20% nunca se omite por saldo). Endpoints `GET/POST
  /api/admin/hgcash/app-bonus` y card "🎁 Bonos automáticos hgcash (app + notificaciones)" en
  COMANDOS (`loadHgAppBonus/saveHgAppBonus`). ⚠️ El 20% "todas las cargas" vence el 31/08
  (constante): hoy sólo rige el de PRIMERA carga.
- **2) Rangos de reembolso con % por tipo (réplica #163).** Antes: `percent` (sem/mes) +
  `dailyPercent`. Ahora `{ daily, weekly, monthly }` por rango (`REFUND_TYPES`,
  `computeRefundTier(loss, tiers, type)` con `pcts`, `_tierPublic`/`serializeRefundTiers` con
  alias `percent`/`dailyPercent`); la config guardada vieja se mapea sola. Status: cada tipo con
  su %, `tier.pcts`, `nextTier` con los tres. Claims: diario `pcts.daily`, semanal `pcts.weekly`,
  mensual `pcts.monthly`. `POST /api/admin/refund-tiers` acepta `bronceDailyPct…oroMonthlyPct`
  (y `broncePct` viejo = los tres). Panel: tabla rango × (tope, diario, semanal, mensual). PWA:
  badge "D/S/M%", tabla y "te faltan" con los tres.
- **3) Soporte del LOGIN (réplica #153).** Ya había endpoints y card (al final de SMS Masivo).
  `GET /api/config/soporte-vip` cae a `communityConfig.supportUrl` para Telegram (y al WhatsApp
  general de Equipos si este repo los tuviera); la card se movió a COMANDOS debajo de Comunidad
  (`loadSoporteVip()` en `loadCommands`). PWA: se eliminó el `wa.link` fijo (sin URL el botón
  avisa) y el 💬 de la barra pasa a `#topbarSupportBtn`, oculto hasta tener URL.
- **Versiones:** admin-sw v31 → v32; PWA `?v=56` → `?v=57` + SW v57.
- **Validado:** `node --check` OK (server.js, admin.js, refunds.js, app.js, ambos SW); HTML del
  panel 631/631 divs y de la PWA 381/381, ids únicos; rutas nuevas después de `authMiddleware`
  (L13392 vs L2729). **Sin runtime** (sin node_modules). Redeploy (back + panel + PWA).
  **PROBAR:** (1) COMANDOS → las tres cards cargan y guardan; (2) carga hgcash real a una cuenta
  con app + cupón pendiente → bono 100% con tope + nota interna; sin app → aviso editable;
  (3) rangos: poner 2/2/3 en Bronce y ver en la app "2/2/3%" y el % correcto en cada reclamo;
  (4) login: con la card vacía, Telegram abre el Soporte VIP de Comunidad y WhatsApp avisa.

## Sesión 2026-10-13

### 107. Webhook hgcash: con secreto en el panel, el de AWS (SSM) deja de valer (réplica PAUTANUEVAsantino #323)
- Owner: tras cambiar token + secreto a una cuenta hgcash nueva seguían entrando (y auto-cargándose)
  movimientos de la cuenta VIEJA: la firma se aceptaba con el secreto del panel O el de SSM.
- `_hgcashWebhookSecrets()`: si hay secreto en el panel → SOLO ese; sin secreto en el panel → el de
  SSM. Recuadro 🔐 del panel: "el de AWS ya NO se acepta". admin-sw bump.
- ⚠️ No cubre dos cuentas bajo el MISMO usuario/secreto de hgcash (falta filtro por CBU destino).
  Recomendado además: borrar la URL del webhook en el dashboard de la cuenta vieja.
- `node --check` (server.js, admin.js, admin-sw.js). **Back necesita redeploy.**

## Sesión 2026-10-07

### 106. hgcash desde el PANEL: credenciales (token + secreto) cifradas y reenvío de avisos a otras páginas — espec `AUTOGIROXcompartido/docs/ESPEC-HGCASH-PANEL.md` (#320 + #326 de allá), aplicada entera
- **Pedido del owner:** aplicar la espec tal cual, bloque por bloque, sin duplicar lo que ya estuviera.
  Nada estaba aplicado acá (el fan-out #94 era la versión vieja con una sola URL por env) → se
  aplicaron los 6 bloques.
- **Credenciales desde el panel (#320):** card "🔐 Cuenta hgcash conectada" en COMANDOS → Banco
  automático (solo admin general): token de API (`cash_…`) + secreto del webhook, guardados CIFRADOS
  (AES-256-GCM, clave = sha256(`JWT_SECRET` + sal fija)) en `Config['hgcashCredentials']`; cada
  instancia los carga a los 8 s del arranque y cada 60 s (`_loadHgcashCredentials`). **Panel > SSM**:
  `hgcashService.getToken()` devuelve el override del panel y cae a `HGCASH_API_TOKEN`
  (`setTokenOverride`/`getTokenSource` nuevos; `getAccounts(withToken)` prueba un token antes de
  guardarlo). El webhook valida la firma con el secreto del panel **o** el de SSM
  (`_hgcashWebhookSecrets`) → cambiar de cuenta no pierde avisos; el rechazo loguea ip/fwdBy/UA/id/monto.
  Al guardar un token se limpia `Config['hgcash'].accountId` (se resuelve con la cuenta nueva, #53).
  Endpoints `GET/POST/DELETE /api/admin/hgcash/credentials`; `secretConfigured` del GET de config ahora
  contempla panel o SSM. ⚠️ Si cambia `JWT_SECRET`, lo guardado no se descifra → se usa SSM y la card avisa.
- **Reenvío a otras páginas (#326):** `_fanoutHgcashWebhook` reescrito: destinos desde
  `Config['hgcashFanout'].urls` (hasta 5; si el Config existe manda el panel, lista vacía = no reenviar;
  si no existe vale `HGCASH_FANOUT_URL` como antes), cache 30 s, validación de URL (https, dominio
  público, sin credenciales; dominio pelado → `/api/hgcash/webhook`), anti-círculo (un aviso que llega
  con `X-Forwarded-By` no se reenvía; nunca a la URL propia = `PUBLIC_BASE_URL/api/hgcash/webhook`),
  stats por destino en memoria (`_hgcashFanoutStats`: ok/fail/último resultado). Endpoints
  `GET/POST/DELETE /api/admin/hgcash/fanout`. Card "🔁 Reenviar los avisos de hgcash a otras páginas"
  con el último resultado por destino.
- **Adaptaciones a este repo:** `getPublicBaseUrl()` no existe → `PUBLIC_BASE_URL` (const, default
  vipcargas.com); `Config.set()` de acá pasa la key a minúsculas y `getConfig` busca exacta → se usa
  `setConfig(HGCASH_FANOUT_KEY, …)` para guardar el reenvío. Todo lo demás, textual.
- **Panel:** las 2 cards dentro del form "Banco automático" (antes del botón de movimientos), funciones
  `loadHgcashCredentials/saveHgcashCredentials/clearHgcashCredentials` y
  `loadHgcashFanout/saveHgcashFanout/clearHgcashFanout` (+ `_hgcashFanoutRender`), llamadas desde
  `loadHgcashConfig()`. `admin-sw.js` v29 → **v30**.
- **Validado:** `node --check` OK (server.js, hgcashService.js, admin.js, admin-sw.js); HTML del panel
  632/632 `<div>`; cifrado/descifrado probado en aislamiento (roundtrip, clave distinta falla,
  normalización y rechazo de URLs). Sin runtime. **Back necesita redeploy.**
- **PROBAR tras deploy:** (1) COMANDOS → Banco automático: la card dice "Token en uso: AWS (SSM)" y
  "Secreto: AWS (SSM)"; (2) pegar un token inválido → "hgcash rechazó ese token" y no cambia nada;
  token válido → lista las cuentas y el saldo hgcash del panel se actualiza; la card pasa a "PANEL";
  (3) carga real con la cuenta nueva → el webhook entra (firma con el secreto nuevo) y la auto-carga
  acredita; (4) "Volver a usar AWS (SSM)" → la card vuelve a SSM; (5) reenvío: cargar la URL de la
  otra página → tras una transferencia real la card muestra "✅ último reenvío OK" y el movimiento
  aparece en la otra página; lista vacía → "Sin reenvío"; (6) un aviso reenviado que llega acá
  (`X-Forwarded-By`) no se vuelve a reenviar.

## Sesión 2026-10-06

### 105. 🤝 REFERIDOS NUEVOS — réplica completa del repo hermano (#168→#175): link propio, popup y card, tablero en vivo, % plano editable, NIVELES por referidos activos, comisión sobre NETWIN, actividad + ranking del admin
- **Pedido del owner:** implementar acá TODO el sistema nuevo de referidos de `AUTOREEMBOLSOSjygactivo`
  (paquete `docs/replicas/referidos-jugaygana/`, commit `96a677e`; sus #168 visibles, #169 % plano,
  #170 invitar por WhatsApp/Telegram, #171 niveles anti-estafa, #174 actividad, #175 ranking + netwin
  por referido) EXACTAMENTE como funciona allá. Ambos repos leen el netwin de JUGAYGANA igual, así que
  el código se copió tal cual; el README del paquete está escrito para el otro hermano (1girox) y sus
  avisos de "otra plataforma" NO aplican acá.
- **Diff antes de pisar (pedido explícito):** `referralController.js`, `referralCalculationService.js`,
  `referralRoutes.js` y `referralRate.js` de acá eran versiones VIEJAS del paquete — el diff solo
  mostró agregados del paquete, **ningún cambio local propio** → se reemplazaron enteros.
- **⚠️ CAMBIOS DE PRODUCTO que trae (decisiones del hermano, replicadas tal cual):**
  1. **La comisión se calcula sobre el NETWIN del referido** (`max(0, total_ggr)` = apuestas − premios),
     no sobre el "owner revenue" (GGR × comisión del agente por proveedor, menor). El campo
     `totalOwnerRevenue`/`settledOwnerRevenue` conserva el nombre por el ledger de payouts (delta
     incremental intacto). Efecto: el próximo cálculo de un período ya liquidado con la base vieja paga
     la DIFERENCIA (netwin − liquidado); la comisión de ahora en más es mayor que antes.
  2. **El % ya NO es 7% fijo.** `Config['referralRate']` (plano, default **3%**, editable en COMANDOS) y,
     por encima, **NIVELES por referidos ACTIVOS** (`Config['referralMilestones']`, defaults: activo =
     cargó ≥ $3.000 reales acumulados; <3 activos → **0%**; 3 → 1%; 5 → 2%; 10 → 3%; editable en la
     sección Referidos; `enabled:true` por default). Prioridad: `referralRateOverride` del usuario >
     niveles (si están prendidos) > % plano. **Con los defaults, un referidor con menos de 3 referidos
     activos cobra 0%** (antes cobraba 7%): si el owner no quiere eso, apagar los niveles en el panel
     (queda el 3% plano) o subir `basePct`.
  3. **Nada de premios en plata por cantidad de referidos** (el hermano los tuvo y los sacó por estafas
     con cuentas falsas): el premio es el % por nivel. `POST /api/referrals/milestones/claim` → 410.
- **Backend:** `src/utils/referralRate.js` (tasa global en memoria + `set/getGlobalReferralRate`),
  `src/services/referralTierService.js` NUEVO (`resolveReferralRate(user)`, `depositsByReferred`,
  `levelForCount`, `NON_BANK_SOURCES` — ya incluye `notif_batch`/`notif_batch_auto`),
  `src/models/ReferralMilestoneClaim.js` NUEVO (solo historial; se registra), `referralCalculationService`
  (tasa por `resolveReferralRate` + base NETWIN), `referralController` (link por dominio propio,
  `adminGetReferralActivity` #174, detalle con cargas/netwin histórico #175), `referralRoutes`
  (`GET /api/referrals/admin/activity`). `server.js`: requires; `GET /linkreferido?ref=` → `/?ref=`
  (antes de la vanity `/:code`, si no se la comía el matcher de campañas); `_loadReferralRateFromConfig`
  al arrancar (en `initializeData`, tras `connectDB`) y cada 60 s; `GET/POST /api/admin/referral-rate`;
  bloque "#105 REFERIDOS": `GET /api/referrals/dashboard` (tablero del cliente: link, totales, tabla por
  referido con NETWIN del mes en vivo — `_referralNetwinMonth` via `referralRevenueService.
  getUserNetwinForDateRange` + `resolveJugayganaUserId`, cache 15 min, concurrencia 4, tope 60 —, nivel y
  tiers), `GET/POST /api/admin/referrals/milestones-config`, `GET /api/admin/referrals/:userId/netwin`
  (tope 80). Todo DESPUÉS de `const authMiddleware` (TDZ), antes del `app.use('/api/referrals')`.
- **Adaptaciones respecto del paquete:** dominio del link = `PUBLIC_BASE_URL` (default
  `https://vipcargas.com`) o el host del request (`_referralLinkFor` y `referralBaseUrl`; acá no existe
  `_publicBaseUrlFromRequest` ni `_loadAiConfigIntoService`). Fallbacks `autoreembolsos.com` →
  `vipcargas.com`. Los textos "JUGAYGANA" del panel se dejaron (acá también es JUGAYGANA). El punto 5
  del pedido (fechas `epoch_s` a royalty-statistics) **ya estaba hecho acá** (#102): sin cambios.
- **Panel (admin-sw v29):** card "🤝 Comisión de referidos" (% plano) en COMANDOS (se carga en
  `loadCommands`, solo admin general); sección Referidos REEMPLAZADA entera: "📈 Actividad y evolución"
  (totales, ventanas 7/30 d vs. anterior, serie diaria, mes a mes, veredicto, distribución por nivel),
  "🏆 Mejores referidores" (ranking ordenable), cálculo/pago mensual, "🏆 Niveles de comisión" (editor),
  tabla de referidores con filtros (todos/pendientes/fallidos/con activos/nuevos 30 d), detalle con
  cargas por referido + netwin del mes en vivo + netwin calculado, pagos, auditoría. Bloque de admin.js
  reemplazado entero (mismos nombres de función en los onclick; nuevas: `loadReferralActivity`,
  `renderReferralRanking`, `loadReferralDetailNetwin`, `loadReferralMilestones`, `saveReferralMilestones`,
  `addRefMsTier`, `loadReferralRate`, `saveReferralRate`).
- **PWA (`?v=55`, SW v55):** CSS de referidos; `#registerReferralHint`; card `#referralHomeCard` en el
  home (nivel + barra + INVITAR AHORA); popup `#referralPromoModal` (arte en `public/img/referidos-promo-
  top.jpg` y `-bottom.jpg`, 1× por apertura con cooldown 30 min en localStorage, `?refpromo=1` lo
  fuerza, espera si hay otro modal abierto); modal `#referralModal` reescrito (link + INVITAR, tiles,
  tabla MIS REFERIDOS con pérdida neta y comisión en vivo, "TU NIVEL DE COMISIÓN"); bloque de ui.js
  reemplazado (`fetchReferralDashboard` cache 60 s, `shareReferralLink` = copia + chooser WhatsApp/
  Telegram/share nativo/copiar, `maybeShowReferralPromo`, `loadReferralHomeCard`…); app.js: `?ref=` se
  guarda 30 días (`localStorage vip_ref`), queda FIJO en el registro (`window._vipRefLocked`) y, si
  llegó por el link sin sesión, el registro se abre solo; auth.js: el código fijo tiene prioridad sobre
  la atribución de pauta (en el modal y en el POST de registro) + hooks en `initializeSession`.
- **Validado:** `node --check` OK en todo (server.js, 6 archivos de src, admin.js, ui.js, app.js,
  auth.js, ambos SW); HTML del panel (623/623 `<div>`) y de la PWA (381/381) balanceados; ids del DOM y
  handlers de onclick cruzados; `referralTierService` probado en aislamiento (defaults, niveles, formato
  viejo, dedup). Sin runtime (sin node_modules) y SIN revisión adversarial esta vez (el código es el
  mismo que corre en el hermano; la adaptación fue mínima). **Back necesita redeploy.**
- **PROBAR tras deploy:** (1) abrir la app logueado → popup "INVITÁ A TUS AMIGOS · hasta el 3%" →
  Invitar copia el link y abre el chooser; (2) abrir `/?ref=CODE` en otro celular sin sesión → se abre
  solo el registro con el código fijo → registrarse → aparece en el modal del invitador; (3) el referido
  carga ≥ $3.000 → sube "activos" y la barra; (4) COMANDOS → cambiar el % plano y los niveles → el popup
  y el modal lo reflejan; (5) Panel → Referidos: actividad, ranking, "Ver referidos" con netwin del mes
  en unos segundos; (6) preview del cálculo mensual: la tasa coincide con el nivel y la comisión es
  % × netwin; (7) `/linkreferido?ref=CODE` redirige a `/?ref=CODE`.
- **Ajuste UI (owner, con captura, mismo día):** la card "INVITÁ A TUS AMIGOS" del home salía a TODO
  lo ancho (fuera del máximo de 680 px del resto) y muy alta → `#referralHomeCard` con el mismo ancho
  que las otras cards, paddings/fuentes más chicos, niveles en una sola línea ("🔒 3 activos → 1%") y
  botón INVITAR más bajo. `?v=56` + SW v56 (CSS y ui.js cambian juntos).
- **DECISIÓN PENDIENTE DEL OWNER:** confirmar los defaults de niveles (0% con <3 activos) y el 3% plano,
  o ajustarlos desde el panel antes del próximo cálculo mensual.

## Sesión 2026-10-03

### 104. Lotes con regalo de FICHAS por tiempo: el cliente las RECLAMA con un botón (ya no se acreditan a todos al enviar)
- **Pedido del owner:** "cuando se dé un lote y sea un regalo de saldo, que no se le acredite a todos
  automáticamente, sino que tenga que reclamarlo; al cargarle a todos es pérdida de plata en gente que
  después no va a jugar, cada carga cuesta dinero. Que el cliente tenga para reclamarlo ahí mismo, que sea
  práctico, y que si lo reclama sí se cargue automáticamente como bono." Cambia la decisión del hermano
  (#149: fichas por tiempo acreditadas a todos al enviar). El modo CON CÓDIGO ya era "reclamar para
  cobrar" (canje) y no cambia.
- **Backend (`server.js`):**
  - Motor de envío: para `mode:'window' + giftType:'fixed'` SOLO avisa (push + mensaje "🎁 Tenés $X en
    fichas de REGALO esperándote → tocá Reclamar… válido Nhs, si no lo reclamás se pierde"). No llama a
    JUGAYGANA. Al crear el lote esos destinatarios nacen con `claimedAt:null` (antes = `sentAt`).
  - **`GET /api/gift-code/pending`** → regalos de fichas por tiempo vigentes sin reclamar del usuario
    (`_pendingFixedGiftsFor`). **`POST /api/gift-code/claim-pending {batchId}`** (`giftCodeLimiter`) →
    `_tryClaimPendingGift`: reserva ATÓMICA en `recipients` (`claimedAt:null` → ahora, solo si el lote
    sigue vigente) → `_creditFixedGiftAfterClaim` (helper NUEVO compartido con el canje por código:
    topes anti-abuso, marca `creditStartedAt`, crédito VERIFICADO; ambiguo = reserva NO se libera +
    `creditError` "VERIFICAR"; fallo limpio = se libera; OK = `creditedAt` + mensaje "🎉 ¡Regalo
    reclamado!" + nota interna). `_tryClaimNotifBatchCode` ahora delega su rama de fichas en ese helper
    (mismo comportamiento que antes para los códigos).
  - Historial: `GET /api/admin/notif-batches` suma `credited` (reclamaron y cobraron); el detalle suma
    `summary.acreditados / sinReclamar / vencidosSinReclamar` para lotes de fichas.
- **PWA (`?v=54`, SW v54):** card dorada en el INICIO (`#giftPendingCard`, la pinta `promobonus.js` →
  `VIP.promoBonus.loadGifts`, se refresca con el resto: al abrir, al volver a la app y cada 2 min) con
  "¡Tenés $X de regalo! · vence en… · [Reclamar $X]"; la misma lista arriba del input del modal 🎁
  (`#giftPendingBox`). `VIP.ui.claimPendingGift(batchId, btn)` → toast "💰 ¡Regalo acreditado!",
  refresca saldo y chat. Helpers exportados: `fetchPendingGifts`, `renderPendingGiftCards`.
- **Panel (admin-sw v28):** radio "💵 Fichas (el cliente las reclama con un botón)", guía ❓ y confirm
  del envío reescritos ("la plata se acredita SOLO a los que lo toquen; máximo posible si reclaman
  todos: $X"), historial "N reclamaron y cobraron ($)", detalle con "sin reclamar todavía" / "⏰ venció
  sin reclamar" / "💰 reclamado … · acreditado" y resumen por lote de fichas.
- **Sin cambios de modelo** (los campos ya existían). Lotes de fichas por tiempo creados ANTES de este
  deploy ya fueron acreditados por el motor viejo (no quedan pendientes). Back necesita redeploy.
- **Validado:** `node --check` OK (server.js, admin.js, ui.js, promobonus.js, ambos SW); HTML balanceado.
  Sin runtime (sin node_modules). **PROBAR tras deploy:** lote por tiempo de $1.000 en fichas a una cuenta
  de prueba → le llega el push y el mensaje; en el inicio aparece la card "Reclamar $1.000" (y en el 🎁);
  tocar → toast + saldo sube + mensaje "🎉 ¡Regalo reclamado!" + nota interna; la card desaparece; un
  segundo intento dice "Ya reclamaste"; en el panel el lote muestra "1 reclamaron y cobraron ($1.000)".
  Dejar vencer otro sin reclamar → "⏰ venció sin reclamar" y NO hay crédito en JUGAYGANA.

## Sesión 2026-10-02

### 103. 🎁 LOTES DE NOTIFICACIONES CON REGALO — réplica completa del repo hermano (con crédito VERIFICADO, sin reenvío a ciegas)
- **Pedido del owner:** implementar acá el sistema completo de "🎁 Lote con regalo" EXACTAMENTE como
  funciona en `AUTOREEMBOLSOSjygactivo` (paquete `docs/replicas/lotes-jugaygana/` de aquel repo, commit
  `714dd04`; sus #149 base, #150 modal info, #172 tope del %, #173 bono canjeado vence a 24 h + resumen).
- **Qué hace:** un agente (admin general o depositor) manda una notificación (push + mensaje de chat) a
  una AUDIENCIA — lista pegada / segmento (ex-cargadores, sin entrar, cargadores recientes; con mín.
  cargas, mín. $, publicista y cupo) / todos / código PÚBLICO (no se envía nada: el código se sube a
  Telegram/redes) — con un REGALO:
  - **% en la carga**, en dos modos: **⚡ automático** (el sistema lo suma SOLO en la carga manual sin
    bonus del agente o en la carga hgcash; alcance "1ª carga" o "todas las cargas hasta vencer"; franja
    horaria diaria opcional en hora ARGENTINA, minuto final inclusive) o **🧑‍💼 lo aplica el agente**
    (cartel verde del chat + "Marcar usado"). **Tope del %:** se aplica completo sobre los primeros
    $5.000 de la carga y el excedente al 20% (lote 100%, carga $10.000 → bono $6.000).
  - **Fichas** fijas: se acreditan SOLAS (por código al canjear; por tiempo al enviarse el lote). Topes
    anti-abuso por usuario: 3 créditos/24 h y $300.000/7 d → se bloquea + alerta roja.
  - Entrega **con código** (solo los del lote lo canjean desde el 🎁 de la PWA; tras canjear tienen
    `useHours` — 24 default — para usarlo) o **por tiempo** (bono activado a todos por N horas).
  - Historial "📤 Lotes enviados" con resumen por lote (canjearon / cargaron con el bono / activos /
    vencidos sin usar) y detalle por destinatario (canal, entrega, canje, quién aplicó el bono).
- **Modelos:** `src/models/NotifBatch.js` NUEVO (lote + `recipients[]` con entrega/canje/crédito por
  destinatario). `PromoBonus` suma `autoApply`, `applyScope` (first|all), `applyFromMin/ToMin`,
  `usesCount`, `usesTotalBonus`. El bono de un lote es un PromoBonus con `sourceRuleCode:'lote'` y
  `sourceRuleId = batch.id`. Sin migraciones (colección nueva + campos con default).
- **Backend (`server.js`):**
  - Rutas nuevas (todas DESPUÉS de `const authMiddleware` — TDZ): `POST /api/admin/notif-batches/preview`,
    `POST /api/admin/notif-batches`, `GET /api/admin/notif-batches`, `GET /api/admin/notif-batches/:id`,
    `POST /api/gift-code/claim` (cliente; limiter PROPIO `giftCodeLimiter`, 10/min por USUARIO — no
    comparte el contador de login por IP, así un código público difundido no deja sin login a los
    clientes que salen por la misma IP). Enviar: `admin`/`depositor`; ver historial:
    + `withdrawer`.
  - `GET /api/admin/promo-bonus` ahora incluye regalos de $ fijo y devuelve `autoApply/applyScope/
    applyFromMin/applyToMin/usesCount/capTxt`. `_getActivePromoBonus(username, {includeFixed})`: los
    bonos de LOTE quedan EXENTOS del cap de lectura de 30% (los configura un agente a mano; el resto de
    los bonos automáticos sigue capeado).
  - **Motor de envío** `_processNotifBatchQueue` (cron 45 s en cada instancia + patada con `setImmediate`
    al crear): claim ATÓMICO por destinatario (`delivery:null → 'sending'`), reanudable tras deploy
    (los `sending` colgados >10 min se retoman), pausa 35 ms entre destinatarios. `sendPushIfOffline`
    ahora DEVUELVE `{delivery: 'socket'|'push'|'none'|'error', sent, failed}` (los callers viejos lo ignoran).
  - **Hook en la carga manual** (`POST /api/admin/deposit`): si el agente NO puso bonus y el cliente
    tiene un % de lote automático vigente (y dentro de la franja), `claimAutoPromoPercent` reserva
    atómico (scope first: `active→used`; scope all: `usesCount++`) → crédito → `_finishLoteBonusCredit`
    (settle + Transaction, o revert, o alerta). Corre DESPUÉS de `recordUserActivity` y de
    `hgcashConsumeOnManualDeposit`, y la request espera el crédito como mucho `LOTE_MANUAL_WAIT_MS`
    (20 s): si JUGAYGANA está lenta el bono se cierra en SEGUNDO PLANO (nota interna "⏳ la CARGA ya
    quedó acreditada: NO la repitas" + aviso aparte al cliente cuando entra) y la carga responde ya.
    `bonus`/`bonusRequested` pasaron a `let` (el lote los pisa para que el mensaje y la Transaction del
    depósito reflejen el bono). Con `_loteClaim` seteado se SALTEAN: el bloque "ROI" (que marcaría usado
    un bono de alcance 'all'), la limpieza del premio de fueguito y la Transaction 'bonus' genérica.
  - **Hook en `hgcashAutoCarga`**: mismo contrato, después de acreditar la carga y antes de leer el
    saldo; si hubo bono usa `/sys_deposit_bonus`, la nota interna de la auto-carga lo detalla y la
    Transaction de la carga queda con `bonus` = monto del bono (igual que la manual).
  - Config `Config['hgcashAppBonus']` + `getHgcashAppBonusConfig()` + `_loteBonusAmount()` +
    `_loteCapTxt()`: es SOLO el tope del % de lote (acá no existe el "bono app" del hermano). Sin card
    en el panel: rige el default ($5.000 / 20%) salvo que se edite la config en la DB.
  - `'notif_batch'` (fichas) y `'notif_batch_auto'` (% automático) sumados a TODAS las listas de fuentes
    que no son "carga real" (`GIFT_SOURCES` de server.js ×5, ruleta, `publisherAnalyticsService`,
    `inactividadService`). Hoy esas Transaction son `type:'bonus'` (no 'deposit'), así que es blindaje.
- **⚠️ ADAPTACIÓN CLAVE DE PLATA — `jugaygana.creditUserBalanceVerified` (NUEVA):** el paquete asume que
  `creditUserBalance` devuelve `{success, ambiguous, …}` (#151 del hermano). ACÁ `creditUserBalance` NO
  tiene eso: ante HTML/timeout REENVÍA a ciegas hasta 3 veces (comportamiento histórico, riesgo ya
  anotado en #101). Para no meter un bono automático nuevo sobre ese riesgo se agregó una función
  aparte, que SOLO usan los lotes: lee el saldo antes, envía, y ante HTML/timeout **verifica por saldo**
  (6 lecturas en ~40 s): `confirmed` → éxito; `not_applied` (saldo sin moverse) → reintento seguro;
  `unknown` → `{success:false, ambiguous:true}` sin reintentar. El JSON de "token inválido" renueva la
  sesión y reintenta (la API rechazó). Solo un OBJETO JSON con `success:false`/`error` cuenta como
  rechazo: cuerpo vacío, texto plano o `{}` = ambiguo. Tras un timeout se exigen 4 lecturas de saldo
  estables (no 2) antes de reintentar; la tolerancia nunca supera la mitad del monto. `creditUserBalance` y todos sus callers (reembolsos, ruleta,
  fueguito, bonus manual) quedaron INTACTOS.
  - **Hallazgo sobre el repo hermano (no se tocó aquel repo):** su `creditUserBalance` #151 evalúa
    `isSessionError()` ANTES que el HTML, e `isSessionError` devuelve true para HTML → ante una respuesta
    HTML re-loguea y REENVÍA una vez sin verificar el saldo. Acá el HTML se evalúa primero y nunca
    dispara un reenvío sin verificación. Conviene avisarle a la sesión de aquel repo.
  - Contrato en los callers: fallo LIMPIO → `revertAutoPromoPercent` + nota interna "aplicalo a mano";
    AMBIGUO → el bono queda CONSUMIDO + `_alertMoneyAmbiguous` (nota 🛑 en el chat + socket
    `security_alert` → toast rojo en el panel + log ERROR). Una excepción inesperada del crédito también
    se trata como ambigua. Nunca se reintenta solo.
- **Otras adaptaciones respecto del paquete (qué se cambió y por qué):**
  - `_alertMoneyAmbiguous`: copiado sin el aviso por Telegram (acá no existe `telegramAlertService`).
  - `_dupBank`/`_dupBankManual` (multicuenta por banco) y bono app `_appFirst`: no existen acá → el lote
    es el único bono automático de una carga; se omitieron esos bloques.
  - Carga manual: el paquete, tras el bono de lote, creaba ADEMÁS la Transaction 'bonus' genérica
    ("Bonificación incluida en depósito") → doble registro contable. Acá se saltea (queda solo la de
    `source:'notif_batch_auto'`). En el caso AMBIGUO el paquete le anunciaba el regalo al cliente; acá no
    (el mensaje refleja solo lo confirmado, regla de este repo).
  - Bono de $0 (carga ínfima): no se llama a JUGAYGANA; se libera la reserva.
  - `_notifBatchDepositStats` (segmentos por cargas) excluye también `install_bonus`/`welcome_gift`
    (en este repo son `type:'deposit'` de regalo), no solo `payout_refund`.
  - Excepción en el crédito de fichas → `ambiguous:true` (el paquete liberaba la reserva del canje).
  - **Marca `recipients.creditStartedAt`** (campo nuevo, no está en el paquete): se escribe ANTES de
    enviar el crédito de fichas. Si el motor retoma un destinatario `sending` colgado que tiene la marca
    sin `creditedAt` (deploy/caída entre el envío y el registro) NO vuelve a acreditar: deja
    `creditError` "envío interrumpido — VERIFICAR" + alerta 🛑. En el paquete lo re-acreditaba.
  - Canje con fichas ambiguo: además de la alerta escribe `creditError` (visible en el detalle del
    lote). Si `_activateBatchPromoBonus` o el chequeo de topes fallan, la reserva del canje se LIBERA
    (fallo limpio: no se movió plata) en vez de quemar el código.
  - "✕ Cancelar bono" manda `{cancel:true}` → el PromoBonus queda `expired` (el paquete lo dejaba
    `used` y el historial lo contaba como "cargó con el bono").
  - Audiencias "sin entrar": `lastLogin: null` (matchea null Y ausente; el schema de acá guarda null,
    con `$exists:false` los que nunca entraron quedaban afuera).
  - Textos: el canje es "tocando el botón 🎁 de la barra de arriba" (el original decía "menú ☰").
  - Panel: se QUITÓ el campo "🎯 Rollover del bono" (en JUGAYGANA no hay rollover; allá el input existe
    pero el JS manda siempre 0) y de la guía ❓ las frases de rollover, ruletas, bono de 1ª carga y
    multicuenta por banco, que acá no aplican. Se agregó el listener `security_alert` (toast rojo) que la
    guía promete y el paquete no traía.
  - PWA: `escapeHtml` local de ui.js no venía en el paquete → helper `_giftEsc`; `loadBalance()` →
    `syncBalance()`. `promobonus.js` y `#promoBonusCard` YA existían idénticos → sin cambios.
  - `sendPushIfOffline`, `renderSystemCommand`, `_emitAdminOnlyChatNote`, `_rouletteHasAppInstalled`,
    `PromoBonus` (require), `loadChatPromoBonus`/`markChatPromoBonusUsed` y `#chatPromoBonusBanner` ya
    existían: se ADAPTARON/reemplazaron en el lugar, sin duplicar.
- **Front:** panel → sección Notificaciones: card "🎁 Lote con regalo" (con guía ❓) + "📤 Lotes
  enviados"; banner del chat con bono ⚡ AUTOMÁTICO (informativo + "✕ Cancelar bono") y regalo de $ fijo;
  `admin-sw.js` v26 → **v27**. PWA: botón 🎁 en la barra, modal "Regalos con código" (canjear + ℹ️
  información con estado de app/notificaciones y link a Telegram); **`?v=53` + `CACHE_VERSION` v53**.
- **Trade-offs / riesgos conocidos (documentados, no bugs):**
  - `creditUserBalanceVerified` hace una lectura de saldo (ShowUsers) antes de enviar y, ante HTML/
    timeout, verifica por saldo (puede tardar minutos). En la carga MANUAL eso suma como mucho ~21 s
    (700 ms + `LOTE_MANUAL_WAIT_MS`) y solo a clientes con bono auto vigente; el resto sigue en segundo
    plano. Si el proceso se reinicia justo ahí, el bono puede quedar reservado sin acreditar ni nota.
  - **Falso "confirmado por saldo" (sospecha, no verificable sin JUGAYGANA):** si el saldo que devuelve
    ShowUsers viene ATRASADO (pasó en #61) y el bono es IGUAL a la carga (lote 100% con carga ≤ $5.000),
    un HTML en el crédito del bono puede leerse como confirmado por el movimiento de la carga. Dirección:
    el cliente NO recibe el bono y figura aplicado (no hay doble pago). Si un cliente reclama, mirar el
    historial en JUGAYGANA.
  - La verificación por saldo puede dar falso "ambiguo" si el cliente está jugando en ese momento
    (dirección segura: no paga doble, pide revisar).
  - El mensaje del lote NO se emite por socket: a un cliente online le llega el aviso in-app
    (`admin_notification`) y el mensaje aparece en el chat al recargar/reabrir (igual que en el hermano).
  - `Message` tiene TTL de 3 días y un lote puede valer hasta 7: el mensaje con el código desaparece
    del chat antes que el código (el bono/código siguen valiendo).
  - Si el agente carga CON bonus a mano, el bloque ROI marca usado el bono de lote vigente del cliente
    (también uno de alcance "todas las cargas", y aunque el bonus del agente falle): comportamiento
    heredado, igual que en el hermano ("si el cajero carga con bonus a mano, va el suyo y el del lote
    queda usado"). Si el owner prefiere que un bono "todas las cargas" sobreviva, es un cambio chico.
  - El cartel del chat ahora muestra también regalos de $ FIJO de otros motores (inactividad /
    `regalo_ticket_alto`, hoy apagados) como "REGALO PENDIENTE" — antes se ocultaban.
  - El rol `comunidad` hace cargas (el hook de lote le corre) pero NO puede enviar ni ver lotes
    (solo admin/depositor envían; withdrawer ve), igual que en el hermano.
- **Revisión adversarial (agente independiente, solo lectura) — 2 ALTA, 3 MEDIA, 9 BAJA.** Corregido:
  (ALTA) el hook de la carga manual retenía la respuesta HTTP durante toda la verificación por saldo y
  corría antes del consumo del movimiento hgcash → riesgo de que el agente repita la carga tras un 504
  → ahora espera acotada + cierre en segundo plano; (MEDIA) el motor re-acreditaba fichas al retomar un
  destinatario colgado → marca `creditStartedAt`; (MEDIA) un 200 con cuerpo no-JSON se trataba como
  rechazo y se reenviaba → ahora es ambiguo; (BAJA) tolerancia con montos de $1, 4 lecturas estables
  tras timeout, `creditError` en canje ambiguo, reservas quemadas por fallos limpios, "cancelar" ≠
  "usado", `lastLogin:null`, `bonus` en la Transaction de la carga hgcash, limiter propio del canje.
  NO corregido a propósito: la otra ALTA (el bonus manual del agente marca usado un lote "todas las
  cargas") es el comportamiento documentado del hermano → queda como decisión del owner (ver trade-offs).
  Secciones limpias según la revisión: identificadores/TDZ, campos de modelos, contrato front↔back.
- **Validado:** `node --check` OK en todo lo tocado (server.js, jugaygana.js, modelos, servicios,
  admin.js, ui.js, app.js, ambos SW). HTML del panel (606/606 `<div>`) y de la PWA (388/388)
  balanceados; ids del DOM cruzados contra el JS. Prueba aislada de `_loteBonusAmount`/`_loteCapTxt`/
  franja horaria ART (18 casos) y de `creditUserBalanceVerified` con axios mockeado (15 escenarios:
  éxito, HTML con saldo confirmado, HTML sin movimiento → reintento, ambiguo por saldo distinto,
  timeout con saldo ilegible, rechazo JSON ×3, token inválido → re-login, cuerpo vacío/`{}` → ambiguo,
  timeout con saldo quieto, monto $1, sin id + lookup caído).
  **NO se pudo correr el server** (sin node_modules) → el bloque de lotes y los hooks están validados
  por lectura + revisión adversarial con agente, no en runtime. Las correcciones posteriores a la
  revisión (espera acotada, `creditStartedAt`, etc.) NO tuvieron una segunda pasada de revisión. **Back necesita redeploy.**
- **PROBAR tras deploy (en este orden, con una cuenta de prueba):**
  1. Panel → Notificaciones: se ve la card "🎁 Lote con regalo" y "📤 Lotes enviados" (vacío).
  2. Lote POR TIEMPO +20% ⚡ automático "1ª carga" → cartel ⚡ en el chat → carga MANUAL sin bonus →
     carga + bono, mensaje "🎁 Incluye tu regalo", nota interna "quedó USADO". Segunda carga → sin bono.
  3. Ídem con una carga hgcash real.
  4. Lote 100% con carga de $10.000 → bono $6.000.
  5. Franja 18:00–23:00 fuera de hora → carga sin bono y el cartel sigue.
  6. Lote "lo aplica el agente" → cartel verde + Marcar usado.
  7. Lote CON CÓDIGO (lista) → el cliente canjea con 🎁 → "Válido hasta" = canje + 24 h; uno de afuera
     → "Este código no es para tu cuenta"; dejarlo vencer → el detalle dice "venció sin usar".
  8. Fichas: 3 créditos seguidos al mismo usuario en 24 h → el 4º no sale y hay alerta roja.
  9. Cancelar un bono ⚡ desde el cartel → el detalle del lote lo muestra "cancelado", no "cargó".
  10. Logs: buscar `[notif-batch]`, `[lote-auto]`, `[money-ambiguous]`, `creditUserBalanceVerified`,
      y que el canje no devuelva 429 inesperados (`Redis rate-limit error (gift)`).

## Sesión 2026-08-29

### 102. FIX ventana de fechas a JUGAYGANA: royalty-statistics SIEMPRE con epoch en segundos (día calendario ART)
- **Regla del owner (verificada contra "Reportes globales" del panel de JUGAYGANA):** el día de
  reembolso es el día calendario ARGENTINO — D 00:00:00-03:00 → D 23:59:59-03:00 — y a JUGAYGANA se
  le pide con **epoch en segundos**, nunca fecha en texto. Ej. 28/08/2026: `date_from=1787886000`,
  `date_to=1787972399` (el código lo reproduce exacto: `Date.parse('2026-08-28T00:00:00-03:00')/1000`).
  Mandar `"2026-08-28"` (o `"2026-08-28 00:00:00"` sin zona) JUGAYGANA lo lee como medianoche UTC
  con fin excluido → ventana real 21:00 del día anterior → 21:00 de D (ART): le cortaba a los
  clientes el pico nocturno (21–24 hs). Semanal y mensual: misma regla.
- **Bug encontrado:** `referralRevenueService.formatRevenueDate` tenía default `"iso"` =
  `toISOString().split('T')[0]` = **fecha en texto en UTC**. Los rangos (`getYesterdayRange…`,
  `getLastWeekRange…`, `getLastMonthRange…`, `getCurrentMonthToDate…`, `getMonthToDateRangeForDate…`
  en `jugaygana.js`) YA eran instantes ART correctos; el defecto era solo el formateo del body: el
  `to` (23:59:59-03:00 = 02:59:59 UTC del día siguiente) salía como D+1 y JUGAYGANA corría todo 3 h.
  Aplicaba a los 3 reembolsos, al cálculo del rango y al revenue de referidos. (La env
  `JUGAYGANA_REVENUE_DATE_FORMAT=epoch_s` lo hubiera corregido, pero se lee al `require()` — antes
  del bootstrap SSM — y no consta que estuviera seteada como env property de EB.)
- **Fix 1 (`src/services/referralRevenueService.js`):** `REVENUE_DATE_FORMAT` fijado en `'epoch_s'`;
  `formatRevenueDate` devuelve SIEMPRE epoch en segundos; los formatos `iso`/`epoch_ms` quedan
  eliminados y la env var se ignora con warning en el log.
- **Fix 2 (`src/utils/periodKey.js` `getPeriodRange`, referidos):** el mes `YYYY-MM` se construía
  con `new Date(y, m-1, 1)` = hora LOCAL del server (UTC en AWS) → el período de comisiones de
  referidos arrancaba a las 21:00 ART del día anterior. Ahora `01T00:00:00-03:00` →
  `<último día>T23:59:59-03:00` (probado: 2026-08 → 1785553200 / 1788231599). Único consumidor real:
  `getUserRevenueForPeriod` (referralController solo lo importa).
- **Efecto esperado tras deploy:** el NETWIN diario/semanal/mensual y el rango pasan a coincidir con
  el panel de JUGAYGANA para ese día/semana/mes (antes se perdían las 21–24 hs y se sumaban las del
  día anterior). Buscar en logs `dateFormat=epoch_s` y `date_from=<epoch>` en las líneas
  `[ReferralRevenue] POST royalty-statistics`.
- **Validado:** `node --check` OK (referralRevenueService.js, periodKey.js); `getPeriodRange`
  ejecutado en aislamiento. Back necesita redeploy. Regla nueva en CLAUDE.md y ARCHITECTURE §4.

### 101. REEMBOLSO DIARIO de vuelta — con % DIARIO propio por rango (🥉🥈🥇), editable en el panel
- **Pedido del owner (con captura de un cliente preguntando "en la página se borró el reembolso
  diario"):** volver a implementar el reembolso DIARIO "con todo lo que conlleva", sobre el sistema
  de rangos vigente. Decisiones (vía preguntas): cada rango tiene un **% diario propio y editable**
  (no el mismo % del semanal/mensual); valores iniciales 🥉 3% · 🥈 5% · 🥇 10% (iguales a los del
  semanal/mensual: conservador si se deploya sin tocar el panel). El diario había sido eliminado
  el 2026-07-28 (#97) — esta entrada REVIERTE esa decisión de producto manteniendo los rangos.
- **Backend (`server.js`):**
  - `REFUND_TIER_DEFAULTS`/`getRefundTiers()`: cada rango suma `dailyPercent`. Un
    `Config['refundTiers']` guardado ANTES (sin ese campo) cae al default de su rango → no hay
    migración de config. `computeRefundTier()` devuelve `percent` + `dailyPercent`; helper nuevo
    `serializeRefundTiers()` para el front.
  - Helper nuevo **`refundTierRangeForPeriodStart(startDateStr)`**: el mes que define el rango para
    un período que ARRANCA en esa fecha (mes en curso a hoy, o el mes anterior COMPLETO). Lo usan el
    diario (inicio = ayer) y el semanal (inicio = lunes; **refactor sin cambio de comportamiento**
    del bloque inline de #97). Caso borde cubierto: el día 1 el diario reembolsa el último día del
    mes pasado → rango del mes pasado completo (no 1 día del mes nuevo).
  - **`POST /api/refunds/claim/daily` repuesto** (reemplaza al stub): mismo molde que el semanal —
    lock Redis, `canClaimDailyRefund`, NETWIN de AYER (ART) vía `getYesterdayRangeArgentinaEpoch`,
    rango por `dailyPercent`, guard `refundAmount <= 0` ANTES de reservar, **RefundClaim ANTES de
    acreditar** (índice único `userId+type+periodKey` = `daily:YYYY-MM-DD`, patrón #96), borra la
    reserva si `creditUserBalance` falla, pasa `jugayganaUserId` (sin lookup flaky), `.error` por
    `jugaygana.errToString`, Transaction `refund`, Meta CAPI `refund_daily`, mensaje con el rango.
  - `GET /api/refunds/status`: vuelve a consultar el netwin de ayer (4 llamadas en paralelo en vez de
    3) y devuelve `daily` REAL (`canClaim`, `nextClaim`, `potentialAmount`, `netAmount`,
    `percentage` = % diario del rango, `tier`, `period`); `tier` suma `dailyPercentage` y la tabla
    `tiers` trae `percent` + `dailyPercent` por rango.
  - `GET/POST /api/admin/refund-tiers`: acepta/devuelve `bronceDailyPct`/`plataDailyPct`/`oroDailyPct`
    (0-100; ausente = mantiene). Log de auditoría con ambos %.
  - Mensajes: fallback + seed de `/sys_welcome` ("Reembolso DIARIO, SEMANAL y MENSUAL según tu
    RANGO") y de `/sys_deposit`/`/sys_deposit_bonus` ("tenes reembolso DIARIO (todos los dias, de lo
    perdido ayer), SEMANAL… y MENSUAL… segun tu rango"). **Migración one-shot
    `migration_daily_refund_back_done`**: reemplazo por SUBSTRING en esos 3 comandos (respeta
    ediciones del owner alrededor; si reescribió la frase entera, revisar COMANDOS tras el deploy).
  - Ticker `/api/claims-feed`: los ejemplos vuelven a incluir `daily`.
- **`models/refunds.js`:** `canClaimDailyRefund(userId)` repuesta y MEJORADA: decide por día **ART**
  (helper `_artDateStr`), no por `toDateString()` del server (que en AWS corre en UTC y desfasaba
  3 h). Reclamado = existe claim con `periodKey daily:<ayer>` **o** un claim de hoy ART (cubre filas
  históricas sin periodKey). `nextClaim` = mañana 00:00 ART; `nextClaimAfterClaim` para que la PWA
  arranque el contador tras reclamar.
- **`notificationRulesService.js`:** seeds B1/B2 (push del diario 14:00 y 22:00) repuestos con copy
  de rangos (sin % fijo). Se siembran DESACTIVADOS (`_seedDisabledAudiences`) y hoy son inertes
  (DailyPlayerStats no portado) — no mandan nada solos.
- **PWA:** botón `#dailyRefundBtn` de vuelta en el recuadro sticky de reembolsos (verde, clase
  `.refund-btn.daily` repuesta en header.css), opción "📅 Reembolso Diario" en el modal unificado
  (`#unifiedDailyPct`), cards "Reembolso Diario" en infoModal y adServiceModal, copy del welcome;
  `refunds.js`: `updateRefundButton('daily')`, tooltip/%, modal con título/período de AYER,
  estado "ya reclamado" con contador hasta `nextClaim` del server (00:00 ART), badge y panel de
  rango muestran "X% diario · Y%" solo si difieren (con defaults iguales se ve "10%" como hoy).
  **`?v=52` en index.html + `CACHE_VERSION` v52** (HTML y JS cambian juntos — regla #97).
- **Panel:** card "Rangos de reembolso" reorganizada en 3 filas (una por rango) con "Sem/Mes %" y
  "Diario %"; `loadRefundTiers`/`saveRefundTiers` mandan/leen los 3 campos nuevos; card de
  reportes "📅 Diarios" sin el "(descontinuado)". `admin-sw.js` v25 → **v26**.
- **Trade-offs (documentados, no bugs):** diario + semanal + mensual SIGUEN sin descontarse entre
  sí (solape preexistente de #73: la misma pérdida puede reembolsarse 3 veces, hasta 30% en oro con
  los defaults). El status hace 4 consultas a JUGAYGANA (antes 3). Los reclamos `daily` históricos
  (pre 2026-07-28) siguen visibles en reportes.
- **Revisión adversarial (agente, plata/contrato/stale clients): 0 ALTA.** Corregido: (a) la
  audiencia push `refund-pending-daily` filtraba "ya reclamó" por `periodKey` SIN el prefijo
  `daily:` (nunca matcheaba → re-avisaría a quien ya cobró; hoy inerte) y comparaba username en
  lowercase contra el guardado tal cual → prefijo + regex anclado case-insensitive (la audiencia
  semanal tiene el mismo desfase `YYYY-Www` vs `weekly:YYYY-MM-DD` — PENDIENTE, inerte);
  (b) las reglas B1/B2 que ya existían en DB conservaban el copy "8%" (el seed no pisa existentes)
  → la migración las reescribe SOLO si siguen con el copy de fábrica viejo (siguen apagadas);
  (c) rama E11000 del claim devolvía `nextClaim:null` → ahora mañana 00:00 ART; (d) `dailyPercent`
  en 0 decía "tu pérdida es muy chica" → mensaje claro "no está activo para tu rango"; (e)
  `startCountdown` (PWA) comparaba el ISO del server contra `getArgentinaDate()` (fecha
  desplazada) → `new Date()` (afecta también semanal/mensual; idéntico para navegadores en ART).
  Riesgo inherente anotado, no nuevo: si `creditUserBalance` devuelve falso-fallo (HTML de
  Cloudflare) con el crédito hecho, el `deleteOne` libera el período y un reintento paga doble —
  el diario multiplica ×7 la exposición del semanal; mismo patrón que ya corre en producción.
- **Validado:** `node --check` OK en todo lo tocado (server.js, models/refunds.js,
  notificationRulesService.js, refunds.js, app.js, admin.js, ambos SW). Sin cambios de modelo (el
  enum `RefundClaim.type` siempre tuvo `daily` y el índice único ya existía). **Back necesita
  redeploy** (corre la migración de comandos). **PROBAR tras deploy:** abrir la PWA → recuadro de
  reembolsos con 3 botones (Diario/Semanal/Mensual) y badge de rango; reclamar el diario (acredita
  el % diario del rango sobre lo perdido ayer, y el segundo intento del día dice "Volvé mañana" con
  contador); panel → COMANDOS → Rangos: se ven y guardan los 3 "Diario %"; revisar COMANDOS que
  `/sys_welcome` y `/sys_deposit*` digan "DIARIO"; sección Reembolsos del panel con card Diarios.

## Sesión 2026-08-28

### 100. PANEL — mensajes de sistema INTERNOS (adminOnly) en VERDE con etiqueta "🔒 INTERNO"; automáticos que el cliente sí vio en NARANJA con 🤖
- **Réplica del repo hermano** `AUTOREEMBOLSOSjygactivo` (su WORKLOG #123, commit `77303c6`,
  patch `docs/replicas/2026-08-25-interno-verde-automatico-naranja.patch`). Aplicado con
  `git apply` limpio (sin conflictos: mismo código base).
- **Problema que resuelve:** en el chat del panel TODOS los mensajes `type:'system'` se veían
  iguales (naranja + 🔒), así que un agente no podía distinguir una nota interna ("Chat cerrado
  por…", alerta de bonus fallido, comprobante repetido) de un mensaje automático que el cliente
  SÍ recibió (confirmación de carga, `/sys_*`). El candado era engañoso.
- **Cambio (solo panel, cero backend):**
  - `admin.js` `createMessageElement`: si `message.adminOnly === true` → clase `internal` + badge
    `🔒 INTERNO — el cliente NO lo ve` y SIN ícono; si no → ícono `🤖` (naranja de siempre).
  - `admin.css`: `.icon-robot::before` + bloque `.message.system.internal` (verde, borde
    `#25d366`) y `.internal-badge`.
  - `admin-sw.js`: `CACHE_VERSION` v24 → **v25** (el panel sirve admin.js/css con cache del SW).
- **Prerrequisito verificado en este backend:** el GET de mensajes proyecta `adminOnly: 1`
  (`server.js` ~L5547) y `_emitAdminOnlyChatNote` (~L1350) guarda y emite por socket
  `adminOnly: true`, así que tanto el historial como las notas en vivo caen en la rama verde.
  Ambos caminos (carga inicial y socket) renderizan por `createMessageElement`.
- **Validado:** `node --check` OK en admin.js y admin-sw.js. Sin migraciones; el back no cambia,
  pero el deploy es necesario para que el panel tome el SW v25.
  **PROBAR tras deploy:** cerrar un chat → "Chat cerrado por…" en verde con etiqueta; hacer una
  carga → la confirmación al cliente en naranja con 🤖.

## Sesión 2026-08-13

### 99. REGISTRO — fin del `[object Object]` + `syncUserToPlatform` con lookup tri-estado y recuperación de "ya existe"
- **Síntoma reportado por el owner (con captura):** un usuario intentó registrarse
  (`VIPjuancito2020`) y la PWA mostró **"No se pudo crear el usuario en JUGAYGANA:
  [object Object]"**. El mensaje real quedaba oculto.
- **Causa del `[object Object]`:** `createPlatformUser` devolvía `error: data?.error`
  TAL CUAL, y JUGAYGANA a veces manda `error` como **objeto**, no string. En
  `server.js` se concatenaba (`'…: ' + jgResult.error`) → JS lo convierte a
  `[object Object]`. Mismo bug latente en los logs (template literals) y en
  `jugayganaPublisherSessions.js:325`, donde además terminaba **persistido** en
  `User.jugayganaSyncError` (el panel quedaba sin diagnóstico).
- **Causa de fondo (por qué falló ESE registro):** `syncUserToPlatform` chequeaba
  existencia con `getUserInfoByName`, el wrapper de 2 estados que **colapsa
  `error` y `not_found` en `null`**. Con JUGAYGANA intermitente (HTML/Cloudflare,
  timeout, sesión caída por el proxy en 402 — ver nota del proxy más abajo), un fallo
  de la búsqueda se leía como "no existe" → se disparaba `CREATEUSER` → la plataforma
  respondía "user already existing" → el registro moría con un error confuso.
  `depositToUser`/`withdrawFromUser` YA tenían la red de seguridad para ese caso
  (#patrón de re-lookup); `syncUserToPlatform` NO.
- **Fix 1 — `errToString()` + `safeJson()` (jugaygana.js, exportado):** normalizan a
  string cualquier forma de error (string, `{message}`, `{error}`, `{msg}`,
  `{description}`, objeto plano → JSON de ≤300 chars, array, `Error`, circular →
  fallback). `safeJson` nunca tira ni devuelve `undefined` (ojo: `JSON.stringify(undefined)`
  es `undefined` y un `.slice()` encima explota). **REGLA NUEVA: todo `.error` que
  devuelvan los clientes JUGAYGANA pasa por `errToString`.** Aplicado en
  `createPlatformUser` (+ loguea la respuesta CRUDA, que es lo único que permite
  diagnosticar un rechazo nuevo), en `jugayganaPublisherSessions.js` y como defensa en
  profundidad en los 2 endpoints de registro.
- **Fix 2 — `syncUserToPlatform` reescrito** con contrato explícito
  (`{success, alreadyExists?, jugayganaUserId, jugayganaUsername}` /
  `{success:false, error:<STRING>, code, transient}`):
  1. Lookup **tri-estado** (`lookupUserOrError`) en vez de `getUserInfoByName`.
  2. `found` → vincula. `error` → **igual intenta crear** (mejor-esfuerzo: es el camino
     que históricamente funcionaba; abortar ahí habría perdido registros válidos) pero
     recuerda el fallo en `lookupFailed`.
  3. Si `CREATEUSER` dice "already existing" (helper compartido `looksLikeAlreadyExists`)
     → **re-busca 3× cada 1,5 s y VINCULA** en vez de fallar.
  4. Clasificación del error final: `LOOKUP_UNAVAILABLE` / `EXISTS_UNCONFIRMED` /
     `PLATFORM_UNAVAILABLE` (todos `transient:true`) vs `CREATE_FAILED`
     (`transient:false` = rechazo real: nombre/contraseña que la plataforma no acepta).
- **Fix 3 — mensajes al cliente diferenciados** (`server.js` en `/api/auth/register` y
  `/api/auth/register-quick`): si `transient` → se muestra el texto ya redactado ("La
  plataforma no está respondiendo en este momento (…). Esperá 1-2 minutos y volvé a
  intentar."), sin el prefijo técnico ni culpar al nombre elegido. Si no, el prefijo de
  siempre + el motivo REAL de JUGAYGANA. Ambos loguean
  `[Register] JUGAYGANA rechazó a <user>: [<code>] <error>`.
- **Refactor menor prolijo:** `depositToUser` y `withdrawFromUser` tenían el bloque de
  normalización y la lista de substrings de "ya existe" **duplicados**; ahora usan
  `errToString` + `looksLikeAlreadyExists`. Comportamiento idéntico (verificado caso por
  caso: `already exist`/`already existing`/`duplicate`/`ya existe`).
- **Status HTTP:** se mantiene **400** en los 2 endpoints incluso para errores
  transitorios (503 sería más correcto, pero `register-quick` no tiene caller en este
  repo — lo consume una landing externa — y cambiarle el status es riesgo sin necesidad).
  El front de la PWA usa `response.ok` + `data.error`, así que el mensaje llega igual.
- **⚠️ Consecuencia de diseño a tener en cuenta (NO es nueva, ahora se dispara un poco
  más seguido):** si el username ya existe en JUGAYGANA, el registro **vincula** al
  usuario local con esa cuenta de plataforma preexistente (con su saldo y su contraseña
  vieja). Eso ya pasaba en el camino `found` desde siempre; el cambio sólo hace que el
  caso "la lookup dio falso negativo" se comporte igual que el caso normal, en vez de
  fallar. Si el owner quiere BLOQUEAR usernames ya existentes en la plataforma, es una
  decisión de producto aparte.
- **Nota de contexto (mismo día):** el owner reportó también "No hay sesión válida" en el
  panel al depositar. Eso **no es un bug del repo**: el proxy (`PROXY_URL`) agotó su
  ancho de banda y responde `HTTP 402 "Bandwidth limit reached"` a TODO el tráfico hacia
  JUGAYGANA, así que `ensureSession` falla en loop. Se arregla recargando/cambiando el
  proxy. ⚠️ `PROXY_URL` se lee al `require()` (antes del bootstrap SSM) → tiene que estar
  como **environment property de EB**, NO en SSM, o no toma efecto. En los mismos logs
  aparece `[hgcash-fanout] … 404` contra autoreembolsos.com (endpoint inexistente del
  lado de ellos; es fire-and-forget, no afecta vipcargas — kill switch
  `HGCASH_FANOUT_URL=off`).
- **Validado:** `node --check` OK en los 3 archivos tocados (jugaygana.js, server.js,
  jugayganaPublisherSessions.js). Helpers testeados en aislamiento con 13 formas de error
  + circulares + `undefined` → ningún caso devuelve `[object Object]`. Verificado que los
  6 callers de `syncUserToPlatform` en server.js siguen leyendo campos que el contrato
  mantiene (`success`, `alreadyExists`, `jugayganaUserId`, `jugayganaUsername`,
  `user?.user_id`, `error`). Sin migraciones. **Back necesita redeploy.**
  **PROBAR tras deploy:** registro normal nuevo, registro con un username que ya exista
  en JUGAYGANA (debe vincular y entrar, no error), y forzar un error de la plataforma
  para confirmar que NUNCA más aparece `[object Object]`. En los logs, buscar
  `CREATEUSER falló … | raw:` para ver qué respondió realmente JUGAYGANA en el caso de
  `VIPjuancito2020` si se repite.

## Sesión 2026-07-28

### 98. UI del home: REEMBOLSOS siempre visibles (fuera del menú colapsable) + tamaños emprolijados
- **Pedido del owner (con captura):** al tocar "Ocultar menú" se escondía TODO, incluidos los
  reembolsos ("lo que más se usa y más retiene"); y había recuadros muy grandes y otros muy
  chicos.
- **Reembolsos SIEMPRE visibles:** el recuadro (`.dash-refunds`, con badge de rango + botones
  semanal/mensual) se movió FUERA de `#homePanel`, a un wrapper nuevo `.dash-refunds-sticky >
  .dash-refunds-frame` (marco dorado propio, antes lo aportaba `.dash-top`), ubicado ANTES del
  panel — mismo patrón que el botón RETIRAR MI PREMIO. Con el menú oculto queda: reembolsos →
  barra del menú → retirar → chat. Cambio de HTML/CSS inline puro: TODOS los ids se conservan y
  `git diff` de public/js/ solo toca un comentario → NO hace falta bumpear `?v`/CACHE_VERSION
  (regla de #97: solo cuando cambian DOM y JS juntos).
- **Tamaños:** badge de rango pasó de botón full-width a PILL junto al título (fila
  `.dash-refunds-head`); botones semanal/mensual parejos a lo ancho (flex:1 en fila ancha);
  card USUARIO de columna angosta (84px) a fila horizontal compacta (flex:1); banners del bono
  100% compactados (padding/fonts) y centrados con `width:calc(100% - 16px); max-width:664px`
  (= ancho interno del resto). `#unifiedRefundBtn` ELIMINADO (markup muerto: display:none, cero
  referencias JS, su CSS apuntaba a `.header-center` que no existe).
- **⚠️ Trampa flexbox que cazó la revisión (agente):** `.chat-section` es flex column → un flex
  item con `margin: X auto` NO se estira (queda a fit-content, una pastilla de ~290px). Fix:
  `.dash-refunds-sticky` lleva `width:100%; box-sizing:border-box` además del max-width+auto.
  Si se agrega otro hijo directo a `.chat-section`, recordar esto.
- **Botón flotante "📱 Instalar App / Agregar a Inicio" subido:** estaba `position:fixed;
  bottom:20px` y TAPABA la barra de escribir mensaje (captura del owner). Ahora
  `bottom: calc(80px + safe-area)` → queda justo por encima del input (el estilo vive en el
  `<style>` que inyecta el JS inline de PWA en index.html).
- **Validado:** estructura de divs balanceada, IDs únicos, `node --check` OK (app.js — solo
  comentario). Agente revisor verificó: selectores JS todos por getElementById plano (ninguno
  dependía de la jerarquía vieja), colapso del panel intacto (BFC de overflow:hidden evita
  margen fantasma), media queries de responsive.css no pisan el layout nuevo, badge elipsiza
  bien a 320px. PROBAR tras deploy: abrir la PWA, ocultar el menú (los reembolsos y RETIRAR
  deben quedar), badge de rango y montos en el recuadro sticky, banner del bono 100%.

### 97. REEMBOLSOS POR RANGO (🥉🥈🥇, sin diario) + bono instalación → cupón 100% próxima carga
- **Pedido del owner:** (a) eliminar el reembolso DIARIO y dejar solo semanal y mensual, con un
  sistema de RANGOS según lo perdido en el mes: hasta $30.000 → bronce 3%, hasta $100.000 →
  plata 5%, más → oro 10%, siempre sobre NETWIN; (b) el bono por instalar la app deja de regalar
  $5.000 y pasa a desbloquear un **100% EXTRA en la próxima carga**, con visibilidad y botón
  "marcar usado" para el admin. Decisiones confirmadas por el owner: el % del rango aplica a
  AMBOS reembolsos; rango por mes calendario; el 100% lo acredita el AGENTE a mano; el cliente
  VE su rango en la PWA.
- **Rangos (backend):** `Config['refundTiers']` (editable panel→COMANDOS, solo admin general,
  `GET/POST /api/admin/refund-tiers` — reemplazan a refund-percents; `Config['refundPercents']`
  queda huérfana en DB). `getRefundTiers()` + `computeRefundTier()` (corte INCLUSIVO: $30.000
  exactos = bronce). **Qué mes define el rango:** mensual → el propio mes reembolsado; semanal →
  el mes del LUNES de la semana reembolsada (mes en curso a hoy, o el mes anterior COMPLETO si
  la semana arrancó allá). ⚠️ Decidir por el domingo era un bug que la revisión cazó: en la
  primera semana de cada mes el rango se calculaba con 1-2 días del mes nuevo y descartaba toda
  la pérdida del mes anterior (Oro caía a Bronce). `RefundClaim` guarda `tier`; los claims pasan
  `jugayganaUserId` a `creditUserBalance` (evita un lookup flaky). Guard nuevo
  `refundAmount <= 0` ANTES de reservar (con % 0 o pérdida ínfima se quemaba el período por $0).
  El patrón #96 (RefundClaim ANTES de acreditar) quedó intacto; el netwin del rango se consulta
  ANTES de reservar (fallo → abortar reintentable, sin reserva huérfana).
- **Diario eliminado:** `POST /api/refunds/claim/daily` = stub amigable (success:false +
  mensaje explicando los rangos) porque las PWAs cacheadas lo siguen llamando (lección #88);
  `GET /api/refunds/status` devuelve un `daily` inerte con el shape que el JS viejo espera +
  objeto `tier` nuevo (rango en vivo del mes, nextTier con `missing` = tope−pérdida+1, tabla de
  rangos). `canClaimDailyRefund` eliminada de models/refunds.js. Ticker fake sin daily/bono.
- **PWA:** botón diario ELIMINADO del dashboard; badge `#dashTierBadge` (TU RANGO: 🥇 ORO ·
  10%) + panel `#unifiedTierPanel` en el modal unificado (rango, pérdida del mes, cuánto falta
  para subir, tabla 🥉🥈🥇 y nota de que el mensual usa el rango del mes reembolsado); copys de
  infoModal/adServiceModal/beneficios/welcome actualizados. **`?v=51` en TODOS los script/link
  de index.html** (fix de raíz de la revisión: el SW SWR servía UNA carga de HTML nuevo + JS
  viejo → TypeError por el DOM del botón diario eliminado y toast falso "¡$5.000 acreditado!").
  REGLA NUEVA: al cambiar HTML y JS juntos, bumpear `?v` y CACHE_VERSION (v51) al mismo número.
- **Cupón 100% instalación:** el claim (mismos gates: standalone real, teléfono verificado,
  anti-multicuenta por token) ya NO llama a JUGAYGANA — la reserva atómica setea también
  `installBonus100Pending/GrantedAt` (sin plata → sin rollback). Campos nuevos en User
  (+`UsedAt/UsedBy`). Panel: banner VERDE en el chat (patrón fueguito) con "✓ Marcar usado" →
  `POST /api/admin/users/:id/install-bonus-100/apply` (depositorMiddleware, update atómico con
  guard). PWA: banner dorado "Reclamar mi 100%" → al reclamar, banner verde "BONO ACTIVO…
  avisale al cajero" (persiste hasta que el admin lo marca usado; se refresca al recargar).
  Sección del panel renombrada "Bono App (100%)" con stats cupón pendiente/usado y "Pagado
  legacy"; feed de reclamos excluye cupones (sin monto mostrable). Comando NUEVO
  `/sys_install_bonus_100`; `/sys_install_app` con copy nuevo.
- **Migración one-shot `migration_refund_tiers_install100_done`:** actualiza `/sys_welcome` y
  `/sys_deposit(_bonus)` por SUBSTRING (respeta ediciones del owner alrededor) y
  `/sys_install_app` solo-si-default; borra `/sys_install_bonus`; desactiva las reglas push
  `refund-pending-daily` (B1/B2) en DB. Seeds B1/B2 eliminados; copy de B3-B6 sin % fijos.
  ⚠️ Si el owner tenía editados esos comandos con textos viejos, la migración NO los toca:
  revisar COMANDOS tras el deploy (buscar menciones a "diario" o "$5.000").
- **Revisión con 2 agentes adversariales** (plata/races y contrato front-back/stale clients).
  Corregido: bug del rango semanal en cambio de mes (ALTA), ventana HTML nuevo + JS viejo
  (ALTA, fix `?v=51`), off-by-one de nextTier.missing, quema de período por $0, copia shallow
  de defaults, guards en el panel, CSS muerto, card "Diarios (descontinuado)".
- **Trade-offs aceptados (documentados, no bugs):** el claim semanal ahora depende de 2
  llamadas a JUGAYGANA (si falla la del rango → error reintentable; en el borde martes 23:59
  se puede perder la ventana); los reclamos daily históricos siguen visibles en ticker/reportes;
  el banner verde del cliente no se limpia por socket al marcarlo usado (solo al recargar);
  semanal y mensual siguen SIN descontarse entre sí (solape preexistente de #73); usuarios que
  ya cobraron los $5.000 legacy NO pueden reclamar el cupón (installBonusClaimed ya en true).
- **Validado:** `node --check` OK en todo lo tocado (server.js, jugaygana.js, models/refunds.js,
  User.js, RefundClaim.js, notificationRulesService.js, refunds.js, app.js, installbonus.js,
  roulette.js, SW, admin.js). Back necesita redeploy (corre la migración). **PROBAR tras
  deploy:** status de reembolsos (badge de rango + panel), reclamo semanal (lunes/martes) y
  mensual con el % del rango correcto, claim diario desde una PWA vieja (mensaje amigable),
  reclamo del bono de instalación (debe dar cupón, NO $5.000), banner verde en el chat del
  panel + "Marcar usado", editor de rangos en COMANDOS (solo admin general), y revisar
  COMANDOS por textos viejos con "diario"/"$5.000".

## Sesión 2026-07-09

### 96. SEGURIDAD — 2 races de doble-cobro cerrados con reserva atómica ANTES de acreditar (fueguito + reembolsos)
- **Contexto:** auditoría de seguridad completa del repo (4 frentes: auth/roles, plata, inyección,
  secrets). De los hallazgos, el owner pidió corregir AHORA los 2 races de plata explotables; el
  resto queda anotado para tandas siguientes. **Los detalles del resto NO se documentan acá a
  propósito** (el repo es público en GitHub — no se publica el mapa de ataque de algo sin arreglar).
- **Fueguito `POST /api/fire/claim-reward` (server.js) — race de doble/N-cobro por el cliente:** el
  handler acreditaba el premio (`makeBonus`, con un `await` largo) y RECIÉN DESPUÉS ponía
  `pendingCashReward` en 0. N requests concurrentes del mismo cliente leían todos el flag >0 y
  cobraban el premio (hasta $200.000) N veces (TOCTOU). **Fix:** reserva atómica —
  `FireStreak.findOneAndUpdate({userId, pendingCashReward:{$gt:0}}, {$set:{...en 0}}, {new:false})`
  ANTES de acreditar. Solo un request "gana" el doc con el monto; los demás reciben null → abortan.
  Si `makeBonus` falla, se RESTAURA el premio (guard `pendingCashReward:0` para no pisar uno nuevo)
  y el cliente puede reintentar. `totalClaimed` pasó a `$inc` atómico. Mismo patrón que ya usaban
  la ruleta y el bono de instalación (que estaban bien).
- **Reembolsos `POST /api/refunds/claim/{daily|weekly|monthly}` (server.js) — doble pago si el lock
  Redis cae en multi-instancia:** el orden era acreditar (`creditUserBalance`) y DESPUÉS crear el
  `RefundClaim` con el `periodKey` único → el índice único solo evitaba la fila duplicada, no el
  doble pago (dos instancias con el lock Redis degradado acreditaban ambas y la segunda solo fallaba
  al escribir la fila, con la plata ya duplicada). **Fix:** invertido el orden en los 3 — se CREA el
  `RefundClaim` PRIMERO (el índice único `userId+type+periodKey` es ahora el candado atómico real);
  si choca (E11000) → se aborta SIN acreditar; recién si la reserva ganó se acredita; si el crédito
  falla se borra la reserva (`deleteOne`) para permitir reintentar; el `transactionId` se persiste
  con un update posterior. El `acquireRefundLock` (Redis+fallback memoria) queda como defensa en
  profundidad (evita el trabajo duplicado del cálculo), pero ya NO es la única barrera de plata.
- **Validado:** `node --check` OK (server.js). Sin migraciones (el índice único ya existía —
  `RefundClaim.js:88`). Back necesita redeploy. PROBAR tras deploy: reclamar un reembolso normal
  (debe seguir funcionando) y una recompensa de fueguito; el doble-reclamo concurrente ahora paga
  una sola vez.

### 95. Lectura integral del repo + docs vivos (ARCHITECTURE/CLAUDE/WORKLOG) + limpieza de código muerto
- **Pedido del owner:** leer TODO el repo de punta a punta para tener contexto completo, y que
  `docs/ARCHITECTURE.md` y `CLAUDE.md` se mantengan actualizados junto con `WORKLOG.md` a medida
  que se trabaja — así una sesión nueva en Tails arranca sabiendo todo sin re-analizar el repo.
- **Lectura integral hecha (2026-07-09):** server.js completo (15.7k líneas), los 4 clientes
  JUGAYGANA, config/database.js, los 28 modelos, models/refunds.js legacy, y (vía agentes
  lectores) la PWA completa, el panel admin completo y todo src/ (servicios/rutas/middlewares/
  utils/scripts). Todo lo aprendido quedó volcado en `docs/ARCHITECTURE.md`.
- **`docs/ARCHITECTURE.md` REESCRITO** (versión 2026-07-09): líneas corregidas (authMiddleware
  ~L2477, login ~L3341, Socket.IO ~L7325 — el doc viejo apuntaba a posiciones de hace meses),
  y secciones nuevas: tabla de los 4 clientes JUGAYGANA (con el gotcha de que
  jugaygana-movements.js NO multiplica ×100), flujo completo de auto-carga hgcash y de pagos
  deductAtPay, mapa del front (PWA VIP.* + panel), tabla de motores/crons con su estado
  (encuesta/inactividad/estrategia apagados) e idempotencia por índices únicos, y ~20 trampas.
- **`CLAUDE.md` actualizado:** la REGLA PERMANENTE ahora cubre los 3 docs vivos (WORKLOG +
  ARCHITECTURE + CLAUDE), datos corregidos (server.js ~15.7k líneas, líneas reales) y gotchas
  de primer nivel nuevos (4 clientes JUGAYGANA, bonos apagados por flags, multi-instancia,
  front frágil por onclick/USERS_LIST_FIELDS).
- **LIMPIEZA de código muerto (verificado por grep antes de borrar cada cosa):**
  - **Sección "Base de Datos" del panel ELIMINADA por completo**: era inalcanzable — no existía
    nav-item `data-section="database"` ni `<section id="databaseSection">` en el HTML (quedó
    huérfana desde #79). Borrado: branch en switchSection, `loadDatabaseUsers`,
    `renderDatabaseUsers`, `verifyDatabaseAccessFromModal`, `showDatabasePasswordModal`,
    `dbAccessGranted/dbStoredPassword` (admin.js), el modal `databasePasswordModal`
    (index.html) y en el BACKEND los endpoints `POST /api/admin/database/verify` y
    `POST /api/admin/database/users` (dumpeaba TODA la base sin paginar) + dbPasswordMiddleware
    + el chequeo fatal de `DB_PASSWORD` (la env queda sin uso; se puede sacar de SSM cuando se
    quiera). ⚠️ La nota de #93 que decía que la sección Base de Datos "usaba" ese endpoint era
    incorrecta: la sección ya era inalcanzable. `getRoleLabel` y `escapeCsvField` se CONSERVAN
    (los usan la tabla de usuarios y el export CSV vivo). Rollback: `git revert`.
  - **`_suspiciousOpenUser` (admin.js)**: eliminada la rama que llamaba a `openChatByUsername`,
    función que nunca existió (siempre caía al fallback). Comportamiento idéntico.
  - **FIX ruleta (roulette.js)**: tras ganar llamaba a `VIP.auth.refreshBalance`, que tampoco
    existió nunca → el saldo del header NO se refrescaba al ganar. Ahora llama a
    `VIP.ui.syncBalance()` (el mismo patrón que usan installbonus y withdraw).
  - **`window.setPasswordChangePending` fantasma**: eliminados los 2 llamados guardados
    (ui.js y auth.js) — la línea anterior ya seteaba `VIP.state.passwordChangePending` directo.
  - **NO borrado a propósito**: `_communityRecommendCard` (roulette.js) — es una feature pedida
    por el owner que nunca se conectó (lee `VIP.state.communityLink*` que nadie setea); quedó
    documentada en ARCHITECTURE §9 como mejora pendiente (reconectarla desde `loadCommunity()`),
    igual que `checkUsernameAvailability` en la PWA.
- **Validado:** `node --check` OK (server.js, admin.js, roulette.js, ui.js, auth.js). Grep: 0
  referencias vivas a lo eliminado (solo comentarios-lápida). Back necesita redeploy (endpoints
  eliminados); panel y PWA se actualizan al recargar (SW stale-while-revalidate para /js/).
  PROBAR tras deploy: panel Cuentas sospechosas → botón "Ver chat" (debe llevar a Usuarios con
  toast), y en la PWA ganar la ruleta debería refrescar el saldo del header.

## Sesión 2026-07-08

### 94. Fan-out del webhook hgcash → autoreembolsos.com (proyecto hermano, misma cuenta hgcash)
- **Pedido del owner:** hgcash permite UNA sola URL de webhook por cuenta; vipcargas la recibe.
  Reenviar cada webhook VÁLIDO a autoreembolsos.com (comparte la cuenta hgcash; cada proyecto
  matchea sus propios comprobantes → no hay doble carga). SIN tocar el procesamiento actual ni
  la URL configurada en hgcash.
- **Implementación (`_fanoutHgcashWebhook` en server.js, junto al webhook):**
  - Se dispara DESPUÉS de validar la firma (solo webhooks auténticos) y ANTES de los filtros
    locales → el destino recibe TODO (movimientos entrantes Y estados de pago TRANSACTION_REQUEST,
    que también necesita para sus propios cash-outs).
  - Reenvía el **body CRUDO** (`req.rawBody`, bytes exactos) + la firma original
    `X-HG-Webhook-Signature` → autoreembolsos valida el mismo HMAC con el secret compartido
    (⚠️ debe tener el MISMO `HGCASH_WEBHOOK_SECRET` configurado). Header `X-Forwarded-By: vipcargas`.
  - **Fire-and-forget** (sin await): jamás demora la respuesta 200 a hgcash ni afecta el
    procesamiento local. Timeout 8s + 1 reintento a los 15s; después desiste con log
    `[hgcash-fanout]`. `maxRedirects:0` a propósito (un redirect www↔apex rompería el POST y
    debe quedar visible en logs, no silenciado).
  - **URL configurable** por env/SSM `HGCASH_FANOUT_URL` (lectura lazy por el bootstrap SSM);
    default `https://www.autoreembolsos.com/api/hgcash/webhook` (confirmado por el owner).
    **Kill switch sin deploy:** setear `HGCASH_FANOUT_URL=off`.
- **OJO (lado autoreembolsos, no nuestro):** si autoreembolsos.com está detrás de Cloudflare,
  puede bloquear el POST server-to-server — mismo problema que tuvo vipcargas con su propio
  webhook (#66): necesitaría regla WAF "Skip" para su ruta /api/hgcash/webhook. Si en los logs
  aparece `[hgcash-fanout] ... 403` es eso.
- **Validado:** `node --check` OK (server.js). Back necesita redeploy. PROBAR: tras una carga real,
  buscar `[hgcash-fanout]` en los logs (ausencia de warns = entregas OK) y verificar que el
  movimiento apareció en autoreembolsos.

### 93. PERFORMANCE — Listados de usuarios: proyección campo por campo + 3 endpoints muertos eliminados
- **Hallazgo clave (mejor de lo esperado):** la sección Usuarios del panel YA estaba paginada
  (`GET /api/admin/users?page=…`, 20 por página, búsqueda server-side) — no hacía falta el
  refactor grande de paginación. Lo que quedaba: docs completos viajando al pedo y 3 endpoints
  muertos que dumpeaban la base entera.
- **Proyección verificada CAMPO POR CAMPO contra el panel:**
  - `GET /api/admin/users` (paginado, el que usa la sección Usuarios): `select('-password')`
    arrastraba fcmTokens/tagHistory/withdrawalAccount/acquisitionUtm/adminNotes de cada fila →
    ahora `USERS_LIST_FIELDS` (17 campos, enumerados leyendo `renderUsers` + `notifUsageCell` +
    los onclick de la tabla en admin.js). El detalle completo lo sigue trayendo
    `GET /api/users/:userId` (viewUser/loadUserInfo) — intacto. ⚠️ Columna nueva en la tabla del
    panel ⇒ sumar el campo al select.
  - `POST /api/admin/database/users` (sección Base de Datos): trae TODA la base (sin paginar) pero
    ahora solo las 8 columnas que `renderDatabaseUsers` muestra (username email phone role balance
    isActive lastLogin createdAt) — el payload baja ~20-50×.
- **ELIMINADOS 3 endpoints muertos** (0 callers, verificado en admin.js + ambos index.html con JS
  inline + public/js + scripts): `GET /api/users` (dump completo de la base con doc entero),
  `GET /api/admin/database` (ídem) y `POST /api/admin/database/export/csv` (botón borrado en #79).
  El export vivo (`GET /api/admin/users/export/csv`, ya proyectado) y los POST de database
  (verify/users) quedan. Rollback: `git revert`.
- **Validado:** `node --check` OK (server.js). Solo queda 1 `User.find()` sin filtro en el repo:
  el export CSV vivo (proyectado a 5 campos, es su función). PROBAR tras deploy: sección Usuarios
  (tabla completa con etiquetas, plan de notis, botones SMS/bloquear/clave), modal "Ver detalle",
  sección Base de Datos, export CSV de usuarios.

### 92. PERFORMANCE — Login/registro case-insensitive por índice (usernameLower) con red de seguridad
- **Problema:** TODAS las búsquedas de usuario case-insensitive usaban regex `^...$/i`, que NO puede
  usar el índice de `username` → COLLSCAN de la colección entera en cada login, cada chequeo de
  "usuario disponible" y cada verificación de unicidad al crear cuentas (10 lugares). Crece linealmente
  con la base; pega peor justo en ráfagas de registro por pauta.
- **Diseño (a prueba de dejar gente afuera):**
  - Nuevo campo **`usernameLower`** en User (copia en minúsculas, indexada). Lo mantiene un hook
    `pre('save')` (cubre TODAS las altas; verificado por grep que no hay renames de username por
    updateOne/findOneAndUpdate).
  - **Backfill en CADA arranque** (no one-shot): `updateMany({usernameLower:null},
    [{$set:{usernameLower:{$toLower:'$username'}}}])` — idempotente, barato cuando no hay nada que
    rellenar, y repara usuarios creados por instancias con código viejo durante un rolling deploy.
    Solo si terminó OK se habilita el modo rápido puro (`_usernameLowerReady`).
  - Helper único **`findUserByUsernameCI(username, {select,lean,critical})`**: busca por
    `usernameLower` (indexado); si no encuentra Y (`!_usernameLowerReady` O `critical`), cae al
    regex histórico (COLLSCAN) y si lo encuentra AUTO-REPARA el campo (fire-and-forget).
  - **El LOGIN usa `critical:true`** → fallback lento disponible SIEMPRE: es imposible que alguien
    quede afuera de su cuenta por este cambio (peor caso = comportamiento de hoy). El costo del
    fallback solo se paga con usernames inexistentes (tipeos), y el login está rate-limiteado.
- **Migrados los 10 call sites:** login (3316), check-username (2582), register (2913),
  register-quick (3150), verify-phone/registro con username (4184), admin create user (5103 y
  13242), influencer create (9820), asignar cuenta de campaña (10176), simulación ruleta (13804).
  Grep: 0 regex de username fuera del helper.
- **Validado:** `node --check` OK (server.js, User.js). Mongoose 8 (soporta pipeline updates).
  Back necesita redeploy (crea el índice + corre el backfill). PROBAR tras deploy: login con
  mayúsculas/minúsculas mezcladas, registro de usuario nuevo, "usuario ya existe" al intentar
  duplicado con otra capitalización.

### 91. PERFORMANCE — Batch B (subset seguro): endpoints muertos peligrosos + cache de campañas + render del panel
- **Contexto:** producción con gente activa (JUGAYGANA/backupviejo quedó como el repo vivo; Spingama
  NUNCA se deployó → cero problema de datos). Del Batch B se aplicó SOLO lo que no toca flujos de
  plata (nada de pagos, CBU, login ni depósitos). Cada cambio verificado a mano contra sus callers.
- **ELIMINADOS 3 endpoints muertos peligrosos** (server.js): `GET /api/admin/chats/:status`,
  `GET /api/admin/all-chats` y `GET /api/admin/chats/category/:category`. Verificado por grep:
  0 callers en panel/cliente/scripts (el panel usa `/api/admin/conversations`, aggregation con
  limit 100). Eran bombas de memoria: all-chats cargaba TODA la colección de mensajes + usuarios a
  RAM por request (con un token de admin bastaba para tumbar la instancia). Los POST de
  close/reopen/assign/category quedan intactos. Rollback: `git revert`.
- **Cache 30s de campañas activas para el vanity por slug** (`_getActiveCampaignsCached`): el
  branch de slug de `GET /:code` corre en CADA page-view SPA de un segmento (/register, /chat…) y
  traía TODAS las campañas activas de la DB por request. El matching por CODE exacto NO usa el
  cache (sigue directo a la DB, indexado) → una campaña nueva funciona por code al instante y por
  slug a los ≤30s.
- **Panel — render de la lista de chats:** (a) **delegación de eventos**: un solo listener en el
  contenedor (antes se re-adjuntaba un listener POR ITEM en cada render); (b) **coalescing por
  frame** (`requestAnimationFrame`): antes cada evento de socket (chat_updated/new_message/
  messages_read) disparaba un rebuild COMPLETO de la lista — en horas pico eran ~100 rebuilds/min.
  Ahora N eventos en el mismo frame = 1 render. El estado se actualiza igual al instante; con
  pestaña oculta el navegador pausa rAF y pinta al volver. Verificado: ningún caller lee el DOM
  inmediatamente después de renderConversations(); los otros forEach de `.conversation-item`
  (selectConversation/cerrar chat) solo togglean clases.
- **NO tocado a propósito (riesgo/plata):** `_pollPayingPayouts` sigue secuencial (toca PAGOS;
  con hgcash flaky, paralelizar es riesgo sin urgencia); cache de `getConfig` (multi-instancia:
  un cambio de CBU tardaría el TTL en verse en otras instancias — plata); login por regex
  (COLLSCAN pero tocarlo arriesga logins); paginación de /api/users (toca contrato con el front);
  mongoSanitize/xss por ruta; defer de scripts del panel (colisión de nombres); drop de índices
  redundantes (requiere explain() en Atlas).
- **Validado:** `node --check` OK (server.js, admin.js). Back necesita redeploy; panel, recargar.
  PROBAR tras deploy: links de pauta (por code y por slug), y en el panel: click en conversaciones,
  buscador, badge de no leídos, cambio de pestañas.

### 90. PERFORMANCE — Batch A: optimización general de riesgo bajo (auditoría con 3 agentes)
- **Pedido del owner:** optimización general de rendimiento/velocidad SIN romper nada. Se auditó
  todo (queries Mongo, runtime Node/Express, frontend PWA+panel) con 3 agentes de solo-lectura y
  se verificó cada hallazgo a mano. Se aplicó el batch de riesgo cero/bajo; lo de riesgo medio
  queda anotado abajo (Batch B).
- **Backend (server.js):**
  - **Cache en memoria de assets con handler propio** (`readFileCached` + `_indexHtmlBase` +
    `_adminHtmlRendered`): antes CADA page-view hacía `fs.readFileSync` de index.html (242KB, + 3
    regex-replace sobre todo el string) y cada apertura del panel leía admin.js (~600KB) — I/O
    síncrona que bloqueaba el event loop. Ahora se lee 1 vez por proceso (los archivos solo cambian
    con redeploy); del index se precomputa pixel/base-url y por request solo se reemplaza el
    campaignCode. No cachea errores (null) → reintenta.
  - **authMiddleware con `.select()`** (`AUTH_USER_FIELDS`): corría en cada request autenticado
    hidratando el doc User COMPLETO (fcmTokens/tagHistory/etc.) para leer 8 campos. Ahora trae solo
    esos. El self-heal de admins pasó de `user.save()` a `updateOne` puntual.
    ⚠️ Si un chequeo futuro necesita otro campo del user: agregarlo al select.
  - **`_maybeSendPushFallback` con select+lean** (por mensaje de chat con fallback push; verificado
    que `sendPushIfOffline` solo usa `_id/id/username/fcmToken/fcmTokens` y limpia por updateOne).
  - **FIX fuga `connectedAdmins`:** authenticate mete admin/depositor/withdrawer/comunidad al Map,
    pero disconnect solo limpiaba `role==='admin'` → sockets muertos de los otros roles quedaban
    para siempre (fuga + emits a sockets desconectados en broadcastStats) y encima se notificaba
    `user_disconnected` como si fueran clientes. Ahora disconnect usa la misma lista de roles.
  - **CSP precomputada** (`CSP_HEADER_VALUE`): antes se armaba el array + join en CADA request.
- **Índices nuevos en User** (src/models/User.js): `{'fcmTokens.token':1}` (multikey — reclamo del
  bono instalación, fraud-check multicuenta y logout hacían COLLSCAN) y `{role:1, lastLogin:1}`
  (audiencias de recuperación/inactividad + cron de reglas cada 5 min). Mongoose los crea al
  deployar (autoIndex).
- **Logs por-request apagados tras flag** (`_dlog`, prender con `FCM_DEBUG_LOGS=1`):
  `notificationRoutes.js` tenía ~5 `console.log` por CADA registro de token FCM (cada carga de la
  PWA) y 2-3 por CADA request del panel (requireAdmin). Los `console.error` quedan.
- **PWA cliente:**
  - **Poll de mensajes = solo respaldo** (`socket.js`): antes cada usuario online pegaba
    `GET /api/messages` cada 30s AUNQUE el socket entregara todo en tiempo real (~120 req/h por
    usuario). Ahora el tick se saltea si el socket está conectado+autenticado (flag
    `VIP.state.socketAuthed`); si el socket cae, el poll de 30s sigue igual. El catch-up al
    reconectar ya existía (`loadMessages(true)` en authenticated/reconnect).
  - **Service worker v50 — stale-while-revalidate para `/js/` y `/css/`**: antes cache-first PURO
    sin revalidación → un deploy no llegaba a usuarios recurrentes hasta bumpear CACHE_VERSION a
    mano (causa raíz de los bugs "fantasma" #88/#89). Ahora responde del caché (rápido) y revalida
    en background → el deploy llega en la SIGUIENTE carga. **Ya no hace falta bumpear versión por
    cambios en js/css** (sí para cambios de estrategia del SW o purga forzada). Logs por-fetch del
    SW tras flag `SW_DEBUG` (const en el archivo).
- **Panel admin:** reconciliación de conversaciones 60s → 180s + skip con pestaña oculta (fetch
  grande + re-render completo; el socket cubre el tiempo real, esto es solo red de seguridad).
- **NO tocado — Batch B pendiente (riesgo medio, consultar):** `/api/admin/all-chats` y chats por
  status/categoría traen TODOS los mensajes a memoria (reescribir con aggregation como
  `/api/conversations`); paginación de `GET /api/users` (trae toda la colección; toca el front);
  cache TTL en `getConfig` (⚠️ multi-instancia: un cambio de CBU tardaría el TTL en verse en las
  otras instancias — decidir con el owner); login por regex case-insensitive no usa el índice de
  username (COLLSCAN por login; requiere collation o usernameLower); ruta vanity `/:code` hace
  `Campaign.find` de todas las campañas activas por page-view SPA (cachear con TTL corto);
  `_pollPayingPayouts` hace hasta 25 llamadas hgcash SECUENCIALES por tick (paralelizar);
  acotar mongoSanitize/xss a `/api/` (coordinar con seguridad); `defer` en scripts del head del
  panel (colisión de nombres a resolver); event delegation + coalescing en `renderConversations`
  (re-render total + N listeners por evento de socket); índices single-field redundantes en
  Message/User/Transaction (requiere `explain()` + drop en Atlas).
- **Verificado como YA-BIEN por la auditoría (no tocar):** compression() activo, timeouts en TODAS
  las llamadas externas (axios), FCM en lotes de 500 con logging por-lote, broadcastStats cacheado
  60s, Socket.IO sin broadcasts globales (todo a rooms), rate-limit Maps con cleanup, admin-sw.js
  ya network-first para admin.js/css, roulette.js con guarda de visibilidad (patrón modelo).
- **Validado:** `node --check` OK (server.js, User.js, notificationRoutes.js, socket.js,
  firebase-messaging-sw.js, admin.js). Back necesita redeploy (activa caches + crea índices);
  cliente recibe el SW v50 en la próxima recarga.

### 89. FIX bonos-fantasma 50%/100%: eliminados TODOS los caminos que seguían dando/prometiendo 50-100%
- **Síntoma (owner):** pidió eliminar los bonos automáticos del 50%/100% (bajados a 15/20/30%), pero
  a usuarios les SEGUÍAN apareciendo ofertas de 50/100% (y al aparecerles hay que respetarlas).
  Mismo fix que en el repo nuevo (VIPCARGASANTINO #99), pero auditado y aplicado ACÁ desde cero
  (pedido explícito del owner: no asumir que los dos repos están iguales).
- **Causa raíz (barrido completo de ESTE repo con 3 agentes):** los kill switches de #71
  (BONUS_STRATEGY_DISABLED / INACTIVIDAD_DISABLED / CHARGE_BONUSES_DISABLED) apagan la CREACIÓN en
  esos 3 motores, pero quedaron 5 fugas:
  1. **`_getActivePromoBonus` devolvía el `percent` CRUDO de Mongo sin tope** → cualquier PromoBonus
     viejo activo con 50/100 (vigencia hasta 720h) se seguía mostrando al usuario (banner
     `promobonus.js`) y al agente (banner del chat), que lo aplicaba a mano en la carga.
  2. **Plantillas push `bono_50`/`bono_100`** hardcodeadas en `notificationRoutes.js` + worker
     `_runDueSchedules` cada 60s → un `ScheduledNotif` daily/weekly viejo re-mandaba "¡Bono del
     100%!" para siempre.
  3. **Motor de encuesta**: `ENCUESTA_PLAN_DEFAULTS.bonoPercents [50,100]`, validación hasta 500%,
     `insertMany` sin cap. Hoy semi-apagado por `bDays=[]` (encuestaService), pero latente: revertir
     UNA línea revivía el 50/100. El panel además pre-rellenaba `50,100` si la config venía vacía →
     guardar sin tocar el campo RE-SEMBRABA los 50/100.
  4. **Copy hardcodeado en la PWA** (`index.html`): "Bonos del 50% y 100% en tus cargas" (infoModal
     1386 + adServiceModal 1440) y "Día 15: 100% en próxima carga" (menú estático del fueguito 1333
     — hito que YA NI EXISTE, los defaults son 10/20/30 cash).
  5. **Panel**: opciones "Bono 50%/100%" en programadas + input % de estrategia hasta 1000.
- **Fix aplicado (misma decisión owner que el repo nuevo: tope 30% solo en lo AUTOMÁTICO; los
  botones manuales +50/+100 del modal de depósito QUEDAN — herramienta del agente):**
  - `_getActivePromoBonus` (server.js): **cap de lectura `percent>30 → 30`** — cubre
    `/api/promo-bonus/mine` y `/api/admin/promo-bonus`. Basura vieja en DB nunca más se ve >30%.
  - **Migración one-shot `migration_kill_bonus_50_100_done`** (server.js, tras las existentes):
    vence PromoBonus activos `percent>30` + desactiva ScheduledNotif tipo bono_50/bono_100. El flag
    solo se setea si TODO salió bien (si falla, reintenta al próximo arranque).
  - **Plantillas**: bono_50/bono_100 ELIMINADAS de `NOTIF_TEMPLATE_DEFAULTS`, `NOTIF_TYPE_CATEGORY`
    y de los enums de `NotifTemplate`/`ScheduledNotif`. **Guard en `_runStrategyLaunch`** (tipo
    desconocido → error, NUNCA envía; sin esto un tipo sin categoría caía en la rama "sin tope" del
    reembolso y se mandaba a todo el plan) + `_runDueSchedules` auto-desactiva schedules de tipos
    eliminados (doble cinturón además de la migración).
  - **Encuesta**: defaults `[50,100]→[15,30]` (server.js + encuestaService), validación
    `_encNum(p,15,1,30)` (antes 1..500), cap `Math.min(30,…)` en el slot y en el `insertMany`.
  - **Panel**: sin opciones bono 50/100 en programadas; `TYPE_LABELS` los conserva como
    "(ELIMINADO)" para schedules viejos; pre-relleno encuesta `50,100→15,30`; input % estrategia
    max 1000→30 (el modelo ya capeaba a 30); comentario stale "50%->100%" corregido.
  - **PWA**: copy → "Bonos de hasta el 30%…" (index.html 1386/1440), línea "Día 15: 100%" BORRADA
    (hito inexistente), `CACHE_VERSION` v48→v49 (purga cachés viejos, patrón #88).
- **NO tocado (a propósito):** botones +50%/+100% del modal de depósito (manual, decisión owner);
  `/sys_recover_100` ("recuperá el 100% de lo que perdiste") — es texto de RECUPERACIÓN/Comunidad
  editable por COMANDOS, no bono de carga (si molesta, se edita desde el panel); ruleta (premios
  cash fijos, sin %); fueguito (ya en 30%, defaults 10/20/30 cash); `autoEditBonusPercent`
  (config manual del admin, max 1000 — lo setea el admin a mano).
- **Validado:** `node --check` OK (server.js, encuestaService, notificationRoutes, NotifTemplate,
  ScheduledNotif, admin.js, firebase-messaging-sw.js). Grep: 0 referencias vivas a bono_50/100
  fuera de comentarios/migración/label legacy; 0 "[50, 100]" ni "50% y 100%". Las rutas de
  plantillas/lanzamiento rechazan los tipos eliminados (validan contra NOTIF_TEMPLATE_TYPES).
  **Back necesita redeploy** para que corra la migración y aplique el cap de lectura.

## Sesión 2026-07-02

### 88. FIX "bienvenida-fantasma": mensaje de bienvenida viejo apareciendo como enviado por el cliente
- **Síntoma (owner):** tras cambiar los % de reembolso y editar `/sys_welcome`, la bienvenida a veces sale bien (por "Sistema", con % nuevos) pero en OTROS casos aparece como enviada por el PROPIO CLIENTE y con el texto/porcentajes VIEJOS.
- **Causa raíz:** el server actual crea la bienvenida como Sistema (`/api/messages/welcome`, con `renderSystemCommand('/sys_welcome')`). Pero **versiones VIEJAS cacheadas de la PWA** (service worker) todavía corren el código anterior, que mandaba la bienvenida vía `/api/messages/send` con el token del cliente → se registraba con `senderRole:'user'` y con el TEXTO HARDCODEADO viejo (20/10/5). El código actual del cliente (`ui.js` → `/api/messages/welcome`) está limpio; el problema son los dispositivos con caché vieja.
- **Fix (2 capas):**
  - **Servidor (inmediato, cubre a TODOS incluidos los cacheados):** guard `_isStaleClientWelcome(content)` en `/api/messages/send` (HTTP) y `send_message` (socket): si un usuario (`role==='user'`) manda un mensaje que ES la bienvenida (matchea "Bienvenido a la Sala de Juegos" + "Beneficios exclusivos"/"Reembolso DIARIO/SEMANAL/MENSUAL"), se descarta silenciosamente (no se guarda ni emite; HTTP devuelve `{success:true, ignored:true}`). Marcadores muy específicos → no toca mensajes reales.
  - **Service worker:** `CACHE_VERSION` v47 → v48 para que los clientes viejos actualicen a `ui.js` limpio (que ya usa `/api/messages/welcome`).
- **NO tocado (latente, no era la causa):** los textos de bienvenida HARDCODEADOS con % viejos en `server.js:4930` (fallback de `/api/messages/welcome`) y en el seed `/sys_welcome` (`$setOnInsert`) — son dormidos porque `/sys_welcome` está editado; solo reaparecerían si se borra el comando. Se puede limpiar si se quiere.
- **Validado:** `node --check` OK (server.js). `socket.role` confirmado seteado (L7389). Sin migraciones. Back redeploy; el efecto del SW se ve cuando los clientes recargan la PWA.

## Sesión 2026-06-30

### 87. Auto-carga hgcash/Urbana: NO cargar transferencias menores al mínimo ($2000)
- **Pedido del owner:** el casino tiene mínimo de carga $2000, pero la auto-carga acreditaba transferencias menores. Quiere que si el monto es < $2000 NO se cargue automático; que el comprobante igual se verifique y, si está correcto, se avise que está OK pero NO se cargó por estar bajo el mínimo, para que el agente le pida la diferencia al cliente.
- **Fix:** en `hgcashAutoCarga` (server.js), después del modo sombra y ANTES de cargar, si `movement.amount < minChargeARS` → NO carga: deja el movimiento y el comprobante en `needs_review` (estados ya existentes, sin enums nuevos) y emite aviso admin-only: "✅ Comprobante CORRECTO (…) — PERO el monto es menor al mínimo ($2.000). NO se cargó automático. 👉 Pedile al cliente que envíe la diferencia y cargá la suma a mano". El movimiento en `needs_review` lo consume la carga manual posterior (`hgcashConsumeOnManualDeposit` ya maneja `needs_review`) → no se pierde plata ni queda colgado.
- **Mínimo configurable:** nuevo `minChargeARS: 2000` en `HGCASH_DEFAULTS` (lo lee `getHgcashConfig`, default 2000 aunque no esté en la config guardada). Editable por DB si algún día cambia el mínimo; no se expuso campo en el panel (se puede agregar si lo piden).
- **Alcance:** solo afecta la AUTO-CARGA (modo auto). En modo sombra/manual no cambia nada (el agente decide). La verificación del comprobante (OCR) sigue igual.
- **Validado:** `node --check` OK (server.js). Sin migraciones. Back necesita redeploy.

### 86. FIX comprobantes: falso "YA UTILIZADO" por leer el CUIT como N° de operación
- **Síntoma (reportado por el owner, varias veces):** comprobantes NUEVOS y verificados salían como "duplicado", y a veces decían "COMPROBANTE YA UTILIZADO POR: @VIPpocha7" atribuyéndolo a un usuario que NO lo había mandado. Captura: vipPaulo427 manda un comprobante de $4.000 y salta "ya utilizado por @VIPpocha7 op. N°30-71876498-6".
- **Causa raíz:** `30-71876498-6` es un **CUIT**, no un N° de operación. La IA (`comprobanteAiService`) lo leía y lo devolvía como `numero_operacion`. La defensa anti-falso-duplicado de `analyzeComprobanteFromMessage` (server.js) descartaba la huella solo si coincidía con el CBU (22 díg) o era de 18+ dígitos → **el CUIT de 11 dígitos se colaba** como `dedupeKey`. Como el CUIT del destino (o procesador) se REPITE en todas las transferencias, cada comprobante nuevo chocaba con el primero que tuviera ese CUIT → falso "ya utilizado", atribuido al primero que lo mandó.
- **Fix (2 capas):**
  - **Servidor (determinístico):** la defensa ahora también descarta el `opKey` si parece CUIT/CUIL — 11 dígitos con prefijo válido (20/23/24/27/30/33/34), con o sin guiones (`/^(20|23|24|27|30|33|34)-?\d{8}-?\d$/`). Al descartarlo, cae al combo `monto|titularOrigen|cbuOrigen|fecha` (que SÍ distingue transferencias de distintas personas) o a `no_key` (verificá a mano) — nunca a un falso duplicado. Probado: agarra CUITs, no toca N° de operación normales (9-10 díg, alfanuméricos).
  - **Prompt IA (fuente):** se le aclara explícitamente que NO use el CUIT/CUIL (formato XX-XXXXXXXX-X) como número de operación, porque identifica a una persona y se repite entre transferencias.
- **Por qué es seguro:** el peor caso de descartar el CUIT es usar el combo de dedup (más débil pero correcto) o pedir verificación manual — JAMÁS marca un falso duplicado. No empeora ningún caso. Sin migración: los comprobantes viejos con CUIT como huella quedan en la DB pero los NUEVOS ya no generan esa huella, así que no vuelven a chocar.
- **Validado:** `node --check` OK (server.js, comprobanteAiService.js). Back necesita redeploy.

## Sesión 2026-06-26

### 85. Alerta de MULTICUENTA en el chat (en el momento, no a posteriori)
- **Pedido del owner:** la sección "Cuentas sospechosas" detecta multicuentas (por IP / dispositivo / teléfono) pero hay que entrar a revisarla a mano, y para cuando lo hacen el usuario ya se llevó el bono y retiró. Quería una ALERTA en el chat, al abrirlo, que avise y explique por qué, para detectar y bloquear en el momento.
- **Backend:** nuevo endpoint `GET /api/admin/users/:userId/fraud-check` (adminMiddleware): para el usuario dado, cuenta cuántas OTRAS cuentas (`role:'user'`, distinto id) comparten su **dispositivo** (token FCM, singular + array `fcmTokens.token`), su **teléfono** (`phoneKey` si existe, si no `phone`) y su **IP de registro** (`registrationIp`). Devuelve `{ suspicious, reasons:[{type,label,strong,count,accounts:[{id,username,isBlocked}]}] }` (hasta 8 nombres por motivo, +N más). `suspicious` = dispositivo/teléfono con 1+ (señal fuerte) **o** IP con 2+ otras cuentas (3+ en total; la IP sola es señal débil por wifi/datos compartidos — decisión owner). Queries con `.limit(50)`, anti-inyección (`String(req.params.userId)`).
- **Panel (`adminprivado2026`):** al abrir un chat, `loadUserInfo` dispara `renderFraudBanner(userId)` (fire-and-forget, con guarda de race por `activeConversationId`, try/catch — NUNCA frena ni rompe el chat). Si es sospechoso → banner ámbar/rojo en el header "⚠️ POSIBLE MULTICUENTA — tocá para ver por qué"; al tocarlo despliega el detalle (📱 dispositivo / ☎️ teléfono / 🌐 IP con qué cuentas, marcando 🚫 las ya bloqueadas) + botón "Bloquear este usuario" que **reusa el flujo existente** `openBlockModal` (modal con motivo). Banner nuevo `#chatFraudBanner` en el header; se oculta al cambiar de chat.
- **Impacto:** el agente ve la alerta JUSTO cuando atiende al cliente (carga/pago), incluido el withdrawer antes de pagar un retiro. Aplica a todos los roles de agente (adminMiddleware). Additivo: no cambia nada de lo existente.
- **Validado:** `node --check` OK (server.js, admin.js). Sin migraciones. Back necesita redeploy; panel, recargar. PROBAR en el panel: abrir el chat de un usuario que aparezca en "Cuentas sospechosas" y verificar que salga el banner. (Posible mejora futura: índice en `fcmTokens.token` si el fraud-check se nota lento con muchos usuarios; y badge en la lista de chats.)

### 84. Seguridad — Batch C: tope de longitud de texto en chat + saneo de filename (anti-DoS/storage)
- **Tope de texto:** el envío de mensajes (HTTP `/api/messages/send` y socket `send_message`) no limitaba la longitud del texto → se podía guardar un blob de varios MB como `type:'text'` (el límite de 5MB solo aplicaba a imagen/video). Ahora rechaza `type:'text'` con `content.length > 8000` (un mensaje de chat real es muy corto; 8000 es holgado). Cero impacto en mensajes legítimos.
- **Saneo de `filename`:** en `/api/upload/presigned-url` el `filename` se concatenaba crudo a la key de S3. Ahora se sanea (`[^\w.\-]→_`, máx 120 chars) antes de armar la key. BAJO, higiene.
- **Validado:** `node --check` OK (server.js). Sin migraciones.
- **NOTA sobre el "10/10":** con esto se cierra prácticamente toda la deuda de seguridad a NIVEL CÓDIGO de bajo riesgo. Los saltos restantes hacia 8-9 son: 2FA para el admin general (mayor valor), acortar la vida de los tokens de usuario (30-90d → afecta UX), sacar `'unsafe-inline'` de la CSP (refactor grande), y endurecer la INFRA (SSM/Atlas/Firebase rules/Cloudflare WAF/monitoreo) — esto último ya NO es código. El "10/10" no es un estado real alcanzable.

### 83. Seguridad — Batch B: endurecimientos de riesgo cero (defensa en profundidad)
- **Pedido:** seguir con la deuda de seguridad sin romper nada. Se hicieron los hallazgos BAJOS de la auditoría que son arreglos chicos y 100% seguros (no cambian comportamiento para flujos legítimos):
  - **JWT con algoritmo fijado:** `verifyAccessToken`/`verifyRefreshToken` en `src/middlewares/auth.js` (usados por las rutas de referidos, que mueven plata) ahora pasan `{ algorithms: ['HS256'] }` — consistente con los `jwt.verify` de server.js, evita confusión de algoritmos. Los tokens ya eran HS256 → sin impacto en sesiones válidas.
  - **`tokenVersion` normalizado:** 2 guards que usaban `user.tokenVersion && ...` (frágil con tokenVersion 0) pasados a `(decoded.tokenVersion ?? 0) !== (user.tokenVersion ?? 0)` — en `/api/admin/me` (L3640) y en la auth del socket (L7326), igual que el authMiddleware principal. Benigno hoy, pero saca la trampa.
  - **`X-XSS-Protection: 0`** (antes `1; mode=block`): recomendación moderna (el header viejo introdujo vulnerabilidades en navegadores antiguos; la CSP es la defensa real).
  - **`User.statics.findByUsername`** (código muerto): regex sin escapar → ahora escapa metacaracteres (anti-ReDoS / inyección de regex). Saca la trampa por si alguien lo usa a futuro.
- **NO hecho (las 3 "grandes" de la deuda, RIESGOSAS o de producto):**
  - **`'unsafe-inline'` en la CSP de scripts:** sacarlo requiere nonces/hashes + refactorizar TODOS los `onclick` inline del `index.html` (243 KB) a `addEventListener` → refactor enorme y riesgoso. Diferido.
  - **`xss-clean` (deprecado):** sacarlo reduciría defensa en profundidad sin ganar (la protección real es el escape en el output, que el front ya hace). No es vuln activa; es deuda para una eventual migración a Express 5. Se deja.
  - **Mínimo de contraseña (6):** subirlo es decisión de producto (fricción/soporte) más que seguridad pura; el brute-force ya está mitigado por rate-limit. A definir con el owner.
- **Validado:** `node --check` OK (server.js, auth.js, User.js). Sin migraciones. Back necesita redeploy.

### 82. Seguridad — rate-limit de login/sensibles (express-rate-limit) a Redis, con fallback a memoria
- **Continuación de #81:** ahora los limiters de `express-rate-limit` que protegen brute-force: `authLimiter` (10/min: login, register, check-username, change-password, login-otp…) y `sensitiveLimiter` (10/15min: reset password, verify-phone, OTP). También vivían en memoria por instancia → ~N× en multi-instancia.
- **Fix:** custom Store `RedisBackedRateStore` (server.js, sección rate limiting) que implementa la interfaz de express-rate-limit v7 (`init`/`increment`/`decrement`/`resetKey`) con backend Redis (`INCR`+`EXPIRE`, contador compartido entre instancias). Reusa `getRedisClient()` (node-redis v4) — sin dependencias nuevas. Se aplica vía `store: makeRateStore('auth'|'sensitive')`.
- **Diseño a prueba de roturas (clave, porque esto envuelve el LOGIN):**
  - El store DELEGA al `MemoryStore` de la propia librería como fallback. Ante NO-Redis o CUALQUIER error de Redis (`try/catch`), usa el MemoryStore → **comportamiento idéntico al de hoy** (memoria por instancia). Nunca crashea ni bloquea login por un problema de infra.
  - `makeRateStore` devuelve `undefined` si la lib no expusiera `MemoryStore` → el limiter usa su store por defecto (= comportamiento actual). Imposible romper el arranque.
  - `authLimiter` NO usa `skipSuccessfulRequests` (es contador simple) → no hay semántica especial que preservar.
- **Decisión de alcance (mínimo radio de impacto):** **`generalLimiter` (envuelve TODO `/api/`) NO se tocó** — no es un gate de brute-force (es DoS general, 300/min) y es el más riesgoso de tocar. Queda en memoria.
- **Limitación honesta:** en este entorno no se puede correr el server (sin node_modules) → `node --check` valida sintaxis pero NO el runtime. El diseño con fallback al MemoryStore de la lib hace que el peor caso sea = comportamiento actual, pero conviene mirar los logs tras el primer deploy (buscar `Redis rate-limit error` o 429 inesperados en login).
- **Validado:** `node --check` OK (server.js). Sin migraciones. Back necesita redeploy. Beneficio multi-instancia activo cuando `REDIS_URL`/`REDIS_HOST` esté seteado.

### 81. Seguridad — rate-limit de SMS/registro a Redis (anti-spam multi-instancia) con fallback a memoria
- **Problema (deuda de #80):** los limiters por IP de SMS/registro (`smsIpLimiter` 5/15min, `bulkSmsIpLimiter` 1/h, `registerIpLimiter` 3/h) vivían en un `Map` EN MEMORIA por instancia. En AWS EB multi-instancia, cada instancia contaba por su lado → el límite efectivo era ~N× → riesgo de **spam de SMS (cuesta plata real, AWS SNS)** y creación masiva de cuentas para abusar del bono.
- **Fix:** `createIpSmsLimiter` ahora usa un **contador compartido en Redis** (`INCR` + `EXPIRE`, ventana fija) cuando Redis está disponible → el límite se respeta entre TODAS las instancias. Reusa el mismo cliente node-redis v4 + `getRedisClient()` que ya usa `acquireRefundLock` (patrón probado).
- **Sin romper nada (clave):** si NO hay Redis (instancia única / Redis no configurado) o si Redis **falla en medio**, cae automáticamente a la lógica EN MEMORIA original (ventana deslizante) vía `try/catch` → comportamiento idéntico al de antes, nunca crashea ni bloquea a un usuario legítimo por un problema de infra. **Los 3 límites quedan idénticos** (5/15min, 1/h, 3/h), así que para el usuario legítimo no cambia nada.
- **Detalle:** clave Redis `rl:<prefijo>:<ip>` (prefijos `sms`/`bulksms`/`register`); `getRedisClient()` solo devuelve el cliente si está `isReady`; el `Map` de memoria se mantiene como fallback (y su cleanup interval sigue válido).
- **NO migrado (queda pendiente):** los limiters de `express-rate-limit` (`authLimiter` login, `generalLimiter`, `sensitiveLimiter`) siguen en memoria. Migrarlos necesita la dep `rate-limit-redis` + resolver el orden de arranque (Redis conecta en el bootstrap, después de crear los limiters) y `authLimiter` tiene `skipSuccessfulRequests` (semántica distinta) → se deja para una tanda dedicada con cuidado.
- **Validado:** `node --check` OK (server.js). Sin migraciones. Back necesita redeploy. (Si no hay Redis configurado en EB, el SMS sigue protegido como hoy por instancia; el beneficio multi-instancia aparece cuando `REDIS_URL`/`REDIS_HOST` esté seteado, que es lo que ya usa el adapter de Socket.IO.)

### 80. Seguridad — Batch A: cierre de escaladas de privilegio + huecos de plata (sin romper flujos legítimos)
- **Pedido del owner:** mejorar la seguridad en general sin romper nada. Se auditó todo (auth, inyección, endpoints públicos/webhooks, config/secrets) con agentes de solo-lectura y se verificó cada hallazgo a mano antes de tocar.
- **Patrón raíz detectado:** `adminMiddleware` deja pasar 4 roles (admin/depositor/withdrawer/comunidad); varios endpoints sensibles se olvidaron de re-chequear `role==='admin'`.
- **Arreglos aplicados (todos verificados como SEGUROS: el front legítimo no usa los 3 primeros, o el cambio solo restringe a quien no debería):**
  - **`/api/movements/deposit` (CRÍTICO):** solo tenía `authMiddleware` → cualquier usuario se autocargaba fichas reales (`jugaygana.depositToUser`) sin pago. El front NO lo usa (ruta legacy). Se gateó con `depositorMiddleware` + validación estricta de monto.
  - **`PUT /api/admin/config/cbu` (CRÍTICO):** sin recheck → un cajero podía cambiar el CBU adonde va la plata de los depósitos. El panel usa `/api/admin/cbu` (otro endpoint), no este. Se agregó guard `role==='admin'`.
  - **`/api/admin/users/:id/reset-password` (CRÍTICO):** sin recheck → un cajero podía resetear la clave del admin general (takeover total). El panel usa `/api/admin/change-password`. Se agregó guard `role==='admin'`.
  - **Degradación de rol no cortaba la sesión (ALTO):** `PUT /api/users/:id` cambia `role` (ya solo admin) pero NO subía `tokenVersion` → admin degradado seguía con poderes hasta vencer el token (30–90d). Ahora hace `$inc tokenVersion` cuando cambia el rol.
  - **`pendingAccessCode` (MEDIO):** código de acceso de 6 díg. generado con `Math.random()` (predecible) → cambiado a `crypto.randomInt`.
  - **Validación de monto débil (MEDIO):** `amount` string/NaN evadía el guard en `movements/deposit`, `admin/deposit`, `admin/withdrawal` → ahora `Number.isFinite(Number(amount))`.
  - **Webhook hgcash fail-open (CRÍTICO condicional):** si faltaba `HGCASH_WEBHOOK_SECRET` procesaba SIN validar firma. Ahora **fail-closed en producción** (rechaza con 503 + `logger.error`). ⚠️ **ACCIÓN OWNER ANTES DE DEPLOYAR:** confirmar que `HGCASH_WEBHOOK_SECRET` esté cargado en SSM, si no los webhooks de pago dejarían de procesarse.
  - **Endurecimiento CSP:** agregado `object-src 'none'`.
- **Decisión owner (NO restringido):** comandos `/sys_*`, `login-without-password`, `verify-phone` y `canal-url` siguen accesibles a cajeros (los usan en su laburo) — riesgo aceptado a cambio de no cambiarles el flujo.
- **NO aplicado (riesgo de romper):** `hpp` (aplastaría arrays legítimos en el body JSON: influencers, premios fueguito, acceptStatuses, pasos, usernames). Deuda pendiente RIESGOSA: reemplazar `xss-clean` (deprecado), quitar `'unsafe-inline'` de la CSP (requiere nonces, index.html con mucho JS inline), rate-limiters a Redis (multi-instancia → SMS spam), password mínimo >6.
- **Validado:** `node --check` OK en server.js. Sin migraciones. Back necesita redeploy (CONFIRMAR el secret de hgcash en SSM primero).

### 79. Optimización VISUAL + limpieza de código muerto (PWA cliente + panel admin) — SIN cambios de comportamiento
- **Pedido del owner:** optimizar vipcargas, arreglar bugs visuales y limpiar código de más, **garantizando que no se rompa ni se pierda ninguna funcionalidad**. Alcance: ambas superficies; profundidad: solo seguro (bugs visuales + limpieza). Se auditó todo el front con agentes de solo-lectura y se verificó cada hallazgo a mano antes de tocar.
- **Bugs visuales arreglados (cliente):**
  - **Ruleta:** los 3 selectores `#rouletteWinnersList .winner-row, ...` en `index.html` estaban mal agrupados (la coma dejaba el modificador `:last-child`/`.is-me` pegado solo al modal) → en el home TODAS las filas salían con fondo dorado de "ganaste vos" y sin separadores. Corregido (cada selector lleva su propio modificador).
  - **Botón notificaciones:** los estados `.active`/`.blocked`/`.compact` apuntaban a `.header-right` (estructura vieja); el botón vive en `.tb-right`. Se reanclaron en el `<style>` inline del toolbar (`.header-toolbar .notification-btn.active/.blocked`) → ahora cambia de color (verde activo / gris bloqueado) en la PWA instalada.
  - **Botón "Instalar app":** heredaba un glow verde pulsante de `.app-install-btn` sobre el botón violeta del toolbar → incoherente. Se neutralizó (`animation/box-shadow/text-shadow: none`) scopeado al toolbar; `.app-install-btn.show` (visibilidad) intacto.
  - **Toasts:** `z-index` 10000 → 26000 (`base.css`) para que no queden detrás de los modales de ruleta (25500)/plataforma (20000).
- **Bugs visuales arreglados (admin):**
  - **12 íconos en blanco** (`icon-edit/trash/gift/star/image/info/list/mobile/undo/balance/exclamation/spinner`): se usaban en el markup pero no tenían `content` en `admin.css`. Agregados los emoji.
  - **Sección Comandos** sin estilo de tarjeta: el JS renderiza `.command-card/.command-info/.command-response` pero el CSS solo tenía `.command-item` (viejo). Renombrado a `.command-card` + agregados `.command-info`/`.command-response`.
- **Limpieza de código muerto (verificada: 0 referencias en HTML/JS/onclick/window.\*):**
  - `header.css`: **−384 líneas**. Bloques de features muertas tras el rediseño del header: drawer móvil completo, promo-banner, fueguito viejo (`.fire-btn`/`fire-pulse`), `platform-section`/`jugaygana-btn`/`plataforma-btn`, `info-btn`/`support-btn`/`header-left`/`header-center`/`user-action-btns`. Se PRESERVÓ todo lo vivo: `.header` (el header actual es `class="header header-toolbar"`), `.header-right`, `#notificationBtn`/`#appInstallBtn` (media queries de visibilidad), `.app-install-btn`, `.refund-btn`, `golden-shimmer` y el `@media (max-width:768px)`.
  - `admin.js`: 6 funciones nunca llamadas (`verifyDatabaseAccess`, `exportDatabaseCSV`, `handleCommandKeydown`, `prefetchFrequentConversations`, `renderMessagesUltraFast`, `smsValidarTelefono`) + `escapeHtml` definido DOS veces (se borró la copia muerta de L4452; gana la de L8182 por hoisting) + bloque CSS de la sección database vieja + `@keyframes spin`/`icon-download` duplicados en `admin.css`.
  - Cliente: 2 stubs vacíos (`handleFindUserByPhone`, `handleResetPasswordByPhone` + exports) y 4 funciones huérfanas (`toggleDrawer` con DOM ya inexistente, `openWinners`, `renderAdSection`, `showPlatformPasswordInfo`/`copyPlatformPassword`) + limpieza de sus listas de export. Se PRESERVARON `copyText` y `showInstallInstructions` (vivas).
  - **94 `console.log` de debug** eliminados (cliente + admin). Se conservaron TODOS los `console.error`/`console.warn` (manejo de errores). Detección previa confirmó 0 casos de `console.log` como cuerpo de `if` sin llaves y 0 multilínea → borrado seguro de sentencias puras.
- **NO tocado a propósito (riesgo/valor):**
  - `responsive.css`: ~29 reglas muertas (mismos elementos inexistentes) PERO dispersas dentro de 20 media queries y una agrupada con una clase viva (`.user-name`). Son no-op (ajustan en breakpoints elementos que no existen) → se dejaron para no arriesgar romper la estructura de los `@media` por limpiar bytes muertos.
  - **A1 — sidebar del admin inaccesible en celular** (no hay botón ☰ que agregue `.sidebar.open`): bug funcional real en móvil, pero el owner pidió dejarlo por ahora.
  - `checkUsernameAvailability` (cliente): el chequeo de "usuario disponible" en el registro existe pero nunca se dispara → es una MEJORA pendiente (reconectarlo), no código muerto; se dejó intacto.
  - `syncPayout` (admin): función del botón "Sincronizar pago colgado" (banner revertido en #66); se dejó por ser útil e inofensiva.
- **Validado:** `node --check` OK en los 10 JS tocados; llaves balanceadas en `base.css`/`header.css`/`admin.css`. Net **−835 líneas** (46 ins / 881 del). Back NO necesita redeploy de lógica; es front → recargar la PWA y el panel (subir `CACHE_VERSION` del SW si se quiere forzar). Sin migraciones.

## Sesión 2026-06-25

### 78. JUGAYGANA lento → "Error de conexión": timeout corto + retry + mensaje claro
- **Causa (logs):** `ShowUsers timeout of 20000ms` 117× → al chequear saldo, JUGAYGANA tardaba 20s y colgaba al
  cliente → "Error de conexión" con el server arriba.
- **Fix:**
  - `lookupUserOrError` (ShowUsers) ahora usa **timeout 12s por-llamada** (antes el global de 20s). Es una LECTURA,
    debe fallar rápido. NO toca el global de login/createUser (que siguen en 20s).
  - El **retiro** (`/api/withdrawal/request`) ahora chequea saldo con `getUserBalanceWithRetry` (2 intentos) en vez
    de `getUserBalance` simple → el reintento entra la mayoría de las veces (JUGAYGANA es flaky).
  - Mensaje claro al cliente si falla: "La plataforma está demorada, esperá unos segundos" (HTTP 503), en vez de
    colgar y mostrar "Error de conexión".
- **No tocado:** los endpoints de DISPLAY de saldo (6436/6455/6919) — ya se benefician del timeout 12s; agregar
  retry ahí duplicaría la espera sin necesidad.
- **Validado:** `node --check` OK (server.js, jugaygana.js).

### 77. 2do bug igual al del retiro: install-bonus/claim `amountFmt is not defined` (376×) + análisis logs
- **Re-análisis de logs a fondo (a pedido del owner):** los 500 "Error del servidor" tenían DOS causas de código
  (mismo patrón: copiar la respuesta de un handler a otro y dejar una variable de otro scope):
  - `withdrawal/request: result is not defined` → **341×** (ya arreglado en #75).
  - `install-bonus/claim: amountFmt is not defined` → **376×** (ARREGLADO acá: usaba `amountFmt`, variable del
    handler de retiro; el correcto es `INSTALL_BONUS_AMOUNT`). El bono ES idempotente (reserva atómica antes de
    acreditar) → los 376 NO dieron bono doble; el usuario recibía el bono pero veía "error" → confusión, no pérdida.
- **"Error de conexión" random SIN deploy (lo aclaró el owner):** NO son reinicios (45 deploys ≈ 48 arranques, casi
  todos deploy). Es **JUGAYGANA lento**: `ShowUsers timeout of 20000ms` **117×** (~10/día) + `unable to verify the
  first certificate` (intermitente). Cuando una acción chequea saldo y JUGAYGANA tarda, el pedido se cuelga y el
  cliente corta → "Error de conexión" con el server arriba. PENDIENTE: bajar timeout + mensaje claro (a definir).
- **Validado:** `node --check` OK (server.js).

### 76. "Error de conexión" intermitente → diagnóstico por logs + graceful shutdown
- **Diagnóstico (logs EB Jun 14–25):** el server reinició **~48 veces en 11 días**. SIN crashes de código (0
  uncaughtException, sin stack traces), SIN errores de SMS/SNS. nginx: solo 6× 502 (durante reinicios). El
  `eb-engine.log` muestra muchísima actividad de deploy. Un deploy falló (Jun 23 19:48, `web.service exit-code 1`).
- **Causa:** los reinicios eran casi todos **deploys** (semana muy pesada de cambios). Como NO había **graceful
  shutdown**, EB mataba el proceso de golpe → los pedidos EN CURSO se cortaban → cliente veía "Error de conexión".
  No es bug de código ni de SMS.
- **Fix (código):** se agregó **apagado ordenado** en server.js (SIGTERM/SIGINT → `io.close()` + `server.close()`
  drena pedidos en curso, salida forzada a los 25s). Reduce muchísimo los "Error de conexión" en cada deploy.
- **Pendiente (config, lo hace el owner en consola EB):** activar **deploys rolling** (una instancia a la vez) para
  cero downtime. Y evitar deploys innecesarios. (Opción futura: reintento suave en el front para send-otp.)
- **Validado:** `node --check` OK (server.js).

### 75. FIX CRÍTICO retiro: 500 "Error del servidor" tras crear el pedido → solicitudes duplicadas + teléfono PY/AR
- **Incidente (moi1/moi2):** al solicitar retiro salía "Error del servidor" PERO la solicitud entraba (se creaba el
  PendingPayout + se mandaba "Recibimos tu solicitud"). El cliente reintentaba y se duplicaban las solicitudes
  (visto: el mismo $37.000 4 veces).
- **Causa (regresión #68):** la respuesta de `/api/withdrawal/request` todavía referenciaba `result.data` (el viejo
  `withdrawFromUser` que se eliminó al pasar a descontar-al-confirmar). `result` quedó undefined → ReferenceError →
  500, PERO DESPUÉS de crear el PendingPayout y mandar el mensaje. `node --check` no lo agarra (es runtime).
- **Fix:** se sacó la referencia a `result.data` de la respuesta. Además, **dedup**: si ya hay un retiro
  `pending_review` del MISMO monto creado hace <10 min, no se crea otro (devuelve éxito idempotente).
- **FIX teléfono PY/AR (mejora del #74):** `normalizePhoneKey` ahora saca el código de país + el "0" inicial
  (trunk PY/AR) + el "9" de móvil AR → el mismo número con 0 de Paraguay o 9 de Argentina cae en la MISMA clave
  (antes "últimos 10" no normalizaba el 0 → se colaba). Se actualizó también el chequeo de `verify-phone/send-otp`
  (faltaba, seguía por string exacto). Migración one-shot V2 (`migration_backfill_phonekey_v2_done`) que recalcula
  phoneKey de TODOS los verificados con la lógica nueva. Probado: PY con/sin 0 y AR con/sin 9 → misma clave.
- **PENDIENTE (#2 del owner):** "Error de conexión" intermitente al verificar teléfono / otras opciones → es un
  TIMEOUT (no un 500), probable lentitud de SMS (AWS SNS) o carga del server. Necesita logs para diagnosticar.
- **Validado:** `node --check` OK (server.js, security.js). Back necesita redeploy (corre la migración V2).

## Sesión 2026-06-24

### 74. Anti-multicuenta: email único + teléfono único robusto (clave normalizada)
- **Problema:** se creaban muchas cuentas con el MISMO email o el MISMO teléfono. Causa: (1) NUNCA se chequeaba
  email duplicado (ni en `register` ni en `register-quick`); (2) el SMS dejó de ser obligatorio al registrarse
  (commit "registro sin SMS") → el teléfono se verifica recién al retirar; y (3) el chequeo de teléfono era por
  STRING EXACTO → el mismo número en otro formato (+54.., 011.., con/sin 9) se colaba.
- **Decisión owner:** el registro queda SIN teléfono (se verifica al retirar, como ahora), PERO un número ya
  verificado por otro usuario NO se puede volver a verificar (números únicos por usuario) + bloquear emails duplicados.
- **Fix:**
  - **`phoneKey`** (nuevo campo en User): clave normalizada del teléfono = solo dígitos, últimos 10 (helper
    `normalizePhoneKey` en `security.js`). El MISMO número en distinto formato → misma clave.
  - Los 4 puntos que verifican teléfono (`register`, `change-password`, `change-password/pending`,
    `verify-phone/confirm`) ahora chequean unicidad por `phoneKey` (no por string exacto) y setean `phoneKey` al verificar.
  - **Email único:** `register` y `register-quick` ahora rechazan si el email (case-insensitive) ya está en otra
    cuenta. Solo valida si el cliente cargó email (es opcional). NO rompe las cuentas existentes que ya compartan email.
  - **Migración one-shot** `migration_backfill_phonekey_done`: rellena `phoneKey` en los usuarios con teléfono ya
    verificado, para que el chequeo funcione contra los existentes.
- **No tocado:** los lookups de login-por-teléfono / reset siguen por `phone` exacto (no son unicidad, y cambiarlos
  arriesgaba romper el login).
- **Validado:** `node --check` OK (server.js, User.js, security.js). Back necesita redeploy (corre la migración).

### 73. Reembolsos: ahora sobre el NETWIN/GGR REAL (no sobre cargas − retiros)
- **Hallazgo:** los reembolsos (diario/semanal/mensual) se calculaban sobre `cargas − retiros` (flujo de caja),
  NO sobre la pérdida real de juego. Pagaban de más (contaban como "pérdida" plata que el cliente tenía en saldo).
  Había un comentario "consultar NETWIN (misma fuente que referidos)" pero NUNCA se conectó: el `jugayganaUserId`
  se usaba solo para validar que la cuenta esté vinculada, y el cálculo seguía siendo depósitos − retiros locales.
- **Fix:** se conectó `referralRevenueService.getUserNetwinForDateRange(username, jgId, fromDate, toDate, label)`
  (ya existía, construida para reembolsos: consulta `royalty-statistics` de JUGAYGANA por rango de fechas y devuelve
  `totalGgr` = apostado − ganado). Ahora `netLoss = max(0, totalGgr)` = **pérdida REAL del juego** en el período.
  - **Status** (`/api/refunds/status`): 3 llamadas netwin en paralelo (daily/weekly/monthly). Si una falla → ese
    netLoss = 0 (no preview de más).
  - **Claims** (`/api/refunds/claim/{daily|weekly|monthly}`): usan netwin; si JUGAYGANA no responde → NO reembolsa
    (mensaje "no pudimos calcular tu pérdida, probá más tarde"), no paga a ciegas.
- **% sin cambios** (20/10/5 editables). El reembolso = % × netwin real.
- **Pendiente conocido (no pedido):** los períodos semanal y mensual se pueden SOLAPAR (semana pasada dentro del
  mes pasado) → doble reembolso (10%+5%) en esa franja. Se mencionó al owner; no se tocó.
- **Nota de carga:** el status ahora hace 3 consultas a JUGAYGANA (antes eran aggregates locales). El front NO
  pollea el status en loop (solo al abrir / tras reclamar / al vencer el contador), así que la carga es ocasional.
- **Validado:** `node --check` OK (server.js). Back necesita redeploy.

### 72. Premios del Fueguito EDITABLES desde el panel (Config['fireMilestones'])
- **Pedido:** poder armar/cambiar los premios del fueguito (días + montos + requisitos) sin tocar código.
- **Backend:** `FIRE_MILESTONES` pasó a ser editable: `getFireMilestones()` lee `Config['fireMilestones']`
  (normaliza/clampea/ordena/dedup por día; todos type:'cash'); si no hay config usa `FIRE_MILESTONES_DEFAULT`
  (10/20/30 días = $10k/$50k/$200k). Los 3 endpoints (status, claim, claim-reward) ahora hacen
  `await getFireMilestones()`. `nextReward` calculado del próximo hito (no hardcodeado).
  - Endpoints admin (solo admin general): `GET/POST /api/admin/fire-milestones`.
- **Panel:** card "🔥 Premios del Fueguito" en COMANDOS (al lado de reembolsos): tabla editable con día, premio $,
  requisito de carga $, en N días, descripción; botones agregar/quitar fila + guardar. `loadFireMilestones`/
  `addFireMilestoneRow`/`saveFireMilestones` en admin.js.
- **Nota:** todos los premios son EFECTIVO (se sacaron los bonos en #71). Requisito 0 = sin requisito de carga.
- **Validado:** `node --check` OK (server.js, admin.js). Back necesita redeploy; panel, recargar.

### 71. Se SACARON todos los bonos automáticos (queda el 100% recuperación Comunidad) + ruleta solo activos
- **Decisión owner:** sacar TODOS los bonos automáticos. Se mantiene SOLO la oferta `/sys_recover_100` (100% de
  recuperación de Comunidad, post-carga). Se mantienen también: premios en efectivo del fueguito (día 10/20/30),
  reembolsos, bono por instalar app.
- **Apagados (kill switches en código, reversibles poniendo el flag en false):**
  - **Estrategia por voto:** `BONUS_STRATEGY_DISABLED = true`.
  - **Inactividad** (bono % + regalo ticket alto): `INACTIVIDAD_DISABLED = true` (early-return en `_runInactividadTick`).
  - **Bonos % de reglas de notificación:** `CHARGE_BONUSES_DISABLED = true` en `notificationRulesService.activateChargeBonuses`
    (las notis de enganche siguen saliendo, pero ya NO crean PromoBonus). La estrategia por voto también lo usaba → doble apagado.
  - **Fueguito día 15** (bono en próxima carga): hito SACADO de `FIRE_MILESTONES` (quedan solo los de efectivo).
    La migración #70 (`migration_clear_fire_nextload_done`) ya limpia los `pendingNextLoadBonus` que quedaron.
  - (encuesta ya estaba apagada desde #57).
- **Ruleta diaria — solo CLIENTES ACTIVOS:** activo = MÁS DE 10 cargas reales (deposits, sin regalos/devoluciones)
  en los últimos 30 días (`_rouletteIsActiveClient`, const `ROULETTE_MIN_CARGAS_30D=10`). El status devuelve
  `eligible=appOk && active` (la card se oculta si no califica) + `needsActive`; el spin bloquea con 403 si no es activo.
  Fail-open ante error de DB (no castiga por un fallo de lectura).
- **Resultado:** ningún motor crea PromoBonus automático. Lo único que "regala" automático es la oferta de Comunidad.
- **Validado:** `node --check` OK (server.js, notificationRulesService.js). Back necesita redeploy.

### 70. El "bono 100% a clientes activos" era el FUEGUITO (hito día 15) → bajado a 30%
- **Diagnóstico:** el owner reportaba bonos del 100% a clientes ACTIVOS. Verificado que NINGÚN motor de bonos los
  crea (inactividad/notificaciones/estrategia/encuesta TODOS capean a ≤30%). El 100% salía del **FUEGUITO**: el hito
  `day:15` (`FIRE_MILESTONES`) era `type:'next_load_bonus'` = "100% en próxima carga", que ganan los clientes que
  mantienen la racha 15 días (activos). El sistema marca `pendingNextLoadBonus` y el agente aplica el 100% a mano.
- **Cambio (decisión owner):** el hito día 15 baja de **100% → 30%**. Es solo texto (el flag es booleano; el agente
  aplica el % manualmente): se cambió el `desc` del milestone, el mensaje de claim (server.js), el banner + confirm
  del agente (admin.js) y los textos del cliente (fire.js). El `/sys_recover_100` (oferta de "100% de recuperación"
  post-carga) es OTRA cosa, no se tocó (es editable desde COMANDOS).
- **Limpieza de pendientes:** migración one-shot `migration_clear_fire_nextload_done` que pone `pendingNextLoadBonus:
  false` a TODOS los que lo tenían pendiente → no se les aplica el 100% viejo. Corre una vez en el próximo deploy.
- **Validado:** `node --check` OK (server.js, admin.js, fire.js). Back necesita redeploy; panel/cliente, recargar.

### 69. FIX "Limpiar pagos viejos": ahora incluye pending_review y descarta TODOS
- **Problema:** el botón "🧹 Limpiar pagos viejos colgados" solo tocaba `paying`/`failed` y NO los `pending_review`,
  que son justo los que aparecen en el banner del chat → "no funciona". Además dejaba sin tocar los PENDING/sin-tx.
- **Fix:** `POST /api/admin/payouts/cleanup-old` ahora barre **pending_review + paying + failed** más viejos que
  `hours` (default 2, `0` = todos) y los **DESCARTA** (`cancelled`/dismissed) — salvo los que tienen transacción
  hgcash confirmada DONE, que quedan `paid` (silencioso). NO mueve plata ni devuelve fichas. El botón refresca el
  banner del chat abierto y avisa el resumen. Script `hgcash-cleanup-old-payouts.js` actualizado igual.
- **Validado:** `node --check` OK (server.js, admin.js, script). Back necesita redeploy; panel, recargar.

### 68. REDISEÑO retiros: descontar fichas al CONFIRMAR el pago (no al solicitar)
- **Problema:** el self-retiro descontaba las fichas al SOLICITAR; al rechazar había que DEVOLVERLAS con la lógica
  bonus/comunes, que fallaba seguido (devolvía mal / acuñaba saldo).
- **Nuevo flujo (decidido con el owner):**
  - **Solicitar (`/api/withdrawal/request`):** ya NO descuenta nada. Crea el `PendingPayout` con `deductAtPay:true`
    (chequea saldo solo como validación de UX). El saldo del cliente NO baja todavía.
  - **Confirmar (`/api/admin/payouts/:id/pay`):** helper nuevo `_deductChipsAtConfirm` descuenta las fichas AHORA
    (lee saldo → `withdrawFromUser` → verifica anti-fantasma que el saldo bajó). Solo si el descuento se CONFIRMA
    sigue el cash-out. Registra la `Transaction` de retiro recién acá.
    - **Saldo insuficiente (se jugó las fichas):** NO se paga; se marca `cancelled`, se manda mensaje EDITABLE al
      cliente (`/sys_withdrawal_insufficient`, vars `${amount}`/`${balance}`) y se CIERRA el chat (si el cliente
      escribe se reabre en "Abiertos"; si pide otro retiro va a Pagos). Helper `_notifyInsufficientAndCloseChat`.
    - **Pago hgcash falla DESPUÉS de descontar:** NO se devuelven fichas; nota interna "las fichas YA se descontaron
      ($X), pagá manual / reintentá". Igual en el webhook de error (`handlePayoutStatusWebhook`) si `deductAtPay+confirmado`.
  - **Rechazar (`/cancel`) con flujo nuevo:** si todavía no se descontó → NO devuelve nada (se acabó el bug). Si ya
    se había descontado (debitConfirmed===true, ej. cash-out falló) → devuelve el monto COMPLETO como fichas
    (devolución SIMPLE, sin split bonus/comunes).
  - **Pagar con otro banco (`/pay-other-bank`) con flujo nuevo:** también descuenta al confirmar antes de marcar pagado.
- **Compatibilidad:** los pagos VIEJOS (creados antes, con fichas ya descontadas) tienen `deductAtPay` falsy →
  mantienen el comportamiento previo (pagar = solo cash-out; rechazar = lógica vieja con split). No se re-descuentan.
- **Modelo:** `PendingPayout.deductAtPay` (Boolean, default false). Comando sembrado `/sys_withdrawal_insufficient`.
- **Panel:** `payPayout`/`payOtherBank` manejan la respuesta `{insufficient:true}` (toast claro + ocultan banner).
- **Validado:** `node --check` OK (server.js, PendingPayout.js, admin.js). Back necesita redeploy; panel, recargar.

## Sesión 2026-06-23

### 67. Botón "Limpiar pagos viejos colgados" en el panel (sin terminal) + script
- **Pedido:** el owner no maneja terminal → necesita limpiar los pagos viejos colgados con un clic.
- **Endpoint `POST /api/admin/payouts/cleanup-old`** (solo admin general): resuelve los PendingPayout viejos
  (paying/failed más viejos que `hours`, default 2h, máx 500): consulta hgcash y marca DONE→`paid` (SILENCIOSO,
  no re-avisa ni re-paga), ERROR/CANCELLED→`cancelled`. Los que siguen realmente pendientes (o sin token/tx) NO se
  tocan (se reportan en `pendingLeft`). NUNCA mueve plata.
- **Panel:** botón **"🧹 Limpiar pagos viejos colgados"** en el header de Movimientos hgcash (sección Comandos,
  admin general). Confirmación + toast con el resumen (pagados/descartados/pendientes). Función `cleanupOldPayouts()`.
- **Script equivalente** (para terminal): `scripts/hgcash-cleanup-old-payouts.js` (dry-run por defecto, `--apply`,
  `--no-verify`, `--hours=N`).
- **Validado:** `node --check` OK (server.js, admin.js). Back necesita redeploy; panel, recargar.

### 66. FIX URGENTE regresión de pagos: el banner resucitaba pagos viejos + pago no se confirmaba solo
- **Incidente:** tras #65, el banner de pago del chat pasó a mostrar pagos `paying`/`failed` (no solo
  `pending_review`). Resultado: aparecían pagos VIEJOS colgados (ej. "PAGO EN PROCESO $29.000") en el chat de un
  cliente, en cascada (al resolver uno aparecía otro viejo). Además el botón **"Reintentar pago"** en `failed`
  podía **RE-PAGAR un retiro viejo** (pérdida de plata). Y los pagos nuevos no se confirmaban solos: quedaban
  `paying` (el webhook de hgcash no llega — probable Cloudflare) y había que tocar "Sincronizar" a mano.
- **Fix:**
  - **Banner revertido a SOLO `pending_review`** (`loadPayoutBanner`): se quitó la rama paying/failed con los
    botones Sincronizar/Reintentar. El banner vuelve a mostrar únicamente el retiro actual a verificar, como antes.
    Elimina el riesgo de re-pago y la cascada de pagos viejos.
  - **Poller `_pollPayingPayouts` (server.js):** cada 45s (1er run a los 90s) consulta el estado real en hgcash
    (`getTransactionStatus`) de los pagos `paying` RECIENTES (últimas 2h) y, si están DONE, los confirma vía
    `handlePayoutStatusWebhook` (marca pagado + avisa + manda comprobante, TODO idempotente). Así los pagos se
    confirman SOLOS aunque no llegue el webhook, sin resucitar pagos viejos (>2h no se tocan).
  - **Re-chequeo rápido:** el endpoint `/payouts/:id/pay`, si el cash-out queda `paying`, dispara un poll a los 7s
    → el pago se confirma casi al instante sin esperar el poller.
- **OJO (acción del owner):** revisar si algún cliente recibió **doble pago** por el botón "Reintentar" (movimientos
  hgcash salientes duplicados al mismo CBU). "Sincronizar" NO movía plata (solo estado); "Reintentar" sí.
- **Causa de fondo (pendiente):** el webhook de estado de pago (`/api/hgcash/webhook` topic TRANSACTION_REQUEST) no
  llega → regla WAF "Skip" en Cloudflare para esa ruta. El poller es el respaldo mientras tanto.
- **Validado:** `node --check` OK (server.js, admin.js). Back necesita redeploy; panel, recargar.

### 65. Panel hgcash en TIEMPO REAL: saldo en vivo + actualización por socket + destrabe de pagos
- **Pedido (paso 3):** control de transacciones hgcash en tiempo real dentro de VipCargas, para que el agente no
  entre más a hg.cash.
- **Saldo en vivo:** endpoint `GET /api/admin/hgcash/balance` (solo admin general, cache 15s) que usa `GET /accounts`
  de hgcash (`balance`/`netBalance`/`status`). Widget "💰 Saldo hgcash" arriba de la tabla de movimientos +
  `loadHgcashBalance()`.
- **Tiempo real:** `_emitHgcashUpdate()` (server) emite `notifyAdmins('hgcash_movement')` cuando entra un movimiento
  nuevo (webhook) o se concreta una auto-carga. El panel escucha `socket.on('hgcash_movement')` → `hgcashLiveRefresh()`
  (throttle 2.5s, solo si el panel está visible; refresca movimientos página 1 + saldo). Además auto-refresco cada 25s
  mientras el panel está abierto (`startHgcashLive`), sin resetear la vista si el agente paginó (`window._hgcashPage`).
- **Destrabe de pagos colgados:** `GET /transaction/{id}/status` (hgcash) vía `hgcashPay.getTransactionStatus`.
  Endpoint `POST /api/admin/payouts/:id/sync` (withdrawer) que consulta el estado real y REUSA
  `handlePayoutStatusWebhook` para mapear (DONE→paid+aviso+comprobante; ERROR/CANCELLED→failed). En el panel, el banner
  de pago del chat ahora también muestra pagos `paying`/`failed` con botones **🔄 Sincronizar estado** (+ Reintentar/
  Otro banco/Rechazar/Descartar según estado). Función `syncPayout()`.
- **Sin romper nada:** el flujo `pending_review` del banner queda igual; solo se agrega la rama paying/failed. El saldo
  cachea 15s. Endpoints admin-only.
- **Validado:** `node --check` OK (server.js, hgcashService.js, admin.js). Back necesita redeploy; panel, recargar.
- **Limitación conocida (API hgcash):** NO hay listado de movimientos ENTRANTES por API (solo webhook) → la
  reconciliación de cargas depende de la confiabilidad del webhook (regla WAF "Skip" en Cloudflare para
  `/api/hgcash/webhook`). El saldo y los pagos salientes sí se consultan por API.

### 64. Comprobante de pago enviado COMO FOTO (rasterizado del PDF) + link al PDF oficial
- **Pedido:** que el comprobante (#63) le llegue al cliente como **foto** en el chat, no solo como link.
- **Cómo:** se baja el PDF (`hgcashPay.fetchReceiptPdf`), se **rasteriza la 1ª página a PNG** y se manda como
  mensaje `type:'image'` (data URL base64). Después se manda el **link al PDF oficial** (#63) como segundo mensaje.
  Si la foto no se puede generar, se manda solo el link (fallback).
- **Dependencia (OPCIONAL, sin riesgo de romper el deploy):** `mupdf@^1.27.0` — WebAssembly, **sin binarios nativos**.
  - Va en `optionalDependencies` → si fallara la instalación en EB, `npm ci` NO se cae (lo saltea).
  - `src/services/pdfImageService.js`: `pdfBufferToPng(buffer)` carga mupdf **lazy** con `import()` dinámico (mupdf es
    ESM) dentro de try/catch; ante cualquier error devuelve `null` → el caller manda el link. Nunca tira.
  - Probado localmente: PDF real → PNG válido; buffer inválido → null (fallback) sin romper. `npm ci --dry-run` OK
    (lockfile en sync). `node_modules` queda gitignoreado.
- **`server.js` `maybeSendPayoutReceipt`:** intenta foto (cap 4MB) y siempre manda el link; `data:image/png;base64`
  se renderiza en el chat del cliente (`public/js/chat.js` ya soporta imágenes data URL).
- **Validado:** `node --check` OK (server.js, pdfImageService.js, hgcashService.js). Back necesita redeploy
  (corre `npm ci` → instala mupdf).

### 63. Comprobante PDF automático al pagar un retiro (API hgcash)
- **Pedido:** cuando se confirma un pago (cash-out hgcash), mandarle al cliente el **comprobante PDF** automáticamente.
- **API:** `GET /transactions/{txId}/receipt` → `{ signedUrl }` (PDF, **vence en 1h**). El `{txId}` es el id de la
  TRANSACCIÓN real (≠ id del REQUEST que devuelve `POST /transactions`). Se resuelve con
  `GET /transaction-requests/{reqId}/transaction-id` → `{ transactionId }`, o viene en el webhook `transaction_associated`.
- **Implementación:**
  - `src/services/hgcashService.js`: nuevas `getTransactionIdForRequest(reqId)` y `getReceiptUrl(txId)`.
  - `PendingPayout`: nuevos `hgTxId` (id de transacción real) y `receiptSentAt` (idempotencia). Aclarado que
    `hgTransactionId` guarda el id del REQUEST.
  - `server.js`:
    - `handlePayoutStatusWebhook`: captura `p.transactionId` → `hgTxId`; en `DONE` dispara `maybeSendPayoutReceipt`.
    - `resolvePayoutTxId(payout)`: devuelve `hgTxId` o lo pide a la API con el reqId y lo cachea.
    - `maybeSendPayoutReceipt(payout)`: resuelve el txId (3 reintentos x4s por si tarda en asociarse), reclama
      atómico `receiptSentAt` (no duplica entre webhook DONE + pago inmediato) y manda al cliente un mensaje con un
      **link PERMANENTE nuestro** `/api/payout-receipt/:id`.
    - Endpoint PÚBLICO `GET /api/payout-receipt/:payoutId` (sin auth, clave = payout.id UUID): en cada visita resuelve
      un **signedUrl fresco** de hgcash y redirige (302). Así el link nunca queda vencido (la URL firmada dura 1h).
    - También se dispara en el camino DONE-inmediato del endpoint `POST /api/admin/payouts/:id/pay`.
  - El link se auto-linkea en el chat del cliente (`public/js/chat.js`). Pago por "otro banco" NO manda PDF (no hay
    transacción hgcash).
- **Validado:** `node --check` OK (server.js, hgcashService.js, PendingPayout.js). Back necesita redeploy.
- **PENDIENTE (paso 3):** panel hgcash en tiempo real (saldo en vivo `GET /accounts` + entrantes/salientes en vivo por
  socket + badge de estados + destrabe de pagos colgados `GET /transaction/{id}/status`).

### 62. FIX CRÍTICO doble/triple carga hgcash: 1 transferencia se acreditaba 2-3 veces
- **Incidente (VipAnto591):** un comprobante de $35.000 generó **3 cargas** (1 manual del agente + 2 automáticas).
  Confirmado en JUGAYGANA (depósitos 13:13:57 manual, 13:16:59 auto, 13:17:51 auto). **No es aislado:** el barrido
  de logs (6 días) mostró ~99 pares sospechosos y al menos otro caso DURO (VipBelen037, $30.000 cargado 3 veces).
- **Causa raíz (2 fallas que se combinan):**
  1. **El claim atómico protege documentos, no la plata real.** El movimiento se reclama por `movementId` y el
     comprobante por su `id`. Eso evita cargar 2 veces el MISMO documento, pero NO la misma TRANSFERENCIA cuando hay
     (a) **varios `BankMovement` de una sola transferencia** (hgcash reenvía con otro `id`, mismo `coelsaCode` — el
     webhook dedupea solo por `movementId`), y/o (b) **varios `Comprobante` matcheables** del mismo recibo (un
     comprobante duplicado igual se guardaba con `bankMatchStatus:'none'` → seguía siendo candidato). Cada movimiento
     agarra un comprobante distinto → ambos cargan, sin disparar el guard de ambigüedad.
  2. **La carga manual antes de que llegue el movimiento no protegía.** `hgcashConsumeOnManualDeposit` sólo mira
     movimientos que YA existen. Cuando el agente carga a mano y el aviso del banco llega después, se auto-carga igual.
- **Fix (idempotencia anclada en `coelsaCode` = el "DNI" único de cada transferencia + red de seguridad):**
  - **Modelo nuevo `HgcashCharge`** (`src/models/HgcashCharge.js`): índice ÚNICO en `chargeKey`. Candado atómico entre
    instancias (AWS EB multi-instancia).
  - **`hgcashAutoCarga` (server.js):** antes de acreditar reclama `chargeKey = coelsaCode || externalId`. Si ya existe
    (11000) → **NO recarga**, marca el movimiento `duplicate` y avisa. Una transferencia = una carga. Si la carga falla
    en JUGAYGANA, el candado se BORRA (deleteOne) para permitir reintento legítimo.
  - **Red de seguridad (mismo `hgcashAutoCarga`):** si ya hubo una carga del MISMO monto a ese usuario hace pocos
    minutos (config `duplicateGuardMinutes`, default 8), **no carga sola → `needs_review`** + aviso "verificá si son 2
    transferencias reales y cargá a mano". Cubre el caso manual-y-después-webhook (VipAnto591) y duplicados sin coelsa.
  - **Comprobantes `duplicate` excluidos de candidatos** en `hgcashMatchFromMovement` (`status: { $ne:'duplicate' }`).
  - **`hgcashConsumeOnManualDeposit`** ahora también consume movimientos `needs_review` (al cargar a mano se limpian).
  - **Estados nuevos** `duplicate` y `needs_review` en `BankMovement.matchStatus` y `Comprobante.bankMatchStatus`;
    badges + filtros en el panel (`admin.js`/`index.html`).
- **Para el agente:** en el 95% NADA cambia (carga automática igual). Sólo aparece un aviso nuevo "⚠️ POSIBLE
  DUPLICADO — revisá y cargá a mano" cuando hay monto repetido en ventana corta. La atribución del usuario sale del
  chat; un movimiento frenado se limpia solo si el agente carga a mano ese monto.
- **Reporte de afectados (one-shot, SOLO LECTURA):** `scripts/hgcash-duplicates-report.js` — agrupa `BankMovement`
  por `coelsaCode` y lista DEFINITIVOS (mismo coelsa cargado 2+ veces, con sobrante total a descontar) vs PROBABLES
  (mismo usuario+monto en ventana, a revisar). Correr: `node scripts/hgcash-duplicates-report.js`.
- **Mitigación inmediata recomendada:** poner hgcash en modo SOMBRA desde el panel hasta desplegar este fix.
- **Validado:** `node --check` OK (server.js, HgcashCharge.js, BankMovement.js, Comprobante.js, admin.js, script).
  Back necesita redeploy; panel, recargar.
- **PENDIENTE (próximos pasos pactados):** (2) comprobante PDF automático al pagar un retiro (API hgcash
  `GET /transactions/{id}/receipt`); (3) panel hgcash en tiempo real (saldo en vivo `GET /accounts` + entrantes/
  salientes en vivo por socket + destrabe de pagos colgados `GET /transaction/{id}/status`). NOTA: la API hgcash NO
  tiene listado de movimientos entrantes (sólo webhook) → la confiabilidad del webhook (regla WAF "Skip" en Cloudflare)
  es clave. Opción de fondo a evaluar: `checkouts` (links de cobro por cliente) eliminaría el matcheo de comprobantes.

### 61. FIX CRÍTICO retiro fantasma: el rechazo dejaba de acuñar saldo que el cliente nunca tuvo
- **Incidente:** un cliente pidió pago automático de $565.000 (lo tenía, se le pagó). Después solicitó
  $200.000 y $92.000 **sin tener fondos** (saldo real $991). Esos retiros igual generaron `PendingPayout`,
  y al darles **"Rechazar"** se le **devolvieron** $200.000 y $92.000 en fichas (DEPOSIT en JUGAYGANA) que
  hubo que sacar a mano. Capturas: JUGAYGANA mostraba DEPOSIT 200k/92k (la devolución) + WITHDRAW 200k/92k
  (la corrección manual), saldo siempre 991 → **no hubo descuento original**.
- **Causa raíz:** tras el pago grande, el saldo del listado **ShowUsers** de JUGAYGANA quedó **desactualizado
  (alto)**. Entonces (1) el chequeo de saldo de `/api/withdrawal/request` pasó con el saldo viejo, y (2)
  `jugaygana.withdrawFromUser` devolvió **falso éxito** (`WithdrawMoney` no chequea saldo; éxito = `success`
  o `transfer_id`) sin descontar nada. Se creó el `PendingPayout` **sin descuento real**. El **cancel
  re-acreditaba el monto completo a ciegas** (`depositToUser`), confiando en "el self-retiro ya descontó" →
  acuñaba fichas.
- **Fix (defensa en ambas puntas + flag de revisión; decisión owner: permitir pero marcar, no bloquear):**
  - **Al solicitar (`/api/withdrawal/request`):** tras `withdrawFromUser`, se relee el saldo
    (`getUserBalanceWithRetry`) y se exige que haya **bajado al menos el monto** (`debitConfirmed`). Se guardan
    `balanceBefore/balanceAfter/debitConfirmed` en el `PendingPayout`. Si no se confirma, **igual se crea** el
    pago pero queda marcado y se deja **nota interna** al agente ("verificá el saldo real antes de pagar; si
    rechazás, no se devuelven fichas solas").
  - **Al rechazar (`/api/admin/payouts/:id/cancel`):** si `debitConfirmed===false` → **NO devuelve fichas**;
    cancela y deja nota para devolver a mano si corresponde (`skippedRefund:true`). Pagos viejos
    (`debitConfirmed` null/undefined) **siguen con el comportamiento previo** (compatibilidad).
  - **Modelo `PendingPayout`:** nuevos campos `balanceBefore`, `balanceAfter`, `debitConfirmed` (default null).
  - **Panel (`adminprivado2026`):** el banner del retiro se pinta **rojo** + cartel "⚠️ Descuento NO confirmado"
    cuando `debitConfirmed===false`; el `confirm()` y el toast del rechazo aclaran que puede no devolver fichas.
- **Nota:** sólo cambia el camino de **rechazo** ante descuento no confirmado; **pagar** un retiro flageado no
  se bloquea (el agente verifica el saldo real). El riesgo de falso flag (lectura lenta) sólo cuesta que, si se
  rechaza ese retiro, la devolución se haga a mano.
- **Validado:** `node --check` OK (server.js, PendingPayout.js, admin.js). Back necesita redeploy; panel, recargar.

## Sesión 2026-06-22

### 60. Estrategia por voto reactivada (≤30%) + regalo ticket alto $3.000 + tablero de reactivación
- **Estrategia por voto (BonusStrategyConfig):** reactivada (estaba apagada en #57). Ahora **escalonada y
  capeada a 30%** (defaults 15% → 30%) y vigencia ≤2h. `BONUS_STRATEGY_DISABLED=false`; validación del POST
  `_step` capea percent ≤30 y duración ≤120min; el GET clampea para mostrar (por si quedó un singleton viejo
  50/100); modelo `BonusStrategyConfig` con `stepSchema` max 30 y defaults 15/30. El runtime ya estaba protegido
  por el cap de `activateChargeBonuses` (#58).
- **Regalo de reactivación TICKET ALTO ($3.000):** nuevo, dentro de `inactividadService`. Para clientes de
  ticket alto (ticket promedio ≥ `minTicketARS`, default $30.000) que dejaron de cargar ≥ `dias` (default 14):
  un **regalo de monto fijo ≤$3.000**, **máximo 1 vez por mes** (fireKey con mes ART), vigencia configurable
  (default 48h, máx 7d). Se entrega por **push** ("reclamá con soporte") y se registra como `PromoBonus`
  (`sourceRuleCode:'regalo_ticket_alto'`, `montoFijoARS`, percent 0). Si un cliente califica para el regalo,
  ese tick recibe el regalo en lugar del bono %. La agregación de inactividad ahora trae también total+cantidad
  de cargas (para el ticket promedio). Config en `inactividadConfig.regaloTicketAlto` (defaults + caps en
  `mergeInactividadConfig`, tope `REGALO_TA_MAX_ARS=3000`). Apagado por defecto.
- **Banner de bono:** `_getActivePromoBonus` ahora filtra `percent > 0` → los regalos (percent 0) no aparecen
  como "0%" en el banner de "% en la carga"; se entregan por push/soporte y se trackean aparte.
- **Tablero de seguimiento de reactivación:** nuevo `GET /api/admin/reactivacion/stats?days=` (solo admin
  general) que agrega TODOS los `PromoBonus` por `sourceRuleCode` y por día: **enviados** (creados),
  **reclamados** (status used), tasa de reclamo, activos, e **ingreso** (cargaMonto de los reclamados). En el
  panel, sección **Inactivos** → card "📊 Seguimiento de estrategias de reactivación" (tarjetas + tabla por
  estrategia + serie por día). Los regalos se reclaman con soporte (no se marcan used solos) → para esos se
  mira "Enviados". La sección Inactivos ahora también tiene la card "💎 Regalo para clientes de ticket alto"
  para activar/configurar; el input de % de la escalera y la vigencia se capean en la UI (30% / 2h).
- **Validado:** `node --check` OK (server.js, inactividadService.js, BonusStrategyConfig.js, admin.js).
  Back necesita redeploy.

### 59. Analítica de historias de influencer: conversión, retención y ranking por score combinado
- **Pedido:** análisis más detallado de historias por influencer — conversión por historia, retención por
  historia, y un **ranking de influencers** (mejor→peor) según retención de clientes fieles, ticket promedio,
  ROAS promedio y costo por click. Clave: una historia de un influencer puede ser rentable y otra del MISMO
  influencer no, así que se necesita ver historia por historia + el influencer agregado + el ranking.
- **Backend (`publisherAnalyticsService.js`):**
  - `getInfluencerStoryAnalysis` enriquecido: por historia (y en totales) ahora calcula **conversión**
    (registros→clientes), **clientes fieles** (≥5 cargas, count + %), **clientes activos** (cargaron ≤7d,
    count + %), **ticket promedio**, **clicks** y **CPC** (costo/clicks). Trackea la última carga por usuario.
  - Clicks: `CampaignClick` es por campaña (no por influencer) y TTL 90d → se atribuyen por ventana horaria
    igual que los usuarios; en historias de +90d puede no haber dato. Aclarado en la UI.
  - Nuevo `getInfluencerStoriesRanking(campaignCode)` + helper `_influencerScore(totals)`: score 0-100
    **combinado balanceado** (decisión owner): ROAS 35% + retención de fieles 30% + ticket 20% + CPC 15%.
    Normaliza cada métrica con topes fijos (`INF_ROAS_CAP=2`, `INF_TICKET_CAP=50000`, `INF_CPC_CAP=2000`);
    CPC sin clicks → neutro 0.5 (no castiga historias viejas). Ordena por score desc (desempate por neto).
- **Endpoint:** `GET /api/admin/influencer-stories/ranking?campaign=CODE` (adminMiddleware).
- **Panel (`adminprivado2026`):**
  - Tabla de historias (modal 📖 Historias) ampliada con columnas Conv. / Fieles / Activos / Ticket / CPC,
    en filas, "antes de la 1ª historia" y total.
  - Pestaña "🎬 Por influencer" → botón **"🏆 Ranking por historias"** que abre `influencerRankingModal`:
    tabla **ordenable** por cualquier columna (score, ROAS, fieles, activos, ticket, CPC, conversión, clientes,
    neto, #historias), con medallas 🥇🥈🥉 y el desglose del score. Funciones `openInfluencerRanking`/
    `rankSortBy`/`renderInfluencerRankingTable`/`closeInfluencerRankingModal`.
- **Validado:** `node --check` OK (server.js, publisherAnalyticsService.js, admin.js). Back necesita redeploy.

## Sesión 2026-06-21

### 58. Reembolsos vueltos a 20/10/5 (editables) + tope global 30% en TODO bono + limpieza de bonos viejos
- **Reembolsos:** el owner pidió **volver a 20% diario / 10% semanal / 5% mensual** (revierte el 8/3/3 de la #56),
  PERO manteniendo la edición desde el panel. Solo se cambió `REFUND_PCT_DEFAULTS` a `{20,10,5}` en server.js
  (+ fallback en refunds.js y placeholders del HTML). El mecanismo de Config `refundPercents` + card del panel
  (solo admin general) queda igual: si el owner nunca toca el panel, rige 20/10/5.
- **Tope global de bono 30%/2h:** `notificationRulesService.activateChargeBonuses` (el 3er punto que crea
  PromoBonus, usado por reglas de notificación con chargeBonus) ahora clampea `percent ≤30` y `durationMinutes ≤120`.
  Con esto, los TRES puntos que crean bonos quedan capeados: inactividad (≤30/2h), encuesta (bono apagado),
  activateChargeBonuses (≤30/2h). No queda ningún motor que pueda dar >30%.
- **Limpieza de bonos viejos (one-shot):** migración en `initializeData` (flag `migration_clear_old_promobonus_done`)
  que VENCE todos los `PromoBonus` activos al arrancar. Como todos los PromoBonus son automáticos (los bonos
  manuales del agente van directo a JUGAYGANA), esto deja la pizarra limpia: se sacan los 50%/100% viejos de
  encuesta/estrategia y el motor capeado de inactividad los repuebla. Corre UNA sola vez; los bonos nuevos no se tocan.
- **Reactivación de gente:** el motor de Inactividad ES la herramienta de reactivación (push + bono al que no
  carga hace ≥7d), ya capeado a 30%/2h. No se agregó otro motor: el tope 30% aplica a cualquier bono automático.
- **Validado:** `node --check` OK (server.js, notificationRulesService.js, refunds.js). Back necesita redeploy.

### 57. Estrategia de bonos reordenada: bono SOLO a inactivos (no carga ≥7d), ≤30% y ≤2h
- **Pedido del owner:** hoy se da mucho bono automático a gente ACTIVA y los bonos duran "miles de minutos"
  (caso visto: 50% · vence en 3774 min · "regla inactividad"). Querían: gente ACTIVA (cargó hace <7d) NO recibe
  bono automático, solo notificaciones de enganche según su plan; gente INACTIVA (no carga hace ≥7d) sí, pero
  bono **≤30%** y reclamable **≤2h** (después desaparece el botón solo).
- **Decisiones (vía preguntas):** escalera **7d → 30%** y **14d → 30%** (sin regalo); **apagar** los bonos de
  los motores que apuntan a gente activa (encuesta + estrategia por voto).
- **Motor de inactividad (`src/services/inactividadService.js`) — reescrito:**
  - Segmenta por **última CARGA real** (Transaction type:'deposit', excluye regalos/devoluciones), NO por último
    ingreso (`lastLogin`) como antes. Inactivo = su última carga fue hace ≥ `minDias`. Una sola agregación.
  - **Topes duros en código:** bono `MAX_BONUS_PERCENT=30`, vigencia `MAX_VIGENCIA_HORAS=2` (clampea aunque la
    config diga más). `fireKey` ahora usa el día de la última carga (si vuelve a cargar y se ausenta, reinicia).
  - Recibe el modelo `Transaction` (server.js `_runInactividadTick` lo pasa). Mensajes cambiados a "hace X días
    que no cargás… dura 2 horas".
- **Defaults/caps de config (`server.js`):** `INACTIVIDAD_DEFAULTS` ahora 7d/14d a 30% y `bonoVigenciaHoras:2`.
  `mergeInactividadConfig` clampea `percent ≤30` y `bonoVigenciaHoras ≤2` (constantes `REFUND_INACT_MAX_PCT=30`,
  `REFUND_INACT_MAX_VIG_HORAS=2`). La card de stats de Inactivos ahora cuenta por **última carga** (coherente).
- **Apagados (bonos a gente activa):**
  - **Encuesta (`encuestaService.cohortWeek`):** se quitaron los slots de BONO (`bDays = []`). La encuesta ahora
    manda SOLO incentivos de enganche ("jugá, divertite, estamos cargando"). Reversible: volver a `bonusDays(bonoN)`.
  - **Estrategia de bonos por voto (`_runBonusStrategy`):** neutralizada con `BONUS_STRATEGY_DISABLED=true`
    (early-return). El panel/endpoints quedan; no dispara bonos.
- **Las "notificaciones normales por plan"** (reglas PLAN-ACTIVO/NORMAL/SUAVE en notificationRulesService) ya eran
  `bonus:none` (puro enganche) → se mantienen como están. No hay otro motor automático de bono.
- **OJO (config existente):** los topes (30%/2h) se aplican solos al leer la config aunque en producción haya
  quedado la vieja (50%/72h). Pero los **pasos** guardados (ej. si había un 3er paso de regalo $5.000 a 30d) se
  conservan hasta que el owner entre a la sección **Inactivos** y guarde, o se fuerce. Los bonos YA creados
  (ej. el de 50%/63h) siguen vigentes hasta vencer/usarse — los NUEVOS ya salen capeados.
- **Validado:** `node --check` OK (server.js, inactividadService.js, encuestaService.js). Back necesita redeploy.

### 56. Reembolsos: bajados a 8/3/3 + porcentajes EDITABLES desde el panel (solo admin general)
- **Pedido:** bajar los reembolsos (eran 20% diario / 10% semanal / 5% mensual) a **8% diario, 3% semanal,
  3% mensual**, y poder cambiarlos fácil desde el panel sin tocar código (solo el admin general).
- **Backend (`server.js`):** los % dejan de estar hardcodeados. Nuevo `Config['refundPercents']` con helper
  `getRefundPercents()` (defaults `{daily:8, weekly:3, monthly:3}`, clamp 0-100). Lo usan `/api/refunds/status`
  y los 3 claims (`/api/refunds/claim/{daily|weekly|monthly}`) → el monto y el campo `percentage` salen del
  config. Nuevos endpoints **`GET/POST /api/admin/refund-percents`** (authMiddleware+adminMiddleware **+ check
  explícito `role==='admin'`** → SOLO admin general; depositor/withdrawer/comunidad reciben 403).
- **Cliente (`public/js/refunds.js` + `index.html`):** los % del modal salen ahora de `status.percentage`
  (no hardcodeados). Se sacaron los "20%/10%/5%" estáticos de los tooltips y los botones del modal unificado
  ahora tienen `<span id="unified*Pct">` que `updateRefundLabels()` actualiza con el valor real.
- **Panel (`adminprivado2026`):** nueva card "🎁 Porcentajes de reembolso" en COMANDOS (se oculta si no sos
  admin general, igual que la card de hgcash). Funciones `loadRefundPercents()`/`saveRefundPercents()`.
- **Nota:** al estar en Config, el valor sobrevive a redeploys. Si nunca se setea, usa los defaults 8/3/3.
- **Validado:** `node --check` OK (server.js, admin.js, refunds.js). Back necesita redeploy; front, recargar.

### 55. FIX Comunidad: re-aviso cuando un cliente derivado vuelve a escribir
- **Síntoma:** al derivar a alguien a Comunidad llega el aviso + badge, pero si el agente lo atiende una vez y
  pasa a "Abiertos", cuando ese cliente responde NO vuelve a avisar → el chat se pierde y se generan demoras
  en Comunidad porque el agente está respondiendo en "Abiertos".
- **Fix backend (`server.js`):** nuevo helper `maybeNotifyComunidadActivity(userId, username)` — cuando un
  cliente cuyo `ChatStatus.status==='comunidad'` manda un mensaje (rama HTTP `/api/messages/send` y socket
  `send_message`), emite `notifyAdmins('comunidad_activity', {userId, username})`. Fire-and-forget, no frena
  la entrega del mensaje.
- **Fix panel (`admin.js`):** nuevo handler `socket.on('comunidad_activity')` → si el agente (admin/comunidad)
  NO está en la pestaña Comunidad, re-avisa (badge + sonido + toast). `bumpComunidadAlert(userId, kind)` ahora
  cuenta **chats distintos** (Set `_comunidadSeenUsers`, no infla con un cliente que escribe mucho) y tiene
  **throttle de 3s** en el aviso sonoro. La derivación pasa `(userId,'derive')`; la re-actividad `(userId,'activity')`.
  Al entrar a la pestaña Comunidad se limpia el set.
- **Validado:** `node --check` OK (server.js, admin.js). Back necesita redeploy; front, recargar el panel.

## Sesión 2026-06-20

### 54. FIX rol comunidad: se deslogueaba al dar F5 / recargar la página
- **Síntoma:** el Admin Comunidad perdía la sesión al refrescar (F5) o reiniciar la página y tenía que
  loguearse de nuevo. Con admin/depositor/withdrawer/publisher_admin NO pasaba (quedaban logueados).
- **Causa raíz:** la persistencia de sesión del panel va por la cookie httpOnly `admin_api_session`. Había
  DOS listas de roles que omitían `comunidad`:
  1. **Login** (server.js L3128 normal y L3870 por OTP): la cookie solo se seteaba para
     `['admin','depositor','withdrawer','publisher_admin']` → comunidad nunca recibía la cookie.
  2. **`GET /api/admin/me`** (L3299, el endpoint que rehidrata la sesión al cargar la página): rechazaba a
     `comunidad` (403) aunque tuviera cookie → logout igual.
- **Fix:** se agregó `'comunidad'` a las 3 listas (login, login-OTP, /api/admin/me). Ahora recibe la cookie
  al loguearse y `/api/admin/me` la acepta → la sesión sobrevive al F5 como el resto de los roles admin.
- **Validado:** `node --check` OK (server.js). Back necesita redeploy.

### 53. FIX pago automático hgcash: 403 "No tienes acceso a esta cuenta" al cambiar de cuenta/token
- **Síntoma:** tras cambiar de cuenta hgcash (token nuevo en `HGCASH_API_TOKEN`), el pago directo
  automático (cash-out) fallaba con `HTTP 403 {"error":"No tienes acceso a esta cuenta"}`.
- **Causa raíz:** el cash-out manda el `accountId` de NUESTRA cuenta a debitar, que vivía cacheado en
  `Config['hgcash'].accountId`. Ese valor era de la cuenta VIEJA y el token nuevo no tiene acceso a ella.
  Trampa que dejaba clavado: (1) `ensureHgcashAccountIdSaved` solo guardaba `if (!cfg.accountId)` → NUNCA
  sobreescribía el viejo, aunque entraran movimientos de la cuenta nueva; (2) el panel NO tiene campo para
  editar/limpiar el `accountId` (solo accountName/cbu/mode/window/enabled) → no se podía corregir desde la UI;
  (3) `resolveHgcashAccountId` priorizaba `cfg.accountId` (viejo) sobre los movimientos recientes.
- **Fix (fuente de verdad = el token):** se usa el endpoint `GET /accounts` de hgcash (lista las cuentas a
  las que el TOKEN actual tiene acceso) para resolver el `accountId`. Así, al cambiar de cuenta/token, se
  actualiza solo y nunca más salta el 403.
  - `src/services/hgcashService.js`: nueva función `getAccounts()` (GET /accounts, Bearer del token).
  - `server.js` `resolveHgcashAccountId({force})`: 1) pregunta a la API y elige la cuenta por moneda
    (`cfg.currency`, default ARS) + estado "Operativa", y la cachea en config; 2) fallback al `accountId`
    cacheado; 3) fallback al último `BankMovement`. `force:true` ignora el cache (para reintentar tras 403).
  - `server.js` `POST /api/admin/payouts/:id/pay`: auto-recuperación — si el cash-out devuelve **403**,
    fuerza re-resolver el accountId desde la API y reintenta UNA vez con la cuenta correcta. El `externalID`
    es el mismo (= payout.id) → idempotente, no paga dos veces aunque el primer intento hubiera entrado.
- **Nota:** no requiere acción manual del owner — con el token nuevo en SSM, el accountId correcto se
  resuelve solo en el próximo pago. (Opcional pendiente: exponer el accountId en el panel para visibilidad.)
- **Validado:** `node --check` OK (server.js, hgcashService.js). Back necesita redeploy.

## Sesión 2026-06-19

### 52. FIX CRÍTICO rol comunidad: faltaba en enum Message.senderRole (rompía responder/cerrar/etc.)
- **Síntoma:** el Admin Comunidad no podía responder mensajes ni operar; error "Validación: `comunidad` is not a
  valid enum value for path `senderRole`" y toasts "[object Object]".
- **Causa raíz:** `Message.senderRole` tenía enum `['user','admin','depositor','withdrawer','system']` SIN `comunidad`.
  Los mensajes se guardan con `senderRole: req.user.role` / `socket.role` (server.js L5340, L7157, L11337), así que
  cualquier acción del comunidad que cree un mensaje (responder por socket/HTTP, cerrar chat) fallaba la validación.
- **Fix:** agregado `'comunidad'` al enum `Message.senderRole`.
- **Auditoría completa (pedida por el owner):** se revisaron TODOS los enums de TODOS los modelos. Los únicos campos
  de ROL son `User.role` (ya con comunidad), `Message.senderRole` (corregido) y `Message.receiverRole`
  (`['user','admin']`: comunidad nunca es receptor → ok). `Transaction.adminRole` no tiene enum. Los 3 únicos
  guardados dinámicos de rol (L5340/L7157/L11337) quedan cubiertos. Verificado a mano cada acción del comunidad
  (responder socket/HTTP, depósito, bonus, cargar saldo/info, cargar mensajes, CBU, cerrar chat, derivar) → todas OK.
- **Validado:** `node --check` OK (server.js, Message.js).

### 51. FIX devolución de bonus suelto + retiro mínimo $4.999
- **Bug (devolución como fichas en vez de bonus):** si el cliente tenía un BONUS SUELTO (botón Bonus / fueguito,
  `type:'bonus'`) y lo quiso retirar, al rechazar volvía como fichas normales. Causa: la detección solo miraba la
  última CARGA (`type:'deposit'` con campo `bonus>0`); un bonus suelto es `type:'bonus'` y además se guarda **sin
  `userId`** (solo `username`).
  - **Fix:** la detección del "último crédito" ahora considera `type` ∈ `['deposit','bonus']` y busca por
    `userId` **O** `username`. Si el último crédito es `type:'bonus'` → todo ese monto es bonus; si es carga con
    bonus → el campo `bonus`. Capeado al monto del retiro. (server.js, endpoint `payouts/:id/cancel`.)
- **Retiro mínimo $4.999:** no se puede solicitar un retiro menor a $4.999.
  - Backend: `/api/withdrawal/request` y `/api/movements/withdraw` ahora exigen `>= 4999`.
  - Frontend (`withdraw.js` + `index.html`): validación del form a $4.999, `min` del input, y el cartel de saldo
    bajo ahora dice "El retiro mínimo es de $4.999". (La carga manual del agente NO tiene este límite.)
- **Nota:** el cliente del caso reportado ya recibió la devolución vieja (como fichas); el fix aplica de acá en más.
- **Validado:** `node --check` OK (server.js, withdraw.js).

### 50. FIX rol comunidad: "Error cargando mensajes" / no veía chats
- **Síntoma:** el Admin Comunidad veía la LISTA de chats pero al abrir uno daba "Error cargando mensajes" (cruz roja)
  y el tiempo real no funcionaba.
- **Causa:** varios chequeos de rol en server.js usaban el array literal `['admin','depositor','withdrawer']` SIN
  `comunidad` → 403 en cargar mensajes y al traer info del usuario, y el socket no lo trataba como agente.
- **Fix:** se reemplazaron TODAS las ocurrencias de `['admin','depositor','withdrawer']` por
  `['admin','depositor','withdrawer','comunidad']` en server.js. Cubre: `GET /api/messages/:userId` (L5171),
  `POST /api/messages/send` (L5326), `GET /api/users/:userId` (info del chat), cookie de panel, protección de
  borrado de admins, conteo de admins, y los 4 handlers de Socket.IO (authenticate/join_admin_room/join_chat_room/
  send_message). Ninguno da acceso a Pagos (eso sigue gateado por withdrawerMiddleware / checks de 'payments').
- **Validado:** `node --check` OK (server.js).

### 49. Oferta "100% recuperación" post-carga + etiqueta "NO Comunidad" + fix SLA auto-carga + fix UI pestañas
- **Mensaje de recuperación tras carga:** después de una carga (manual `/api/admin/deposit` o automática
  `hgcashAutoCarga`) se envía un mensaje ofreciendo el 100% de recuperación para que entre a la Comunidad.
  Editable desde COMANDOS: **`/sys_recover_100`** (si se vacía, no se envía). Helper `maybeSendRecoveryMessage(user)`.
  - **Anti-spam:** NO se envía si el cliente tiene la etiqueta `comunidad` (ya está) o `no comunidad` (ya dijo que no).
    En ese caso solo recibe el mensaje normal de depósito.
- **Etiqueta predefinida "NO Comunidad":** botón rápido **"+ NO Comunidad"** al lado de "+ Comunidad" en el chat,
  para marcar a quien no quiere entrar y dejar de ofrecerle. Chip gris en la lista (vs verde de 'comunidad').
- **Fix SLA (Demoras):** cuando un comprobante se auto-cargaba, el chat quedaba como "sin respuesta" con demoras
  largas (la carga es automática, no la tomaba como respuesta). Ahora `hgcashAutoCarga` llama a `delayClockResolve`
  (responded:true, via:'auto_carga') al acreditar → frena el reloj. La carga manual ya lo hacía (L6205).
- **Fix UI pestañas de Chats:** con 4 pestañas (Abiertos/Comunidad/Cerrados/Pagos) la última quedaba tapada y no se
  podía scrollear. CSS `.tabs` ahora tiene `overflow-x:auto` y `.tab-btn` `flex:0 0 auto` + `white-space:nowrap`
  (cada pestaña a su ancho, la fila scrollea horizontalmente).
- **Validado:** `node --check` OK (server.js, admin.js).

### 48. Botón "Descartar" para limpiar pagos pendientes viejos (sin avisar ni devolver)
- **Caso:** quedaron `PendingPayout` viejos en `pending_review` (de cuando el pago automático no andaba y se
  dio la orden de NO marcarlos). Ya se pagaron en su momento y el cliente siguió jugando. No sirve "Pagar con
  otro banco" (avisaría al cliente) ni "Rechazar" (devolvería fichas que no corresponden).
- **Solución:** botón **🗑️ Descartar** en el banner del retiro, **solo visible para el admin general**. Endpoint
  `POST /api/admin/payouts/:id/dismiss` (withdrawerMiddleware + check `role==='admin'`): marca el payout
  `cancelled` con `paidVia:'dismissed'`, `chipsReturned:false` y nota de auditoría. **NO** devuelve fichas, **NO**
  llama a hgcash, **NO** envía ningún mensaje al cliente. Reclamo atómico desde `pending_review`/`failed`.
- **Uso:** abrir el chat de cada cliente afectado → el banner del retiro muestra "🗑️ Descartar" (solo admin) →
  confirma → el cartel desaparece sin avisar nada. Es para limpieza puntual de pagos viejos ya resueltos.
- **Validado:** `node --check` OK (server.js, admin.js).

### 47. Sección de chat "Comunidad" + rol "comunidad" + etiquetas en la lista de chats
- **Rol nuevo `comunidad`:** clon de `depositor` (mismas funciones: cargas, bonus, fire-bonus) + ve la sección
  Comunidad − NO ve Pagos. Agregado a: enum `User.role`, `ADMIN_ROLES`, `adminMiddleware`, `depositorMiddleware`
  (NO `withdrawerMiddleware`), `validRoles` (x3: crear/editar usuarios), `isAgent` (User.js), y al `<select>` de crear
  admin (index.html). Labels y detección de "rol admin" en el panel (`getMessageType`, `isAdminUser`, `getRoleLabel`).
- **Sección "Comunidad":** nuevo valor `status:'comunidad'` en `ChatStatus`. Pestaña al lado de Abiertos, visible solo
  para `admin` y `comunidad` (`setupRoleBasedUI`). Endpoint `POST /api/admin/send-to-community` (clon de send-to-payments):
  setea `status:'comunidad'`, manda mensaje editable `/sys_community` al cliente, emite `chat_moved → to:'comunidad'`.
  Botón "Derivar a Comunidad" (verde) en Abiertos para admin/depositor/comunidad; en la pestaña Comunidad el botón
  pasa a "Enviar a Abiertos" (sendToOpen).
- **Visibilidad backend** (`GET /api/admin/conversations`): depositor bloqueado de `payments` Y `comunidad`;
  comunidad bloqueado de `payments`; withdrawer solo `payments`. El pipeline ya soporta cualquier status.
- **Alerta visible:** al derivar a Comunidad, el agente comunidad (y admin) recibe sonido + toast + notificación del
  navegador + **badge rojo con contador en la pestaña Comunidad** (se limpia al entrar a la pestaña). Helpers
  `bumpComunidadAlert`/`renderComunidadBadge`/`clearComunidadAlert`. La alerta NO molesta a depositor/withdrawer.
- **Bloqueo de re-derivación:** si el cliente YA tiene la etiqueta `comunidad`, `send-to-community` devuelve 400 (decisión:
  la etiqueta se pone SOLO a mano con "+Comunidad"; derivar NO la agrega).
- **Etiquetas en la lista de chats (#6):** `GET /api/admin/conversations` ahora proyecta `tags`; `renderConversations`
  pinta los chips de etiqueta en cada tarjeta (verde si es 'comunidad', dorado el resto) — sin entrar al chat.
- **Mensaje editable `/sys_community`:** sembrado en `systemCmds` (si se vacía, no se envía, vía renderSystemCommand).
- **Sin romper nada:** un chat en Comunidad NO se reabre solo cuando el cliente escribe (el reopen solo aplica a `closed`);
  `send-to-open` lo devuelve bien a Abiertos. SLA: los chats de comunidad se tratan como cola 'cargas' y NO aparecen en
  "esperando ahora" (no se agregó al `$in`), sin romper el tracking existente.
- **Validado:** `node --check` OK (server.js, ChatStatus.js, User.js, admin.js).
- **Pendiente tuyo:** crear una cuenta con rol "Admin Comunidad" desde el panel; redeploy del back (siembra `/sys_community`
  y activa el endpoint); recargar el panel.



### 44. Movimientos hgcash: mostrar CBU origen + destino + usuario del pago
- **Pedido:** en la tabla de "Movimientos del banco" (sección Comandos/Config), al hacer un pago
  saliente sólo se veía el CBU de origen. Se quería ver origen Y destino, y a qué usuario se le pagó.
- **Back (`GET /api/admin/hgcash/movements`):** los `BankMovement` salientes (`direction:'Outbound'`)
  se enriquecen con el `PendingPayout` correspondiente (match por `externalId == payout.id` o por
  `hgTransactionId`) → se adjunta `payoutUsername` y, si faltan, `toCBU`/`toName` desde el payout.
- **Front (`loadHgcashMovements` + tabla en index.html):** nuevas columnas **Destino** y **CBU destino**;
  la columna **Usuario** ahora usa `matchedUsername` (cargas entrantes) o `payoutUsername` (pagos salientes).
  Tabla pasó de 8 a 10 columnas (colspans y min-width actualizados).

### 43. Comandos vacíos = NO enviar ese mensaje automático
- **Pedido:** hoy los comandos `/sys_*` (mensajes automáticos) sólo se podían editar; ahora, si se
  deja el comando VACÍO desde el panel, ese mensaje no debe enviarse.
- **Antes:** `renderSystemCommand` con respuesta vacía → caía al **fallback hardcodeado** (lo opuesto a lo pedido).
- **Ahora:** `renderSystemCommand(name, fallback, vars)` devuelve **`null`** si el comando EXISTE (activo)
  pero su `response` está vacío → el caller no crea ni emite el mensaje. Si el comando NO existe (instalación
  nueva pre-seed) sigue usando el fallback. Helper gemelo `resolveSysContent(cmd, fallback)` para los flujos
  que hacían `Command.findOne` directo.
- **Cubre:** `/sys_deposit`, `/sys_deposit_bonus`, `/sys_reminder`, `/sys_install_app`, `/sys_withdrawal`,
  `/sys_bonus`, `/sys_cbu` (omite el descriptivo, igual manda el CBU para copiar), `/sys_welcome`,
  `/sys_withdrawal_request` (igual mueve el chat a Pagos), `/sys_install_bonus`, `/sys_payout_paid`, y la
  carga automática hgcash (`/sys_deposit`). El CRUD ya guardaba `response: ''` sin problema.
- **Nota:** desactivar el toggle (isActive:false) sigue cayendo al fallback; lo que apaga el envío es DEJARLO VACÍO.

### 42. Mensaje "pago enviado" automático en el pago por API (hgcash) — editable /sys_payout_paid
- **Pedido:** que el pago automático por hgcash mande el mensaje de "pago enviado" (hoy se mandaba a mano con `/5`).
- **Cómo:** nuevo comando del sistema **`/sys_payout_paid`** (sembrado en `systemCmds`, editable desde Comandos).
  `notifyPayoutPaid` ahora renderiza ese comando (var `${amount}`); si se vacía, no envía nada.
- **Se dispara en:** webhook hgcash `DONE` (`handlePayoutStatusWebhook`), el caso en que el cash-out vuelve
  `DONE` en el acto desde `POST /payouts/:id/pay` (antes NO avisaba), y "Pagar con otro banco" (#41).
- **Migrá tu texto de `/5` a `/sys_payout_paid`** una vez (copiá el contenido en Comandos).

### 41. Rechazar pago = devolver fichas + botón "Pagar con otro banco"
- **Pedido:** al RECHAZAR un pago desde el panel, devolver al cliente las fichas que se le habían
  descontado (el self-retiro ya descuenta en JUGAYGANA). Y, como a veces se paga desde otro banco,
  agregar esa opción aparte (sin devolver fichas).
- **`POST /payouts/:id/cancel` (Rechazar):** reclamo atómico `pending_review|failed → cancelled` (anti doble
  devolución), luego re-acredita el monto en JUGAYGANA (`jugaygana.depositToUser` con `jugayganaUserId`),
  registra `Transaction` (`metadata.source:'payout_refund'`), emite `balance_updated` y nota admin-only. Si la
  devolución falla, deja nota "devolvé el saldo a mano" (no re-intenta para no duplicar). Devuelve `chipsReturned`.
- **`POST /payouts/:id/pay-other-bank` (NUEVO):** marca `paid` con `paidVia:'other_bank'`, SIN tocar hgcash y
  SIN devolver fichas; manda el aviso `/sys_payout_paid`. Botón "🏦 Pagar con otro banco" en el banner del chat.
- **Modelo `PendingPayout`:** nuevos campos `paidVia` ('hgcash'|'other_bank'), `chipsReturned` (bool), `refundTxId`.
- **Panel:** banner de pago ahora tiene 3 acciones: **💸 Pagar** (auto hgcash) · **🏦 Pagar con otro banco** ·
  **↩️ Rechazar (devolver fichas)**. Confirmaciones y toasts actualizados.

### 40. Etiqueta rápida "Comunidad" (1 clic) en el chat del panel
- Botón **"+ Comunidad"** al lado de "Agregar" en la barra de etiquetas del chat → `quickAddChatTag('Comunidad')`
  (carga el input y reusa `addChatTag`). Se normaliza a minúsculas en el back (queda `comunidad`), como el resto.

### 45. Devolución de fichas (#41) NO cuenta como ingreso/carga en reportes
- La devolución por retiro rechazado registra `Transaction type:'deposit'` con `metadata.source:'payout_refund'`
  (para auditoría). Para que esa plata —que nunca entró— no infle los reportes, se excluye `payout_refund` de:
  `publisherAnalyticsService` (agregado a `GIFT_SOURCES`), **Central → Ingresos** (`/api/admin/central/ingresos`)
  y **Estadísticas** (`/api/admin/datos`). El resto de queries de depósitos (reembolsos/fueguito) no se tocó.

### 46. Devolución de fichas dividida: bonus de la última carga vuelve como BONUS
- **Pedido:** al devolver las fichas (rechazo de pago), si la ÚLTIMA carga del cliente incluyó bonus,
  devolver esa porción como BONUS y el resto como fichas comunes.
- **Regla (acordada):** `bonusPart = min(bonus_de_la_última_carga, monto_retiro)` (capeado), `chipsPart = resto`.
  La parte fichas va por `jugaygana.depositToUser`; la parte bonus por `jugaygana.creditUserBalance`
  (mismo camino que un bonus normal → mantiene tratamiento de bonus en JUGAYGANA).
- **Seguridad del monto:** el TOTAL siempre = monto del retiro (no devuelve de más ni de menos).
  Dato del bonus: `Transaction.bonus` de la última `Transaction type:'deposit'` (refleja lo realmente acreditado).
- **Falla parcial (2 llamadas a JUGAYGANA):** cada parte con sus reintentos; si una falla, NO se reintenta a
  ciegas (no duplica) y queda **nota interna admin-only** detallando qué falta devolver a mano. `chipsReturned`
  sólo queda `true` si entraron AMBAS partes.
- **Reportes:** ambas partes se registran como `Transaction type:'deposit'` con `metadata.source:'payout_refund'`
  (+ `refundKind:'bonus'|'chips'`), así siguen excluidas de Ingresos/Estadísticas/analítica (#45).
- **Nota interna al agente:** en éxito detalla el split ("$X como BONUS + $Y en fichas"); en parcial, qué faltó.

- **Validado:** `node --check` OK (server.js, admin.js, PendingPayout.js, publisherAnalyticsService.js).
- **Para activar el pago automático real seguís necesitando `HGCASH_API_TOKEN` en SSM (sin cambios).**
- **Acordate de migrar el texto de tu comando `/5` a `/sys_payout_paid` desde Comandos.**

## Sesión 2026-06-17

### 38. Pago AUTOMÁTICO de retiros (cash-out hgcash), confirmado por el agente
- **Pedido:** que el retiro se pague automático al CBU del cliente, pero SIEMPRE verificado y
  confirmado antes por un agente. El agente confirma → se paga solo.
- **Flujo:** el self-retiro (ya descuenta JUGAYGANA) ahora crea un `PendingPayout` (status
  `pending_review`) con monto + titular + CBU/alias. En el chat del cliente aparece un banner
  "💸 RETIRO PENDIENTE: $X · titular · CBU/alias" con botones **Pagar** / **Rechazar**. Al confirmar:
  resuelve el CBU/CVU de 22 díg. (si vino alias, lo busca con `/alias-lookup`), llama a hgcash
  `POST /transactions` (cash-out) con `externalID = payout.id` (idempotencia) y `webhookUrl`. Estado:
  `paying` → webhook `DONE` → `paid` + aviso al cliente; `ERROR/CANCELLED` → `failed` + aviso admin.
- **Componentes:** `src/services/hgcashService.js` (createCashOut + lookupAlias, axios + Bearer
  `HGCASH_API_TOKEN`), `src/models/PendingPayout.js`, endpoints `GET /api/admin/payouts`,
  `POST /api/admin/payouts/:id/pay`, `/cancel` (withdrawerMiddleware), rama TRANSACTION_REQUEST en
  el webhook `/api/hgcash/webhook` (`handlePayoutStatusWebhook`), auto-captura del `accountId` desde
  los movimientos. Banner + funciones `payPayout`/`cancelPayout` en el panel.
- **Para activar:** cargar `HGCASH_API_TOKEN` (token `cash_...` del dashboard hgcash) en SSM. Sin él,
  el botón avisa "pago automático no configurado, pagá manual" (dormido, no rompe nada). El accountId
  se auto-captura del primer movimiento entrante (o se setea en config).
- **Seguridad:** el AGENTE es el filtro (verifica y confirma cada pago); reclamo atómico
  pending_review→paying (no doble pago); idempotencia por externalID. El saldo en JUGAYGANA ya se
  descontó en el self-retiro.
- **Validado:** `node --check` OK (server.js, hgcashService.js, PendingPayout.js, admin.js).

### 37. hgcash: match por N° de transacción == coelsa (funciona con CUALQUIER banco)
- **Problema:** comprobantes de otros bancos (ej. BNA) no auto-cargaban. Causa: muchos comprobantes
  muestran el DESTINATARIO pero NO el nombre del que ENVÍA → el match por "nombre de origen" fallaba.
  Además la cuenta destino real ("LA DELFI S.R.L." / alias URBANATRADE) no coincidía con la config vieja.
- **Hallazgo clave:** el comprobante trae "Número de transacción" y el movimiento del banco trae el
  MISMO valor en `coelsaCode` (ej. `3D5W612E6Z8WR04Q2GXYWR`). Es un match DEFINITIVO.
- **Fix:** nuevo `_comprobanteMatchesMovement(comprobante, movement, cfg)` con 2 criterios (además del
  monto): (1) **N° de transacción del comprobante == coelsaCode/externalID del movimiento** (definitivo,
  no necesita el nombre del remitente ni la config de cuenta → sirve para cualquier banco); (2) fallback
  por **nombre de origen + destino consistente** (el destino se valida contra el `toName`/`toCBU` REAL del
  movimiento, no contra la config → funciona con cualquier cuenta hgcash). Ambos matchers (desde
  comprobante y desde movimiento) usan este helper. Se quitó la dependencia de la config `accountName`.
- **Limitación:** si un comprobante NO muestra ni el N° de transacción ni el nombre del remitente, queda
  manual (no hay clave común confiable). Cubre la gran mayoría de transferencias por CBU/CVU (traen coelsa).
- **Validado:** `node --check` OK. Para probar: transferencia NUEVA + comprobante (la vieja $174.000 que
  quedó pendiente, cargala manual: reenviar el comprobante lo detecta como duplicado, correctamente).

### 36. Causa raíz de "auto-carga falla pero manual funciona": el lookup flaky
- **Diagnóstico:** el error "JUGAYGANA está respondiendo intermitente — el usuario existe pero no
  podemos confirmarlo" sale en `jugaygana.js:843-850`, en el **lookup** (ShowUsers) que `depositToUser`
  hace ANTES del DepositMoney. O sea: el depósito NUNCA se intentó → reintentar es seguro para ese caso.
  La carga manual usaba el mismo camino; funcionó por timing (JUGAYGANA es intermitente).
- **Fix de raíz:** `depositToUser(username, amount, description, jugayganaUserId=null)` ahora acepta el
  ID guardado y, si está, **saltea el lookup** y va derecho al DepositMoney (igual que ya hacía
  `creditUserBalance`). Auto-carga (hgcash) y carga manual (`/api/admin/deposit`) ahora pasan
  `user.jugayganaUserId` → muchísimas menos fallas por el lookup. Backward-compatible: si no hay ID,
  cae al lookup de siempre.
- **Sobre el re-envío del comprobante:** la dedup (hash de imagen) lo detecta como "ya usado" — eso es
  CORRECTO (anti-fraude). Por eso reenviar NO reintenta. La recuperación ante fallo es **carga manual**
  (que consume el movimiento, #35). Se ajustó el mensaje de fallo para indicar carga manual (sin sugerir
  reenviar el comprobante).
- **Validado:** `node --check` OK (server.js, jugaygana.js).

### 35. hgcash: carga manual consume el movimiento (anti doble-carga si JUGAYGANA falló)
- **Pedido:** si JUGAYGANA falla la auto-carga, el operador carga manual a ese usuario; al hacerlo,
  esa transferencia/foto debe quedar marcada como CARGADA, para que cuando JUGAYGANA se recupere NO
  se auto-cargue de nuevo (evitar doble carga).
- **Cómo:**
  - En `hgcashAutoCarga` ahora se registra en el movimiento `matchedUserId/Username/ComprobanteId`
    apenas matchea (antes solo en éxito/sombra) → el fallo recuerda a quién era.
  - Nuevo `hgcashConsumeOnManualDeposit(userId, username, amount)`: busca un movimiento matcheado a
    ese usuario, en `pending`/`error`, con el MISMO monto; lo marca atómicamente `manual_charged` +
    marca el comprobante `autoCharged`. Enganchado en `POST /api/admin/deposit` (carga manual del
    operador), fire-and-forget.
  - Estado nuevo `manual_charged` en BankMovement y Comprobante; badge en el panel ("Cargado manual ✓").
- **Resultado:** carga manual del mismo monto al mismo usuario → la transferencia hgcash queda
  consumida → la foto no vuelve a auto-cargar. (Requiere monto igual; si el operador carga otro monto,
  no consume — es a propósito, para no marcar mal.)
- **Validado:** `node --check` OK.

### 34. hgcash: fallo de auto-carga REINTENTABLE (no queda trabado en error)
- **Síntoma:** si JUGAYGANA falla al auto-cargar, el movimiento quedaba en `error` para siempre →
  reenviar el comprobante real no podía reintentar (el matcher solo mira `pending`).
- **Aclaración importante:** el matcheo NO usa la hora impresa en el comprobante (sólo monto + nombre
  de origen + cuándo llegó al sistema). El error fue 100% de JUGAYGANA, no del horario.
- **Fix:** helper `hgcashHandleChargeFailure` — ante un fallo de carga cuenta el intento
  (`BankMovement.chargeAttempts`) y, si no superó el tope (`HGCASH_MAX_CHARGE_ATTEMPTS=3`), devuelve el
  movimiento a `pending` (reintentable con el próximo comprobante) y el comprobante a `pending`. Pasado
  el tope → `error` (carga manual). Bandera `charged`: si la excepción ocurre DESPUÉS de acreditar
  (paso local posterior), NO se reintenta (evita doble carga).
- Movimientos viejos ya en `error` (pre-fix) no se auto-recuperan → cargar manual.
- **Validado:** `node --check` OK.

### 33. Dedup de comprobantes robusto: hash de imagen (re-envío detectado 100%)
- **Síntoma:** un comprobante reenviado al día siguiente NO se detectó como duplicado.
- **Causas:** (1) la huella de dedup dependía del N° de operación leído por la IA, y la lectura
  OCR puede VARIAR entre envíos (especialmente códigos largos tipo UUID) → huella distinta → no
  matchea; (2) posible base de datos distinta entre entornos (Render de prueba vs producción).
  **No hay TTL en `Comprobante`** — la verificación NO expira (es permanente).
- **Fix:** nuevo campo `Comprobante.imageHash` (SHA-256 de la imagen base64). El chequeo de
  duplicado ahora busca por **imageHash O dedupeKey** (`$or`), y se hace ANTES de la rama "sin N°
  de operación". Así, reenviar **la misma imagen** se detecta como duplicado al 100%, sin depender
  del OCR. (Sólo para imágenes `data:` base64 — capturas; para URLs https queda null.)
- Si no hay ni dedupeKey ni imageHash → status `no_key` + aviso "verificá a mano".
- **Nota auto-carga (confirmado):** el matcheo desde el comprobante usa `windowMinutes` (default 60):
  si la transferencia (movimiento del banco) tiene más de 60 min, NO matchea → no se auto-carga →
  queda para verificación manual del agente. Configurable.
- **Validado:** `node --check` OK.

## Sesión 2026-06-16

### 30. Fixes hgcash tras prueba real (matcheo por nombre + falso-duplicado + diagnóstico 403)
- **Contexto:** al probar, el comprobante se detectaba pero no cargaba. Los logs de webhook de
  hgcash + el payload real revelaron 3 cosas:
  1. **Webhook 403:** el webhook apuntaba a `vipcargas.com` (producción EB detrás de **Cloudflare**),
     que bloquea el POST del banco antes de llegar a Node. Además el código nuevo estaba en **Render**
     (otra URL). **Redis NO interviene.** → Para probar en Render: apuntar el webhook a la URL de Render
     + setear `HGCASH_WEBHOOK_SECRET`/`ANTHROPIC_API_KEY` en Environment de Render. En EB/producción:
     volver a vipcargas.com + cargar secrets en SSM + **regla WAF "Skip" en Cloudflare para
     `/api/hgcash/webhook`** (si no, 403).
  2. **El payload real de hgcash NO trae CBUs** (solo `fromName`/`toName`/`amount`/`status:"done"`/
     `externalID`/`id`/`direction`). El match por CBU jamás podía funcionar.
  3. **Falso "duplicado":** sin N° de operación, la IA usaba el CBU como N° → el CBU se repite → falsos
     duplicados.
- **Fixes (código):**
  - Dedup: el prompt de la IA aclara que `numero_operacion` NO es el CBU; la huella **ignora** un N° que
    sea un CBU (== CBU origen/destino o ≥18 díg.) y usa fallback `monto|nombre_origen|cbu|fecha`.
  - Matchers hgcash reescritos: match por **monto + NOMBRE de origen + ventana** con **guard de
    ambigüedad** (>1 candidato = no carga, manual) y sólo si el movimiento está **acreditado**
    (`status:"done"`, configurable). Destino confirmado por **nombre de cuenta** (o CBU si está).
    Helpers `_normName`/`_nameMatch`/`_statusAccredited`/`_comprobanteToOurBank`.
  - Config `hgcash`: nuevos `accountName` (toName de tu cuenta, para confirmar destino sin CBU) y
    `acceptStatuses` (default `['done']`). Panel: campo "Nombre de tu cuenta hgcash"; CBU pasa a opcional.
- **Validado:** `node --check` OK. Recomendado: probar en **modo sombra** hasta validar matches, después auto.

### 31. hgcash: match aunque el comprobante no muestre destino + logs de diagnóstico
- **Síntoma (prueba en Render):** webhook llega OK (HTTP 200), el movimiento se guarda pero queda
  "Pendiente" (sin match) → no carga. Causa probable: los comprobantes no traían datos de DESTINO
  (o fueron procesados por código viejo), y el match exigía confirmar el destino.
- **Fix:** nuevo helper `_destOkOrUnknown` — el match acepta cuando el destino confirma nuestra cuenta
  **o cuando el comprobante no muestra destino** (el webhook de hgcash ya prueba que la plata entró a
  NUESTRA cuenta; con monto + nombre de origen + ventana + guard de ambigüedad el riesgo es mínimo).
  Aplicado en ambos matchers. El comprobante-side ya no mal-etiqueta `toApiBank` cuando el destino es
  desconocido.
- **Logs nuevos** `[hgcash] movimiento SIN match...` / `comprobante SIN movimiento aún...` con resumen
  de candidatos (montos/nombres) para diagnosticar en los logs de Render.
- **Nota de entorno:** se prueba en Render (`vipcargasantino.onrender.com`), HTTPS válido y sin
  Cloudflare. La URL cruda de EB daba "fetch failed" (sin HTTPS en el 443). Producción seguirá en
  vipcargas.com + regla WAF "Skip" en Cloudflare.
- **Validado:** `node --check` OK.

### 32. hgcash: el COMPROBANTE es el disparador (no la transferencia sola)
- **Problema reportado:** tras una carga automática, una transferencia nueva cargaba **sin que el
  cliente mande comprobante** — el webhook agarraba un comprobante **viejo/sobrante** (mismo monto+
  nombre, dentro de los 60 min) y cargaba. Riesgo: cargar contra el comprobante de otro momento/usuario.
- **Fix:** el matcheo DESDE el comprobante (`hgcashMatchFromComprobante`) sigue con ventana completa
  (`windowMinutes`, default 60) y es el **disparador principal**. El matcheo DESDE la transferencia
  (`hgcashMatchFromMovement`) pasa a ser solo **red de seguridad** para el caso raro en que el
  comprobante llega segundos ANTES que el webhook: usa una ventana CORTA `raceWindowMinutes`
  (default 10, configurable, máx 120). Así una transferencia nueva NO carga contra comprobantes viejos.
- En la práctica el webhook llega antes que el comprobante (el cliente transfiere → saca captura →
  manda), así que el camino normal es el del comprobante. La carga ocurre cuando el cliente manda el
  comprobante y hay una transferencia pendiente que coincide.
- **Validado:** `node --check` OK.


### 29. Carga AUTOMÁTICA por banco con API (hgcash / Urbana) — NUEVO
- **Caso:** un banco (hgcash) tiene API; cuando un cliente transfiere a ese CBU y manda
  el comprobante, que la carga se haga sola. El otro banco (sin API) sigue manual.
- **API hgcash** (https://docs.hg.cash): webhook `account-movement` (push) firmado con
  HMAC-SHA256 en header `X-HG-Webhook-Signature: sha256=<hex>` sobre el body crudo, secreto
  configurable en el dashboard. Base URL `https://hg.cash/api/v1`, auth `Bearer cash_...`
  (sólo para consultas; el webhook no necesita token). Campos del movimiento: direction
  (Inbound/Outbound), amount, currency, fromCBU/fromCUIT/fromName, toCBU, coelsaCode, date, id.
- **Decisiones (owner):** matcheo por **monto + CBU origen + ventana 60 min**; arranca
  **apagado** y en **modo sombra** (detecta y avisa al admin SIN cargar) hasta habilitar auto.
- **Cómo funciona:**
  - Webhook `POST /api/hgcash/webhook` (sin authMiddleware): valida firma HMAC sobre el body
    crudo (se agregó `verify` en express.json → `req.rawBody`), guarda el movimiento en la
    colección nueva **`BankMovement`** (dedupe por `movementId`), responde 2xx rápido y matchea
    en segundo plano.
  - **Matcheo en cualquier orden:** desde el movimiento (`hgcashMatchFromMovement`) busca el
    comprobante; desde el comprobante (`hgcashMatchFromComprobante`, enganchado en
    `analyzeComprobanteFromMessage`) busca el movimiento. Match exacto = monto en centavos
    igual + `fromCBU`==`cbu_origen` (normalizado a dígitos, ≥18) + dentro de la ventana.
  - **Anti-doble-carga:** se reclama atómicamente el movimiento (pending→claiming) Y el
    comprobante antes de cargar.
  - **Carga (`hgcashAutoCarga`):** modo sombra → mensaje adminOnly "MATCH listo para cargar".
    Modo auto → `jugaygana.depositToUser` + Transaction (metadata.source 'auto_hgcash') +
    mensaje al cliente (/sys_deposit) + emit balance + aviso admin. Si falla, queda manual.
- **Config** en `Config['hgcash']` `{ enabled, cbu, accountId, mode, windowMinutes, currency }`.
  Endpoints admin (solo admin general): `GET/POST /api/admin/hgcash/config`,
  `GET /api/admin/hgcash/movements`. Panel: card "🏦 Banco automático (hgcash)" en la sección
  "Comandos y Configuración CBU" (CBU + modo sombra/auto + ventana + activar; muestra estado de
  firma/IA y la URL del webhook) + **tabla de movimientos del banco** (filtro por estado +
  paginación + badge de estado de match: pendiente/match-sombra/cargado/error) — solo admin general.
- **Para activarlo:** (1) en el dashboard de hgcash: setear webhook URL
  `https://vipcargas.com/api/hgcash/webhook` + generar secreto de firma; (2) cargar
  `HGCASH_WEBHOOK_SECRET` en SSM; (3) en el panel: cargar el CBU de hgcash + activar (arranca
  en sombra) → pasar a auto cuando confíe. Requiere también la IA de comprobantes activa
  (`ANTHROPIC_API_KEY`) porque el matcheo usa el comprobante. **Apagado por defecto: no carga
  nada hasta habilitarlo.**
- **Limitación:** sólo auto-carga si el comprobante muestra un CBU de origen legible (22 díg.).
  Si sólo muestra alias → queda manual (aviso al operador). Movimientos sin comprobante que
  matchee quedan `pending` para reconciliación manual.
- **Validado:** `node --check` OK (server.js, admin.js, modelos). Back necesita redeploy.

### 28. Lectura del CBU/titular de DESTINO en el comprobante (IA)
- La IA del comprobante ahora también extrae `cbu_destino`/`titular_destino` (campos
  `destCbu`/`destHolder` en Comprobante). Necesario para distinguir banco con API vs sin API
  en la carga automática (#28). Cambio aditivo, sin romper lo existente.

### 27. Registro de comprobantes con IA (anti-reutilización/estafa) — NUEVO
- **Caso:** clientes que reusan un comprobante ya usado por otro usuario (el user1
  pasa comprobante y carga; user2 —sin relación aparente— pide cargar con el MISMO
  comprobante). Se quería detectarlo automáticamente.
- **Cómo funciona:** cuando un cliente manda una IMAGEN por el chat, en segundo plano
  (fire-and-forget, cero impacto en la velocidad del chat) se manda a **Claude vision**
  que decide si es comprobante y extrae datos (N° operación, monto, CBU/alias origen,
  banco, fecha). Se guarda en la colección nueva **`Comprobante`** (permanente, sin TTL)
  y se busca duplicado por **huella** (`dedupeKey` = N° operación normalizado; si no hay,
  combo monto|cbu|fecha).
  - Duplicado de OTRO usuario → mensaje **adminOnly** en el chat: `🚨 COMPROBANTE YA
    UTILIZADO POR: @usuario …`. Duplicado del mismo cliente → aviso más suave.
  - No duplicado → aviso adminOnly `✅ Comprobante verificado — no es duplicado`.
  - No es comprobante (captura de error, foto cualquiera) → se registra liviano, SIN avisar.
  - Sin N° de operación legible → aviso "verificá a mano".
- **Modelo de IA:** `claude-haiku-4-5` (default, ~US$0,003 por comprobante). Configurable
  con env `COMPROBANTE_AI_MODEL`. Cliente vía **axios** (mismo patrón que JUGAYGANA, sin
  sumar dependencias nuevas).
- **Activación:** lee `ANTHROPIC_API_KEY` desde `process.env` (cargada por SSM en el
  bootstrap, igual que JWT_SECRET). **Si la key NO está, queda DORMIDO** (no analiza, no
  crea registros, no rompe nada). → Para activarlo: cargar `ANTHROPIC_API_KEY` en el
  SSM_PATH (AWS Parameter Store) y redeploy/restart.
- **Archivos:** `src/models/Comprobante.js` (nuevo), `src/services/comprobanteAiService.js`
  (nuevo), enganches en server.js (helper `analyzeComprobanteFromMessage` + 2 hooks: socket
  `send_message` y HTTP `/api/messages/send`, sólo `senderRole==='user'` && `type==='image'`).
- **Alcance:** sólo cubre imágenes que pasan por el chat de la app. Si el comprobante llega
  por otro canal (WhatsApp directo) no se ve. Pendiente ofrecido: verificación del lado del
  operador en el panel (subir imagen antes de cargar) — NO hecho aún (el owner eligió "solo chat").
- **Validado:** `node --check` OK. Back necesita redeploy + cargar la API key en SSM.

### 26. Etiquetas + notas internas en usuarios (panel admin)
- **Pedido:** poder etiquetar/anotar clientes (ej: `comprobante-duplicado`, `sospechoso`,
  `confiable`, `VIP`), filtrar usuarios por etiqueta y mandar difusiones push por etiqueta.
- **Modelo (`User`):** `tags: [String]` (indexado), `adminNotes` (texto), `tagHistory`
  (auditoría liviana: quién agregó/quitó qué y cuándo). Las etiquetas se normalizan en el
  backend (minúsculas, trim, espacios colapsados, máx 40 chars) para que guardado y filtro coincidan.
- **Backend (server.js):** filtro `?tag=` en `GET /api/admin/users`; `GET /api/admin/tags`
  (lista de etiquetas en uso); `POST /api/admin/users/:userId/tags` (action add|remove,
  atómico con `$addToSet`/`$pull`); `POST /api/admin/users/:userId/notes`. Helper `normalizeTag`.
  `GET /api/users/:userId` ya devuelve tags+adminNotes (full user). Todos con `adminMiddleware`.
- **Difusión por etiqueta (`notificationRoutes.js`):** `POST /api/notifications/send-to-tag`
  → resuelve usernames por etiqueta y reusa `sendNotificationToUsernames`. **Solo admin
  general** (chequeo `req.user.role==='admin'`, no cajeros).
- **Panel (`adminprivado2026`):** barra de etiquetas + nota en el chat del usuario (chips
  con quitar, input con autocompletado, textarea de nota); chips de etiqueta bajo el nombre
  en la tabla de Usuarios; filtro por etiqueta en la sección Usuarios; card "📣 Difusión por
  etiqueta" en Notificaciones. Reusa `authFetch`/`escapeHtml`.
- **Validado:** `node --check` OK (server.js, admin.js, notificationRoutes.js, User.js).
  Back necesita redeploy; front, recargar el panel.

### 25. Fix bug Fueguito: el "100% próxima carga" (día 15) nunca se limpiaba
- **Bug:** el flag `pendingNextLoadBonus` se ponía en `true` al llegar al día 15 pero NUNCA
  se volvía a poner en `false` en ningún lado → el cartel "🎁 Tenés un 100% en tu próxima
  carga" quedaba visible para siempre y era un **bono 100% infinito** explotable (el cliente
  podía pedirlo a un operador en cada carga). (Reportado como "aparece para reclamar el bono"
  estando en día 26; por la captura era el premio del día 15, no el de día 20.)
- **Fix (ambas cosas, como pidió el owner):**
  - **Auto-limpieza:** en `POST /api/admin/deposit`, si la carga incluyó un bonus que se
    acreditó OK, se limpia el flag de forma atómica (`FireStreak.updateOne({userId, pendingNextLoadBonus:true},{false})`).
  - **Botón manual:** `GET /api/users/:userId` ahora expone `fireNextLoadBonus` para el panel;
    nuevo `POST /api/admin/users/:userId/fire-next-load-bonus/apply` (depositorMiddleware) lo
    marca como aplicado. En el chat del panel aparece un cartel "🔥 FUEGUITO: 100% próxima carga"
    con botón "✓ Marcar aplicado".
  - **Front cliente:** `showFireModal` ahora SIEMPRE refresca el estado al abrir (antes usaba
    estado cacheado → podía mostrar un botón de reclamo viejo de un premio ya expirado/consumido).
- **Nota:** el premio en efectivo (días 10/20/30) ya auto-expira el mismo día (sin cambios).
- **Validado:** `node --check` OK (server.js, admin.js, fire.js). Back redeploy; front recargar.

## Sesión 2026-06-10

### 24. Segundos en mensajes del chat + separar Demoras por cola (cargas/pagos)
- **Segundos en el chat:** los timestamps de los mensajes (enviados/recibidos/
  sistema) ahora muestran HH:mm:ss. Se creó `formatChatTime` (con segundos) y se usa
  SOLO en los 3 puntos de render de mensajes (`addMessageToChat`,
  `createMessageElement` regular + sistema). `formatDateTime` (sin segundos) se
  mantiene en la tabla de Transacciones.
- **Demoras separadas por cola cargas/pagos:** pagos tolera demoras largas
  esperadas (~30 min para pagar), cargas no debería pasar de 2 min. Ahora:
  - `ChatDelay.category` ('cargas'|'pagos'). La cola se deriva al resolver el reloj:
    `status==='payments' || category==='pagos'` → pagos. Los cierres resuelven la
    demora ANTES de poner status:'closed' (sino se perdía la cola real).
  - **Umbrales separados y configurables:** `chatDelayThresholdSeconds` (cargas,
    default 2 min) y `chatDelayThresholdPagosSeconds` (pagos, default 30 min). Cada
    demora se registra solo si supera el umbral de SU cola.
  - **Endpoint:** GET acepta `?category=`; "esperando ahora" ahora incluye chats
    open Y payments y compara cada uno contra su umbral; devuelve ambos umbrales.
    POST config acepta ambos.
  - **Panel:** dos inputs de umbral (Cargas/Pagos), filtro de Cola (Todas/Cargas/
    Pagos), columna "Cola" con badge en ambas tablas. Hint muestra los dos umbrales.
  - Nota: registros viejos de ChatDelay (pre-cambio) no tienen `category`.
- **Validado:** `node --check` OK. Back necesita redeploy; front, recargar el panel.

### 24c. Tracking de demoras fire-and-forget (cero impacto en velocidad del chat)
- Las llamadas al tracking en los caminos de mensaje en TIEMPO REAL (socket
  `send_message` normal + comando, HTTP `/api/messages/send` + comando) pasaron de
  `await` a **fire-and-forget** (`.catch(()=>{})`): corren en segundo plano y NO
  frenan la entrega del mensaje. La latencia de enviar/recibir vuelve a ser idéntica
  a antes de la feature (el único `await` pre-emit que queda es el `lastMessageAt` de
  ChatStatus, que ya existía).
- Siguen `await` solo donde NO importa la latencia de chat: CBU/cerrar chat (botón)
  y carga/retiro/bonus (que ya esperan a JUGAYGANA segundos).
- Los helpers ya capturan sus errores internamente; el `.catch` es defensa extra.

### 24b. Ajuste de la cola: señales más fuertes + registros viejos no mienten
- **Problema reportado:** un chat que estaba en pagos aparecía como "Cargas". Causa:
  esos registros eran ANTERIORES al deploy del cambio (sin campo `category`), y el
  badge los mostraba como "Cargas" por default.
- **Fix UI:** registros sin `category` ahora muestran "—" (no "Cargas").
- **Mejora de precisión (back):** `delayClockResolve` acepta `queueHint`. Lógica final
  (confirmada con el flujo del owner): **gana "pagos" si hay CUALQUIER señal de pagos** →
  `queue = (queueHint==='pagos' || deriveChatQueue(cs)==='pagos') ? 'pagos' : 'cargas'`.
  Señales de pagos: chat en `status:'payments'` (pestaña Pagos), operación de retiro,
  o agente `withdrawer`. Señales de cargas (depositor / carga / bonus / CBU) caen a
  cargas por defecto. Helper `roleQueueHint(role)`.
- **Flujo real del owner:** cargas las contesta un admin `depositor` en chat abierto;
  el chat pasa a Pagos cuando el cliente toca "Retirar" (auto) o el depositor toca
  "Enviar a pagos" → `status:'payments'`; ahí se manda el comprobante y se cierra.
  Con la regla "pagos gana", todo lo que pasa en la sección Pagos queda etiquetado pagos.

### 23. Renombrar influencer (con migración de usuarios) + borrar campaña definitivamente
- **Pedido:** poder corregir el nombre de un influencer cargado mal, y poder
  borrar campañas/publicistas definitivamente (además de desactivar, que ya existía).
- **Renombrar influencer:**
  - La analítica por influencer se calcula EN VIVO desde `User.acquisitionInfluencer`,
    así que renombrar SIN migrar los usuarios partiría las stats. Por eso el rename
    arrastra los usuarios del nombre viejo al nuevo.
  - **Front (editor de campaña):** botón ✏️ por influencer → `prompt` de nuevo nombre;
    queda pendiente con indicador "✎ antes: X" y se aplica al **Guardar**. Al cargar
    la campaña se taguea `orig` (nombre original) para detectar renombrados.
  - **Back (`PUT /api/admin/campaigns/:code`):** acepta `renames: [{from,to}]` y hace
    `User.updateMany({acquisitionCampaign, acquisitionInfluencer: /^from$/i}, {to})`
    antes de reemplazar la lista. Devuelve `renamedUsers` (se muestra en el toast).
- **Borrar campaña definitivamente** (lo que faltaba; el "DELETE" viejo era soft =
  isActive:false, igual que "Desactivar"):
  - **Back:** nuevo `DELETE /api/admin/campaigns/:code/permanent` (solo admin general):
    `Campaign.deleteOne` + `InfluencerStory.deleteMany` de esa campaña + invalida la
    sesión del pool. Los usuarios captados se CONSERVAN (quedan sin ref al publicista).
    Devuelve `attributedUsers`/`storiesDeleted`.
  - **Front:** botón "🗑️ Borrar definitivamente" en cada card de campaña, con doble
    confirmación. "Desactivar" (soft) se mantiene como estaba.
- **Pendiente/ofrecido:** las "Cuentas Publicistas" (publisher_admin) ya tienen
  activar/desactivar; si se quiere borrado definitivo de esas cuentas, se agrega aparte.
- **Validado:** `node --check` OK. El back necesita redeploy; el front, recargar el panel.

### 22. Fix 429 con MUCHOS admins a la vez (cupo por admin + no recargar fuera de Chats)
- **Síntoma:** con varios agentes trabajando en simultáneo, aparecía de nuevo
  "Demasiadas solicitudes" (429); ej: un admin en la sección Demoras veía
  "Error cargando closed" mientras otro agente contestaba en Chats.
- **Causa 1 (de fondo):** `generalLimiter` (300 req/min) estaba keyeado por **IP**.
  Varios agentes detrás de la misma IP (oficina/NAT) **comparten el cupo** → se
  429-ean entre todos. El fix anterior (#19) bajó el volumen por-admin pero no
  resuelve el pool compartido por IP con N admins.
- **Causa 2 (desperdicio):** estando en otra sección (Demoras, etc.), el panel
  igual recargaba la lista de conversaciones en background por cada mensaje de
  otros agentes (vía `scheduleConversationsRefresh` disparado por sockets).
- **Fix server (`server.js`):** `generalLimiter` ahora usa `keyGenerator` por
  **cookie de sesión** (`admin_api_session`) → cada admin logueado tiene su PROPIO
  cupo de 300/min, sin importar la IP compartida. Los clientes de la PWA (auth por
  header Bearer, sin esa cookie) siguen limitados por IP. `validate:
  { keyGeneratorIpFallback:false }` para no chocar con la validación IPv6 de la lib.
- **Fix cliente (`admin.js`):** `scheduleConversationsRefresh` corta temprano si la
  sección Chats no está activa (no recarga conversaciones cuando no las estás
  viendo). Al volver a Chats, `switchSection('chats')` recarga la lista una vez.
- **Validado:** `node --check` OK. El fix del cupo por admin requiere redeploy del
  server; el del cliente, recargar el panel.

### 21. Hora de envío visible en los mensajes automáticos (naranja) del chat admin
- **Pedido:** los mensajes automáticos del sistema (naranjas) no mostraban la hora;
  el owner quiere verla para corroborar demoras / horario de envío.
- **Causa:** `createMessageElement` (panel) renderizaba `type==='system'` sin la
  línea `.message-time` (a diferencia de los mensajes normales). En tiempo real,
  `addMessageToChat` los pintaba como burbuja normal (inconsistente).
- **Fix (solo `adminprivado2026/`):** la rama de sistema de `createMessageElement`
  ahora incluye `formatDateTime(timestamp)` (mismo formato "Hoy HH:mm" que el resto);
  `addMessageToChat` delega en `createMessageElement` para `type==='system'` →
  historial y tiempo real quedan idénticos (naranja + hora). CSS menor en `admin.css`.

### 20. Control de demoras de respuesta en chats (SLA de atención)
- **Pedido:** poder controlar cuánto tarda la atención. Si un cliente manda un
  mensaje y se tarda > umbral (default 2 min) en responderle, que quede registrado
  en algún lado con los minutos de demora y el mensaje que esperó.
- **Decisión clave por el TTL:** `Message` se borra a los 3 días, así que el reporte
  NO puede apoyarse en el historial de mensajes. Se creó una colección PERMANENTE
  nueva `ChatDelay` (sin TTL, como Transaction) que guarda un SNAPSHOT del texto.
- **Decisiones de negocio (confirmadas con el owner):** umbral CONFIGURABLE desde el
  panel (default 2 min, en Config `chatDelayThresholdSeconds`) · registrar demoras
  respondidas Y mostrar las "sin responder" · los comandos (/cbu, etc.) cuentan como
  respuesta. Ampliación de exactitud: cargas/retiros/bonus/CBU también cuentan como
  respuesta (atender al cliente sin escribir igual frena el reloj).
- **Modelo del "reloj":** vive en `ChatStatus` (`pendingSince`/`pendingPreview`/
  `pendingType`), en MongoDB → multi-instancia sin estado en memoria.
  - Cliente escribe → si no hay reloj corriendo, se setea `pendingSince` (se mide
    desde el PRIMER mensaje sin responder, no el último).
  - Agente responde (mensaje/comando/carga/retiro/bonus/CBU) → `delayClockResolve`
    limpia el reloj de forma ATÓMICA (findOneAndUpdate con doc previo, sin doble
    conteo si responden dos agentes a la vez) y registra `ChatDelay` si superó el umbral.
  - Chat cerrado con espera en curso → se registra como `unanswered`.
  - Helpers `delayClockOnUserMessage`/`delayClockResolve`/`delayClockClear` van todos
    envueltos en try/catch: una falla acá NUNCA rompe la entrega del mensaje.
- **Enganches:** socket `send_message` (user/agent/comando), HTTP `/api/messages/send`
  (idem), `chats/:userId/close` y `close-chat`, y los endpoints `deposit`/`withdrawal`/
  `bonus`/`send-cbu`. Los mensajes automáticos del sistema (bienvenida, etc.) NO cuentan
  (se crean por otro camino).
- **Endpoints (solo admin general, role==='admin'):**
  - `GET /api/admin/chat-delays?from&to&agent&status&minDelay&page` → `{ thresholdSeconds,
    waiting[] (esperando ahora, en vivo desde ChatStatus, solo status:open), delays[]
    (historial paginado), summary, pagination }`.
  - `POST /api/admin/chat-delays/config` `{ thresholdSeconds }` (10s–24h).
- **Panel:** sección nueva "⏱️ Demoras" (sidebar, oculta salvo admin general). Tarjetas
  de resumen (esperando ahora / cantidad / promedio / peor / sin responder), tabla
  "Esperando ahora", historial con filtros (fecha/estado/agente/demora mín.) + paginación,
  input de umbral en minutos, badge en el nav. Click en una fila abre el chat del cliente.
  Reusa clases existentes (sin CSS nuevo).
- **Sin migración:** colección nueva + campos opcionales nuevos en ChatStatus. Los chats
  abiertos viejos no tienen `pendingSince` hasta el próximo mensaje del cliente (correcto).
- **Validado:** `node --check` OK en server.js, admin.js y los modelos. (No se puede
  correr el server en Tails; sólo syntax check.)

## Sesión 2026-06-08

### 19. Fix 429 "Demasiadas solicitudes" en chats del admin con muchos chats activos
- **Síntoma:** con muchos chats activos, el panel admin tiraba "Demasiadas
  solicitudes. Intenta más tarde." (429) al cargar la lista de chats y al
  enviar mensajes; partes del panel dejaban de funcionar.
- **Causa raíz (confirmada, no corazonada):** el admin está en la sala `admins`
  y el backend hace `notifyAdmins('new_message', …)` por CADA mensaje del
  sistema entero (todos los usuarios, incl. automáticos de Fueguito/reembolso/
  depósito/bono). En el cliente, cada evento de socket disparaba requests SIN
  throttle:
  - mensaje de chat fuera del tab actual → `updateConversationInList` →
    `loadConversations(true)` = **4 requests** (reload forzado que saltea cache
    + 3 prefetch).
  - mensaje del chat seleccionado → `markMessagesAsRead` → `loadStats()` = 2 req.
  Con más chats activos = más throughput de mensajes en TODO el sistema = el
  panel se autobombardeaba hasta agotar el límite global de **300 req/min por
  IP** (`server.js:84`, `app.use('/api/', generalLimiter)`) → 429 en todo.
- **Fix (100% cliente, `public/adminprivado2026/admin.js`):** se eliminó la
  amplificación sin tocar el límite del server (subirlo habría enmascarado el bug):
  - `scheduleConversationsRefresh()`: throttle con **leading edge** — si hace
    >=4s que no hubo recarga refresca al instante (cero lag en uso normal);
    solo bajo ráfaga se limita a 1 cada 4s con recarga trailing (sin starvation).
    Ruteados a él: `updateConversationInList`, handler `chat_updated` (path no
    listado) y `conversation_updated`. Los chats que YA están en la lista se
    actualizan instantáneo en memoria (sin pasar por acá).
  - `loadConversations(force, {prefetch})`: en refrescos de fondo se omite el
    prefetch de mensajes (los 3 fetch extra).
  - `loadStatsThrottled()`: `loadStats()` a **máx 1 cada 5s** en los paths
    disparados por mensajes (`markMessagesAsRead`, handler `messages_read`).
    La insignia de no leídos ya se actualiza optimista + por evento `stats` del
    socket, así que no se pierde exactitud visible.
- **Qué NO cambió:** los updates en vivo de chats que YA están en la lista
  siguen instantáneos (path en memoria, sin HTTP). Solo chats nuevos/no listados
  esperan el refresh coalescido (≤4s). Recargas de baja frecuencia
  (`chat_closed`, `chat_moved`, `reconnect`) quedaron inmediatas.
- **Validado:** `node --check` OK. Sin cambios de backend ni de modelo.

## Sesión 2026-06-06

### 18. Ver usuarios por influencer + reasignar influencer (corregir errores del agente)
- **Caso:** a veces el agente crea un usuario y le asigna el influencer equivocado;
  se dan cuenta después al hacer el conteo (no en el momento, por eso no borran el
  usuario). Querían poder ver los usuarios de cada influencer y reasignarlos.
- **Clave de diseño:** la analítica por influencer/historia se calcula EN VIVO desde
  `User.acquisitionInfluencer`. Con sólo cambiar ese campo, las cargas/retiros/
  conteos del usuario se mueven solos al influencer correcto (no hay contadores
  denormalizados que arreglar).
- **Backend:**
  - `publisherAnalyticsService.getInfluencerUsers(campaign, influencer, page)`:
    lista paginada (20/pág) de los usuarios de ese influencer con sus stats
    (cargas/retiros/neto) + la lista de influencers de la campaña (para el desplegable).
  - `GET /api/admin/influencer-users?campaign=&influencer=&page=`.
  - `POST /api/admin/users/:userId/change-influencer` body `{influencer}`: valida
    que el nuevo influencer exista en la campaña del usuario (vacío = quitar),
    setea `acquisitionInfluencer`. **Sólo admin general** (role==='admin').
- **Frontend (pestaña "Por influencer"):** botón **👥 Usuarios** por fila → modal con
  la lista (username, registrado, cargas, retiros, neto) + **✏️ Cambiar** por fila →
  modal con desplegable de influencers de la campaña (+ "Sin influencer"). Al guardar,
  recarga la lista y refresca el breakdown. Botones de la tabla pasados a índice
  (`openInfluencerStoriesIdx`/`openInfluencerUsersIdx`) para no romper con nombres
  que tengan comillas.

### 17. Formato de fecha unificado a DD/MM/YYYY en todo el panel admin
- Helpers canónicos nuevos en `admin.js`: `fmtFechaAR(d)` → **DD/MM/YYYY** y
  `fmtFechaHoraAR(d)` → **DD/MM/YYYY HH:mm** (ambos en hora ART, día/mes con 2
  dígitos, año con 4). Expuestos en `window`.
- `formatDate`/`formatTime`/`formatDateTime` y los helpers locales `fmtDate` y
  `_centDate` ahora enrutan a los canónicos. Se reemplazaron ~15 usos sueltos que
  mostraban año de 2 dígitos (DD/MM/YY) o sin padding (6/6/2026).
- Las etiquetas relativas "Hoy/Ayer" del chat y los separadores por día de semana
  se mantienen (no son formato de fecha numérica).
- Sólo afecta el panel `adminprivado2026`. La PWA del cliente (`public/js`) no se tocó.

### 16. Performance: paginación server-side en Transacciones y Usuarios
- **Problema:** el panel se trababa al entrar a Transacciones (traía TODO desde el
  inicio de los tiempos, sin límite, y renderizaba todas las filas) y a Usuarios
  (traía TODOS los usuarios y filtraba/renderizaba en el navegador).
- **Transacciones** (`GET /api/admin/transactions`):
  - Ahora pagina (`page`, `limit` default 50). El **resumen de tarjetas** se calcula
    por AGGREGATION sobre el rango (fecha+usuario, TODOS los tipos) → sigue mostrando
    el desglose completo aunque haya un filtro de tipo activo. La **tabla** se filtra
    por tipo+fecha+usuario en el BACKEND (antes el tipo se filtraba en el cliente).
  - Se agregó `referrals` al resumen (antes la tarjeta "Referidos" quedaba en $0).
  - Front: default **HOY** la primera vez que se entra (flag `window._txDefaultsSet`);
    el filtro de tipo recarga server-side; controles de paginación bajo la tabla.
- **Usuarios** (`GET /api/admin/users`):
  - Ahora pagina (`page`, `limit` default 20) + **búsqueda server-side** (`search`)
    sobre username/email/phone/id/accountNumber (mismo criterio que el filtro
    client-side viejo). `allUsersCache` ahora guarda sólo la página actual.
  - Front: el buscador (debounced 300ms) recarga desde el backend; controles de
    paginación bajo la tabla. Columna "ID Cuenta" ahora usa `accountNumber`.
- **Sin cambios de modelo** (los índices de Transaction/User ya cubrían timestamp/
  type/username/role). **No rompe nada**: todas las acciones que recargaban listas
  siguen llamando `loadUsers()`/`loadTransactions()` (vuelven a página 1).
- **Pendiente (otros puntos pesados detectados, NO tocados):** `GET /api/admin/all-chats`
  trae TODOS los mensajes+usuarios+chatStatus; `/api/admin/campaigns` sin límite.
  Optimizar si el owner lo pide.

## Sesión 2026-06-05

### 15. Seguimiento de HISTORIAS por influencer (costo / ROAS por publicación)
- **Caso:** el influencer cobra POR HISTORIA (arranca ~20hs). El owner quiere
  cargar el precio de cada historia y ver cuántos registros/cargas trajo, CPA,
  ROAS, y si conviene repetir; comparar historia 1 vs 2, etc. Solo admin general.
- **Modelo nuevo `InfluencerStory`** (`src/models/InfluencerStory.js`): `{ campaignCode,
  influencer, postedAt (fecha+hora), cost, label }`. Registrado en `src/models/index.js`
  y requerido en server.js. Colección nueva, sin migración.
- **Atribución por VENTANA HORARIA** (no se persiste el vínculo, se calcula a
  demanda): las historias se ordenan por `postedAt` asc y cada una se queda con
  los usuarios (acquisitionCampaign+acquisitionInfluencer) cuyo `createdAt` cae en
  [postedAt_i, postedAt_{i+1}). La última agarra todo hasta ahora. Los usuarios
  creados ANTES de la 1ra historia van a un bucket `before` aparte.
- **Métricas por historia** (`publisherAnalyticsService.getInfluencerStoryAnalysis`):
  registros, clientes (cargaron ≥1), cargas (BRUTO lifetime de la cohorte, sin
  regalos), retiros, neto, FTD; CPA = costo/registros (y costo/cliente), ROAS =
  neto/costo (y bruto/costo). Devuelve filas por historia numeradas + `before` + totales.
- **Umbrales de "rentable" en el FRONT** (ajustables en vivo, no recalcula): ROAS
  objetivo (default 1) Ó CPA objetivo (default $10.000). Verdict 🟢/🔴 por historia.
  - Nota: la cohorte usa cargas LIFETIME, así que el ROAS de una historia sube con
    el tiempo (una historia puede volverse rentable más adelante).
- **Endpoints** (admin): `GET /api/admin/influencer-stories?campaign=&influencer=`
  (lista + métricas), `POST` (crear), `PUT /:id`, `DELETE /:id`.
  `getInfluencerBreakdown` ahora devuelve `campaignCode` por fila (la UI lo necesita).
- **UI:** en la pestaña "Por influencer" del análisis, botón **📖 Historias** por
  fila → modal `influencerStoriesModal`: form de carga (fecha + hora default 20:00 +
  costo + nota), inputs de umbral ROAS/CPA en vivo, tabla de historias (#1, #2…)
  con CPA/ROAS/veredicto + editar/borrar, fila TOTAL y "Antes de la 1ª historia".
  La hora se manda como instante absoluto (ISO) construido en la TZ del navegador.

### 14. Sub-atribución por INFLUENCER dentro de un publicista
- **Caso:** un publicista trabaja con varios influencers y quiere medir cuál
  rinde, sin crear una cuenta/campaña por cada uno. Solución: el influencer es una
  **sub-etiqueta** del publicista (lista fija gestionada), sólo para analítica.
  NO tiene link propio ni creds JUGAYGANA (decisión acordada con el owner).
- **Modelo:**
  - `Campaign.influencers: [{ name, isActive }]` — lista fija por campaña,
    gestionada por el admin general. `name` único case-insensitive (se dedup al
    normalizar en el backend).
  - `User.acquisitionInfluencer` (string, indexado) — guarda el NOMBRE del
    influencer elegido al crear el usuario (lista gestionada → sin typos).
- **Flujo:** el publisher_admin, al crear un usuario, elige un influencer de un
  desplegable. Si la campaña tiene influencers activos → **obligatorio**; si no
  tiene ninguno → el selector se oculta y crea sin influencer (idéntico a antes).
- **Backend:**
  - Helper `normalizeInfluencers(raw)` (server.js) — valida/dedup el array;
    usado por POST y PUT `/api/admin/campaigns` (PUT reemplaza la lista entera).
  - `create-user` valida el influencer contra la lista activa (match
    case-insensitive, guarda el nombre canónico) y lo setea en `acquisitionInfluencer`.
  - `GET /api/admin/publisher-admin/influencers` — lista activa para el desplegable.
  - `GET /api/admin/publisher-admin/users` ahora devuelve `acquisitionInfluencer`
    + acepta `?influencer=` para filtrar.
  - `publisherAnalyticsService.getInfluencerBreakdown(publisher)` — agrupa los
    usuarios del publicista por `acquisitionInfluencer` (bucket "Sin influencer"
    para los no asignados) y calcula las mismas métricas que el análisis general.
    Endpoint `GET /api/admin/publishers/:publisher/influencers`.
- **Frontend (adminprivado2026):**
  - Modal de campaña ("Publicidad"): editor de influencers (input + Agregar →
    chips con toggle activo y borrar). Se manda el array completo al guardar.
  - Panel publisher_admin: desplegable de influencer en crear-usuario + badge
    🎬 en "Mis usuarios".
  - Modal "Dashboard Publicistas": nueva pestaña **🎬 Por influencer** (tabla con
    clientes/cargas/neto/ticket/retención por influencer; se trae a demanda).
- **Nota / pendiente:** si renombrás un influencer, los usuarios viejos quedan con
  el nombre anterior (no hay migración de rename). Agregar si el owner lo pide.

## Features grandes construidas (sesión 2026-05-27 / 28)

### 1. Rol `publisher_admin` + atribución por publicista
- Cuenta dedicada por publicista, atada a una Campaign (`User.publisherCampaignCode`).
  Panel limitado: sólo crea usuarios + ve sus stats. No carga/retira/chatea.
- Usuarios creados quedan atribuidos: `acquisitionCampaign`, `acquisitionSource:'manual'`,
  `createdByEmployeeId/Username`.
- Lockdown en authMiddleware via `PUBLISHER_ADMIN_ALLOWED_PATHS`.
- Panel: sección "Cuentas Publicistas" (CRUD) + "Dashboard Publicistas" (totales).

### 2. Credenciales JUGAYGANA por publicista
- Campaign puede tener `jugayganaUsername` + `jugayganaPassword` (sub-agente). Si están,
  los usuarios que crea su publisher_admin se crean bajo esa cuenta JUGAYGANA (separa la
  venta/comisión). Pool: `src/services/jugayganaPublisherSessions.js`.
- **DECISIÓN:** password en TEXTO PLANO (campo `select:false`), SIN encriptación. Se
  quitó la master key `JUGAYGANA_CREDS_KEY` porque complicaba al owner. Trade-off aceptado.
- Cargas/retiros siguen por la cuenta master (tiene permiso sobre todos los subs).

### 3. Welcome de bienvenida por link de publicista
- Modal pre-auth de 2 pasos (explicación + beneficios + checkbox obligatorio → "Iniciar
  sesión"). Sólo si el visitante llegó por vanity URL (`/CODE` o `/publisher-slug`) o
  `?p=CODE`. localStorage evita repetir. `public/js/publisherwelcome.js`.
- Vanity URL matchea por código O por slug del publisher name.
- **Link genérico `/BIENVENIDO`**: el owner creó una Campaign "BIENVENIDO" y comparte ese
  link a todos los publicistas. Funciona porque la atribución la fija el publisher_admin
  al crear la cuenta (el login NO cambia atribución).
- Login customizado para visitantes de publicista: botón "⚡ Entrá YA y enviá tu
  comprobante", oculta "Registrarse", error pide credenciales de WhatsApp si faltan.
- Referido (`?ref=`) tiene PRIORIDAD: si viene por referido, no se aplica welcome/lockdown
  del publicista (sino no podría registrarse).

### 4. Fixes JUGAYGANA / depósitos
- `lookupUserOrError`: cualquier no-2xx (incl. 4xx) = error, no "not_found" → evita
  CREATEUSER sobre usuarios existentes ("user already existing").
- deposit/withdraw: si CREATEUSER dice "already existing", re-busca en vez de fallar.
- Mensajes "IP bloqueada" → "JUGAYGANA temporalmente no disponible (HTML/Cloudflare)".
- **Bug bonus**: `creditUserBalance` no reintentaba → a veces el bonus no entraba (la carga
  sí). Fix: 3 reintentos + pausa 700ms entre carga y bonus + usar `jugayganaUserId` guardado
  (evita el lookup que fallaba por paginación/sub-agente). Mensaje al cliente refleja
  outcome real; si falla, alerta admin-only en chat + toast al agente.

### 5. mustChangePassword por "asd123": REMOVIDO
- Usuarios con la contraseña default de JUGAYGANA ya NO son forzados a cambiarla.
  Migración one-shot limpió el backlog. Se mantiene el force SÓLO en reset manual de admin.

### 6. Mensajes automáticos como mensajes de ADMIN + editables
- Bienvenida server-side (`POST /api/messages/welcome`) como mensaje de sistema (antes
  salía del lado del usuario). Throttle 24h server-side.
- ChatStatus se crea recién cuando el usuario INGRESA o manda mensaje (no al crear la
  cuenta) → no más chats vacíos. Migración one-shot purgó los vacíos.
- Helper `renderSystemCommand(name, fallback, vars)`. Comandos `/sys_*` editables sembrados:
  deposit, deposit_bonus, bonus, withdrawal, reminder, install_app, welcome, cbu,
  withdrawal_request, install_bonus.

### 7. Fix referidos preview/calcular
- Daba "JSON.parse: unexpected character" = timeout (N llamadas secuenciales a JUGAYGANA,
  1 por referido). Fix: pre-fetch en paralelo (concurrencia 5). Frontend muestra mensaje
  claro si hay timeout.

### 8. Analítica de clientes por publicista (`src/services/publisherAnalyticsService.js`)
- Segmenta por última carga (Transaction): Activo ≤7d · En riesgo 8-21d · Perdido +21d ·
  Nunca cargó · Nuevo ≤7d.
- **UMBRALES ACORDADOS:** ticket alto = promedio ≥ $30.000; fiel = ≥5 cargas.
- Score 0-100 = 40% retención + 30% conversión a carga + 30% fuerza de ticket.
- Endpoints: `GET /api/admin/publishers/ranking`, `/:publisher/analysis`,
  `POST /:publisher/recover` (push a un segmento, solo admin general).
- Panel "Dashboard Publicistas": ranking con score + modal de análisis con segmentos +
  botón "Recuperar" (push FCM a en-riesgo/perdidos).

### 9. Análisis DIARIO por publicista (FTD / ROAS / recargas mismo día)
- `getDailyBreakdown(publisher, from, to)` en publisherAnalyticsService. Por día ART:
  - **FTD** (primera carga histórica de cada cliente): count + monto → para ROAS diario.
  - Total de cargas: count + monto.
  - **Clientes nuevos que recargaron el MISMO día** (ej: cargó 15hs y volvió 20hs):
    count de clientes + count de recargas (2da en adelante) + monto de recargas.
- Endpoint `GET /api/admin/publishers/:publisher/daily?from=&to=` (default últimos 30 días).

### 13. Fix lookup demasiado estricto ("API respondió sin formato esperado")
- En commit 596bf0f endurecí lookupUserOrError: si la respuesta era 2xx + JSON
  pero SIN array `users`/`data` → devolvía error directo. Eso rompía el caso
  legítimo donde JUGAYGANA responde algo tipo `{success:true}` SIN el campo
  `users` cuando la búsqueda no encuentra match.
- Fix: si 2xx + JSON sin array → asumir lista VACÍA → not_found. El caller
  (deposit/withdraw) tiene su propio recovery (CREATEUSER + manejo de
  "already existing"). Mantengo el rechazo a 4xx/5xx y a HTML — esos sí eran
  el bug original que quería evitar. Agregado log con preview de la respuesta
  cuando se cae a este caso, para investigar si pasa seguido.
- También se acepta ahora `data.result[]` además de `users[]`/`data[]`.

### 12. Fix bug "cambié creds JUGAYGANA pero los usuarios siguen yendo al sub-agente viejo"
- Causa: el pool de sesiones JUGAYGANA por publicista (`jugayganaPublisherSessions.js`)
  cachea las sesiones en memoria por 20 min. En deploys multi-instancia (AWS EB
  con auto-scaling), la invalidación tras editar la campaña corría solo en la
  instancia que recibió el PUT — las otras instancias seguían reusando la sesión
  vieja (token del sub-agente anterior) hasta que expirara.
- Fix: en `_ensureSession`, antes de reutilizar la sesión cacheada, cargamos las
  creds actuales de la DB y comparamos `credsSignature` (sha1 sobre user|pass)
  contra la firma que se guardó al loguear. Si cambiaron → descartar la sesión
  y re-loguear con las nuevas. MongoDB es la fuente de verdad compartida entre
  todas las instancias. Costo: 1 query chica por createUser.

### 11. Publisher_admin: buscador + paginación + cambiar contraseña
- Reemplazada la sección "Últimos usuarios creados" por "📋 Mis usuarios" con:
  - Buscador (substring case-insensitive sobre username, Enter o botón Buscar).
  - Tabla paginada: **10 usuarios por página**, orden por createdAt desc (más
    recientes primero), controles Anterior / Página X de N / Siguiente.
  - Botón 🔑 Cambiar contraseña por fila (sólo de usuarios que ÉL creó).
- Endpoints nuevos:
  - `GET /api/admin/publisher-admin/users?page=&search=` (10 por página, sort
    desc, filtra por createdByEmployeeId=mi.id + acquisitionSource=manual).
  - `POST /api/admin/publisher-admin/users/:userId/change-password` con doble
    check de seguridad (target.createdByEmployeeId === mi.id Y role==='user'),
    bumpea tokenVersion (invalida sesiones del cliente), sincroniza la nueva
    contraseña a JUGAYGANA en background vía syncPasswordToJugaygana.
- Refresh automático de la lista tras crear un usuario.

### 10. "Cliente" = sólo los que cargaron + modal de análisis en 3 pestañas
- **DECISIÓN:** un "cliente" ahora es SÓLO quien cargó al menos 1 vez. Los que nunca
  cargaron NO cuentan como clientes (antes "CLIENTES 11" con 5 sin cargar; ahora "6").
  El métrico expone `clients` (depositores), `registered` (todos), `neverDeposited`.
  conversionRate = clients/registered (registrado→cliente).
- Modal de análisis reorganizado en 3 pestañas (más claro/elegante):
  - **✨ Usuarios nuevos**: FTD diario (count+monto para ROAS) + nuevos que recargaron mismo día.
  - **💰 Cargas totales**: total cargado/retirado/neto + tabla diaria de cargas + 💎 ticket alto + 👑 fieles.
  - **🔄 Retención**: activos/en riesgo/perdidos + botón Recuperar (push). Los "nunca cargaron"
    aparecen sólo como nota ("X registrados sin cargar"), no como clientes.
- Ranking: columna Clientes = depositores (muestra "+N sin cargar" en gris).

## Pendientes / ideas mencionadas (NO hechas)
- Mensaje de fueguito editable: hoy se arma del lado del cliente (fire.js →
  sendSystemMessage). Requiere mover la generación al backend.
- Push de recuperación AUTOMÁTICO (cron que detecte clientes que pasan a "en riesgo").
- Gráfico de evolución mes a mes por publicista.
- Bases de referidos MUY grandes: el preview podría seguir acercándose al timeout → subir
  idle timeout del ALB (config AWS) o calcular por referidor específico (ya soportado via
  `referrerUserId`).
- Mensajes operativos NO editables a propósito (alerta bonus fallido, error sync password,
  "comando no encontrado", "chat movido a pagos", "chat cerrado", "contraseña cambiada por
  admin"). Pasar a editables si el owner lo pide.

## Notas operativas
- Reiniciar el server tras deploy → corren las migraciones de startup y se siembran los
  comandos `/sys_*`.
- No hay `node_modules` en el entorno local del owner (Tails) → sólo se puede validar con
  `node --check` (syntax), no correr el server.
