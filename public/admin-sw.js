
/**
 * Service Worker para Admin Panel - Sala de Juegos
 * Maneja notificaciones push y caché de la app
 *
 * IMPORTANTE: Incrementar CACHE_VERSION en cada deploy para forzar
 * la invalidación del caché en dispositivos con la app instalada.
 */

// ============================================
// FIREBASE CLOUD MESSAGING — handler de background del panel admin.
// Sin esto, los push al admin con la app cerrada no se mostraban (este SW
// no importaba el SDK y no había handler de background).
// ============================================
try {
    importScripts('/lib/firebase/9.1.2/firebase-app-compat.js');
    importScripts('/lib/firebase/9.1.2/firebase-messaging-compat.js');
} catch (localImportErr) {
    console.warn('[SW-Admin] Firebase SDK local no disponible, cayendo a gstatic:', localImportErr && localImportErr.message);
    importScripts('https://www.gstatic.com/firebasejs/9.1.2/firebase-app-compat.js');
    importScripts('https://www.gstatic.com/firebasejs/9.1.2/firebase-messaging-compat.js');
}

const firebaseConfig = {
    apiKey: "AIzaSyAjZuVIxNY-SrnihkyNVupZ8AhXX6qxAxY",
    authDomain: "saladejuegos-673fa.firebaseapp.com",
    projectId: "saladejuegos-673fa",
    storageBucket: "saladejuegos-673fa.firebasestorage.app",
    messagingSenderId: "553123191180",
    appId: "1:553123191180:web:277eb460ef78dab8525ea9",
    measurementId: "G-3ZJRT0NCTE"
};
firebase.initializeApp(firebaseConfig);
const messaging = firebase.messaging();

// Bump this version with every deploy so the admin PWA always loads fresh code.
const CACHE_VERSION = 'v70'; // v70: 👥 quiénes usan el mismo comprobante en varias apps · v69: 'Soltar' dice bien si ya estaba libre o si la otra app la cargó (#137b) · v68: 🔗 Registro compartido entre apps en 🏛️ Bancos — Configuración, estado y 'Soltar' en los movimientos del banco (#137, réplica #251) · v67: 🪪 CBU por DNI — hasta 3 cuentas especiales con tope diario / mensual y rotación (#132, réplica #244) · v66: 🔌 CBU por DNI se prende en 🏛️ Bancos — Configuración (tarjeta 🪪 movida de COMANDOS) (#131, réplica #245) · v65: 🪪 CBU por DNI #242d (la recorrida cortada muestra el motivo) · v64: 🪪 CBU por DNI — tarjeta en COMANDOS (solo admin general), cartel 🏦 CBU ESPECIAL en el chat y distintivo en Usuarios; apagado de fábrica (#130, réplica del #242) // v63: el botón Bonus avisa si el cliente tiene un bonus de una carga sin confirmar y pide confirmación para darlo igual (#129m) // v62: toast de la carga cuando el bonus quedó sin confirmar o sigue confirmándose (ya no dice 'reintentá') (#129l) // v61: Datos IA — los días del panel en hora argentina (129i) // v60: 🔎 Mudanzas para mirar (saldo menor al esperado) en 🚚 Mudanza, con 'Ya lo miré', y cuentan en el contador (#129f) // v59: 🔥 premios de fueguito frenados en 🚚 Mudanza (lista + 'Ya entró' / 'No entró', cuentan en el contador) y confirmación extra al responder 'NO se hizo' con el saldo ya bajado (#129e) // v58: avisos de mudanza en UN solo cartel (contador + último texto) que no tapa las tablas, y botones de la tabla Mudanza sin el usuario dentro del onclick (#129d) // v57: contador de mudanzas que necesitan acción en el ítem 🚚 Mudanza y avisos de la mudanza enteros y fijos, solo para el admin general (#129c) // v56: Bono general con rollover propio (solo jugaygana.io) y Sorteos con avisos de plataforma (dónde verificar un premio frenado, rollover de los premios) (#129b) // v55: 🚚 Mudanza a jugaygana.io (sección solo admin general), recuadro MUDADO / MUDÁNDOSE en el chat y en Usuarios, 🔒 Rollover de regalos y bonos en COMANDOS y tarjetas 'Regalos como Carga' / 'Bonos unificados' en Transacciones (#129, réplica #197–#206 y #222 de AUTOREEMBOLSOSjygactivo) // v54: Sorteos — premio 'ENTRÓ — falta anotarlo' (sin 'No entró'), refresco del recálculo con el diagnóstico liviano y sólo dentro de la sección (#128c) // v53: Sorteos — 'Recalcular' en segundo plano con avance, anotados sin lectura final y confirmación al publicar la huella a mano, requisito Comunidad, 'No entró' recién a los 20 min (#128b) // v52: sección 🏆 Sorteos (config, ranking, tickets, sorteo verificable, 💸 Acreditar con bloqueo 'Ya entró / No entró') + botón 'Explicación del sorteo' en el chat (#128) · // v51: correcciones del #127 (toast de la carga con el bono general REAL, card del bono general en solo lectura para roles que no son admin general) (#127b) // v50: 🎉 Bono general de carga en COMANDOS (#127, réplica #267/#268/#270 de BUFFALOGIROX) // v49: correcciones de la auditoría del #126 (aviso 'SALIÓ POR', cuentas sin webhook marcadas, moneda y estado en el selector de cuenta) (#126c, réplica #223c de AUTOREEMBOLSOSjygactivo) // v48: 💸 ¿De qué CUENTA salen los retiros? (en uso / fija / la de más saldo), saldos por cuenta y '🏦 Elegir cuenta' en cada retiro (#126, réplica #223 de AUTOREEMBOLSOSjygactivo) // v47: anti pago doble entre cuentas/bancos, cartel de pago con banco y cuenta, sacar una cuenta de la rotación y cartel del retiro con VERIFICANDO / EN PROCESO / FALLADO (#125, réplica #219–#221 de AUTOREEMBOLSOSjygactivo) // v45: Finpro (segundo banco con API, hasta 3 cuentas), 🏦 Bancos automáticos, rotación automática de cuentas, barra única de cuentas y botones del retiro (Pagar / Pagar con otro banco / Ya lo pagué por fuera) (#123, réplica #202–#216 de AUTOREEMBOLSOSjygactivo) // v44: sección propia 🏛️ Bancos — Configuración debajo de COMANDOS con todo lo de bancos (#122, réplica #224 de CARGASGIROXactivo) // v43: hasta 3 cuentas hgcash con cuenta ACTIVA rotable con un botón, cargas automáticas por todas/solo la en uso y pausa por cuenta (#121, réplica #223/#223b de CARGASGIROXactivo) // v41: 🧭 Centro de avisos + 📏 Revisión semanal + 🤖 Piloto automático en Cronograma (#118) // v40: 📽️ Historias + 📖 Cronograma historias (#117) // v39: 🚨 Alertas de estafa + 🧠 Datos IA 🔒 (#116) // v38: COMANDOS → Funciones (réplica PICA ROJA) + Registro de clientes; menú del sistema anterior al fondo (#115) // v37: ruleta diaria v2 — premios configurables, % EXTRA, reiniciar por usuario (#113) // v36: link de acceso de un solo uso 🔗 (alta + Usuarios + publicista) (#112) // v35: programar desde 'Redactar notificación' + calendario con TODAS las notificaciones (avisos push, lotes a mano, plantillas automáticas) (#191) // v34: 📅 Cronograma: campañas programadas, calendario mensual, tandas, rangos de días/fechas y comparativo semanal (réplica #190 de AUTOREEMBOLSOSjygactivo) // v33: tope propio por lote (% completo hasta $X + Y% del resto) (réplica #189 de AUTOREEMBOLSOSjygactivo) // v32: cards Bonos automáticos hgcash, Rangos con % por tipo y Soporte del login en COMANDOS (#108) // v31: el secreto hgcash de AWS ya no se acepta si hay uno en el panel (#107). v30: credenciales hgcash y reenvío desde el panel (v29: referidos; v28: fichas por tiempo se reclaman; v27: lotes con regalo; v26: % diario por rango en la card de reembolsos; v25: mensajes internos en verde)
const CACHE_NAME = 'admin-sala-' + CACHE_VERSION;

