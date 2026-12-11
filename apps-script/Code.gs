/**
 * Billetera de eventos · backend en Google Apps Script
 *
 * Qué hace:
 *  - Recibe llamadas de la PWA (POST con cuerpo JSON enviado como text/plain).
 *  - Acepta SOLO llamadas con un ID token de Google válido de la cuenta dueña
 *    (o, como respaldo, una clave secreta compartida si la configuras).
 *  - Lee afiches y páginas con Gemini y devuelve una ficha borrador.
 *  - Guarda los eventos en la hoja "eventos" y las capturas en una carpeta privada de Drive.
 *  - Un disparador diario crea los recordatorios en Google Calendar para los eventos marcados.
 *
 * Propiedades del script (Configuración del proyecto > Propiedades del script):
 *  OWNER_EMAIL      tu correo Google (obligatorio)
 *  CLIENT_ID        ID de cliente OAuth de tipo "Aplicación web" (obligatorio para iniciar sesión con Google)
 *  GEMINI_API_KEY   clave de Google AI Studio (obligatorio para leer afiches)
 *  GEMINI_MODEL     opcional, por defecto "gemini-flash-latest"
 *  GEMINI_THINKING  opcional, por defecto "minimal" (más rápido)
 *  SHARED_SECRET    opcional, solo respaldo si el inicio de sesión con Google no funciona
 *  SHEET_ID / FOLDER_ID  los crea el script solo la primera vez (función configurar)
 */

const COLUMNS = [
  'id', 'creado', 'nombre', 'fecha_inicio', 'fecha_fin', 'horario', 'lugar', 'comuna',
  'precio', 'publico', 'categoria', 'organizador', 'descripcion', 'fuente_url',
  'fuente_imagen', 'miniatura', 'campos_a_revisar', 'estado', 'avisar', 'anticipacion',
  'aviso_enviado', 'evento_calendario'
];
const EDITABLE = [
  'nombre', 'fecha_inicio', 'fecha_fin', 'horario', 'lugar', 'comuna', 'precio', 'publico',
  'categoria', 'organizador', 'descripcion', 'fuente_url', 'miniatura', 'campos_a_revisar',
  'estado', 'avisar', 'anticipacion'
];
const TZ = 'America/Santiago';
const CATEGORIAS = ['música', 'teatro', 'exposición', 'cine', 'danza', 'feria', 'gastronomía',
  'deporte', 'taller', 'charla', 'infantil', 'fiesta', 'otro'];
const PUBLICOS = ['familiar', 'adultos', 'niños'];

/* ------------------------------------------------------------------ */
/* Puesta en marcha: ejecuta "configurar" una vez desde el editor.     */
/* ------------------------------------------------------------------ */

function configurar() {
  const props = PropertiesService.getScriptProperties();
  let sheetId = props.getProperty('SHEET_ID');
  if (!sheetId) {
    const ss = SpreadsheetApp.create('Billetera de eventos');
    sheetId = ss.getId();
    props.setProperty('SHEET_ID', sheetId);
  }
  const ss = SpreadsheetApp.openById(sheetId);
  let sh = ss.getSheetByName('eventos');
  if (!sh) {
    sh = ss.getSheets()[0];
    sh.setName('eventos');
  }
  sh.getRange(1, 1, 1, COLUMNS.length).setValues([COLUMNS]).setFontWeight('bold');
  sh.setFrozenRows(1);
  // Todo como texto plano para que Sheets no convierta fechas ni precios.
  sh.getRange(1, 1, sh.getMaxRows(), COLUMNS.length).setNumberFormat('@');

  if (!props.getProperty('FOLDER_ID')) {
    const folder = DriveApp.createFolder('Billetera de eventos · capturas');
    props.setProperty('FOLDER_ID', folder.getId());
  }

  // Disparador diario de avisos (8:00 aprox., hora de Santiago según la zona del proyecto).
  const existe = ScriptApp.getProjectTriggers().some(t => t.getHandlerFunction() === 'revisarAvisos');
  if (!existe) {
    ScriptApp.newTrigger('revisarAvisos').timeBased().everyDays(1).atHour(8).create();
  }
  // Toca Calendar una vez para que pida el permiso ahora.
  CalendarApp.getDefaultCalendar().getName();

  Logger.log('Listo. Hoja: ' + ss.getUrl());
  Logger.log('Faltan propiedades: ' + ['OWNER_EMAIL', 'CLIENT_ID', 'GEMINI_API_KEY']
    .filter(k => !props.getProperty(k)).join(', '));
}

