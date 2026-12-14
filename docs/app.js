/* Billetera de eventos · PWA (sin dependencias) */
(() => {
  'use strict';

  const CATEGORIAS = ['música', 'teatro', 'exposición', 'cine', 'danza', 'feria', 'gastronomía',
    'deporte', 'taller', 'charla', 'infantil', 'fiesta', 'otro'];
  const COMUNAS = ['Santiago', 'Providencia', 'Ñuñoa', 'Las Condes', 'Vitacura', 'Lo Barnechea', 'La Reina',
    'Macul', 'Peñalolén', 'La Florida', 'San Miguel', 'San Joaquín', 'Estación Central', 'Quinta Normal',
    'Independencia', 'Recoleta', 'Conchalí', 'Huechuraba', 'Quilicura', 'Renca', 'Cerro Navia', 'Lo Prado',
    'Pudahuel', 'Maipú', 'Cerrillos', 'Pedro Aguirre Cerda', 'Lo Espejo', 'La Cisterna', 'San Ramón',
    'La Granja', 'El Bosque', 'La Pintana', 'San Bernardo', 'Puente Alto', 'Pirque', 'San José de Maipo',
    'Colina', 'Lampa', 'Talagante', 'Peñaflor', 'Padre Hurtado', 'Buin', 'Paine', 'Melipilla'];
  const LS = { config: 'ev.config', eventos: 'ev.eventos', demo: 'ev.demo' };
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => Array.from(el.querySelectorAll(s));

  /* ---------------- Estado ---------------- */
  const st = {
    config: leerJSON(LS.config, { scriptUrl: '', clientId: '', secret: '' }),
    eventos: leerJSON(LS.eventos, []),
    token: null, tokenExp: 0, email: '',
    borrador: null,
    pendientes: [],   // capturas que Gemini está leyendo en segundo plano
    filtros: { q: '', cuando: 'proximos', gratis: false, pagado: false, publico: '', categoria: '', comuna: '' },
  };
  const demo = () => !st.config.scriptUrl;

  function leerJSON(k, def) { try { return JSON.parse(localStorage.getItem(k)) ?? def; } catch { return def; } }
  function guardarJSON(k, v) { localStorage.setItem(k, JSON.stringify(v)); }

  /* ---------------- Utilidades de fecha ---------------- */
  const hoyISO = () => isoLocal(new Date());
  function isoLocal(d) { return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }
  function parseISO(s) { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); }
  function sumarDias(iso, n) { const d = parseISO(iso); d.setDate(d.getDate() + n); return isoLocal(d); }
  function fechaCorta(iso) {
    if (!iso) return 'Sin fecha';
    const d = parseISO(iso), hoy = hoyISO();
    if (iso === hoy) return 'Hoy';
    if (iso === sumarDias(hoy, 1)) return 'Mañana';
    return d.toLocaleDateString('es-CL', { weekday: 'short', day: 'numeric', month: 'short' }).replace('.', '');
  }
  // Para la tarjeta: un día ("vie, 11 dic") o un rango ("11→15 dic", "28 dic→3 ene").
  function fechaPase(ev) {
    const ini = ev.fecha_inicio, fin = ev.fecha_fin;
    if (!ini || !fin || fin <= ini) return fechaCorta(ini);
    const a = parseISO(ini), b = parseISO(fin);
    const mes = (d) => d.toLocaleDateString('es-CL', { month: 'short' }).replace('.', '');
    return a.getMonth() === b.getMonth() && a.getFullYear() === b.getFullYear()
      ? `${a.getDate()}→${b.getDate()} ${mes(b)}` : `${a.getDate()} ${mes(a)}→${b.getDate()} ${mes(b)}`;
  }
  function fechaLarga(ev) {
    if (!ev.fecha_inicio) return 'Por confirmar';
    const f = (iso) => parseISO(iso).toLocaleDateString('es-CL', { weekday: 'long', day: 'numeric', month: 'long' });
    return ev.fecha_fin && ev.fecha_fin !== ev.fecha_inicio ? `${f(ev.fecha_inicio)} al ${f(ev.fecha_fin)}` : f(ev.fecha_inicio);
  }
  // Precio: monto solo si la fuente lo indica, 'Gratis' si lo dice; si no, 'Por confirmar'.
  // Sin precio conocido no se muestra nada; "Gratis" solo si la fuente lo dice.
  const precioTxt = (p) => p === 'gratis' ? 'Gratis' : (/^\d+$/.test(String(p || '')) ? '$' + Number(p).toLocaleString('es-CL') : '');
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const urlSegura = (u) => /^https:\/\//i.test(u || '') ? u : '';
  const imgSegura = (u) => /^(data:image\/(jpeg|png|webp);base64,|https:\/\/)/i.test(u || '') ? u : '';

  /* ---------------- Inicio de sesión con Google ---------------- */
  let gsiListo = null;
  let esperandoToken = [];

  function cargarGSI() {
    if (gsiListo) return gsiListo;
    gsiListo = new Promise((resolve, reject) => {
      if (!st.config.clientId) return reject(new Error('Falta el ID de cliente'));
      const s = document.createElement('script');
      s.src = 'https://accounts.google.com/gsi/client';
      s.async = true;
      s.onload = () => {
        google.accounts.id.initialize({
          client_id: limpiarId(st.config.clientId),
          callback: alRecibirCredencial,
          auto_select: true,
          use_fedcm_for_prompt: true,
          cancel_on_tap_outside: false,
          context: 'signin',
        });
        resolve();
      };
      s.onerror = () => { gsiListo = null; reject(new Error('No se pudo cargar el inicio de sesión de Google')); };
      document.head.appendChild(s);
    });
    return gsiListo;
  }

  function alRecibirCredencial(resp) {
    try {
      const payload = JSON.parse(atob(resp.credential.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
      st.token = resp.credential;
      st.tokenExp = payload.exp * 1000;
      st.email = payload.email;
      guardarSesion();
      programarRenovacion();
      const habiaEspera = esperandoToken.length > 0;
      esperandoToken.forEach((f) => f.resolve(st.token));
      esperandoToken = [];
      pintarCuenta();
      ocultarBanner();
      // Si alguien esperaba el token, esa llamada sigue sola; si no (botón de Google), se cargan los eventos.
      if (!st.cargado && !habiaEspera) cargarEventos();
    } catch (e) { console.error(e); }
  }

  // La sesión de Google (un token que dura ~1 hora) se guarda en este dispositivo para que sobreviva
  // al cerrar la app, y se renueva sola antes de vencer y al volver a abrir la app, sin pedir nada
  // mientras sigas conectado a Google en este navegador.
  const SESION = 'ev.tok';
  function guardarSesion() { localStorage.setItem(SESION, JSON.stringify({ t: st.token, e: st.tokenExp, m: st.email })); }
  function borrarSesion(todo = false) {
    st.token = null; st.tokenExp = 0;
    if (todo) { st.email = ''; localStorage.removeItem(SESION); }
    else localStorage.setItem(SESION, JSON.stringify({ t: null, e: 0, m: st.email }));
    sessionStorage.removeItem(SESION);
  }
  try {
    const s = JSON.parse(localStorage.getItem(SESION) || sessionStorage.getItem(SESION));
    if (s) { st.email = s.m || ''; if (s.t && s.e > Date.now() + 60000) { st.token = s.t; st.tokenExp = s.e; } }
  } catch { /* sin sesión */ }

  let renovarT = null, renovando = null;
  function programarRenovacion() {
    clearTimeout(renovarT);
    if (st.tokenExp) renovarT = setTimeout(renovarSilencioso, Math.max(st.tokenExp - Date.now() - 5 * 60000, 1000));
  }
  // Solo si ya iniciaste sesión antes en este dispositivo y la app está a la vista.
  function renovarSilencioso() {
    if (demo() || !st.config.clientId || !st.email || document.hidden) return null;
    renovando = renovando || obtenerToken(true).catch(() => null).finally(() => { renovando = null; });
    return renovando;
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    if (!st.tokenExp || st.tokenExp - Date.now() < 10 * 60000) renovarSilencioso(); else programarRenovacion();
  });
  programarRenovacion();

  async function obtenerToken(forzar = false) {
    if (!forzar && st.token && st.tokenExp > Date.now() + 60000) return st.token;
    await cargarGSI();
    return new Promise((resolve, reject) => {
      esperandoToken.push({ resolve, reject });
      google.accounts.id.prompt();
      setTimeout(() => {
        const i = esperandoToken.findIndex((x) => x.resolve === resolve);
        if (i >= 0) { esperandoToken.splice(i, 1); reject(new Error('NECESITA_SESION')); }
      }, 20000);
    });
  }

  /* ---------------- API (Apps Script) ---------------- */
  async function api(action, payload = {}) {
    if (demo()) return apiDemo(action, payload);
    const body = { action, payload };
    if (st.config.clientId) {
      try { body.idToken = await obtenerToken(); } catch (e) { if (!st.config.secret) throw e; }
    }
    if (st.config.secret && !body.idToken) body.secret = st.config.secret;
    if (!body.idToken && !body.secret) throw new Error('NECESITA_SESION');
    for (let intento = 0; ; intento++) {
      let res;
      try {
        res = await fetch(st.config.scriptUrl, {
          method: 'POST', redirect: 'follow',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(action.startsWith('extract') ? 90000 : 45000),
        });
      } catch (e) {
        if (e.name === 'TimeoutError') throw new Error('el script tardó demasiado en responder; revisa Ejecuciones en Apps Script');
        throw new Error('Sin conexión con el script. Revisa tu internet o la URL en Ajustes.');
      }
      let data;
      try { data = await res.json(); } catch { throw new Error('El script no respondió como se esperaba. ¿Está desplegado con acceso "Cualquier persona"?'); }
      if (data.ok) return data.data;
      if (data.code === 401) {
        borrarSesion();
        // El token venció o no sirvió: se renueva una vez en silencio y se reintenta la misma acción.
        if (intento === 0 && body.idToken) {
          try { body.idToken = await obtenerToken(true); continue; } catch { /* se pide iniciar sesión */ }
        }
      }
      const err = new Error(data.error || 'Error del script'); err.code = data.code; throw err;
    }
  }

  /* ---------------- Modo demostración (sin script) ---------------- */
  function apiDemo(action, p) {
    const db = leerJSON(LS.demo, null) || ejemplos();
    const fin = (v) => { guardarJSON(LS.demo, db); return new Promise((r) => setTimeout(() => r(v), 500)); };
    if (action === 'ping') return fin({ email: 'modo demostración' });
    if (action === 'list') return fin(db.filter((e) => e.estado !== 'archivado'));
    if (action === 'extractImage' || action === 'extractUrl') {
      return new Promise((r) => setTimeout(() => r({
        es_evento: true, nombre: 'Concierto de ejemplo en el parque', fecha_inicio: sumarDias(hoyISO(), 9), fecha_fin: '',
        horario: '19:30', lugar: 'Parque de ejemplo', comuna: '', precio: 'gratis', publico: ['familiar'], categoria: 'música',
        organizador: '', descripcion: 'Ficha simulada: en modo demostración no se llama a Gemini.',
        campos_a_revisar: ['comuna', 'organizador', 'horario'], fuente_url: p.url || '',
      }), 1200));
    }
    if (action === 'save') {
      const ev = { ...p.evento };
      const i = db.findIndex((x) => x.id === ev.id);
      if (i >= 0) db[i] = { ...db[i], ...ev };
      else db.push({ ...ev, id: 'demo-' + Date.now(), creado: new Date().toISOString(), estado: 'guardado' });
      return fin(i >= 0 ? db[i] : db[db.length - 1]);
    }
    if (action === 'delete') { const e = db.find((x) => x.id === p.id); if (e) e.estado = 'archivado'; return fin({ id: p.id }); }
    return fin(null);
  }
  function ejemplos() {
    const h = hoyISO();
    const base = { campos_a_revisar: [], estado: 'guardado', avisar: false, anticipacion: 'dia_antes', organizador: '', descripcion: 'Evento de ejemplo para ver la app.', fuente_url: '', miniatura: '', fecha_fin: '' };
    return [
      { ...base, id: 'demo-1', nombre: 'Jazz al atardecer (ejemplo)', fecha_inicio: sumarDias(h, 2), horario: '19:00', lugar: 'Anfiteatro de ejemplo', comuna: 'Providencia', precio: 'gratis', publico: ['familiar'], categoria: 'música', avisar: true },
      { ...base, id: 'demo-2', nombre: 'Muestra de grabado (ejemplo)', fecha_inicio: sumarDias(h, 5), fecha_fin: sumarDias(h, 40), horario: '10:00–18:00', lugar: 'Sala de ejemplo', comuna: 'Santiago', precio: '3000', publico: ['adultos'], categoria: 'exposición' },
      { ...base, id: 'demo-3', nombre: 'Feria de diseño independiente (ejemplo)', fecha_inicio: sumarDias(h, 8), horario: '', lugar: 'Plaza de ejemplo', comuna: 'Ñuñoa', precio: 'gratis', publico: ['familiar', 'niños'], categoria: 'feria', campos_a_revisar: ['horario'] },
      { ...base, id: 'demo-4', nombre: 'Obra de teatro de ejemplo', fecha_inicio: sumarDias(h, 15), horario: '20:30', lugar: 'Teatro de ejemplo', comuna: 'Las Condes', precio: '12000', publico: ['adultos'], categoria: 'teatro' },
    ];
  }

  /* ---------------- Datos ---------------- */
  async function cargarEventos() {
    try {
      const lista = await api('list');
      st.eventos = lista; st.cargado = true;
      if (!demo()) guardarJSON(LS.eventos, lista);
      pintarLista();
    } catch (e) { manejarError(e); }
  }

  function manejarError(e) {
    console.error(e);
    if (e.message === 'NECESITA_SESION' || e.code === 401) {
      mostrarBanner('Inicia sesión con Google para ver y guardar tus eventos.', 'Iniciar sesión', () => navegar('#/ajustes'));
      // Fuera de la billetera el aviso no se ve: se va directo a Ajustes.
      if ((location.hash || '#/') !== '#/') { snack('Tu sesión de Google venció. Inicia sesión y vuelve a intentarlo.'); navegar('#/ajustes', true); }
      return true;
    } else if (e.code === 403) {
      mostrarBanner('Esta cuenta Google no tiene acceso. Revisa OWNER_EMAIL en el script.');
    } else {
      snack(e.message || 'Algo falló');
    }
  }

  /* ---------------- Filtros ---------------- */
  function pasaFiltros(ev) {
    const f = st.filtros, hoy = hoyISO();
    const ini = ev.fecha_inicio || '', fin = ev.fecha_fin || ini;
    if (f.q) {
      const t = [ev.nombre, ev.lugar, ev.comuna, ev.organizador, ev.categoria, ev.descripcion].join(' ').toLowerCase();
      if (!t.includes(f.q.toLowerCase())) return false;
    }
    const cruza = (a, b) => ini && ini <= b && fin >= a;
    switch (f.cuando) {
      case 'proximos': if (ini && fin < hoy) return false; break;
      case 'hoy': if (!cruza(hoy, hoy)) return false; break;
      case 'semana': if (!cruza(hoy, sumarDias(hoy, 6))) return false; break;
      case 'finde': {
        const dow = parseISO(hoy).getDay(); // 0 dom
        const vie = dow === 0 ? sumarDias(hoy, -2) : sumarDias(hoy, 5 - dow < 0 ? 0 : 5 - dow);
        const a = dow === 6 || dow === 0 ? hoy : vie;
        const b = dow === 0 ? hoy : sumarDias(vie, 2);
        if (!cruza(a, b)) return false; break;
      }
      case 'mes': { const d = parseISO(hoy); const finMes = isoLocal(new Date(d.getFullYear(), d.getMonth() + 1, 0)); if (!cruza(hoy, finMes)) return false; break; }
      case 'pasados': if (!ini || fin >= hoy) return false; break;
    }
    if (f.gratis && ev.precio !== 'gratis') return false;
    if (f.pagado && (ev.precio === 'gratis' || !ev.precio)) return false;
    if (f.publico && !(ev.publico || []).includes(f.publico)) return false;
    if (f.categoria && ev.categoria !== f.categoria) return false;
    if (f.comuna && ev.comuna !== f.comuna) return false;
    return true;
  }

  function prepararFiltros() {
    $('#f-categoria').innerHTML = '<option value="">Categoría: todas</option>' + CATEGORIAS.map((c) => `<option value="${c}">${cap(c)}</option>`).join('');
    $('#c-categoria').innerHTML = '<option value="">—</option>' + CATEGORIAS.map((c) => `<option value="${c}">${cap(c)}</option>`).join('');
    $('#comunas').innerHTML = COMUNAS.map((c) => `<option value="${c}">`).join('');
    const sync = () => {
      for (const k of ['cuando', 'publico', 'categoria', 'comuna']) {
        const sel = $('#f-' + k), chip = sel.closest('.chip');
        chip.querySelector('span').textContent = k === 'cuando' ? sel.selectedOptions[0].text : (sel.value ? cap(sel.value) : sel.getAttribute('aria-label'));
        chip.classList.toggle('on', k === 'cuando' ? sel.value !== 'proximos' : !!sel.value);
      }
    };
    for (const k of ['cuando', 'publico', 'categoria', 'comuna']) {
      $('#f-' + k).addEventListener('change', (e) => { st.filtros[k] = e.target.value; sync(); pintarLista(); });
    }
    for (const k of ['gratis', 'pagado']) {
      $('#f-' + k).addEventListener('click', (e) => {
        const on = e.currentTarget.getAttribute('aria-pressed') !== 'true';
        st.filtros[k] = on; e.currentTarget.setAttribute('aria-pressed', on);
        const otro = k === 'gratis' ? 'pagado' : 'gratis';
        if (on) { st.filtros[otro] = false; $('#f-' + otro).setAttribute('aria-pressed', 'false'); }
        pintarLista();
      });
    }
    $('#buscar').addEventListener('input', (e) => { st.filtros.q = e.target.value.trim(); pintarLista(); });
    st.syncChips = sync; sync();
  }
  const cap = (s) => s ? s[0].toUpperCase() + s.slice(1) : s;

  function actualizarComunas() {
    const sel = $('#f-comuna'), actual = sel.value;
    const usadas = [...new Set(st.eventos.map((e) => e.comuna).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es'));
    sel.innerHTML = '<option value="">Comuna: todas</option>' + usadas.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join('');
    sel.value = usadas.includes(actual) ? actual : '';
  }

  /* ---------------- Pintar billetera ---------------- */
  // Ícono por categoría (Phosphor Icons, duotone). Se usa como avatar cuando el evento no tiene foto.
  const ICONO_CAT = { 'música': 'ph-music-notes', 'teatro': 'ph-mask-happy', 'exposición': 'ph-palette', 'cine': 'ph-film-slate', 'danza': 'ph-person-simple-tai-chi', 'feria': 'ph-storefront', 'gastronomía': 'ph-fork-knife', 'deporte': 'ph-person-simple-run', 'taller': 'ph-paint-brush', 'charla': 'ph-microphone-stage', 'infantil': 'ph-balloon', 'fiesta': 'ph-confetti', 'otro': 'ph-ticket' };
  const icono = (c) => ICONO_CAT[c] || 'ph-ticket';
  const CRITICOS = ['fecha_inicio', 'horario', 'comuna'];

  function pintarHoy() {
    const t = new Date().toLocaleDateString('es-CL', { weekday: 'long', day: 'numeric', month: 'long' });
    $('#hoy').textContent = t.charAt(0).toUpperCase() + t.slice(1);
  }
  function pintarLista() {
    pintarHoy();
    actualizarComunas();
    const hoy = hoyISO();
    const lista = st.eventos.filter(pasaFiltros).sort((a, b) => {
      const pa = st.filtros.cuando === 'pasados' ? -1 : 1;
      return pa * ((a.fecha_inicio || '9999').localeCompare(b.fecha_inicio || '9999'));
    });
    const cont = $('#lista');
    const pend = st.pendientes.length ? `<h2 class="grupo">Leyendo</h2><div class="pila">${st.pendientes.map(tarjetaPendiente).join('')}</div>` : '';
    if (!lista.length && pend) { cont.innerHTML = pend; return; }
    if (!lista.length) {
      const sinNada = !st.eventos.length;
      cont.innerHTML = `<div class="vacio"><div class="ilu" aria-hidden="true"></div>
        <p class="title-m">${sinNada ? 'Tu billetera está vacía' : 'Nada con estos filtros'}</p>
        <p class="body-m">${sinNada ? 'Comparte un evento desde Instagram o Chrome, o toca Agregar.' : 'Prueba con otros filtros o con “Todos”.'}</p></div>`;
      return;
    }
    // Grupos al estilo Wallet: Próximos 7 días / Más adelante / Sin fecha / Pasados
    const grupos = [];
    const agregar = (titulo, evs, clase = '') => evs.length && grupos.push({ titulo, evs, clase });
    if (st.filtros.cuando === 'pasados') agregar('Pasados', lista);
    else {
      // "Hoy" va primero y destacado: eventos de hoy y los de varios días que están en curso.
      const esHoy = (e) => e.fecha_inicio && e.fecha_inicio <= hoy && (e.fecha_fin || e.fecha_inicio) >= hoy;
      agregar('Hoy', lista.filter(esHoy), 'hoy');
      const en7dias = (e) => e.fecha_inicio && e.fecha_inicio <= sumarDias(hoy, 6);
      agregar('Próximos 7 días', lista.filter((e) => en7dias(e) && !esHoy(e) && (e.fecha_fin || e.fecha_inicio) >= hoy));
      agregar('Más adelante', lista.filter((e) => e.fecha_inicio && e.fecha_inicio > sumarDias(hoy, 6)));
      agregar('Sin fecha', lista.filter((e) => !e.fecha_inicio));
      agregar('Pasados', lista.filter((e) => e.fecha_inicio && (e.fecha_fin || e.fecha_inicio) < hoy));
    }
    cont.innerHTML = pend + grupos.map((g) => { colorear(g.evs); return `<h2 class="grupo ${g.clase}">${g.titulo}</h2><div class="pila ${g.clase}">${g.evs.map(tarjeta).join('')}</div>`; }).join('');
  }

  // Colores por tarjeta, ordenados por tono. Cada tarjeta parte de un color fijo según su id
  // y se corre si queda muy cerca del color de las dos anteriores en la pila.
  const PALETA = ['#C2255C', '#9C2F6E', '#862E9C', '#5F3DC4', '#3B5BDB', '#1864AB', '#0B7A75', '#2B8A3E', '#A85A00', '#D9480F', '#343A40'];
  const colores = {};
  const hashId = (s) => [...String(s)].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
  const distancia = (i, j) => { const d = Math.abs(i - j); return Math.min(d, PALETA.length - d); };
  function colorear(evs) {
    const usados = [];
    evs.forEach((ev) => {
      let i = hashId(ev.id || ev.nombre) % PALETA.length;
      for (let k = 0; k < PALETA.length; k++) {
        const c = (i + k) % PALETA.length;
        const p1 = usados[usados.length - 1], p2 = usados[usados.length - 2];
        if ((p1 === undefined || distancia(c, p1) >= 3) && (p2 === undefined || distancia(c, p2) >= 2)) { i = c; break; }
      }
      usados.push(i);
      colores[ev.id] = PALETA[i];
    });
  }
  const estiloColor = (ev) => (colores[ev.id] ? ` style="--bg: ${colores[ev.id]}"` : '');

  // Para la primera fila de la tarjeta: solo la hora de inicio ("19:00–22:00" → "19:00").
  const horaInicio = (h) => String(h || '').split(/\s*[–—-]\s*|\s+a\s+/)[0].trim();

  function tarjeta(ev) {
    const pasado = ev.fecha_inicio && (ev.fecha_fin || ev.fecha_inicio) < hoyISO();
    // En la tarjeta solo avisa si hay dudas en lo crítico: día, hora y comuna.
    const revisar = (ev.campos_a_revisar || []).some((c) => CRITICOS.includes(c));
    return `<button class="pase cat-${esc(ev.categoria || 'otro')}${pasado ? ' pasado' : ''}"${estiloColor(ev)} data-id="${esc(ev.id)}" aria-label="${esc(ev.nombre)}, ${esc(fechaPase(ev).replace('→', ' al '))}">
      <span class="top"><span class="cat"><svg class="ph" aria-hidden="true"><use href="#${icono(ev.categoria)}"/></svg><span class="cat-txt">${esc([ev.categoria || 'evento', ev.comuna].filter(Boolean).join(' · '))}</span></span>
        ${revisar ? '<span class="revisar" title="Revisar día, hora o comuna" aria-label="Revisar"><svg aria-hidden="true"><use href="#i-alerta"/></svg></span>' : ''}
        <span class="fecha">${esc([fechaPase(ev), horaInicio(ev.horario)].filter(Boolean).join(' · '))}</span></span>
      <span class="nombre">${esc(ev.nombre)}</span>
      ${avatar(ev)}
      <span class="pie">${ev.avisar ? '<svg class="bell" aria-label="Con aviso" role="img"><use href="#i-campana"/></svg>' : ''}
        <span class="lugar">${esc(ev.lugar || '')}</span>
        ${precioTxt(ev.precio) ? `<span class="precio">${esc(precioTxt(ev.precio))}</span>` : ''}</span>
    </button>`;
  }

  // Avatar circular: la foto capturada del evento si existe; si no, el ícono de la categoría.
  // Solo se usan miniaturas guardadas en la propia billetera (data:), no imágenes de otros sitios.
  function avatar(ev) {
    const foto = /^data:image\/(jpeg|png|webp);base64,/i.test(ev.miniatura || '') ? ev.miniatura : '';
    return foto ? `<span class="avatar foto" aria-hidden="true"><img src="${esc(foto)}" alt=""></span>`
      : `<span class="avatar" aria-hidden="true"><svg class="ph"><use href="#${icono(ev.categoria)}"/></svg></span>`;
  }

  // Tarjeta provisoria mientras Gemini lee una captura (o si la lectura falló).
  function tarjetaPendiente(p) {
    const txt = { leyendo: p.link ? 'Leyendo el link…' : 'Leyendo la imagen…', error: 'No se pudo leer · toca para completar',
      'no-evento': 'No parece un evento · toca para revisar', captura: 'Necesita una captura · toca para subirla' }[p.estado];
    return `<button class="pase pendiente ${p.estado}" data-pid="${esc(p.pid)}" aria-label="${esc(txt)}">
      <span class="top"><span class="cat">${p.estado === 'leyendo' ? '<span class="mini-spinner" aria-hidden="true"></span>' : '<svg aria-hidden="true"><use href="#i-alerta"/></svg>'}<span class="cat-txt">${esc(txt)}</span></span></span>
      <span class="nombre">${p.estado === 'leyendo' ? 'Nuevo evento' : esc(p.ficha?.nombre || 'Evento sin leer')}</span>
      ${imgSegura(p.mini) ? `<span class="avatar foto" aria-hidden="true"><img src="${esc(p.mini)}" alt=""></span>`
        : `<span class="avatar" aria-hidden="true"><svg class="ph"><use href="#${p.link ? 'i-link' : 'i-imagen'}"/></svg></span>`}
      <span class="pie"><span class="lugar">${p.estado === 'leyendo' ? esc(p.link ? hostDe(p.link) : 'Puedes seguir usando la app') : esc(p.error || '')}</span></span>
    </button>`;
  }

  function abrirPendiente(pid) {
    const p = st.pendientes.find((x) => x.pid === pid);
    if (!p) return;
    if (p.estado === 'leyendo') { snack(p.link ? 'Todavía se está leyendo el link…' : 'Todavía se está leyendo la imagen…'); return; }
    st.pendientes = st.pendientes.filter((x) => x !== p);
    if (p.estado === 'captura') { pedirCaptura(p.link, p.error); return; }
    st.previa = p.previa || null;
    st.aviso = p.estado === 'no-evento' ? `Gemini no reconoce un evento en ${p.link ? 'este link' : 'esta imagen'}. Completa lo que falte o descártalo.`
      : 'No se pudo leer automáticamente' + (p.error ? ' (' + p.error + ')' : '') + '. Completa la ficha a mano.';
    abrirFicha(p.ficha || { miniatura: p.mini, fuente_url: p.link || p.extra.url || '', campos_a_revisar: [] });
  }
  const hostDe = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };

  /* ---------------- Detalle ---------------- */
  function pintarDetalle(id) {
    const ev = st.eventos.find((e) => e.id === id);
    if (!ev) { navegar('#/'); return; }
    st.actual = ev;
    const mapsQ = [ev.lugar, ev.comuna, 'Santiago, Chile'].filter(Boolean).join(', ');
    const fuente = urlSegura(ev.fuente_url) || linkOrganizador(ev.organizador);
    const buscar = 'https://www.google.com/search?q=' + encodeURIComponent(
      [ev.nombre, ev.organizador, ev.lugar, ev.comuna, ev.fecha_inicio ? fechaCorta(ev.fecha_inicio) : ''].filter(Boolean).join(' '));
    const revisar = (ev.campos_a_revisar || []).filter((c) => CRITICOS.includes(c));
    $('#detalle').innerHTML = `
      <article class="pase-grande cat-${esc(ev.categoria || 'otro')}"${estiloColor(ev)}>
        <div class="encabezado">${avatar(ev)}
          <span class="label-m">${esc([cap(ev.categoria || 'evento'), ev.comuna].filter(Boolean).join(' · '))}</span></div>
        <h2 class="nombre">${esc(ev.nombre)}</h2>
        <div class="datos">
          <div class="dato full"><span class="k">Fecha</span><span class="v">${esc(cap(fechaLarga(ev)))}</span></div>
          <div class="dato"><span class="k">Horario</span><span class="v">${esc(ev.horario || 'Por confirmar')}</span></div>
          ${precioTxt(ev.precio) ? `<div class="dato"><span class="k">Precio</span><span class="v">${esc(precioTxt(ev.precio))}</span></div>` : ''}
          <div class="dato full"><span class="k">Lugar</span><span class="v">${esc([ev.lugar, ev.comuna].filter(Boolean).join(', ') || 'Por confirmar')}</span></div>
          ${ev.organizador ? `<div class="dato full"><span class="k">Organiza</span><span class="v">${esc(ev.organizador)}</span></div>` : ''}
          ${(ev.publico || []).length ? `<div class="dato full"><span class="k">Público</span><span class="v">${esc(ev.publico.map(cap).join(', '))}</span></div>` : ''}
        </div>
        ${ev.descripcion ? `<div class="sep"></div><p class="desc">${esc(ev.descripcion)}</p>` : ''}
      </article>
      ${revisar.length ? `<div class="banner warn"><svg aria-hidden="true"><use href="#i-alerta"/></svg><span>Hay datos por confirmar: ${esc(revisar.join(', ').replace(/_/g, ' '))}.</span><button class="btn text" id="d-revisar">Revisar</button></div>` : ''}
      <div class="acciones">
        ${fuente
          ? `<a class="accion" href="${esc(fuente)}" target="_blank" rel="noopener noreferrer"><svg aria-hidden="true"><use href="#i-abrir"/></svg>Ver fuente</a>`
          : `<a class="accion" href="${esc(buscar)}" target="_blank" rel="noopener noreferrer"><svg aria-hidden="true"><use href="#i-buscar"/></svg>Buscar fuente</a>`}
        <a class="accion" href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(mapsQ)}" target="_blank" rel="noopener noreferrer"><svg aria-hidden="true"><use href="#i-pin"/></svg>Abrir en Maps</a>
        <a class="accion" ${ev.fecha_inicio ? `href="${esc(linkCalendar(ev))}" target="_blank" rel="noopener noreferrer"` : 'aria-disabled="true"'}><svg aria-hidden="true"><use href="#i-calendario"/></svg>Agregar a Calendar</a>
      </div>
      <section class="card" aria-label="Aviso">
        <div class="switch-row">
          <svg aria-hidden="true"><use href="#i-campana"/></svg>
          <label class="txt" for="d-avisar"><span class="title-s">Avisarme</span><span class="body-s muted">Crea un recordatorio en tu Google Calendar</span></label>
          <input type="checkbox" role="switch" class="switch" id="d-avisar" ${ev.avisar ? 'checked' : ''} ${ev.fecha_inicio ? '' : 'disabled'}>
        </div>
        <div class="segmented" role="radiogroup" aria-label="Anticipación" ${ev.avisar ? '' : 'hidden'} id="d-antic">
          <label><input type="radio" name="antic" value="dia_antes" ${ev.anticipacion !== 'mismo_dia' ? 'checked' : ''}>Un día antes</label>
          <label><input type="radio" name="antic" value="mismo_dia" ${ev.anticipacion === 'mismo_dia' ? 'checked' : ''}>Mismo día</label>
        </div>
        ${ev.avisar ? `<p class="body-s muted">${ev.aviso_enviado ? 'Recordatorio creado en Calendar.' : 'El recordatorio se crea al guardar o en la revisión diaria.'}${!ev.horario ? ' Sin horario: avisa a las 9:00 del día anterior.' : ''}</p>` : ''}
        ${!ev.fecha_inicio ? '<p class="body-s muted">Agrega una fecha para poder activar el aviso.</p>' : ''}
      </section>`;
    const guardarAviso = async () => {
      const avisar = $('#d-avisar').checked;
      const anticipacion = $('input[name=antic]:checked').value;
      $('#d-antic').hidden = !avisar;
      try {
        const nuevo = await api('save', { evento: { id: ev.id, avisar, anticipacion } });
        reemplazar(nuevo); snack(avisar ? 'Aviso activado' : 'Aviso desactivado');
        pintarDetalle(ev.id);
      } catch (e) { manejarError(e); $('#d-avisar').checked = !avisar; }
    };
    $('#d-avisar').addEventListener('change', guardarAviso);
    $$('input[name=antic]').forEach((r) => r.addEventListener('change', guardarAviso));
    $('#d-revisar')?.addEventListener('click', () => abrirFicha(ev, true));
  }

  // Lleva al organizador si se reconoce como @cuenta de Instagram o como sitio web.
  function linkOrganizador(o) {
    o = String(o || '').trim();
    const arroba = o.match(/(?:^|\s)@([A-Za-z0-9._]{2,30})\b/);
    if (arroba) return 'https://www.instagram.com/' + arroba[1].replace(/\.$/, '') + '/';
    const web = o.match(/\b((?:https?:\/\/)?(?:[a-z0-9-]+\.)+[a-z]{2,}(?:\/[^\s]*)?)/i);
    if (web) return urlSegura(/^https?:\/\//i.test(web[1]) ? web[1].replace(/^http:/i, 'https:') : 'https://' + web[1]);
    return '';
  }

  /* ---------------- Compartir ---------------- */
  // El link lleva solo los datos públicos del evento, comprimidos después del "#":
  // GitHub Pages nunca los recibe, y la página e.html no usa tu sesión, el script ni la hoja.
  const b64url = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  async function linkCompartir(ev) {
    const base = new URL('e.html', location.href.split('#')[0]).href + '#';
    // Con tu script: link corto (una clave al azar). Sin script o si falla: link comprimido.
    if (!demo()) {
      try {
        const r = await api('share', { id: ev.id, color: colores[ev.id] || '' });
        if (/^[A-Za-z0-9]{10}$/.test(r.clave || '')) return base + r.clave;
      } catch (e) {
        if (e.message === 'NECESITA_SESION' || e.code === 401) throw e;
      }
    }
    const desc = String(ev.descripcion || '');
    const a = [ev.nombre || '', ev.fecha_inicio || '', ev.fecha_fin && ev.fecha_fin !== ev.fecha_inicio ? ev.fecha_fin : '',
      ev.horario || '', ev.lugar || '', ev.comuna || '', ev.precio || '', Math.max(0, CATEGORIAS.indexOf(ev.categoria)),
      ev.organizador || '', desc.length > 140 ? desc.slice(0, 139) + '…' : desc, (ev.publico || []).join(','),
      urlSegura(ev.fuente_url), Math.max(0, PALETA.indexOf(colores[ev.id]))];
    while (a.length && a[a.length - 1] === '') a.pop();
    const json = new TextEncoder().encode(JSON.stringify(a));
    let datos;
    try {
      // Comprimido (deflate): el link queda varias veces más corto.
      const zip = new Blob([json]).stream().pipeThrough(new CompressionStream('deflate-raw'));
      datos = 'z' + b64url(new Uint8Array(await new Response(zip).arrayBuffer()));
    } catch { datos = 'a' + b64url(json); }
    return base + datos;
  }

  // Dibuja la tarjeta del evento como imagen PNG (para mandarla por WhatsApp o descargarla).
  async function tarjetaPNG(ev) {
    await document.fonts?.ready;
    const W = 1080, P = 72, ancho = W - P * 2;
    const fuente = getComputedStyle(document.body).fontFamily;
    const c = document.createElement('canvas'), g = c.getContext('2d');
    const partir = (txt, font, max) => {
      g.font = font; const out = []; let linea = '';
      for (const w of String(txt).split(/\s+/)) {
        const prueba = linea ? linea + ' ' + w : w;
        if (g.measureText(prueba).width > max && linea) { out.push(linea); linea = w; } else linea = prueba;
      }
      if (linea) out.push(linea);
      return out;
    };
    const fNombre = `400 76px ${fuente}`, fK = `500 26px ${fuente}`, fV = `400 40px ${fuente}`, fCat = `500 34px ${fuente}`;
    const precio = precioTxt(ev.precio);
    const datos = [['Fecha', cap(fechaLarga(ev))], ['Horario', ev.horario || 'Por confirmar'], ...(precio ? [['Precio', precio]] : []),
      ['Lugar', [ev.lugar, ev.comuna].filter(Boolean).join(', ') || 'Por confirmar'], ...(ev.organizador ? [['Organiza', ev.organizador]] : [])];
    const nombre = partir(ev.nombre, fNombre, ancho).slice(0, 4);
    const bloques = datos.map(([k, v]) => [k, partir(v, fV, ancho).slice(0, 3)]);
    const H = P + 150 + 48 + nombre.length * 90 + 32 + bloques.reduce((t, [, v]) => t + 44 + v.length * 52 + 28, 0) + 40 + P;
    c.width = W; c.height = H;
    const color = colores[ev.id] || '#495057';
    g.fillStyle = color; g.beginPath(); g.roundRect(0, 0, W, H, 64); g.fill();
    // Avatar con el ícono de la categoría.
    g.fillStyle = 'rgba(255,255,255,.18)'; g.beginPath(); g.arc(P + 75, P + 75, 75, 0, Math.PI * 2); g.fill();
    const sym = document.getElementById(icono(ev.categoria));
    if (sym) {
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${sym.getAttribute('viewBox')}" fill="#fff">${sym.innerHTML}</svg>`;
      const img = new Image(); img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
      try { await img.decode(); g.drawImage(img, P + 75 - 44, P + 75 - 44, 88, 88); } catch { /* sin ícono */ }
    }
    g.fillStyle = '#fff'; g.textBaseline = 'middle'; g.font = fCat;
    g.fillText([cap(ev.categoria || 'evento'), ev.comuna].filter(Boolean).join(' · '), P + 150 + 32, P + 75, ancho - 182);
    let y = P + 150 + 48; g.textBaseline = 'top'; g.font = fNombre;
    for (const l of nombre) { g.fillText(l, P, y); y += 90; }
    y += 32;
    for (const [k, v] of bloques) {
      g.globalAlpha = .8; g.font = fK; g.fillText(k.toUpperCase(), P, y); g.globalAlpha = 1; y += 44;
      g.font = fV; for (const l of v) { g.fillText(l, P, y); y += 52; }
      y += 28;
    }
    g.globalAlpha = .7; g.font = fK; g.fillText('Mis eventos', P, y); g.globalAlpha = 1;
    const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
    const nombreArchivo = (ev.nombre || 'evento').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '').toLowerCase().slice(0, 40) || 'evento';
    return new File([blob], nombreArchivo + '.png', { type: 'image/png' });
  }

  async function abrirCompartir(ev) {
    let url;
    snack('Preparando el link…');
    try { url = await linkCompartir(ev); } catch (e) { manejarError(e); return; }
    $('#snackbar').hidden = true;
    const dia = ev.fecha_inicio ? parseISO(ev.fecha_inicio).toLocaleDateString('es-CL', { weekday: 'short', day: 'numeric', month: 'short' }).replace(/\./g, '') : '';
    const cuando = [dia, horaInicio(ev.horario)].filter(Boolean).join(', ');
    const texto = [ev.nombre, [cuando, ev.comuna].filter(Boolean).join(' · ')].filter(Boolean).join('\n');
    const dlg = $('#dlg-compartir');
    $('#c-whatsapp').href = 'https://wa.me/?text=' + encodeURIComponent(texto + '\n' + url);
    $('#c-mas').hidden = !navigator.share;
    $('#c-imagen').hidden = !(navigator.canShare && navigator.canShare({ files: [new File([''], 'x.png', { type: 'image/png' })] }));
    $('#c-copiar').onclick = async () => {
      try { await navigator.clipboard.writeText(url); snack('Link copiado'); }
      catch { prompt('Copia este link:', url); }
      dlg.close();
    };
    $('#c-mas').onclick = () => { dlg.close(); navigator.share({ title: ev.nombre, text: texto, url }).catch(() => {}); };
    $('#c-imagen').onclick = async () => {
      dlg.close();
      try { const f = await tarjetaPNG(ev); await navigator.share({ files: [f], text: texto + '\n' + url }); }
      catch (e) { if (e.name !== 'AbortError') snack('No se pudo compartir la imagen'); }
    };
    $('#c-descargar').onclick = async () => {
      dlg.close();
      const f = await tarjetaPNG(ev), a = document.createElement('a');
      a.href = URL.createObjectURL(f); a.download = f.name; a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
      snack('Imagen descargada');
    };
    dlg.showModal();
  }

  function linkCalendar(ev) {
    const d = ev.fecha_inicio.replace(/-/g, '');
    const m = (ev.horario || '').match(/(\d{1,2})[:.h](\d{2})?/);
    let dates;
    if (m) {
      const hh = String(m[1]).padStart(2, '0'), mm = m[2] || '00';
      const finH = String(Math.min(23, Number(m[1]) + 2)).padStart(2, '0');
      dates = `${d}T${hh}${mm}00/${d}T${finH}${mm}00`;
    } else {
      dates = `${d}/${sumarDias(ev.fecha_inicio, 1).replace(/-/g, '')}`;
    }
    const p = new URLSearchParams({ action: 'TEMPLATE', text: ev.nombre, dates, ctz: 'America/Santiago',
      location: [ev.lugar, ev.comuna, 'Santiago'].filter(Boolean).join(', '),
      details: [ev.descripcion, urlSegura(ev.fuente_url)].filter(Boolean).join('\n') });
    return 'https://calendar.google.com/calendar/render?' + p.toString();
  }

  function reemplazar(ev) {
    const i = st.eventos.findIndex((e) => e.id === ev.id);
    if (i >= 0) st.eventos[i] = ev; else st.eventos.push(ev);
    if (!demo()) guardarJSON(LS.eventos, st.eventos);
  }

  /* ---------------- Ficha (borrador / edición) ---------------- */
  function abrirFicha(ev, edicion = false) {
    st.borrador = { ...ev };
    const f = $('#form-ficha');
    f.reset();
    $('#ficha-titulo').textContent = edicion ? 'Editar evento' : 'Revisa la ficha';
    $('#btn-guardar').textContent = edicion ? 'Guardar cambios' : 'Guardar en billetera';
    for (const k of ['nombre', 'fecha_inicio', 'fecha_fin', 'horario', 'lugar', 'comuna', 'organizador', 'descripcion', 'fuente_url', 'categoria']) {
      f.elements[k].value = ev[k] || '';
    }
    // Evento de un solo día: "Hasta" toma la misma fecha de inicio.
    const unDia = !ev.fecha_fin || ev.fecha_fin === ev.fecha_inicio;
    if (unDia) f.elements.fecha_fin.value = ev.fecha_inicio || '';
    f.elements.fecha_inicio.dataset.previa = ev.fecha_inicio || '';
    $('#c-gratis').checked = ev.precio === 'gratis';
    $('#c-precio').value = ev.precio === 'gratis' ? '' : (ev.precio || '');
    $('#c-precio').disabled = ev.precio === 'gratis';
    $$('input[name=publico]', f).forEach((c) => { c.checked = (ev.publico || []).includes(c.value); });
    const revisar = (ev.campos_a_revisar || []).filter((c) => !(c === 'fecha_fin' && unDia));
    $$('[data-campo]', f).forEach((el) => el.classList.toggle('revisar', revisar.includes(el.dataset.campo)));
    const aviso = $('#ficha-aviso');
    if (st.aviso) { aviso.hidden = false; aviso.textContent = st.aviso; st.aviso = ''; }
    else if (revisar.length && !edicion) { aviso.hidden = false; aviso.textContent = `Gemini no está seguro de ${revisar.length === 1 ? '1 dato' : revisar.length + ' datos'}. Están marcados en amarillo.`; }
    else aviso.hidden = true;
    const img = $('#ficha-img');
    const src = st.previa || imgSegura(ev.miniatura);
    img.hidden = !src; if (src) img.src = src;
    // Al descartar una lectura se vuelve a la billetera, no a la pantalla "Leyendo…".
    if (location.hash === '#/leyendo') history.replaceState(null, '', '#/');
    navegar('#/ficha');
  }

  function leerFicha() {
    const f = $('#form-ficha'), b = st.borrador || {};
    const ev = { ...b };
    for (const k of ['nombre', 'fecha_inicio', 'fecha_fin', 'horario', 'lugar', 'comuna', 'organizador', 'descripcion', 'fuente_url', 'categoria']) ev[k] = f.elements[k].value.trim();
    ev.precio = $('#c-gratis').checked ? 'gratis' : $('#c-precio').value.replace(/[^\d]/g, '');
    ev.publico = $$('input[name=publico]:checked', f).map((c) => c.value);
    // Lo que el usuario tocó ya no queda marcado para revisar.
    ev.campos_a_revisar = $$('[data-campo].revisar', f).map((el) => el.dataset.campo);
    ev.estado = 'guardado';
    return ev;
  }

  function prepararFicha() {
    const f = $('#form-ficha');
    f.addEventListener('input', (e) => { e.target.closest('[data-campo]')?.classList.remove('revisar'); });
    // Si "Hasta" seguía igual a la fecha de inicio (o queda antes), se mueve junto con ella.
    $('#c-fecha_inicio').addEventListener('change', (e) => {
      const ini = e.target.value, fin = $('#c-fecha_fin');
      if (!fin.value || fin.value === e.target.dataset.previa || fin.value < ini) fin.value = ini;
      e.target.dataset.previa = ini;
    });
    $('#c-gratis').addEventListener('change', (e) => { $('#c-precio').disabled = e.target.checked; if (e.target.checked) $('#c-precio').value = ''; });
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      const ev = leerFicha();
      if (!ev.nombre) { $('#c-nombre').focus(); snack('Ponle un nombre al evento'); return; }
      if (ev.fecha_fin && ev.fecha_inicio && ev.fecha_fin < ev.fecha_inicio) { snack('La fecha final es anterior a la inicial'); return; }
      const btn = $('#btn-guardar'); btn.disabled = true;
      try {
        const guardado = await api('save', { evento: ev });
        reemplazar(guardado);
        st.previa = null; st.borrador = null;
        snack('Guardado en tu billetera');
        history.replaceState(null, '', '#/');
        navegar('#/evento/' + encodeURIComponent(guardado.id));
      } catch (err) { manejarError(err); }
      finally { btn.disabled = false; }
    });
  }

  /* ---------------- Entradas: imagen, link, compartir ---------------- */
  // La imagen se lee en segundo plano: se vuelve de inmediato a la billetera con una tarjeta
  // "Leyendo…", y cuando Gemini termina el evento se guarda solo (marcado si hay dudas en lo crítico).
  async function procesarImagen(file, extra = {}) {
    if (!file || !file.type.startsWith('image/')) { snack('Eso no parece una imagen'); return; }
    let mini = '';
    try { mini = await miniatura(file); } catch { /* sin miniatura */ }
    const p = nuevoPendiente({ extra, mini });
    try {
      const grande = await reducir(file, 1280, 0.8);
      p.previa = grande.dataUrl;
      const ficha = await api('extractImage', { base64: grande.base64, mime: 'image/jpeg', texto: extra.texto || '', url: extra.url || '' });
      ficha.miniatura = p.mini;
      await guardarLeido(p, ficha);
    } catch (e) { fallaPendiente(p, e); }
    if (location.hash === '#/' || location.hash === '') pintarLista();
  }

  // Crea la tarjeta "Leyendo…" y vuelve a la billetera; la lectura sigue en segundo plano.
  function nuevoPendiente(datos) {
    const p = { pid: 'p' + Date.now() + Math.random().toString(36).slice(2, 6), estado: 'leyendo', mini: '', extra: {}, ...datos };
    st.pendientes.unshift(p);
    history.replaceState(null, '', '#/');
    navegar('#/', true);
    pintarLista();
    return p;
  }
  function fallaPendiente(p, e) {
    const sesion = e.message === 'NECESITA_SESION' || e.code === 401;
    Object.assign(p, { estado: 'error', error: sesion ? 'Tu sesión de Google venció' : (e.message || '') });
    if (sesion) manejarError(e);
  }
  // Guarda lo que leyó Gemini (o deja la tarjeta para revisar si no parece un evento).
  async function guardarLeido(p, ficha) {
    if (ficha.es_evento === false || !ficha.nombre) {
      Object.assign(p, { estado: 'no-evento', ficha });
    } else {
      const unDia = !ficha.fecha_fin || ficha.fecha_fin === ficha.fecha_inicio;
      const ev = { ...ficha, fecha_fin: unDia ? (ficha.fecha_inicio || '') : ficha.fecha_fin, estado: 'guardado',
        campos_a_revisar: (ficha.campos_a_revisar || []).filter((c) => !(c === 'fecha_fin' && unDia)) };
      delete ev.es_evento;
      const guardado = await api('save', { evento: ev });
      reemplazar(guardado);
      st.pendientes = st.pendientes.filter((x) => x !== p);
      const dudas = (guardado.campos_a_revisar || []).some((c) => CRITICOS.includes(c));
      const ver = () => navegar('#/evento/' + encodeURIComponent(guardado.id));
      if (demo()) snack(`Modo demostración: “${guardado.nombre}” no se guardó en tu hoja. Conecta tu script en Ajustes.`, 'Ver', ver);
      else if (!pasaFiltros(guardado)) snack(`“${guardado.nombre}” quedó en tu billetera, pero no aparece con el filtro actual${guardado.fecha_inicio ? ' (fecha leída: ' + fechaCorta(guardado.fecha_inicio) + ' ' + guardado.fecha_inicio.slice(0, 4) + ')' : ''}.`, 'Ver', ver);
      else snack(`“${guardado.nombre}” quedó en tu billetera${dudas ? '. Revisa el día, la hora o la comuna.' : '.'}`, 'Ver', ver);
    }
  }

  // Pide una captura cuando el link no se puede leer (Instagram, páginas que bloquean la lectura).
  function pedirCaptura(url, motivo) {
    st.pendienteUrl = url;
    navegar('#/nuevo', true);
    $('#in-url').value = url;
    const av = $('#nuevo-aviso'); av.textContent = motivo + ' Pega (Cmd+V) o sube una captura del evento.'; av.hidden = false;
  }

  // El link también se lee en segundo plano: se vuelve a la billetera con una tarjeta "Leyendo el link…".
  async function procesarUrl(url, texto = '') {
    // Instagram no deja leer posts ni historias sin sesión: se pide la captura de una vez.
    if (/^https?:\/\/([^/?#]+\.)?(instagram\.com|instagr\.am)([/?#]|$)/i.test(url)) {
      pedirCaptura(url, 'Instagram no deja leer publicaciones ni historias desde un link.');
      return;
    }
    $('#in-url').value = '';
    const p = nuevoPendiente({ link: url, extra: { url, texto } });
    try {
      const r = await api('extractUrl', { url, texto });
      if (r.necesitaCaptura) Object.assign(p, { estado: 'captura', error: r.motivo || 'No se pudo leer esta página.' });
      else await guardarLeido(p, r);
    } catch (e) { fallaPendiente(p, e); }
    if (location.hash === '#/' || location.hash === '') pintarLista();
  }

  // Lo que envía la extensión de Chrome llega a esta pestaña (sessionStorage + evento), nunca a otra página.
  let esperaExtension = null;
  function recibirExtension() {
    const leer = () => {
      const crudo = sessionStorage.getItem('ev.extension');
      if (!crudo) return false;
      sessionStorage.removeItem('ev.extension');
      window.removeEventListener('ev-extension', alLlegar); clearTimeout(esperaExtension);
      let d = {};
      try { d = JSON.parse(crudo) || {}; } catch { /* datos dañados */ }
      const url = /^https?:\/\//i.test(d.url || '') ? String(d.url) : '';
      const titulo = String(d.titulo || '').slice(0, 300);
      const img = /^data:image\/(jpeg|png);base64,/.test(d.imagen || '') ? d.imagen : '';
      if (img) {
        const [cab, b64] = img.split(',');
        const tipo = cab.slice(5, cab.indexOf(';'));
        const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
        procesarImagen(new File([bytes], 'captura.' + tipo.split('/')[1], { type: tipo }), { url, texto: titulo });
      } else if (url) procesarUrl(url, titulo);
      else { snack('No llegó nada desde la extensión'); navegar('#/', true); }
      return true;
    };
    const alLlegar = () => leer();
    if (leer()) return;
    window.addEventListener('ev-extension', alLlegar);
    clearTimeout(esperaExtension);
    esperaExtension = setTimeout(() => {
      window.removeEventListener('ev-extension', alLlegar);
      if (location.hash === '#/extension') { snack('No llegó nada desde la extensión'); navegar('#/', true); }
    }, 20000);
  }

  async function revisarCompartido() {
    if (!('caches' in window)) return;
    const cache = await caches.open('share-inbox');
    const r = await cache.match('./inbox/datos');
    if (!r) { navegar('#/nuevo', true); return; }
    const datos = await r.json();
    let archivo = null;
    if (datos.imagen) {
      const ri = await cache.match('./inbox/imagen');
      if (ri) archivo = new File([await ri.blob()], datos.imagen.nombre, { type: datos.imagen.tipo });
    }
    await cache.delete('./inbox/datos'); await cache.delete('./inbox/imagen');
    const texto = [datos.title, datos.text].filter(Boolean).join(' ');
    const url = datos.url || (texto.match(/https?:\/\/[^\s]+/) || [])[0] || '';
    if (archivo) return procesarImagen(archivo, { texto, url });
    if (url) return procesarUrl(url, texto);
    st.aviso = 'Recibí solo texto. Revisa y completa la ficha.';
    abrirFicha({ descripcion: texto.slice(0, 1000), campos_a_revisar: ['nombre', 'fecha_inicio'] });
  }

  function cargarImagen(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => { resolve(img); URL.revokeObjectURL(url); };
      img.onerror = () => { reject(new Error('No se pudo abrir la imagen')); URL.revokeObjectURL(url); };
      img.src = url;
    });
  }
  async function reducir(file, max, q) {
    const img = await cargarImagen(file);
    const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas');
    c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    const dataUrl = c.toDataURL('image/jpeg', q);
    return { dataUrl, base64: dataUrl.split(',')[1] };
  }
  async function miniatura(file) {
    // Pequeña (cabe en una celda de Sheets) y cuadrada para la tarjeta.
    const img = await cargarImagen(file);
    const lado = Math.min(img.naturalWidth, img.naturalHeight);
    const c = document.createElement('canvas'); c.width = c.height = 240;
    c.getContext('2d').drawImage(img, (img.naturalWidth - lado) / 2, 0, lado, lado, 0, 0, 240, 240);
    for (const q of [0.7, 0.55, 0.4]) { const d = c.toDataURL('image/jpeg', q); if (d.length < 40000) return d; }
    return '';
  }

  /* ---------------- Ajustes ---------------- */
  function prepararAjustes() {
    const f = $('#form-ajustes');
    f.addEventListener('submit', (e) => {
      e.preventDefault();
      const scriptUrl = limpiarDato($('#a-url').value), clientId = limpiarId($('#a-client').value);
      $('#a-url').value = scriptUrl; $('#a-client').value = clientId;
      if (scriptUrl && !URL_SCRIPT.test(scriptUrl)) { estado('La URL debe ser la del despliegue y terminar en /exec.'); return; }
      if (clientId && !ID_CLIENTE.test(clientId)) { estado('El ID de cliente no tiene el formato esperado: números, un guion, letras y números, y termina en .apps.googleusercontent.com. Revisa que el teclado no haya cambiado letras.'); return; }
      const cambioCliente = clientId !== st.config.clientId;
      st.config = { scriptUrl, clientId, secret: $('#a-secret').value };
      guardarJSON(LS.config, st.config);
      if (cambioCliente) { gsiListo = null; borrarSesion(true); }
      st.cargado = false;
      estado('Guardado.');
      pintarAjustes();
      cargarEventos();
    });
    $('#btn-probar').addEventListener('click', async () => {
      estado('Probando…');
      try { const r = await api('ping'); estado('Conexión correcta como ' + r.email + '.'); }
      catch (e) {
        estado(e.message === 'NECESITA_SESION' ? 'Primero inicia sesión con el botón de Google.' : 'Falló: ' + e.message);
      }
    });
    $('#btn-pasar').addEventListener('click', mostrarConfigQR);
    $('#btn-salir').addEventListener('click', () => {
      borrarSesion(true); clearTimeout(renovarT);
      if (window.google?.accounts?.id) google.accounts.id.disableAutoSelect();
      pintarCuenta(); estado('Sesión cerrada en este teléfono.');
    });
  }
  const estado = (t) => { $('#a-estado').textContent = t; };

  // Quita espacios, saltos de línea y caracteres invisibles que se cuelan al copiar y pegar en el teléfono.
  const limpiarDato = (v) => String(v || '').replace(/[\s\u200B-\u200D\u2060\uFEFF]/g, '');
  // El ID de cliente no es una URL: se quita un "https://" o una "/" final si se pegaron por error.
  const limpiarId = (v) => limpiarDato(v).replace(/^https?:\/\//i, '').replace(/\/+$/, '').toLowerCase();
  const URL_SCRIPT = /^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/;
  const ID_CLIENTE = /^\d+-[a-z0-9]+\.apps\.googleusercontent\.com$/;

  // Link de configuración para pasar la URL del script y el ID de cliente a otro dispositivo.
  // Los datos van después del "#", así que no llegan a ningún servidor. La clave de respaldo no se incluye.
  function linkConfig() {
    const json = new TextEncoder().encode(JSON.stringify({ u: st.config.scriptUrl, c: st.config.clientId }));
    const b64 = btoa(String.fromCharCode(...json)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    return location.href.split('#')[0] + '#/config/' + b64;
  }
  function leerLinkConfig(h) {
    try {
      const b64 = h.slice('#/config/'.length).replace(/-/g, '+').replace(/_/g, '/');
      const o = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))));
      const u = limpiarDato(o.u), c = limpiarId(o.c);
      return URL_SCRIPT.test(u) && ID_CLIENTE.test(c) ? { u, c } : null;
    } catch { return null; }
  }
  let qrListo = null;
  function cargarQR() {
    qrListo = qrListo || new Promise((ok, mal) => {
      const s = document.createElement('script'); s.src = 'qrcode.js';
      s.onload = () => ok(); s.onerror = () => { qrListo = null; mal(new Error('No se pudo cargar el generador de QR')); };
      document.head.appendChild(s);
    });
    return qrListo;
  }
  async function mostrarConfigQR() {
    const caja = $('#a-qr');
    if (!caja.hidden) { caja.hidden = true; return; }
    const link = linkConfig();
    $('#a-qr-img').innerHTML = '';
    try {
      await cargarQR();
      const q = qrcode(0, 'M'); q.addData(link); q.make();
      $('#a-qr-img').innerHTML = q.createSvgTag({ cellSize: 5, margin: 4, scalable: true });
    } catch (e) { estado(e.message); }
    caja.hidden = false;
    $('#a-qr-copiar').onclick = async () => {
      try { await navigator.clipboard.writeText(link); snack('Link de configuración copiado'); }
      catch { snack('No se pudo copiar el link'); }
    };
  }
  function pintarAjustes() {
    $('#a-url').value = st.config.scriptUrl; $('#a-client').value = st.config.clientId; $('#a-secret').value = st.config.secret || '';
    $('#a-pasar').hidden = !(st.config.scriptUrl && st.config.clientId);
    $('#a-qr').hidden = true;
    if (st.configRecibida) {
      $('#a-url').value = st.configRecibida.u; $('#a-client').value = st.configRecibida.c;
      st.configRecibida = null;
      estado('Se cargaron los datos desde el link de configuración. Revísalos y toca Guardar; luego inicia sesión con Google.');
    }
    pintarCuenta();
    if (st.config.clientId) {
      cargarGSI().then(() => {
        google.accounts.id.renderButton($('#gsi-btn'), { theme: matchMedia('(prefers-color-scheme: dark)').matches ? 'filled_black' : 'outline', size: 'large', shape: 'pill', text: 'signin_with', locale: 'es-419' });
      }).catch((e) => estado(e.message));
    } else $('#gsi-btn').innerHTML = '';
  }
  function pintarCuenta() {
    const el = $('#a-cuenta'); if (!el) return;
    el.textContent = demo() ? 'Modo demostración: aún no conectas tu script.' : (st.token ? 'Sesión iniciada como ' + st.email : st.email ? 'La sesión de ' + st.email + ' se renueva sola al usar la app.' : 'Sin sesión iniciada.');
  }

  /* ---------------- Navegación ---------------- */
  const VISTAS = ['wallet', 'nuevo', 'leyendo', 'ficha', 'detalle', 'ajustes'];
  function navegar(hash, reemplazar = false) {
    if (location.hash !== hash) { reemplazar ? history.replaceState(null, '', hash) : history.pushState(null, '', hash); }
    render();
  }
  function mostrar(v) { VISTAS.forEach((x) => { $('#v-' + x).hidden = x !== v; }); window.scrollTo(0, 0); }
  function render() {
    const h = location.hash || '#/';
    if (h.startsWith('#/config/')) {
      const cfg = leerLinkConfig(h);
      if (cfg) st.configRecibida = cfg; else snack('El link de configuración no es válido');
      navegar('#/ajustes', true); return;
    }
    if (h.startsWith('#/evento/')) { mostrar('detalle'); pintarDetalle(decodeURIComponent(h.slice(9))); return; }
    switch (h) {
      case '#/nuevo': mostrar('nuevo'); break;
      case '#/leyendo': mostrar('leyendo'); break;
      case '#/ficha': if (!st.borrador) { navegar('#/', true); return; } mostrar('ficha'); break;
      case '#/ajustes': mostrar('ajustes'); pintarAjustes(); break;
      case '#/extension': mostrar('leyendo'); $('#leyendo-txt').textContent = 'Recibiendo desde la extensión…'; recibirExtension(); break;
      case '#/compartido': mostrar('leyendo'); history.replaceState(null, '', '#/'); history.pushState(null, '', '#/leyendo'); revisarCompartido().catch((e) => { if (!manejarError(e)) navegar('#/nuevo', true); }); break;
      default: mostrar('wallet'); pintarLista();
    }
  }
  function volver() { if (history.length > 1 && location.hash !== '#/') history.back(); else navegar('#/', true); }

  /* ---------------- UI compartida ---------------- */
  let snackT;
  function snack(t, accion, fn) {
    const s = $('#snackbar'); s.textContent = ''; s.hidden = false;
    const span = document.createElement('span'); span.textContent = t; s.appendChild(span);
    if (accion) {
      const b = document.createElement('button'); b.type = 'button'; b.className = 'btn text'; b.textContent = accion;
      b.onclick = () => { s.hidden = true; fn(); }; s.appendChild(b);
    }
    clearTimeout(snackT); snackT = setTimeout(() => { s.hidden = true; }, accion ? 8000 : 4000);
  }
  function mostrarBanner(txt, accion, fn) {
    const b = $('#banner'); b.hidden = false; b.innerHTML = `<span>${esc(txt)}</span>`;
    if (accion) { const btn = document.createElement('button'); btn.className = 'btn text'; btn.textContent = accion; btn.onclick = fn; b.appendChild(btn); }
  }
  function ocultarBanner() { $('#banner').hidden = true; }

  /* ---------------- Arranque ---------------- */
  function init() {
    prepararFiltros(); prepararFicha(); prepararAjustes();
    $('#btn-nuevo').addEventListener('click', () => { $('#nuevo-aviso').hidden = true; navegar('#/nuevo'); });
    $('#btn-ajustes').addEventListener('click', () => navegar('#/ajustes'));
    $$('[data-back]').forEach((b) => b.addEventListener('click', volver));
    $('#lista').addEventListener('click', (e) => {
      const p = e.target.closest('.pase');
      if (!p) return;
      if (p.dataset.pid) abrirPendiente(p.dataset.pid);
      else navegar('#/evento/' + encodeURIComponent(p.dataset.id));
    });
    $('#btn-editar').addEventListener('click', () => st.actual && abrirFicha(st.actual, true));
    $('#btn-compartir').addEventListener('click', () => st.actual && abrirCompartir(st.actual));
    $('#c-whatsapp').addEventListener('click', () => $('#dlg-compartir').close());
    $('#c-cerrar').addEventListener('click', () => $('#dlg-compartir').close());
    $('#dlg-compartir').addEventListener('click', (e) => { if (e.target === e.currentTarget) e.currentTarget.close(); });
    $('#btn-archivar').addEventListener('click', async () => {
      if (!st.actual || !confirm('¿Archivar este evento? Se quita de la billetera y se borra su recordatorio.')) return;
      try { await api('delete', { id: st.actual.id }); st.eventos = st.eventos.filter((e) => e.id !== st.actual.id); if (!demo()) guardarJSON(LS.eventos, st.eventos); snack('Evento archivado'); navegar('#/', true); }
      catch (e) { manejarError(e); }
    });
    const alElegir = (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) procesarImagen(f, { url: st.pendienteUrl || '' }); st.pendienteUrl = ''; ocultarBanner(); };
    $('#in-imagen').addEventListener('change', alElegir);
    $('#in-imagen-2').addEventListener('change', alElegir);
    $('#in-camara').addEventListener('change', alElegir);
    $('#form-link').addEventListener('submit', (e) => { e.preventDefault(); const u = $('#in-url').value.trim(); if (u) procesarUrl(u); });
    $('#btn-pegar').addEventListener('click', async () => {
      // Primero busca una imagen (captura) en el portapapeles; si no hay, un link.
      try {
        if (navigator.clipboard.read) {
          for (const item of await navigator.clipboard.read()) {
            const tipo = item.types.find((t) => t.startsWith('image/'));
            if (tipo) { const b = await item.getType(tipo); procesarImagen(new File([b], 'captura.' + tipo.split('/')[1], { type: tipo })); return; }
          }
        }
      } catch { /* sin permiso para leer imágenes: se intenta con texto */ }
      try { const t = await navigator.clipboard.readText(); const u = (t.match(/https?:\/\/[^\s]+/) || [])[0]; if (u) $('#in-url').value = u; else snack('No hay un link ni una captura en el portapapeles'); }
      catch { snack('Usa Cmd+V o Ctrl+V para pegar'); }
    });
    // Pegar una captura (Cmd+V / Ctrl+V) o soltar una imagen en "Nuevo evento".
    const imagenDe = (lista) => [...(lista || [])].map((x) => (x.getAsFile ? (x.kind === 'file' ? x.getAsFile() : null) : x)).find((f) => f && f.type.startsWith('image/'));
    document.addEventListener('paste', (e) => {
      if (location.hash !== '#/nuevo') return;
      const f = imagenDe(e.clipboardData && e.clipboardData.items);
      if (f) { e.preventDefault(); procesarImagen(f); return; }
      if (e.target === $('#in-url')) return;
      const u = ((e.clipboardData && e.clipboardData.getData('text')) || '').match(/https?:\/\/[^\s]+/);
      if (u) { e.preventDefault(); $('#in-url').value = u[0]; }
    });
    const zona = $('#v-nuevo');
    ['dragenter', 'dragover'].forEach((t) => zona.addEventListener(t, (e) => { if ([...e.dataTransfer.types].includes('Files')) { e.preventDefault(); zona.classList.add('soltando'); } }));
    ['dragleave', 'drop'].forEach((t) => zona.addEventListener(t, () => zona.classList.remove('soltando')));
    zona.addEventListener('drop', (e) => { const f = imagenDe(e.dataTransfer.files); if (f) { e.preventDefault(); procesarImagen(f); } });
    $('#btn-manual').addEventListener('click', () => { st.previa = null; abrirFicha({ campos_a_revisar: [] }); });
    window.addEventListener('popstate', render);

    if (demo()) mostrarBanner('Modo demostración con eventos de ejemplo. Conecta tu script en Ajustes.', 'Ajustes', () => navegar('#/ajustes'));
    render();
    if (location.hash !== '#/compartido' && !location.hash.startsWith('#/config/')) cargarEventos();

    if ('serviceWorker' in navigator) {
      const habiaControlador = !!navigator.serviceWorker.controller;
      navigator.serviceWorker.register('sw.js').then((reg) => {
        // Al volver a la app se revisa si hay una versión nueva publicada.
        document.addEventListener('visibilitychange', () => { if (!document.hidden) reg.update().catch(() => {}); });
      }).catch(console.error);
      // Cuando la versión nueva toma el control, se recarga una vez (salvo que haya una lectura en curso).
      let recargando = false;
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (!habiaControlador || recargando || st.pendientes.some((p) => p.estado === 'leyendo')) return;
        recargando = true;
        location.reload();
      });
    }
  }

  init();
})();
