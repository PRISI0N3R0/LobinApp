/* LobinApp © 2026. Todos los derechos reservados. Prohibida copia o redistribución. */
/* ========== ESTADO ========== */
let currentWeather = "No disponible";
let currentLat = null, currentLon = null;
let jornadaActiva = JSON.parse(localStorage.getItem('bass_jornada_activa') || 'null');
let ultimoSenuelo = '';
try { const u = localStorage.getItem('bass_ultimo_senuelo'); if (u) ultimoSenuelo = JSON.parse(u); } catch(e) { ultimoSenuelo = localStorage.getItem('bass_ultimo_senuelo') || ''; }
let pickerModo = null;       // 'captura' | 'cambiar' | 'inicio' | 'editar-cap'
let pickerCarpetaId = null;  // null = viendo carpetas
let timerInterval = null;
let pendienteInicio = null;  // datos de jornada mientras elige señuelo inicial

/* ========== HELPERS ========== */
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const $ = id => document.getElementById(id);

/* --- Almacenamiento ampliado (IndexedDB + memoria; mucho más espacio que localStorage) --- */
const DB_NAME = 'LobinAppDB';
const DB_STORE = 'kv';
const DATA_KEYS_ALL = [
  'bass_presas', 'bass_jornadas', 'bass_jornada_activa', 'bass_capturas',
  'bass_senuelos', 'bass_carpetas_senuelo', 'bass_plomos', 'bass_carpetas_plomo',
  'bass_anzuelos', 'bass_carpetas_anzuelo', 'bass_ultimo_senuelo', 'bass_tema'
];
let mem = Object.create(null);
let dbReady = null;

function openDB() {
  if (dbReady) return dbReady;
  dbReady = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(DB_STORE)) db.createObjectStore(DB_STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbReady;
}

async function idbGet(key) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(DB_STORE, 'readonly');
    const r = tx.objectStore(DB_STORE).get(key);
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

async function idbSet(key, val) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(DB_STORE, 'readwrite');
    tx.objectStore(DB_STORE).put(val, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

const BIG_KEYS = new Set(['bass_senuelos', 'bass_capturas']); // solo IndexedDB (fotos grandes)

const load = (key, def = []) => {
  if (mem[key] !== undefined) {
    try { return JSON.parse(JSON.stringify(mem[key])); } catch { return mem[key]; }
  }
  const raw = localStorage.getItem(key);
  if (raw === null) return typeof def === 'object' ? JSON.parse(JSON.stringify(def)) : def;
  try { return JSON.parse(raw); } catch { return def; }
};

const save = (key, val) => {
  mem[key] = val;
  // Datos grandes (fotos): no usar localStorage
  if (!BIG_KEYS.has(key)) {
    try { localStorage.setItem(key, JSON.stringify(val)); } catch (e) {
      console.warn('localStorage lleno:', key);
    }
  } else {
    try { localStorage.removeItem(key); } catch (e) {}
  }
  idbSet(key, val).catch(err => console.warn('IDB save', key, err));
};

function scoreData(val) {
  if (val == null) return -1;
  if (Array.isArray(val)) {
    // prioriza arrays con más items y con fotos
    let score = val.length * 1000;
    val.forEach(it => {
      if (it && it.foto) score += 50;
      if (it && it.cantidad != null) score += 5;
      if (it && it.nombre) score += 2;
    });
    return score;
  }
  try { return JSON.stringify(val).length; } catch { return 0; }
}

async function initStorage() {
  try {
    await openDB();
    for (const key of DATA_KEYS_ALL) {
      let idbVal = await idbGet(key);
      let lsVal = undefined;
      const raw = localStorage.getItem(key);
      if (raw !== null) {
        try { lsVal = JSON.parse(raw); } catch { lsVal = raw; }
      }
      // Elige la fuente con más datos reales (evita perder fotos de señuelos)
      let best = undefined;
      const sIdb = scoreData(idbVal);
      const sLs = scoreData(lsVal);
      if (sIdb < 0 && sLs < 0) best = undefined;
      else if (sIdb >= sLs) best = idbVal;
      else best = lsVal;

      if (best !== undefined) {
        mem[key] = best;
        await idbSet(key, best);
        if (BIG_KEYS.has(key)) {
          try { localStorage.removeItem(key); } catch (e) {}
        }
      }
    }
  } catch (e) {
    console.warn('IndexedDB no disponible, usando localStorage', e);
    DATA_KEYS_ALL.forEach(key => {
      const raw = localStorage.getItem(key);
      if (raw !== null) {
        try { mem[key] = JSON.parse(raw); } catch { mem[key] = raw; }
      }
    });
  }
  actualizarInfoAlmacenamiento();
}

async function actualizarInfoAlmacenamiento() {
  const el = $('storage-info');
  if (!el) return;
  try {
    if (navigator.storage && navigator.storage.estimate) {
      const est = await navigator.storage.estimate();
      const used = (est.usage || 0) / (1024 * 1024);
      const quota = (est.quota || 0) / (1024 * 1024);
      el.textContent = `Espacio: ${used.toFixed(1)} MB usados` + (quota ? ` / ~${Math.round(quota)} MB` : '');
    }
  } catch (e) {}
}

// Señuelos/caja: livianas. Capturas: 720p con buena calidad.
function processImageFile(file, maxSide, quality) {
  return new Promise(res => {
    if (!file) return res("");
    const r = new FileReader();
    r.onload = e => {
      const img = new Image();
      img.onload = () => {
        const c = document.createElement('canvas');
        const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
        c.width = Math.round(img.width * scale);
        c.height = Math.round(img.height * scale);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        res(c.toDataURL('image/jpeg', quality));
      };
      img.onerror = () => res("");
      img.src = e.target.result;
    };
    r.onerror = () => res("");
    r.readAsDataURL(file);
  });
}
const processImage = file => processImageFile(file, 520, 0.5);       // señuelos / general
const processImageCaptura = file => processImageFile(file, 1280, 0.72); // capturas ~720p-1080 lado largo


function confirmModal(msg) {
  return new Promise(resolve => {
    const modal = $('modal');
    $('modal-msg').textContent = msg;
    modal.classList.remove('hidden');
    const si = $('modal-si'), no = $('modal-no');
    const cleanup = val => { modal.classList.add('hidden'); si.onclick = null; no.onclick = null; resolve(val); };
    si.onclick = () => cleanup(true);
    no.onclick = () => cleanup(false);
  });
}
function cerrarModal(id) { $(id).classList.add('hidden'); }

function toggleMenu(id) {
  const el = $(id);
  document.querySelectorAll('.dropdown').forEach(d => { if (d !== el) d.classList.add('hidden'); });
  el.classList.toggle('hidden');
}
document.addEventListener('click', e => {
  if (!e.target.closest('.menu-wrap')) document.querySelectorAll('.dropdown').forEach(d => d.classList.add('hidden'));
});


/* ========== TEMA CLARO / OSCURO ========== */
function toggleTema() {
  document.body.classList.toggle('tema-claro');
  const claro = document.body.classList.contains('tema-claro');
  localStorage.setItem('bass_tema', claro ? 'claro' : 'oscuro');
  const btn = $('theme-toggle');
  if (btn) btn.textContent = claro ? '🌙' : '☀️';
}
function aplicarTemaGuardado() {
  const t = localStorage.getItem('bass_tema');
  if (t === 'claro') {
    document.body.classList.add('tema-claro');
    if ($('theme-toggle')) $('theme-toggle').textContent = '🌙';
  } else {
    document.body.classList.remove('tema-claro');
    if ($('theme-toggle')) $('theme-toggle').textContent = '☀️';
  }
}

/* ========== STOCK BAJO ========== */
function actualizarAlertasStock() {
  const box = $('stock-alerts');
  const lista = $('lista-stock');
  const items = [];
  load('bass_senuelos', []).forEach(s => {
    const q = parseInt(s.cantidad, 10);
    const qty = isNaN(q) ? 1 : q;
    if (qty <= 1) items.push({ tipo: 'Señuelo', nombre: s.nombre || '—', qty, foto: s.foto || '' });
  });
  load('bass_plomos', []).forEach(p => {
    const q = parseInt(p.cantidad, 10);
    const qty = isNaN(q) ? 1 : q;
    if (qty <= 1) items.push({ tipo: 'Plomo', nombre: p.peso || p.nombre || '—', qty, foto: '' });
  });
  load('bass_anzuelos', []).forEach(a => {
    const q = parseInt(a.cantidad, 10);
    const qty = isNaN(q) ? 1 : q;
    if (qty <= 1) items.push({ tipo: 'Anzuelo', nombre: a.medida || a.nombre || '—', qty, foto: '' });
  });

  if (box) {
    if (!items.length) {
      box.innerHTML = '<span class="hint">Todo el stock está bien (≥ 2 unidades).</span>';
      box.classList.remove('hidden');
    } else {
      box.classList.remove('hidden');
      box.innerHTML = '<strong>⚠️ ' + items.length + ' ítem(s) con stock bajo</strong>';
    }
  }
  if (lista) {
    lista.innerHTML = items.map(it => `
      <div class="card${it.qty === 0 ? ' stock-out' : ' stock-low'}">
        ${it.foto ? `<img src="${it.foto}" alt="">` : ''}
        <strong>${it.tipo}: ${it.nombre}</strong>
        <span class="qty-badge">${it.qty === 0 ? 'Agotado' : 'Solo x1'}</span>
      </div>
    `).join('') || '';
  }
}

/* ========== COMPARTIR CAPTURA ========== */
async function compartirCaptura(id) {
  const c = load('bass_capturas').find(x => x.id === id);
  if (!c) return alert('Captura no encontrada');
  const presa = getPresas().find(p => p.id === c.presaId);
  const canvas = $('share-canvas');
  const ctx = canvas.getContext('2d');
  const W = 1080, H = 1350;
  canvas.width = W; canvas.height = H;

  // Fondo
  const grad = ctx.createLinearGradient(0, 0, 0, H);
  grad.addColorStop(0, '#0b1f14');
  grad.addColorStop(1, '#06140c');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, H);

  // Escamas sutiles
  ctx.strokeStyle = 'rgba(46,204,113,0.08)';
  ctx.lineWidth = 2;
  for (let y = 0; y < H; y += 36) {
    for (let x = 0; x < W; x += 64) {
      ctx.beginPath();
      ctx.arc(x + (y % 72 === 0 ? 0 : 32), y, 28, 0, Math.PI);
      ctx.stroke();
    }
  }

  // Marco
  ctx.strokeStyle = '#2ecc71';
  ctx.lineWidth = 8;
  ctx.strokeRect(40, 40, W - 80, H - 80);

  // Título
  ctx.fillStyle = '#2ecc71';
  ctx.font = 'bold 52px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('LobinApp', W / 2, 120);

  ctx.fillStyle = '#8fb89a';
  ctx.font = '28px system-ui, sans-serif';
  ctx.fillText(c.fechaHora || '', W / 2, 170);

  // Foto
  let yText = 220;
  if (c.foto) {
    try {
      const img = await loadImage(c.foto);
      const maxH = 620, maxW = W - 120;
      let iw = img.width, ih = img.height;
      const r = Math.min(maxW / iw, maxH / ih);
      iw *= r; ih *= r;
      const ix = (W - iw) / 2, iy = 200;
      // clip rounded
      ctx.save();
      roundRect(ctx, ix, iy, iw, ih, 20);
      ctx.clip();
      ctx.drawImage(img, ix, iy, iw, ih);
      ctx.restore();
      ctx.strokeStyle = '#1a4a32';
      ctx.lineWidth = 4;
      roundRect(ctx, ix, iy, iw, ih, 20);
      ctx.stroke();
      yText = iy + ih + 50;
    } catch (e) {
      yText = 280;
    }
  }

  ctx.fillStyle = '#e8f5e9';
  ctx.font = 'bold 64px system-ui, sans-serif';
  ctx.fillText(`🐟 ${c.peso}  ·  📏 ${c.medida}`, W / 2, yText);

  ctx.fillStyle = '#8fb89a';
  ctx.font = '36px system-ui, sans-serif';
  let line = 0;
  if (c.senuelo) { ctx.fillText(`🪝 ${c.senuelo}`, W / 2, yText + 60 + line * 48); line++; }
  if (c.anzuelo) { ctx.fillText(`Anzuelo: ${c.anzuelo}`, W / 2, yText + 60 + line * 48); line++; }
  if (c.plomo) { ctx.fillText(`Plomo: ${c.plomo}`, W / 2, yText + 60 + line * 48); line++; }
  if (presa) { ctx.fillText(`📍 ${presa.nombre}`, W / 2, yText + 60 + line * 48); line++; }

  ctx.fillStyle = '#2ecc71';
  ctx.font = 'bold 28px system-ui, sans-serif';
  ctx.fillText('¡Buena pesca!', W / 2, H - 80);

  // Compartir o descargar
  canvas.toBlob(async blob => {
    if (!blob) return alert('No se pudo generar la imagen');
    const file = new File([blob], 'captura-lobinapp.png', { type: 'image/png' });
    try {
      if (navigator.share && navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({
          files: [file],
          title: 'Mi captura - LobinApp',
          text: `🐟 ${c.peso} · 📏 ${c.medida}${c.senuelo ? ' · 🪝 ' + c.senuelo : ''}`
        });
        return;
      }
    } catch (e) {
      if (e.name === 'AbortError') return;
    }
    // Fallback: descargar
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'captura-lobinapp.png';
    a.click();
    URL.revokeObjectURL(a.href);
    alert('Imagen guardada. Ya puedes compartirla por WhatsApp.');
  }, 'image/png');
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}
function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}