/* ------------------------------------------------------------------ */
/* Entrada HTTP                                                        */
/* ------------------------------------------------------------------ */

function doGet() {
  // No expone datos: solo confirma que el despliegue responde.
  return json_({ ok: true, app: 'billetera-eventos', mensaje: 'Usa POST desde la app.' });
}

function doPost(e) {
  try {
    const req = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    // Única acción pública: ver un evento que compartiste con un link corto (sin sesión).
    if (req.action === 'verCompartido') return json_({ ok: true, data: verCompartido_(req.payload || {}) });
    const user = autenticar_(req);
    const action = req.action;
    const p = req.payload || {};
    let data;
    switch (action) {
      case 'ping': data = { email: user, hora: new Date().toISOString() }; break;
      case 'list': data = listar_(); break;
      case 'extractImage': data = extraerDeImagen_(p); break;
      case 'extractUrl': data = extraerDeUrl_(p); break;
      case 'save': data = guardar_(p); break;
      case 'delete': data = borrar_(p); break;
      case 'share': data = compartir_(p); break;
      default: throw new HttpError_('Acción desconocida', 400);
    }
    return json_({ ok: true, data: data });
  } catch (err) {
    const code = err.code || 500;
    if (code >= 500) console.error(err && err.stack || err);
    return json_({ ok: false, error: String(err.message || err), code: code });
  }
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function HttpError_(msg, code) { this.message = msg; this.code = code; }
HttpError_.prototype = Object.create(Error.prototype);

/* ------------------------------------------------------------------ */
/* Autenticación                                                       */
/* ------------------------------------------------------------------ */

function autenticar_(req) {
  const props = PropertiesService.getScriptProperties();
  const owner = (props.getProperty('OWNER_EMAIL') || '').toLowerCase().trim();
  if (!owner) throw new HttpError_('Falta OWNER_EMAIL en las propiedades del script', 500);

  // 1) ID token de Google (camino principal).
  if (req.idToken) {
    const clientId = props.getProperty('CLIENT_ID');
    if (!clientId) throw new HttpError_('Falta CLIENT_ID en las propiedades del script', 500);
    const cache = CacheService.getScriptCache();
    const key = 'tok_' + Utilities.base64EncodeWebSafe(
      Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, req.idToken)).slice(0, 40);
    const hit = cache.get(key);
    if (hit) return hit;

    const res = UrlFetchApp.fetch('https://oauth2.googleapis.com/tokeninfo?id_token=' +
      encodeURIComponent(req.idToken), { muteHttpExceptions: true });
    if (res.getResponseCode() !== 200) throw new HttpError_('Sesión inválida o vencida', 401);
    const info = JSON.parse(res.getContentText());
    const iss = info.iss === 'accounts.google.com' || info.iss === 'https://accounts.google.com';
    const verified = info.email_verified === true || info.email_verified === 'true';
    const vigente = Number(info.exp) * 1000 > Date.now();
    if (!iss || info.aud !== clientId || !verified || !vigente) {
      throw new HttpError_('Sesión inválida o vencida', 401);
    }
    if (String(info.email).toLowerCase() !== owner) throw new HttpError_('Esta cuenta no tiene acceso', 403);
    const ttl = Math.max(1, Math.min(600, Math.floor((Number(info.exp) * 1000 - Date.now()) / 1000) - 30));
    cache.put(key, owner, ttl);
    return owner;
  }

  // 2) Clave compartida (solo respaldo, si la configuraste).
  const secret = props.getProperty('SHARED_SECRET');
  if (secret && req.secret && secretosIguales_(secret, String(req.secret))) return owner;

  throw new HttpError_('No autorizado', 401);
}

