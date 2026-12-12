// Pruebas de la app real montada en jsdom: crear enlace, desbloquear, copiar,
// caducidad y registro de aperturas. Uso: node tests/verify-app.js
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const { JSDOM, VirtualConsole } = require('jsdom');
const { webcrypto } = require('node:crypto');
const { Blob } = require('node:buffer');

const html0 = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const vueSrc = fs.readFileSync(path.join(ROOT, 'node_modules/vue/dist/vue.global.js'), 'utf8');
const appSrc = html0.match(/<script id="app">([\s\S]*?)<\/script>/)[1];
const temaSrc = html0.match(/<script id="tema">([\s\S]*?)<\/script>/)[1];
const html = html0.replace(/<script[^>]*>[\s\S]*?<\/script>/g, '');

const sleep = ms => new Promise(r => setTimeout(r, ms));

// Construye un enlace a mano con el formato real: [0x01][len meta][meta JSON][payload]
async function makeLink(payloadText, password, metaExtra = {}) {
  const enc = new TextEncoder();
  const meta = Object.assign({ v: 1, type: 'fields' }, metaExtra);
  const metaBytes = enc.encode(JSON.stringify(meta));
  const payload = enc.encode(payloadText);
  const raw = new Uint8Array(1 + 4 + metaBytes.length + payload.length);
  raw[0] = 0x01;
  new DataView(raw.buffer).setUint32(1, metaBytes.length);
  raw.set(metaBytes, 5);
  raw.set(payload, 5 + metaBytes.length);

  const salt = webcrypto.getRandomValues(new Uint8Array(16));
  const iv = webcrypto.getRandomValues(new Uint8Array(12));
  const base = await webcrypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveKey']);
  const key = await webcrypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: 600000, hash: 'SHA-256' },
    base, { name: 'AES-GCM', length: 256 }, false, ['encrypt']);
  const ct = new Uint8Array(await webcrypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, raw));
  const out = new Uint8Array(16 + 12 + ct.length);
  out.set(salt, 0); out.set(iv, 16); out.set(ct, 28);
  const b64 = Buffer.from(out).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return 'https://adelafoofur82.github.io/CompartirSeguro/?s=' + b64;
}
const results = [];
const check = (name, ok, info = '') => { results.push({ name, ok }); console.log((ok ? 'OK  ' : 'FAIL') + ' ' + name + (info ? ' :: ' + info : '')); };