function fmtMinutos(ms) {
  const total = Math.floor(ms / 60000);
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (h > 0) return `${h}h ${m}min`;
  return `${m} min`;
}
function fmtReloj(ms) {
  const s = Math.floor(ms / 1000);
  const m = Math.floor(s / 60);
  const ss = s % 60;
  return `${String(m).padStart(2,'0')}:${String(ss).padStart(2,'0')}`;
}

/* ========== CLIMA ========== */
function initWeather() {
  const statusEl = $('weather-status'), dataEl = $('weather-data');
  if (!navigator.geolocation) { statusEl.textContent = "Sin GPS"; return; }
  navigator.geolocation.watchPosition(async pos => {
    currentLat = +pos.coords.latitude.toFixed(6);
    currentLon = +pos.coords.longitude.toFixed(6);
    try {
      const res = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${currentLat}&longitude=${currentLon}&current=temperature_2m,surface_pressure,wind_speed_10m`);
      const c = (await res.json()).current;
      currentWeather = `${c.temperature_2m}°C | Viento: ${c.wind_speed_10m} km/h | Presión: ${c.surface_pressure} hPa`;
      statusEl.classList.add('hidden');
      dataEl.classList.remove('hidden');
      dataEl.innerHTML = `📍 GPS · <strong>${currentLat}, ${currentLon}</strong><br>🌤️ ${currentWeather}`;
    } catch {
      statusEl.textContent = `📍 ${currentLat}, ${currentLon} (Offline)`;
    }
  }, () => { statusEl.textContent = "Activa el GPS"; }, { enableHighAccuracy: true });
}

/* ========== TABS ========== */
function showTab(id, btn) {
  document.querySelectorAll('.tab-content, .tab-btn').forEach(el => el.classList.remove('active'));
  $(id).classList.add('active');
  btn.classList.add('active');
  if (id === 'jornadas') { updateJornadaUI(); fillAnzueloPlomoSelects(); }
  if (id === 'senuelos') { renderSenuelos(); renderPlomos(); renderAnzuelos(); fillAnzueloPlomoSelects(); actualizarAlertasStock(); }
  if (id === 'historial') renderHistorial();
  if (id === 'ranking') renderRanking();
}
function showSubTab(id, btn) {
  document.querySelectorAll('.sub-panel').forEach(p => p.classList.add('hidden'));
  document.querySelectorAll('.sub-tab').forEach(b => b.classList.remove('active'));
  $(id).classList.remove('hidden');
  btn.classList.add('active');
  if (id === 'caja-stock') actualizarAlertasStock();
}

/* ========== IMAGEN ========== */

/* ========== RÉCORDS ========== */
function getRecords() {
  const caps = load('bass_capturas');
  let bestPeso = null, bestMedida = null;
  caps.forEach(c => {
    const p = parseFloat(c.peso) || 0, m = parseFloat(c.medida) || 0;
    if (!bestPeso || p > parseFloat(bestPeso.peso)) bestPeso = c;
    if (!bestMedida || m > parseFloat(bestMedida.medida)) bestMedida = c;
  });
  return { bestPeso, bestMedida };
}
function updatePbBadge() {
  const { bestPeso, bestMedida } = getRecords();
  const badge = $('pb-badge');
  if (!bestPeso && !bestMedida) { badge.classList.add('hidden'); return; }
  const parts = [];
  if (bestPeso) parts.push(`${bestPeso.peso} peso`);
  if (bestMedida) parts.push(`${bestMedida.medida} talla`);
  badge.textContent = '⭐ ' + parts.join(' · ');
  badge.classList.remove('hidden');
}

/* ========== PRESAS ========== */
function getPresas() { return load('bass_presas', []); }
function savePresas(list) { save('bass_presas', list); }

function crearPresa() {
  toggleMenu('menu-presas');
  const nombre = prompt("Nombre de la presa:");
  if (!nombre?.trim()) return;
  const list = getPresas();
  list.push({ id: uid(), nombre: nombre.trim() });
  savePresas(list);
  renderPresasSelects();
}
function renombrarPresa() {
  toggleMenu('menu-presas');
  const actual = $('jor-presa-select').value;
  if (!actual) return alert("Selecciona la presa primero");
  const list = getPresas();
  const p = list.find(x => x.id === actual);
  if (!p) return;
  const nuevo = prompt("Nuevo nombre:", p.nombre);
  if (!nuevo?.trim()) return;
  p.nombre = nuevo.trim();
  savePresas(list);
  renderPresasSelects();
}
async function borrarPresa() {
  toggleMenu('menu-presas');
  const actual = $('jor-presa-select').value;
  if (!actual) return alert("Selecciona la presa");
  if (!await confirmModal("¿Borrar esta presa?")) return;
  savePresas(getPresas().filter(p => p.id !== actual));
  renderPresasSelects();
}
function renderPresasSelects() {
  const opts = getPresas().map(p => `<option value="${p.id}">${p.nombre}</option>`).join('');
  const sel = $('jor-presa-select');
  const prev = sel.value;
  sel.innerHTML = '<option value="">-- Selecciona presa --</option>' + opts;
  if (prev) sel.value = prev;
  ['filtro-presa', 'rank-presa'].forEach(id => {
    const el = $(id); if (!el) return;
    const a = el.value;
    el.innerHTML = '<option value="all">Todas las presas</option>' + opts;
    el.value = a || 'all';
  });
}

/* ========== PICKER DE SEÑUELOS (carpetas cerradas) ========== */
function abrirPickerSenuelo(modo) {
  pickerModo = modo;
  pickerCarpetaId = null;
  // Ocultar otros modales para no apilar ventanas
  ['modal-cambiar-senuelo', 'modal-inicio-senuelo', 'modal-edit-captura', 'modal-edit-senuelo', 'modal-resumen'].forEach(id => {
    const el = $(id);
    if (el) el.classList.add('hidden');
  });
  renderPicker();
  $('modal-picker-senuelo').classList.remove('hidden');
}
function pickerVolver() {
  pickerCarpetaId = null;
  renderPicker();
}
function renderPicker() {
  const carpetas = getCarpetasSenuelo();
  const senuelos = load('bass_senuelos');
  const lista = $('picker-lista');
  const back = $('picker-back');
  const titulo = $('picker-titulo');

  if (pickerCarpetaId === null) {
    // Vista de carpetas
    back.classList.add('hidden');
    titulo.textContent = 'Carpetas';
    let html = '';
    // Carpetas con señuelos
    carpetas.forEach(c => {
      const n = senuelos.filter(s => s.folderId === c.id).length;
      if (n === 0) return;
      html += `<button type="button" class="picker-item picker-folder" onclick="abrirCarpetaPicker('${c.id}')">
        📁 ${c.nombre} <span class="card-meta">(${n})</span><span class="arrow">›</span>
      </button>`;
    });
    // Sin carpeta
    const sin = senuelos.filter(s => !s.folderId);
    if (sin.length) {
      html += `<button type="button" class="picker-item picker-folder" onclick="abrirCarpetaPicker('')">
        📂 Sin carpeta <span class="card-meta">(${sin.length})</span><span class="arrow">›</span>
      </button>`;
    }
    if (!html) html = '<p class="hint">No hay señuelos. Agrégalos en la pestaña Señuelos.</p>';
    lista.innerHTML = html;
  } else {
    // Vista dentro de carpeta
    back.classList.remove('hidden');
    const carpeta = carpetas.find(c => c.id === pickerCarpetaId);
    titulo.textContent = pickerCarpetaId === '' ? 'Sin carpeta' : (carpeta?.nombre || 'Carpeta');
    const items = senuelos.filter(s => (pickerCarpetaId === '' ? !s.folderId : s.folderId === pickerCarpetaId));
    lista.innerHTML = items.map(s => `
      <button type="button" class="picker-item" onclick="seleccionarSenueloPicker('${s.nombre.replace(/'/g, "\\'")}')">
        ${s.foto ? `<img src="${s.foto}" alt="">` : '<span style="width:44px;text-align:center;">🪝</span>'}
        <span><strong>${s.nombre}</strong><br><span class="card-meta">${s.medida || ''}${s.cantidad ? ' · x' + s.cantidad : ''}</span></span>
      </button>
    `).join('') || '<p class="hint">Vacía</p>';
  }
}
function abrirCarpetaPicker(id) {
  pickerCarpetaId = id;
  renderPicker();
}
function seleccionarSenueloPicker(nombre) {
  cerrarModal('modal-picker-senuelo');
  ultimoSenuelo = nombre;
  save('bass_ultimo_senuelo', nombre);

  if (pickerModo === 'captura') {
    $('capj-senuelo').value = nombre;
    $('capj-senuelo-label').textContent = nombre;
    return;
  }

  if (pickerModo === 'cambiar') {
    // Cambio directo: si solo eligió señuelo, aplicar ya (notas opcionales en el modal previo)
    // Flujo simple: aplicar el cambio al instante sin segunda ventana confusa
    const como = ($('cambiar-senuelo-como') && $('cambiar-senuelo-como').value || '').trim();
    cambiarSenueloActivo(nombre, como);
    if ($('cambiar-senuelo-como')) $('cambiar-senuelo-como').value = '';
    return;
  }

  if (pickerModo === 'inicio') {
    $('inicio-senuelo').value = nombre;
    $('inicio-senuelo-label').textContent = nombre;
    $('modal-inicio-senuelo').classList.remove('hidden');
    return;
  }

  if (pickerModo === 'editar-cap') {
    $('edit-cap-senuelo').value = nombre;
    $('edit-cap-senuelo-label').textContent = nombre;
    $('modal-edit-captura').classList.remove('hidden');
    return;
  }
}

function abrirModalCambiarSenuelo() {
  // Releer jornada por si la memoria se desincronizó
  const stored = load('bass_jornada_activa', null);
  if (stored) jornadaActiva = stored;
  if (!jornadaActiva) return alert('Inicia una jornada primero');
  const actual = jornadaActiva.senueloActual && jornadaActiva.senueloActual.nombre;
  if (actual) {
    const como = prompt('¿Cómo trabajaste "' + actual + '"? (opcional)') || '';
    if ($('cambiar-senuelo-como')) $('cambiar-senuelo-como').value = como;
  } else {
    if ($('cambiar-senuelo-como')) $('cambiar-senuelo-como').value = '';
  }
  abrirPickerSenuelo('cambiar');
}

function confirmarCambioSenuelo() {
  // Compatibilidad si alguien usa el modal antiguo
  const nuevo = $('cambiar-senuelo-nuevo')?.value;
  if (!nuevo) return alert('Elige el señuelo');
  const como = ($('cambiar-senuelo-como')?.value || '').trim();
  cambiarSenueloActivo(nuevo, como);
  cerrarModal('modal-cambiar-senuelo');
}

/* ========== TIEMPO AUTOMÁTICO DE SEÑUELO ========== */
function iniciarTimer() {
  if (timerInterval) clearInterval(timerInterval);
  timerInterval = setInterval(() => {
    if (!jornadaActiva?.senueloActual?.desde) return;
    const ms = Date.now() - jornadaActiva.senueloActual.desde;
    const el = $('senuelo-activo-tiempo');
    if (el) el.textContent = fmtReloj(ms);
  }, 1000);
}
function detenerTimer() {
  if (timerInterval) { clearInterval(timerInterval); timerInterval = null; }
}

function cambiarSenueloActivo(nombre, como) {
  if (!jornadaActiva) {
    alert('No hay jornada activa');
    return;
  }
  if (!nombre) return;

  // Si había uno activo, cerrarlo y guardarlo en el historial de la jornada
  if (jornadaActiva.senueloActual && jornadaActiva.senueloActual.nombre) {
    const desde = jornadaActiva.senueloActual.desde || Date.now();
    const dur = Math.max(0, Date.now() - desde);
    if (!Array.isArray(jornadaActiva.senuelos)) jornadaActiva.senuelos = [];
    jornadaActiva.senuelos.push({
      nombre: jornadaActiva.senueloActual.nombre,
      tiempo: fmtMinutos(dur),
      ms: dur,
      como: como || ''
    });
  }

  jornadaActiva.senueloActual = { nombre: String(nombre), desde: Date.now() };
  save('bass_jornada_activa', jornadaActiva);

  // Releer desde storage por si acaso
  jornadaActiva = load('bass_jornada_activa', null);

  ultimoSenuelo = nombre;
  save('bass_ultimo_senuelo', nombre);

  if ($('capj-senuelo')) {
    $('capj-senuelo').value = nombre;
    $('capj-senuelo-label').textContent = nombre;
  }
  updateSenueloActivoUI();
  renderTempSenuelos();
}

function updateSenueloActivoUI() {
  const bar = $('senuelo-activo-bar');
  if (!bar) return;
  bar.classList.remove('hidden');
  if (!jornadaActiva?.senueloActual) {
    $('senuelo-activo-nombre').textContent = 'Sin señuelo';
    $('senuelo-activo-tiempo').textContent = '--:--';
    detenerTimer();
    return;
  }
  $('senuelo-activo-nombre').textContent = jornadaActiva.senueloActual.nombre;
  const ms = Date.now() - jornadaActiva.senueloActual.desde;
  $('senuelo-activo-tiempo').textContent = fmtReloj(ms);
  iniciarTimer();
}

function renderTempSenuelos() {
  const list = jornadaActiva?.senuelos || [];
  const ul = $('lista-temp-senuelos');
  const hint = $('hint-sin-senuelos');
  if (!list.length && !jornadaActiva?.senueloActual) {
    ul.innerHTML = '';
    hint.classList.remove('hidden');
    return;
  }
  hint.classList.add('hidden');
  ul.innerHTML = list.map(s =>
    `<li><span><strong>${s.nombre}</strong> · ${s.tiempo}${s.como ? '<br><span class="card-meta">' + s.como + '</span>' : ''}</span></li>`
  ).join('');
}

/* ========== JORNADA ========== */
function updateJornadaUI() {
  if (jornadaActiva) {
    $('jornada-inicio').classList.add('hidden');
    $('jornada-activa').classList.remove('hidden');
    const presa = getPresas().find(p => p.id === jornadaActiva.presaId);
    $('jor-activa-info').textContent = `${presa ? presa.nombre : 'Sin presa'} · ${jornadaActiva.fecha} · ${jornadaActiva.llegada || ''}`;
    $('jor-notas').value = jornadaActiva.notas || '';
    updateCapturasCount();
    updateSenueloActivoUI();
    renderTempSenuelos();
    if (ultimoSenuelo || jornadaActiva.senueloActual?.nombre) {
      const n = jornadaActiva.senueloActual?.nombre || ultimoSenuelo;
      $('capj-senuelo').value = n;
      $('capj-senuelo-label').textContent = n;
    }
  } else {
    $('jornada-inicio').classList.remove('hidden');
    $('jornada-activa').classList.add('hidden');
    detenerTimer();
  }
}
function updateCapturasCount() {
  if (!jornadaActiva) return;
  const n = (jornadaActiva.capturasIds || []).length;
  $('jor-capturas-count').textContent = n === 1 ? '1 captura' : `${n} capturas`;
}

function horaAhora() {
  const d = new Date();
  return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
}

async function iniciarJornada() {
  const presaId = $('jor-presa-select').value;
  if (!presaId) return alert("Selecciona o crea una presa");
  const presa = getPresas().find(p => p.id === presaId);
  if (!await confirmModal(`¿Iniciar jornada en ${presa ? presa.nombre : 'esta presa'}?`)) return;

  const llegada = horaAhora(); // siempre automática

  pendienteInicio = {
    id: uid(),
    presaId,
    fecha: new Date().toLocaleDateString(),
    llegada,
    salida: null,
    agua: $('jor-agua').value,
    notas: $('jor-notas-inicio').value,
    senuelos: [],
    senueloActual: null,
    capturasIds: [],
    clima: currentWeather,
    lat: currentLat,
    lon: currentLon
  };
  $('inicio-senuelo').value = '';
  $('inicio-senuelo-label').textContent = '-- Elegir señuelo --';
  $('modal-inicio-senuelo').classList.remove('hidden');
}

function confirmarSenueloInicial() {
  const nombre = $('inicio-senuelo').value;
  if (!nombre) return alert("Elige un señuelo o pulsa Saltar");
  if (!pendienteInicio) return alert("Error al iniciar. Intenta de nuevo.");
  cerrarModal('modal-inicio-senuelo');
  pendienteInicio.senueloActual = { nombre, desde: Date.now() };
  pendienteInicio.senuelos = [];
  jornadaActiva = pendienteInicio;
  pendienteInicio = null;
  save('bass_jornada_activa', jornadaActiva);
  ultimoSenuelo = nombre;
  save('bass_ultimo_senuelo', nombre);
  updateJornadaUI();
}

function saltarSenueloInicial() {
  if (!pendienteInicio) return;
  cerrarModal('modal-inicio-senuelo');
  pendienteInicio.senueloActual = null;
  pendienteInicio.senuelos = [];
  jornadaActiva = pendienteInicio;
  pendienteInicio = null;
  save('bass_jornada_activa', jornadaActiva);
  updateJornadaUI();
}

async function confirmarTerminarJornada() {
  if (!await confirmModal("¿Seguro que deseas terminar la jornada?")) return;
  terminarJornada();
}

function terminarJornada() {
  if (!jornadaActiva) return;
  // Cerrar señuelo actual
  if (jornadaActiva.senueloActual) {
    const dur = Date.now() - jornadaActiva.senueloActual.desde;
    jornadaActiva.senuelos = jornadaActiva.senuelos || [];
    jornadaActiva.senuelos.push({
      nombre: jornadaActiva.senueloActual.nombre,
      tiempo: fmtMinutos(dur),
      ms: dur
    });
    jornadaActiva.senueloActual = null;
  }
  jornadaActiva.salida = new Date().toTimeString().slice(0, 5);
  jornadaActiva.notas = $('jor-notas').value;
  jornadaActiva.clima = currentWeather;

  const list = load('bass_jornadas');
  list.unshift({ ...jornadaActiva });
  save('bass_jornadas', list);
  mostrarResumen(jornadaActiva);

  jornadaActiva = null;
  save('bass_jornada_activa', null);
  detenerTimer();
  updateJornadaUI();
  renderHistorial();
  updatePbBadge();
}

function mostrarResumen(j) {
  const capturas = load('bass_capturas').filter(c => (j.capturasIds || []).includes(c.id));
  const presa = getPresas().find(p => p.id === j.presaId);
  let maxPeso = null, maxMedida = null;
  capturas.forEach(c => {
    if (!maxPeso || parseFloat(c.peso) > parseFloat(maxPeso.peso)) maxPeso = c;
    if (!maxMedida || parseFloat(c.medida) > parseFloat(maxMedida.medida)) maxMedida = c;
  });
  const senuelosTxt = (j.senuelos || []).length
    ? j.senuelos.map(s => `· ${s.nombre}: ${s.tiempo}`).join('<br>')
    : 'Ninguno registrado';
  $('resumen-contenido').innerHTML = `
    <p style="color:var(--muted);margin-bottom:8px;">📍 ${presa ? presa.nombre : 'Sin presa'} · ${j.fecha}<br>🕒 ${j.llegada || ''} – ${j.salida || ''}</p>
    <div class="resumen-grid">
      <div class="resumen-stat"><span class="val">${capturas.length}</span><span class="lbl">Capturas</span></div>
      <div class="resumen-stat"><span class="val">${maxPeso ? maxPeso.peso : '–'}</span><span class="lbl">Mayor peso</span></div>
      <div class="resumen-stat"><span class="val">${maxMedida ? maxMedida.medida : '–'}</span><span class="lbl">Mayor talla</span></div>
      <div class="resumen-stat"><span class="val">${(j.senuelos || []).length}</span><span class="lbl">Señuelos</span></div>
    </div>
    <div class="resumen-list"><strong>Tiempo por señuelo:</strong><br>${senuelosTxt}</div>
  `;
  $('modal-resumen').classList.remove('hidden');
}

/* Captura */
$('form-captura-jornada')?.addEventListener('submit', async e => {
  e.preventDefault();
  if (!jornadaActiva) return;
  const senuelo = $('capj-senuelo').value;
  if (!senuelo) return alert("Selecciona un señuelo");
  ultimoSenuelo = senuelo;
  save('bass_ultimo_senuelo', senuelo);

  const now = new Date();
  const captura = {
    id: uid(),
    fechaHora: `${now.toLocaleDateString()} ${now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`,
    peso: $('capj-peso').value,
    medida: $('capj-medida').value,
    senuelo,
    anzuelo: $('capj-anzuelo')?.value || '',
    plomo: $('capj-plomo')?.value || '',
    trabajo: $('capj-trabajo').value,
    clima: currentWeather,
    lat: currentLat,
    lon: currentLon,
    foto: await processImageCaptura($('capj-foto').files[0]),
    jornadaId: jornadaActiva.id,
    presaId: jornadaActiva.presaId
  };
  const list = load('bass_capturas');
  list.unshift(captura);
  save('bass_capturas', list);
  jornadaActiva.capturasIds = jornadaActiva.capturasIds || [];
  jornadaActiva.capturasIds.push(captura.id);
  save('bass_jornada_activa', jornadaActiva);

  e.target.reset();
  $('capj-senuelo').value = senuelo;
  $('capj-senuelo-label').textContent = senuelo;
  fillAnzueloPlomoSelects();
  updateCapturasCount();
  renderHistorial();
  updatePbBadge();
  actualizarInfoAlmacenamiento();
  alert("¡Captura guardada!");
});

/* ========== SEÑUELOS ========== */
function getCarpetasSenuelo() { return load('bass_carpetas_senuelo', []); }
function saveCarpetasSenuelo(list) { save('bass_carpetas_senuelo', list); }

function crearCarpetaSenuelo() {
  toggleMenu('menu-senuelos');
  const nombre = prompt("Nombre de la carpeta:");
  if (!nombre?.trim()) return;
  const list = getCarpetasSenuelo();
  list.push({ id: uid(), nombre: nombre.trim() });
  saveCarpetasSenuelo(list);
  renderCarpetasSenuelo();
  renderSenuelos();
}
function renombrarCarpetaSenuelo() {
  toggleMenu('menu-senuelos');
  const actual = $('filtro-carpeta-senuelo').value;
  if (!actual || actual === 'all') return alert("Selecciona la carpeta");
  const carpetas = getCarpetasSenuelo();
  const c = carpetas.find(x => x.id === actual);
  if (!c) return;
  const nuevo = prompt("Nuevo nombre:", c.nombre);
  if (!nuevo?.trim()) return;
  c.nombre = nuevo.trim();
  saveCarpetasSenuelo(carpetas);
  renderCarpetasSenuelo();
  renderSenuelos();
}
async function borrarCarpetaSenuelo() {
  toggleMenu('menu-senuelos');
  const actual = $('filtro-carpeta-senuelo').value;
  if (!actual || actual === 'all') return alert("Selecciona la carpeta");
  if (!await confirmModal("¿Borrar carpeta? Los señuelos pasarán a Sin carpeta.")) return;
  saveCarpetasSenuelo(getCarpetasSenuelo().filter(c => c.id !== actual));
  const senuelos = load('bass_senuelos');
  senuelos.forEach(s => { if (s.folderId === actual) s.folderId = ''; });
  save('bass_senuelos', senuelos);
  renderCarpetasSenuelo();
  renderSenuelos();
}
function renderCarpetasSenuelo() {
  const opts = getCarpetasSenuelo().map(c => `<option value="${c.id}">${c.nombre}</option>`).join('');
  const filtro = $('filtro-carpeta-senuelo');
  const val = filtro.value;
  filtro.innerHTML = '<option value="all">Todas</option><option value="">Sin carpeta</option>' + opts;
  filtro.value = val || 'all';
  $('sen-carpeta').innerHTML = '<option value="">Sin carpeta</option>' + opts;
  const editSel = $('edit-sen-carpeta');
  if (editSel) editSel.innerHTML = '<option value="">Sin carpeta</option>' + opts;
}

function renderSenuelos() {
  renderCarpetasSenuelo();
  const filtro = $('filtro-carpeta-senuelo').value;
  let senuelos = load('bass_senuelos');
  let ch = false;
  senuelos.forEach(s => {
    if (!s.id) { s.id = uid(); ch = true; }
    if (s.cantidad === undefined) { s.cantidad = 1; ch = true; }
  });
  if (ch) save('bass_senuelos', senuelos);

  if (filtro === '') senuelos = senuelos.filter(s => !s.folderId);
  else if (filtro !== 'all') senuelos = senuelos.filter(s => s.folderId === filtro);

  $('lista-senuelos').innerHTML = senuelos.map(s => `
    <div class="card">
      ${s.foto ? `<img src="${s.foto}" alt="">` : ''}
      <strong>${s.nombre}</strong>
      <span class="card-meta">${s.medida || ''} ${s.comentarios ? '· ' + s.comentarios : ''}</span>
      <div class="qty-row">
        <button type="button" class="qty-btn" onclick="ajustarCantidadSenuelo('${s.id}',-1)">−</button>
        <span class="qty-badge">x${s.cantidad ?? 1}</span>
        <button type="button" class="qty-btn" onclick="ajustarCantidadSenuelo('${s.id}',1)">+</button>
        <button class="btn-edit" style="flex:0;padding:8px 12px;margin-left:8px;" onclick="abrirEditSenuelo('${s.id}')">Editar</button>
        <button class="btn-del" style="flex:0;padding:8px 12px;" onclick="borrarSenuelo('${s.id}')">Borrar</button>
      </div>
    </div>
  `).join('') || '<p class="hint">No hay señuelos en esta carpeta</p>';

function ajustarCantidadSenuelo(id, delta) {
  const list = load('bass_senuelos');
  const s = list.find(x => x.id === id);
  if (!s) return;
  s.cantidad = Math.max(0, (parseInt(s.cantidad, 10) || 0) + delta);
  save('bass_senuelos', list);
  renderSenuelos();
  actualizarAlertasStock();
}
}

async function borrarSenuelo(id) {
  if (!await confirmModal("¿Borrar este señuelo?")) return;
  save('bass_senuelos', load('bass_senuelos').filter(s => s.id !== id));
  renderSenuelos();
}
function abrirEditSenuelo(id) {
  const s = load('bass_senuelos').find(x => x.id === id);
  if (!s) return;
  $('edit-sen-id').value = id;
  $('edit-sen-nombre').value = s.nombre;
  $('edit-sen-medida').value = s.medida || '';
  $('edit-sen-comentarios').value = s.comentarios || '';
  renderCarpetasSenuelo();
  $('edit-sen-carpeta').value = s.folderId || '';
  $('edit-sen-foto').value = '';
  // cantidad en edit - usamos un campo si existe, si no lo agregamos dinámicamente
  let qtyInput = $('edit-sen-cantidad');
  if (!qtyInput) {
    const label = document.createElement('label');
    label.textContent = 'Cantidad';
    label.htmlFor = 'edit-sen-cantidad';
    qtyInput = document.createElement('input');
    qtyInput.type = 'number';
    qtyInput.id = 'edit-sen-cantidad';
    qtyInput.min = '0';
    $('edit-sen-medida').after(label, qtyInput);
  }
  qtyInput.value = s.cantidad ?? 1;
  $('modal-edit-senuelo').classList.remove('hidden');
}
async function guardarEditSenuelo() {
  const id = $('edit-sen-id').value;
  let list = load('bass_senuelos');
  const idx = list.findIndex(s => s.id === id);
  if (idx < 0) return;
  list[idx].nombre = $('edit-sen-nombre').value.trim();
  list[idx].medida = $('edit-sen-medida').value;
  list[idx].comentarios = $('edit-sen-comentarios').value;
  list[idx].folderId = $('edit-sen-carpeta').value;
  list[idx].cantidad = parseInt($('edit-sen-cantidad')?.value || '1', 10) || 1;
  const file = $('edit-sen-foto').files[0];
  if (file) list[idx].foto = await processImage(file);
  save('bass_senuelos', list);
  cerrarModal('modal-edit-senuelo');
  renderSenuelos();
}

$('form-senuelo').onsubmit = async e => {
  e.preventDefault();
  const foto = await processImage($('sen-foto').files[0]);
  const list = load('bass_senuelos', []);
  const item = {
    id: uid(),
    nombre: $('sen-nombre').value.trim(),
    medida: $('sen-medida').value,
    cantidad: parseInt($('sen-cantidad')?.value || '1', 10) || 1,
    comentarios: $('sen-comentarios').value,
    folderId: $('sen-carpeta').value || '',
    foto: foto || ''
  };
  list.push(item);
  save('bass_senuelos', list);
  // Asegurar persistencia IDB antes de continuar
  try { await idbSet('bass_senuelos', list); } catch (err) { console.warn(err); }
  e.target.reset();
  if ($('sen-cantidad')) $('sen-cantidad').value = '1';
  renderSenuelos();
  actualizarInfoAlmacenamiento();
  alert(item.foto ? "Señuelo guardado (con foto)" : "Señuelo guardado");
};

/* ========== PLOMOS ========== */
function getCarpetasPlomo() { return load('bass_carpetas_plomo', []); }
function saveCarpetasPlomo(list) { save('bass_carpetas_plomo', list); }

function crearCarpetaPlomo() {
  toggleMenu('menu-plomos');
  const nombre = prompt("Nombre de la carpeta (ej. Dropshot, Ned, Bala):");
  if (!nombre?.trim()) return;
  const list = getCarpetasPlomo();
  list.push({ id: uid(), nombre: nombre.trim() });
  saveCarpetasPlomo(list);
  renderCarpetasPlomo();
  renderPlomos();
}
function renombrarCarpetaPlomo() {
  toggleMenu('menu-plomos');
  const actual = $('filtro-carpeta-plomo').value;
  if (!actual || actual === 'all') return alert("Selecciona la carpeta");
  const list = getCarpetasPlomo();
  const c = list.find(x => x.id === actual);
  if (!c) return;
  const nuevo = prompt("Nuevo nombre:", c.nombre);
  if (!nuevo?.trim()) return;
  c.nombre = nuevo.trim();
  saveCarpetasPlomo(list);
  renderCarpetasPlomo();
  renderPlomos();
}
async function borrarCarpetaPlomo() {
  toggleMenu('menu-plomos');
  const actual = $('filtro-carpeta-plomo').value;
  if (!actual || actual === 'all') return alert("Selecciona la carpeta");
  if (!await confirmModal("¿Borrar carpeta? Los plomos pasarán a Sin carpeta.")) return;
  saveCarpetasPlomo(getCarpetasPlomo().filter(c => c.id !== actual));
  const plomos = load('bass_plomos');
  plomos.forEach(p => { if (p.folderId === actual) p.folderId = ''; });
  save('bass_plomos', plomos);
  renderCarpetasPlomo();
  renderPlomos();
}
function renderCarpetasPlomo() {
  const opts = getCarpetasPlomo().map(c => `<option value="${c.id}">${c.nombre}</option>`).join('');
  const filtro = $('filtro-carpeta-plomo');
  const val = filtro.value;
  filtro.innerHTML = '<option value="all">Todas</option><option value="">Sin carpeta</option>' + opts;
  filtro.value = val || 'all';
  $('plo-carpeta').innerHTML = '<option value="">Sin carpeta</option>' + opts;
}

function renderPlomos() {
  renderCarpetasPlomo();
  const filtro = $('filtro-carpeta-plomo').value;
  let plomos = load('bass_plomos');
  if (filtro === '') plomos = plomos.filter(p => !p.folderId);
  else if (filtro !== 'all') plomos = plomos.filter(p => p.folderId === filtro);

  $('lista-plomos').innerHTML = plomos.map(p => {
    const label = p.peso || p.nombre || 'Sin peso';
    const q = parseInt(p.cantidad, 10) || 0;
    const cls = q === 0 ? ' stock-out' : (q === 1 ? ' stock-low' : '');
    return `<div class="card${cls}">
      <strong>${label}</strong>
      <div class="qty-row">
        <button type="button" class="qty-btn" onclick="ajustarCantidad('plomo','${p.id}',-1)">−</button>
        <span class="qty-badge">x${q}</span>
        <button type="button" class="qty-btn" onclick="ajustarCantidad('plomo','${p.id}',1)">+</button>
        <button class="btn-del" style="flex:0;padding:8px 12px;margin-left:auto;" onclick="borrarPlomo('${p.id}')">Borrar</button>
      </div>
    </div>`;
  }).join('') || '<p class="hint">No hay pesos en esta carpeta</p>';
  actualizarAlertasStock();
}

async function borrarPlomo(id) {
  if (!await confirmModal("¿Borrar este peso?")) return;
  save('bass_plomos', load('bass_plomos').filter(p => p.id !== id));
  renderPlomos();
}

$('form-plomo').onsubmit = e => {
  e.preventDefault();
  const list = load('bass_plomos');
  list.push({
    id: uid(),
    peso: $('plo-peso').value.trim(),
    cantidad: parseInt($('plo-cantidad').value || '1', 10) || 1,
    folderId: $('plo-carpeta').value
  });
  save('bass_plomos', list);
  e.target.reset();
  $('plo-cantidad').value = '1';
  renderPlomos();
  alert("Guardado");
};

/* ========== BITÁCORA ========== */
function renderHistorial() {
  renderPresasSelects();
  const filtro = $('filtro-presa')?.value || 'all';
  let jornadas = load('bass_jornadas');
  let ch = false;
  jornadas.forEach(j => { if (!j.id) { j.id = uid(); ch = true; } });
  if (ch) save('bass_jornadas', jornadas);
  if (filtro !== 'all') jornadas = jornadas.filter(j => j.presaId === filtro);
  const presas = getPresas();
  const { bestPeso, bestMedida } = getRecords();

  $('lista-jornadas').innerHTML = jornadas.map(j => {
    const presa = presas.find(p => p.id === j.presaId);
    const nCap = (j.capturasIds || []).length;
    return `<div class="card">
      <strong>📍 ${presa ? presa.nombre : 'Sin presa'} (${j.fecha})</strong>
      <span class="card-meta">🕒 ${j.llegada || ''} ${j.salida ? '– ' + j.salida : ''} · 💧 ${j.agua || ''} · 🐟 ${nCap}</span>
      <span class="card-meta">🌤️ ${j.clima || ''}</span>
      ${j.senuelos?.length ? `<ul style="padding-left:16px;font-size:0.85rem;margin:4px 0;">${j.senuelos.map(s => `<li>${s.nombre}: ${s.tiempo}</li>`).join('')}</ul>` : ''}
      <p style="font-size:0.85rem;">${j.notas || ''}</p>
      <div class="card-actions"><button class="btn-del" onclick="borrarJornada('${j.id}')">Borrar</button></div>
    </div>`;
  }).join('') || '<p class="hint">No hay jornadas</p>';

  let capturas = load('bass_capturas');
  capturas.forEach(c => { if (!c.id) { c.id = uid(); ch = true; } });
  if (ch) save('bass_capturas', capturas);

  $('lista-capturas').innerHTML = capturas.map(c => {
    const presa = presas.find(p => p.id === c.presaId);
    const isPb = (bestPeso && c.id === bestPeso.id) || (bestMedida && c.id === bestMedida.id);
    return `<div class="card${isPb ? ' pb' : ''}">
      ${c.foto ? `<img src="${c.foto}" alt="">` : ''}
      <strong>🐟 ${c.peso} · 📏 ${c.medida} <span class="card-meta">(${c.fechaHora})</span></strong>
      <span class="card-meta">🪝 ${c.senuelo}${c.anzuelo ? ' · 🪝 ' + c.anzuelo : ''}${c.plomo ? ' · ⚖️ ' + c.plomo : ''}${presa ? ' · 📍 ' + presa.nombre : ''}</span>
      <p style="font-size:0.85rem;">${c.trabajo || ''}</p>
      <div class="card-actions">
        <button class="btn-share" onclick="compartirCaptura('${c.id}')">WhatsApp</button>
        <button class="btn-edit" onclick="abrirEditCaptura('${c.id}')">Editar</button>
        <button class="btn-del" onclick="borrarCaptura('${c.id}')">Borrar</button>
      </div>
    </div>`;
  }).join('') || '<p class="hint">No hay capturas</p>';
}

async function borrarJornada(id) {
  if (!await confirmModal("¿Borrar esta jornada?")) return;
  save('bass_jornadas', load('bass_jornadas').filter(j => j.id !== id));
  renderHistorial();
}
async function borrarCaptura(id) {
  if (!await confirmModal("¿Borrar esta captura?")) return;
  save('bass_capturas', load('bass_capturas').filter(c => c.id !== id));
  renderHistorial();
  renderRanking();
  updatePbBadge();
}

/* ========== EDITAR CAPTURA ========== */
function abrirEditCaptura(id) {
  const c = load('bass_capturas').find(x => x.id === id);
  if (!c) return;
  $('edit-cap-id').value = id;
  $('edit-cap-peso').value = c.peso;
  $('edit-cap-medida').value = c.medida;
  $('edit-cap-senuelo').value = c.senuelo || '';
  $('edit-cap-senuelo-label').textContent = c.senuelo || '-- Selecciona --';
  fillAnzueloPlomoSelects();
  if ($('edit-cap-anzuelo')) $('edit-cap-anzuelo').value = c.anzuelo || '';
  if ($('edit-cap-plomo')) $('edit-cap-plomo').value = c.plomo || '';
  $('edit-cap-trabajo').value = c.trabajo || '';
  $('modal-edit-captura').classList.remove('hidden');
}
function guardarEditCaptura() {
  const id = $('edit-cap-id').value;
  let list = load('bass_capturas');
  const idx = list.findIndex(c => c.id === id);
  if (idx < 0) return;
  list[idx].peso = $('edit-cap-peso').value;
  list[idx].medida = $('edit-cap-medida').value;
  list[idx].senuelo = $('edit-cap-senuelo').value;
  list[idx].anzuelo = $('edit-cap-anzuelo')?.value || '';
  list[idx].plomo = $('edit-cap-plomo')?.value || '';
  list[idx].trabajo = $('edit-cap-trabajo').value;
  save('bass_capturas', list);
  cerrarModal('modal-edit-captura');
  renderHistorial();
  renderRanking();
  updatePbBadge();
}

/* ========== RANKING ========== */
function renderRanking() {
  renderPresasSelects();
  const orden = $('rank-orden')?.value || 'peso';
  const filtroPresa = $('rank-presa')?.value || 'all';
  let capturas = [...load('bass_capturas')];
  const presas = getPresas();
  const { bestPeso, bestMedida } = getRecords();
  if (filtroPresa !== 'all') capturas = capturas.filter(c => c.presaId === filtroPresa);
  capturas.sort((a, b) => {
    const va = parseFloat(a[orden]) || 0, vb = parseFloat(b[orden]) || 0;
    if (vb !== va) return vb - va;
    const otro = orden === 'peso' ? 'medida' : 'peso';
    return (parseFloat(b[otro]) || 0) - (parseFloat(a[otro]) || 0);
  });

  $('lista-ranking').innerHTML = capturas.map((c, i) => {
    const presa = presas.find(p => p.id === c.presaId);
    const medalla = i === 0 ? '🥇' : i === 1 ? '🥈' : i === 2 ? '🥉' : `#${i + 1}`;
    const isPb = (bestPeso && c.id === bestPeso.id) || (bestMedida && c.id === bestMedida.id);
    return `<div class="card rank-card${isPb ? ' pb' : ''}">
      <div class="rank-header">
        <span class="rank-pos">${medalla}</span>
        <div>
          <strong>🐟 ${c.peso} · 📏 ${c.medida}</strong>
          <div class="card-meta">${presa ? presa.nombre : 'Sin presa'} · ${c.fechaHora || ''}</div>
        </div>
      </div>
      ${c.foto ? `<img src="${c.foto}" class="rank-thumb" alt="">` : ''}
      <span class="card-meta">🪝 ${c.senuelo || ''}${c.anzuelo ? ' · Anzuelo: ' + c.anzuelo : ''}${c.plomo ? ' · Plomo: ' + c.plomo : ''}</span>
      <div class="card-actions">
        <button class="btn-share" onclick="compartirCaptura('${c.id}')">WhatsApp</button>
        <button class="btn-edit" onclick="abrirEditCaptura('${c.id}')">Editar</button>
        <button class="btn-del" onclick="borrarCaptura('${c.id}')">Borrar</button>
      </div>
    </div>`;
  }).join('') || '<p class="hint">Aún no hay capturas</p>';
}



/* ========== ANZUELOS ========== */
function getCarpetasAnzuelo() { return load('bass_carpetas_anzuelo', []); }
function saveCarpetasAnzuelo(list) { save('bass_carpetas_anzuelo', list); }

function crearCarpetaAnzuelo() {
  toggleMenu('menu-anzuelos');
  const nombre = prompt("Nombre de la carpeta (ej. Offset, Treble, Wide gap):");
  if (!nombre?.trim()) return;
  const list = getCarpetasAnzuelo();
  list.push({ id: uid(), nombre: nombre.trim() });
  saveCarpetasAnzuelo(list);
  renderCarpetasAnzuelo();
  renderAnzuelos();
}
function renombrarCarpetaAnzuelo() {
  toggleMenu('menu-anzuelos');
  const actual = $('filtro-carpeta-anzuelo').value;
  if (!actual || actual === 'all') return alert("Selecciona la carpeta");
  const list = getCarpetasAnzuelo();
  const c = list.find(x => x.id === actual);
  if (!c) return;
  const nuevo = prompt("Nuevo nombre:", c.nombre);
  if (!nuevo?.trim()) return;
  c.nombre = nuevo.trim();
  saveCarpetasAnzuelo(list);
  renderCarpetasAnzuelo();
  renderAnzuelos();
}
async function borrarCarpetaAnzuelo() {
  toggleMenu('menu-anzuelos');
  const actual = $('filtro-carpeta-anzuelo').value;
  if (!actual || actual === 'all') return alert("Selecciona la carpeta");
  if (!await confirmModal("¿Borrar carpeta? Los anzuelos pasarán a Sin carpeta.")) return;
  saveCarpetasAnzuelo(getCarpetasAnzuelo().filter(c => c.id !== actual));
  const items = load('bass_anzuelos');
  items.forEach(a => { if (a.folderId === actual) a.folderId = ''; });
  save('bass_anzuelos', items);
  renderCarpetasAnzuelo();
  renderAnzuelos();
}
function renderCarpetasAnzuelo() {
  const opts = getCarpetasAnzuelo().map(c => `<option value="${c.id}">${c.nombre}</option>`).join('');
  const filtro = $('filtro-carpeta-anzuelo');
  if (!filtro) return;
  const val = filtro.value;
  filtro.innerHTML = '<option value="all">Todas</option><option value="">Sin carpeta</option>' + opts;
  filtro.value = val || 'all';
  const sel = $('anz-carpeta');
  if (sel) sel.innerHTML = '<option value="">Sin carpeta</option>' + opts;
}

function renderAnzuelos() {
  renderCarpetasAnzuelo();
  const filtroEl = $('filtro-carpeta-anzuelo');
  if (!filtroEl) return;
  const filtro = filtroEl.value;
  let items = load('bass_anzuelos');
  if (filtro === '') items = items.filter(a => !a.folderId);
  else if (filtro !== 'all') items = items.filter(a => a.folderId === filtro);

  const lista = $('lista-anzuelos');
  if (!lista) return;
  lista.innerHTML = items.map(a => {
    const label = a.medida || a.nombre || 'Sin medida';
    const q = parseInt(a.cantidad, 10) || 0;
    const cls = q === 0 ? ' stock-out' : (q === 1 ? ' stock-low' : '');
    return `<div class="card${cls}">
      <strong>${label}</strong>
      <div class="qty-row">
        <button type="button" class="qty-btn" onclick="ajustarCantidad('anzuelo','${a.id}',-1)">−</button>
        <span class="qty-badge">x${q}</span>
        <button type="button" class="qty-btn" onclick="ajustarCantidad('anzuelo','${a.id}',1)">+</button>
        <button class="btn-del" style="flex:0;padding:8px 12px;margin-left:auto;" onclick="borrarAnzuelo('${a.id}')">Borrar</button>
      </div>
    </div>`;
  }).join('') || '<p class="hint">No hay medidas en esta carpeta</p>';
  actualizarAlertasStock();
}

async function borrarAnzuelo(id) {
  if (!await confirmModal("¿Borrar esta medida?")) return;
  save('bass_anzuelos', load('bass_anzuelos').filter(a => a.id !== id));
  renderAnzuelos();
}

const formAnz = $('form-anzuelo');
if (formAnz) {
  formAnz.onsubmit = e => {
    e.preventDefault();
    const list = load('bass_anzuelos');
    list.push({
      id: uid(),
      medida: $('anz-medida').value.trim(),
      cantidad: parseInt($('anz-cantidad').value || '1', 10) || 1,
      folderId: $('anz-carpeta').value
    });
    save('bass_anzuelos', list);
    e.target.reset();
    $('anz-cantidad').value = '1';
    renderAnzuelos();
    alert("Guardado");
  };
}

function ajustarCantidad(tipo, id, delta) {
  const key = tipo === 'plomo' ? 'bass_plomos' : 'bass_anzuelos';
  const list = load(key);
  const item = list.find(x => x.id === id);
  if (!item) return;
  item.cantidad = Math.max(0, (parseInt(item.cantidad, 10) || 0) + delta);
  save(key, list);
  if (tipo === 'plomo') renderPlomos();
  else renderAnzuelos();
}



/* ========== RESPALDO (evitar pérdida al borrar historial) ========== */
const DATA_KEYS = [
  'bass_presas', 'bass_jornadas', 'bass_jornada_activa', 'bass_capturas',
  'bass_senuelos', 'bass_carpetas_senuelo', 'bass_plomos', 'bass_carpetas_plomo',
  'bass_anzuelos', 'bass_carpetas_anzuelo', 'bass_ultimo_senuelo', 'bass_tema'
];

function exportarDatos() {
  const data = { version: 2, fecha: new Date().toISOString(), items: {} };
  DATA_KEYS.forEach(k => {
    const v = localStorage.getItem(k);
    if (v !== null) data.items[k] = v;
  });
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'lobinapp-respaldo-' + new Date().toISOString().slice(0, 10) + '.json';
  a.click();
  URL.revokeObjectURL(a.href);
  // también copia interna de emergencia
  try { localStorage.setItem('bass_backup_meta', data.fecha); } catch (e) {}
  alert('Respaldo descargado. Guárdalo en Archivos o Drive. Si borras datos de Chrome, usa Restaurar.');
}

async function importarDatos(ev) {
  const file = ev.target.files?.[0];
  if (!file) return;
  try {
    const text = await file.text();
    const data = JSON.parse(text);
    if (!data.items) throw new Error('Archivo inválido');
    if (!await confirmModal('Esto reemplazará los datos actuales por el respaldo. ¿Continuar?')) {
      ev.target.value = '';
      return;
    }
    Object.entries(data.items).forEach(([k, v]) => localStorage.setItem(k, v));
    // recargar estado en memoria
    jornadaActiva = load('bass_jornada_activa', null);
    ultimoSenuelo = localStorage.getItem('bass_ultimo_senuelo') || '';
    renderAll();
    alert('Datos restaurados');
  } catch (err) {
    alert('No se pudo importar: ' + (err.message || err));
  }
  ev.target.value = '';
}

// Pedir al navegador que no borre datos fácilmente
if (navigator.storage && navigator.storage.persist) {
  navigator.storage.persist().catch(() => {});
}



function fillAnzueloPlomoSelects() {
  const carpetasA = load('bass_carpetas_anzuelo', []);
  const anzuelos = load('bass_anzuelos', []);
  const carpetasP = load('bass_carpetas_plomo', []);
  const plomos = load('bass_plomos', []);

  function buildOpts(items, carpetas, labelFn) {
    let html = '<option value="">-- Ninguno --</option>';
    const by = {};
    const sin = [];
    items.forEach(it => {
      if (it.folderId) {
        if (!by[it.folderId]) by[it.folderId] = [];
        by[it.folderId].push(it);
      } else sin.push(it);
    });
    carpetas.forEach(c => {
      const list = by[c.id] || [];
      if (!list.length) return;
      html += `<optgroup label="${c.nombre}">`;
      list.forEach(it => { html += `<option value="${labelFn(it)}">${labelFn(it)}</option>`; });
      html += '</optgroup>';
    });
    if (sin.length) {
      html += '<optgroup label="Sin carpeta">';
      sin.forEach(it => { html += `<option value="${labelFn(it)}">${labelFn(it)}</option>`; });
      html += '</optgroup>';
    }
    return html;
  }
  const anzHtml = buildOpts(anzuelos, carpetasA, a => a.medida || a.nombre || 'Anzuelo');
  const ploHtml = buildOpts(plomos, carpetasP, p => p.peso || p.nombre || 'Plomo');
  ['capj-anzuelo', 'edit-cap-anzuelo'].forEach(id => {
    const el = $(id); if (!el) return;
    const prev = el.value;
    el.innerHTML = anzHtml;
    if (prev) el.value = prev;
  });
  ['capj-plomo', 'edit-cap-plomo'].forEach(id => {
    const el = $(id); if (!el) return;
    const prev = el.value;
    el.innerHTML = ploHtml;
    if (prev) el.value = prev;
  });
}

/* ========== INIT ========== */
function renderAll() {
  aplicarTemaGuardado();
  renderPresasSelects();
  renderCarpetasSenuelo();
  renderSenuelos();
  renderCarpetasPlomo();
  renderPlomos();
  renderCarpetasAnzuelo();
  renderAnzuelos();
  renderHistorial();
  updateJornadaUI();
  updatePbBadge();
  actualizarAlertasStock();
}
initWeather();
initStorage().then(() => {
  jornadaActiva = load('bass_jornada_activa', null);
  try { ultimoSenuelo = load('bass_ultimo_senuelo', '') || ''; } catch(e) {}
  renderAll();
  fillAnzueloPlomoSelects();
}).catch(() => { renderAll(); fillAnzueloPlomoSelects(); });