function secretosIguales_(a, b) {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

/* ------------------------------------------------------------------ */
/* Links cortos para compartir                                         */
/* ------------------------------------------------------------------ */
// La pestaña "compartidos" guarda solo qué evento compartiste y con qué clave.
// Quien abre el link ve los datos públicos del evento tal como están hoy.
// Para desactivar un link: escribe "no" en la columna "activo" o archiva el evento.
const COMPARTIDOS = ['clave', 'evento_id', 'color', 'creado', 'activo'];
const CAMPOS_PUBLICOS = ['nombre', 'fecha_inicio', 'fecha_fin', 'horario', 'lugar', 'comuna', 'precio',
  'categoria', 'organizador', 'descripcion', 'publico', 'fuente_url'];

function hojaCompartidos_() {
  const ss = hoja_().getParent();
  let sh = ss.getSheetByName('compartidos');
  if (!sh) {
    sh = ss.insertSheet('compartidos');
    sh.getRange(1, 1, 1, COMPARTIDOS.length).setValues([COMPARTIDOS]).setFontWeight('bold');
    sh.setFrozenRows(1);
    sh.getRange(1, 1, sh.getMaxRows(), COMPARTIDOS.length).setNumberFormat('@');
  }
  return sh;
}

function compartidos_(sh) {
  const n = sh.getLastRow() - 1;
  return n > 0 ? sh.getRange(2, 1, n, COMPARTIDOS.length).getDisplayValues() : [];
}

function compartir_(p) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const id = String(p.id || '');
    if (!filas_().some(o => o.id === id && o.estado !== 'archivado')) throw new HttpError_('No existe', 404);
    const color = /^#[0-9A-Fa-f]{6}$/.test(p.color || '') ? p.color : '';
    const sh = hojaCompartidos_();
    const filas = compartidos_(sh);
    const i = filas.findIndex(r => r[1] === id && r[4] !== 'no');
    if (i >= 0) {
      if (color && filas[i][2] !== color) sh.getRange(i + 2, 3).setValue(color);
      return { clave: filas[i][0] };
    }
    // 10 caracteres al azar (unas 10^17 combinaciones): no se puede adivinar.
    const clave = Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,
      Utilities.getUuid() + Utilities.getUuid())).replace(/[^A-Za-z0-9]/g, '').slice(0, 10);
    sh.appendRow([clave, id, color, Utilities.formatDate(new Date(), TZ, "yyyy-MM-dd'T'HH:mm:ss"), 'sí']);
    return { clave: clave };
  } finally {
    lock.releaseLock();
  }
}

function verCompartido_(p) {
  const clave = String(p.clave || '');
  const noDisponible = new HttpError_('Este link ya no está disponible', 404);
  if (!/^[A-Za-z0-9]{10}$/.test(clave)) throw noDisponible;
  const r = compartidos_(hojaCompartidos_()).find(x => x[0] === clave && x[4] !== 'no');
  if (!r) throw noDisponible;
  const ev = filas_().find(o => o.id === r[1] && o.estado !== 'archivado');
  if (!ev) throw noDisponible;
  const o = aObjeto_(ev), out = { color: r[2] };
  CAMPOS_PUBLICOS.forEach(c => { out[c] = o[c]; });
  return out;
}

/* ------------------------------------------------------------------ */
/* Hoja                                                                */
/* ------------------------------------------------------------------ */

function hoja_() {
  const id = PropertiesService.getScriptProperties().getProperty('SHEET_ID');
  if (!id) throw new HttpError_('Ejecuta primero la función "configurar" en el editor', 500);
  return SpreadsheetApp.openById(id).getSheetByName('eventos');
}

function filas_() {
  const sh = hoja_();
  const n = sh.getLastRow() - 1;
  if (n <= 0) return [];
  const values = sh.getRange(2, 1, n, COLUMNS.length).getDisplayValues();
  return values.map((row, i) => {
    const o = { _row: i + 2 };
    COLUMNS.forEach((c, j) => { o[c] = row[j]; });
    return o;
  });
}

function aObjeto_(o) {
  const out = {};
  COLUMNS.forEach(c => { out[c] = o[c] || ''; });
  out.campos_a_revisar = out.campos_a_revisar ? out.campos_a_revisar.split(',').filter(String) : [];
  out.publico = out.publico ? out.publico.split(',').filter(String) : [];
  out.avisar = out.avisar === 'sí';
  return out;
}

function listar_() {
  return filas_().filter(o => o.estado !== 'archivado').map(aObjeto_);
}

