/* Billetera de eventos · vista pública de un evento compartido (solo lectura, sin sesión). */
(() => {
  'use strict';
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const cap = (s) => s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
  const urlSegura = (u) => /^https:\/\//i.test(u || '') ? u : '';
  const iso = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || '') ? s : '';
  const ICONO_CAT = { 'música': 'ph-music-notes', 'teatro': 'ph-mask-happy', 'exposición': 'ph-palette', 'cine': 'ph-film-slate', 'danza': 'ph-person-simple-tai-chi', 'feria': 'ph-storefront', 'gastronomía': 'ph-fork-knife', 'deporte': 'ph-person-simple-run', 'taller': 'ph-paint-brush', 'charla': 'ph-microphone-stage', 'infantil': 'ph-balloon', 'fiesta': 'ph-confetti', 'otro': 'ph-ticket' };

  function parseISO(s) { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); }
  function fechaLarga(ev) {
    if (!ev.fecha_inicio) return 'Por confirmar';
    const f = (s) => parseISO(s).toLocaleDateString('es-CL', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    return ev.fecha_fin && ev.fecha_fin !== ev.fecha_inicio ? `${f(ev.fecha_inicio)} al ${f(ev.fecha_fin)}` : f(ev.fecha_inicio);
  }
  const precioTxt = (p) => p === 'gratis' ? 'Gratis' : (/^\d+$/.test(String(p || '')) ? '$' + Number(p).toLocaleString('es-CL') : '');

  function linkOrganizador(o) {
    o = String(o || '').trim();
    const arroba = o.match(/(?:^|\s)@([A-Za-z0-9._]{2,30})\b/);
    if (arroba) return 'https://www.instagram.com/' + arroba[1].replace(/\.$/, '') + '/';
    const web = o.match(/\b((?:https?:\/\/)?(?:[a-z0-9-]+\.)+[a-z]{2,}(?:\/[^\s]*)?)/i);
    if (web) return urlSegura(/^https?:\/\//i.test(web[1]) ? web[1].replace(/^http:/i, 'https:') : 'https://' + web[1]);
    return '';
  }
  function sumarDia(s) { const d = parseISO(s); d.setDate(d.getDate() + 1); return d.getFullYear() + String(d.getMonth() + 1).padStart(2, '0') + String(d.getDate()).padStart(2, '0'); }
  function linkCalendar(ev, aqui) {
    const d = ev.fecha_inicio.replace(/-/g, '');
    const m = (ev.horario || '').match(/(\d{1,2})[:.h](\d{2})?/);
    let dates;
    if (m) {
      const hh = String(m[1]).padStart(2, '0'), mm = m[2] || '00';
      const finH = String(Math.min(23, Number(m[1]) + 2)).padStart(2, '0');
      dates = `${d}T${hh}${mm}00/${d}T${finH}${mm}00`;
    } else dates = `${d}/${sumarDia(ev.fecha_inicio)}`;
    const p = new URLSearchParams({ action: 'TEMPLATE', text: ev.nombre, dates, ctz: 'America/Santiago',
      location: [ev.lugar, ev.comuna, 'Santiago'].filter(Boolean).join(', '),
      details: [ev.descripcion, urlSegura(ev.fuente_url) || aqui].filter(Boolean).join('\n') });
    return 'https://calendar.google.com/calendar/render?' + p.toString();
  }

  const CATS = Object.keys(ICONO_CAT);
  const PALETA = ['#C2255C', '#9C2F6E', '#862E9C', '#5F3DC4', '#3B5BDB', '#1864AB', '#0B7A75', '#2B8A3E', '#A85A00', '#D9480F', '#343A40'];
  const bytesDe = (b) => Uint8Array.from(atob(b.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

  // El link trae los datos en base64url: "z" + lista comprimida, "a" + lista sin comprimir,
  // o (links antiguos) un objeto JSON con claves cortas. Todo se valida y se escapa.
  // Link corto: la clave se consulta al script (solo devuelve los datos públicos de ese evento).
  async function consultarClave(clave) {
    const cfg = await (await fetch('publico.json', { cache: 'no-store' })).json();
    if (!/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(cfg.script || '')) throw new Error('config');
    const res = await fetch(cfg.script, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ action: 'verCompartido', payload: { clave } }), redirect: 'follow' });
    const r = await res.json();
    if (!r.ok) throw new Error(r.error || 'no disponible');
    const d = r.data;
    return { n: d.nombre, fi: d.fecha_inicio, ff: d.fecha_fin, h: d.horario, l: d.lugar, c: d.comuna, p: d.precio, k: d.categoria,
      o: d.organizador, d: d.descripcion, pu: d.publico, u: d.fuente_url, col: d.color };
  }

  async function decodificar() {
    const h = location.hash.slice(1);
    if (/^[A-Za-z0-9]{10}$/.test(h)) return consultarClave(h);
    if (h[0] === 'z' || h[0] === 'a') {
      let bytes = bytesDe(h.slice(1));
      if (h[0] === 'z') {
        const s = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
        bytes = new Uint8Array(await new Response(s).arrayBuffer());
      }
      const x = JSON.parse(new TextDecoder().decode(bytes));
      return { n: x[0], fi: x[1], ff: x[2], h: x[3], l: x[4], c: x[5], p: x[6], k: CATS[x[7]] || 'otro', o: x[8], d: x[9],
        pu: String(x[10] || '').split(',').filter(Boolean), u: x[11], col: PALETA[x[12]] || '' };
    }
    return JSON.parse(new TextDecoder().decode(bytesDe(h)));
  }

  async function leer() {
    try {
      const o = await decodificar();
      const t = (v, n) => String(v || '').slice(0, n);
      const ev = {
        nombre: t(o.n, 200), fecha_inicio: iso(o.fi), fecha_fin: iso(o.ff), horario: t(o.h, 60),
        lugar: t(o.l, 200), comuna: t(o.c, 60), precio: t(o.p, 12), categoria: ICONO_CAT[o.k] ? o.k : 'otro',
        organizador: t(o.o, 200), descripcion: t(o.d, 1000),
        publico: Array.isArray(o.pu) ? o.pu.filter((x) => ['familiar', 'adultos', 'niños'].includes(x)) : [],
        fuente_url: urlSegura(t(o.u, 1000)), color: /^#[0-9a-f]{6}$/i.test(o.col || '') ? o.col : ''
      };
      return ev.nombre ? ev : null;
    } catch { return null; }
  }

  async function pintar() {
    $('#evento').innerHTML = '<p class="body-m muted">Cargando el evento…</p>';
    const ev = await leer();
    if (!ev) {
      $('#evento').innerHTML = '<div class="banner warn"><span>Este link ya no está disponible o no trae un evento válido. Pide que te lo compartan de nuevo.</span></div>';
      return;
    }
    document.title = ev.nombre + ' · Evento compartido';
    const aqui = location.href;
    const precio = precioTxt(ev.precio);
    const fuente = ev.fuente_url || linkOrganizador(ev.organizador);
    const buscar = 'https://www.google.com/search?q=' + encodeURIComponent([ev.nombre, ev.organizador, ev.lugar, ev.comuna].filter(Boolean).join(' '));
    const mapsQ = [ev.lugar, ev.comuna, 'Santiago, Chile'].filter(Boolean).join(', ');
    const ico = ICONO_CAT[ev.categoria];
    $('#evento').innerHTML = `
      <article class="pase-grande cat-${esc(ev.categoria)}"${ev.color ? ` style="--bg: ${ev.color}"` : ''}>
        <div class="encabezado"><span class="avatar" aria-hidden="true"><svg class="ph"><use href="#${ico}"/></svg></span>
          <span class="label-m">${esc([cap(ev.categoria), ev.comuna].filter(Boolean).join(' · '))}</span></div>
        <h2 class="nombre">${esc(ev.nombre)}</h2>
        <div class="datos">
          <div class="dato full"><span class="k">Fecha</span><span class="v">${esc(cap(fechaLarga(ev)))}</span></div>
          <div class="dato"><span class="k">Horario</span><span class="v">${esc(ev.horario || 'Por confirmar')}</span></div>
          ${precio ? `<div class="dato"><span class="k">Precio</span><span class="v">${esc(precio)}</span></div>` : ''}
          <div class="dato full"><span class="k">Lugar</span><span class="v">${esc([ev.lugar, ev.comuna].filter(Boolean).join(', ') || 'Por confirmar')}</span></div>
          ${ev.organizador ? `<div class="dato full"><span class="k">Organiza</span><span class="v">${esc(ev.organizador)}</span></div>` : ''}
          ${ev.publico.length ? `<div class="dato full"><span class="k">Público</span><span class="v">${esc(ev.publico.map(cap).join(', '))}</span></div>` : ''}
        </div>
        ${ev.descripcion ? `<div class="sep"></div><p class="desc">${esc(ev.descripcion)}</p>` : ''}
      </article>
      <div class="acciones">
        ${fuente
          ? `<a class="accion" href="${esc(fuente)}" target="_blank" rel="noopener noreferrer"><svg aria-hidden="true"><use href="#i-abrir"/></svg>Ver fuente</a>`
          : `<a class="accion" href="${esc(buscar)}" target="_blank" rel="noopener noreferrer"><svg aria-hidden="true"><use href="#i-buscar"/></svg>Buscar fuente</a>`}
        <a class="accion" href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(mapsQ)}" target="_blank" rel="noopener noreferrer"><svg aria-hidden="true"><use href="#i-pin"/></svg>Abrir en Maps</a>
        <a class="accion" ${ev.fecha_inicio ? `href="${esc(linkCalendar(ev, aqui))}" target="_blank" rel="noopener noreferrer"` : 'aria-disabled="true"'}><svg aria-hidden="true"><use href="#i-calendario"/></svg>Agregar a Calendar</a>
      </div>
      <p class="body-s muted nota">Revisa la fuente antes de ir: los datos se leyeron de una publicación y pueden cambiar.</p>`;
  }

  // Íconos: se toman del mismo archivo de la app para no duplicarlos.
  fetch('index.html').then((r) => r.text()).then((html) => {
    const i = html.indexOf('<svg width="0" height="0"'), f = html.indexOf('</svg>', html.indexOf('</defs>', i));
    if (i < 0 || f < 0) return;
    const tpl = document.createElement('template');
    tpl.innerHTML = html.slice(i, f + 6);
    document.body.prepend(tpl.content);
  }).catch(() => {});

  pintar();
  addEventListener('hashchange', pintar);
})();