// Only pre-cache stable assets (icons rarely change).
const PRECACHE_URLS = [
    '/icons/icon-192x192.png',
    '/icons/icon-512x512.png'
];

// Main admin files that must always be fetched fresh from the network after a
// redeploy so admins never run stale admin.js code.
function isNetworkFirst(url) {
    return (
        url.includes('/adminprivado2026/') ||
        url.includes('admin.js') ||
        url.includes('admin.css') ||
        url.includes('manifest.json')
    );
}

// Verifica si una URL pertenece a Cloudflare u otros dominios de seguridad
// que NUNCA deben pasar por el caché del SW.
function isCloudflareOrSecurityUrl(url) {
    try {
        const parsed = new URL(url);
        return (
            parsed.hostname === 'challenges.cloudflare.com' ||
            parsed.hostname.endsWith('.cloudflare.com') ||
            parsed.pathname.startsWith('/cdn-cgi/')
        );
    } catch (e) {
        return false;
    }
}

// Instalación del Service Worker
self.addEventListener('install', (event) => {
    console.log('[SW-Admin] Instalando Service Worker', CACHE_VERSION);
    
    event.waitUntil(
        caches.open(CACHE_NAME)
            .then((cache) => {
                console.log('[SW-Admin] Pre-cacheando recursos estables');
                return cache.addAll(PRECACHE_URLS);
            })
            .catch((err) => {
                console.log('[SW-Admin] Error al pre-cachear:', err);
            })
    );
    
    self.skipWaiting();
});

// Activación del Service Worker
self.addEventListener('activate', (event) => {
    console.log('[SW-Admin] Service Worker activado', CACHE_VERSION);
    
    event.waitUntil(
        caches.keys().then((cacheNames) => {
            return Promise.all(
                cacheNames.map((cacheName) => {
                    if (cacheName !== CACHE_NAME) {
                        console.log('[SW-Admin] Eliminando cache antiguo:', cacheName);
                        return caches.delete(cacheName);
                    }
                })
            );
        })
    );
    
    self.clients.claim();
});