function limpiar_(v, max) {
  if (v === null || v === undefined) return '';
  if (Array.isArray(v)) v = v.join(',');
  if (typeof v === 'boolean') v = v ? 'sí' : 'no';
  return String(v).slice(0, max || 2000);
}

function guardar_(p) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const sh = hoja_();
    const ev = p.evento || {};
    if (!ev.nombre) throw new HttpError_('El evento necesita un nombre', 400);
    if (ev.fecha_inicio && !/^\d{4}-\d{2}-\d{2}$/.test(ev.fecha_inicio)) throw new HttpError_('Fecha inválida', 400);
    const existente = ev.id ? filas_().find(o => o.id === ev.id) : null;
    const row = {};
    if (existente) COLUMNS.forEach(c => { row[c] = existente[c]; });
    EDITABLE.forEach(c => {
      if (ev[c] !== undefined) row[c] = limpiar_(ev[c], c === 'miniatura' ? 45000 : 2000);
    });
    if (!existente) {
      row.id = Utilities.getUuid();
      row.creado = Utilities.formatDate(new Date(), TZ, "yyyy-MM-dd'T'HH:mm:ss");
      row.fuente_imagen = limpiar_(ev.fuente_imagen, 200);
    }
    row.estado = row.estado || 'guardado';
    // Si cambió algo relevante para el aviso, se rehace el recordatorio.
    if (existente && (existente.fecha_inicio !== row.fecha_inicio || existente.horario !== row.horario ||
      existente.anticipacion !== row.anticipacion || existente.nombre !== row.nombre || row.avisar !== 'sí')) {
      quitarRecordatorio_(row);
    }
    const values = [COLUMNS.map(c => row[c] || '')];
    if (existente) sh.getRange(existente._row, 1, 1, COLUMNS.length).setValues(values);
    else sh.appendRow(values[0]);
    SpreadsheetApp.flush();
    // Intenta crear el recordatorio de inmediato; el disparador diario es la red de seguridad.
    if (row.avisar === 'sí' && !row.aviso_enviado) {
      try { revisarAvisos(); } catch (e) { console.error(e); }
    }
    return aObjeto_(filas_().find(o => o.id === row.id));
  } finally {
    lock.releaseLock();
  }
}

function borrar_(p) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const o = filas_().find(x => x.id === p.id);
    if (!o) throw new HttpError_('No existe', 404);
    quitarRecordatorio_(o);
    const sh = hoja_();
    const col = COLUMNS.indexOf('estado') + 1;
    sh.getRange(o._row, col).setValue('archivado');
    sh.getRange(o._row, COLUMNS.indexOf('aviso_enviado') + 1, 1, 2).setValues([['', '']]);
    return { id: p.id };
  } finally {
    lock.releaseLock();
  }
}

/* ------------------------------------------------------------------ */
/* Lectura con Gemini                                                  */
/* ------------------------------------------------------------------ */

function esquema_() {
  const s = { type: 'STRING' };
  return {
    type: 'OBJECT',
    properties: {
      es_evento: { type: 'BOOLEAN' },
      nombre: s, fecha_inicio: { type: 'STRING', description: 'YYYY-MM-DD o vacío' },
      fecha_fin: { type: 'STRING', description: 'YYYY-MM-DD o vacío' },
      horario: { type: 'STRING', description: 'ej. 20:00 o 19:00–22:00' },
      lugar: s, comuna: { type: 'STRING', description: 'comuna de la Región Metropolitana o vacío' },
      precio: { type: 'STRING', description: '"gratis" solo si la fuente lo dice explícitamente (gratis, gratuito, entrada liberada); ' +
        'un monto en pesos chilenos sin puntos (ej. 15000); o vacío si no se menciona' },
      publico: { type: 'ARRAY', items: { type: 'STRING', enum: PUBLICOS } },
      categoria: { type: 'STRING', enum: CATEGORIAS },
      organizador: { type: 'STRING', description: 'quien organiza o publica, tal como aparece: @cuenta de redes, sitio web o nombre (prefiere la @cuenta o la web si se ven); no repitas el lugar; vacío si no aparece' },
      descripcion: { type: 'STRING', description: 'resumen de una o dos frases' },
      campos_a_revisar: { type: 'ARRAY', items: { type: 'STRING' },
        description: 'campos inciertos, inferidos o ausentes' }
    },
    required: ['es_evento', 'nombre', 'campos_a_revisar']
  };
}