function makePage(url, seedShares, ua, withShare, seedStore, fetchImpl) {
  const vc = new VirtualConsole();
  vc.on('jsdomError', e => console.log('JSDOM ERROR:', e.message));
  const opts = { url, runScripts: 'dangerously', virtualConsole: vc, pretendToBeVisual: true };
  const dom = new JSDOM(html, opts);
  const w = dom.window;
  if (ua) Object.defineProperty(w.navigator, 'userAgent', { value: ua, configurable: true });
  const shared = [];
  // fetch simulado de remoteStorage: descubrimiento, token y almacén
  const llamadas = [];
  const almacen = new Map();
  w.fetch = async (url, opts = {}) => {
    const u = String(url);
    llamadas.push({ url: u, method: (opts.method || 'GET').toUpperCase(), headers: opts.headers || {}, body: opts.body });
    if (u.startsWith('https://l.eines.net/') && !u.includes('/shorten') && (opts.method || 'GET').toUpperCase() === 'DELETE') {
      const corto = decodeURIComponent(u.split('l.eines.net/')[1]);
      const cuerpo = JSON.parse(opts.body || '{}');
      if (!cuerpo.creatorId) return new w.Response(JSON.stringify({ error: 'No tens permisos' }), { status: 403 });
      return new w.Response(JSON.stringify({ message: 'URL eliminada amb èxit.', numLeft: 0, numRemoved: 1 }), { status: 200 });
    }
    if (u.includes('l.eines.net/shorten')) {
      const cuerpo = JSON.parse(opts.body || '{}');
      if (cuerpo.path === 'ocupada') {
        return new w.Response(JSON.stringify({ error: 'La ruta personalitzada ja està en ús.' }), { status: 400 });
      }
      const ruta = cuerpo.path || 'kd62c0';
      return new w.Response(JSON.stringify({ url: `https://l.eines.net/${ruta}`, shortUrl: ruta,
        originalUrl: cuerpo.url, creatorId: 'CREATOR123', domain: 'l.eines.net' }),
        { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (u.includes('/.well-known/webfinger')) {
      return new w.Response(JSON.stringify({ subject: 'acct:adela@ejemplo.test', links: [{
        rel: 'remotestorage', href: 'https://ejemplo.test/storage/adela/',
        properties: { 'auth-endpoint': 'https://ejemplo.test/oauth/adela' }
      }] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (u.endsWith('/oauth/token')) {
      return new w.Response(JSON.stringify({ access_token: 'TOKEN123', token_type: 'bearer', scope: 'compartirseguro:rw' }),
        { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (u.includes('/compartirseguro/enlaces/')) {
      const nombre = u.split('/compartirseguro/enlaces/')[1];
      if ((opts.method || 'GET').toUpperCase() === 'PUT') {
        almacen.set(nombre, JSON.parse(opts.body));
        return new w.Response('', { status: 201 });
      }
      if ((opts.method || 'GET').toUpperCase() === 'DELETE') {
        almacen.delete(nombre);
        return new w.Response('', { status: 200 });
      }
      if (!nombre) {
        return new w.Response(JSON.stringify({ '@context': 'x', items: Object.fromEntries([...almacen.keys()].map(k => [k, {}])) }),
          { status: 200, headers: { 'Content-Type': 'application/ld+json' } });
      }
      const doc = almacen.get(nombre);
      return doc ? new w.Response(JSON.stringify(doc), { status: 200 }) : new w.Response('', { status: 404 });
    }
    return new w.Response('{}', { status: 404 });
  };
  if (withShare) {
    Object.defineProperty(w.navigator, 'share', {
      value: async (data) => { shared.push(data); }, configurable: true
    });
  }
  Object.defineProperty(w, 'crypto', { value: webcrypto, configurable: true });
  w.Blob = Blob;
  w.Response = globalThis.Response;
  w.CompressionStream = globalThis.CompressionStream;
  w.DecompressionStream = globalThis.DecompressionStream;
  const clip = { text: null };
  Object.defineProperty(w.navigator, 'clipboard', {
    value: { writeText: async t => { clip.text = t; }, readText: async () => clip.text }, configurable: true
  });
  w.alert = msg => console.log('ALERT:', msg);
  w.confirm = () => true;
  if (seedShares) w.localStorage.setItem('secure_share_history_v1', JSON.stringify(seedShares));
  if (seedStore) for (const [k, v] of Object.entries(seedStore)) w.localStorage.setItem(k, v);
  if (typeof fetchImpl === 'function') w.fetch = (u, o) => fetchImpl(w, u, o);
  w.eval(temaSrc);   // el tema se aplica antes de pintar, como en el navegador
  w.eval(vueSrc);
  w.eval(appSrc);
  return { w, clip, shared, llamadas, almacen };
}

const setVal = (w, el, v) => { el.value = v; el.dispatchEvent(new w.Event('input', { bubbles: true })); };

async function generar(w, { texto, expValue, nombre }) {
  const selTipo = [...w.document.querySelectorAll('select')].find(x => [...x.options].some(o => o.value === 'file'));
  selTipo.value = 'text';
  selTipo.dispatchEvent(new w.Event('change', { bubbles: true }));
  await sleep(120);
  setVal(w, w.document.querySelector('input[placeholder="Mínimo 4 caracteres"]'), 'clave-segura-123');
  if (nombre) setVal(w, w.document.querySelector('input[placeholder="Ej: Clave WiFi casa"]'), nombre);
  setVal(w, [...w.document.querySelectorAll('textarea')].find(t => t.placeholder === 'Escribe el secreto...') || w.document.querySelector('textarea'), texto);
  await sleep(500); // debounce de la estimación + gzip
  const btn = [...w.document.querySelectorAll('button')].find(b => b.textContent.includes('Generar Enlace'));
  btn.click();
  for (let i = 0; i < 120; i++) {
    await sleep(100);
    const inp = [...w.document.querySelectorAll('input[readonly]')].find(x => x.value.startsWith('http'));
    if (inp && inp.value.length > 50) return { url: inp.value, disabled: btn.disabled };
  }
  return { url: '', disabled: btn.disabled };
}

(async () => {
  // ---------- A. Crear con texto compresible y caducidad de 10 min ----------
  const { w: A } = makePage('https://adelafoofur82.github.io/CompartirSeguro/');
  await sleep(500);
  check('aviso de compresion visible', A.document.body.textContent.includes('Se comprime antes de cifrar'));

  const texto = 'Clave del WiFi: correcto-caballo-bateria-grapa. '.repeat(80); // ~3.900 chars comprimibles
  const { url: urlA } = await generar(A, { texto, nombre: 'Gzip sin caducidad' });
  check('enlace grande comprimido generado', urlA.length > 50, urlA.length + ' chars');
  check('el enlace usa ?s= (no hash)', new URL(urlA).searchParams.get('s') !== null && !urlA.includes('#'),
    urlA.slice(0, 70));
  check('enlace por debajo del limite del servidor (8192)', urlA.length <= 8192, urlA.length);
  const entrada = JSON.parse(A.localStorage.getItem('secure_share_history_v1'))[0] || {};
  check('historial marca comprimido', entrada.compressed === true, 'raw=' + entrada.size + ' B, empaquetado=' + entrada.packedSize + ' B');
  check('compresion real (>=2x)', entrada.packedSize * 2 < entrada.size, (entrada.size / entrada.packedSize).toFixed(1) + 'x');

  // ---------- B. Abrir el enlace antes de caducar ----------
  const { w: B, clip } = makePage(urlA, [entrada]);
  await sleep(500);
  setVal(B, B.document.querySelector('input[type="password"]'), 'clave-segura-123');
  [...B.document.querySelectorAll('button')].find(b => b.textContent.includes('Desbloquear')).click();
  let pre = null;
  for (let i = 0; i < 120; i++) { await sleep(100); pre = B.document.querySelector('pre'); if (pre) break; }
  const valorA = B.document.querySelector('pre') || B.document.querySelector('input[readonly]');
  const textoA = valorA ? (valorA.value !== undefined ? valorA.value : valorA.textContent) : '';
  check('texto descomprimido identico', textoA.trim() === texto.trim(), textoA.length + ' chars');

  const copyBtn = [...B.document.querySelectorAll('button')].find(b => b.textContent.includes('Copiar'));
  copyBtn.click(); await sleep(150);
  check('copiar texto comprimido', clip.text === texto, clip.text ? clip.text.length + ' chars' : 'nada');

  const abierta = JSON.parse(B.localStorage.getItem('secure_share_history_v1'))[0] || {};
  check('apertura registrada en historial', abierta.openCount === 1 && !!abierta.openedAt, 'openCount=' + abierta.openCount);

  // ---------- C. Historial: badges de caducidad y apertura ----------
  const { w: C } = makePage('https://adelafoofur82.github.io/CompartirSeguro/', [abierta]);
  await sleep(500);
  [...C.document.querySelectorAll('button')].find(b => b.textContent.includes('Mis compartidos')).click();
  await sleep(100);
  const histTxt = C.document.body.textContent.replace(/\s+/g, ' ');
  check('badge de apertura con fecha', /Abierto aquí · 1 vez/.test(histTxt), (histTxt.match(/Abierto[^·]*·[^A-Z]{0,20}/) || [''])[0]);

  // ---------- D. Un enlace antiguo con fecha de caducidad se abre igual ----------
  const viejoConExp = await makeLink(JSON.stringify([{ label: 'Email', value: 'viejo@ejemplo.com' }]),
    'clave-segura-123', { type: 'fields', exp: Date.now() - 86400000 });
  const { w: D } = makePage(viejoConExp, []);
  await sleep(500);
  setVal(D, D.document.querySelector('input[type="password"]'), 'clave-segura-123');
  [...D.document.querySelectorAll('button')].find(b => b.textContent.includes('Desbloquear')).click();
  for (let i = 0; i < 120; i++) { await sleep(100); if (D.document.querySelectorAll('.campo-label').length) break; }
  check('enlace antiguo con exp caducada sigue abriendo', D.document.body.textContent.includes('viejo@ejemplo.com'));
  check('ya no se habla de caducidad en la interfaz', !/caduc/i.test(D.document.body.textContent));

  // ---------- E. Contenido incompresible demasiado grande: boton bloqueado ----------
  const { w: E } = makePage('https://adelafoofur82.github.io/CompartirSeguro/');
  await sleep(400);
  const azar = Array.from(webcrypto.getRandomValues(new Uint8Array(9000))).map(b => (b % 26 + 10).toString(36)).join('');
  setVal(E, E.document.querySelector('input[placeholder="Mínimo 4 caracteres"]'), 'clave-segura-123');
  setVal(E, E.document.querySelector('textarea'), azar);
  await sleep(900);
  const eBtn = [...E.document.querySelectorAll('button')].find(b => b.textContent.includes('Generar Enlace'));
  check('texto aleatorio de 9000 chars bloquea el boton', eBtn.disabled === true,
    'disabled=' + eBtn.disabled + ' | ' + E.document.body.textContent.replace(/\s+/g, ' ').match(/[\d.,]+ [KMB]+ \/ [\d.,]+ [KMB]+/));

  // ---------- H. Banner "Úsame" en la página de ver ----------
  const { w: H } = makePage(urlA, [entrada]);
  await sleep(500);
  const banner = [...H.document.querySelectorAll('div,section')].find(a => a.textContent.includes('Úsame para compartir tus secretos'));
  check('banner "Úsame" en la pagina de ver', !!banner);
  const cta = [...H.document.querySelectorAll('a')].find(a => a.textContent.includes('Crear mi enlace'));
  check('CTA del banner lleva a crear (sin hash)',
    cta && cta.getAttribute('href') === 'https://adelafoofur82.github.io/CompartirSeguro/',
    cta && cta.getAttribute('href'));

  // ---------- I. Botón "Instálame" ----------
  const { w: I } = makePage('https://adelafoofur82.github.io/CompartirSeguro/');
  await sleep(500);
  const hayBoton = () => [...I.document.querySelectorAll('button')].some(b => b.textContent.includes('Instálame'));
  check('boton Instalame oculto sin evento del navegador', !hayBoton());
  let prompted = 0;
  const ev = new I.Event('beforeinstallprompt');
  ev.prompt = async () => { prompted++; };
  ev.userChoice = Promise.resolve({ outcome: 'accepted' });
  I.dispatchEvent(ev);
  await sleep(120);
  check('boton Instalame aparece con beforeinstallprompt', hayBoton());
  [...I.document.querySelectorAll('button')].find(b => b.textContent.includes('Instálame')).click();
  await sleep(250);
  check('lanza el prompt nativo', prompted === 1, 'prompt()=' + prompted);
  check('se oculta tras lanzar la instalacion', !hayBoton());

  // ---------- J. Logo y favicon del monito ----------
  const { w: J } = makePage('https://adelafoofur82.github.io/CompartirSeguro/');
  await sleep(400);
  const favs = [...J.document.querySelectorAll('link[rel="icon"]')].map(l => l.getAttribute('href'));
  check('favicon SVG del monito', favs.includes('icon.svg'), JSON.stringify(favs));
  const logo = J.document.querySelector('img[src="icon.svg"]');
  check('logo del monito en la cabecera', !!logo && logo.getAttribute('width') === '40');
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
  const srcs = manifest.icons.map(i => i.src);
  check('manifest declara el SVG', srcs.includes('icon.svg'), JSON.stringify(srcs));
  check('manifest declara PNG 192 y 512', srcs.includes('icons/icon-192.png') && srcs.includes('icons/icon-512.png'));
  for (const f of ['icon.svg', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-maskable-512.png', 'icons/apple-touch-icon.png']) {
    const p = path.join(ROOT, f);
    const ok = fs.existsSync(p) && (f.endsWith('.svg') || fs.readFileSync(p).subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])));
    check('existe y es valido: ' + f, ok);
  }

  const elegirTipo = (w, valor) => {
    const sel = [...w.document.querySelectorAll('select')].find(x => [...x.options].some(o => o.value === 'file'));
    sel.value = valor;
    sel.dispatchEvent(new w.Event('change', { bubbles: true }));
  };

  // ---------- K. Varios campos: email + contraseña + URL ----------
  const { w: K } = makePage('https://adelafoofur82.github.io/CompartirSeguro/');
  await sleep(500);
  const setK = (el, v) => { el.value = v; el.dispatchEvent(new K.Event('input', { bubbles: true })); };

  // el modo por defecto es texto libre
  const selK0 = [...K.document.querySelectorAll('select')].find(x => [...x.options].some(o => o.value === 'file'));
  check('el tipo de secreto por defecto es texto libre', selK0.value === 'text', 'tipo=' + selK0.value);
  check('la primera opcion del desplegable es texto libre',
    selK0.options[0].value === 'text', 'primera=' + selK0.options[0].value);
  setK(K.document.querySelector('textarea'), 'x'.repeat(500));
  await sleep(600);
  const barraK = K.document.body.textContent.replace(/\s+/g, ' ').match(/(\d+[.,]?\d* [KMB]+) \/ (\d+[.,]?\d* [KMB]+)/);
  check('escribir en texto libre mueve la barra de tamano',
    !!barraK && barraK[1] !== barraK[2] && !/^98 B/.test(barraK[1]), barraK && barraK[0]);
  setK(K.document.querySelector('textarea'), '');
  await sleep(400);
  check('con texto libre hay un solo campo de texto',
    [...K.document.querySelectorAll('textarea')].filter(x => x.placeholder === 'Escribe el secreto...').length === 1);
  selK0.value = 'fields';
  selK0.dispatchEvent(new K.Event('change', { bubbles: true }));
  await sleep(150);
  check('dos campos por defecto', K.document.querySelectorAll('textarea').length === 2,
    'textareas=' + K.document.querySelectorAll('textarea').length);
  setK(K.document.querySelector('input[placeholder="Mínimo 4 caracteres"]'), 'clave-segura-123');
  const labels = K.document.querySelectorAll('input[placeholder^="Nombre"]');
  const tAs = K.document.querySelectorAll('textarea');
  setK(labels[0], 'Email');
  setK(tAs[0], 'adela@ejemplo.com');
  setK(labels[1], 'Contraseña');
  setK(tAs[1], 'P@ssw0rd-ñ-123');
  // tercer campo de tipo texto
  [...K.document.querySelectorAll('button')].find(b => b.textContent.includes('Añadir campo')).click();
  await sleep(80);
  check('añadir campo crea un tercero', K.document.querySelectorAll('textarea').length === 3,
    'textareas=' + K.document.querySelectorAll('textarea').length);
  // (se comprueba después de escribir la URL)
  const labels3 = K.document.querySelectorAll('input[placeholder^="Nombre"]');
  setK(labels3[2], 'Nota');
  setK(K.document.querySelectorAll('textarea')[2], 'válido hasta el viernes');
  [...K.document.querySelectorAll('button')].find(b => b.textContent.includes('Añadir campo')).click();
  await sleep(80);
  const labels4 = K.document.querySelectorAll('input[placeholder^="Nombre"]');
  setK(labels4[3], 'Web');
  setK(K.document.querySelectorAll('textarea')[3], 'https://ejemplo.com/login?x=1');
  await sleep(120);
  check('detecta la URL al escribirla', K.document.body.textContent.includes('🔗 enlace'));
  // limite de campos: no se puede pasar de MAX_FIELDS
  const addBtnK = () => [...K.document.querySelectorAll('button')].find(b => b.textContent.includes('Añadir campo'));
  for (let n = 0; n < 12; n++) { if (!addBtnK().disabled) { addBtnK().click(); await sleep(30); } }
  check('tope de campos respetado', K.document.querySelectorAll('textarea').length === 10,
    'textareas=' + K.document.querySelectorAll('textarea').length);
  check('aviso de maximo alcanzado', K.document.body.textContent.includes('Máximo alcanzado'));
  // quitar campos extra hasta dejar los 4 con datos
  for (let n = 0; n < 6; n++) {
    const dels = [...K.document.querySelectorAll('button')].filter(b => b.title === 'Quitar este campo');
    dels[dels.length - 1].click();
    await sleep(30);
  }
  check('quitar campos deja los 4 con datos', K.document.querySelectorAll('textarea').length === 4,
    'textareas=' + K.document.querySelectorAll('textarea').length);
  check('sin selector de tipo por campo', ![...K.document.querySelectorAll('select')].some(s => s.textContent.includes('Contraseña')));
  check('sin checkbox de URL manual', !K.document.querySelector('input[type="checkbox"]'));
  await sleep(700);
  let urlK = '';
  [...K.document.querySelectorAll('button')].find(b => b.textContent.includes('Generar Enlace')).click();
  for (let i = 0; i < 120; i++) {
    await sleep(100);
    const inp = [...K.document.querySelectorAll('input[readonly]')].find(x => x.value.startsWith('http'));
    if (inp && inp.value.length > 50) { urlK = inp.value; break; }
  }
  check('enlace multi-campo generado', urlK.length > 50, urlK.length + ' chars');
  const entradaK = (JSON.parse(K.localStorage.getItem('secure_share_history_v1')) || []).pop() || {};
  check('historial guarda 4 campos', entradaK.fieldCount === 4, 'fieldCount=' + entradaK.fieldCount);
  check('historial marca tipo fields', entradaK.type === 'fields', 'type=' + entradaK.type);
  const camposLimpiados = K.document.querySelectorAll('textarea').length;
  check('el formulario se vacia tras generar', camposLimpiados === 2 &&
    [...K.document.querySelectorAll('textarea')].every(t => t.value === ''), 'textareas=' + camposLimpiados);

  const { w: L, clip: clipL } = makePage(urlK, [entradaK]);
  await sleep(500);
  setK.call(null, L.document.querySelector('input[type="password"]'), 'clave-segura-123');
  [...L.document.querySelectorAll('button')].find(b => b.textContent.includes('Desbloquear')).click();
  for (let i = 0; i < 120; i++) { await sleep(100); if (L.document.querySelectorAll('.campo-label').length) break; }
  const txtL = L.document.body.textContent.replace(/\s+/g, ' ');
  check('campos descifrados', !!txtL.includes('válido hasta el viernes'), txtL.slice(txtL.indexOf('Mensaje:'), txtL.indexOf('Mensaje:') + 160));
  check('etiqueta Email visible', txtL.includes('Email'));
  check('etiqueta Contraseña visible', txtL.includes('Contraseña'));
  check('etiqueta Nota visible', txtL.includes('Nota'));
  check('los campos no llegan enmascarados', !L.document.querySelector('input[type="password"][readonly]'));
  const linkAbrir = [...L.document.querySelectorAll('a')].find(a => a.textContent.includes('Abrir'));
  check('boton Abrir para la URL', !!linkAbrir && linkAbrir.getAttribute('href') === 'https://ejemplo.com/login?x=1',
    linkAbrir && linkAbrir.getAttribute('href'));
  check('URL tambien como enlace clicable',
    [...L.document.querySelectorAll('a')].some(a => a.getAttribute('href') === 'https://ejemplo.com/login?x=1'));
  check('URL automatica sin marcar nada', txtL.includes('Abrir'));

  // Copiar cada campo por separado
  const rows = [...L.document.querySelectorAll('.campo-label')];
  check('cuatro bloques de campo', rows.length === 4, 'bloques=' + rows.length);
  const filaDe = (nombre) => [...L.document.querySelectorAll('.campo-label')]
    .find(r => r.textContent.trim() === nombre);
  const bloqueDe = (nombre) => filaDe(nombre) && filaDe(nombre).closest('.campo-fila');
  const botonDe = (nombre) => {
    const row = bloqueDe(nombre);
    return row && [...row.querySelectorAll('button')].find(b => b.textContent.includes('Copiar'));
  };
  botonDe('Email').click(); await sleep(150);
  check('copiar solo el email', clipL.text === 'adela@ejemplo.com', JSON.stringify(clipL.text));
  const fbEmail = bloqueDe('Email')
    ? [...bloqueDe('Email').querySelectorAll('button')].find(b => b.textContent.includes('Copiado'))
    : null;
  check('feedback en el boton del campo', !!fbEmail && fbEmail.textContent.includes('Copiado'),
    fbEmail && fbEmail.textContent.trim());
  botonDe('Contraseña').click(); await sleep(150);
  check('copiar solo la contrasena', clipL.text === 'P@ssw0rd-ñ-123', JSON.stringify(clipL.text));
  botonDe('Nota').click(); await sleep(150);
  check('copiar solo la nota', clipL.text === 'válido hasta el viernes', JSON.stringify(clipL.text));

  // Copiar todo
  [...L.document.querySelectorAll('button')].find(b => b.textContent.includes('Copiar todo')).click();
  await sleep(150);
  const todo = clipL.text || '';
  check('copiar todo junta los campos',
    todo.includes('Email: adela@ejemplo.com') && todo.includes('Contraseña: P@ssw0rd-ñ-123') &&
    todo.includes('Nota: válido hasta el viernes') && todo.includes('Web: https://ejemplo.com/login?x=1'),
    JSON.stringify(todo));

  // ---------- L. Compatibilidad con un enlace viejo de un solo texto ----------
  const { w: M } = makePage('https://adelafoofur82.github.io/CompartirSeguro/');
  await sleep(500);
  const setM = (el, v) => { el.value = v; el.dispatchEvent(new M.Event('input', { bubbles: true })); };
  elegirTipo(M, 'text');
  await sleep(150);
  setM(M.document.querySelector('input[placeholder="Mínimo 4 caracteres"]'), 'clave-segura-123');
  const taTexto = [...M.document.querySelectorAll('textarea')].find(t => t.placeholder === 'Escribe el secreto...');
  check('modo texto libre tiene su textarea', !!taTexto);
  setM(taTexto, 'texto suelto sin etiqueta');
  await sleep(700);
  [...M.document.querySelectorAll('button')].find(b => b.textContent.includes('Generar Enlace')).click();
  let urlM = '';
  for (let i = 0; i < 120; i++) {
    await sleep(100);
    const inp = [...M.document.querySelectorAll('input[readonly]')].find(x => x.value.startsWith('http'));
    if (inp && inp.value.length > 50) { urlM = inp.value; break; }
  }
  const { w: N } = makePage(urlM, []);
  await sleep(500);
  setM.call(null, N.document.querySelector('input[type="password"]'), 'clave-segura-123');
  [...N.document.querySelectorAll('button')].find(b => b.textContent.includes('Desbloquear')).click();
  for (let i = 0; i < 120; i++) { await sleep(100); if (N.document.body.textContent.includes('texto suelto')) break; }
  const txtN = N.document.body.textContent.replace(/\s+/g, ' ');
  const preN = N.document.querySelector('pre');
  const campoN = [...N.document.querySelectorAll('input[type="password"][readonly]')].map(i => i.value).join('');
  check('texto unico se ve como bloque unico',
    (preN && preN.textContent.includes('texto suelto sin etiqueta')) || campoN.includes('texto suelto sin etiqueta'),
    (preN && preN.textContent.slice(0, 40)) + ' | ' + campoN.slice(0, 40));
  check('texto unico ofrece copiar', [...N.document.querySelectorAll('button')].some(b => b.textContent.includes('Copiar')));
  check('texto unico no dice "Copiar todo"', !txtN.includes('Copiar todo'));

  // ---------- P. Selector de archivo (escritorio y Android) ----------
  const UA_ANDROID = 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Mobile Safari/537.36';

  const { w: P } = makePage('https://adelafoofur82.github.io/CompartirSeguro/');
  await sleep(400);
  const selTipoP = [...P.document.querySelectorAll('select')].find(x => [...x.options].some(o => o.value === 'file'));
  selTipoP.value = 'file';
  selTipoP.dispatchEvent(new P.Event('change', { bubbles: true }));
  await sleep(150);
  const fileInput = P.document.querySelector('input[type="file"]');
  check('escritorio: selector de archivo visible', !!fileInput && !fileInput.classList.contains('d-none') && !fileInput.classList.contains('hidden'));
  check('escritorio: sin filtro de tipo',
    !!fileInput && (!fileInput.hasAttribute('accept') || fileInput.getAttribute('accept') === 'null'),
    fileInput && fileInput.getAttribute('accept'));
  check('escritorio: sin botones de Android',
    ![...P.document.querySelectorAll('button')].some(b => b.textContent.includes('Elegir desde Archivos')));
  check('explica que el limite es el tamano', P.document.body.textContent.includes('Cualquier tipo de archivo, sin filtro de extensión'));

  const { w: Q } = makePage('https://adelafoofur82.github.io/CompartirSeguro/', [], UA_ANDROID);
  await sleep(500);
  const selTipoQ = [...Q.document.querySelectorAll('select')].find(x => [...x.options].some(o => o.value === 'file'));
  selTipoQ.value = 'file';
  selTipoQ.dispatchEvent(new Q.Event('change', { bubbles: true }));
  await sleep(150);
  const btnArchivos = [...Q.document.querySelectorAll('button')].find(b => b.textContent.includes('Elegir desde Archivos'));
  check('Android: boton "Elegir desde Archivos"', !!btnArchivos);
  check('Android: alternativa de galeria',
    [...Q.document.querySelectorAll('button')].some(b => b.textContent.includes('galería')));

  // El click real tiene que acabar en un input habilitado (uno disabled ignora click())
  let clicks = [];
  Q.HTMLInputElement.prototype.click = function () {
    clicks.push({ accept: this.getAttribute('accept'), disabled: this.disabled, hidden: this.classList.contains('d-none') });
  };
  const inputQ = () => Q.document.querySelector('input[type="file"]');
  const oculto = (el) => el.classList.contains('d-none') || el.classList.contains('hidden');
  check('Android: el input esta oculto pero habilitado',
    oculto(inputQ()) && inputQ().disabled === false,
    'hidden=' + oculto(inputQ()) + ' disabled=' + inputQ().disabled);

  btnArchivos.click();
  await sleep(150);
  check('Android: pulsar "Archivos" abre el selector', clicks.length === 1, 'clicks=' + clicks.length);
  check('Android: con accept */*', clicks[0] && clicks[0].accept === '*/*', clicks[0] && clicks[0].accept);
  check('Android: input habilitado en el click', clicks[0] && clicks[0].disabled === false);
  check('Android: el input visible ya lleva accept */*', inputQ().getAttribute('accept') === '*/*', inputQ().getAttribute('accept'));

  // Elegir fichero de verdad: adjuntar uno al input y comprobar que la app lo recoge
  const file = new Q.File(['hola'], 'nota.txt', { type: 'text/plain' });
  Object.defineProperty(inputQ(), 'files', { value: [file], configurable: true });
  inputQ().dispatchEvent(new Q.Event('change', { bubbles: true }));
  await sleep(200);
  check('Android: el archivo elegido se muestra', Q.document.body.textContent.includes('nota.txt'),
    Q.document.body.textContent.match(/[^ ]+\.(txt|pdf)[^ ]*/));

  [...Q.document.querySelectorAll('button')].find(b => b.textContent.includes('galería')).click();
  await sleep(150);
  check('Android: "galeria" relanza el input', clicks.length === 2, 'clicks=' + clicks.length);
  check('Android: galeria sin accept', clicks[1] && (clicks[1].accept === null || clicks[1].accept === 'null'),
    clicks[1] && clicks[1].accept);

  // ---------- S. Compartir con Web Share ----------
  const { w: S, shared } = makePage('https://adelafoofur82.github.io/CompartirSeguro/', [], null, true);
  await sleep(500);
  setVal(S, S.document.querySelector('input[placeholder="Mínimo 4 caracteres"]'), 'clave-segura-123');
  setVal(S, S.document.querySelectorAll('textarea')[0], 'comparte esto');
  await sleep(600);
  [...S.document.querySelectorAll('button')].find(b => b.textContent.includes('Generar Enlace')).click();
  let urlS = '';
  for (let i = 0; i < 120; i++) {
    await sleep(100);
    const inp = [...S.document.querySelectorAll('input[readonly]')].find(x => x.value.startsWith('http'));
    if (inp) { urlS = inp.value; break; }
  }
  const btnCompartir = () => [...S.document.querySelectorAll('button')].find(b => b.textContent.includes('Compartir'));
  check('con Web Share: boton Compartir visible junto al enlace', !!btnCompartir());
  btnCompartir().click();
  await sleep(200);
  check('compartir envia la url por navigator.share', shared.length === 1 && shared[0].url === urlS,
    shared.length ? shared[0].url.slice(0, 50) : 'no se llamó');
  check('compartir manda texto ademas de la url', !!(shared[0] && shared[0].text), shared[0] && shared[0].text);
  check('compartir conserva el enlace en el campo', [...S.document.querySelectorAll('input[readonly]')].some(i => i.value === urlS));

  // En el historial tambien hay boton de compartir
  [...S.document.querySelectorAll('button')].find(b => b.textContent.includes('Mis compartidos')).click();
  await sleep(120);
  check('historial: boton compartir por enlace',
    [...S.document.querySelectorAll('button')].some(b => b.title === 'Compartir'));

  // Sin soporte: no se muestra nada
  const { w: T } = makePage('https://adelafoofur82.github.io/CompartirSeguro/');
  await sleep(400);
  check('sin Web Share: no hay boton Compartir',
    ![...T.document.querySelectorAll('button')].some(b => b.textContent.includes('Compartir')));

  // ---------- T. Web Share Target: recibir texto compartido ----------
  const manifiesto = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
  const st = manifiesto.share_target || {};
  check('manifest declara share_target', !!st.action, JSON.stringify(st));
  check('share_target usa GET con text/url/title',
    st.method === 'GET' && st.params && st.params.text === 'text' && st.params.url === 'url' && st.params.title === 'title');

  const base = 'https://adelafoofur82.github.io/CompartirSeguro/';
  const { w: U } = makePage(base + '?text=Nota%20secreta%20con%20%C3%B1&title=Asunto%20del%20share');
  await sleep(500);
  check('share: entra en modo crear', !U.document.body.textContent.includes('Introduce la contraseña'));
  const taTextoU = [...U.document.querySelectorAll('textarea')].find(t => t.placeholder === 'Escribe el secreto...');
  check('share: entra en modo texto libre', !!taTextoU && U.document.querySelectorAll('textarea').length === 1,
    'textareas=' + U.document.querySelectorAll('textarea').length);
  check('share: el texto llega al campo de texto', taTextoU && taTextoU.value === 'Nota secreta con ñ', taTextoU && taTextoU.value);
  check('share: el titulo rellena el nombre',
    U.document.querySelector('input[placeholder="Ej: Clave WiFi casa"]').value === 'Asunto del share',
    U.document.querySelector('input[placeholder="Ej: Clave WiFi casa"]').value);
  check('share: la URL queda limpia (sin text ni title)', U.location.search === '', U.location.search);

  const { w: V } = makePage(base + '?text=Mira%20esto&url=https%3A%2F%2Fejemplo.com%2Fx%3Fa%3D1');
  await sleep(500);
  const taV = [...V.document.querySelectorAll('textarea')].find(t => t.placeholder === 'Escribe el secreto...');
  check('share con enlace: texto y url juntos en el mismo campo',
    taV && taV.value === 'Mira esto\nhttps://ejemplo.com/x?a=1', taV && JSON.stringify(taV.value));

  // Un enlace de secreto manda sobre el share target
  const { w: W } = makePage(base + '?s=AAAA&text=no%20debe%20pisar');
  await sleep(400);
  check('?s= manda sobre share target', W.document.body.textContent.includes('Introduce la contraseña'));

  // ---------- U. Cabeceras legibles: una sola clase de fondo por elemento ----------
  const clasesFondo = (html) => {
    const malas = [];
    for (const m of html.matchAll(/class="([^"]*)"/g)) {
      const bg = (m[1] || "").split(/\s+/).filter(c => c.startsWith("bg-"));
      if (bg.length > 1) malas.push(bg.join(" + "));
    }
    return malas;
  };
  const duplicadas = clasesFondo(fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8'));
  check('sin clases de fondo duplicadas (la ultima gana y rompe el contraste)',
    duplicadas.length === 0, JSON.stringify(duplicadas.slice(0, 4)));

  const { w: X } = makePage('https://adelafoofur82.github.io/CompartirSeguro/');
  await sleep(400);
  const cabecera = X.document.querySelector('h2') || X.document.querySelector('h4');
  check('el titulo de la tarjeta es visible sobre su fondo',
    cabecera && cabecera.closest('div').className.includes('bg-acento') &&
    cabecera.closest('div').className.includes('text-white'),
    cabecera && cabecera.closest('div').className);

  // ---------- V. Todas las clases usadas existen en el CSS compilado ----------
  const htmlFuente = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const cssCompilado = fs.readFileSync(path.join(ROOT, 'tailwind.css'), 'utf8').replace(/\\/g, '');
  const INTERNAS = new Set(['campo-fila', 'campo-label']);   // hooks de prueba, sin estilo propio
  const VALIDA = /^[a-z][a-z0-9:/.\[\]-]*$/;
  const PREFIJOS = ['bg-', 'text-', 'border', 'p-', 'px-', 'py-', 'm-', 'mb-', 'mt-', 'ml-', 'mr-', 'mx-', 'my-',
    'gap-', 'w-', 'h-', 'size-', 'flex', 'grid', 'items-', 'justify-', 'font-', 'rounded', 'shadow', 'overflow',
    'min-', 'max-', 'leading-', 'tracking-', 'animate-', 'opacity-', 'inline', 'block', 'hidden', 'truncate',
    'break-', 'whitespace-', 'divide-', 'space-', 'col-', 'row-', 'self-', 'order-', 'ring', 'outline-', 'fill-',
    'stroke-', 'transition', 'duration-', 'cursor-', 'select-', 'resize', 'object-', 'aspect-', 'z-', 'container',
    'sr-only', 'pastilla', 'boton-', 'caja', 'campo', 'etiqueta', 'ayuda', 'dato', 'barra', 'paso', 'tabla', 'mono',
    'hover:'];
  const tokens = new Set();
  const anotar = (texto) => {
    const limpio = texto.replace(/['"(){}]/g, ' ').replace(/=[^\s]+/g, ' ');
    for (const tk of limpio.split(/\s+/)) {
      if (!tk || !VALIDA.test(tk) || tk.endsWith(':')) continue;
      if (!PREFIJOS.some(p => tk === p || tk.startsWith(p))) continue;
      tokens.add(tk);
    }
  };
  for (const m of htmlFuente.matchAll(/class="([^"]*)"/g)) anotar(m[1]);
  for (const m of htmlFuente.matchAll(/:class="([^"]*)"/g)) anotar(m[1]);
  const escapar = (tk) => tk.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const sinEstilo = [...tokens].filter(tk => {
    if (INTERNAS.has(tk)) return false;
    return !new RegExp('\\.' + escapar(tk) + '(?![\\w-])').test(cssCompilado);
  });
  check('cada clase del HTML existe en tailwind.css (nada sin compilar)',
    sinEstilo.length === 0, JSON.stringify(sinEstilo.slice(0, 10)));

  // ---------- W. Tipografia del tema aplicada ----------
  check('los titulos de tarjeta usan la fuente de titulos (h1-h3 del tema)',
    /h1,h2,h3\{font-family:var\(--font-titulo\)\}/.test(cssCompilado));
  check('Cuprum y Rajdhani se sirven en local',
    /@font-face\{font-family:Cuprum/.test(cssCompilado) && /@font-face\{font-family:Rajdhani/.test(cssCompilado));
  check('la marca usa font-titulo', /class="font-titulo/.test(htmlFuente));

  check('ningun titulo queda fuera de la regla de fuente (nada de h4/h5/h6)',
    !/<h[4-6][\s>]/.test(htmlFuente), (htmlFuente.match(/<h[4-6][^>]*>/g) || []).join(' '));
  check('todos los titulos son h1-h3', (htmlFuente.match(/<h[1-3][\s>]/g) || []).length >= 3);

  check('la base usa Cuprum como fuente general (--font-sans)', /--font-sans:"Cuprum"/.test(cssCompilado));
  check('body fija la familia explicitamente (no depende del preflight)',
    /body\{[^}]*font-family:var\(--font-sans\)/.test(cssCompilado), (cssCompilado.match(/body\{[^}]*\}/) || [''])[0]);
  check('html hereda --default-font-family de --font-sans', /--default-font-family:var\(--font-sans\)/.test(cssCompilado));

  // ---------- Y. Nombre compartido visible antes de la contraseña ----------
  const { w: Y } = makePage('https://adelafoofur82.github.io/CompartirSeguro/');
  await sleep(500);
  setVal(Y, Y.document.querySelector('input[placeholder="Mínimo 4 caracteres"]'), 'clave-segura-123');
  setVal(Y, Y.document.querySelector('input[placeholder="Ej: Clave WiFi casa"]'), 'Open Code api, rafa cacao');
  setVal(Y, Y.document.querySelector('textarea'), 'secreto con nombre');
  await sleep(700);
  [...Y.document.querySelectorAll('button')].find(b => b.textContent.includes('Generar Enlace')).click();
  let urlY = '';
  for (let i = 0; i < 120; i++) {
    await sleep(100);
    const inp = [...Y.document.querySelectorAll('input[readonly]')].find(x => x.value.startsWith('http'));
    if (inp) { urlY = inp.value; break; }
  }
  const paramsY = new URL(urlY).searchParams;
  check('el enlace lleva el nombre en el parametro n', paramsY.get('n') === 'Open Code api, rafa cacao',
    paramsY.get('n'));
  check('el enlace sigue llevando el payload', !!paramsY.get('s'));

  const { w: Z } = makePage(urlY, []);
  await sleep(500);
  const txtZ = Z.document.body.textContent.replace(/\s+/g, ' ');
  check('el nombre se ve antes de escribir la contraseña',
    txtZ.includes('Te han compartido') && txtZ.includes('Open Code api, rafa cacao'), txtZ.slice(0, 140));
  check('el nombre aparece aunque el secreto siga bloqueado', txtZ.includes('Introduce la contraseña'));

  // ---------- R. remoteStorage: permiso con PKCE, guardar y sincronizar ----------
  const { w: R1, llamadas: llaR, almacen: almR } = makePage('https://adelafoofur82.github.io/CompartirSeguro/');
  await sleep(500);
  [...R1.document.querySelectorAll('button')].find(b => b.textContent.includes('Mis compartidos')).click();
  await sleep(200);
  setVal(R1, R1.document.querySelector('input[placeholder="usuario@servidor"]'), 'adela@ejemplo.test');
  await sleep(100);
  [...R1.document.querySelectorAll('button')].find(b => b.textContent.includes('Conectar')).click();
  await sleep(600);

  const descubrimiento = llaR.find(x => x.url.includes('webfinger'));
  check('rs: descubre por WebFinger', !!descubrimiento && /webfinger\?resource=acct:adela(@|%40)ejemplo\.test/.test(descubrimiento.url),
    descubrimiento && descubrimiento.url);
  const pendienteR = JSON.parse(R1.localStorage.getItem('compartir_rs_pending_v1') || '{}');
  check('rs: guarda la URL de permiso para reintentar', !!pendienteR.authorize);
  const destino = new URL(pendienteR.authorize || 'https://x.invalid/');
  check('rs: manda al servidor de permisos', destino.origin + destino.pathname === 'https://ejemplo.test/oauth/adela',
    destino.origin + destino.pathname);
  check('rs: pide codigo con PKCE S256',
    destino.searchParams.get('response_type') === 'code' &&
    destino.searchParams.get('code_challenge_method') === 'S256' &&
    (destino.searchParams.get('code_challenge') || '').length >= 40,
    destino.searchParams.get('code_challenge_method'));
  check('rs: pide el scope de la app', destino.searchParams.get('scope') === 'compartirseguro:rw',
    destino.searchParams.get('scope'));
  check('rs: redirect_uri vuelve a la app',
    destino.searchParams.get('redirect_uri') === 'https://adelafoofur82.github.io/CompartirSeguro/',
    destino.searchParams.get('redirect_uri'));
  check('rs: el verificador se guarda pendiente (no viaja en la URL)',
    !destino.searchParams.get('code_verifier') &&
    (R1.localStorage.getItem('compartir_rs_pending_v1') || '').includes('verifier'));

  // Vuelta del permiso con el código
  const pendienteGuardado = R1.localStorage.getItem('compartir_rs_pending_v1');
  const stateR = JSON.parse(pendienteGuardado).state;
  const volvio = makePage('https://adelafoofur82.github.io/CompartirSeguro/?code=ABC&state=' + stateR,
    [], null, false, { compartir_rs_pending_v1: pendienteGuardado });
  await sleep(1500);
  const canje = volvio.llamadas.find(x => x.url.endsWith('/oauth/token'));
  check('rs: canjea el codigo en /oauth/token', !!canje && canje.method === 'POST', canje && canje.method);
  check('rs: el canje lleva el verificador',
    !!canje && String(canje.body).includes('code_verifier=') && String(canje.body).includes('grant_type=authorization_code'),
    canje && String(canje.body).slice(0, 60));
  const cuentasGuardadas = JSON.parse(volvio.w.localStorage.getItem('compartir_rs_cuentas_v1') || '[]');
  const conexion = cuentasGuardadas[0] || null;
  check('rs: guarda el token de la cuenta', !!conexion && conexion.token === 'TOKEN123' && conexion.href === 'https://ejemplo.test/storage/adela/',
    conexion && conexion.usuario);
  check('rs: la cuenta queda marcada como activa',
    volvio.w.localStorage.getItem('compartir_rs_activa_v1') === 'https://ejemplo.test/storage/adela/');

  // Con conexión: al generar, se sube al almacén
  const listo = volvio.w;
  setVal(listo, listo.document.querySelector('input[placeholder="Mínimo 4 caracteres"]'), 'clave-segura-123');
  setVal(listo, listo.document.querySelector('input[placeholder="Ej: Clave WiFi casa"]'), 'En el almacén');
  setVal(listo, listo.document.querySelector('textarea'), 'secreto sincronizado');
  await sleep(700);
  [...listo.document.querySelectorAll('button')].find(b => b.textContent.includes('Generar Enlace')).click();
  for (let i = 0; i < 120; i++) { await sleep(100); if (volvio.almacen.size) break; }
  const subido = [...volvio.almacen.entries()][0];
  check('rs: el enlace nuevo se guarda en el almacén', volvio.almacen.size === 1, 'docs=' + volvio.almacen.size);
  check('rs: el documento lleva nombre y url',
    !!subido && subido[1].nombre === 'En el almacén' && String(subido[1].url).includes('?s='),
    subido && subido[1].nombre);
  check('rs: la subida va con Bearer',
    volvio.llamadas.some(x => x.method === 'PUT' && String(x.headers.Authorization).startsWith('Bearer TOKEN123')));

  // Sincronizar en otro navegador: aparece lo que hay en el almacén
  const sincro = makePage('https://adelafoofur82.github.io/CompartirSeguro/', [], null, false, {
    compartir_rs_cuentas_v1: JSON.stringify(cuentasGuardadas),
    compartir_rs_activa_v1: 'https://ejemplo.test/storage/adela/'
  });
  await sleep(1200);
  check('rs: al abrir pide la lista del almacén',
    sincro.llamadas.some(x => x.url.endsWith('/compartirseguro/enlaces/')), sincro.llamadas.length + ' llamadas');

  // ---------- R2. Varias cuentas de remoteStorage ----------
  const dosCuentas = [
    { usuario: 'adela@ejemplo.test', href: 'https://ejemplo.test/storage/adela/', auth: 'https://ejemplo.test/oauth/adela', token: 'T1' },
    { usuario: 'grupo@otro.test', href: 'https://otro.test/storage/grupo/', auth: 'https://otro.test/oauth/grupo', token: 'T2' }
  ];
  const R3 = makePage('https://adelafoofur82.github.io/CompartirSeguro/', [], null, false, {
    compartir_rs_cuentas_v1: JSON.stringify(dosCuentas),
    compartir_rs_activa_v1: dosCuentas[1].href
  });
  await sleep(1200);
  [...R3.w.document.querySelectorAll('button')].find(b => b.textContent.includes('Mis compartidos')).click();
  await sleep(300);
  const txtR3 = R3.w.document.body.textContent.replace(/\s+/g, ' ');
  check('rs: lista las dos cuentas', txtR3.includes('adela@ejemplo.test') && txtR3.includes('grupo@otro.test'),
    txtR3.slice(0, 120));
  check('rs: usa la cuenta activa guardada', R3.llamadas.some(x => x.url.startsWith('https://otro.test/storage/grupo/compartirseguro/enlaces/')),
    R3.llamadas.map(x => x.url).slice(0, 3).join(' | '));

  // cambiar de cuenta con el selector
  const selector = [...R3.w.document.querySelectorAll('select')].find(s => [...s.options].some(o => o.value === dosCuentas[0].href));
  check('rs: hay selector de cuenta', !!selector);
  selector.value = dosCuentas[0].href;
  selector.dispatchEvent(new R3.w.Event('change', { bubbles: true }));
  await sleep(1200);
  check('rs: al cambiar de cuenta sincroniza la nueva',
    R3.llamadas.some(x => x.url.startsWith('https://ejemplo.test/storage/adela/compartirseguro/enlaces/')),
    R3.llamadas.slice(-3).map(x => x.url).join(' | '));
  check('rs: la cuenta elegida se recuerda',
    R3.w.localStorage.getItem('compartir_rs_activa_v1') === dosCuentas[0].href,
    R3.w.localStorage.getItem('compartir_rs_activa_v1'));

  // quitar la cuenta activa deja la otra
  [...R3.w.document.querySelectorAll('button')].find(b => b.textContent.includes('Quitar cuenta')).click();
  await sleep(300);
  const quedan = JSON.parse(R3.w.localStorage.getItem('compartir_rs_cuentas_v1') || '[]');
  check('rs: quitar la cuenta activa la elimina y activa la otra',
    quedan.length === 1 && quedan[0].href === dosCuentas[1].href,
    JSON.stringify(quedan.map(c => c.usuario)));

  // ---------- X2. Aire entre controles ----------
  check('ninguna fila de controles queda sin separacion', !/class="flex"/.test(htmlFuente),
    (htmlFuente.match(/class="flex"/g) || []).length + ' filas sin gap');
  check('el ojo va separado del campo de contraseña',
    (htmlFuente.match(/class="flex gap-2">\s*\n\s*<input :type="show/g) || []).length === 2,
    (htmlFuente.match(/class="flex gap-2">/g) || []).length + ' filas con gap');
  check('los botones de copiar/compartir llevan gap',
    !/class="flex gap-1"/.test(htmlFuente));

  // ---------- V2. Texto libre sin etiqueta de campo ----------
  const { w: T1 } = makePage('https://adelafoofur82.github.io/CompartirSeguro/');
  await sleep(500);
  setVal(T1, T1.document.querySelector('input[placeholder="Mínimo 4 caracteres"]'), 'clave-segura-123');
  setVal(T1, T1.document.querySelector('textarea'), 'coco');
  await sleep(600);
  [...T1.document.querySelectorAll('button')].find(b => b.textContent.includes('Generar Enlace')).click();
  let urlT1 = '';
  for (let i = 0; i < 120; i++) {
    await sleep(100);
    const inp = [...T1.document.querySelectorAll('input[readonly]')].find(x => x.value.startsWith('http'));
    if (inp) { urlT1 = inp.value; break; }
  }
  const { w: T2 } = makePage(urlT1, []);
  await sleep(500);
  setVal(T2, T2.document.querySelector('input[type="password"]'), 'clave-segura-123');
  [...T2.document.querySelectorAll('button')].find(b => b.textContent.includes('Desbloquear')).click();
  for (let i = 0; i < 120; i++) { await sleep(100); if (T2.document.body.textContent.includes('coco')) break; }
  const txtT2 = T2.document.body.textContent.replace(/\s+/g, ' ');
  check('texto libre: no aparece etiqueta de campo', !/Campo \d/.test(txtT2), txtT2.slice(0, 120));
  check('texto libre: no hay caja de campo', !T2.document.querySelector('.campo-fila'));
  check('texto libre: el valor se ve', txtT2.includes('coco'));
  check('texto libre: sigue habiendo boton copiar',
    [...T2.document.querySelectorAll('button')].filter(b => b.textContent.includes('Copiar')).length === 1);

  // ---------- W2. Acortador propio (l.eines.net) ----------
  const { w: A1, llamadas: llaA } = makePage('https://adelafoofur82.github.io/CompartirSeguro/');
  await sleep(500);
  setVal(A1, A1.document.querySelector('input[placeholder="Mínimo 4 caracteres"]'), 'clave-segura-123');
  setVal(A1, A1.document.querySelector('textarea'), 'secreto para acortar');
  await sleep(600);
  [...A1.document.querySelectorAll('button')].find(b => b.textContent.includes('Generar Enlace')).click();
  let urlA1 = '';
  for (let i = 0; i < 120; i++) {
    await sleep(100);
    const inp = [...A1.document.querySelectorAll('input[readonly]')].find(x => x.value.startsWith('http'));
    if (inp) { urlA1 = inp.value; break; }
  }
  const btnAcortar = [...A1.document.querySelectorAll('button')].find(b => b.textContent.includes('Acortar'));
  check('acortador: se ofrece tras generar', !!btnAcortar);
  btnAcortar.click();
  await sleep(150);
  const campoRuta = A1.document.querySelector('input[placeholder^="ruta personalizada"]');
  check('acortador: pide la ruta (opcional)', !!campoRuta);

  // sin ruta: se manda solo la url
  const btnCrear = () => [...A1.document.querySelectorAll('button')].find(b => b.textContent.includes('Crear enlace corto'));
  btnCrear().click();
  await sleep(500);
  const peticion = llaA.filter(x => x.url.includes('l.eines.net/shorten')).pop();
  check('acortador: manda la url generada',
    !!peticion && JSON.parse(peticion.body).url === urlA1, peticion && peticion.body.slice(0, 60));
  check('acortador: sin ruta no manda path', !!peticion && !('path' in JSON.parse(peticion.body)));
  const cortoA1 = [...A1.document.querySelectorAll('input[readonly]')].map(i => i.value).find(v => v.startsWith('https://l.eines.net/'));
  check('acortador: muestra el enlace corto', cortoA1 === 'https://l.eines.net/kd62c0', cortoA1);

  // con ruta personalizada y error de ruta ocupada
  const { w: A2, llamadas: llaA2 } = makePage('https://adelafoofur82.github.io/CompartirSeguro/');
  await sleep(400);
  setVal(A2, A2.document.querySelector('input[placeholder="Mínimo 4 caracteres"]'), 'clave-segura-123');
  setVal(A2, A2.document.querySelector('textarea'), 'otro secreto');
  await sleep(600);
  [...A2.document.querySelectorAll('button')].find(b => b.textContent.includes('Generar Enlace')).click();
  for (let i = 0; i < 120; i++) {
    await sleep(100);
    if ([...A2.document.querySelectorAll('input[readonly]')].some(x => x.value.startsWith('http'))) break;
  }
  [...A2.document.querySelectorAll('button')].find(b => b.textContent.includes('Acortar')).click();
  await sleep(150);
  setVal(A2, A2.document.querySelector('input[placeholder^="ruta personalizada"]'), 'mi-clave-wifi');
  [...A2.document.querySelectorAll('button')].find(b => b.textContent.includes('Crear enlace corto')).click();
  await sleep(500);
  const conRuta = llaA2.filter(x => x.url.includes('l.eines.net/shorten')).pop();
  check('acortador: manda la ruta personalizada',
    !!conRuta && JSON.parse(conRuta.body).path === 'mi-clave-wifi', conRuta && conRuta.body.slice(0, 80));
  const cortoA2 = [...A2.document.querySelectorAll('input[readonly]')].map(i => i.value).find(v => v.startsWith('https://l.eines.net/'));
  check('acortador: muestra la ruta elegida', cortoA2 === 'https://l.eines.net/mi-clave-wifi', cortoA2);

  // ruta ocupada -> mensaje del servidor
  [...A2.document.querySelectorAll('button')].find(b => b.textContent.includes('Acortar') || b.textContent.includes('Crear enlace corto'));
  const { w: A3 } = makePage('https://adelafoofur82.github.io/CompartirSeguro/');
  await sleep(400);
  setVal(A3, A3.document.querySelector('input[placeholder="Mínimo 4 caracteres"]'), 'clave-segura-123');
  setVal(A3, A3.document.querySelector('textarea'), 'tercero');
  await sleep(600);
  [...A3.document.querySelectorAll('button')].find(b => b.textContent.includes('Generar Enlace')).click();
  for (let i = 0; i < 120; i++) {
    await sleep(100);
    if ([...A3.document.querySelectorAll('input[readonly]')].some(x => x.value.startsWith('http'))) break;
  }
  [...A3.document.querySelectorAll('button')].find(b => b.textContent.includes('Acortar')).click();
  await sleep(150);
  setVal(A3, A3.document.querySelector('input[placeholder^="ruta personalizada"]'), 'ocupada');
  [...A3.document.querySelectorAll('button')].find(b => b.textContent.includes('Crear enlace corto')).click();
  await sleep(500);
  check('acortador: enseña el error de ruta ocupada',
    A3.document.body.textContent.includes('ja està en ús'), A3.document.body.textContent.slice(-160));

  // ---------- W3. El texto del historial depende de si hay almacén ----------
  const ejemploEntrada = {
    id: 'x1', name: 'Ejemplo', type: 'text', fieldCount: 0, size: 10, packedSize: 10,
    compressed: false, urlLength: 40, hash: 'h', url: 'https://adelafoofur82.github.io/CompartirSeguro/?s=h',
    openCount: 0, openedAt: null, date: Date.now()
  };
  const { w: B1 } = makePage('https://adelafoofur82.github.io/CompartirSeguro/', [ejemploEntrada]);
  await sleep(400);
  [...B1.document.querySelectorAll('button')].find(b => b.textContent.includes('Mis compartidos')).click();
  await sleep(150);
  const txtB1 = B1.document.body.textContent.replace(/\s+/g, ' ');

  const { w: B2 } = makePage('https://adelafoofur82.github.io/CompartirSeguro/', [ejemploEntrada], null, false, {
    compartir_rs_cuentas_v1: JSON.stringify([{ usuario: 'adela@ejemplo.test', href: 'https://ejemplo.test/storage/adela/', auth: 'https://ejemplo.test/oauth/adela', token: 'T1' }]),
    compartir_rs_activa_v1: 'https://ejemplo.test/storage/adela/'
  });
  B2.fetch = async (url) => {
    const u = String(url);
    if (u.endsWith('/compartirseguro/enlaces/')) {
      return new B2.Response(JSON.stringify({ items: { 'a.json': {} } }), { status: 200 });
    }
    return new B2.Response(JSON.stringify({ id: 'a', nombre: 'Del almacén', tipo: 'text', bytes: 3,
      url: 'https://adelafoofur82.github.io/CompartirSeguro/?s=x', creado: new Date().toISOString() }), { status: 200 });
  };
  [...B2.document.querySelectorAll('button')].find(b => b.textContent.includes('Mis compartidos')).click();
  await sleep(200);
  [...B2.document.querySelectorAll('button')].find(b => b.textContent.includes('Sincronizar')).click();
  await sleep(700);
  const txtB2 = B2.document.body.textContent.replace(/\s+/g, ' ');
  check('con almacén: ya no dice que haga falta un servidor', !txtB2.includes('haría falta un servidor'),
    txtB2.slice(0, 140));

  // ---------- W4. Borrar el corto junto con el secreto ----------
  const { w: C1, llamadas: llaC } = makePage('https://adelafoofur82.github.io/CompartirSeguro/');
  await sleep(500);
  setVal(C1, C1.document.querySelector('input[placeholder="Mínimo 4 caracteres"]'), 'clave-segura-123');
  setVal(C1, C1.document.querySelector('input[placeholder="Ej: Clave WiFi casa"]'), 'Con corto');
  setVal(C1, C1.document.querySelector('textarea'), 'secreto con enlace corto');
  await sleep(600);
  [...C1.document.querySelectorAll('button')].find(b => b.textContent.includes('Generar Enlace')).click();
  for (let i = 0; i < 120; i++) {
    await sleep(100);
    if ([...C1.document.querySelectorAll('input[readonly]')].some(x => x.value.startsWith('http'))) break;
  }
  [...C1.document.querySelectorAll('button')].find(b => b.textContent.includes('Acortar')).click();
  await sleep(150);
  setVal(C1, C1.document.querySelector('input[placeholder^="ruta personalizada"]'), 'mi-corto');
  [...C1.document.querySelectorAll('button')].find(b => b.textContent.includes('Crear enlace corto')).click();
  await sleep(500);

  const guardada = (JSON.parse(C1.localStorage.getItem('secure_share_history_v1')) || [])[0] || {};
  check('corto: guarda shortUrl y creatorId en el historial',
    !!guardada.short && guardada.short.shortUrl === 'mi-corto' && guardada.short.creatorId === 'CREATOR123',
    JSON.stringify(guardada.short));

  // abrir el historial y borrar: debe borrar también el corto
  [...C1.document.querySelectorAll('button')].find(b => b.textContent.includes('Mis compartidos')).click();
  await sleep(200);
  const txtC1 = C1.document.body.textContent.replace(/\s+/g, ' ');
  check('corto: el historial marca el enlace corto', txtC1.includes('mi-corto'), txtC1.slice(0, 120));

  let preguntado = '';
  C1.confirm = (m) => { preguntado = m; return true; };
  [...C1.document.querySelectorAll('button')].find(b => b.getAttribute('title') === 'Eliminar').click();
  await sleep(600);
  const borrado = llaC.filter(x => x.method === 'DELETE').pop();
  check('corto: pide confirmación mencionando el corto', preguntado.includes('mi-corto'), preguntado);
  check('corto: borra el enlace corto al borrar el secreto',
    !!borrado && borrado.url === 'https://l.eines.net/mi-corto', borrado && borrado.url);
  check('corto: el borrado lleva el creatorId',
    !!borrado && JSON.parse(borrado.body).creatorId === 'CREATOR123', borrado && borrado.body);
  check('corto: el secreto desaparece del historial',
    (JSON.parse(C1.localStorage.getItem('secure_share_history_v1')) || []).length === 0);

  // ---------- W5. Con almacén, manda el almacén (no se mezcla lo local) ----------
  const cuentaOk = [{ usuario: 'adela@ejemplo.test', href: 'https://ejemplo.test/storage/adela/', auth: 'https://ejemplo.test/oauth/adela', token: 'T1' }];
  const localSobra = [{
    id: 'solo-local', name: 'Borrado en el almacén', type: 'text', fieldCount: 0, size: 5,
    urlLength: 30, hash: 'h', url: 'https://adelafoofur82.github.io/CompartirSeguro/?s=h',
    openCount: 0, openedAt: null, date: Date.now()
  }];
  const docAlmacen = {
    id: 'en-almacen', nombre: 'Sí está en el almacén', tipo: 'text', campos: 0, bytes: 12,
    urlLength: 40, url: 'https://adelafoofur82.github.io/CompartirSeguro/?s=abc',
    corto: { url: 'https://l.eines.net/abc', shortUrl: 'abc', creatorId: 'C1', domain: 'l.eines.net' },
    creado: new Date().toISOString()
  };
  const { w: D1 } = makePage('https://adelafoofur82.github.io/CompartirSeguro/', localSobra, null, false, {
    compartir_rs_cuentas_v1: JSON.stringify(cuentaOk),
    compartir_rs_activa_v1: cuentaOk[0].href
  });
  // el almacén devuelve ese único documento
  D1.fetch = async (url, opts = {}) => {
    const u = String(url);
    if (u.endsWith('/compartirseguro/enlaces/')) {
      return new D1.Response(JSON.stringify({ items: { 'en-almacen.json': {} } }), { status: 200, headers: { 'Content-Type': 'application/ld+json' } });
    }
    if (u.endsWith('/en-almacen.json')) {
      return new D1.Response(JSON.stringify(docAlmacen), { status: 200 });
    }
    return new D1.Response('{}', { status: 404 });
  };
  [...D1.document.querySelectorAll('button')].find(b => b.textContent.includes('Mis compartidos')).click();
  await sleep(200);
  [...D1.document.querySelectorAll('button')].find(b => b.textContent.includes('Sincronizar')).click();
  await sleep(800);
  const trasSincro = JSON.parse(D1.localStorage.getItem('secure_share_history_v1') || '[]');
  check('con almacén: desaparece lo que ya no está en el almacén',
    trasSincro.length === 1 && trasSincro[0].id === 'en-almacen',
    JSON.stringify(trasSincro.map(x => x.id)));
  check('con almacén: se trae el enlace corto guardado',
    trasSincro[0] && trasSincro[0].short && trasSincro[0].short.shortUrl === 'abc',
    JSON.stringify(trasSincro[0] && trasSincro[0].short));
  const txtD1 = D1.document.body.textContent.replace(/\s+/g, ' ');
  check('con almacén: el historial muestra solo lo del almacén',
    txtD1.includes('Sí está en el almacén') && !txtD1.includes('Borrado en el almacén'),
    txtD1.slice(0, 140));

  // sin almacén no se toca el historial local
  const { w: D2 } = makePage('https://adelafoofur82.github.io/CompartirSeguro/', localSobra);
  await sleep(400);
  [...D2.document.querySelectorAll('button')].find(b => b.textContent.includes('Mis compartidos')).click();
  await sleep(150);
  check('sin almacén: el historial local sigue intacto',
    D2.document.body.textContent.includes('Borrado en el almacén'));

  // ---------- W6. Sin aviso de aperturas, y el corto se puede copiar ----------
  check('ya no queda el aviso de aperturas', !/Las aperturas solo se marcan/.test(htmlFuente));

  const conCorto = [{
    id: 'cc1', name: 'caca', type: 'text', fieldCount: 0, size: 4, urlLength: 124, hash: 'h',
    url: 'https://adelafoofur82.github.io/CompartirSeguro/?s=h',
    short: { url: 'https://l.eines.net/93kdyj', shortUrl: '93kdyj', creatorId: 'C9', domain: 'l.eines.net' },
    openCount: 0, openedAt: null, date: Date.now()
  }];
  const { w: E1, clip: clipE1 } = makePage('https://adelafoofur82.github.io/CompartirSeguro/', conCorto);
  await sleep(400);
  [...E1.document.querySelectorAll('button')].find(b => b.textContent.includes('Mis compartidos')).click();
  await sleep(200);
  const botonCorto = [...E1.document.querySelectorAll('button')].find(b => b.textContent.includes('93kdyj'));
  check('el corto aparece como botón en el historial', !!botonCorto,
    [...E1.document.querySelectorAll('button')].map(b => b.textContent.trim()).join(' | ').slice(0, 120));
  botonCorto.click();
  await sleep(200);
  check('copiar el corto pega la url corta', clipE1.text === 'https://l.eines.net/93kdyj', JSON.stringify(clipE1.text));
  check('feedback al copiar el corto',
    [...E1.document.querySelectorAll('button')].some(b => b.textContent.includes('copiado')));

  // ---------- W7. El corto no se pierde al sincronizar ----------
  const cuentaC = [{ usuario: 'adela@ejemplo.test', href: 'https://ejemplo.test/storage/adela/', auth: 'https://ejemplo.test/oauth/adela', token: 'T1' }];
  const localConCorto = [{
    id: 'caca', name: 'caca', type: 'text', fieldCount: 0, size: 4, urlLength: 124, hash: 'h',
    url: 'https://adelafoofur82.github.io/CompartirSeguro/?s=h',
    short: { url: 'https://l.eines.net/93kdyj', shortUrl: '93kdyj', creatorId: 'C9', domain: 'l.eines.net' },
    openCount: 0, openedAt: null, date: Date.now()
  }];
  const docSinCorto = {
    id: 'caca', nombre: 'caca', tipo: 'text', campos: 0, bytes: 4, urlLength: 124,
    url: 'https://adelafoofur82.github.io/CompartirSeguro/?s=h', creado: new Date().toISOString()
  };
  const llaF = [];
  const { w: F1 } = makePage('https://adelafoofur82.github.io/CompartirSeguro/', localConCorto, null, false, {
    compartir_rs_cuentas_v1: JSON.stringify(cuentaC),
    compartir_rs_activa_v1: cuentaC[0].href
  }, async (w, url, opts = {}) => {
    const u = String(url);
    const metodo = (opts.method || 'GET').toUpperCase();
    llaF.push({ url: u, method: metodo, body: opts.body });
    if (u.endsWith('/compartirseguro/enlaces/')) {
      return new w.Response(JSON.stringify({ items: { 'caca.json': {} } }), { status: 200 });
    }
    if (metodo === 'PUT') return new w.Response('', { status: 201 });
    if (u.endsWith('/caca.json')) return new w.Response(JSON.stringify(docSinCorto), { status: 200 });
    return new w.Response('{}', { status: 404 });
  });
  [...F1.document.querySelectorAll('button')].find(b => b.textContent.includes('Mis compartidos')).click();
  await sleep(200);
  [...F1.document.querySelectorAll('button')].find(b => b.textContent.includes('Sincronizar')).click();
  await sleep(900);
  const tras = (JSON.parse(F1.localStorage.getItem('secure_share_history_v1')) || [])[0] || {};
  check('el corto sobrevive a la sincronización', !!tras.short && tras.short.shortUrl === '93kdyj',
    JSON.stringify(tras.short));
  check('y se sube al almacén para no volver a perderlo',
    llaF.some(x => x.method === 'PUT' && String(x.body).includes('93kdyj')),
    llaF.filter(x => x.method === 'PUT').map(x => String(x.body).slice(0, 40)).join(' | '));
  const txtF1 = F1.document.body.textContent.replace(/\s+/g, ' ');
  check('la píldora del corto se ve tras sincronizar', txtF1.includes('93kdyj'), txtF1.slice(0, 140));

  // ---------- W8. Modo oscuro ----------
  const { w: G1 } = makePage('https://adelafoofur82.github.io/CompartirSeguro/', []);
  await sleep(400);
  check('tema claro por defecto (sistema claro)', G1.document.documentElement.getAttribute('data-theme') === 'light',
    G1.document.documentElement.getAttribute('data-theme'));
  const btnTema = () => [...G1.document.querySelectorAll('button')].find(b => b.textContent.includes('🌙') || b.textContent.includes('☀️'));
  check('hay botón de tema', !!btnTema(), btnTema() && btnTema().textContent.trim());
  btnTema().click();
  await sleep(150);
  check('el botón pasa a oscuro', G1.document.documentElement.getAttribute('data-theme') === 'dark');
  check('el tema se recuerda', G1.localStorage.getItem('tema') === 'dark', G1.localStorage.getItem('tema'));
  check('el icono cambia a sol', !!btnTema() && btnTema().textContent.includes('☀️'));

  const { w: G2 } = makePage('https://adelafoofur82.github.io/CompartirSeguro/', [], null, false, { tema: 'dark' });
  await sleep(400);
  check('al abrir respeta el tema guardado', G2.document.documentElement.getAttribute('data-theme') === 'dark',
    G2.document.documentElement.getAttribute('data-theme'));
  check('el CSS define la paleta oscura', /\.campo\{[^}]*--color-superficie|:root\[data-theme=dark\]/.test(cssCompilado) ||
    /data-theme=dark/.test(cssCompilado));

  // ---------- W9. Cabecera: acciones agrupadas a la derecha ----------
  const { w: H1 } = makePage('https://adelafoofur82.github.io/CompartirSeguro/', []);
  await sleep(400);
  H1.dispatchEvent(new H1.Event('beforeinstallprompt'));
  await sleep(150);
  const cabeceraH = H1.document.querySelector('img[src="icon.svg"]').closest('div').parentElement;
  const hijos = [...cabeceraH.children];
  check('la cabecera tiene dos bloques (marca y acciones)', hijos.length === 2, 'hijos=' + hijos.length);
  const acciones = hijos[hijos.length - 1];
  const botones = [...acciones.querySelectorAll('button')].map(b => b.textContent.trim());
  check('tema e Instálame van juntos a la derecha',
    botones.length === 2 && botones[0].includes('Instálame') && /[🌙☀️]/.test(botones[1]),
    JSON.stringify(botones));
  check('el botón de tema es el último', /[🌙☀️]/.test(botones[botones.length - 1]), botones[botones.length - 1]);

  // ---------- W10. Sin dependencias externas: la app funciona sin red ----------
  check('la página no carga Vue desde un CDN', !/cdn\.|jsdelivr|unpkg/i.test(htmlFuente),
    (htmlFuente.match(/https:\/\/[^"'\s]+/g) || []).filter(u => /cdn|jsdelivr|unpkg/i.test(u)).join(' '));
  check('Vue se sirve en local', htmlFuente.includes('src="vue.global.prod.js"'));
  check('el fichero de Vue existe', fs.existsSync(path.join(ROOT, 'vue.global.prod.js')));
  const swFuente = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
  check('el service worker cachea Vue', swFuente.includes("./vue.global.prod.js"));
  check('no hay ninguna hoja de estilos externa', !/<link[^>]+href="https?:/i.test(htmlFuente));

  const failed = results.filter(r => !r.ok);
  console.log('\n' + (results.length - failed.length) + '/' + results.length + ' comprobaciones OK');
  process.exit(failed.length ? 1 : 0);
})();
