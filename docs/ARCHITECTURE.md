# ARCHITECTURE — Cómo funciona VIPCARGASANTINO

> Mapa arquitectónico para entender el repo y modificarlo sin romper nada.
> **No reemplaza leer el código** del área puntual que vayas a tocar — el código es la
> verdad y este doc puede quedar viejo. Si encontrás algo desactualizado acá, corregilo
> (regla permanente en CLAUDE.md: este doc se actualiza junto con WORKLOG.md).
>
> Última actualización integral: **2026-07-09** (lectura de punta a punta de todo el
> repo: server.js completo, clientes JUGAYGANA, 28 modelos, servicios, PWA y panel).
> Actualización parcial 2026-11-04: **sección propia "🏛️ Bancos — Configuración" en el panel (#122, réplica #224 de CARGASGIROXactivo: todo lo de bancos salió de COMANDOS; mismos ids/endpoints)** y **hasta 3 CUENTAS hgcash con cuenta ACTIVA rotable (#121, réplica #223/#223b de
> CARGASGIROXactivo)** — ver "Cuentas hgcash múltiples" en la auto-carga del banco.
> Actualizaciones parciales posteriores: reembolsos por rango/diario (#97–#102) y
> **lotes con regalo (2026-10-02, #103)**.
> Los números de línea derivan con cada cambio — usalos como referencia aproximada y
> confirmá con grep.

Índice:
1. Visión general del negocio
2. Modelos de datos y relaciones
3. Ciclo de request / autenticación / roles
4. Integración JUGAYGANA (4 clientes)
5. Flujos principales (paso a paso)
6. Front-end: PWA cliente y panel admin
7. Motores automáticos / crons
8. Convenciones importantes
9. Trampas / "no rompas esto"

---

## 1. Visión general del negocio

Sala de juegos para Argentina que es un **wrapper sobre JUGAYGANA** (plataforma de
juego externa, `admin.agentesadmin.bet`; la web del jugador es `jugaygana44.bet`).
El sistema VIPCARGAS:
- Capta jugadores (pauta/publicistas/referidos/orgánico) y los crea en JUGAYGANA por API.
- Gestiona **cargas** (manuales por agente, o AUTOMÁTICAS vía banco hgcash + IA de
  comprobantes) y **retiros** (self-service con confirmación de agente y pago
  automático por hgcash).
- Da **reembolsos** sobre la pérdida real/NETWIN (diario/semanal/mensual, % según
  **rango** 🥉🥈🥇 por pérdida del mes; el diario se eliminó 2026-07-28 y VOLVIÓ
  2026-08-29 con su propio % por rango), **ruleta diaria**,
  **fueguito** (racha), **bono instalación** (cupón 100% próxima carga; antes $5.000),
  **referidos** (% sobre el NETWIN de los referidos: plano 3% editable o NIVELES por referidos
  activos, #105), **campañas/publicistas** con sub-atribución
  por influencer y **lotes de notificaciones con regalo** (% en la carga o fichas, #103).
- El "saldo real" del jugador vive en JUGAYGANA; VIPCARGAS guarda atribución, bonos,
  reclamos y el registro permanente de transacciones.

UX del cliente: PWA (`public/`) con chat en vivo (Socket.IO) + push (FCM). Los
agentes operan desde `public/adminprivado2026/`. Deploy: AWS Elastic Beanstalk
(posible multi-instancia → Redis para socket.io adapter, rate-limits y locks).
Secrets desde AWS SSM cargados async en el bootstrap (final de server.js).

## 2. Modelos de datos y relaciones (`src/models/`)

Todos los modelos canónicos viven en `src/models/`. `config/database.js` los
re-exporta (NO los redefine, salvo **ExternalUser** y **UserActivity** que son
exclusivos suyos) y es el `connectDB` REAL que usa server.js (TTL de mensajes con
autorreparación de índice). `src/models/index.js` tiene OTRO connectDB con las
migraciones de índices de referidos — **NO se usa desde server.js** (solo exporta
modelos); sus migraciones corren únicamente si algo llamara a ese connectDB.

### Núcleo
- **User** — jugadores y staff. Claves: `id` (uuid string — casi todo el código usa
  `id`, NO `_id`), `username` + **`usernameLower`** (copia indexada para búsquedas
  case-insensitive; la mantiene un pre-save + backfill en cada arranque — ver
  `findUserByUsernameCI`), `password` (bcrypt vía pre-save), `role`, `phone` +
  **`phoneKey`** (clave normalizada para unicidad — quita país/0/9 AR), `phoneVerified`,
  `phoneVerificationPending` (bloquea SOLO retiros), `mustChangePassword` (bloquea casi
  todo vía authMiddleware), `tokenVersion` (revocación de sesiones), `isBlocked`/
  `blockReason`. JUGAYGANA: `jugayganaUserId` (numérico — clave para operar sin lookup),
  `jugayganaSyncStatus`, `source`. FCM: `fcmToken` legacy + `fcmTokens[]`
  (multi-dispositivo, `context:'standalone'` = PWA instalada). Atribución:
  `acquisitionCampaign/Source/Influencer/Utm`, `createdByEmployeeId`. Referidos:
  `referralCode`, `referredByUserId`. Meta: `metaFbc/metaFbp/landingUrl`.
  Anti-multicuenta: `registrationIp/UserAgent`. Panel: `tags[]`, `adminNotes`,
  `tagHistory`. Otros: `installBonusClaimed` + cupón `installBonus100Pending/
  GrantedAt/UsedAt/UsedBy` (100% próxima carga por instalar la app), `notificationPlan`,
  `notifMonthlyCounts`, `loginWithoutPassword`, `withdrawalAccount`, `pendingAccessCode`.
- **Transaction** — registro PERMANENTE (sin TTL). `type`: deposit|withdrawal|bonus|
  refund|transfer|referral_commission|fire_reward. `metadata.source` distingue regalos
  ('install_bonus','welcome_gift') y devoluciones ('payout_refund') que se EXCLUYEN de
  los reportes de carga real. **Fuente de toda la analítica.**
- **Message** — chat. **TTL 3 días** (índice sobre `timestamp`, autorreparado en
  connectDB). `senderRole` define el lado; `adminOnly:true` = solo lo ven admins;
  `metadata.kind:'welcome'` = throttle de bienvenida.
- **ChatStatus** — estado de conversación (open/closed/payments/comunidad + category
  cargas/pagos). Se crea recién con ACTIVIDAD del usuario (welcome o primer mensaje),
  no al crear la cuenta. Lleva el reloj SLA (`pendingSince/Preview/Type`).
- **ChatDelay** — snapshot permanente de demoras de atención que superaron el umbral
  (sobrevive al TTL de Message). Umbrales: cargas 2min / pagos 30min (configurables).

### Plata / banco automático (hgcash)
- **BankMovement** — cada movimiento que hgcash notifica por webhook. `matchStatus`:
  pending→claiming→shadow_matched|auto_charged|manual_charged|needs_review|duplicate|
  error|ignored. Dedupe por `movementId` único.
- **Comprobante** — cada imagen que la IA (Claude vision) clasificó como comprobante.
  `dedupeKey` (N° operación normalizado, descartando CBU/CUIT) + `imageHash` (SHA-256)
  para detectar reutilización. `bankMatchStatus` para la auto-carga.
- **HgcashCharge** — candado de idempotencia de la carga automática: índice único por
  `chargeKey` (coelsaCode) — la MISMA transferencia se acredita UNA sola vez entre
  instancias. Si la carga falla en JUGAYGANA, el registro se BORRA para permitir retry.
- **PendingPayout** — retiro self-service pendiente de que un agente confirme.
  `deductAtPay:true` (flujo actual) = las fichas se descuentan AL CONFIRMAR, no al
  solicitar. `debitConfirmed` = verificación anti-retiro-fantasma (el saldo tiene que
  haber bajado de verdad). `status`: pending_review→paying→paid|failed|cancelled.

### Captación / marketing
- **Campaign** — publicista/pauta. `code` inmutable (va en la URL). Creds JUGAYGANA
  opcionales del sub-agente (`jugayganaPassword` con `select:false`, texto plano) +
  `influencers[]` (lista fija para sub-atribución analítica).
- **CampaignClick** (TTL 90 días), **InfluencerStory** (placement con costo; la
  atribución de registros es por VENTANA HORARIA calculada a demanda en
  publisherAnalyticsService).
- **Referral**: ReferralEvent (atribución, 1 por referido), ReferralCommission
  (cálculo por período `YYYY-MM`, con liquidación INCREMENTAL/delta —
  `settledOwnerRevenue`; desde #105 `totalOwnerRevenue` guarda el NETWIN, el nombre
  quedó por compatibilidad), ReferralPayout (pagos, soporta múltiples por período),
  ReferralMilestoneClaim (solo historial de premios viejos del hermano; acá nunca se
  crean). Config: `referralRate` (% plano) y `referralMilestones` (niveles).

### Notificaciones / retención
- **NotificationRule** (+ Suggestion con approval-gate 48h, + NotificationHistory con
  tracking de ROI), **NotifTemplate** (tipos: invitacion|regalo|reembolso — bono_50/100
  ELIMINADOS), **ScheduledNotif** (once/daily/weekly, worker cada 60s), **PromoBonus**
  (bono de carga vigente ≤30%, 1 sola carga, cap de LECTURA a 30% en
  `_getActivePromoBonus`; los de LOTE — `sourceRuleCode:'lote'`, `sourceRuleId`=id del
  lote — están exentos del cap y suman `autoApply`, `applyScope` first|all,
  `applyFromMin/ToMin` (franja diaria ART), `usesCount`, `usesTotalBonus`),
  **NotifBatch** (lote con regalo #103: modo code|window, regalo percent|fixed,
  audiencia, `sendDone` y `recipients[]` con canal/entrega/canje/crédito por
  destinatario — el claim atómico por destinatario es la idempotencia del envío y del
  canje), **BonusStrategyConfig** + **StrategyEnrollment** (estrategia
  por voto de encuesta — APAGADA), **EncuestaVote/EncuestaFire** (motor encuesta —
  bonos apagados), **InactividadFire** (motor inactivos — APAGADO).
- **DailyRouletteSpin** — 1 giro/día (índices únicos userId+dateKey y
  username+dateKey). `prizeType` cash|percent|none (#113). Cash: auto-crédito en JUGAYGANA
  + Transaction `source:'daily_roulette'`; `credit_failed` → retry desde panel. Percent:
  `percent_pending` → `percent_used` (usedAt/usedBy/usedOnAmount/usedBonusARS) o
  `percent_expired` (24 h). El % vigente vive en `User.dailyRoulettePendingPct/Label/WonAt`.
- **Review** (1 por user, moderada), **OtpCode** (TTL 5 min, hash bcrypt, 3 intentos),
  **FbAdsWebhookQueue** (cola de reintentos al sistema externo fb-ads),
  **RefundClaim** (índice único userId+type+periodKey contra doble cobro),
  **FireStreak** (racha fueguito + premios pendientes), **Config** (key/value: cbu,
  hgcash, refundTiers (rangos 🥉🥈🥇; refundPercents quedó huérfana en DB),
  fireMilestones, flags de migración one-shot, etc.),
  **Command** (comandos `/...` y mensajes automáticos `/sys_*`, `isSystem:true`).

## 3. Ciclo de request / autenticación / roles

- `authMiddleware` (server.js ~L2477): JWT del header `Authorization: Bearer` o de la
  cookie httpOnly `admin_api_session` (el panel usa cookie). Valida firma HS256, busca
  el User por `id` con select mínimo (`AUTH_USER_FIELDS` — ⚠️ si un chequeo nuevo
  necesita otro campo, sumarlo ahí), chequea isActive/isBlocked/`tokenVersion`.
  publisher_admin: lockdown contra `PUBLISHER_ADMIN_ALLOWED_PATHS`. mustChangePassword:
  solo deja pasar `MUST_CHANGE_PASSWORD_ALLOWED_PATHS` (admins se auto-limpian).
- Cambio de contraseña (`POST /api/auth/change-password`, variante temporal `/pending`):
  el teléfono es OPCIONAL (#114; solo el retiro exige `phoneVerified`). Teléfono nuevo →
  OTP `change-password`. **#129h:** sin `mustChangePassword`, las DOS rutas exigen `currentPassword`
  SIEMPRE (401 `BAD_CURRENT_PASSWORD`, antes de mirar el SMS; el OTP de un teléfono nuevo no prueba
  quién es el dueño). `/pending` no toca un celular YA verificado (cambia solo la clave,
  `phoneKept:true`); sin celular verificado guarda el del pedido como no verificado + `pendingAccessCode`.
  ⚠️ No agregar una ruta que cambie clave/celular con solo el JWT sin esa prueba.
  `closeAllSessions` sube `tokenVersion` Y devuelve `token` fresco para que la sesión que
  hizo el cambio siga viva (el front lo guarda; sin `token` cae al relogin).
- Middlewares de rol: `adminMiddleware` (admin/depositor/withdrawer/comunidad),
  `depositorMiddleware` (admin/depositor/comunidad), `withdrawerMiddleware`
  (admin/withdrawer), `publisherAdminMiddleware`. Acciones sensibles re-chequean
  `req.user.role === 'admin'` explícito (patrón obligatorio — ver #80).
- **`src/middlewares/auth.js` es OTRO sistema de auth** (access 15m + refresh 7d,
  blacklist EN MEMORIA no compartida entre instancias) usado SOLO por las rutas de
  referidos. Lazy getters de JWT_SECRET (SSM carga después del require).
- Secrets: `loadSecretsFromSSM()` en el bootstrap async → NUNCA leer secrets al
  require; leerlos en runtime.
- Cookies admin: `admin_session` (Path=/adminprivado2026) + `admin_api_session`
  (Path=/api), 8h, SameSite=Strict. `GET /api/admin/me` revalida la cookie contra DB
  y devuelve un token fresco para Socket.IO.
- Rate limiting: `generalLimiter` 300/min (keyed por cookie de sesión admin o IP; en
  memoria), `authLimiter` 10/min y `sensitiveLimiter` 10/15min (Redis compartido con
  fallback a memoria — `RedisBackedRateStore`), `smsIpLimiter`/`bulkSmsIpLimiter`/
  `registerIpLimiter` (Redis INCR+EXPIRE con fallback).
- Socket.IO (~L7325): `authenticate` revalida contra DB (isActive/isBlocked/
  tokenVersion). Rooms: `admins`, `user_<id>`, `chat_<id>`. Maps `connectedUsers`/
  `connectedAdmins`. Entrega con ack-timeout 3s → fallback push FCM (socket fantasma).

## 4. Integración JUGAYGANA (4 clientes, cada uno con SU sesión)

| Cliente | Usa | Para qué |
|---|---|---|
| `jugaygana.js` (raíz) | server.js | **Cargas/retiros/bonos/reembolsos.** `ensureSession` (mutex+retry), `lookupUserOrError` (tri-estado found/not_found/error — NO interpretar timeout como "no existe"), `depositToUser`/`withdrawFromUser` (con recovery CREATEUSER si not_found), `creditUserBalance` (bonus, 3 intentos — ⚠️ REENVÍA ante HTML/timeout; acepta `jugayganaUserId` para saltear el lookup), **`creditUserBalanceVerified`** (#103: mismo crédito SIN reenvío a ciegas — verifica por saldo y devuelve `ambiguous:true` si no puede confirmar; hoy solo la usan los lotes), `syncUserToPlatform`, `changeUserPassword`, `getUserNet*`, rangos de fecha ART. **Montos ×100 (centavos).** |
| `jugaygana-movements.js` (raíz) | server.js | `getUserBalance(WithRetry)` y `makeBonus` (delega en el anterior). ⚠️ Sus `makeDeposit`/`makeWithdrawal` mandan el monto SIN ×100 y con recovery inferior — **no usarlos para mover plata** (hoy no los usa ningún flujo de plata). |
| `src/services/jugayganaService.js` | referidos, passwords, platform-login | `bonus()` (DepositMoney+childid — NO CREDITBALANCE, regresión PR#189/190), `changeUserPasswordAsAdmin`, `loginAsUser`, `getUserInfo`. |
| `src/services/jugayganaPublisherSessions.js` | publisher_admin create-user | Pool de sesiones por Campaign (creds propias del sub-agente). Firma sha1 de creds → re-login si cambian en DB. |

Además `src/services/referralRevenueService.js` consulta `royalty-statistics`
(**header `X-Token`**, no Bearer) con **`child_user_id` OBLIGATORIO** (sin él devuelve
el agregado GLOBAL del agente → números inflados). Es la fuente del NETWIN de
reembolsos Y del revenue de referidos. **Fechas SIEMPRE como epoch en segundos** de
instantes ART (`D 00:00:00-03:00` → `D 23:59:59-03:00`; ej. 28/08/2026 = 1787886000 →
1787972399): texto `YYYY-MM-DD` u hora sin zona JUGAYGANA lo lee como UTC con fin
excluido → ventana corrida 3 h (bug hasta 2026-08-29, ver WORKLOG #102). Los rangos
salen de `jugaygana.js` (`getYesterdayRange…`, `getLastWeekRange…`, `getLastMonthRange…`,
`getCurrentMonthToDate…`, `getMonthToDateRangeForDate…`) y de `utils/periodKey.getPeriodRange`
(referidos, mes ART). `jugayganaUserLinkService.resolveJugayganaUserId`
hace backfill al vuelo del id faltante.

**Comportamiento clave:** JUGAYGANA es flaky — responde HTML (Cloudflare) de forma
intermitente. Todos los clientes tienen auto-retry + detección de HTML + renovación de
sesión. Montos en **centavos** (×100) al API. Fechas en hora Argentina (ART, UTC-3).
NUNCA asumir respuesta inmediata; reusar estos clientes.

## 5. Flujos principales

- **Registro**: `POST /api/auth/register` (user+pass; OTP solo si manda teléfono) o
  `register-quick` (link de pauta con campaignCode válido, sin SMS,
  phoneVerificationPending=true → no puede retirar hasta verificar). Crea en JUGAYGANA
  PRIMERO; guarda atribución, fbc/fbp, registrationIp. Crea ChatStatus solo el flujo
  público (los usuarios creados por admin/publisher NO — evita chats vacíos).
  - **Alta pública = nunca vincular (#135, réplica #279c de BUFFALOGIROX):** si `syncUserToPlatform` contesta
    `alreadyExists` (el nombre ya existe en la JUGAYGANA vieja), `register` y `register-quick` responden 400
    `USERNAME_TAKEN` "Ese nombre de usuario ya está en uso. Elegí otro." ANTES de crear User/ChatStatus/ReferralEvent: el
    alta no prueba la clave de ese jugador (vincular = quedarse con su cuenta y su saldo). En jugaygana.io ya era así (#129c).
    Las altas del personal (`/api/users`, `/api/admin/users`, publicista) siguen vinculando.
  - `syncUserToPlatform` usa el lookup TRI-ESTADO y devuelve
    `{success, alreadyExists?, jugayganaUserId, jugayganaUsername}` o
    `{success:false, error:<STRING>, code, transient}`. `code` ∈ `LOOKUP_UNAVAILABLE` ·
    `EXISTS_UNCONFIRMED` · `PLATFORM_UNAVAILABLE` · `CREATE_FAILED`; `transient:true`
    = caída de la plataforma, NO culpa del nombre elegido (el front muestra el mensaje
    tal cual, sin el prefijo "No se pudo crear el usuario en JUGAYGANA:").
  - Si CREATEUSER responde "already existing", se re-busca (3× cada 1,5 s) y se VINCULA
    la cuenta existente en vez de fallar — misma red de seguridad que
    `depositToUser`/`withdrawFromUser`. ⚠️ Consecuencia de diseño (preexistente): un
    username que ya existe en JUGAYGANA se vincula a la cuenta de plataforma existente,
    con el saldo y la contraseña que esa cuenta ya tenía.
- **Link de acceso de un solo uso** (#112, réplica #111 de PAUTANUEVAsantino): el agente
  (admin/depositor, o publisher_admin solo para usuarios que creó) genera
  `PUBLIC_BASE_URL/?acceso=<token>` con `issueAccessLinkFor` (se guarda SOLO el sha256 en
  `User.accessLinkHash` + `accessLinkCreatedAt`); el alta de clientes lo devuelve como
  `accessLink`. `POST /api/auth/access-link` (público, authLimiter) canjea: `findOneAndUpdate`
  atómico que exige ≤72 h, borra el hash y fuerza `mustChangePassword:true` → JWT 30 d. La PWA
  (`VIP.auth.tryAccessLink`, primero en app.js) saca `?acceso=` de la URL antes de canjear y
  sigue con `verifyToken()` (recuadro obligatorio de contraseña). Regenerar pisa el hash.
- **Login**: `POST /api/auth/login` (~L3341). `findUserByUsernameCI` con
  `critical:true` (fallback regex SIEMPRE disponible — nadie queda afuera). Importa de
  JUGAYGANA si no existe local. Soporta login por teléfono, OTP y `temporaryCode`.
  Roles staff reciben las cookies admin. JWT 30d (registro: 90d).
- **Pauta / vanity URL**: `GET /:code` matchea Campaign.code exacto (DB directa) o slug
  del publisher (cache 30s). Setea cookie httpOnly `vip_campaign` (60 días) → el server
  reinyecta el código en CADA carga SPA (`renderIndexHtml`) para que "registro sin SMS"
  sea determinístico (las webviews de Meta rompen localStorage).
- **Bienvenida**: `POST /api/messages/welcome` — mensajes de SISTEMA + upsert de
  ChatStatus. Throttle 24h server-side. Guard `_isStaleClientWelcome` descarta
  bienvenidas-fantasma de PWA cacheadas viejas.
- **Chat**: HTTP `POST /api/messages/send` + socket `send_message` (misma lógica
  duplicada: validaciones, comandos `/`, SLA, comprobantes). Imagen de cliente →
  `analyzeComprobanteFromMessage` (IA, fire-and-forget) → aviso adminOnly
  (duplicado/verificado/manual) → `hgcashMatchFromComprobante`.
- **Carga manual**: `POST /api/admin/deposit` → `jugaygana.depositToUser` (+bonus
  separado tras pausa 700ms; el mensaje al cliente refleja el resultado REAL; si el
  bonus falla → alerta adminOnly). Consume PromoBonus vigente y movimiento hgcash
  pendiente del mismo monto (`hgcashConsumeOnManualDeposit`). Mensajes `/sys_deposit*`,
  `/sys_reminder`, `/sys_install_app`, `/sys_recover_100`.
- **AUTO-CARGA hgcash** (`POST /api/hgcash/webhook`, firma HMAC sobre rawBody con el
  secreto del PANEL **o** el de SSM — `_hgcashWebhookSecrets`, #106 —, fail-closed en prod): guarda BankMovement → matching contra Comprobantes por
  monto + (N° operación==coelsa/externalID, o nombre de origen + destino consistente)
  dentro de una ventana (60min desde comprobante / 10min desde movimiento). Ambigüedad
  → NO carga. `hgcashAutoCarga`: claims atómicos de movimiento y comprobante → modo
  sombra o real → **mínimo $2.000** (menor → needs_review + aviso) → candado
  HgcashCharge por coelsa → guard anti-duplicado (misma carga <8min → needs_review) →
  `depositToUser` → Transaction + mensaje + SLA. Fallo → reintentable hasta 3 veces.
  **Fan-out** (#94/#106): reenvía el webhook crudo+firma a las otras páginas que comparten
  la cuenta hgcash. Destinos desde el panel (`Config['hgcashFanout'].urls`, hasta 5, cache
  30 s; si el Config existe manda el panel) o, sin config, `HGCASH_FANOUT_URL` ('off' para
  apagar). Anti-círculo: lo que llega con `X-Forwarded-By` no se reenvía; nunca a la URL
  propia. Stats por destino en memoria (`GET /api/admin/hgcash/fanout`).
  **Credenciales hgcash desde el panel** (#106): `Config['hgcashCredentials']` cifrado
  (AES-256-GCM, clave derivada de `JWT_SECRET`); `hgcashService.getToken()` = override del
  panel > `HGCASH_API_TOKEN`; se cargan a los 8 s del arranque y cada 60 s. `GET/POST/
  DELETE /api/admin/hgcash/credentials` (el POST prueba el token con `getAccounts(token)`
  y limpia el `accountId` cacheado).
- **Webhook hgcash — secreto exclusivo (#107, 2026-10-13):** si hay secreto cargado en el panel,
  `_hgcashWebhookSecrets()` devuelve SOLO ese: el `HGCASH_WEBHOOK_SECRET` de SSM deja de valer y
  los avisos de la cuenta hgcash vieja se rechazan. Sin secreto en el panel vale el de SSM. ⚠️ Si
  las dos cuentas comparten usuario/secreto de hgcash esto no alcanza (no hay filtro por CBU destino).
- **Retiro self-service**: `POST /api/withdrawal/request` — exige phoneVerified, lock
  anti-doble, chequeo de saldo (UX), dedup 10min → crea PendingPayout
  (`deductAtPay:true`, SIN descontar) → mueve el chat a Pagos. El AGENTE confirma:
  `POST /api/admin/payouts/:id/pay` → `_deductChipsAtConfirm` (saldo → withdraw →
  verificación anti-fantasma de que bajó) → cash-out hgcash (externalID=payout.id =
  idempotencia; retry con accountId fresco ante 403) → webhook/poller confirma DONE →
  aviso `/sys_payout_paid` + comprobante PDF (foto vía mupdf + link permanente
  `/api/payout-receipt/:id`). Rechazo (`/cancel`): si NO se descontó → nada que
  devolver; si se descontó → devolución (split bonus/fichas para pagos legacy).
  `pay-other-bank` = pago manual (descuenta igual). Poller `_pollPayingPayouts` cada
  45s (últimas 2h) cubre webhooks perdidos.
- **Reembolsos** (rediseñados 2026-07-28 #97; diario repuesto 2026-08-29 #101):
  DIARIO, semanal y mensual. `POST /api/refunds/claim/{daily|weekly|monthly}` —
  lock Redis, ventanas de `models/refunds.js` (diario: 1 por día ART, reembolsa AYER,
  `canClaimDailyRefund` decide por `periodKey daily:YYYY-MM-DD` + claim de hoy ART;
  semanal: lunes/martes; mensual: desde día 7), NETWIN real de
  `referralRevenueService.getUserNetwinForDateRange`. El **% sale del RANGO** del
  cliente (`Config['refundTiers']`, editable panel→COMANDOS, solo admin general): **#108
  (réplica #163 del gemelo): cada rango tiene su % por TIPO** `{ daily, weekly, monthly }`
  (`computeRefundTier(loss, tiers, type)` → `percent` del tipo + `pcts` con los tres; alias
  `dailyPercent`); defaults 🥉 bronce hasta $30.000 = 3/3/3, 🥈 plata hasta $100.000 = 5/5/5,
  🥇 oro = 10/10/10. La config vieja `{percent, dailyPercent}` se mapea sola (daily =
  dailyPercent, weekly = monthly = percent). `/api/refunds/status` devuelve `tier.pcts` y el
  `percentage` de cada tipo; la PWA muestra "D/S/M%". El rango se calcula sobre la pérdida
  NETWIN mensual: el MENSUAL usa el netwin del propio mes reembolsado; SEMANAL y DIARIO
  usan el mes al que pertenece el INICIO del período (lunes de la semana / el día de
  ayer) — helper `refundTierRangeForPeriodStart`: mes en curso a hoy, o el mes anterior
  completo si el período arrancó allá (decidir por el fin del período era un bug de
  arranque de mes). `GET /api/refunds/status` devuelve `tier` (rango en vivo del mes
  en curso + `percentage` + `dailyPercentage` + nextTier + tabla con ambos %) y
  `daily/weekly/monthly` con `percentage`, `tier`, `potentialAmount`, `nextClaim`.
  Guard `refundAmount <= 0` ANTES de reservar (no quemar el período por $0).
  **El RefundClaim se CREA antes de acreditar** (el índice único `userId+type+periodKey`
  es el candado atómico contra doble cobro; si el crédito falla se borra la reserva;
  ver #96). RefundClaim guarda `tier`. Config admin: `GET/POST /api/admin/refund-tiers`
  (reemplazó a refund-percents).
  **#133 REEMBOLSO-LENTO (réplica #278 de BUFFALOGIROX) — lecturas, dos modos:** la PANTALLA (`/api/refunds/status`) pide las 4
  lecturas con `{ staleOk: true }` → `plat.getUserNetwinForDateRange` contesta AL INSTANTE con la última lectura buena del MISMO
  rango (jugaygana.io: `_statsLastGood` en `giroxService.getPlayerStats`; JUGAYGANA vieja: `_oldNwLastGood` en la fachada), la
  refresca de fondo si tiene > 10 min (un intento de 50 s, pausa de 3 min tras un fallo) y, sin lectura guardada, lanza UNA lectura
  larga por clave y espera ~18 s (si no llegó: `code:'pending'` ⇒ ese período se ve en $0 esa vez y la próxima apertura ya lo tiene).
  Los RECLAMOS pasan `_REFUND_CLAIM_READ_OPTS` (`fresh`, `retryable:false`, 35 s — env `REFUND_CLAIM_STATS_TIMEOUT_MS`, 5–40 s —,
  `maxQueueWaitMs: 5000`); en el diario y el semanal la lectura del rango (`refund-tier`) va EN PARALELO con la del período, y en un
  mudado el tramo viejo y el de jugaygana.io también ⇒ lectura ≤ ~40 s y el crédito entra antes de los 60 s de nginx.
  ⚠️ **Una lectura con `staleOk` NUNCA llega a un pago** (con `fresh` se ignora). Sin opts (cron de recordatorios, panel de
  referidos) todo sigue igual que antes. No toca el motor de mudanza. Test: `node scripts/test-refund-slow.js`.
- **Referidos** (#105, réplica #168-#175 del hermano): el link es
  `PUBLIC_BASE_URL/?ref=CODE` (`/linkreferido?ref=` redirige; va ANTES de la vanity
  `/:code`). La PWA guarda `?ref=` 30 días, lo deja FIJO en el registro
  (`window._vipRefLocked`, prioridad sobre la pauta) y abre el registro solo si llegó
  sin sesión. Cliente: `GET /api/referrals/dashboard` (link, tabla por referido con
  NETWIN del mes en vivo — `_referralNetwinMonth` → `royalty-statistics`, cache 15 min,
  concurrencia 4, tope 60 — y nivel), popup + card del home + modal + chooser de
  WhatsApp/Telegram. **Tasa:** `referralTierService.resolveReferralRate(user)` =
  `referralRateOverride` > niveles por referidos ACTIVOS (`Config['referralMilestones']`:
  activo = cargas reales acumuladas ≥ `minChargedARS`; defaults 0% / 3→1% / 5→2% /
  10→3%) > % plano (`Config['referralRate']`, default 3%, cargado al arrancar y cada
  60 s). **Base de la comisión = NETWIN** (`max(0, total_ggr)`). Cálculo mensual:
  preview/calculate (delta incremental sobre ledger de payouts) / payout (acredita con
  `jugayganaService.bonus`). Admin: `GET /api/referrals/admin/activity` (sin JUGAYGANA),
  `GET /api/admin/referrals/:userId/netwin` (en vivo, tope 80), `GET/POST
  /api/admin/referral-rate`, `GET/POST /api/admin/referrals/milestones-config`.
  `POST /api/referrals/milestones/claim` → 410 (sin premios en plata). Ver §4 y gotchas.
- **Ruleta diaria (v2, #113)**: premios y gates desde `Config['dailyRoulette']`
  (`GET/POST /api/admin/daily-roulette`): `enabled` (default OFF), `requireDeposits` en
  los últimos `depositDays` días (0 = histórico; cuenta `deposit` sin regalos),
  `requireAppInstalled`, `prizes[]` {type cash|percent|none, value, weight}. Pick
  ponderado + **budget pacing** (solo premios cash; si excede → "sin premio"/primer %).
  Cash → `creditUserBalance` + Transaction bonus `source:'daily_roulette'`. Percent →
  pendiente 24 h en el User; lo consume la próxima carga vía
  `_applyDailyRoulettePctOnDeposit` (reserva atómica → tope del lote →
  `creditUserBalanceVerified` → Transaction `appliedOnDeposit:true` + spin `percent_used`).
  Enganchado en `/api/admin/deposit` (sin bonus del agente, ANTES del lote, misma carrera
  `LOTE_MANUAL_WAIT_MS`) y en `hgcashAutoCarga` (tras el bono app, antes del lote). Bonus
  manual del agente consume el % pendiente (bono 0). `POST /api/admin/roulette/reset-user`
  borra el giro de hoy + % pendiente de UN usuario.
- **Fueguito**: reclamo diario sin requisitos; premios de hitos (editables en panel,
  Config['fireMilestones']) exigen actividad de cargas y expiran el mismo día.
- **Bono instalación** (desde 2026-07-28 = **cupón 100% EXTRA en la próxima carga**,
  ya NO acredita $5.000): exige standalone real (token FCM), teléfono verificado,
  anti-multicuenta por token FCM compartido. La reserva atómica del claim setea
  `installBonusClaimed` + `installBonus100Pending/GrantedAt` en un solo update (sin
  plata → sin rollback). El AGENTE lo ve como banner verde en el chat del panel
  (patrón fueguito), aplica el +100% a mano en el modal de carga y lo marca usado con
  `POST /api/admin/users/:id/install-bonus-100/apply` (update atómico con guard).
  Mensaje `/sys_install_bonus_100`. Reporte: sección "Bono App (100%)" del panel
  (`/api/admin/central/welcome-bonus` distingue legacy $5.000 vs cupón).
- **Lotes con regalo** (#103, réplica de AUTOREEMBOLSOSjygactivo): el agente (admin/
  depositor) arma el lote en panel → Notificaciones. `POST /api/admin/notif-batches/preview`
  resuelve la audiencia (lista / segmento por cargas o login / todos) y muestra el canal
  de cada uno; `POST /api/admin/notif-batches` crea el `NotifBatch` y patea el motor
  (`_processNotifBatchQueue`): por cada destinatario, claim atómico → (modo window con %)
  crea el PromoBonus → `Message` de sistema + `sendPushIfOffline`
  (devuelve `{delivery}`) → guarda la entrega. Código PÚBLICO = lote sin destinatarios
  (`sendDone:true`), los que canjean se appendean. `GET /api/admin/notif-batches[/:id]` =
  historial + detalle (fuerza el vencimiento lazy de los bonos del lote).
  - **Fichas por tiempo = RECLAMAR** (owner 2026-10-03, #104): el motor solo avisa; el
    cliente ve "Reclamar $X" en el inicio (`#giftPendingCard`) y en el modal 🎁
    (`GET /api/gift-code/pending`) y `POST /api/gift-code/claim-pending {batchId}` →
    `_tryClaimPendingGift` (reserva atómica `claimedAt`, solo lote vigente) →
    `_creditFixedGiftAfterClaim` (topes, `creditStartedAt`, crédito verificado). Lo
    que nadie reclama antes de vencer no cuesta plata.
  - **Canje** (`POST /api/gift-code/claim`, cliente, `giftCodeLimiter` 10/min por
    usuario): `_tryClaimNotifBatchCode` reserva
    atómico en `recipients` (un canje por usuario; cupo `maxClaims` en públicos) → fichas:
    `_creditFixedGiftAfterClaim` → `_creditNotifBatchGift` (topes 3/24 h y $300k/7 d
    sobre Transaction `notif_batch`) →
    %: `_activateBatchPromoBonus` (vence a `useHours` del canje; reemplaza el bono activo
    anterior — UN cartel a la vez).
  - **% automático en las cargas** (hooks en `POST /api/admin/deposit` si el agente NO
    puso bonus, y en `hgcashAutoCarga`): `claimAutoPromoPercent` (reserva atómica; respeta
    franja horaria ART) → `_loteBonusAmount` (tope: % completo hasta `firstCapARS` $5.000,
    excedente al `firstExcessPct` 20% — `Config['hgcashAppBonus']`) →
    `jugaygana.creditUserBalanceVerified` → `_finishLoteBonusCredit`: OK →
    `settleAutoPromoPercent` + Transaction `bonus` `source:'notif_batch_auto'`; fallo
    LIMPIO → `revertAutoPromoPercent` + nota interna; **AMBIGUO → bono consumido +
    `_alertMoneyAmbiguous` (nota 🛑 + socket `security_alert`), nunca se reintenta**. La
    carga MANUAL espera el crédito como mucho `LOTE_MANUAL_WAIT_MS` (20 s); pasado eso
    responde y el bono se cierra en segundo plano (aviso aparte al cliente). Una carga = como mucho UN bono automático (si el agente carga con
    bonus a mano va el suyo y el bloque ROI marca usado el del lote).
  - Modo "lo aplica el agente": cartel verde del chat (`GET /api/admin/promo-bonus`,
    incluye regalos de $ fijo) + `POST /api/admin/promo-bonus/:id/use`.
- **SLA demoras**: reloj en ChatStatus (`delayClockOnUserMessage`/`delayClockResolve`);
  responder (mensaje/comando/carga/retiro/CBU) o cerrar lo resuelve; sobre-umbral →
  ChatDelay. Reporte `GET /api/admin/chat-delays` (solo admin).

  **Cuentas hgcash múltiples (#121, réplica #223/#223b de CARGASGIROXactivo):** `Config['hgcashAccounts'] = { accounts: [{ key, label,
  tokenEnc, secretEnc, …Last4, accountId, accountName, cbu, alias, bank, titular, incomingEnabled }], activeKey, switchedBy/At, incomingMode }`,
  cifrado igual que antes; cada instancia lo descifra en memoria a los 8 s y cada **15 s** (`_hgAccounts`, `_hgActiveKey`, `_hgIncomingMode`).
  `Config['hgcashCredentials']` (una sola cuenta) se migra solo a `a1` la primera vez; panel > SSM (`HGCASH_API_TOKEN` / `HGCASH_WEBHOOK_SECRET`
  valen solo sin cuentas en el panel). La **ACTIVA** paga (`hgcashPay.setTokenOverride`), responde el saldo y define lo que ve el cliente
  (`_hgApplyActiveToConfigs` → `hgcash.accountName/cbu/accountId` y `Config['cbu']`). **TODAS reciben:** `_hgcashWebhookSecretEntries()` → el
  webhook acepta la firma de cualquiera y guarda por cuál entró en `BankMovement.accountKey`; `_comprobanteToOurBank` reconoce el CBU/titular
  de cualquiera que RECIBA. **Qué cuentas cargan solas:** `incomingMode 'all'|'active'` + `accounts[].incomingEnabled` → `_hgAccountReceives(a)`;
  `_hgMovementAutoOff(m)` da el motivo y el movimiento queda `pending` con `chargeError` (`hgcashMatchFromMovement` lo saltea,
  `hgcashMatchFromComprobante` no lo toma de candidato). **Cada pago recuerda su cuenta** (`PendingPayout.hgAccountKey`):
  `hgcashService` acepta `token` opcional en todas las llamadas y las consultas de estado/recibo pasan `_hgTokenFor(key)`; el pago recarga las
  cuentas antes de resolver (`_loadHgcashCredentials()`). Endpoints: `GET/POST /api/admin/hgcash/accounts`, `DELETE /:key`, `POST /:key/activate`,
  `POST /accounts/incoming-mode`, `POST /:key/incoming` (ver/rotar/modo/pausa: admin, depositor, withdrawer; credenciales: solo admin); legacy
  `POST/DELETE /api/admin/hgcash/credentials` siguen (escriben sobre la activa / borran todas). Panel: card "🏦 Cuentas hgcash (hasta 3)" en
  sección **🏛️ Bancos — Configuración** del panel (#122, debajo de Comandos, solo admin general; antes en Comandos → Banco automático); movimientos llevan `hgAccount {key,label,active}`.

## 6. Front-end: PWA cliente y panel admin

### PWA (`public/`)
- Namespace global `window.VIP` (`VIP.config`/`VIP.state` en config.js; módulos IIFE:
  auth, socket, chat, ui, refunds, fire, roulette, reviews, promobonus, notifications,
  withdraw, installbonus, notifsurvey, publisherwelcome, campaign, meta-pixel, apptest,
  app). El orden real de carga está en index.html (el comentario de app.js está viejo).
- **SW único**: `firebase-messaging-sw.js` (CACHE_VERSION v68) — FCM + caché:
  `/js/` y `/css/` stale-while-revalidate (deploy llega en la SIGUIENTE carga sin
  bumpear versión), `/app.js` y manifest network-first, API/socket nunca. `user-sw.js`
  es un stub de auto-desregistro (no volver a registrarlo).
  ⚠️ **Los script/link de index.html llevan `?v=N`** (desde v51): sin la query, un
  deploy que cambia HTML y JS JUNTOS corre UNA carga con HTML nuevo + JS viejo del
  caché SWR (TypeError si el HTML cambió el DOM — casi pasó con el botón del
  reembolso diario). Al cambiar HTML+JS juntos: bumpear `?v` y CACHE_VERSION al
  mismo número (hoy v68). Cambios de JS solo (sin DOM nuevo) siguen sin necesitar bump.
- **FCM**: todo el manejo real (getToken 3 tiers, refresh, register-token) está en el
  INLINE de index.html; `window.sendFcmTokenAfterLogin` del inline pisa a propósito la
  de notifications.js. Firebase config duplicada en index.html Y en el SW (cambiar
  ambas). iOS: push solo en PWA instalada.
- **Regalos con código** (#103): botón 🎁 de la barra → `#giftCodeModal` (vistas
  canjear / ℹ️ información con estado de app y notificaciones + link a Telegram);
  funciones en `VIP.ui` (`openGiftCodeModal`, `claimGiftCode`, `giftCodeShowView`,
  `giftInfoEnableNotifs`, `claimPendingGift`). `promobonus.js` pinta `#promoBonusCard`
  (bono % vigente) y `#giftPendingCard` (fichas por reclamar, botón "Reclamar").
- **Referidos** (#105): `#referralHomeCard`, popup `#referralPromoModal` (imágenes en
  `/img/referidos-promo-*.jpg`, cooldown 30 min en `localStorage vip_refPromoAt`),
  `#referralModal` renderizado por `VIP.ui.renderReferralModal`; `.referralRatePct` =
  % MÁXIMO alcanzable, `.referralMyPct` = % propio.
- SPA sin router: `#loginScreen`/`#chatScreen` + modales. Estado de login en globals
  `window._loginMode` etc. Interceptor global de fetch (auth.js) reabre el modal
  obligatorio ante 403 MUST_CHANGE_PASSWORD.
- Server-side rendering mínimo: `renderIndexHtml` reemplaza placeholders
  (`__META_PIXEL_ID_PLACEHOLDER__`, `__VIP_PUBLIC_BASE_URL_PLACEHOLDER__`,
  `__VIP_CAMPAIGN_CODE_PLACEHOLDER__`) con cache en memoria por proceso.
- Duplicados front/back a mantener sincronizados: mínimo retiro $4.999, URL
  jugaygana44.bet, copys de rangos de reembolso (3/5/10% y umbrales en infoModal/
  adServiceModal/welcome — el badge y el panel del modal unificado sí son dinámicos).

### Panel admin (`public/adminprivado2026/`)
- `admin.js` (~12k líneas), auth mixta: login → Bearer en memoria + cookies httpOnly;
  `checkAdminSession()` (`GET /api/admin/me`) restaura sesión al recargar.
- Roles: admin ve todo; depositor (abiertos/cerrados); withdrawer (solo Pagos);
  comunidad (abiertos/cerrados/comunidad); **publisher_admin tiene vista propia**
  (`#publisherAdminSection`, early-return en setupRoleBasedUI, funciones `pa*`).
- Chat: `renderConversations` con coalescing rAF + delegación de eventos (#91);
  `selectConversation` → `loadUserInfo` → banners (bloqueo, fraude/multicuenta,
  fueguito 30%, tags/notas, payout pendiente con botones pay/other-bank/cancel/
  dismiss/sync, promo bonus — `loadChatPromoBonus`: verde = lo aplica el agente +
  "Marcar usado"; azul ⚡ = bono de lote AUTOMÁTICO, informativo + "Cancelar bono"). Races protegidas por `activeConversationId` +
  AbortController — **no romper ese patrón**.
- Usuarios: botón 🔗 por cliente (admin/depositor) → `handleGenerateAccessLink` →
  `showAccessLinkModal` (#112; el alta lo abre solo con el `accessLink` de la respuesta). El
  publisher_admin tiene "🔗 Link" en "Mis usuarios" (`paGenerateAccessLink`).
- Sección Notificaciones: card "🎁 Lote con regalo" + "📤 Lotes enviados" (#103;
  `previewGiftBatch`/`sendGiftBatch`/`genGiftBatchCode`/`loadNotifBatches`/
  `toggleNotifBatchDetail` van por onclick inline). Socket `security_alert` → toast rojo.
- Sección Referidos (#105): actividad y evolución, ranking, niveles de comisión,
  tabla con filtros, detalle con netwin por referido. Card "🤝 Comisión de referidos"
  en COMANDOS (`loadReferralRate` desde `loadCommands`).
- COMANDOS → Banco automático (#106): cards "🔐 Cuenta hgcash conectada" (token + secreto)
  y "🔁 Reenviar los avisos de hgcash a otras páginas"; se cargan desde `loadHgcashConfig`.
- `admin-sw.js` (v60, scope /adminprivado2026/): network-first no-store para el shell.
  Bumpear `CACHE_VERSION` en cada cambio de admin.js/admin.css.
- Mensajes `type:'system'` en el chat del panel (`createMessageElement`): `adminOnly:true`
  → VERDE + badge "🔒 INTERNO — el cliente NO lo ve" (el cliente nunca lo recibió);
  sin `adminOnly` → NARANJA + 🤖 (automático que el cliente SÍ vio). El back debe seguir
  proyectando `adminOnly` en el GET de mensajes y emitirlo en `_emitAdminOnlyChatNote`.
- Servido por handlers propios con cache en memoria (`readFileCached`) + ADMIN_HOST
  check opcional; el catch-all bloquea todo otro path bajo /adminprivado2026/.
- Secciones "Automatización" y "Estrategia de bonos" están marcadas "No se usa" en el
  sidebar pero siguen funcionales (candidatas a limpieza con el owner).
- La sección "Base de Datos" fue ELIMINADA por completo (2026-07-09): era inalcanzable.

## 7. Motores automáticos / crons (todos `setInterval` en server.js — corren en CADA instancia)

| Motor | Frecuencia | Estado | Idempotencia |
|---|---|---|---|
| `_runNotifRulesEvaluator` (reglas push) | 5 min | activo (reglas refund B1-B6/tier inertes: PlayerStats no portado; se siembran apagadas) | lastFiredAt + ventana |
| `_runEncuestaTick` | 5 min | pushes sí, **bonos apagados** (`bDays=[]`) | EncuestaFire.slotKey único |
| `_runInactividadTick` | 6 h | **APAGADO** (`INACTIVIDAD_DISABLED=true`) | InactividadFire.fireKey único |
| `_runBonusStrategy` | 10 min | **APAGADO** (`BONUS_STRATEGY_DISABLED=true`) | step en StrategyEnrollment |
| `_runDueSchedules` (ScheduledNotif) | 60 s | activo | lastRunAt |
| `_pollPayingPayouts` | 45 s | activo (confirma pagos si el webhook no llegó) | handlePayoutStatusWebhook idempotente |
| `_runFcmPrune` | 24 h | activo | flag anti-overlap en memoria |
| `_processNotifBatchQueue` (envío de lotes con regalo) | 45 s (+ `setImmediate` al crear un lote) | activo | claim atómico por destinatario en `NotifBatch.recipients` (`delivery:null→'sending'`; los colgados >10 min se retoman) |
| `fbAdsWebhook.startWorker` | 5 min | activo | nextRetryAt |
| Limpieza mensajes >3d | 6 h | activo (red de seguridad del TTL) | deleteMany |
| `_expireDailyRoulettePct` (vence el % EXTRA de la ruleta a las 24 h) | 15 min | activo | updateOne con guard por valor (pct actual) |

Migraciones one-shot: patrón flag en Config (`migration_*_done`) en `initializeData()`.
El backfill de `usernameLower` corre en CADA arranque (idempotente) y setea
`_usernameLowerReady`.

## 8. Convenciones importantes

- **Mensajes automáticos al usuario** → `renderSystemCommand(name, fallback, vars)` y
  sembrar el comando en `systemCmds` de `initializeData()`. Respuesta VACÍA en el panel
  = "no enviar" (null). Variables: montos como `${amount}` en el template y se
  reemplaza `{amount}` (el `$` queda como signo); texto como `{username}` sin `$`.
- **Identidad**: `user.id` (uuid), no `_id`. Username case-insensitive →
  `findUserByUsernameCI` (indexado + fallback), NUNCA regex nuevo.
- **periodKey**: `YYYY-MM` (referidos); RefundClaim usa `daily:YYYY-MM-DD` (día ART
  reembolsado = ayer) / `weekly:YYYY-MM-DD` (lunes) / `monthly:YYYY-MM`.
- **Montos JUGAYGANA**: centavos (×100) al enviar; balances vuelven /100.
- **Fechas a `royalty-statistics`**: epoch en SEGUNDOS de instantes ART (día calendario
  argentino 00:00:00 → 23:59:59 -03:00), nunca texto. Rangos nuevos: construirlos con
  `new Date('YYYY-MM-DDT00:00:00-03:00')`, jamás con `new Date(y, m, d)` (hora del server = UTC).
- **Todo lo fire-and-forget** (tracking, comprobantes, fanout, SLA) va en try/catch y
  JAMÁS frena la respuesta al cliente — mantener ese patrón.
- **Crédito de plata al cliente = RESERVAR ATÓMICO ANTES de acreditar** (nunca acreditar
  y limpiar el flag después → TOCTOU/doble cobro). Patrón: `findOneAndUpdate` con guard
  del flag (ruleta, bono instalación, fueguito claim-reward) o `create` con índice único
  (reembolsos). Si el crédito falla, revertir la reserva. Ver #96.
- **Comisión de referidos** → SIEMPRE `referralTierService.resolveReferralRate(user)`
  (async), nunca `getReferralRateForUser` (sync, solo conoce el % plano). Base = NETWIN.
  Nada de premios en plata por cantidad de referidos.
- **Crédito AUTOMÁTICO nuevo a JUGAYGANA = `jugaygana.creditUserBalanceVerified`**
  (nunca reenviar a ciegas). Resultado `ambiguous:true` ⇒ NO liberar la reserva, NO
  reintentar, `_alertMoneyAmbiguous(ctx, userId, username, amount, err)`. Ver #103.
- **Fuentes de Transaction que NO son carga real** (`metadata.source`): `install_bonus`,
  `welcome_gift`, `payout_refund`, `notif_batch` (fichas de lote), `notif_batch_auto`
  (% de lote). Lista nueva de "cargas reales" ⇒ excluirlas todas.
- **Endpoints muertos**: se eliminan con comentario-lápida y rollback `git revert`.
- **Validación local**: sólo `node --check` (no hay node_modules en Tails).

## 9. Trampas / "no rompas esto"

- **Página del casino (#120, 2026-10-29):** sale de COMANDOS → `/sys_casino_url` (`getCasinoPlayUrl()` en server.js: comando →
  `JUGAYGANA_PLAY_URL` → `https://www.jugaygana44.bet`; `_refreshCasinoUrl` al arrancar / cada 60 s / al guardar). La PWA la pide en
  `GET /api/config/casino-url` (público) al cargar y al abrir el modal; "Abrir Casino" (`VIP.ui.goToPlatform`) abre `VIP.ui._casinoUrl`.
  No hay login automático al casino en JUGAYGANA: solo cambia el link. Solo el admin general guarda ese comando. No volver a escribir el
  dominio fijo en código. Test: `node scripts/test-casino-url.js`.

- **DOS `connectDB`**: el real es `config/database.js`; el de `src/models/index.js` NO
  se usa. No definir schemas en config/database.js.
- **Secrets por SSM**: no leer `process.env.X` al require; lazy getters.
- **JUGAYGANA flaky**: manejar HTML/timeout; `lookupUserOrError` distingue error de
  not_found — un timeout NO es "no existe" (dispararía CREATEUSER duplicado).
  ⚠️ `getUserInfoByName` es el wrapper de 2 estados (user|null) que COLAPSA
  error+not_found: no usarlo para decidir si crear algo. Usar `lookupUserOrError`.
- **Los `.error` de JUGAYGANA pueden ser OBJETOS**, no strings. Todo `.error` que
  devuelvan estos clientes debe pasar por `errToString()` (exportado por
  `jugaygana.js`); concatenar el objeto directo imprime `[object Object]` y tapa el
  error real, tanto en pantalla como en los logs y en `User.jugayganaSyncError`.
- **`jugaygana-movements.js`**: makeDeposit/makeWithdrawal NO multiplican ×100 — no
  usarlos para plata (ver §4).
- **Message TTL 3 días; Transaction permanente.** Snapshot en ChatDelay por eso.
- **ChatStatus se crea con actividad**, no al crear el usuario.
- **Atribución de publicista** se fija al registrar; el login NO la cambia. El referido
  (`?ref=`) tiene prioridad sobre publicista en el front.
- **publisher_admin**: endpoint nuevo para ese rol ⇒ sumarlo a
  `PUBLISHER_ADMIN_ALLOWED_PATHS`.
- **`adminMiddleware` deja pasar 4 roles** — todo endpoint sensible re-chequea
  `role==='admin'` explícito (patrón #80; los CRÍTICOS ya están cerrados).
- **Tope 30% en bonos automáticos** (owner 2026-07-08): cap de lectura en
  `_getActivePromoBonus`, validaciones ≤30 en configs, plantillas bono_50/100
  eliminadas + guard en `_runStrategyLaunch`. Los botones manuales +50/+100 del modal
  de depósito QUEDAN (herramienta del agente).
- **Multi-instancia**: crons corren en cada instancia — la idempotencia vive en los
  índices únicos (slotKey, fireKey, chargeKey, userId+dateKey). No dropearlos. La
  blacklist JWT de src/middlewares/auth.js y `generalLimiter` son por-instancia.
- **USERS_LIST_FIELDS** (`GET /api/admin/users`) y la proyección de
  `AUTH_USER_FIELDS` (authMiddleware): campo nuevo consumido ⇒ sumarlo al select.
- **onclick inline** en panel y PWA dependen de `window.*` — no renombrar exports sin
  actualizar los strings. En `renderUsers` las comillas SIMPLES del onclick con JSON
  son a propósito.
- **CACHE de assets por proceso** (`readFileCached`, `_indexHtmlBase`,
  `_adminHtmlRendered`): index.html/admin.js/css se leen 1 vez por proceso — cambios
  llegan con el redeploy (que reinicia). No agregar contenido dinámico por-request al
  HTML sin pasar por `renderIndexHtml`.
- **Firebase config duplicada** (index.html + firebase-messaging-sw.js) y VAPID key en
  el inline: cambiar en ambos lados.
- **`creditUserBalance` ya NO reenvía a ciegas (#129k):** es la misma función que `creditUserBalanceVerified` (delega). HTML,
  timeout, cuerpo vacío, texto plano o JSON sin `success` ni `error` ⇒ se verifica por saldo y, si no se puede confirmar,
  `{ success:false, ambiguous:true }`; solo un JSON de rechazo por sesión renueva y reintenta sin mirar el saldo. Reembolsos, ruleta
  (premio en plata), fueguito, bono manual y devolución de retiro ya tratan `ambiguous` (frenar + `_alertMoneyAmbiguous`). Costo: más
  premios en verificación y unos segundos más. Antes (riesgo aceptado #101) reenviaba hasta 3 veces = regalo doble.
  **#129l:** un regalo tiene PRESUPUESTO de ~45 s de punta a punta (`CREDIT_BUDGET_MS`; agotado con un intento dudoso ⇒ `ambiguous`;
  pasados 30 s no se reenvía) y el login tiene ENFRIAMIENTO (`LOGIN_COOLING`: tras 3 fallos, 30 s en los que `ensureSession()` devuelve
  false al instante — vale para todo el cliente). El bonus del AGENTE en la carga manual espera como mucho `LOTE_MANUAL_WAIT_MS` y se
  cierra en segundo plano (`_agentBonusLate`, bloque `// ===== #129l BONUS DEL AGENTE`; respuesta `bonusPending`). **#129m:** si ese
  cierre no llega (proceso muerto), `_agentBonusPendingSweep` (cada 5 min; cargas con `bonusPending` sin `bonusLate` de 2 min a 3 días)
  marca `metadata.bonusPendingAlertedAt` de forma condicional y avisa una sola vez con `_alertMoneyAmbiguous` — no mueve plata —; y
  `/api/admin/bonus` responde 409 `BONUS_PENDING` (salvo `force:true`) si el cliente tiene uno sin cerrar de los últimos 15 min. Límites sin
  corregir: "aplicado tarde" (solo lo cubre `noRetryAfterAmbiguous`) y los falsos positivos / negativos de verificar por saldo
  (WORKLOG #129l). Tests: `node scripts/test-credit-no-blind-resend.js` y `node scripts/test-agent-bonus-bounded.js`.
- **`isSessionError()` devuelve true para HTML**: en un flujo de plata, evaluar
  `isHtmlBlocked` ANTES (si no, "renovar sesión + reenviar" es un reenvío a ciegas).
- **Lotes con regalo (#103)**: rutas `app.get/post` SIEMPRE después de
  `const authMiddleware` (TDZ; `node --check` no lo detecta). La franja horaria usa
  `_argMinuteOfDay` (America/Argentina/Buenos_Aires), no el reloj del server. El
  vencimiento del PromoBonus es LAZY (se marca `expired` al consultarlo). No quitar los
  `updateOne` condicionales del motor ni del canje (son la idempotencia multi-instancia).
  `recipients.creditStartedAt` se escribe ANTES de enviar fichas: marca sin `creditedAt`
  = resultado desconocido → al retomar NO se re-acredita (alerta 🛑). El hook de la carga
  manual va DESPUÉS de `hgcashConsumeOnManualDeposit` y no debe bloquear la respuesta
  (un 504 con la carga ya hecha = el agente la repite).
  El bloque "ROI" de la carga manual marca usado el PromoBonus activo cuando el agente
  carga con bonus: con `_loteClaim` se saltea (si no, quemaría un bono "todas las cargas").
  **#108: BONO AUTOMÁTICO APP en la carga hgcash** (réplica #110/#111/#164 del gemelo):
  `_hgcashApplyAppBonus(user, amount, preBalance)` corre en `hgcashAutoCarga` ANTES del lote
  (nunca se suman): con app instalada + notifs (`_rouletteHasAppInstalled`) da el 100% de
  PRIMERA carga (consume el cupón `installBonus100Pending`, o lo otorga si nunca lo reclamó y el
  dispositivo está libre — `_installBonusDeviceFree`; tope `firstCapARS` + `firstExcessPct` del
  excedente, `_hgcashFirstBonusAmount`) o `allPct` en todas las cargas hasta
  `HGCASH_APP_BONUS_20_UNTIL` (fija en código, 2026-08-31 → hoy no aplica). Crédito por
  `creditUserBalanceVerified` (ambiguo = cupón NO se devuelve + 🛑; fallo limpio = cupón vuelve).
  Sin app: aviso `/sys_deposit_no_app_20` (editable, vaciarlo lo apaga). Panel: COMANDOS →
  "🎁 Bonos automáticos hgcash" (`GET/POST /api/admin/hgcash/app-bonus`, admin general). La
  misma config (`Config['hgcashAppBonus']`) sigue siendo el tope del % de lote.
- **Soporte del LOGIN (#108, réplica #153):** `GET /api/config/soporte-vip` cae a
  `communityConfig.supportUrl` (Telegram) si la card está vacía; la card vive en COMANDOS
  (antes al final de SMS Masivo). La PWA ya no tiene el `wa.link` fijo: sin URL el botón avisa
  y el 💬 de la barra (`#topbarSupportBtn`) queda oculto hasta tener URL.
- **Fechas a royalty-statistics en epoch segundos ART** (no texto): mandar `YYYY-MM-DD`
  corre la ventana 3 h y le corta el pico nocturno al cliente (WORKLOG #102).
- **hgcash (#106)**: el token/secreto vigentes pueden venir del PANEL, no solo de SSM —
  al diagnosticar "pago automático no configurado" mirar la card, no solo SSM. Si cambia
  `JWT_SECRET` las credenciales del panel dejan de descifrarse (cae a SSM, la card avisa).
  `Config.set()` pasa la key a minúsculas; `getConfig` busca exacta → para claves camelCase
  usar `setConfig`, no `Config.set`.
- **`X-Token` en royalty-statistics** y **`child_user_id` obligatorio** — cambiarlos
  rompe referidos Y reembolsos.
- **Referidos (#105)**: con los niveles prendidos y los defaults, un referidor con
  menos de 3 referidos activos cobra 0% (antes 7% fijo). `/linkreferido` tiene que
  seguir ANTES de `/:code`. El netwin que ve el cliente en el tablero y el que se le
  paga salen de la MISMA función (`getUserNetwinForDateRange`); no cambiar una sin la
  otra. El ranking del admin usa netwin CALCULADO (ReferralCommission); el "en vivo"
  va por endpoint aparte.
- **`_communityRecommendCard` (roulette.js)**: feature pedida por el owner que nunca
  se conectó — lee `VIP.state.communityLink*` que nadie setea (el wiring real de
  comunidad es `loadCommunity()` inline → `/api/config/community`). Es MEJORA
  PENDIENTE (reconectar seteando VIP.state desde loadCommunity), no código muerto.
- **`checkUsernameAvailability` (PWA)**: existe pero no se dispara — mejora pendiente.
- **vercel.json es un artefacto** de un deploy anterior; el deploy real es AWS EB.
- **Env DB_PASSWORD ya no se usa** (sección Base de Datos eliminada 2026-07-09).

## Cronograma de campañas programadas (#110, réplica del #190 de AUTOREEMBOLSOSjygactivo)

- **Modelo `ScheduledCampaign`**: `payload` = body exacto del POST de lotes, `parts[]` (tandas con
  `runAt`/`status`/`usernames`/`batchId`), `paused/cancelled`. Estado de la campaña derivado al leer.
- **`_createNotifBatchFromBody(body, user)`**: el cuerpo del `POST /api/admin/notif-batches` (stub de
  `res` → `{http, body}`). El endpoint y el programador llaman a la misma función: toda validación o
  efecto nuevo del lote va AHÍ.
- **Motor `_schedTick`** (setInterval 60 s en cada instancia): claim posicional
  `parts.$.status scheduled→sending`, crea el lote, marca sent/error; tanda colgada >15 min → error.
  Tandas: audiencia resuelta una vez y repartida sin repetir; cada tanda = lote `list`.
- **Rutas** `/api/admin/cronograma*` (+ `/api/admin/cronograma-report?month=`). `/api/admin/campaigns`
  es de publicistas: no reusar.
- **Rangos de audiencia**: `audienceDaysMax` / `dateFrom`+`dateTo` en `_resolveNotifBatchSegment` (3 bases).
- **Panel**: sección 📅 Cronograma (calendario, lista con acciones, edición, comparativo semanal) +
  bloque "📅 Cuándo sale" en el formulario del lote.
- **#111 (réplica #191):** `kind:'push'` en ScheduledCampaign = aviso del compositor, enviado por
  `notificationRoutes.sendBatchPush` (wrapper de `POST /api/notifications/send-batch`) en chunks;
  `manual:true` = envío a mano registrado por `setPushLogHook`. El `GET` del cronograma suma lotes
  enviados a mano y ocurrencias de ScheduledNotif como ítems de sólo lectura.

## 10. Interruptores de funciones y modo de registro (#115, réplica de PICAROJA30 vía CARGASGIROX #208)

- **`src/services/featureFlags.js`** — `Config['features']` = `{ datosIa, fraudRadar, notifCenter, autopilot,
  stories, legacyNotifs }`, **todo `false` por default**, cache 30 s por proceso. `isOn(name)`, `getAll()`,
  `set(patch, by)`. Rutas `GET/POST /api/admin/features` (POST solo admin general). Hooks `onFeaturesChanged(fn)`
  en server.js (p. ej. limpiar lo que una función programó al apagarla). Panel: COMANDOS → "🧩 Funciones" (salvo las de BANCO,
  `featureFlags.BANK_KEYS` — hoy `dniCbu` —: esas en 🏛️ Bancos — Configuración → "🔌 Funciones de banco", #131); los
  `.nav-item[data-feature]` se esconden si el flag está OFF (`applyFeatureNav`). Regla: **toda función replicada de
  PICA ROJA consulta su flag** en sus rutas (responder 404 `FEATURE_OFF`/`{ok:false}` apagada) y al principio de cada cron.
- `legacyNotifs` = el sistema automático anterior de esta página (reglas `NotificationRule`, encuesta, estrategia
  programada `ScheduledNotif`). Los envíos manuales no dependen de él.
- **Registro:** `Config['registrationMode']` `'open'|'invite'` (`getRegistrationMode`, `_inviteOnlyBlocks`). En
  `invite`, `/api/auth/register` y `/api/auth/send-register-otp` → `403 INVITE_ONLY` salvo código de referido real o
  campaña activa. Aviso `/sys_register_invite`. `GET /api/config/access` (público, no-store) publica `registrationMode`,
  `registerInviteText` y `features.stories`; la PWA pone `body.reg-invite` (`auth.js` → `_applyRegistrationMode`) y
  dispara el evento `vip:access-config`.

### 10.1 Alertas de estafa y Datos IA (#116)

- **Alertas de estafa:** `src/services/fraudRadar.js` (`scan(deps,{days})`, `caseFile(deps,userId)`, `RULES`). Rutas
  `/api/admin/fraud/alerts|case/:id|review/:id`, gate `_fraudGate` (flag `fraudRadar` + admin general). Campos de
  `User`: `fraudFlags`, `fraudNotes`, `fraudReview{status legit|watch|null,by,at,note}`, `lastDevice`, `deviceIds`.
  Un cliente `legit` no vuelve a aparecer. Usa `PendingPayout`, `BankMovement`, `Transaction`. **Sin stats de juego**
  (JUGAYGANA no tiene consulta por lote): `deps.stats` no se inyecta y las reglas de juego se evalúan sólo con la plata.
- **Datos IA:** `src/services/datosIaService.js` (`analyze`, `compare`, `project`, `review`, `dailyRetained`,
  `dayTotals`, `dateKeyART`; cache 5 min por proceso), modelos `AppSession` (TTL 180 d) y `DatosIaSnapshot` (TTL 2 años).
  `app.use('/api/admin/datos-ia')` = flag `datosIa` → admin general → clave (`Config['datosIaPinHash']`, header
  `x-datos-pin`, 423/429). Config (vía `getConfig`/`setConfig`): `datosIaPinHash`, `usdtRate`, `adSpend`, `adSpendTotal`,
  `otherPageStats`, `projectionCalibration`. `_diaPromoConfig` lee `getHgcashAppBonusConfig()`, `getRefundTiers()` y
  `getDailyRouletteConfig()`. `POST /api/activity/ping` (rol user) arma las sesiones y escribe `lastDevice`/`deviceIds`;
  apagado ⇒ `{ok:false, off:true}`. Cliente: `public/js/activity.js` + `window.VIP_DEVICE` (index.html).
  **Trampa (#129i):** toda fecha que llega de afuera a Datos IA pasa por `_diaDay` (= `datosIa.parseDay`): un `YYYY-MM-DD` es el
  mediodía argentino de ese día. Nunca `new Date('YYYY-MM-DD')` (medianoche UTC = el día anterior en Argentina). Test:
  `node scripts/test-datos-ia-day.js` (usa `scripts/_mini-mongo.js`).

### 10.2 Historias (#117)

- Modelo `Story` (`src/models/Story.js`; `autoKey` único sparse, `mediaData` y `autoImg` con `select:false`; vencen por
  `expiresAt` pero quedan en el panel). `User.storyBonus`.
- Rutas cliente: `GET /api/stories/public` (sin sesión), `GET /api/stories/active` (`off:true` si está apagado),
  `POST /api/stories/:id/view|click|react`, `GET /api/stories/:id/auto.svg|media`, `POST /api/stories/:id/claim-bonus`,
  `GET /api/stories/bonus`. Admin: `/api/admin/stories*`, `/api/admin/stories-autopilot*` (admin general). Gate `_storiesGate`.
- Motor: `_storyAutoTick` (5 min), `_storiesRepeatTick` (1 h); plan del día = `storyAuto.planDay(dayKey, matches, ctx)` con
  `ctx.favorite = null` (JUGAYGANA sin catálogo público), `rolloverX = null`, `firstPct = 0`; fotos = `storyImage.renderSvg`
  servidas en `/auto.svg` (CSP estricta). `STORY_IMG_VER` fuerza rearmar las fotos. Config: `storiesConfig`,
  `storyAutoMatches`, `storyAutoDiag`.
- **Bono de historia en la carga:** `_applyStoryBonusOnDeposit(ctx)` (mismo contrato que `_applyDailyRoulettePctOnDeposit`:
  reserva atómica → tope del lote → crédito verificado → `_recordAppliedBonusTx` kind `story_bonus` → nota). Hooks: carga
  manual sin bonus del agente (después de la ruleta, antes del lote; `_storyClaim/_storyBusy`) y `hgcashAutoCarga`
  (`appBonus.kind='story'`). Bonus a mano ⇒ `_consumeStoryBonusManual`. Un flujo de carga nuevo tiene que llamar al hook.
- PWA: `public/js/stories.js` (`VIP.stories = {init, load, loadPublic, open, openById, claimBonus, close, …}`), botón
  `#navHistorias` (header), anillo `#lgStoriesRing` (ingreso), visor `#storyViewer`; CSS en `chat.css` y `login.css`.
  Links `app:*` mapeados a esta app (casino = `VIP.ui.openPlatformModal`). El SW reenvía `data.url` de la push (`vip-open`).

### 10.3 Centro de avisos y piloto automático (#118)

- **Audiencia de lotes:** `_resolveNotifBatchAudience` = wrapper (`appOnly`, `monthlyCap`, `dailyCap`, `rotGroup`) sobre
  `_resolveNotifBatchAudienceBase`. `NotifBatch.giftType 'none'` = sólo aviso (sólo modo window; sin PromoBonus). Preferencias:
  `User.notifPrefs` (`prefsFilter` en notificationService; `sendPushIfOffline` mira `data.kind`). Fatiga ⇒ `/api/activity/ping` la resetea.
  PWA: fila en ⚙️ Configuración (`VIP.notifPrefs`, `GET/POST /api/notifications/prefs`).
- **Recorrido:** `retentionJourney.{classify,pickStep,render,batchBody}`; motor `_journeyScan`/`_journeyTick`; panel
  `/api/admin/notif-center` (GET/PUT/run). Config `notifCenter {monthlyCap, journey, refundReminder}`, `journeyTuning`, `journeyLast`.
  `rolloverX 0` (JUGAYGANA).
- **Avisos del reembolso:** `_refundRemindPlan/_refundRemindRun/_refundReminderTick` (periodKey igual al del reclamo:
  `daily:YYYY-MM-DD`, `weekly:<lunes>`, `monthly:YYYY-MM`; rangos de `jugaygana.get*RangeArgentinaEpoch`). "Quién perdió" =
  `referralRevenueService.getUserNetwinForDateRange` por jugador (tope 300/pasada, en serie). Push `url:'/?open=refund'` ⇒ `app.js`
  abre Reembolso.
- **Revisión semanal:** `_weeklyMetrics` (regalado/depositado desde Transaction) + `weeklyReview.decide` ⇒ `journeyTuning`; informe en
  `Config['weeklyReview']`; rutas `/api/admin/weekly-review` (+`/run`).
- **Piloto:** `getAutopilotConfig` (fijo: 19:00, 4 h, 3 tandas/30 min, tope 8 o el del Centro), `_autopilotMonthItems(Raw)`,
  `_autopilotProgramMonth`, `_autopilotClearFuture`, `_autopilotTick`; ruta `/api/admin/cronograma-autopilot`. Las campañas
  las ejecuta `_schedTick` como cualquier otra (`payload` → `_createNotifBatchFromBody`). `ScheduledCampaign.autoKey` único sparse.
- Locks multi-instancia: `_cronClaim(name, ttl)` sobre `Config['cronlock_<name>']` (fail-open).

---

## 11. Finpro: segundo banco con API (hasta 3 cuentas) + "Bancos automáticos" (#202)

Réplica de los #217–#220 de CARGASGIROXactivo (una cuenta) extendida a varias cuentas con el mismo modelo que las de hgcash (#121).
Finpro convive con hgcash: comparten Movimientos del banco, candados y `hgcashAutoCarga`. En este repo es el #123 (los #NNN de abajo son
los de AUTOREEMBOLSOSjygactivo); acá NO hay bandeja del banco, cierre diario ni bajadas, y la plata va por los clientes JUGAYGANA de siempre (no hay `plat.*`).

### 11.1 Las tres llaves generales (panel 🏛️ Bancos — Configuración → 🏦 Bancos automáticos)
| Llave | Config | Lee | Valores |
|---|---|---|---|
| Por dónde ENTRAN las cargas | `hgcash.enabled` + `Config['finpro'] = {enabled, mode}` | `getHgcashConfig()` / `getFinproConfig()` | hgcash / finpro / both / none |
| Por dónde SALEN los retiros | `Config['bankProvider']` | `getBankProvider()` | `'hgcash'` (default) \| `'finpro'` |
| Qué cuenta VE el cliente | `Config['bankShown']` | `getBankShown()` | `'hgcash'` (default) \| `'finpro'` \| `'manual'` |

`bankShown` decide QUIÉN puede reescribir `Config['cbu']`: `_hgApplyActiveToConfigs` solo lo toca si es `'hgcash'`, `_fpApplyShownToCbu` solo si
es `'finpro'`; con `'manual'` nadie (queda lo de la card de CBU). `_bankLabel(provider)` da el nombre para textos; `_bankCfgForMovement(m)`
devuelve la config (enabled/mode/umbrales) del banco de ESE movimiento.

### 11.2 Cuentas (`Config['finproAccounts']`)
`{ accounts: [{ key:'f1'…, label, apiKeyEnc, apiSecretEnc, webhookSecretEnc, …Last4, bankId, account, fromCvu, extraCvus, baseUrl, alias, bank,
titular, cuit, incomingEnabled }], activeKey, incomingMode:'all'|'active', switchedBy/At }`. Cifrado con `_credEncrypt` (clave derivada de
JWT_SECRET). Cada instancia lo descifra a los 9 s y cada 15 s (`_loadFinproCredentials` → `_fpAccounts`, `_fpActiveKey`, `_fpIncomingMode`) y
pone la cuenta EN USO como estado global de `finproService` (`setOverrides`). Sin cuentas en el panel valen las env/SSM
(`FINPRO_API_KEY/SECRET/ACCOUNT/FROM_CVU/WEBHOOK_SECRET/API_URL`) como pseudo-cuenta `key:null` (`_fpEnvAccount`, se guarda como `'env'`).
- **EN USO** = paga retiros (si `bankProvider='finpro'`) y es lo que ve el cliente (si `bankShown='finpro'`). Las demás = **respaldo**.
- **Quién recibe:** `_fpAccountReceives(a)` = tiene credenciales + CVU o n° de cuenta, no está pausada y (modo `all` o es la en uso).
  `_fpMovementAutoOff(m)` da el motivo si la cuenta del movimiento no carga sola (lo usa `_hgMovementAutoOff`, que cubre los DOS bancos).
- **Contexto por cuenta:** toda operación de `finproService` acepta `ctx` (`{key, creds, baseUrl, bankId, account, fromCvu}`); token cacheado por
  cuenta. `_fpCtx(a)` lo arma; **`_fpCtxFor(key)`** lo resuelve para un pago existente y devuelve `{ok:false}` si esa cuenta ya no está (nunca
  cae en otra cuenta).

### 11.3 Cargas entrantes
1. **Webhook secundario** `POST /api/finpro/webhook` (público, firmado HMAC-SHA256 de `timestamp.body` con `X-Webhook-Signature` /
   `X-Webhook-Timestamp`; fail-closed en producción sin secreto). `_finproCheckWebhookSignature` prueba el secreto de cada cuenta. La cuenta
   sale del **CVU destino** (`_fpAccountForCvu`), si no del secreto que firmó, si no la en uso. → `_finproIngestIncoming` crea el
   `BankMovement` (`movementId 'fp:<notification_id>'`, `provider:'finpro'`, `accountKey`; dedupe por id y por coelsa) → `hgcashMatchFromMovement`.
   Entrante a un CVU no cargado, o saliente → `_finproIngestLedger` (`matchStatus 'ignored'`, queda en Movimientos del banco).
2. **Verificación del comprobante** (respaldo si el webhook no llegó): `hgcashMatchFromComprobante` → `_finproVerifyComprobante` →
   `_finproVerifyAcross` pregunta a todas las cuentas que reciben (`transfers/verify/incoming` por coelsa, o monto+fecha con ventana de
   180 min). Confirmada → ingesta + match. No encontrada → `Comprobante.finproVerifyStatus='pending'` y `_finproReverifyTick` reintenta cada
   2 min hasta 90 min. Dos cuentas confirmando transferencias distintas → `ambiguous` (no se carga).
3. El matcheo/carga es el de hgcash (`hgcashAutoCarga`), con el modo (sombra/auto) del banco del movimiento.

### 11.4 Retiros
`/api/admin/payouts/:id/pay` → si `getBankProvider()==='finpro'` → `_payPayoutViaFinpro`: cuenta en uso fresca, resuelve alias
(`accounts/information`), reclamo atómico → `paying`, guarda `fpProcessId` (uuid), `fpTransactionId`, `fpAccountKey`, y manda UN lote
(`transfers/cvu`, `withCvuLock` por CVU de origen). `0201` = aceptado. Sin respuesta (red / 5xx sin código) → queda `paying` con
`fpAccepted:null`: `_finproSyncPayout` (poll cada minuto hasta 24 h, botón sincronizar, callback) pregunta `processes/status` →
`processes/{id}/result` con la cuenta que pagó y aplica vía `handlePayoutStatusWebhook(p, 'finpro')`. **Webhook principal**
`POST /api/finpro/callback`: decide desde el payload solo si la firma es válida Y habla del `fpProcessId` vigente; si no, es una pista y se
consulta. `handlePayoutStatusWebhook` ignora avisos de un banco distinto a `payout.paidVia`.

### 11.4b De qué cuenta sale cada retiro (#126, #223 de la fuente)
`_payoutPickSource(body, monto)` → `{ provider, key }` (key `null` = la cuenta en uso de ese banco). Prioridad: `body.source`
(cuenta elegida para ESE retiro, botón "🏦 Elegir cuenta") > `body.provider` (#213 de la fuente) > `Config['payoutSource'].mode`:
`active` (default) · `fixed` · `richest` (mayor saldo entre `_paySlots()`, las cuentas de los dos bancos que pueden pagar;
saldos por `_paySlotInfo`, caché 20 s). La ruta `/pay` lo deja en `req._paySrc` y los dos caminos pagan con esa cuenta; si la
cuenta elegida ya no existe se responde 400 antes de reclamar el retiro (no se cae a la que está en uso).
En hgcash, la cuenta REAL que debita un perfil la decide `_hgPickApiAccount` (fijada a mano `payAccountId` > única > CBU > titular >
id guardado > adivinar): un token puede ver varias cuentas. `_hgLastApiPick` recuerda lo último resuelto (para la nota interna).
**Titulares:** igualdad por `_hgNameKey` (compacto) y luego "contiene" por palabras enteras con `_hgNameContains` (nunca la etiqueta
del perfil); `_normName` es OTRA cosa (identidad bancaria / anti-multicuenta). Al cargar un token, `_hgIdForNewToken` (también en la
ruta legacy `/api/admin/hgcash/credentials`): nunca "la primera" si ve varias.
**Candado por cuenta REAL (#126c, #223c de la fuente):** el envío guarda `PendingPayout.lastSendAccountId` (id de la cuenta del banco;
null en Finpro) y `_payoutResendGuard(…, realAccountId)` trata como "otra ruta" al mismo perfil con otra cuenta real.
`resolveHgcashAccountId({ acct })` (pago) no usa el respaldo "último movimiento" (devuelve null → el pago no sale). `richest` en un
reintento no rechazado vuelve por la misma cuenta (`_payoutPickSource(body, monto, prev)`, `why:'retry-same'`); un perfil hgcash sin
secreto de webhook no se elige solo si otro perfil sí tiene (`_paySlotNoWebhook`). **Sin hacer:** no hay alarma de pago doble entre dos
cuentas del MISMO banco; los retiros fallados antes del #126c no tienen `lastSendAccountId`.
Endpoints: `GET/POST /api/admin/payout-sources` · `POST /api/admin/hgcash/accounts/:key/pay-account`.
**Trampas:** la rotación y "USAR ESTA" no cambian de dónde salen los retiros si el modo es `fixed` / `richest`; las bajadas
siguen por la cuenta en uso; un flujo nuevo que pague no debe leer `_hgActiveKey` / `_fpActiveAccount()` directo si corre
dentro de `/pay` (usar `req._paySrc`). Test: `node scripts/test-payout-source.js`.

### 11.5 Endpoints (después de `authMiddleware`; credenciales = solo admin general)
`GET/POST /api/admin/banks` · `GET/POST /api/admin/bank-provider` · `GET/POST /api/admin/finpro/config` (modo) ·
`GET/POST /api/admin/finpro/accounts` · `DELETE /api/admin/finpro/accounts/:key` · `POST …/:key/activate` · `POST …/:key/incoming` ·
`POST …/accounts/incoming-mode` (ver/rotar/pausar/modo: admin, depositor, withdrawer) · `GET /api/admin/finpro/balance` ·
`GET /api/admin/finpro/diag` · `POST /api/admin/finpro/verify`. `GET /api/admin/hgcash/movements?provider=hgcash|finpro`; movimientos y
bandeja traen `hgAccount {key,label,active,bank}` también para Finpro; `GET /api/admin/payouts` trae `bankProvider` y `bankAccount`.

### 11.6 Trampas
- La URL base por defecto (`finpro.DEFAULT_BASE_URL` = `mw-dev.finpro.com.ar`) dice "dev" pero es la que funciona en PRODUCCIÓN (owner lo confirmó con cargas y retiros reales, #209). El panel ya no lo avisa.
- Finpro **no informa reversiones**: una transferencia confirmada se da por firme.
- Un pago existente se consulta con `_fpCtxFor(p.fpAccountKey)`, nunca con la cuenta en uso. Un flujo nuevo que pague guarda `fpAccountKey`.
- No reusar un `process_id` salvo que el lote anterior haya sido ACEPTADO por la misma cuenta; nunca reenviar un lote sin respuesta.
- **Rechazo seguro de un envío** = 4xx (salvo 408/429) o código de la tabla de errores con respuesta < 500. Todo lo demás es "no se sabe": queda
  `paying` y lo resuelve `_finproSyncPayout`. Un lote `hgStatus 'enviando'` (en cola / viajando: `_finproInFlight`, tope 15 min) NO se consulta.
- Después del envío, todo `updateOne` del pago va con `{ id, fpProcessId: processId, status: 'paying' }` (no pisar lo que otro resolvió).
- **Cambio de banco con un intento previo:** `PendingPayout.hgSendUnknown` (envío a hgcash sin respuesta) frena el pago por Finpro hasta que el
  agente confirme (`confirmOtherBank` en el body; el panel muestra el cartel con `needsConfirm`). hgcash consulta a Finpro antes de pagar un
  retiro con `fpProcessId` no rechazado. `handlePayoutStatusWebhook`: ERROR solo actúa sobre `paying`; DONE del banco que NO pagó → alerta.
- No se pueden cambiar credenciales/URL/bankId/CVU de una cuenta con pagos `paying` hechos por ella (ni borrarla).
- La verificación carga el monto que CONFIRMA Finpro, nunca el de la imagen; sin monto informado → revisión.
- `BankMovement.provider` puede faltar en documentos viejos (= hgcash): filtrar con `{ $in: ['hgcash', null] }`.
- El HTML del panel NO debe repetir ids (el bloque de hgcash estuvo duplicado entre COMANDOS y Bancos — Configuración: #202 lo sacó).
- Tests: `node scripts/test-finpro-accounts.js` (corre los bloques reales de server.js recortados por marcadores de texto: si se renombra
  `const FINPRO_DEFAULTS`, `async function _banksPayload` o `const _finproLastProcessByCvu`, actualizar el test) y `node scripts/test-finpro-webhook.js`.

### 11.7 Rotación automática de cuentas de banco (#207, #210, #213, #216 de la fuente)
`Config['bankRotation']` = `{ enabled, onFailure, failChecks (2/3/5), onLimit, crossBank, movePayouts, loop, limits:{'hgcash:a1':{day,month,next}…}, log }`
+ `_bankRotationTick` (server.js, cada 2 min por instancia). Rota la cuenta EN USO del banco mostrado al cliente (`getBankShown()`; `manual` no
rota) por CAÍDA (`_rotProbe`, N controles seguidos) o por TOPE diario/mensual de plata entrante (`_rotUsage`: suma `BankMovement` Inbound en
hora AR; cuenta también los movimientos sin `accountKey` que coinciden por CVU/id o cuando el banco tiene una sola cuenta). Candidatas:
`_rotSlots()` filtradas por `_rotSlotBlocked`, tope y probe; primero el destino elegido (`limits[id].next`), después el mismo banco, el otro
solo con `crossBank` (cambia `bankShown`; con `movePayouts` y solo por caída también `bankProvider`). Cambia con `_hgActivateAccount` /
`_fpActivateAccount`. **Vueltas** (`loop`, `Config['bankRotationLap'] = { dayKey, n }`): si todas llegaron al tope del DÍA, en la vuelta N el
tope vale N×; el del mes no da vueltas. Candado `Config['bankRotationLock']` (5 min). Todo apagado por defecto. Endpoints
`GET/POST /api/admin/bank-rotation` (`?probe=1` prueba las cuentas). El aviso por Telegram de la fuente acá no sale (`telegramAlert` es un stub):
queda el log de la card. Test `scripts/test-bank-rotation.js`.

### 11.8 Barra única y pago por el otro banco (#208, #213, #214 de la fuente)
- `GET/POST /api/admin/bank-in-use` (admin/depositor/withdrawer): todas las cuentas de los dos bancos (`slots`) y cuál ve el cliente; elegir una =
  cuenta en uso de su banco + `bankShown` a ese banco (los retiros no se tocan). En este repo la barra (`#bankInUseBar`) vive arriba de
  🏛️ Bancos — Configuración porque no existe la sección 🏦 Banco.
- `POST /api/admin/payouts/:id/pay` acepta `body.provider` (`'hgcash'|'finpro'`) para pagar ESE retiro por el otro banco y `confirmOtherBank`
  tras un 409 `needsConfirm`. `GET /api/admin/payouts` trae `bankProvider`, `bankAccount`, `otherBank`, `otherReady`, `otherAccount`.
  Botones del banner del chat: Pagar / Pagar nuevamente · Pagar con otro banco · Ya lo pagué por fuera (`payOtherBank`, marca pagado a mano).

### 11.9 Candado anti pago doble entre cuentas / bancos (#125, #219 de la fuente)
La idempotencia de cada banco solo vale DENTRO de una cuenta (hgcash: `externalID`; Finpro: `process_id`). Todo camino que mande un retiro
llama, antes de reclamar el `PendingPayout`, a **`_payoutResendGuard(payout, banco, cuenta, cbuDestino, confirmado)`** (devuelve `null` o
`{ http, body }` para responder tal cual): (1) salida del banco ya registrada con el id del retiro → `alreadySent`, nunca se paga otra vez;
(1b) desde que se pidió el retiro hay una salida `outKind:'unknown'` del mismo monto al mismo CBU → `needsConfirm` antes del primer envío;
(2) desde el primer envío salió el mismo monto al mismo CBU/CVU sin ligar a otro retiro → `needsConfirm`; (3) reintento por otra cuenta u otro
banco → `wait` durante `PAYOUT_RESEND_COOLDOWN_MS` (2 min) y después `needsConfirm` si el envío anterior no quedó `rejected`.
Justo antes del POST al banco: **`_payoutNoteSend(id, banco, cuenta, quién)`**; con la respuesta: **`_payoutNoteResult(id, 'accepted' |
'rejected' | 'unknown', detalle)`** (`PendingPayout.lastSend*` + `sendLog`). En hgcash la cuenta que paga se fija al empezar el pedido
(`_hgAcctPay` / `_hgTokPay`) y el token viaja explícito (`createCashOut({ token })`, `resolveHgcashAccountId({ acct })`): nunca el global.
El panel muestra `wait` / `alreadySent` con un cartel fijo y `needsConfirm` con la confirmación de siempre (`confirmOtherBank`).
Test: `node scripts/test-payout-guard.js` (recorta el bloque entre `const PAYOUT_RESEND_COOLDOWN_MS` y `async function _payPayoutViaFinpro`).

### 11.10 Retiro "VERIFICANDO" y cartel del chat (#125, #221 de la fuente)
- **Estados que ve el operador** (cartel `loadPayoutBanner`, `GET /api/admin/payouts?status=chat`): `pending_review` → RETIRO PENDIENTE;
  `failed` con `verifyLeftSec>0` → 🛑 VERIFICANDO (sin botones); `paying` → ⏳ EN PROCESO (solo "Consultar estado"); `failed` → PAGO FALLADO
  (botones). `status=chat` solo trae `paying`/`failed` con `lastSendAt` de las últimas 24 h. El listado agrega `verifyLeftSec` y `sendLabel`.
- **Ventana de verificación (solo hgcash):** `PendingPayout.verifyUntil` + `hgSendUnknown`; `_payoutVerifyLeft/_payoutVerifyBlock` (junto al
  candado). La abre la rama de fallo de `/pay` cuando hgcash no responde claro; la cierran `handlePayoutStatusWebhook` (`_wasUnknown`:
  el banco lo tiene → `paying`/pagado; ERROR → liberado) y el webhook de movimientos (salida `outKind:'payout'` done → DONE).
  ⚠️ Trampa: toda ruta nueva que cambie el estado de un `PendingPayout` desde `failed` tiene que llamar a `_payoutVerifyBlock` antes.
- **Evento de socket `payout_update`** `{ userId, id, status }` a la sala de admins: refresca el cartel.

### 11.11 Pagos por fuera de la app y comprobante Finpro (#125, #220 de la fuente)
- **Clasificación de salientes:** el webhook de hgcash etiqueta cada `Outbound` por su `externalID` (`outKind:'payout'` + `payoutId` si lo
  trae; `'unknown'` si no; `'sweep'` para un `sweep-…` reenviado de otro proyecto — acá no hay bajadas). Finpro ya lo hacía en
  `_finproIngestLedger`. Los salientes de hgcash anteriores al #125 no tienen `outKind`.
- **Saliente externo:** un `BankMovement` `Outbound` con `outKind:'unknown'` es una transferencia que la app no originó (alguien la cargó
  en el panel del banco). `_alertUnknownOutbound(movementId)` se dispara al registrarlo (webhook hgcash y saliente del webhook de Finpro):
  espera 20/60/120 s por si se vincula a un pago nuestro (`hgTxId`/`hgTransactionId`, `fpCoelsaId`), reclama `raw._extAlertAt` (una alerta
  por movimiento) y, si hay un `PendingPayout` de 48 h con mismo monto (±1) y CBU, deja una nota adminOnly en el chat (POSIBLE PAGO DOBLE si
  está `paying`/`paid`; PAGADO POR FUERA si `pending_review`/`failed`). En este repo `telegramAlert` es un stub: no hay aviso por Telegram,
  solo el log `[bank-out-externo]` y la nota. ⚠️ Trampa: todo saliente NUEVO que origine la app tiene que mandar su `externalID` / dejar
  `payoutId`, o va a disparar esta alerta.
- **Comprobante Finpro:** `maybeSendFinproReceipt(payout, coelsaId)` en la rama DONE de `handlePayoutStatusWebhook` (hgcash sigue con
  `maybeSendPayoutReceipt`). Texto por `renderSystemCommand('/sys_payout_receipt_finpro')`, idempotente por `receiptSentAt`.

### 11.12 Código COELSA del comprobante (#125, #219 de la fuente)
La IA devuelve `codigo_coelsa` además de `numero_operacion` (`comprobanteAiService`, `normCoelsa`: 22 alfanuméricos con letras y números) →
`Comprobante.coelsaCode`. Lo usan `_comprobanteMatchesMovement` (regla 1b: == `BankMovement.coelsaCode`) y `_finproVerifyInputFor` (consulta
por código; si no confirma, se prueba por monto + fecha y solo se adopta si confirma una única transferencia). Una verificación por MONTO que
no alcanza para decidir NO pone el comprobante en `needs_review`: sigue matcheable para el aviso del banco que llega después.

### 11.13 Rotación: cuenta fuera de la rotación (#125, #219 de la fuente)
`bankRotation.limits[id].skip === true` → nunca es destino de `_bankRotate` y, si está en uso, `_bankRotationTick` no hace nada con ella.

### Cuenta en uso: cambio manual y registro (#124)
Cualquier rol del panel menos `comunidad` cambia la cuenta que ve el cliente con el botón fijo "🏦" (`bankQuickChip`, `admin.js`) →
`POST /api/admin/bank-in-use` (`_bankCanSwitch`). Todo cambio MANUAL (ese botón, la barra, o "USAR ESTA" en las cards de hgcash/Finpro)
queda en `Config['bankSwitchLog']` vía `_bankSwitchLog` (quién, rol, hora, de cuál a cuál); se lee con `GET /api/admin/bank-in-use/log`.
Un camino nuevo que cambie la cuenta en uso a mano tiene que llamar a `_bankSwitchLog`.

## 12. Bono general de carga (#127, réplica #267/#268/#270 de BUFFALOGIROX)

`Config['generalDepositBonus'] = { enabled, pct, capArs, excessPct, untilDate, rolloverX, maxBalanceArs }` → `getGeneralDepositBonusConfig()`
(`active` = prendido + % > 0 + antes del fin del día `untilDate` en hora argentina, `_generalBonusUntilMs`). Default APAGADO; para
activarlo la fecha es obligatoria (máx. ~3 meses) y se apaga solo. Card "🎉 Bono general de carga" en COMANDOS (`loadGeneralDepositBonusCfg`
/ `saveGeneralDepositBonusCfg` en `admin.js`; para los roles que no son admin general la card queda en solo lectura, #127b);
`GET /api/admin/general-deposit-bonus` (staff) y `POST` (solo `role === 'admin'`; con `enabled !== true` guarda `enabled:false` sobre la config
actual SIN validar nada, así apagar nunca falla — #127b).
Monto: `_generalBonusAmount` = pct% hasta `capArs` (0 = sin tope) + `excessPct`% del resto, en pesos enteros (el ×100 lo hace `jugaygana.js`).

- **Decisión ANTES de la carga — `_generalBonusPlan(user, monto, { origin, agentBonus })`:** va EL MAYOR. Compite contra el bonus que tipeó
  el cajero (carga manual) o, sin bonus del cajero, contra el bono automático que la cascada de siempre iba a dar
  (`_peekAutoBonusCompetitor`, solo LEE, mismo orden: [hgcash: bono app 100%/20%] → % de la ruleta → historia → lote). Empate o menor ⇒ no
  va. Si no se pueden leer los otros bonos ⇒ no va el general (queda la cascada). Con `maxBalanceArs > 0` y solo si el general iba a ganar,
  se lee el saldo previo (`jugayganaMovements.getUserBalance`, tope `GENERAL_BONUS_BALANCE_TIMEOUT_MS` = 3 s): saldo ≥ tope ⇒ no va
  (`skippedNote`); sin respuesta / ilegible ⇒ va CON el bono y deja `uncheckedNote`. Las notas las emite el llamador con la carga acreditada.
- **Crédito DESPUÉS de la carga — `_applyGeneralBonusOnDeposit(ctx)`:** a diferencia de 1girox, en JUGAYGANA el bono es otra operación de
  plata: `jugaygana.creditUserBalanceVerified` (una sola vez; ambiguo ⇒ `_alertMoneyAmbiguous`, nunca reintento; excepción = ambiguo; fallo
  limpio ⇒ nota "aplicalo a mano"). OK ⇒ `Transaction` `type:'bonus'`, `metadata.source:'general_deposit_bonus'`, `appliedOnDeposit`
  (`_recordAppliedBonusTx` kind `general_deposit`). No hay cupón que reservar (el general es una regla, no un premio del cliente); cada
  carga lo llama una vez y en hgcash el candado `HgcashCharge` impide cargar dos veces la misma transferencia.
- **Carga manual (`/api/admin/deposit`):** `_gbWin` ⇒ el bonus del cajero (si era menor) NO se acredita (`_gbReplacedAgent`), el general
  corre con el mismo esquema de espera que la ruleta/historia/lote (`LOTE_MANUAL_WAIT_MS`, cierre en segundo plano con
  `/sys_general_bonus_late`) y la cascada ruleta/historia/lote NO corre aunque el general falle. `_generalClaim` excluye: marcar usada la
  promo vigente, consumir ruleta/historia, limpiar el premio del fueguito y la Transaction "Bonificación incluida". El panel recibe
  `bonusRequested/bonusApplied:false` solo si el general que reemplazó al bonus del cajero falló LIMPIO (si quedó ambiguo o en segundo plano
  no: "reintentá el bonus" podría pagar dos veces). Se aplica a toda carga manual, también "sin transferencia" (decisión del owner en la fuente).
  La respuesta trae además `generalBonus` ({pct, amount} si entró), `generalBonusStatus` (`applied`/`pending`/`ambiguous`/`failed`/`unknown`/
  null) y `replacedAgentBonus`: el toast del panel muestra el bono REAL, nunca el tipeado (#127b). El premio del fueguito NO lo consume ningún
  bono automático (lote, ruleta, historia, general): solo un bonus tipeado por el cajero (#127b corrigió la historia).
- **Carga automática (`hgcashAutoCarga`, hgcash y Finpro):** plan después del candado `HgcashCharge` y de la red de seguridad, antes de
  `depositToUser`; con `_hgGbWin` NO se llama a `_hgcashApplyAppBonus` (el cupón 100% queda para otra carga) y `appBonus.blockOthers`
  frena ruleta/historia/lote (aplicado o no). Mensaje al cliente: línea `/sys_deposit_general_bonus`. `blockOthers` también lo pone
  `_hgcashApplyAppBonus` cuando el bono app quedó AMBIGUO o saltó una excepción después de pedir el crédito (#127b): una carga nunca lleva
  dos bonos posibles; con fallo LIMPIO del bono app la cascada sigue.
- **Dos plataformas (#129b, lo de plataforma del #224 de AUTOREEMBOLSOSjygactivo):**
  - *Saldo previo:* `plat.getUserBalance` con el mismo tope de 3 s. Usuario de la vieja ⇒ la lectura de siempre; `partner` ⇒ jugaygana.io;
    un saldo con `migrating:true` (cuenta mudándose) no es confiable ⇒ va CON el bono y nota "SIN revisar".
  - *Límites de bono de jugaygana.io* (solo `partner`, `girox.getPlatformConfig()` → `bonus.fixed_min / fixed_max`): bono menor al mínimo ⇒
    sin general (`belowMinNote`, y corre la cascada de siempre); mayor al máximo ⇒ se recorta (`clipNote`), salvo que recortado ya no
    supere al otro bono. Config ilegible ⇒ se manda como está.
  - *Rollover propio:* `rolloverX` (`null` = el del flujo `bonoAuto` de COMANDOS → Rollover de regalos y bonos; solo opciones de
    `BONUS_ROLLOVER_OPTIONS`). El plan lo ajusta al multiplicador permitido más cercano hacia arriba y viaja como `opts.rolloverX`
    (manda sobre el flujo). El GET agrega `flowRollover` y `rolloverOptions`; el POST lo valida y el camino "apagar" lo conserva.
    Selector `gbRollover` en la card. En la JUGAYGANA vieja no hay rollover: la fachada lo ignora.
  - *Crédito:* `plat.creditUserBalanceVerified` con reference `vip-genbono-<carga>`, `rolloverFlow:'bonoAuto'` y descripción
    `BONO general de carga — N% (regla) sobre una carga de $X`. `code:'migrating'` = fallo común (nota "aplicalo a mano"); `ambiguous` =
    alerta, sin reintento; `duplicate` = aplicado. La Transaction (`_recordAppliedBonusTx`) guarda `_giftMetaFields(res)`; el monto es
    el pedido, nunca `mergedTotal`. El mensaje al cliente suma la nota de rollover (`_rollNote`, variable `{rollover}` del comando).
- **No aplica de la fuente:** el camino "carga devuelta como duplicada" (#270b): acá un duplicado lo frena `HgcashCharge` ANTES de
  cargar y el bono es una operación aparte.
- **Tope 30% de lo automático:** el general queda EXENTO (como los lotes): lo configura a mano el admin general con fecha de fin.
- Test en frío: `node scripts/test-general-bonus.js`.

## 13. Sorteos (#128, réplica #271 → #271d de BUFFALOGIROX adaptada a JUGAYGANA)

- **Interruptores:** `featureFlags.sorteos` (COMANDOS → 🧩 Funciones), APAGADO de fábrica. Apagado ⇒ `GET /api/sorteos` responde
  `{enabled:false, off:true}` (la PWA esconde el botón 🏆 `#menuSorteosBtn` de la barra y las tarjetas `[data-srt-cards]`), TODAS las demás
  rutas 404 `FEATURE_OFF` (`_sorteoGate`), `_sorteoTick` devuelve `{off:true}`, `_sorteoNudgeTick` no hace nada, el ítem del panel
  (`data-feature="sorteos"`) y el botón del chat `#btnSorteoExplain` quedan ocultos; `/api/config/access` informa `features.sorteos`. Con la
  función prendida hay un 2° interruptor (`Config['sorteos'].enabled`, "Sorteos visibles en la app", también APAGADO).
- **Todo el server en UN bloque** de server.js entre `// ===== #271 SORTEOS` y `// ===== fin #271 SORTEOS =====` (antes del SPA fallback,
  después de `authMiddleware`). `scripts/test-sorteos-server.js` lo corta por esas marcas y lo corre en un `vm`: no mover código afuera ni
  cambiar las marcas (son las de la fuente a propósito). Fuera del bloque: `features.sorteos` en `/api/config/access`, `metadata` en la
  proyección de `GET /api/messages/:userId`, los comandos `/sys_sorteo_{explain,winner,paid,nudge}` y `link` de los lotes
  (`_createNotifBatchFromBody` valida `/?open=<sección>`; el envío del lote lo pasa como `data.url` de la push y como
  `metadata.action` del mensaje).
- **Reglas puras:** `src/services/sorteos.js` (defaults, `normalize`, `periodOf`, `computePoints`, tickets, `drawIndex`, `extraShuffle`,
  `commitBlock` / `revealBlock`, Bases `terms(cfg, key, now, brand)`, `explainVars`, `drawKey` / `extraKey` / `prizeRef`). Tiempos:
  `FREEZE_H=6`, `FINAL_WAIT_H=24`, `REVEAL_H=48`, `MIN_GAP_H=12`, `MID_REVEAL_HOUR=20`. Modelos `SorteoEntry` (único userId+key), `SorteoScore` (único
  key+periodKey+userId), `SorteoTicket` (único key+periodKey+n y parcial key+periodKey+userId+seq), `SorteoCounter`, `SorteoImage`.
- **De dónde salen los puntos (adaptación JUGAYGANA; #128b tras la auditoría):**
  - APOSTADO = `total_bets` de `royalty-statistics`, el mismo endpoint del netwin de reembolsos y referidos, pedido por jugador para
    `[inicio del período, ahora]` (fechas ART como epoch) con **`referralRevenueService.getUserWageredForDateRange`**: función APARTE sólo
    para sorteos (no toca `getUserNetwinForDateRange`), sin logs `info` por consulta (`getActiveToken({quiet:true})`) y ESTRICTA: un 200
    sin `totals` es lectura FALLIDA, no "apostó 0" (`totals` presente sin `ARS` sí es 0 válido). No existe consulta por lote ni "apostado
    por día": la apuesta por día es la diferencia entre los acumulados guardados (`SorteoScore.cum`), con el techo diario. Si un jugador
    pasa más de un día sin leerse, lo de esos días cae en el día de la lectura (y lo recorta el techo).
  - **Carga sobre JUGAYGANA (mismo host / cuenta que mueve la plata):** `SORTEO_STATS_MAX`=400 consultas HTTP por pasada (cuenta cada
    tramo y cada búsqueda de id), en serie, pausa `SORTEO_STATS_PAUSE_MS`=150 ms. No subir ni paralelizar sin medir.
  - **Una cola GLOBAL por pasada** (`_sorteoTick` en 3 pasos): 1) `_sorteoPrep` de cada sorteo/período (lecturas locales + a quiénes
    habría que leer, con su costo), 2) `_sorteoQueuePick` + `_sorteoStats` (primero los ANOTADOS, después el resto —con
    `SORTEO_STATS_REST_SHARE`=15% del tope reservado—, cada grupo por "hace más que no se INTENTA" = `max(statAt, statTryAt)`), 3)
    `_sorteoScoreOne` de cada uno con lo leído. Ningún sorteo se queda sin lecturas porque otro tenga más jugadores.
  - **Día de lo jugado (#128c):** si la última lectura buena es de un día ART anterior (o nunca hubo), `_sorteoWageredOf` pide primero
    `[inicio, ayer 23:59:59 ART]` (`_sorteoYesterdayEnd`, una consulta más, contada en el costo) y eso va a `cum[ayer]`; después `[inicio,
    ahora]` a `cum[hoy]`. Varios días sin leer se juntan en ayer.
  - **Id de JUGAYGANA faltante (#128c):** `_sorteoResolveJgId` usa `jugaygana.lookupUserOrError` (tri-estado): sólo `not_found` es `noJg`;
    una falla de la búsqueda es lectura fallida común. El id encontrado se guarda en el User.
  - **Locks por tiempo (#128c):** el del motor se renueva cada `SORTEO_RENEW_EVERY_MS`=2 min dentro de `_sorteoStats`; si falla
    (`budget.lost`) la pasada se corta sin puntuar. "No hay sesión válida" corta la pasada al primer aviso.
  - No se lee a: quien se intentó hace < 45 min; quien ya tiene la lectura FINAL de un período cerrado; quien no tiene id de JUGAYGANA
    (`noJg`, se vuelve a buscar cada `SORTEO_NOID_RETRY_MS`=24 h y NO cuenta como "plataforma caída"); quien falló 3 veces seguidas
    (`statFails`, cada `SORTEO_FAIL_BACKOFF_MS`=6 h). Todo intento fallido anota `statTryAt` ⇒ pasa al final de la cola.
    `SORTEO_STATS_FAIL_STOP`=25 fallas seguidas (sin contar "sin id") ⇒ no se consulta más en la pasada.
  - Una falla NO devuelve apostado para ese jugador: su `cum` no se toca (los puntos por cargas, locales, sí se recalculan). Un 0 donde
    antes se leyó apostado (`segMax`) se descarta como lectura fallida: nunca se guarda un tramo cerrado en 0 sobre un valor > 0.
    Tramos de `SORTEO_STATS_SEG_DAYS`=31 días; el tramo cerrado hace 6 h o más se guarda en `SorteoScore.segs`.
  - **Lectura FINAL** de un período cerrado (`_sorteoIsFinal`): cubre hasta el fin del período Y se tomó ≥ `SORTEO_FINAL_AFTER_H`=3 h
    después del cierre (lo jugado tarda en figurar). Antes de eso el período cerrado ni se consulta.
  - REGALOS para la proporción "los bonos no suman" (`realShare = cargas / (cargas + regalos)`): Transaction locales del período
    (`SORTEO_GIFT_MATCH`: `bonus`, `refund`, `fire_reward` y "cargas" con source de regalo; NO el premio de un sorteo, `sorteo_prize`). ⚠️ Los reembolsos (diario/semanal/mensual) y
    `/api/admin/bonus` se guardan SIN `userId` (sólo `username`): el agregado agrupa por los dos y suma por id + por username (minúsculas).
    Cargas reales (`SORTEO_REAL_DEP`): todas las que crea este repo llevan `userId` (verificado #128b).
  - `joined` en `SorteoScore`: en un período EN CURSO sólo se escribe cuando es verdadero (los anotados se leen DESPUÉS de las consultas a
    JUGAYGANA; nadie se des-anota) ⇒ anotarse durante una pasada larga no se pisa. En uno cerrado manda la lista hasta el cierre.
  - Diag en `Config['sorteodiag']`: `runs['<key>']` / `runs['<key>:prev']` con `stats {asked, ok, fail, noId, sinLeer, enCola}`,
    `pendingFinal` / `holdMain` / `waitUntil`, `warn`; `stats` global de la pasada y `running {done, queue}` mientras corre. El panel lo
    lee con `_sorteoDiagView()` (el de esta instancia si corre; si no el guardado, que puede ser de otra).
  - **"Recalcular"** (`POST /api/admin/sorteos/recalc`) arranca la pasada EN SEGUNDO PLANO y responde 202; el panel refresca solo.
- **Motor `_sorteoTick`** (cada hora, 1ª a los 3 min): lock con dueño `_sorteoLock('tick')` (`Config['srtlock_*']`; si la base falla NO
  corre) que queda "descansando" 50 min tras una pasada real (una pasada por hora entre todas las instancias). Tickets: se emite la
  DIFERENCIA contra lo realmente emitido (`SorteoTicket`), con `seq` por cliente ⇒ nunca se duplican ni bajan. El mensual procesa también
  el mes que cerró (`prevPeriod`). ACTIVACIÓN (`Config['sorteoactivated']`): un período que cerró antes de la primera pasada con todo
  prendido nunca se puntúa ni se sortea; se reinicia sola si el motor no corrió un período entero, o con "⏮ Reiniciar activación".
- **Sorteo verificable:** registro `Config['sorteodraws']` escrito POR CAMPO con escrituras condicionales (`_sorteoDrawSaveIf`; nunca el
  objeto entero). Huella una vez (congela la lista de tickets que pueden ganar en `Config['srtfrz:<llave>:<hash16>']`, en partes de 20.000;
  afuera bloqueados / `fraudFlags` / staff / multicuenta por banco) → semilla una vez (`revealedAt: null`); ganador =
  `lista[sha256(semilla|llave) mod cantidad]`. Sin "adelantar": `commitBlock` / `revealBlock` valen para el motor y para el panel. El panel
  nunca recibe la semilla antes de revelar (`_sorteoNoSeed`). 2° y 3° congelados con la huella (`rankTop`). SORTEO EXTRA: huella →
  semilla ≥ 12 h después, mezcla `extraShuffle` (otro dominio que la huella), una sola vez. **Adaptación (#128b):** la huella AUTOMÁTICA del 1°
  premio espera sólo a los ANOTADOS (con id de JUGAYGANA) sin la lectura final de lo apostado (`holdMain`), como mucho hasta
  `FINAL_WAIT_H`=24 h después del cierre ⇒ sale entre +6 h y +24 h (así lo dicen las Bases). `revealAt` (cierre + hora de publicación +
  48 h ≥ cierre + 48 h) queda siempre ≥ 12 h después; además el acta guarda `revealAt = max(p.revealAt, huella real + MIN_GAP_H)` y la
  app muestra la fecha del acta. A MANO (`draw/commit`) no se saltea en silencio: 409 `PENDING_FINAL` con la cantidad y el panel pide
  confirmar (`force:true`); `GET /api/admin/sorteos` informa `sorteos.<key>.pendingFinal[]`.
- **Multicuenta por banco** (`_sorteoBankMulti`): identidad = CUIT de origen (`fromCUIT`, hgcash) o, sin CUIT, nombre normalizado
  (`fromKey` de Finpro / `_bankFromKey(fromName)`); compartida por dos `matchedUserId` en estados acreditados (`SORTEO_BANK_STATES`) ⇒
  afuera. No cuentan nuestros titulares (`_sorteoOurHolders`: `Config['cbu']`, cuentas hgcash y Finpro, `hgcash.accountName`, la lista
  manual opcional `Config['ourHolders']` = array de nombres —sin UI: se carga en la base—, y el CUIT de las cuentas Finpro; nombres con
  `_nameMatch`). El CUIT se guarda crudo: se consulta por sólo-dígitos + con guiones + lo visto y se compara normalizado (otro formato
  —puntos, espacios— no se cruza: hueco conocido). Ante la duda NO se excluye.
- **Premios en plata** (SORTEO EXTRA y quincenales): SOLO desde el panel, admin general, `POST /api/admin/sorteos/:key/pay`
  `{kind:'extra'|'mid', periodKey, date?, userId}`. JUGAYGANA no tiene reference idempotente ni rollover: la garantía de UN pago es local.
  Marcas por cliente dentro del acta (`value.<llave>.<marca>.<userId>`):
  1. lock `pay-<ref>` (15 min, con LATIDO: se renueva cada 2 min mientras el pedido vive, sólo por su dueño; se borra al terminar) y
     premio sin `paid` / `blocked`;
  2. `sending` — escrita CONDICIONAL antes de mandar (sigue siendo el ganador y no hay `sending` / `credited` / `paid` / `blocked`). Si no
     se puede escribir, no se manda nada (503 / 409);
  3. `jugaygana.creditUserBalanceVerified(username, monto, jugayganaUserId)`:
     - rechazo LIMPIO = SÓLO los errores de `SORTEO_CLEAN_REJECTS` (sin sesión / no se pudo renovar / usuario no encontrado / sesión
       inválida: se sabe que no se procesó) Y sin `hadAmbiguousAttempt` (campo aditivo de `creditUserBalanceVerified`: algún intento
       de esa llamada no tuvo respuesta clara) ⇒ se quita `sending`, `payErr`, 502 "no se mandó nada" (se reintenta a mano);
     - `ambiguous`, excepción o CUALQUIER otro `success:false` (#128b: la función sólo devuelve un texto y no se puede distinguir un
       rechazo de negocio de un HTML / timeout) ⇒ `blocked` + `payErr` (`verify:true`, "VERIFICAR…") + `_alertMoneyAmbiguous`; SIN `credited`; 409 `PRIZE_BLOCKED`;
     - éxito ⇒ `credited` enseguida (y se quita `sending`). Si no "matchea" se relee: ya estaba ⇒ sigue; si no se pudo escribir ⇒
       `blocked` con `entered:true` + `_alertMoneyAmbiguous` ("SÍ se acreditó…"; sólo se puede resolver con "ya entró": `PRIZE_ENTERED`); `sending` queda y bloquea igual;
  4. Transaction `type:'bonus'`, id FIJO `srt-<ref>`, `metadata.source:'sorteo_prize'` (E11000 = ya existe);
  5. `paid` condicional (sigue siendo el ganador y no estaba pagado) ⇒ aviso `/sys_sorteo_paid` al cliente.
  Un intento con `credited` salta directo al paso 4 (no llama a JUGAYGANA). Un intento que encuentra `sending` sin resultado (el proceso
  murió después de mandar) BLOQUEA y alerta. Nada se reintenta solo.
- **Resolver un premio bloqueado:** `POST /api/admin/sorteos/:key/pay-resolve` `{…, entered: true|false}` (sólo admin general, mismo
  lock). `true` ("ya entró") ⇒ `credited {resolved:'entered'}` + Transaction + `paid` SIN mandar plata. `false` ("no entró") ⇒ borra
  `blocked` / `sending` / `payErr` (no se puede si hay `credited`, ni antes de `SORTEO_SENDING_FRESH_MS`=20 min del envío: 409
  `SENDING_FRESH` con los minutos que faltan — el primer intento puede seguir en vuelo). Un `sending` huérfano es resoluble. Cada resolución queda en `value.<llave>.resolutions[]` y en una nota
  interna del chat del cliente. En el panel: botones "✅ Ya entró" / "↩️ No entró" en la celda del premio.
- **Rutas:** app `GET /api/sorteos`, `GET /api/sorteos/:key/frozen` ("ver lista"), `POST /api/sorteos/:key/join` (requisitos: app,
  notificaciones, celular VERIFICADO `phoneVerified`, una carga, cuenta con 7 días; "unirse a la Comunidad" —apagado de fábrica— lo declara el cliente
  y usa el link `Config['communityConfig'].channelUrl` de la sección Comunidad: sin link no se pide, `_sorteosCfgApp`), `GET
  /api/sorteos/img/:id`. Panel (`adminMiddleware`; editar / sortear / acreditar / resolver / aviso = rol `admin`): `GET|PUT
  /api/admin/sorteos`, `POST …/prize-image`, `…/recalc`, `GET …/diag` (liviano, para el refresco del panel), `GET …/:key/tickets`, `POST …/:key/draw/:step`, `…/:key/draw-extra`,
  `…/:key/pay`, `…/:key/pay-resolve`, `…/:key/reactivate`, `…/explain`, `GET …/stats`, `POST …/nudge/run`.
- **Aviso semanal** (`_sorteoNudgeTick`, cada 10 min; lunes ART 12 h y 19 h, `/sys_sorteo_nudge`): a quien cargó en 30 días y no se anotó
  al mensual, como LOTE sin regalo por `_createNotifBatchFromBody` (`giftType:'none'`, `dailyCap:1`, `monthlyCap` del Centro de avisos,
  `link:'/?open=sorteos'`). 10 h: historia `app:sorteos` SÓLO si `featureFlags.stories`.
- **PWA:** `public/js/sorteos.js` (`VIP.sorteos`; arma su ventana `#srtModal`), `public/css/sorteos.css`. Entradas: botón 🏆
  `#menuSorteosBtn` de la barra, tarjetas `#srtHomeCards` en `#homePanel`, push `/?open=sorteos` (y `vip-open` del SW), historia
  `app:sorteos`, botón del chat (`metadata.action:'sorteos'`, visible sólo con `html.srt-on`). `VIP.ui.showChatScreen` llama
  `VIP.sorteos.init()`.
- **Panel:** `#sorteosSection` (`loadSorteos` y compañía al final de admin.js): config, fotos, Participando / Anotados / Tickets / Sorteo
  (actas + 💸 del quincenal) / SORTEO EXTRA / 📈 ¿Sirve?. El renglón del motor muestra cuántas lecturas de JUGAYGANA salieron bien.
- **No existe acá (sí en la fuente):** equipos / marca por equipo (la Comunidad es UNA, la de la app), `STAFF_SECTION_API`.
- **Tests:** `node scripts/test-sorteos-rules.js`, `test-sorteos-server.js` (incluye ambiguo + resolución y la sección "#129b MUDANZA"),
  `test-sorteos-front.js`, `test-sorteos-platform.js` (piezas reales de `platform.js`).

### 13.1 Sorteos con dos plataformas (#129b, lo de plataforma del #225 de AUTOREEMBOLSOSjygactivo)

El bloque NO se reemplazó por el de la fuente: se le agregó el camino `partner`; para un usuario de la JUGAYGANA vieja (y con la mudanza
apagada) el recorrido es el de antes, con las mismas claves en el acta.

- **Lo apostado.** `_sorteoPrep` carga `platform / platformMigrating / platformMigratedAt` de todos los candidatos:
  - usuario de la vieja → cola global y `_sorteoWageredOf` de siempre;
  - `platformMigrating` → no se lee en esa pasada (se conserva lo guardado; `sx.migrating`);
  - `partner` → `_sorteoPartnerStats` (jugaygana.io por LOTE de 100, `plat.getPartnerPlayStats`, tramos de 85 días; 3 lotes fallidos
    seguidos cortan la pasada) + si `plat.readsOldPlay(user, inicio)` (se mudó dentro del período, tiene `jugayganaUserId` y no pasó
    el corte fijo 1-ene-2027), el tramo de la vieja entra en la MISMA cola con el lector estricto (`qk = slot|id|old`, frenos de 45 min
    y 3 fallas / 6 h en `stat.oldTryAt / oldFails`). Un nacido en jugaygana.io (sin id) no se busca nunca en la vieja.
  - `_sorteoPartnerMerge` arma `SorteoScore.stat = { plat:'partner', oldWag, oldFinal, oldTryAt, oldFails, newWag, bonusApi }`.
    `oldWag` arranca en lo ya acumulado cuando el jugador se ve por primera vez como `partner`; `oldWag` y `newWag` **nunca bajan**
    (una lectura menor cuenta como fallida). Bono otorgado = `max(max(0, bonusApi − unificado), regalos locales)` (el agregado de
    regalos trae aparte la suma de `metadata.mergedBonus` = lo unificado). La lectura es FINAL (`_sorteoIsFinalAny`) recién con la de jugaygana.io y, si le toca, la
    de la vieja (`stat.oldFinal`): la huella del 1° premio espera las dos.
  - Decisión: acá no se usan `plat.getOldWagered` / `plat.oldDayEnd` de la fuente; el tramo viejo reusa el lector propio de este repo
    (acumulados por día `cum`, `segs`), que ya es estricto y pide las fechas en epoch.
- **Pago** (`POST …/pay`): `plat.creditUserBalanceVerified(usuario, monto, id || null, { reference: 'vip-srt-…', description:
  'REGALO — Premio del sorteo — …', rolloverFlow: 'sorteo', noRetryAfterAmbiguous: true })`. `User.platformMigrating` o resultado
  `code:'migrating'` ⇒ 502 `code:'migrating'`, `sending` liberado, sin frenar ni alertar. En jugaygana.io un fallo no ambiguo es un
  rechazo limpio; `duplicate:true` = ya había entrado con esa reference (se anota). Las marcas `sending / blocked / credited / paid`
  llevan `platform:'partner'` (+ `rollAsk` / `rolloverApplied`) solo en ese caso. La Transaction `srt-<ref>` es por el monto del
  premio (nunca `mergedTotal`) y suma `_giftMetaFields`. El mensaje al cliente lleva la nota de rollover.
- **Marca "entró"** (`_sorteoEnteredPut/Get/Later`, `Config['srtentered_<ref>']` + memoria): se escribe cuando la plataforma confirmó
  y el acta no aceptó `credited` / el bloqueo. `…/pay` y `…/pay-resolve` la consultan: con la marca, "No entró" se rechaza
  (`PRIZE_ENTERED`) y un `sending` huérfano pasa a "ENTRÓ — falta anotarlo". La espera de 20 min de "No entró" no cambió.
- **Rollover de los premios:** flujo `sorteo` de `getGiftRollover()` (solo jugaygana.io). `sorteosRules.prizeRolloverText` /
  `_sorteoCfgForUser` hacen que las Bases digan el que le toca a ESE cliente; con rollover 0 el texto es el de siempre.
- **Panel:** `GET /api/admin/sorteos` agrega `holdUsers` (plataforma actual de cada jugador con premio frenado) y `prizeRollover`;
  `_srtPayCell` dice en qué plataforma verificar y avisa si el cliente se mudó después del intento.
- **Límite conocido:** un premio que quedó dudoso en la JUGAYGANA vieja y cuyo ganador se mudó después solo se puede verificar en el
  HISTORIAL de movimientos de la vieja (el saldo ya se trasladó); el panel lo avisa, no lo resuelve solo.

---

## 14. Mudanza a jugaygana.io (Partner API) — usuario por usuario, APAGADA por defecto (#129, réplica #197–#205 y #222 de AUTOREEMBOLSOSjygactivo)

Todo lo anterior describe JUGAYGANA y sigue vigente: **las dos plataformas conviven**. Qué plataforma usa cada usuario lo dice
`User.platform` (`'jugaygana'` default | `'partner'` = jugaygana.io). Material de la API en `docs/1girox/` (manual, lo aprendido en
los gemelos y §15 de `CONOCIMIENTO-EN-PRODUCCION.md` con lo medido en jugaygana.io). Con `Config['platformMigration'].mode = 'off'`
(default) y sin plataforma nueva cargada, ningún usuario cambia de ruta.

### 14.1 Piezas

| Pieza | Qué es |
|---|---|
| `src/services/giroxService.js` | cliente de la Partner API. Lee `GIROX_API_URL` / `GIROX_API_KEY` / `GIROX_PLAY_URL` de `process.env` en cada request (los vuelca `_loadPartnerCredentials` desde el panel) |
| `src/services/platform.js` (`plat`) | **fachada + motor de mudanza**. Mismos nombres y firmas que los clientes viejos + un `opts` final (`reference`, `description`, `rolloverFlow`, `rolloverX`, `ignoreGlobalRollover`, `noAutoMigrate`, `noRetryAfterAmbiguous`) |
| `src/models/PlatformMigration.js` | libro de la mudanza, uno por usuario |
| `src/utils/bonusRollover.js` | ajuste del rollover pedido a los multiplicadores que permite la plataforma |
| `User.platform`, `platformMigratedAt`, `platformMigrating(At)`, `partnerPasswordSynced`, `partnerTeam` | marca, candado y equipo por usuario |
| `Config['platformMigration']` | `{ mode: off/list/all, usernames[], capARS: 200000, paused, pausedReason, createMissing (default true), newUsersOnPartner, lockOldAccount (default true), pausedTeams{} }` (cache 10 s) |
| `Config['platformPartner']` | `{ apiUrl, apiKeyEnc, apiKeyLast4, playUrl, teams[{ id, name, prefixes[], apiKeyEnc, apiKeyLast4 }] }` — keys cifradas; `_loadPartnerCredentials` (a los 8 s + cada 30 s) las vuelca a `process.env.GIROX_*` y a `plat.setTeams`. ⚠️ `Config.key` se guarda en minúsculas |
| `Config['bonusRolloverGlobal']` | `{ enabled, x, fallback }` — rollover general de regalos y modo ante bono activo (`merge` / `deposit` / `bonus0`). Quien lo escriba conserva `fallback` |
| `Config['giftRollover']` | rollover por tipo de regalo (`GIFT_ROLLOVER_FLOWS`: `refund`, `fire`, `roulette`, `bonoAuto`, `bonoManual`, `sorteo`) |

El bloque de `server.js` empieza en el comentario `// #129 MUDANZA A JUGAYGANA.IO` y termina antes de las rutas de OTP (después de `platform-login`).

### 14.2 La fachada

- Usuario en `'jugaygana'` → llamada idéntica al cliente viejo (`jugaygana.depositToUser / withdrawFromUser / creditUserBalance`,
  `jugayganaMovements.getUserBalance(WithRetry) / makeBonus / getUserMovements`, `referralRevenueService.getUserNetwinForDateRange`,
  `jugayganaService.changeUserPasswordAsAdmin`).
- Usuario en `'partner'` → `giroxService`, montos en pesos, siempre con `reference` (la del caller o una generada). Error transitorio
  (sin status, 429, 5xx) ⇒ `{ success:false, ambiguous:true }`; rechazo de negocio ⇒ fallo común con `code`.
- Usuario con candado ⇒ `{ success:false, code:'migrating' }` sin tocar ninguna plataforma; el saldo viene con `migrating:true`.
- Saldo de un mudado trae además `available` (lo retirable con rollover): validar retiros con `plat.withdrawable(res)`.
- Netwin de un mudado = JUGAYGANA (solo si el rango empieza antes de `platformMigratedAt` y antes del corte de §14.5) + stats de la
  nueva. Si una de las dos partes falla, falla todo.
- **Propio de este repo — dos nombres, un crédito (#129k):** `plat.creditUserBalance` (vieja → `jugaygana.creditUserBalance`) y
  **`plat.creditUserBalanceVerified`** (vieja → `jugaygana.creditUserBalanceVerified`). Desde el #129k las dos funciones de
  `jugaygana.js` son LA MISMA (verifican por saldo, nunca reenvían a ciegas, devuelven `ambiguous`); antes la primera era la
  "histórica" que reenviaba ante HTML/timeout. Para un mudado los dos terminan en `girox.creditGift`. (Los comentarios de
  `platform.js` todavía hablan de "la SIMPLE": quedaron viejos, el ruteo es el mismo.)
- **Propio de este repo — retiro:** `jugaygana.withdrawFromUser(username, amount, desc, jugayganaUserId, opts)`; solo con
  `opts.verifyByBalance` (lo pasa el motor de mudanza) verifica por saldo ante error de red/HTML y puede devolver `ambiguous`.
  Sin esa opción se comporta como siempre.
- Siguen directo contra JUGAYGANA (a propósito): altas (`syncUserToPlatform`), `loginAsUser` (se saltea para un mudado), import en el
  login, `check-username`, `lookupUserOrError`, pool de publicistas, saldo del estado de reembolsos de un usuario de la vieja.

### 14.3 Mudanza de un usuario (`plat.migrateUser(userId, {trigger, force, by})`)

1. Elegibilidad: rol `user`, modo y lista, no pausada, plataforma nueva configurada. `force` (admin) saltea modo/lista/pausa/tope.
2. Candado atómico (`platformMigrating`); uno colgado se pisa a los 10 min. El libro nace con latido (`lockedAt`) y TODA escritura
   de estado es condicional sobre lo leído (#129d, §14.10).
3. Equipo por inicio del username (sin key → `held:team_no_key`). `lookupPlayer` en la nueva: no existe → se CREA con clave provisoria
   (`createMissing`; apagado → `held:not_in_new`); nombre tomado con otra key → `held:foreign`; saldo ≥ $1 → `held:new_has_balance`.
4. Saldo en la vieja; mayor al tope → `held:cap` + alerta.
5. `phase:'withdrawing'` y recién ahí se retira todo en la vieja (con `verifyByBalance`). Ambiguo → `review`. Rechazo → `failed`.
6. `phase:'withdrawn'` → carga en la nueva (`vip-mig-<userId>-r<round>`, sin bono). Falla → `deposit_pending` con candado.
7. `User.platform='partner'`, `status:'done'`, recheck del saldo viejo (10 min / 1 h / 1 d / 7 d / 30 d → `moveOldResidual`).
8. Cierre de la cuenta vieja (`lockOldAccount`): clave al azar que NO se guarda. Nada que necesite la clave del JUGADOR en la vieja
   puede asumir que un `partner` la tiene.

`plat.migrationTick()` (cada 60 s, cada instancia, claims atómicos): reintenta `deposit_pending`, destraba `running` colgadas, recheck
y cierre de cuentas viejas. Disparos: `/api/auth/verify` y login (segundo plano, freno de 60 s por usuario), `/api/platform/info`,
`POST /api/platform/session` (espera ~20 s) y `plat.depositToUser` (espera la mudanza y relee la ruta). Estar en la lista NO dispara
nada solo. El candado solo se suelta en estados donde no hay plata en tránsito (invariante y sanación: §14.10).

Alertas: este repo no tiene Telegram → log + socket `security_alert` (`kind:'mudanza'`) a la sala `admins_general` (solo rol `admin`; hooks de `plat.setHooks`).

### 14.4 Regalos: rollover por tipo y bono activo

El caller pasa `opts.rolloverFlow` (o `opts.rolloverX`, que manda) a `plat.creditUserBalance(Verified) / makeBonus`; sin flujo cae al
rollover global; plata del cliente (devolución, comisión) va con `ignoreGlobalRollover:true`. Solo aplica en jugaygana.io. Con
rollover > 0 y un bono activo, `girox.creditGift` UNIFICA (`result.mergedOld / mergedTotal`; **`mergedTotal` nunca es el monto del
regalo**). Todo regalo guarda `..._giftMeta(result)` (o `_giftMetaFields` dentro de `metadata`) y manda `opts.description` empezando
por el TIPO en mayúsculas. `GET /api/admin/transactions` devuelve `summary.giftsAsDeposit / mergedBonus` con eso.

References en uso: `vip-hg-<chargeKey>`, `vip-hgbono-…`, `vip-hglote-…`, `vip-rf-<período>-<userId>`, `vip-payout-<id>`,
`vip-roulette-<spinId>`, `vip-nbatch-<batchId>-<userId>`, `vip-story-…`, `vip-rpct-…`, `vip-genbono-…`, `vip-refcom-…`, `vip-mig-…`.

### 14.5 Corte fijo 1-ene-2027

`OLD_NETWIN_CUTOFF_MS` (`platform.js`), **hardcodeado a pedido del owner**: desde esa fecha un mudado no suma lo jugado en la vieja
(reembolsos / referidos). No convertirlo en config.

### 14.6 Endpoints

- Jugador: `GET /api/platform/info` → `{ sso, url }`; `POST /api/platform/session` → muda si hace falta y devuelve `{ url }` (un solo
  uso) o `{ pending:true }`; ante error, `{ error }` y nunca la página vieja para un mudado. `POST /api/auth/platform-login` → 410 para un mudado.
- Admin general: `GET /api/admin/platform/status`, `GET …/migrations`; `POST …/partner`, `…/partner/test`, `…/migration/config`,
  `…/migrate-user`, `…/migrations/:userId/resolve|residual|lock-old`, `…/rollover`, `…/teams`, `…/teams/:id/resume`;
  `DELETE …/teams/:id`; `GET/POST /api/admin/gift-rollover`.

### 14.7 Trampas y pendientes

- Todo flujo NUEVO de plata usa `plat.*` con `reference` estable; `code:'migrating'` = no se movió nada; `ambiguous` = frenar +
  `_alertMoneyAmbiguous`, nunca reintentar ni liberar la reserva.
- La cabecera `#chatUsername` del panel ya no es solo el username (lleva el recuadro MUDADO): no leer el username de su texto.
- La Partner API no tiene historial de movimientos: `plat.getUserMovements` de un mudado devuelve `not_supported`.
- **Funciones propias con dos plataformas (#129b):** bono general (§12), sorteos (§13.1), bono de historias y % de la ruleta en la
  carga (por la fachada, con `giftMeta: _giftMetaFields(res)` en `_recordAppliedBonusTx`), recordatorio de reembolso y tablero de
  referidos (`_isPartnerUser`: un jugador de jugaygana.io SIN `jugayganaUserId` —nacido allá— se lee por la fachada sin id, no se
  busca en la vieja ni se le responde "cuenta no vinculada" al reclamar un reembolso).
- **Único uso directo de la vieja fuera de la fachada:** `referralRevenueService.getUserWageredForDateRange` y
  `jugaygana.lookupUserOrError` dentro de `_sorteoWageredOf` (lector de lo apostado de la JUGAYGANA vieja; solo se llama para usuarios
  de la vieja o para el tramo anterior a la mudanza).
- Tests: `node scripts/test-platform-migration.js`, `node scripts/test-gift-fallback.js`, `node scripts/test-sorteos-platform.js`,
  `node scripts/check-tdz.js`.

### 14.8 Correcciones de auditoría (#129c)

- **Alta de usuarios con `newUsersOnPartner`:** `/api/auth/register` y `/api/auth/register-quick` comparten la misma rama
  (`_regOnPartner`): validan el nombre con `plat.isValidPartnerUsername`, crean con `girox.createPlatformUser` y guardan
  `platform:'partner'`, `platformMigratedAt`, `partnerPasswordSynced`, `partnerTeam`, `jugayganaSyncStatus:'not_applicable'`.
  **En esa rama nunca se vincula:** si el alta en jugaygana.io no tuvo éxito → 400 (`code:'USERNAME_TAKEN'` si el nombre ya existe
  allá) y no se crea cuenta local. Con el interruptor apagado las dos rutas van a la JUGAYGANA vieja como siempre.
- **Pago de un retiro (`_deductChipsAtConfirm`):** en jugaygana.io la respuesta OK del retiro (o `duplicate`) ES la confirmación del
  descuento; la lectura de saldo posterior solo se usa para informar. En la vieja sigue el anti-fantasma por saldo.
- **Retiro del motor (`jugaygana.withdrawFromUser(..., { verifyByBalance:true })`):** OK → hecho; objeto con `success:false` / `error`
  → rechazo; **cualquier otra cosa** (HTML, timeout, cuerpo vacío, texto de proxy, objeto sin `success`) → se verifica por saldo
  (`verifiedByBalance` / fallo limpio / `ambiguous`). Tras un timeout hacen falta 4 lecturas estables para "no se hizo".
- **`_alertMoneyAmbiguous(ctx, userId, username, amount, err, platform?)`:** el texto nombra la plataforma (parámetro → marca del
  error de la fachada → `User.platform`). Va a la sala `admins` (todos los roles del panel).
- **Avisos del motor de mudanza:** sala `admins_general` (solo rol `admin`), evento `security_alert` con `kind:'mudanza'`; el panel
  lo muestra en UN solo cartel con contador (`_mudAlertToast`, #129d). Lo persistente es el **contador de atención** del ítem 🚚 Mudanza:
  `plat.migrationAttention()` → `{ total, review, depositPending, held, heldCap, residual, pausedTeams, paused, idle }`, expuesto en
  `GET /api/admin/platform/status` (campo `attention`) y solo ese campo con `?only=attention` (lo que consulta el panel al cargar y
  cada 3 min; `idle:true` = nada configurado ni registrado → no cuenta y el panel deja de preguntar).
- **Carga manual:** `_depositTxId` (uuid generado al empezar el request) = `id` de la Transaction de la carga y base de las
  references de sus bonos automáticos (`vip-genbono-` / `vip-rpct-` / `vip-story-<id>`).
- **Reembolsos:** el id de la vieja se pide con `_refundJgId` (un nacido en jugaygana.io no se busca por nombre en la vieja: podría
  quedar "vinculado" a una cuenta ajena con el mismo nombre).
- **`PromoBonus.rolloverX`** NO está en el schema (igual que A): el % automático de un lote entra en jugaygana.io con el rollover del tipo `bonoAuto`, no con el del lote (pendiente de decisión del owner, WORKLOG 129c).

### 14.9 Pendientes de decisión del owner (NO cambiar sin que lo pida)

- **(a) Registro y login contra la JUGAYGANA vieja.** El registro público (interruptor apagado) VINCULA una cuenta EXISTENTE de la
  vieja con solo conocer el nombre (`jugayganaSyncStatus:'linked'`), y el login importa cuentas de la vieja. El gemelo
  AUTOREEMBOLSOSjygactivo cerró las dos cosas (registro: 400 `USERNAME_TAKEN`; vincular solo por admin). Con la mudanza, quien tome
  así una cuenta ajena se lleva el saldo que se traslada a jugaygana.io. Recomendado portarlo antes de mudar en masa.
- **(b) Clientes de la vieja sin verificación por saldo.** `jugaygana.depositToUser` y `withdrawFromUser` (sin `verifyByBalance`)
  no verifican por saldo ni devuelven `ambiguous` (el gemelo sí, su #151): un HTML / timeout / cuerpo vacío se informa como "falló"
  aunque la plata haya entrado. Tampoco `jugayganaService.bonus` (comisión de referidos en la vieja). **`creditUserBalance` salió de
  esta lista en el #129k** (el owner aprobó el arreglo): hoy verifican los regalos (las dos funciones) y el retiro del motor.

### 14.10 Invariante del motor, sanación y fueguito (#129d, completado en el #129e y #129f)

**Invariante (comentario "#129d INVARIANTE DEL MOTOR" en `platform.js`):** el candado del usuario (`User.platformMigrating`) solo se
suelta, y el libro (`PlatformMigration`) solo pasa a `failed` / `held`, desde un estado donde NO hay plata en tránsito, y esa decisión
se toma con una **escritura condicional sobre el estado que se leyó**. Fases con plata en tránsito: `TRANSIT_PHASES =
['withdrawing','withdrawn','depositing']`.

- **Piezas:** `_migIf(userId, cond, set, extra)` (update condicional; `null` si no matcheó) · `_safeCond(own, fromPhase)` · `_lockUser` /
  `_unlockUser(userId, lockAt)` (suelta solo si `platformMigratingAt` sigue siendo el del intento) · `_hold` / `_failSoft` /
  `_toReview` condicionales (sin match ⇒ no escriben ni sueltan: devuelven `busy`) · `_reviewToHuman` suelta solo si su update matcheó.
- **Nacimiento y turno:** el libro nace `running` + `check` + `lockedAt` (nunca hay un `running` sin latido). Otro `running` con latido
  fresco ⇒ `busy`; vencido ⇒ se reclama con una escritura condicional sobre el `lockedAt` leído y el ganador llama a `_recoverStale`
  (relee; cada salida condicional; nunca `failed` sobre una fase en tránsito).
- **Dueño:** `check → withdrawing` condicional (sin match ⇒ NO retira, `_lostTurn`). Retiro confirmado ⇒ `_ownerWithdrawn` anota
  `withdrawn` aunque el libro haya sido tocado (si no puede: candado puesto + alerta a una persona). Retiro dudoso ⇒
  `_ownerWithdrawDoubt` (revisión). El `catch` decide por la etapa real (`stage`).
- **Sanación (`_healInTransit`, al entrar el usuario y en `migrationTick` paso b2):** `failed` / `held` + `withdrawn` / `depositing` ⇒
  `deposit_pending` + candado + alerta "SANADA" + `_finishDeposit` (misma reference ⇒ `duplicate` si ya había entrado); + `withdrawing`
  ⇒ `review`. Índice `{ phase, status }` en el modelo.
- **Residuales:** token `claimAt`; el paso a `residualPhase:'withdrawing'` es condicional (sin match no se retira); un retiro
  confirmado se anota siempre (`$max` de `round`); `resolveResidual` no toca uno en vuelo; `retryResidualDeposit` sube `round` con `$max`.
- **Saldo durante la mudanza:** `_pendingBalance` cubre `withdrawing` / `withdrawn` / `depositing` / `deposit_pending` (devuelve el
  monto del libro con `migrating:true`). `opts.rawDuringWithdraw` (lo usa `_deductChipsAtConfirm`) pide la lectura real durante `withdrawing`.
- **Detección:** `plat.migrationSuspects({limit})` y `GET /api/admin/platform/migration/suspects` (admin general): `done` con
  `amount < 1` y `oldTransferId` (fuerte) o con más de 60 s de duración (débil); `healPending`. Solo informa.
- **Regla para código nuevo del motor:** ninguna escritura de `status` / `phase` / candado sin condición sobre lo leído.

**Invariante COMPLETO (#129e, auditoría 4 — comentario "INVARIANTE DEL MOTOR" en `platform.js`).** Lo de arriba es la parte (1). Las
cuatro partes:

1. **Soltar:** solo sin plata en tránsito, con escritura condicional sobre lo leído y **siempre con la ficha** del candado
   (`platformMigratingAt`). `_unlockUser(userId, lockAt)` sin ficha no hace nada (avisa por log); quien NO tomó el candado usa
   `_readLock(userId)` ANTES de su escritura del libro y `_unlockUserAs(userId, leído)` después (`_recoverStale`, `_reviewToHuman`,
   tick b0, `resolveReview(false)`, `_hold` previo al candado).
2. **Poner:** solo cuando el libro (recién escrito con una condición que matcheó, o releído) dice mudanza viva / plata en tránsito.
   Tras una escritura condicional que NO matcheó se usa `_lockIfTransit(userId)` (relee; candado solo si `_bookInTransit`). `_lockUser`
   lleva el filtro `platform ≠ 'partner'`: a un usuario ya mudado nunca se le pone candado. (A1: la escritura final `done` se aplicaba,
   su respuesta se perdía, y el `catch` re-ponía el candado a un usuario YA mudado, para siempre.)
3. **Dueño:** todo candado lo puede levantar el tick en tiempo acotado — `running` → paso b · `deposit_pending` → a · `review` con
   ventana → b0 · `failed` / `held` + fase de tránsito → b2 · **cualquier otro → paso e** (abajo).
4. **Memoria:** ninguna cancelación con un retiro dudoso o rechazado sale sin `wdFailBalance` (saldo de la vieja en ese momento) /
   `wdFailAmount` (monto del retiro). El intento siguiente compara: `saldo ≤ wdFailBalance − wdFailAmount + 1` ⇒ el retiro aterrizó
   tarde ⇒ **revisión** por ese monto (no muda "lo que queda"). La memoria solo se borra al pasar a `withdrawing` (ya no en los frenos
   por tope / pausa).

**Memoria de retiro — #129f (N1: retiro que aterriza tarde + plata que entra a la vieja).** El chequeo de la parte 4 compara
contra una foto del saldo; si entre la cancelación y el intento siguiente entraba plata a la vieja (carga, regalo), un retiro tardío
quedaba tapado: se mudaba "lo que había", se borraba la memoria y el monto del retiro se perdía sin alerta. Tres piezas:

- **(i) Reintento YA.** En `migrateUser`, un libro `failed` con `wdFailAmount ≥ $1` NO espera el backoff largo (`_failedWaitMs`: 2 min
  → 1 h). Solo la espera corta `_wdFailWaitMs(attempts)` = 10 s por falla seguida, tope 1 min (para que una ráfaga de pedidos no
  dispare un intento por pedido). `_breakerOpen()` (3 fallas seguidas de API ⇒ 2 min sin arrancar mudanzas) corta igual, y un
  rechazo vuelve a `_failSoft` con su memoria. Sin memoria el backoff no cambió. Un retiro confirmado de todo el saldo hace rebotar
  al tardío.
- **(ii) Memoria al día.** Cada operación de plata de la fachada hacia la VIEJA que sale bien (`depositToUser`, `creditUserBalance`,
  `creditUserBalanceVerified`, `makeBonus` suman; `withdrawFromUser` resta) llama a `_memAdjust(route, ±monto, resultado)`:
  `updateOne({ userId, wdFailAmount: { $gte: 1 } }, { $inc: { wdFailBalance } }, { timestamps: false })`. Un resultado que no es
  `success:true` (rechazo o AMBIGUO) no ajusta. **Una operación de plata nueva hacia la vieja en la fachada tiene que llamarlo.**
  **Costo cero sin memorias:** bandera en memoria por instancia (`_memAny`: sí / no / no se sabe). La pone en "no" SOLO el sondeo del
  tick (`_memProbe`, una consulta por vuelta con el índice parcial `{ wdFailAmount: 1 }`); la pone en "sí" todo punto de la instancia
  que escribe o lee una memoria (`_memNote`: `_failSoft` por retiro rechazado, `resolveReview(false)`, cancelación del tick b0, y
  `migrateUser` al leer un libro con memoria). `_memMaybe()`: sin jugaygana.io conectada ⇒ no; "no" con sondeo de menos de 3 min ⇒
  no; cualquier otro caso (recién arrancada, sondeo fallido o viejo) ⇒ se hace la escritura (condicional: sin memoria no cambia
  nada). Una anotación hecha durante un sondeo en vuelo le gana al "no" del sondeo.
  *Caso límite entre instancias:* la instancia A escribe una memoria; la B se entera en su próximo tick (≤ ~1 min) o antes si ese
  usuario pasa por `migrateUser` en B (toda carga pasa). En esa ventana, un crédito a la vieja hecho por B que no pasa por
  `migrateUser` (reembolso, fueguito, bono) no ajusta. También quedan fuera: lo que el jugador gana / pierde en el casino viejo, una
  operación AMBIGUA que en realidad entró, y la plata movida por fuera de la app. Para eso está (iii).
- **(iii) Marca "saldo menor al esperado".** Al mudar con memoria, si `saldo < wdFailBalance − 1` sin llegar al umbral de revisión,
  la mudanza SIGUE pero el libro queda marcado en la misma escritura que borra la memoria: `wdGapOpen`, `wdGapAt`, `wdGapBalance`
  (encontrado), `wdGapExpected`, `wdGapAmount` (+ `wdGapAckBy/At`), y sale un aviso "🔎 … PARA MIRAR". Cuenta en
  `migrationAttention().wdGap` (y en `total`), sale en `migrationSuspects().memoryGaps` y en `listWdGaps()`; una persona la cierra con
  `ackWdGap` (no mueve plata). Rutas, solo admin general: `GET /api/admin/platform/migration/gaps` y
  `POST /api/admin/platform/migrations/:userId/gap-ack`. Panel: card "🔎 Mudanzas para mirar" en 🚚 Mudanza (`loadMudGaps` /
  `mudGapAck`). Índice parcial `{ wdGapOpen: 1 }`.

**Reembolsos — #129f (N2):** en los tres reclamos (diario / semanal / mensual) una EXCEPCIÓN de `plat.creditUserBalance` libera la
reserva `RefundClaim` solo si viene marcada `platformNotSent` (falló el ruteo, no salió nada). Cualquier otra ⇒ ambiguo: reserva
conservada + `verifyPending` + `_alertMoneyAmbiguous` (igual que el fueguito). El `jugaygana.creditUserBalance` de la vieja no tira
después de enviar (sus envíos van dentro de su propio try; solo tira antes: sesión / búsqueda del usuario), pero no se depende de eso.

**Paso e — cursor (#129f, N3):** al pasar de página el cursor retrocede 1 ms (`$gt: último − 1`) salvo que toda la página tenga la
misma marca de tiempo: los candados con el mismo milisegundo que el último de la página ya no se saltean una vuelta.

**Pasos del tick (`migrationTick`, cada 60 s; corre siempre que jugaygana.io esté conectada, con cualquier modo) tras el #129e:**
- **b0 (revisión con ventana `reviewAutoUntil`):** la cancelación sola por "saldo intacto" exige **DOS lecturas intactas separadas
  por `REVIEW_INTACT_GAP_MS` (5 min)**: la primera se anota en `PlatformMigration.reviewIntactAt` (escritura condicional); una lectura
  no intacta la borra; la segunda cancela a `failed` / `check` **con la memoria** y suelta con ficha. El resto de la ventana y el pase
  a una persona (`_reviewToHuman`) no cambiaron; ningún tiempo se acortó.
- **c4 (nuevo):** residuo en `residualPhase:'claiming'` con `residualAt` de más de `LOCK_STALE_MS` (10 min) ⇒ se libera con su ficha
  (en `claiming` todavía no se movió nada). Tope 10 por pasada.
- **e (nuevo, candados SIN DUEÑO):** `User.find({ platformMigrating:true, platformMigratingAt < ahora − 10 min })` (índice parcial
  `{ platformMigratingAt: 1 }` con `partialFilterExpression { platformMigrating: true }`: solo contiene a los usuarios con candado),
  ordenado, tope `ZOMBIE_SCAN` (20) por pasada con un cursor en memoria (`_zombieAfter`) para que los que sí tienen dueño no tapen a
  los de atrás. Suelta **con la ficha leída** solo si: no hay libro · libro `failed` / `held` en `check` · `review` ya pasada a una
  persona (`reviewAutoUntil == null`) · `done` de un `partner`. Nunca toca `running`, `deposit_pending`, `review` con ventana ni una
  fase de tránsito.
- **`resolveReview(userId, { withdrawn:false })`:** lee el saldo actual de la vieja; si ya bajó el monto del retiro
  (`≤ oldBalance − amount + 1`) responde `code:'BALANCE_DROPPED'` (la ruta: 409 con los números; el panel pide confirmación y reenvía
  `confirmDropped:true`). Al aceptar deja la memoria con el saldo de ESE momento.
- **`retryResidualDeposit(userId, amount, reference)`:** valida contra el libro — `done`, reference exactamente
  `vip-mig-<userId>-r<N>` con `2 ≤ N ≤ round + 1`, y si es la reference anotada (`residualRef`) el monto tiene que ser `residualAmount`.
- **Texto de la revisión por memoria (`WDFAIL_WARN`):** avisa que el saldo también pudo bajar porque el cliente jugó o retiró, y que
  hay que mirar el historial de la vieja antes de responder "sí se hizo"; se repite en el aviso al pasar a una persona.
- **Límites conocidos de la verificación por saldo** (no hay otra fuente en la JUGAYGANA vieja): (a) un crédito por EXACTAMENTE el
  monto retirado entre el retiro dudoso y la lectura hace ver el saldo "intacto"; (b) una carga del cliente en la vieja entre un retiro
  cancelado que aterriza tarde y su entrada siguiente puede tapar la baja. En los dos casos decide una persona si llega a revisión; si no
  llega, no hay alerta.

**Fueguito (premio en plata):** `FireStreak.pendingCashRewardId` (id del premio, guardado antes de llamar a la plataforma) ⇒ reference
`vip-fire-<id>`. `ambiguous` ⇒ el premio pasa a `FireStreak.cashRewardHolds` (`{ id, ref, amount, day, desc, date, platform, at, error,
retryAt }`: `date` = día argentino del premio, `error` = lo que contestó la plataforma, `platform` = `'partner'` | `'jugaygana'` |
`'unknown'`, `retryAt` = reclamo del reintento en curso), alerta
`_alertMoneyAmbiguous` con la plataforma y 409 `held:true`; nunca vuelve solo a "pendiente". Reintento (`_fireRetryHeldReward`): solo
en jugaygana.io y con la MISMA reference (`duplicate` = pagado). Fallo limpio o `code:'migrating'` ⇒ vuelve a pendiente con el mismo id.
El bono manual (`/api/admin/bonus`) quedó como estaba.

**Fueguito — #129e (F1–F4):**
- **Excepción al acreditar (F1):** `plat.makeBonus` puede TIRAR. La fachada marca `e.platformNotSent = true` cuando el error es del
  RUTEO (`_routeStrict`: lectura del usuario en la base, antes de llamar a ninguna plataforma) ⇒ el premio se **restaura** como
  pendiente con el mismo id. Cualquier otra excepción se trata como envío posible ⇒ **frenado** + `_alertMoneyAmbiguous`. Antes: 500 y
  el premio perdido.
- **Reintento del frenado (`_fireRetryHeldReward`, F3):** reclamo atómico por elemento (`cashRewardHolds.$.retryAt`, vale
  `FIRE_HOLD_RETRY_LOCK_MS` = 2 min): dos pedidos a la vez ⇒ una sola llamada. Recorre hasta 3 frenados de jugaygana.io (uno trabado no
  tapa al siguiente). **Rechazo definitivo** de jugaygana.io (ni ambiguo ni `migrating`) ⇒ vuelve a pendiente con el mismo id y la
  fecha de hoy. Un premio NUEVO pendiente se reclama aunque haya un frenado viejo. Los frenados de la JUGAYGANA vieja no se reintentan
  solos (ahí la reference no deduplica).
- **Salida a mano (F2), SOLO admin general** (`_platAdminOnly`), bloque `// ===== #129e FUEGUITO — premios FRENADOS` …
  `// ===== fin #129e FUEGUITO frenados =====` de `server.js`: `GET /api/admin/fire/holds` (lista) y
  `POST /api/admin/fire/holds/resolve` `{ userId, holdId, entered }`. **"Ya entró"** ⇒ saca el frenado, suma `totalClaimed` y crea la
  `Transaction` `fire_reward` (`metadata.fireHoldResolved:'entered'`, `fireRef`, `resolvedBy`) sin llamar a la plataforma. **"No
  entró"** ⇒ vuelve a pendiente con el mismo id (409 `HAS_PENDING` si el cliente ya tiene otro pendiente). Esperas antes de aceptar
  "no entró" (409 `SENDING_FRESH`): en jugaygana.io solo que no haya un reintento en curso (2 min) — es seguro porque el reclamo
  siguiente manda la MISMA reference y, si en realidad había entrado, contesta `duplicate`; en la vieja (o `unknown`) 20 min desde el
  envío (`FIRE_HOLD_FRESH_MS`), porque ahí nada deduplica: **no acortarla**.
- **Panel:** card "🔥 Premios de fueguito frenados" en 🚚 Mudanza (`loadFireHolds` / `fireHoldAct`); cuentan en el contador de
  atención del ítem (`_fireHoldsIntoAttention` → `fireHolds`). Índice parcial `{ 'cashRewardHolds.id': 1 }` en `FireStreak`.
- **F4:** al quedar frenado se limpia `pendingCashRewardId` (el id vive en el frenado).

**Sorteos — matiz de B7 (#129e):** quien se muda DESPUÉS del cierre y ya tenía su lectura final de la vieja no necesita otra; si no la
tenía, la espera "3 h desde la mudanza" tiene tope total a `2 × SORTEO_FINAL_AFTER_H` (6 h) del cierre.

**Otros (#129d):** `sync-jugaygana` rechaza `partner` / mudándose (400) · bono general: `_generalBonusPartnerAdjust` al acreditar si la
carga mudó al usuario, y rastro `metadata.generalBonus` en la carga (`_generalBonusTrace`) · carga por banco: references de bonos
automáticos por transferencia (`chargeKey || movementId`) · carga manual: `_autoBonusAmbiguous` corta la cascada · sorteos: `oldFinal`
de un mudado no antes de 3 h desde `platformMigratedAt` · panel: botones de la tabla Mudanza por `data-*` + `mudAct`, avisos de mudanza
en un solo cartel.

**Pendientes de decisión del owner sumados en el #129d (no se tocaron):** B3 (error de Mongo al rutear ⇒ excepción / "ambiguo"), B4
(alta en jugaygana.io con respuesta perdida ⇒ `USERNAME_TAKEN` + jugador huérfano, sin plata), `verifyPending` de reembolsos sin
pantalla; y siguen los de §14.9 (login que importa con clave fija, registro público que vincula).

---

## 15. CBU por DNI (#130, réplica del #242 de AUTOREEMBOLSOSjygactivo) — APAGADO de fábrica

A los clientes cuyo DNI cae en un rango se les muestra un **CBU especial** (cuenta sin carga automática); al resto, el de siempre.
En el código se conservan las marcas `#242` de la fuente.

- **Dónde (#131, réplica #245; pedido del owner: "todo lo de BANCO / CBU se activa desde Bancos — Configuración"):** la llave y la
  tarjeta 🪪 viven en 🏛️ Bancos — Configuración (bloque "🔌 Funciones de banco", `loadBankFeatures` / `saveBankFeatures`, debajo de
  "💳 Datos de pago"; `loadBanksConfigSection` llama a `loadBankFeatures`, que después pide `loadDniCbuCard`), NO en COMANDOS. Misma
  llave `Config['features']` y misma ruta `/api/admin/features` (el GET devuelve `bankKeys` = `featureFlags.BANK_KEYS` = `['dniCbu', 'sharedLedger']`;
  el bloque manda SOLO las llaves que el admin cambió respecto de lo dibujado y redibuja con la respuesta del POST, sin releer; el
  server mezcla). COMANDOS → 🧩 Funciones las filtra con `bankKeys` (lista y "Prendidas") y ya no pide la tarjeta. Una llave NUEVA de
  banco se suma a `BANK_KEYS`.
- **Llaves:** `featureFlags.dniCbu` + `Config['dniCbu']` (`enabled, desde, hasta, cbu, alias, titular, banco, ownDocs`). `dniCbu.normalizeConfig`
  solo da `active:true` con todo completo y válido. `_dniCbuActive()` devuelve la config activa o `null`.
- **Varias cuentas especiales con tope y rotación (#132, réplica #244):** `Config['dniCbu'].accounts[]` (hasta 3, clave fija por fila `s1`–`s3`,
  `limitDay` / `limitMonth` en pesos o null, `paused`) + `onAllFull` (`normal` = todas llenas ⇒ el CBU de todos; `restart` = otra
  vuelta: tope DIARIO × vuelta, el MENSUAL es duro). Forma vieja de una cuenta ⇒ `s1` (el valor nuevo repite arriba la 1ª sin pausar).
  `dniCbu.pickAccount(cfg, usage)` elige SIN estado la primera sin pausar que no llegó al tope; `_cbuForUser` la muestra (devuelve
  además `acctKey`; `why:'full'` si todas llenas con `normal`) y la anota en `User.cbuShownKey` / `cbuShownCbu` / `cbuShownAt` (sin
  esperar, condicional). Lo cargado: `_dniCbuDepositAcct(user, origin, movementId)` (en `/api/admin/deposit`, antes del
  `Transaction.create`, nunca frena la carga) marca `metadata.dniCbuAcct` + `dniCbuCbu` según el comprobante especial reciente (24 h,
  `Comprobante.dniCbuAcct` / `dniCbuCbu`) o la cuenta mostrada, SIEMPRE por CBU (las filas se pueden reordenar). **Adaptación de este
  repo:** la carga manual no tiene selector de origen ni vínculo con un movimiento del banco ⇒ se llama con `(user, null, null)` (las
  reglas puras siguen excluyendo origen `hgcash` / `movementId` por si se replican). Después del create, `_dniCbuUsageTouch()`.
  `_dniCbuUsage` agrega hoy / mes argentino (`dniCbu.artBounds`) las marcadas sin `metadata.movementId` (índice parcial
  `dniCbuAcct_ts`); `usageForCfg` las asigna a cada cuenta por su CBU. Memoria 20 s (con generación), 5 s sin reintentar tras un
  fallo; sin lectura ⇒ la primera cuenta. La tarjeta (`_dniCbuPanelState`) devuelve `usage` + `inUse` (cuál está EN USO, vuelta,
  todas llenas) y el cartel del chat (`_dniCbuUserCard.shown`) la última cuenta mostrada. Despliegue por tandas: no tocar la tarjeta
  mientras convivan instancias viejas (una vieja guardaría la forma de una sola cuenta).
- **Archivos:** `src/services/dniCbu.js` (reglas puras, idéntico a la fuente), bloque `// ===== #242 CBU POR DNI` de `server.js`, bloque
  `#242` de `admin.js`.
- **Decisión:** `_cbuForUser(userId)` → `{ cbu, special, why }`. Sin función activa devuelve `getConfig('cbu')` sin leer al usuario. Con
  función: `dniCbu.decide(user, cfg)` — `cbuMode:'special'` ⇒ especial; `'normal'` ⇒ el de todos; si no, DNI con fuente conocida dentro de
  `[desde, hasta]` (comparación numérica) ⇒ especial. Solo `role:'user'`. Cualquier error ⇒ el de todos.
- **Salidas que pasan por la función (las 4 que tiene este repo):** `GET /api/config/cbu`, `POST /api/cbu/request`,
  `POST /api/messages/welcome`, `POST /api/admin/send-cbu`. Los lectores de `Config['cbu']` que quedan son del panel / bancos / sorteos.
- **Modelo `User` (todos `select:false`, sin default):** `dni, dniSource ('manual'|'bank'|'comprobante'), dniAt, dniRef (mov:<id> / comp:<id> /
  admin:<user>)`, `dniPrev*`, `dniOther*` + `dniOtherCount`, `dniSharedSeen`, `cbuMode, cbuModeBy, cbuModeAt`. Quien los necesite los
  pide con `+campo`. Índices parciales `dni_exists_1` / `cbuMode_exists_1` (`$exists:true`).
- **Lo NUESTRO (`_dniCbuOwn`)**: documentos (`ownDocs` + CUIT de cuentas Finpro + `_dniCbuOwnAuto`: `toCUIT` de entrantes y `fromCUIT` de
  salientes de los últimos 120 días, memoria 15 min, `maxTimeMS`), nombres de titulares y CBU/alias (el de todos, cuentas con API, TODAS las especiales — pausadas incluidas, #244).
- **Aprender el DNI** (todo termina en `_dniCbuApply`: `dniCbu.planApply` + escritura condicional + chequeo cruzado):
  - **Banco** — `_dniCbuLearnFromMovement(movementId, userId)`, un solo enganche: `hgcashAutoCarga`, justo después de marcar
    `auto_charged`. **Adaptación de este repo:** no hay `BankMovement.chargeSource`; el movimiento pasa por `_dniCbuLinkView(m)`, que le
    agrega `chargeSource:'auto'` solo si es `auto_charged` + `matchedComprobanteId` (lo que escribe la carga automática, y nadie más). Un
    `chargeSource` propio del movimiento manda. Después valen las reglas de `dniCbu.docFromMovement` (entrante, vinculado a ese usuario;
    hgcash `fromCUIT`; Finpro clave de `FP_ORIGIN_KEYS` / marca `fromCUITSource` / consulta a Coelsa).
  - **Comprobante** — `_dniCbuLearnFromComprobante`, reglas en `dniCbu.docFromComprobante(r, own)`; exige `own.autoOk`.
- **Sin la lista automática no se aprende (#242c / #242d):** `_dniCbuOwn` devuelve `autoOk` (= `_dniCbuOwnAuto` pudo leer el banco
  al menos una vez en esta instancia; lista vacía también vale) y `autoFailSince`. Con `autoOk:false` ni
  `_dniCbuLearnFromComprobante` ni `_dniCbuLearnFromMovement` aprenden (`skip:'own_unknown'`), la recorrida contesta 503
  `OWN_UNKNOWN` antes de buscar la tanda y sin avanzar, y la tarjeta lo avisa. Un fallo se reintenta al minuto y conserva lo leído
  antes; `failSince` guarda el primer fallo de la racha y pasada 1 hora (`DNI_CBU_OWN_STALE_MS`) la tarjeta avisa que se sigue
  usando la última lista (`autoOk` no cambia). La lectura en curso es UNA por instancia (`_dniCbuOwnAutoBusy` →
  `_dniCbuOwnAutoRead`, que no puede rechazar: todo dentro de su `try`, agregaciones con `maxTimeMS: 8000`, conexión con
  `socketTimeoutMS: 45000`).
  **Recuperación:** lo salteado del BANCO vuelve con la recorrida (camina `BankMovement`); lo salteado de un COMPROBANTE no lo
  recupera nadie (ese cliente sigue con el CBU de todos; DNI a mano si hace falta).
  **Límite conocido:** `autoOk` / `failSince` y sus avisos son de la instancia que atiende la tarjeta, no de todas.
- **IA de comprobantes (adaptación):** `analyzeComprobante(content, { payerDoc:true })` manda `USER_TEXT_DOCS` (UN pedido coherente armado
  por `_buildDocsText(PROMPT)`: las dos viñetas ANTES de "Respondé ÚNICAMENTE…" y la lista final con todas las claves); devuelve
  `payerDocs` aparte (solo del primer nivel de un objeto plano) y `rawText` armado por LISTA BLANCA (`_safeRawText`: las 11 claves
  de siempre con valores escalares; `null` si es lista, viene envuelto / sin `es_comprobante` o trae algo anidado; nunca el texto
  crudo). Sin `payerDoc`, el pedido y el `rawText` de siempre (byte a byte). **Trampas (#130b):** quien cambie
  `PROMPT` tiene que conservar las dos anclas (`_DOCS_ANCHOR_ASK` / `_DOCS_ANCHOR_END`) o el pedido con documentos se degrada al
  de siempre (aviso en el log, sin DNI por comprobante); y con documentos pedidos, si `parseJsonLoose` falla se rescata el primer
  objeto balanceado QUE TRAIGA `es_comprobante` (`_firstJsonObject`; si ninguno la trae no hay rescate) — pedir documentos nunca puede dejar en error un comprobante que apagado se leía. No
  extender ese rescate al camino apagado ni tocar `parseJsonLoose`. Una clave nueva del pedido que se quiera guardar se suma a
  `_RAW_KEYS`; no volver a guardar "todo lo parseado menos los documentos".
- **Comprobantes — orden en `analyzeComprobanteFromMessage`:** `_dniCbuComprobanteDest` (solo configuración) → `Comprobante.create`
  (con `special_cbu` si va a la especial) → `_dniCbuAfterComprobante(...)` SIN await (notas + DNI) → matcheo del banco (salvo especial).
- **Finpro — marca:** `_finproIngestIncoming` guarda `fromCUITSource` si el aviso trae `fromCuitSource:'coelsa'` (solo lo pone el webhook
  tras `lookupPayerCached`, con la llave prendida). Un aviso posterior que cambia `fromCUIT` pone su marca o la quita en la misma escritura.
- **Rutas (`/api/admin/dni-cbu/*`, 404 `FEATURE_OFF` con la llave apagada):** `GET|POST config` (admin), `GET user/:userId` (admin, depositor,
  withdrawer), `POST user/:userId/mode` (admin, depositor), `POST user/:userId/dni` (admin), `POST backfill` (admin).
- **Notas internas del chat:** las reciben todos los roles del panel (incluida `comunidad`) ⇒ no llevan el DNI, ni enmascarado.

**Trampas:**
- Todo lugar NUEVO que muestre o valide el CBU frente al cliente pasa por `_cbuForUser`; no leer `Config['cbu']` directo.
- No guardar nunca un CUIT/CUIL en `User.dni`, ni sacar el DNI de texto libre: siempre `dniFromIdDoc` sobre un campo de ORIGEN.
- **Si se replica la bandeja del banco o cualquier camino nuevo que escriba `auto_charged` o `matchedComprobanteId` a mano**, ese camino
  tiene que dejar su `chargeSource` (distinto de `'auto'`) o no pasar por `auto_charged`: hoy `_dniCbuLinkView` confía en que
  `auto_charged` + comprobante = carga automática del comprobante de ESE cliente.
- No ampliar `LINK_SOURCES` / `LINK_STATES` ni aflojar "destino nuestro leído" del comprobante sin que el owner lo pida.
- Toda fuente NUEVA de DNI automático mira `own.autoOk` antes de aprender (y devuelve `skip:'own_unknown'`); no dar por leída una lectura fallida.
- El distintivo de Usuarios (`cbuSpecial`) lo pone SOLO `_dniCbuDecorateUsers(req, users)` con el `req` de quien pide (lista de
  roles PERMITIDOS, `dniCbu.canView`): nada fuera del bloque escribe `cbuSpecial`.
- Un documento de Finpro sin marca o sin clave inequívoca no se usa.
- No poner `await` a `_dniCbuAfterComprobante` / `_dniCbuLearnFromMovement` en los flujos de carga.
- No sumar el CBU especial a `Config['cbu']`, la rotación ni las cuentas de un banco: dejaría de ser "sin carga automática".
- #244: un flujo NUEVO de carga manual que pueda recibir plata de una cuenta especial tiene que marcar la Transaction con
  `_dniCbuDepositAcct` (si no, esa plata no cuenta para el tope y la rotación se queda corta). La marca solo sirve SIN
  `metadata.movementId`. La clave de cuenta es la fila del panel: no reordenar las filas en el código.
- `special_cbu` es un valor nuevo de `Comprobante.bankMatchStatus`: quien liste comprobantes "sin matchear" tiene que saber que existe.
- El DNI no va en claro a logs, notas, webhooks, exports ni respuestas a la app. Nunca escribir `dni: null` (usar `$unset`).
- Test: `node scripts/test-dni-cbu.js` (con control de mutación).

## 16. Registro compartido entre apps (#137, réplica del #251 de AUTOREEMBOLSOSjygactivo) — APAGADO de fábrica

**👥 Lista de repetidos (solo lectura):** `sharedLedger.event()` copia a `repeats` (TTL 180 días) los avisos de `REPEAT_KINDS`; `repeats()` los junta con
`events` y `groupRepeats` une cuentas por comprobante. Ruta `GET /api/admin/shared-ledger/repeats`. No bloquea ni marca a nadie.

`src/services/sharedLedger.js` (acceso a la base común; ninguna función tira, contesta `{unavailable}`; **copia byte a byte del origen: es
el protocolo entre apps, no tocarlo acá solo**) + bloque `// ===== #251 REGISTRO COMPARTIDO` … `fin` de `server.js`. Segunda conexión de
mongoose, perezosa, `BANK_SHARED_URI`. Llave `sharedLedger` + `Config['sharedLedger'].mode` (`warn` | `block`).

- **Colecciones:** `transfers` (`_id` = clave; `app`, `state` `claimed` → `charged`, `token`; TTL 180 d), `receipts`, `unlinked` (cargas a
  mano sin transferencia, 3 d), `people` (hash de titular → apps), `apps` (latido), `events`. Titulares, CUIT y CBU van como sha256.
- **Claves:** `c:<COELSA>` y `m:<banco>:<movementId>` (hgcash: id del aviso; Finpro: `fp:…`). Se reclaman todas o ninguna.
- **Reclamo:** `_sharedClaim` justo antes de `plat.depositToUser`, en `hgcashAutoCarga` y en `POST /api/admin/deposit`. `_sharedRelease` solo
  si la carga seguro no salió: falló antes, `platformNotSent` o rechazo seguro (no si trae `notConfirmed`, marca de
  `jugaygana.depositToUser` para HTML / corte / respuesta vacía). Lo dudoso queda tomado y la otra app lo manda a revisión.
- **Frenada (automática):** ya cargada en otra app ⇒ `duplicate` + `sharedTakenBy`; tomada sin terminar o base caída ⇒ `needs_review`; se
  suelta el `HgcashCharge`. Acá no hay bandeja con asignación: se resuelve con una carga a mano a ese cliente por el mismo monto.
- **Manual:** `_hgManualCandidate` (la búsqueda de `hgcashConsumeOnManualDeposit`, en solo lectura) dice qué transferencia reclamar; si la
  tiene otra app, 409 `SHARED_TAKEN` y el cajero puede confirmar (`sharedForce`): carga y esa transferencia NO se consume. Sin transferencia
  y en `block` se miran los comprobantes del cliente (COELSA, o titular + monto en 24 h). Base caída ⇒ carga con nota.
- **`_sharedSyncTick` (1 min):** anota lo cargado acá en los últimos 3 días (`BankMovement.sharedSync`: `ok` | `conflict` = POSIBLE CARGA DOBLE),
  marca lo pendiente que cargó otra app (`sharedTakenBy`; en `block` pasa a `duplicate`, salvo una carga propia en duda) y lee el historial de
  titulares (`Config['sharedledgerpeople']`, se reinicia al prender la llave).
- **Modo:** `_sharedMode` lee la llave y el modo directo de Config, sin la memoria de `featureFlags`; si la base falla vale el último conocido.
- **#137b.** Rechazo seguro = `_sharedSureNotIn`. La manual suelta por `_sharedReleaseManual` (solo si la transferencia sigue como se la vio:
  acá no se reserva antes, la pudo tomar la automática). Al forzar se reclama la siguiente igual (`excludeIds`). `shadow_matched` (24 h)
  cuenta SOLO con el registro prendido. `_sharedNoteUnlinked` anota `c:<COELSA>` con un único comprobante y sin forzar. `_sharedOwnDoubt`
  (`chargeAttempts > 0` o texto AMBIGUO / SIN CONFIRMAR): no se cierra sola, avisa una vez (`_sharedDoubtNote`) y se cierra al forzar.
- **Panel:** tarjeta 🔗 en 🏛️ Bancos — Configuración; en Movimientos hgcash, "ya cargada en …" y "🔓 Soltar" (más de 30 min, nunca algo cargado).