function instrucciones_() {
  const hoy = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd (EEEE)');
  return 'Eres un asistente que extrae datos de eventos en Santiago de Chile a partir de afiches, ' +
    'capturas de redes sociales o páginas web. Hoy es ' + hoy + ' en Santiago. ' +
    'Si la fecha no indica año, asume la próxima ocurrencia a partir de hoy. ' +
    'Usa formato YYYY-MM-DD para fechas y 24 horas para horarios. ' +
    'No inventes datos: deja vacío lo que no aparezca. ' +
    'Pon en campos_a_revisar el nombre de cada campo que dejaste vacío, que dedujiste sin verlo escrito, ' +
    'o que leíste con dificultad. Responde en español. ' +
    'Ignora nombres, teléfonos o correos de personas particulares; no los incluyas.';
}

function gemini_(parts) {
  const props = PropertiesService.getScriptProperties();
  const key = props.getProperty('GEMINI_API_KEY');
  if (!key) throw new HttpError_('Falta GEMINI_API_KEY en las propiedades del script', 500);
  const model = props.getProperty('GEMINI_MODEL') || 'gemini-flash-latest';
  // Leer un afiche no necesita "pensar": el razonamiento mínimo es lo que más acelera la respuesta.
  // GEMINI_THINKING (opcional): minimal, low, medium o high. Por defecto minimal.
  const nivel = props.getProperty('GEMINI_THINKING') || 'minimal';
  const body = {
    systemInstruction: { parts: [{ text: instrucciones_() }] },
    contents: [{ role: 'user', parts: parts }],
    generationConfig: {
      responseMimeType: 'application/json',
      responseSchema: esquema_(),
      thinkingConfig: { thinkingLevel: nivel }
    }
  };
  const llamar = () => UrlFetchApp.fetch('https://generativelanguage.googleapis.com/v1beta/models/' +
    encodeURIComponent(model) + ':generateContent', {
      method: 'post', contentType: 'application/json', payload: JSON.stringify(body),
      headers: { 'x-goog-api-key': key }, muteHttpExceptions: true
    });
  let res = llamar();
  // Modelos antiguos no conocen thinkingLevel: se reintenta una vez sin esa opción.
  if (res.getResponseCode() === 400 && /thinking/i.test(res.getContentText())) {
    delete body.generationConfig.thinkingConfig;
    res = llamar();
  }
  // Gemini a veces responde "saturado" (503/500) o "demasiadas solicitudes" (429) por unos segundos:
  // se reintenta hasta dos veces con espera creciente antes de rendirse.
  for (let intento = 1; intento <= 2 && [429, 500, 503].indexOf(res.getResponseCode()) >= 0; intento++) {
    Utilities.sleep(2000 * intento);
    res = llamar();
  }
  const code = res.getResponseCode();
  if (code === 503 || code === 500) throw new HttpError_('Gemini está saturado en este momento. Intenta de nuevo en un minuto.', 503);
  if (code === 429) throw new HttpError_('Se alcanzó el límite gratuito de Gemini por ahora. Intenta más tarde o completa la ficha a mano.', 429);
  if (code !== 200) {
    console.error('Gemini ' + code + ': ' + res.getContentText().slice(0, 500));
    throw new HttpError_('Gemini no pudo leer el contenido (error ' + code + ')', 502);
  }
  const out = JSON.parse(res.getContentText());
  const text = out.candidates && out.candidates[0] && out.candidates[0].content &&
    out.candidates[0].content.parts.map(x => x.text || '').join('');
  if (!text) throw new HttpError_('Gemini no devolvió resultado', 502);
  const ficha = JSON.parse(text);
  return normalizar_(ficha);
}

