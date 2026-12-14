/* Service worker: guarda la app para uso sin conexión y recibe lo compartido desde Android. */
const VERSION = 'v1.0.35';
const SHELL = 'shell-' + VERSION;
const INBOX = 'share-inbox';
const ARCHIVOS = ['./', './index.html', './styles.css', './app.js', './manifest.webmanifest',
  './icons/icon-192.png', './icons/icon-512.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(SHELL).then((c) => c.addAll(ARCHIVOS.map((u) => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(
    keys.filter((k) => k.startsWith('shell-') && k !== SHELL).map((k) => caches.delete(k))
  )).then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);

  // Menú Compartir de Android: llega como POST a ./compartir
  if (e.request.method === 'POST' && url.origin === location.origin && url.pathname.endsWith('/compartir')) {
    e.respondWith(recibirCompartido(e.request));
    return;
  }
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;

  // App: primero red (para tener siempre la última versión), si no hay conexión, caché.
  // 'no-cache' evita la caché HTTP del navegador (GitHub Pages la deja 10 minutos): siempre se
  // pregunta al servidor si hay algo nuevo, y si no cambió responde sin volver a bajar el archivo.
  e.respondWith(
    fetch(e.request, { cache: 'no-cache' }).then((res) => {
      if (res.ok) caches.open(SHELL).then((c) => c.put(e.request, res.clone()));
      return res;
    }).catch(() => caches.match(e.request).then((r) => r || caches.match('./index.html')))
  );
});

async function recibirCompartido(request) {
  const base = new URL('./', self.registration.scope);
  try {
    const form = await request.formData();
    const datos = {
      title: form.get('title') || '',
      text: form.get('text') || '',
      url: form.get('url') || '',
      recibido: Date.now(),
      imagen: null
    };
    const cache = await caches.open(INBOX);
    const archivo = form.getAll('imagen').find((f) => f && typeof f === 'object' && f.size > 0);
    if (archivo) {
      datos.imagen = { tipo: archivo.type || 'image/jpeg', nombre: archivo.name || 'captura' };
      await cache.put(new Request('./inbox/imagen'), new Response(archivo, { headers: { 'Content-Type': datos.imagen.tipo } }));
    }
    await cache.put(new Request('./inbox/datos'), new Response(JSON.stringify(datos), { headers: { 'Content-Type': 'application/json' } }));
  } catch (err) {
    // Si algo falla, la app abre igual y muestra la pantalla de nuevo evento.
  }
  return Response.redirect(new URL('./#/compartido', base).href, 303);
}