// Interceptar fetch requests
self.addEventListener('fetch', (event) => {
    if (event.request.method !== 'GET') {
        return;
    }

    const url = event.request.url;

    // CLOUDFLARE FIX: nunca interceptar navigation requests.
    // Igual que en firebase-messaging-sw.js: si el SW intercepta una
    // navegación y Cloudflare redirige a challenges.cloudflare.com,
    // el challenge falla porque la respuesta se sirve en el contexto URL
    // incorrecto. Dejando pasar las navegaciones, el challenge se resuelve
    // correctamente y la pantalla de "red incompatible" desaparece.
    if (event.request.mode === 'navigate') {
        console.log('[SW-Admin] Navigation request - pasando al navegador nativo:', url);
        return;
    }

    // Excluir URLs de Cloudflare y seguridad.
    if (isCloudflareOrSecurityUrl(url)) {
        console.log('[SW-Admin] URL de seguridad excluida del caché:', url);
        return;
    }

    if (url.includes('/api/') || 
        url.includes('/socket.io/')) {
        return;
    }

    if (isNetworkFirst(url)) {
        // Network-first con `cache: 'no-store'`: ignora el caché HTTP del
        // navegador para que admin.js / index.html / admin.css siempre lleguen
        // frescos del servidor tras un deploy (el caché del SW queda solo como
        // respaldo offline).
        event.respondWith(
            fetch(event.request, { cache: 'no-store' })
                .then((response) => {
                    if (response && response.status === 200 && response.type === 'basic') {
                        // Only cache same-origin ('basic') responses.
                        // Opaque cross-origin responses are excluded intentionally
                        // to avoid caching errors or security issues.
                        const responseToCache = response.clone();
                        caches.open(CACHE_NAME).then((cache) => {
                            cache.put(event.request, responseToCache);
                        });
                    }
                    return response;
                })
                .catch(() => {
                    console.log('[SW-Admin] Red no disponible, buscando en caché:', url);
                    return caches.match(event.request);
                })
        );
    } else {
        // Cache-first for icons and other stable assets.
        event.respondWith(
            caches.match(event.request)
                .then((response) => {
                    if (response) {
                        return response;
                    }
                    return fetch(event.request)
                        .then((networkResponse) => {
                            if (!networkResponse || networkResponse.status !== 200 || networkResponse.type !== 'basic') {
                                return networkResponse;
                            }
                            const responseToCache = networkResponse.clone();
                            caches.open(CACHE_NAME)
                                .then((cache) => {
                                    cache.put(event.request, responseToCache);
                                });
                            return networkResponse;
                        });
                })
                .catch(() => undefined)
        );
    }
});

// Notificaciones en background del panel admin (FCM SDK). Cuando el admin
// tiene la app cerrada, FCM entrega el mensaje acá y se muestra la notif.
messaging.onBackgroundMessage((payload) => {
    console.log('[SW-Admin] Notificación en background:', payload);
    const notif = (payload && payload.notification) || {};
    const webNotif = (payload && payload.webpush && payload.webpush.notification) || {};
    const data = (payload && payload.data) || {};
    const title = notif.title || webNotif.title || 'Panel Admin';
    const body = notif.body || webNotif.body || 'Tenés una notificación nueva';
    const icon = notif.icon || webNotif.icon || '/icons/icon-192x192.png';
    return self.registration.showNotification(title, {
        body: body,
        icon: icon,
        badge: '/icons/icon-192x192.png',
        tag: data.tag || 'admin-notification',
        data: data,
        vibrate: [200, 100, 200]
    });
});

// Manejar click en notificación
self.addEventListener('notificationclick', (event) => {
    console.log('[SW-Admin] Click en notificación:', event);
    
    event.notification.close();
    
    const notificationData = event.notification.data;
    let url = '/adminprivado2026/';
    
    if (notificationData && notificationData.url) {
        url = notificationData.url;
    }
    
    if (event.action === 'close') {
        return;
    }
    
    event.waitUntil(
        clients.matchAll({ type: 'window', includeUncontrolled: true })
            .then((clientList) => {
                for (const client of clientList) {
                    if (client.url.includes('/adminprivado2026/') && 'focus' in client) {
                        return client.focus();
                    }
                }
                if (clients.openWindow) {
                    return clients.openWindow(url);
                }
            })
    );
});

// Escuchar mensajes desde la app
self.addEventListener('message', (event) => {
    if (event.data && event.data.type === 'SKIP_WAITING') {
        self.skipWaiting();
    }
    // NOTA: el handler SHOW_NOTIFICATION fue removido junto con el handler
    // 'push' manual. La app admin no postMessage-ea al SW para mostrar
    // notificaciones; usa el SDK FCM (background) o muestra UI in-app
    // (foreground). Este listener solo gestiona SKIP_WAITING.
});

console.log('[SW-Admin] Service Worker cargado', CACHE_VERSION);