function normalizar_(f) {
  const revisar = new Set((f.campos_a_revisar || []).map(String));
  ['nombre', 'fecha_inicio', 'horario', 'lugar', 'comuna', 'categoria'].forEach(c => {
    if (!f[c] || (Array.isArray(f[c]) && !f[c].length)) revisar.add(c);
  });
  ['fecha_inicio', 'fecha_fin'].forEach(c => {
    if (f[c] && !/^\d{4}-\d{2}-\d{2}$/.test(f[c])) { f[c] = ''; revisar.add(c); }
  });
  if (f.precio) {
    const pr = String(f.precio).toLowerCase();
    if (/gratis|liberad|free|gratuito/.test(pr)) f.precio = 'gratis';
    else { const n = pr.replace(/[^\d]/g, ''); f.precio = n || ''; if (!n) revisar.add('precio'); }
  }
  f.campos_a_revisar = Array.from(revisar).filter(c => COLUMNS.indexOf(c) >= 0);
  f.publico = (f.publico || []).filter(x => PUBLICOS.indexOf(x) >= 0);
  return f;
}

function extraerDeImagen_(p) {
  if (!p.base64 || !p.mime) throw new HttpError_('Falta la imagen', 400);
  if (!/^image\/(jpeg|png|webp|heic|heif)$/.test(p.mime)) throw new HttpError_('Formato de imagen no soportado', 400);
  if (p.base64.length > 8 * 1024 * 1024) throw new HttpError_('Imagen demasiado grande', 413);
  const parts = [{ inline_data: { mime_type: p.mime, data: p.base64 } },
    { text: 'Extrae los datos del evento de esta imagen.' + (p.texto ? ' Texto compartido junto a la imagen: ' + String(p.texto).slice(0, 2000) : '') }];
  const ficha = gemini_(parts);
  // Guarda la captura original en la carpeta privada de Drive.
  const folderId = PropertiesService.getScriptProperties().getProperty('FOLDER_ID');
  if (folderId) {
    const ext = p.mime.split('/')[1].replace('jpeg', 'jpg');
    const blob = Utilities.newBlob(Utilities.base64Decode(p.base64), p.mime,
      'captura-' + Utilities.formatDate(new Date(), TZ, 'yyyyMMdd-HHmmss') + '.' + ext);
    ficha.fuente_imagen = DriveApp.getFolderById(folderId).createFile(blob).getId();
  }
  if (p.url) ficha.fuente_url = p.url;
  return ficha;
}

function extraerDeUrl_(p) {
  const url = String(p.url || '').trim();
  if (!/^https?:\/\//i.test(url)) throw new HttpError_('Link inválido', 400);
  const host = url.replace(/^https?:\/\//i, '').split(/[/?#]/)[0].toLowerCase();
  // Evita que el script se use para leer direcciones internas.
  if (/^(localhost|127\.|10\.|192\.168\.|169\.254\.|0\.)/.test(host) || host.indexOf('.') < 0) {
    throw new HttpError_('Link inválido', 400);
  }
  const bloqueados = /(^|\.)(instagram\.com|facebook\.com|fb\.me|tiktok\.com|threads\.net|x\.com|twitter\.com)$/;
  const sinLectura = { necesitaCaptura: true, motivo: 'Este sitio no deja leer la publicación. Comparte o sube una captura.', fuente_url: url };

  // Instagram: la página normal pide iniciar sesión, pero la versión "embed" de un post
  // suele traer el texto del post y su imagen. Si no resulta, se pide una captura.
  const ig = /(^|\.)instagram\.com$/.test(host) && url.match(/instagram\.com\/(?:[^/?#]+\/)?(p|reel|reels|tv)\/([A-Za-z0-9_-]+)/i);
  if (ig) {
    const post = instagramEmbed_(ig[2]);
    if (!post) return sinLectura;
    const ficha = extraerDeImagen_({ base64: post.base64, mime: post.mime, url: url,
      texto: [post.texto, p.texto].filter(String).join('\n') });
    if (ficha.es_evento === false) return sinLectura;
    return ficha;
  }

  let res;
  try {
    res = UrlFetchApp.fetch(url, {
      muteHttpExceptions: true, followRedirects: true,
      headers: { 'User-Agent': 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36',
        'Accept-Language': 'es-CL,es;q=0.9' }
    });
  } catch (e) {
    return { necesitaCaptura: true, motivo: 'No se pudo abrir el link', fuente_url: url };
  }
  // Si el link es directamente una imagen (por ejemplo, la foto de un post copiada del navegador),
  // se lee igual que una captura.
  const tipo = String(res.getHeaders()['Content-Type'] || res.getHeaders()['content-type'] || '').split(';')[0].toLowerCase();
  if (res.getResponseCode() === 200 && /^image\/(jpeg|png|webp)$/.test(tipo)) {
    const bytes = res.getContent();
    if (bytes.length > 6 * 1024 * 1024) throw new HttpError_('Imagen demasiado grande', 413);
    return extraerDeImagen_({ base64: Utilities.base64Encode(bytes), mime: tipo, texto: p.texto || '', url: url });
  }
  const html = res.getResponseCode() === 200 ? res.getContentText().slice(0, 800000) : '';
  const meta = metadatos_(html);
  const texto = textoVisible_(html).slice(0, 12000);
  const pobre = (texto.length < 200 && !meta.descripcion) || /iniciar sesi[oó]n|log in|sign up/i.test(meta.titulo || '');
  if (!html || (bloqueados.test(host) && pobre)) {
    return { necesitaCaptura: true, motivo: 'Este sitio no deja leer la publicación. Comparte o sube una captura.',
      fuente_url: url, miniatura: meta.imagen || '' };
  }

  const parts = [{ text: 'Link: ' + url + '\nTítulo: ' + (meta.titulo || '') + '\nDescripción: ' +
    (meta.descripcion || '') + '\nDatos estructurados: ' + (meta.jsonld || '').slice(0, 6000) +
    '\nTexto de la página:\n' + texto + (p.texto ? '\nTexto compartido: ' + String(p.texto).slice(0, 2000) : '') }];
  // Si la página tiene imagen principal, se la pasamos también (afiches).
  if (meta.imagen) {
    try {
      const img = UrlFetchApp.fetch(meta.imagen, { muteHttpExceptions: true });
      const blob = img.getBlob();
      const mime = (blob.getContentType() || '').split(';')[0];
      if (img.getResponseCode() === 200 && /^image\/(jpeg|png|webp)$/.test(mime) && blob.getBytes().length < 4 * 1024 * 1024) {
        parts.unshift({ inline_data: { mime_type: mime, data: Utilities.base64Encode(blob.getBytes()) } });
      }
    } catch (e) { /* sin imagen */ }
  }
  const ficha = gemini_(parts);
  // En redes sociales, "no es evento" suele significar que solo llegó la pantalla de inicio de sesión.
  if (bloqueados.test(host) && ficha.es_evento === false) return sinLectura;
  ficha.fuente_url = url;
  ficha.miniatura = meta.imagen || '';
  return ficha;
}

// Lee la versión embebida de un post de Instagram: devuelve { texto, base64, mime } o null.
function instagramEmbed_(codigo) {
  try {
    const res = UrlFetchApp.fetch('https://www.instagram.com/p/' + codigo + '/embed/captioned/', {
      muteHttpExceptions: true, followRedirects: true,
      headers: { 'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/120 Safari/537.36',
        'Accept-Language': 'es-CL,es;q=0.9' }
    });
    if (res.getResponseCode() !== 200) return null;
    const html = res.getContentText().slice(0, 800000);
    const cap = html.match(/<div class="Caption"[^>]*>([\s\S]*?)<div class="CaptionComments"/i) ||
      html.match(/<div class="Caption"[^>]*>([\s\S]*?)<\/div>/i);
    const texto = cap ? decodificar_(cap[1].replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, ' ')).replace(/[ \t]+/g, ' ').trim() : '';
    const im = html.match(/<img[^>]+class="[^"]*EmbeddedMediaImage[^"]*"[^>]+src="([^"]+)"/i) ||
      html.match(/<img[^>]+src="([^"]+)"[^>]+class="[^"]*EmbeddedMediaImage/i);
    if (!im) return null;
    const src = decodificar_(im[1]);
    if (!/^https:\/\//i.test(src)) return null;
    const img = UrlFetchApp.fetch(src, { muteHttpExceptions: true });
    const blob = img.getBlob();
    const mime = (blob.getContentType() || '').split(';')[0];
    if (img.getResponseCode() !== 200 || !/^image\/(jpeg|png|webp)$/.test(mime) || blob.getBytes().length > 6 * 1024 * 1024) return null;
    return { texto: texto.slice(0, 3000), base64: Utilities.base64Encode(blob.getBytes()), mime: mime };
  } catch (e) {
    return null;
  }
}

function metadatos_(html) {
  const get = re => { const m = html.match(re); return m ? decodificar_(m[1]) : ''; };
  const og = prop => get(new RegExp('<meta[^>]+(?:property|name)=["\']' + prop + '["\'][^>]*content=["\']([^"\']*)', 'i')) ||
    get(new RegExp('<meta[^>]+content=["\']([^"\']*)["\'][^>]*(?:property|name)=["\']' + prop + '["\']', 'i'));
  const jsonld = (html.match(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi) || [])
    .map(s => s.replace(/<[^>]+>/g, '')).join('\n');
  let imagen = og('og:image') || og('twitter:image');
  if (imagen && !/^https:\/\//i.test(imagen)) imagen = '';
  return {
    titulo: og('og:title') || get(/<title[^>]*>([^<]*)<\/title>/i),
    descripcion: og('og:description') || og('description'),
    imagen: imagen,
    jsonld: jsonld
  };
}

function textoVisible_(html) {
  return decodificar_(html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ').trim();
}

function decodificar_(s) {
  return String(s).replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (m, n) => String.fromCharCode(Number(n)));
}

/* ------------------------------------------------------------------ */
/* Avisos en Google Calendar (disparador diario)                       */
/* ------------------------------------------------------------------ */

function revisarAvisos() {
  const sh = hoja_();
  const cal = CalendarApp.getDefaultCalendar();
  const hoy = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd');
  const colAviso = COLUMNS.indexOf('aviso_enviado') + 1;
  filas_().forEach(o => {
    if (o.estado === 'archivado' || o.avisar !== 'sí' || o.aviso_enviado || !o.fecha_inicio) return;
    if ((o.fecha_fin || o.fecha_inicio) < hoy) return;
    const ev = crearEventoCalendario_(cal, o);
    sh.getRange(o._row, colAviso, 1, 2).setValues([[
      Utilities.formatDate(new Date(), TZ, "yyyy-MM-dd'T'HH:mm:ss"), ev.getId()]]);
  });
}

function crearEventoCalendario_(cal, o) {
  const titulo = o.nombre;
  const desc = [o.descripcion, o.precio === 'gratis' ? 'Gratis' : (o.precio ? 'Precio: $' + o.precio : ''),
    o.organizador ? 'Organiza: ' + o.organizador : '', o.fuente_url, 'Creado por Billetera de eventos']
    .filter(String).join('\n');
  const lugar = [o.lugar, o.comuna, 'Santiago'].filter(String).join(', ');
  const hora = (o.horario || '').match(/(\d{1,2})[:.h](\d{2})?/);
  const [y, m, d] = o.fecha_inicio.split('-').map(Number);
  let ev;
  if (hora) {
    const ini = fechaSantiago_(y, m, d, Number(hora[1]), Number(hora[2] || 0));
    const fin = new Date(ini.getTime() + 2 * 3600 * 1000);
    ev = cal.createEvent(titulo, ini, fin, { description: desc, location: lugar });
  } else {
    ev = cal.createAllDayEvent(titulo, new Date(y, m - 1, d), { description: desc, location: lugar });
  }
  ev.removeAllReminders();
  // Anticipación: "dia_antes" avisa 24 h antes; "mismo_dia" 3 h antes.
  // Sin horario (evento de todo el día) se avisa a las 9:00 del día anterior.
  ev.addPopupReminder(hora ? (o.anticipacion === 'mismo_dia' ? 180 : 1440) : 900);
  return ev;
}

function fechaSantiago_(y, m, d, hh, mm) {
  const s = Utilities.formatString('%04d-%02d-%02d %02d:%02d', y, m, d, hh, mm);
  return Utilities.parseDate(s, TZ, 'yyyy-MM-dd HH:mm');
}

function quitarRecordatorio_(o) {
  if (!o.evento_calendario) return;
  try {
    const ev = CalendarApp.getDefaultCalendar().getEventById(o.evento_calendario);
    if (ev) ev.deleteEvent();
  } catch (e) { console.error(e); }
  o.aviso_enviado = '';
  o.evento_calendario = '';
}
