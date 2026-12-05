'use strict';
/* Sunrise Space — interface (client / chauffeur / admin). JavaScript pur, sans dépendance. */

// Centres approximatifs : permet de choisir sa commune si le GPS est refusé.
const COMMUNE_COORDS = {
  'Abobo': [5.4167, -4.0167], 'Adjamé': [5.3667, -4.0333], 'Anyama': [5.4947, -4.0517],
  'Attécoubé': [5.3333, -4.0333], 'Bingerville': [5.3556, -3.8856], 'Cocody': [5.35, -3.9833],
  'Koumassi': [5.2972, -3.9528], 'Marcory': [5.3, -3.9833], 'Plateau': [5.32, -4.0167],
  'Port-Bouët': [5.25, -3.9333], 'Songon': [5.3333, -4.2667], 'Treichville': [5.29, -4.0],
  'Yopougon': [5.3333, -4.0833], 'Abengourou': [6.7297, -3.4964], 'Abidjan (autre)': [5.36, -4.0083],
  'Agboville': [5.9333, -4.2167], 'Bondoukou': [8.0402, -2.8], 'Bouaflé': [6.9906, -5.7447],
  'Bouaké': [7.6906, -5.0303], 'Daloa': [6.8774, -6.4502], 'Dimbokro': [6.65, -4.7167],
  'Divo': [5.8372, -5.3572], 'Ferkessédougou': [9.5928, -5.1944], 'Gagnoa': [6.1319, -5.9506],
  'Grand-Bassam': [5.2, -3.7333], 'Guiglo': [6.5436, -7.4936], 'Korhogo': [9.458, -5.6294],
  'Man': [7.4125, -7.5538], 'Odienné': [9.5051, -7.5643], 'San-Pédro': [4.7485, -6.6363],
  'Séguéla': [7.9611, -6.6731], 'Soubré': [5.7856, -6.5944], 'Yamoussoukro': [6.8276, -5.2893],
};

const SUPPORT_WA = '0140062296';   // numéro WhatsApp de l'assistance
function saveToken(t, remember) {
  try { localStorage.removeItem('ss_token'); sessionStorage.removeItem('ss_token'); (remember ? localStorage : sessionStorage).setItem('ss_token', t); } catch { /* stockage indisponible */ }
}
function clearToken() { try { localStorage.removeItem('ss_token'); sessionStorage.removeItem('ss_token'); } catch { /* rien */ } }

const state = {
  token: localStorage.getItem('ss_token') || sessionStorage.getItem('ss_token') || null,
  user: null, driver: null, meta: null,
  pos: null,            // {lat, lng, source: 'gps'|'map'|'commune'}
  tab: null, timers: [], map: null, layers: null, meMarker: null,
  locTimer: null, locOk: null, installEvt: null, onPos: null,
};

/* ---------- Utilitaires ---------- */
const $ = (sel, el = document) => el.querySelector(sel);
const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function toast(msg, kind) {
  const t = $('#toast');
  t.textContent = msg;
  t.className = 'show' + (kind === 'bad' ? ' bad' : '');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => { t.className = ''; }, 3600);
}

const fmtPhone = (p) => String(p || '').replace(/(\d{2})(?=\d)/g, '$1 ').trim();
const fmtDist = (km) => (km < 1 ? `${Math.round(km * 1000 / 10) * 10} m` : `${km.toFixed(1).replace('.', ',')} km`);
const ago = (m) => (m == null ? '' : m < 1 ? "à l'instant" : m < 60 ? `il y a ${m} min` : `il y a ${Math.floor(m / 60)} h`);
const waLink = (num, text) => `https://wa.me/225${encodeURIComponent(num)}?text=${encodeURIComponent(text || "Bonjour, je vous contacte depuis Sunrise Space. Êtes-vous disponible pour une course ?")}`;
const VEHICLES = {
  moto: { icon: '🏍️', label: 'Moto-taxi', short: 'Moto' },
  voiture: { icon: '🚕', label: 'Taxi (voiture)', short: 'Voiture' },
  tricycle: { icon: '🛺', label: 'Tricycle', short: 'Tricycle' },
};
const veh = (t) => VEHICLES[t] || VEHICLES.moto;
const mapsLink = (lat, lng) => `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`;

async function api(path, opts = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (state.token) headers.Authorization = 'Bearer ' + state.token;
  let res;
  try {
    res = await fetch(path, { method: opts.method || 'GET', headers, body: opts.body ? JSON.stringify(opts.body) : undefined });
  } catch {
    netBar(true);
    throw new Error('Pas de connexion internet. Réessayez.');
  }
  netBar(false);
  let data = {};
  try { data = await res.json(); } catch { /* corps vide */ }
  if (!res.ok) {
    if (res.status === 401 && state.token) sessionLost();
    const e = new Error(data.error || 'Une erreur est survenue.');
    e.status = res.status;
    throw e;
  }
  return data;
}

function sessionLost() {
  if (!state.user) return;
  clearToken();
  state.token = null; state.user = null; state.driver = null;
  stopLocSharing();
  render();
  toast('Session expirée. Reconnectez-vous.', 'bad');
}

function clearTimers() {
  state.timers.forEach(clearInterval);
  state.timers = [];
  stopClientTracking();
  destroyMap();
}
const every = (ms, fn) => state.timers.push(setInterval(() => { if (!document.hidden) fn(); }, ms));

function modal(html) {
  const root = $('#modal-root');
  root.innerHTML = `<div class="overlay"><div class="sheet" role="dialog" aria-modal="true">${html}</div></div>`;
  const close = () => { root.innerHTML = ''; };
  $('.overlay', root).addEventListener('click', (e) => { if (e.target.classList.contains('overlay')) close(); });
  return { el: $('.sheet', root), close };
}

function askNote(title, placeholder, confirmLabel = 'Confirmer') {
  return new Promise((resolve) => {
    const m = modal(`<h2>${esc(title)}</h2>
      <textarea id="note" maxlength="200" placeholder="${esc(placeholder || 'Note (facultatif)')}"></textarea>
      <div class="row"><button class="btn btn-ghost grow" id="n-cancel">Annuler</button><button class="btn grow" id="n-ok">${esc(confirmLabel)}</button></div>`);
    $('#n-cancel', m.el).onclick = () => { m.close(); resolve(null); };
    $('#n-ok', m.el).onclick = () => { const v = $('#note', m.el).value.trim(); m.close(); resolve(v); };
  });
}

/* ---------- Géolocalisation ---------- */
const GEO_HELP = "Localisation refusée. Sur iPhone : Réglages › Confidentialité et sécurité › Service de localisation › Safari (ou Chrome) › « Lors de l'utilisation » et activez « Position précise ».";

/* Attend jusqu'à `timeout` ms et garde la position la plus précise reçue (s'arrête dès ±25 m). */
function getPosition({ timeout = 15000, good = 25 } = {}) {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) return reject(new Error("La localisation n'est pas disponible sur cet appareil."));
    let best = null, done = false, id = null, timer = null;
    const out = (p) => ({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: Math.round(p.coords.accuracy || 0) });
    const finish = (fn, v) => {
      if (done) return;
      done = true; clearTimeout(timer);
      try { navigator.geolocation.clearWatch(id); } catch { /* rien */ }
      fn(v);
    };
    id = navigator.geolocation.watchPosition(
      (p) => {
        if (!best || p.coords.accuracy < best.coords.accuracy) best = p;
        if (p.coords.accuracy <= good) finish(resolve, out(best));
      },
      (e) => { if (e.code === 1) finish(reject, new Error(GEO_HELP)); },
      { enableHighAccuracy: true, maximumAge: 0, timeout },
    );
    timer = setTimeout(() => (best
      ? finish(resolve, out(best))
      : finish(reject, new Error("Position introuvable. Sortez à l'air libre et vérifiez que le GPS est activé."))), timeout);
  });
}

function meIcon() { return L.divIcon({ className: 'pin-me', iconSize: [20, 20] }); }

function drawMe(p) {
  if (!state.map) return;
  const ll = [p.lat, p.lng];
  if (state.meMarker) state.meMarker.setLatLng(ll);
  else state.meMarker = L.marker(ll, { icon: meIcon(), keyboard: false, zIndexOffset: 1000 }).addTo(state.map);
  if (state.accCircle) { state.map.removeLayer(state.accCircle); state.accCircle = null; }
  if (p.source === 'gps' && p.accuracy) {
    state.accCircle = L.circle(ll, { radius: p.accuracy, color: '#1E6CFF', weight: 1, fillOpacity: 0.12, interactive: false }).addTo(state.map);
  }
}

function setPos(p) {
  state.pos = { at: Date.now(), ...p };
  const line = $('#posline');
  if (line) line.innerHTML = posLineHTML();
  drawMe(p);
  if (state.onPos) state.onPos();
}

function posLineHTML() {
  if (!state.pos) return '<span class="chip warn">Position non définie</span> <span class="muted">Touchez « Me localiser » ou choisissez votre commune.</span>';
  const p = state.pos;
  if (p.source === 'commune') return '<span class="chip warn">📍 Position approximative (commune)</span><p class="tiny muted">Touchez « Me localiser » pour une position précise.</p>';
  if (p.source === 'map') return '<span class="chip ok">📍 Position choisie sur la carte</span>';
  const a = p.accuracy;
  if (a == null) return '<span class="chip ok">📍 Position GPS</span>';
  const label = a <= 50 ? 'Position précise' : a <= 150 ? 'Précision moyenne' : 'Position approximative';
  const cls = a <= 50 ? 'ok' : a <= 150 ? 'warn' : 'bad';
  const tip = a > 100 ? '<p class="tiny muted">Placez-vous à l\'extérieur, loin des murs, puis réessayez. Vérifiez « Position précise » dans Réglages › Confidentialité › Service de localisation.</p>' : '';
  return `<span class="chip ${cls}">📍 ${label} (±${a} m)</span>${tip}`;
}

function posControlsHTML() {
  const opts = (state.meta.communes || []).filter((c) => COMMUNE_COORDS[c])
    .map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join('');
  return `<div class="posbar">
    <div class="posline" id="posline">${posLineHTML()}</div>
    <div class="row">
      <button type="button" class="btn btn-ghost btn-sm" id="btn-loc">📍 Me localiser</button>
      <select id="sel-commune" aria-label="Choisir ma commune"><option value="">Ma commune…</option>${opts}</select>
    </div></div>`;
}

function bindPosControls() {
  $('#btn-loc').onclick = async (ev) => {
    const b = ev.currentTarget, label = b.textContent;
    b.disabled = true; b.textContent = '📡 Recherche…';
    try {
      const p = await getPosition();
      setPos({ ...p, source: 'gps' });
      if (state.map) state.map.setView([p.lat, p.lng], p.accuracy <= 50 ? 17 : 15);
      toast(`Position trouvée (±${p.accuracy} m)`);
    } catch (e) { toast(e.message, 'bad'); }
    finally { b.disabled = false; b.textContent = label; }
  };
  $('#sel-commune').onchange = (ev) => {
    const c = COMMUNE_COORDS[ev.target.value];
    if (c) { setPos({ lat: c[0], lng: c[1], source: 'commune' }); if (state.map) state.map.setView(c, 14); }
  };
}

/* ---------- Carte (Leaflet, optionnelle) ---------- */
// Fond de carte : le client voit par défaut l'image satellite (avec noms de lieux et routes) pour mieux reconnaître les lieux ; bouton pour revenir au plan.
function addBase(map) {
  const plan = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' });
  if (!state.user || !['client', 'admin'].includes(state.user.role)) { plan.addTo(map); return; }
  const key = 'ss_basemap_' + state.user.role;
  const esri = 'https://server.arcgisonline.com/ArcGIS/rest/services/';
  const sat = L.layerGroup([
    L.tileLayer(esri + 'World_Imagery/MapServer/tile/{z}/{y}/{x}', { maxZoom: 19, attribution: 'Imagerie © Esri' }),
    L.tileLayer(esri + 'Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}', { maxZoom: 19 }),
    L.tileLayer(esri + 'Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}', { maxZoom: 19 }),
  ]);
  let saved = state.user.role === 'admin' ? 'plan' : 'sat';
  try { saved = localStorage.getItem(key) || saved; } catch (_) { /* stockage indisponible */ }
  (saved === 'plan' ? plan : sat).addTo(map);
  L.control.layers({ '🛰️ Satellite': sat, '🗺️ Plan': plan }, null, { position: 'topright', collapsed: false }).addTo(map);
  map.on('baselayerchange', (e) => { try { localStorage.setItem(key, e.layer === plan ? 'plan' : 'sat'); } catch (_) { /* ignoré */ } });
}

function setupMap(elId) {
  const el = $('#' + elId);
  if (!window.L) {
    el.innerHTML = '<div class="map-fallback">La carte est indisponible (connexion faible ?). Utilisez la liste ci‑dessous.</div>';
    return null;
  }
  const c = state.pos || { ...state.meta.default_center };
  const map = L.map(elId, { zoomControl: true }).setView([c.lat, c.lng], state.pos ? 14 : 11);
  addBase(map);
  state.layers = L.layerGroup().addTo(map);
  state.map = map;
  if (state.pos) drawMe(state.pos);
  map.on('click', (e) => setPos({ lat: e.latlng.lat, lng: e.latlng.lng, source: 'map' }));
  setTimeout(() => map.invalidateSize(), 150);
  state.map = map;
  return map;
}

/* ---------- Installation (PWA) ---------- */
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); state.installEvt = e; $$('[data-install]').forEach((b) => (b.hidden = false)); });
function installButtonHTML() {
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
  const standalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  if (standalone) return '';
  if (ios) return '<p class="hint">💡 Pour installer : touchez Partager puis « Sur l\'écran d\'accueil ».</p>';
  return `<button class="btn btn-ghost btn-block" data-install ${state.installEvt ? '' : 'hidden'}>📲 Installer l'application</button>`;
}
document.addEventListener('click', async (e) => {
  if (e.target.closest('[data-install]') && state.installEvt) {
    state.installEvt.prompt();
    await state.installEvt.userChoice.catch(() => {});
    state.installEvt = null;
    $$('[data-install]').forEach((b) => (b.hidden = true));
  }
});


/* ---------- Sirène des demandes (application ouverte) ---------- */
const alarm = { ctx: null, timer: null };
function alarmEnabled() { try { return localStorage.getItem('ss_alarm') !== '0'; } catch { return true; } }
function unlockAudio() {   // iPhone : le son n'est permis qu'après un premier toucher
  try {
    if (!alarm.ctx) { const C = window.AudioContext || window.webkitAudioContext; if (C) alarm.ctx = new C(); }
    if (alarm.ctx && alarm.ctx.state === 'suspended') alarm.ctx.resume();
  } catch { /* rien */ }
}
['touchstart', 'pointerdown', 'click'].forEach((ev) => document.addEventListener(ev, unlockAudio, { passive: true }));

function stopAlarm() {
  clearInterval(alarm.timer); alarm.timer = null;
  try { if (navigator.vibrate) navigator.vibrate(0); } catch { /* rien */ }
  const b = $('#alarmbar'); if (b) b.remove();
}

function startAlarm(force, label) {
  if ((!force && !alarmEnabled()) || alarm.timer) return;
  unlockAudio();
  const end = Date.now() + 10000;                       // 10 secondes, ou jusqu'au premier toucher
  const beep = () => {
    if (Date.now() >= end) return stopAlarm();
    const ctx = alarm.ctx;
    if (!ctx || ctx.state !== 'running') return;
    const t = ctx.currentTime;
    [880, 1320].forEach((f, i) => {
      const o = ctx.createOscillator(), g = ctx.createGain(), at = t + i * 0.25;
      o.type = 'square'; o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, at); g.gain.exponentialRampToValueAtTime(0.7, at + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, at + 0.23);
      o.connect(g); g.connect(ctx.destination); o.start(at); o.stop(at + 0.25);
    });
  };
  const bar = document.createElement('div');
  bar.id = 'alarmbar'; bar.className = 'alarmbar'; bar.textContent = (label || '🙋 Nouvelle demande !') + ' Touchez pour couper le son';
  document.body.appendChild(bar);
  beep(); alarm.timer = setInterval(beep, 600);
  try { if (navigator.vibrate) navigator.vibrate(Array.from({ length: 9 }, () => [800, 300]).flat()); } catch { /* rien */ }
  document.addEventListener('pointerdown', stopAlarm, { once: true });
}

/* ---------- Notes ---------- */
function starsText(avg, count) { return avg == null ? 'Pas encore de note' : `⭐ ${String(avg).replace('.', ',')} (${count} avis)`; }
function ratingHTML(r) {
  if (r.rating) return `<p class="muted center">Votre note : ${'⭐'.repeat(r.rating)}</p>`;
  return `<div class="stack center"><b>Comment s'est passée la course ?</b><div class="stars">${[1, 2, 3, 4, 5].map((n) => `<button type="button" class="star" data-stars="${n}" data-rid="${r.id}" aria-label="${n} étoile${n > 1 ? 's' : ''}">⭐</button>`).join('')}</div></div>`;
}

/* ---------- Appels Sunrise : voix par internet, numéros jamais affichés ---------- */
const callState = { peer: null, id: null, pc: null, stream: null, poll: null, after: 0, ringTimer: null, tick: null, since: 0, muted: false, queue: [], outIce: [], busy: false, ended: false, boost: 0, soundBlocked: false, qTimer: null, actx: null };
const callSupported = () => !!(window.RTCPeerConnection && navigator.mediaDevices && navigator.mediaDevices.getUserMedia);

function callUI(status, buttons, sub) {
  let ui = $('#callui');
  if (!ui) { ui = document.createElement('div'); ui.id = 'callui'; ui.className = 'callui'; document.body.appendChild(ui); }
  ui.innerHTML = `<div class="callbox"><img src="/icon-192.png" alt="" width="84" height="84" class="callicon">
    ${callState.peer ? `<p class="callrole">${callState.peer.role === 'driver' ? '🏍️ Chauffeur' : '👤 Client'}</p><h1>${esc(callState.peer.name)}</h1>` : '<h1>Sunrise</h1>'}<p class="callstat" id="callstat">${esc(status)}</p><p class="tiny callsub" id="callsub">${esc(sub || 'Appel gratuit par internet')}</p>
    <div class="callbtns">${buttons}</div></div>`;
}
/* Un seul élément audio, créé une fois : l'ancien était recréé à chaque écran et le son pouvait rester muet (lecture bloquée sans message) */
function callAudioEl() {
  let a = $('#callaudio');
  if (!a) { a = document.createElement('audio'); a.id = 'callaudio'; a.autoplay = true; a.setAttribute('playsinline', ''); a.style.display = 'none'; document.body.appendChild(a); a.addEventListener('pause', () => { if (callState.pc && !callState.ended) setTimeout(tryPlay, 300); }); }
  return a;
}
function tryPlay() {
  const a = callAudioEl();
  if (!a.srcObject) return;
  a.play().then(() => { if (callState.soundBlocked) { callState.soundBlocked = false; renderActiveCall(); } })
    .catch(() => { if (!callState.soundBlocked) { callState.soundBlocked = true; renderActiveCall(); } });
}

/* Volume renforcé (moto, bruit) : gain + limiteur pour éviter la saturation */
const BOOST = [1, 2.2, 3.5], BOOST_LABEL = ['Volume normal', 'Volume fort', 'Volume max'], BOOST_ICON = ['🔈', '🔊', '📢'];
function teardownBoost() {
  try { if (callState.actx) callState.actx.close(); } catch { /* rien */ }
  callState.actx = callState.gain = callState.src = null;
  const a = $('#callaudio'); if (a) a.muted = false;
}
function applyBoost(level) {
  const a = callAudioEl();
  if (level === 0 || !callState.stream0) { teardownBoost(); return; }
  try {
    if (!callState.actx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      const ctx = new AC();
      const src = ctx.createMediaStreamSource(callState.stream0), gain = ctx.createGain(), lim = ctx.createDynamicsCompressor();
      src.connect(gain); gain.connect(lim); lim.connect(ctx.destination);
      callState.actx = ctx; callState.src = src; callState.gain = gain;
    }
    callState.actx.resume();
    callState.gain.gain.value = BOOST[level];
    a.muted = true;   // le son passe alors par le gain (l'élément reste attaché au flux, requis par Chrome)
    setTimeout(() => {
      if (callState.actx && callState.actx.state !== 'running') { teardownBoost(); callState.boost = 0; renderActiveCall(); toast('Volume renforcé indisponible sur cet appareil.', 'bad'); }
    }, 700);
  } catch { teardownBoost(); callState.boost = 0; toast('Volume renforcé indisponible sur cet appareil.', 'bad'); }
}

/* Qualité du réseau pendant l'appel : l'utilisateur voit pourquoi il entend mal */
function setQuality(level, silent) {
  const txt = silent ? '⚠️ Plus de son reçu : le réseau est peut-être coupé' : ['📶 Connexion bonne', '📶 Connexion moyenne', "⚠️ Réseau faible : parlez lentement, rapprochez-vous d'une zone couverte"][level];
  callState.quality = txt;
  const el = $('#callsub'); if (el) el.textContent = txt;
}
/* Gardien audio : le téléphone peut suspendre le son ou le micro après quelques minutes (écran qui s'éteint, autre appli, boost de volume suspendu).
   Toutes les 2 s on relance la lecture, le moteur de volume et on garde l'écran allumé. */
let callWake = null;
async function callKeepAwake() {
  try { if ('wakeLock' in navigator && !callWake) { callWake = await navigator.wakeLock.request('screen'); callWake.addEventListener('release', () => { callWake = null; }); } } catch { callWake = null; }
}
function callReleaseAwake() { try { if (callWake) callWake.release(); } catch { /* rien */ } callWake = null; }
function audioRescue() {
  if (!callState.pc) return;
  const a = $('#callaudio');
  if (a && a.srcObject && a.paused && !callState.soundBlocked) a.play().catch(() => {});
  if (callState.actx && callState.actx.state !== 'running') { try { callState.actx.resume(); } catch { /* rien */ } }
  if (callState.stream) callState.stream.getAudioTracks().forEach((t) => { if (t.readyState === 'live' && !callState.muted && !t.enabled) t.enabled = true; });
  callKeepAwake();
}
/* iPhone : le micro peut se couper en silence après quelques minutes (la piste devient « muette » ou « terminée »).
   Si plus aucun son ne part (octets envoyés qui n'augmentent plus), on rouvre le micro et on remplace la piste de l'appel. */
async function micRevive(pc) {
  if (callState.reviving || callState.muted) return;
  callState.reviving = true;
  try {
    const ns = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 }, video: false });
    const nt = ns.getAudioTracks()[0];
    const snd = pc.getSenders().find((x) => x.track && x.track.kind === 'audio') || pc.getSenders().find((x) => !x.track);
    if (snd && nt) {
      await snd.replaceTrack(nt);
      if (callState.stream) callState.stream.getTracks().forEach((t) => { try { t.stop(); } catch { /* rien */ } });
      callState.stream = ns;
    } else { ns.getTracks().forEach((t) => t.stop()); }
  } catch { /* micro indisponible : on réessaiera */ } finally { callState.reviving = false; }
}
async function checkMicSending(pc) {
  try {
    const t = callState.stream && callState.stream.getAudioTracks()[0];
    const dead = !t || t.readyState === 'ended';
    let sent = null;
    (await pc.getStats()).forEach((r) => { if (r.type === 'outbound-rtp' && (r.kind || r.mediaType) === 'audio') sent = r.bytesSent; });
    const stuck = sent != null && callState.lastSent != null && sent <= callState.lastSent;
    callState.lastSent = sent;
    callState.stuckN = stuck ? (callState.stuckN || 0) + 1 : 0;
    if (!callState.muted && (dead || (t && t.muted) || callState.stuckN >= 3)) { callState.stuckN = 0; await micRevive(pc); }
  } catch { /* getStats non supporté */ }
}
function startAudioGuard(pc) {
  clearInterval(callState.guard);
  callKeepAwake();
  callState.guard = setInterval(() => { if (callState.pc !== pc) { clearInterval(callState.guard); return; } audioRescue(); checkMicSending(pc); }, 2000);
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && callState.pc) { audioRescue(); tryPlay(); } });

function monitorQuality(pc) {
  clearInterval(callState.qTimer);
  let prev = null, silent = 0;
  callState.qTimer = setInterval(async () => {
    if (callState.pc !== pc) return;
    try {
      const rep = await pc.getStats(); let inb = null, rtt = null;
      rep.forEach((r) => {
        if (r.type === 'inbound-rtp' && (r.kind || r.mediaType) === 'audio') inb = r;
        if (r.type === 'candidate-pair' && (r.nominated || r.selected) && r.currentRoundTripTime != null) rtt = r.currentRoundTripTime;
      });
      if (!inb) return;
      const cur = { lost: inb.packetsLost || 0, recv: inb.packetsReceived || 0 };
      if (prev) {
        const dl = Math.max(0, cur.lost - prev.lost), dr = cur.recv - prev.recv, tot = dl + dr;
        silent = dr <= 0 ? silent + 1 : 0;
        const loss = tot > 0 ? dl / tot : 0, jit = inb.jitter || 0;
        let level = 0;
        if (loss > 0.08 || (rtt != null && rtt > 0.8) || jit > 0.08 || silent >= 2) level = 2;
        else if (loss > 0.03 || (rtt != null && rtt > 0.4) || jit > 0.04) level = 1;
        setQuality(level, silent >= 2);
      }
      prev = cur;
    } catch { /* getStats non supporté : sans gravité */ }
  }, 2500);
}
const callBtn = (id, cls, icon, label) => `<button class="callbtn ${cls}" id="${id}"><span>${icon}</span>${esc(label)}</button>`;

function ringTone(on) {
  clearInterval(callState.ringTimer); callState.ringTimer = null;
  try { if (navigator.vibrate) navigator.vibrate(0); } catch { /* rien */ }
  if (!on) return;
  unlockAudio();
  const play = () => {
    const ctx = alarm.ctx;
    if (ctx && ctx.state === 'running') {
      const t = ctx.currentTime;
      [[523, 0], [659, 0.18], [784, 0.36]].forEach(([f, d]) => {
        const o = ctx.createOscillator(), g = ctx.createGain(), at = t + d;
        o.type = 'sine'; o.frequency.value = f;
        g.gain.setValueAtTime(0.0001, at); g.gain.exponentialRampToValueAtTime(0.5, at + 0.03); g.gain.exponentialRampToValueAtTime(0.0001, at + 0.3);
        o.connect(g); g.connect(ctx.destination); o.start(at); o.stop(at + 0.32);
      });
    }
    try { if (navigator.vibrate) navigator.vibrate([500, 250, 500]); } catch { /* rien */ }
  };
  play(); callState.ringTimer = setInterval(play, 2200);
}

function callCleanup(message) {
  const failedRid = (message && /Pas de réponse|Connexion (perdue|impossible)/.test(message)) ? callState.lastRid : null;
  ringTone(false);
  clearInterval(callState.poll); clearInterval(callState.tick); clearInterval(callState.qTimer); clearInterval(callState.guard); callReleaseAwake();
  callState.poll = callState.tick = callState.qTimer = null;
  teardownBoost();
  { const au = $('#callaudio'); if (au) { au.pause(); au.srcObject = null; } }
  if (callState.pc) { try { callState.pc.close(); } catch { /* rien */ } }
  if (callState.stream) callState.stream.getTracks().forEach((t) => t.stop());
  Object.assign(callState, { lastSent: null, stuckN: 0, reviving: false, peer: null, id: null, pc: null, stream: null, stream0: null, after: 0, queue: [], outIce: [], muted: false, busy: false, since: 0, boost: 0, soundBlocked: false, quality: '' });
  const ui = $('#callui'); if (ui) ui.remove();
  if (message) toast(message);
  if (failedRid) setTimeout(() => openQuick(failedRid, true), 400);
}


/* Voix : Opus mono 24 kbit/s avec correction d'erreurs (FEC), sans DTX (le DTX coupait le début des mots dans le bruit) = bien plus stable sur les réseaux mobiles faibles */
function voiceSdp(sdp) {
  return sdp.replace(/a=fmtp:(\d+) ([^\r\n]*)/g, (m, pt, params) => {
    if (!/minptime/.test(params) && !/useinbandfec/.test(params)) return m;
    const keep = params.split(';').filter((p) => !/^(useinbandfec|usedtx|stereo|sprop-stereo|maxaveragebitrate|maxplaybackrate)=/.test(p.trim()));
    return `a=fmtp:${pt} ${keep.concat(['useinbandfec=1', 'usedtx=0', 'stereo=0', 'sprop-stereo=0', 'maxaveragebitrate=24000', 'maxplaybackrate=16000']).join(';')}`;
  });
}
async function tuneVoice(pc) {
  try {
    for (const snd of pc.getSenders()) {
      if (!snd.track || snd.track.kind !== 'audio') continue;
      const p = snd.getParameters(); if (!p.encodings || !p.encodings.length) p.encodings = [{}];
      p.encodings[0].maxBitrate = 32000; await snd.setParameters(p);
    }
  } catch { /* non supporté : sans gravité */ }
}

async function callPrepare() {
  if (!callSupported()) throw new Error("L'appel n'est pas disponible sur cet appareil. Mettez à jour votre navigateur.");
  callState.ended = false;
  let stream;
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 }, video: false }); }
  catch { throw new Error('Autorisez le micro pour passer un appel (Réglages du téléphone > Sunrise Space / Safari > Micro).'); }
  let servers = [{ urls: 'stun:stun.l.google.com:19302' }];
  try { servers = (await api('/api/calls/ice')).iceServers || servers; } catch { /* STUN par défaut */ }
  const pc = new RTCPeerConnection({ iceServers: servers });
  stream.getTracks().forEach((t) => pc.addTrack(t, stream));
  callState.stream = stream; callState.pc = pc;
  pc.ontrack = (e) => { callState.stream0 = e.streams[0]; const a = callAudioEl(); a.srcObject = e.streams[0]; tryPlay(); };
  pc.onicecandidate = (e) => {
    if (!e.candidate) return;
    const payload = JSON.stringify(e.candidate.toJSON ? e.candidate.toJSON() : e.candidate);
    if (callState.id) api(`/api/calls/${callState.id}/signal`, { method: 'POST', body: { kind: 'ice', payload } }).catch(() => {});
    else callState.outIce.push(payload);
  };
  pc.onconnectionstatechange = () => {
    if (callState.pc !== pc) return;
    if (pc.connectionState === 'connected') { clearTimeout(callState.dropT); callConnected(); tuneVoice(pc); monitorQuality(pc); tryPlay(); startAudioGuard(pc); }
    if (pc.connectionState === 'disconnected') {   // coupure brève : on laisse 8 s pour revenir, en relançant la recherche de chemin
      clearTimeout(callState.dropT);   // ICE se rétablit seul quand le réseau revient : on laisse 20 s
      callState.dropT = setTimeout(() => { if (callState.pc === pc && pc.connectionState !== 'connected') hangUp('Connexion perdue. Vérifiez votre réseau et réessayez.'); }, 20000);
    }
    if (pc.connectionState === 'failed') hangUp('Connexion impossible. Vérifiez votre réseau et réessayez.');
  };
  return pc;
}

function callConnected() {
  if (callState.since) return;
  ringTone(false);
  callState.since = Date.now();
  renderActiveCall();
  callState.tick = setInterval(() => {
    const sec = Math.floor((Date.now() - callState.since) / 1000);
    const el = $('#callstat'); if (el) el.textContent = `En communication · ${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`;
  }, 1000);
}

function callStatusText() {
  const sec = Math.floor((Date.now() - callState.since) / 1000);
  return `En communication · ${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`;
}
function renderActiveCall() {
  if (!callState.since) return;
  const b = callState.boost;
  callUI(callStatusText(),
    (callState.soundBlocked ? callBtn('call-sound', 'yes', '🔈', 'Activer le son') : '')
    + callBtn('call-vol', b ? 'on' : '', BOOST_ICON[b], BOOST_LABEL[b])
    + callBtn('call-mute', callState.muted ? 'on' : 'mute', callState.muted ? '🔇' : '🎙️', callState.muted ? 'Micro coupé' : 'Couper le micro')
    + callBtn('call-end', 'end', '📞', 'Raccrocher'), callState.quality);
  bindCallButtons();
}
function bindCallButtons() {
  const snd = $('#call-sound'); if (snd) snd.onclick = () => tryPlay();
  const vol = $('#call-vol');
  if (vol) vol.onclick = () => { callState.boost = (callState.boost + 1) % BOOST.length; applyBoost(callState.boost); renderActiveCall(); };
  const end = $('#call-end'); if (end) end.onclick = () => hangUp();
  const mute = $('#call-mute');
  if (mute) mute.onclick = () => {
    callState.muted = !callState.muted;
    if (callState.stream) callState.stream.getAudioTracks().forEach((t) => { t.enabled = !callState.muted; });
    mute.innerHTML = `<span>${callState.muted ? '🔇' : '🎙️'}</span>${callState.muted ? 'Micro coupé' : 'Couper le micro'}`;
  };
}

async function hangUp(message) {
  const id = callState.id;
  callState.ended = true;
  callCleanup(message);
  if (id) { try { await api(`/api/calls/${id}/end`, { method: 'POST' }); } catch { /* rien */ } }
}

async function applySignals(list) {
  const pc = callState.pc;
  for (const sg of list) {
    callState.after = Math.max(callState.after, sg.id);
    try {
      if (sg.kind === 'answer') {
        await pc.setRemoteDescription(JSON.parse(sg.payload));
        for (const c of callState.queue.splice(0)) await pc.addIceCandidate(c).catch(() => {});
      } else if (sg.kind === 'ice') {
        const c = JSON.parse(sg.payload);
        if (pc.remoteDescription) await pc.addIceCandidate(c).catch(() => {}); else callState.queue.push(c);
      }
    } catch { /* signal ignoré */ }
  }
}

function pollCall(caller) {
  clearInterval(callState.poll);
  const id = callState.id;
  callState.poll = setInterval(async () => {
    if (callState.id !== id || callState.busy) return;
    callState.busy = true;
    try {
      const r = await api(`/api/calls/${id}?after=${callState.after}`);
      if (callState.id !== id) return;
      await applySignals(r.signals.filter((x) => x.kind !== 'offer'));
      if (r.status === 'active' && !callState.since && callState.pc && callState.pc.connectionState === 'connected') callConnected();
      if (r.status !== 'ringing' && r.status !== 'active') {
        callState.ended = true;
        callCleanup({ declined: 'Appel refusé', missed: caller ? 'Pas de réponse' : 'Appel manqué', ended: 'Appel terminé' }[r.status] || 'Appel terminé');
      }
    } catch (e) { if (e.status === 404) callCleanup(); } finally { callState.busy = false; }
  }, 1500);
}

async function startCall(target, who) {
  if (callState.id || callState.pc) return;
  if (target.request_id) callState.lastRid = target.request_id;
  try {
    callUI('Appel en cours…', callBtn('call-end', 'end', '📞', 'Annuler'), who ? `Connexion avec ${who}…` : 'Connexion…');
    bindCallButtons();
    const pc = await callPrepare();
    const offer = await pc.createOffer({ offerToReceiveAudio: true });
    await pc.setLocalDescription({ type: offer.type, sdp: voiceSdp(offer.sdp) });
    const r = await api('/api/calls', { method: 'POST', body: { ...target, offer: JSON.stringify(pc.localDescription) } });
    if (callState.ended || callState.pc !== pc) { api(`/api/calls/${r.id}/end`, { method: 'POST' }).catch(() => {}); return; }
    callState.id = r.id; callState.peer = r.peer || null;
    for (const payload of callState.outIce.splice(0)) api(`/api/calls/${r.id}/signal`, { method: 'POST', body: { kind: 'ice', payload } }).catch(() => {});
    callUI('Sonnerie…', callBtn('call-end', 'end', '📞', 'Raccrocher'), who ? `En attente de ${who}` : 'En attente de réponse');
    bindCallButtons();
    pollCall(true);
  } catch (e) { callCleanup(); toast(e.message, 'bad'); }
}

async function answerCall(call) {
  try {
    ringTone(false);
    callUI('Connexion…', callBtn('call-end', 'end', '📞', 'Raccrocher'));
    bindCallButtons();
    const pc = await callPrepare();
    callState.id = call.id;
    await pc.setRemoteDescription(JSON.parse(call.offer));
    const answer = await pc.createAnswer();
    await pc.setLocalDescription({ type: answer.type, sdp: voiceSdp(answer.sdp) });
    await api(`/api/calls/${call.id}/accept`, { method: 'POST', body: { answer: JSON.stringify(pc.localDescription) } });
    for (const payload of callState.outIce.splice(0)) api(`/api/calls/${call.id}/signal`, { method: 'POST', body: { kind: 'ice', payload } }).catch(() => {});
    callUI('Connexion…', callBtn('call-end', 'end', '📞', 'Raccrocher'));
    bindCallButtons();
    callState.after = 0;
    pollCall(false);
  } catch (e) {
    const id = call.id; callCleanup(); toast(e.status === 409 ? 'Cet appel est terminé.' : e.message, 'bad');
    api(`/api/calls/${id}/end`, { method: 'POST' }).catch(() => {});
  }
}

function showIncoming(call) {
  callState.id = call.id; callState.incoming = true; callState.peer = call.peer || null;
  callUI('Appel entrant', callBtn('call-no', 'end', '✖', 'Refuser') + callBtn('call-yes', 'yes', '📞', 'Répondre'), 'Appel gratuit par Sunrise Space');
  ringTone(true);
  $('#call-yes').onclick = () => { callState.id = null; answerCall(call); };
  $('#call-no').onclick = async () => { const id = call.id; callCleanup(); try { await api(`/api/calls/${id}/end`, { method: 'POST' }); } catch { /* rien */ } };
  // l'appelant a raccroché ou n'a pas eu de réponse : l'écran disparaît
  clearInterval(callState.poll);
  callState.poll = setInterval(async () => {
    if (callState.id !== call.id || callState.pc) return;
    try { const r = await api(`/api/calls/${call.id}?after=999999999`); if (r.status !== 'ringing') callCleanup('Appel manqué'); } catch { /* rien */ }
  }, 2000);
}

/* ---------- Messages : conversation libre + réponses rapides (aucun numéro échangé) ---------- */
const chatState = { rid: null, timer: null, last: 0 };
function closeChat() { clearInterval(chatState.timer); chatState.rid = null; }
async function openQuick(rid, afterFail) {
  if (!rid || $('#quickui')) return;
  let list = [];
  try { list = (await api('/api/quick-messages')).messages || []; } catch { return; }
  chatState.rid = rid; chatState.last = 0;
  const m = modal(`<div id="quickui" class="stack"><h2>💬 Messages</h2>
    <p class="muted tiny">${afterFail ? "L'appel n'a pas abouti (réseau faible ?). " : ''}Écrivez avec vos mots. Les numéros de téléphone sont masqués automatiquement.</p>
    <div id="chatlog" style="display:flex;flex-direction:column;gap:6px;max-height:36vh;overflow:auto"></div>
    <div style="display:flex;gap:6px;overflow-x:auto;padding-bottom:4px">${list.map((x) => `<button type="button" class="btn btn-ghost btn-sm" data-qcode="${esc(x.code)}" style="white-space:nowrap">${esc(x.text)}</button>`).join('')}</div>
    <div class="row"><input id="chatin" class="grow" maxlength="300" placeholder="Votre message…" autocomplete="off"><button class="btn" id="chatsend">Envoyer</button></div>
    <button class="btn btn-ghost btn-sm btn-block" id="quick-close">Fermer</button></div>`);
  const log = $('#chatlog');
  const close = () => { closeChat(); m.close(); };
  $('#quick-close').onclick = close;
  $('.overlay', $('#modal-root')).addEventListener('click', (e) => { if (e.target.classList.contains('overlay')) closeChat(); });
  const refresh = async () => {
    if (chatState.rid !== rid || !$('#chatlog')) { closeChat(); return; }
    try {
      const { messages, closed } = await api(`/api/rides/${rid}/chat`);
      if (closed) { closeChat(); $('#modal-root').innerHTML = ''; toast('Course terminée : la conversation est supprimée.'); return; }
      const lastId = messages.length ? messages[messages.length - 1].id : 0;
      if (lastId === chatState.last) return;
      chatState.last = lastId;
      log.innerHTML = messages.length ? messages.map((x) => `<div class="bubble ${x.mine ? 'me' : 'them'}">${esc(x.text)}<time>${esc(String(x.at || '').slice(11, 16))}</time></div>`).join('') : '<p class="tiny muted">Pas encore de message.</p>';
      log.scrollTop = log.scrollHeight;
    } catch { /* réseau faible : on réessaie */ }
  };
  const send = async (body, btn) => {
    if (btn) btn.disabled = true;
    try { await api(`/api/rides/${rid}/quick`, { method: 'POST', body }); chatState.last = 0; await refresh(); return true; }
    catch (e) { toast(e.message || "Envoi impossible. Réessayez.", 'bad'); return false; }
    finally { if (btn) btn.disabled = false; }
  };
  m.el.querySelectorAll('[data-qcode]').forEach((b) => { b.onclick = () => send({ code: b.dataset.qcode }, b); });
  const submit = async () => { const i = $('#chatin'); const t = i.value.trim(); if (!t) return; if (await send({ text: t }, $('#chatsend'))) i.value = ''; };
  $('#chatsend').onclick = submit;
  $('#chatin').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); submit(); } });
  await refresh();
  chatState.timer = setInterval(refresh, 3000);
}
async function checkQuick() {
  if (!state.user || !['client', 'driver'].includes(state.user.role) || document.hidden || chatState.rid) return;
  try {
    const { messages } = await api('/api/quick-messages/incoming');
    if (!messages || !messages.length) return;
    const modalFree = !$('#modal-root').innerHTML.trim() && !$('#callui');
    if (modalFree) openQuick(messages[messages.length - 1].request_id);   // la conversation s'ouvre d'elle-même
    else for (const x of messages) toast(`💬 ${x.name.split(' ')[0]} : ${x.text}`);
  } catch { /* rien */ }
}

async function checkIncomingCall() {
  if (!state.user || !['client', 'driver'].includes(state.user.role) || callState.id || callState.pc || document.hidden) return;
  try {
    const { call } = await api('/api/calls/incoming');
    if (call && call.offer && !callState.id && !callState.pc) showIncoming(call);
  } catch { /* rien */ }
}

/* Tant que l'application du client est ouverte, sa position est transmise (visible par l'administrateur seulement). */
function sendPresence() {
  if (!state.user || state.user.role !== 'client' || document.hidden || !navigator.geolocation) return;
  navigator.geolocation.getCurrentPosition((p) => {
    if (p.coords.accuracy > 500) return;
    api('/api/me/location', { method: 'POST', body: { lat: p.coords.latitude, lng: p.coords.longitude } }).catch(() => {});
  }, () => {}, { enableHighAccuracy: false, timeout: 15000, maximumAge: 60000 });
}
function startPresence() {
  clearInterval(state.posTimer);
  state.posTimer = setInterval(sendPresence, 60000);
  sendPresence();
}

function startCallWatcher() {
  clearInterval(state.callTimer);
  state.callTimer = setInterval(() => { checkIncomingCall(); checkQuick(); }, 3000);
  checkIncomingCall(); checkQuick();
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) checkIncomingCall(); });
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-call]');
  if (b) { unlockAudio(); startCall({ request_id: Number(b.dataset.call) }); return; }
  const q = e.target.closest('[data-quick]');
  if (q) { openQuick(Number(q.dataset.quick)); return; }
  const u = e.target.closest('[data-callu]');
  if (u) { unlockAudio(); startCall({ user_id: Number(u.dataset.callu) }, u.dataset.name); }
});

/* ---------- Réseau faible ---------- */
function netBar(show) {
  let b = $('#netbar');
  if (!b) { b = document.createElement('div'); b.id = 'netbar'; b.className = 'netbar'; b.textContent = '📶 Connexion perdue… reconnexion automatique'; document.body.appendChild(b); }
  b.hidden = !show;
}
window.addEventListener('offline', () => netBar(true));
window.addEventListener('online', () => netBar(false));

/* ---------- Notifications push : prévenu même application fermée ---------- */
/* Application Android native (WebView) : les notifications passent par Firebase, pas par le navigateur */
const IS_NATIVE = /SunriseApp/.test(navigator.userAgent);
const nativeToken = () => { try { return (window.SunriseNative && window.SunriseNative.getToken()) || ''; } catch { return ''; } };
async function syncFcm() {
  const t = nativeToken();
  if (!IS_NATIVE || !t || !state.user) return;
  try { await api('/api/push/fcm', { method: 'POST', body: { token: t } }); } catch { /* sera réessayé à la prochaine ouverture */ }
}
window.__onFcmToken = () => { syncFcm(); };                                              // appelé par l'application Android
window.__onNativePush = () => { try { if (state.onPush) state.onPush(); checkIncomingCall(); } catch { /* rien */ } };   // message reçu pendant que l'application est ouverte
const PUSH_OK = !IS_NATIVE && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const IS_STANDALONE = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone;
const IS_IOS = /iphone|ipad|ipod/i.test(navigator.userAgent);

function urlB64ToBytes(b64) {
  const pad = '='.repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

/* Abonne cet appareil (ou le re-lie au compte connecté). La permission doit déjà être accordée. */
async function syncPush() {
  if (!PUSH_OK || !state.user || Notification.permission !== 'granted') return false;
  try {
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      const { key } = await api('/api/push/key');
      sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlB64ToBytes(key) });
    }
    await api('/api/push/subscribe', { method: 'POST', body: sub.toJSON() });
    return true;
  } catch { return false; }
}

async function enablePush() {
  if (!PUSH_OK) return false;
  const perm = await Notification.requestPermission();   // doit venir d'un toucher de l'utilisateur
  if (perm !== 'granted') return false;
  return syncPush();
}

async function forgetPush() {
  if (IS_NATIVE) {
    const t = nativeToken();
    try { if (t) await api('/api/push/fcm/remove', { method: 'POST', body: { token: t } }); } catch { /* rien */ }
    return;
  }
  try {
    if (!PUSH_OK) return;
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    if (sub) await api('/api/push/unsubscribe', { method: 'POST', body: { endpoint: sub.endpoint } });
  } catch { /* rien */ }
}

function pushWhy() {
  if (state.user && state.user.role === 'admin') return 'Soyez prévenu (avec sonnerie) à chaque chauffeur à valider et à chaque message reçu.';
  return state.user && state.user.role === 'driver'
    ? 'Recevez les demandes de course près de vous, même application fermée.'
    : 'Soyez prévenu dès qu\'un chauffeur accepte votre demande, même application fermée.';
}

function updatePushBar() {
  const bar = $('#pushbar');
  if (!bar) return;
  const role = state.user && state.user.role;
  bar.hidden = true;
  if (role !== 'client' && role !== 'driver' && role !== 'admin') return;
  if (PUSH_OK) {
    if (Notification.permission !== 'default') return;
    bar.innerHTML = `<div><strong>🔔 Notifications</strong><br>${pushWhy()}</div><button class="btn btn-sm" id="push-on">Activer</button>`;
    bar.hidden = false;
    $('#push-on').onclick = async () => {
      const ok = await enablePush();
      toast(ok ? 'Notifications activées ✅' : 'Notifications non activées', ok ? undefined : 'bad');
      updatePushBar();
      if (state.tab === 'account') accountView();
    };
  } else if (IS_IOS && !IS_STANDALONE()) {
    let hidden = false;
    try { hidden = Date.now() - Number(localStorage.getItem('ss_push_hint') || 0) < 7 * 864e5; } catch { /* rien */ }
    if (hidden) return;
    bar.innerHTML = `<div><strong>📲 Notifications sur iPhone</strong><br>Touchez <b>Partager</b> puis <b>Sur l'écran d'accueil</b>, ouvrez l'icône Sunrise Space, et activez les notifications.</div><button class="btn btn-sm btn-ghost" id="push-x" aria-label="Fermer">✕</button>`;
    bar.hidden = false;
    $('#push-x').onclick = () => { try { localStorage.setItem('ss_push_hint', String(Date.now())); } catch { /* rien */ } bar.hidden = true; };
  }
}

function pushAccountHTML() {
  if (!state.user || state.user.role === 'admin') return '';
  if (!PUSH_OK) return IS_IOS ? `<p class="muted tiny">🔔 Notifications : ajoutez d'abord l'application à l'écran d'accueil (Partager → Sur l'écran d'accueil), puis rouvrez-la depuis l'icône.</p>` : '';
  const p = Notification.permission;
  if (p === 'granted') return '<p class="muted tiny">🔔 Notifications activées ✅</p>';
  if (p === 'denied') return `<p class="muted tiny">🔔 Notifications bloquées. Autorisez-les dans les Réglages de l'iPhone (Notifications → Sunrise Space).</p>`;
  return `<button class="btn btn-ghost btn-block" id="btn-push">🔔 Activer les notifications</button>`;
}

/* Icônes de navigation (traits fins, même famille) */
/* Icônes en trait (même famille que la navigation) pour les boutons */
const IC = {
  phone: '<path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2z"/>',
  compass: '<circle cx="12" cy="12" r="9"/><path d="M15.5 8.5l-2 5-5 2 2-5z"/>',
  check: '<path d="M4.5 12.5l5 5 10-11"/>',
  flag: '<path d="M6 21V4M6 5h11l-2 4 2 4H6"/>',
};
const ic = (n) => `<svg class="ico" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${IC[n]}</svg>`;

const svgI = (d) => `<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const NAV_ICONS = {
  request: svgI('<path d="M12 21s7-6.2 7-12a7 7 0 1 0-14 0c0 5.8 7 12 7 12z"/><circle cx="12" cy="9" r="2.5"/>'),
  home: svgI('<path d="M3 11l18-8-8 18-2-8-8-2z"/>'),
  inbox: svgI('<rect x="3.5" y="5.5" width="17" height="13" rx="2"/><path d="M4 7l8 6 8-6"/>'),
  account: svgI('<circle cx="12" cy="8" r="4"/><path d="M4.5 20.5c0-3.8 3.4-6 7.5-6s7.5 2.2 7.5 6"/>'),
  stats: svgI('<path d="M5 20V11M12 20V4M19 20v-6"/>'),
  history: svgI('<path d="M6 3.5h12v17l-3-2-3 2-3-2-3 2z"/><path d="M9 8.5h6M9 12h6"/>'),
  drivers: svgI('<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="2.4"/><path d="M3.3 10.6l6.4 1.2M20.7 10.6l-6.4 1.2M12 14.4V21"/>'),
  users: svgI('<circle cx="9" cy="8" r="3.4"/><path d="M2.8 20c0-3.4 2.8-5.4 6.2-5.4s6.2 2 6.2 5.4"/><circle cx="17" cy="9" r="2.6"/><path d="M17 14.6c2.6 0 4.2 1.6 4.2 4.4"/>'),
  reports: svgI('<path d="M5 21V4M5 4h12l-2 4 2 4H5"/>'),
  chats: svgI('<path d="M4 5h16v11H9l-5 4z"/>'),
  map: svgI('<path d="M9 4L3 6v14l6-2 6 2 6-2V4l-6 2z"/><path d="M9 4v14M15 6v14"/>'),
  wallet: svgI('<rect x="3" y="6" width="18" height="13" rx="2.5"/><path d="M3 10h18"/><circle cx="16.5" cy="14.5" r="1.2"/>'),
  finance: svgI('<rect x="3" y="6" width="18" height="13" rx="2.5"/><path d="M3 10h18"/><circle cx="16.5" cy="14.5" r="1.2"/>'),
};
const FEAT_ICONS = {
  pin: svgI('<path d="M12 21s7-6.2 7-12a7 7 0 1 0-14 0c0 5.8 7 12 7 12z"/><circle cx="12" cy="9" r="2.5"/>'),
  call: svgI('<path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2z"/>'),
  shield: svgI('<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/><path d="M8.5 12l2.5 2.5 4.5-5"/>'),
};

/* ---------- Rendu principal ---------- */
function render() {
  clearTimers();
  clearInterval(state.unreadTimer);
  state.lastUnread = null; state.unread = 0;
  state.tab = null;
  if (!state.user) return renderAuth();
  if (state.user.must_change_password) return renderForcedChange();
  if (state.user.role === 'client') return renderShell('client', [['request', '🛵', 'Ma demande'], ['wallet', '💰', 'Solde'], ['inbox', '✉️', 'Messages'], ['account', '👤', 'Compte']]);
  if (state.user.role === 'driver') return renderShell('driver', [['home', '🏍️', 'Accueil'], ['history', '🧾', 'Historique'], ['wallet', '💰', 'Solde'], ['inbox', '✉️', 'Messages'], ['account', '👤', 'Compte']]);
  if (state.user.role === 'admin' && state.user.scope === 'validator') return renderShell('validator', [['drivers', '🏍️', 'Chauffeurs'], ['users', '👥', 'Inscrits'], ['account', '👤', 'Compte']]);
  if (state.user.role === 'admin') return renderShell('admin', [['stats', '📊', 'Aperçu'], ['drivers', '🏍️', 'Chauffeurs'], ['users', '👥', 'Utilisateurs'], ['finance', '💰', 'Finances'], ['map', '🗺️', 'Carte'], ['reports', '⚑', 'Signalements'], ['chats', '💬', 'Conversations'], ['inbox', '✉️', 'Messages']]);
}

function renderShell(role, tabs) {
  const first = tabs[0][0];
  $('#app').innerHTML = `
    <div class="shell ${role === 'admin' || role === 'validator' ? 'wide' : ''}">
      <header class="topbar">
        <div class="brand"><img src="/icon-192.png" alt="" width="30" height="30"><span>Sunrise Space</span></div>
        ${role === 'admin' ? '<button class="logoutbtn" id="btn-top-logout" aria-label="Se déconnecter">Déconnexion</button>' : ''}
        <div class="who">${esc(state.user.name)}<br><span style="opacity:.7">${{ client: 'Client', driver: 'Chauffeur', admin: 'Administrateur', validator: 'Validateur' }[role]}</span></div>
      </header>
      <button class="annbar" id="annbar" hidden></button>
      <div class="pushbar" id="pushbar" hidden></div>
      <main id="main"></main>
    </div>
    <nav class="bottomnav" aria-label="Navigation"><div class="inner">
      ${tabs.map(([id, ic, label]) => `<button data-tab="${id}"><span class="ic" aria-hidden="true">${NAV_ICONS[id] || ic}${id === 'inbox' ? '<i class="dot" id="inbox-dot" hidden></i>' : ''}</span>${esc(label)}</button>`).join('')}
    </div></nav>`;
  $$('.bottomnav [data-tab]').forEach((b) => (b.onclick = () => openTab(role, b.dataset.tab)));
  const tl = $('#btn-top-logout');
  if (tl) tl.onclick = () => { if (confirm('Se déconnecter du compte administrateur ?')) logout(); };
  openTab(role, first);
  updatePushBar();
  clearInterval(state.unreadTimer);
  if (role === 'validator') return;   // pas de messagerie ni de notifications pour un validateur
  syncPush();
  syncFcm();
  refreshUnread();
  if (role === 'client' || role === 'driver') startCallWatcher();
  if (role === 'client') startPresence();
  state.unreadTimer = setInterval(() => { if (!document.hidden) refreshUnread(); }, 25000);
}

function updateBanner() {
  const b = $('#annbar');
  if (!b) return;
  const n = state.unread || 0;
  const admin = state.user && state.user.role === 'admin';
  if (!n || state.tab === 'inbox') { b.hidden = true; return; }
  b.hidden = false;
  b.textContent = admin ? `✉️ ${n} nouveau${n > 1 ? 'x' : ''} message${n > 1 ? 's' : ''} — toucher pour lire` : `📣 ${n > 1 ? n + ' nouveautés' : 'Nouveau message'} de Sunrise Space — toucher pour lire`;
  b.onclick = () => openTab(state.user.role, 'inbox');
}

async function refreshUnread() {
  if (!state.user) return;
  try {
    const { unread } = await api('/api/inbox/unread');
    state.unread = unread; updateBanner();
    const d = $('#inbox-dot');
    if (d) { d.hidden = !unread; d.textContent = unread > 9 ? '9+' : String(unread || ''); }
    if (state.lastUnread != null && unread > state.lastUnread && state.tab !== 'inbox') toast(state.user.role === 'admin' ? 'Nouveau message reçu' : 'Nouveau message de Sunrise Space');
    state.lastUnread = unread;
  } catch { /* on réessaiera */ }
}

/* ---------- Carte de l'administrateur : chauffeurs et clients connectés ---------- */
function adminMap() {
  $('#main').innerHTML = `<div class="amap-wrap"><div id="amap"></div>
    <div class="mapcount" id="mcount" aria-live="polite">Chargement…</div>
    <button class="maplocate" id="mloc" type="button" aria-label="Me situer sur la carte"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="3.5"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/></svg></button>
    <ul class="maplegend"><li><i class="lg avail"></i>Chauffeur disponible</li><li><i class="lg busy"></i>En course</li><li><i class="lg off"></i>Indisponible</li><li><i class="lg cli"></i>Client</li></ul></div>`;
  if (!window.L) { $('#amap').innerHTML = '<div class="map-fallback">Carte indisponible. Vérifiez votre connexion.</div>'; $('#mcount').remove(); return; }
  const map = newMap('amap');
  map.setView([5.3600, -4.0083], 11);
  let me = null, popupOpen = false, fitted = false;
  const initial = (n) => (String(n || '?').trim()[0] || '?').toUpperCase();
  const icon = (cls, txt) => L.divIcon({ className: 'amk', html: `<div class="pn ${cls}">${esc(txt)}</div>`, iconSize: [38, 38], iconAnchor: [19, 19] });
  map.on('popupopen', (e) => {
    popupOpen = true;
    const el = e.popup.getElement && e.popup.getElement();
    const b = el && el.querySelector('[data-callu]');
    if (b) b.onclick = () => { unlockAudio(); map.closePopup(); startCall({ user_id: Number(b.dataset.callu) }, b.dataset.name); };
  });
  map.on('popupclose', () => { popupOpen = false; });
  const st = { available: ['avail', 'disponible'], busy: ['busy', 'en course'], unavailable: ['off', 'indisponible'] };
  const popup = (u, kind, extra) => `<b>${esc(u.name)}</b><br><span class="muted">${kind}${extra || ''}${u.away ? ' · 📴 app fermée' : ''}</span><br><span class="muted">${esc(fmtPhone(u.phone))} · vu ${ago(u.seen_min)}</span><br><span class="muted">position ${ago(u.pos_min)}</span><div style="margin-top:8px"><button class="btn btn-sm btn-block" data-callu="${u.id}" data-name="${esc(u.name)}">${ic('phone')} Appeler (Sunrise)</button></div>`;
  async function load() {
    if (popupOpen || state.map !== map) return;
    try {
      const o = await api('/api/admin/map');
      if (state.map !== map || popupOpen) return;
      state.layers.clearLayers();
      const pts = [];
      o.clients.forEach((u) => { L.marker([u.lat, u.lng], { icon: icon('cli', initial(u.name)), title: u.name }).bindPopup(popup(u, '👤 Client')).addTo(state.layers); pts.push([u.lat, u.lng]); });
      o.drivers.forEach((u) => {
        const [cls, label] = st[u.availability] || st.unavailable;
        L.marker([u.lat, u.lng], { icon: icon(cls, initial(u.name)), title: u.name }).bindPopup(popup(u, `${veh(u.vehicle_type).icon} Chauffeur`, ` · ${label}`)).addTo(state.layers);
        pts.push([u.lat, u.lng]);
      });
      if (me) pts.push(me);
      if (!fitted && pts.length) { fitted = true; map.fitBounds(L.latLngBounds(pts).pad(0.25), { maxZoom: 15 }); }
      const hid = o.without_position ? ` · ${o.without_position} sans position` : '';
      $('#mcount').innerHTML = `<b>${o.drivers.length}</b> chauffeur${o.drivers.length > 1 ? 's' : ''} · <b>${o.clients.length}</b> client${o.clients.length > 1 ? 's' : ''}${hid}`;
    } catch (e) { if (e.status !== 401) $('#mcount').textContent = 'Carte indisponible'; }
  }
  const locate = () => {
    if (!navigator.geolocation) return;
    navigator.geolocation.getCurrentPosition((p) => {
      me = [p.coords.latitude, p.coords.longitude];
      if (state.map !== map) return;
      if (state.meMarker) map.removeLayer(state.meMarker);
      state.meMarker = L.marker(me, { icon: L.divIcon({ className: 'amk', html: '<div class="pn me">Moi</div>', iconSize: [46, 46], iconAnchor: [23, 23] }), zIndexOffset: 2000, title: 'Moi (administrateur)' }).addTo(map);
      map.setView(me, Math.max(map.getZoom(), 14));
    }, () => toast("Position indisponible : autorisez la localisation pour voir « Moi »."), { enableHighAccuracy: true, timeout: 15000, maximumAge: 30000 });
  };
  $('#mloc').onclick = locate;
  load();
  locate();
  every(15000, load);
}

function openTab(role, tab) {
  clearTimers();
  state.tab = tab;
  state.onPos = null;
  $$('.bottomnav [data-tab]').forEach((b) => { if (b.dataset.tab === tab) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
  window.scrollTo(0, 0);
  updateBanner();
  const views = {
    client: { request: clientRequest, wallet: walletView, inbox: userInbox, account: accountView },
    driver: { home: driverHome, history: driverHistory, wallet: walletView, inbox: userInbox, account: accountView },
    admin: { stats: adminStats, drivers: adminDrivers, users: adminUsers, finance: adminFinance, map: adminMap, reports: adminReports, chats: adminChats, inbox: adminInbox },
    validator: { drivers: adminDrivers, users: validatorUsers, account: validatorAccount },
  };
  views[role][tab]();
}

/* ---------- Portefeuille (solde Sunrise) ---------- */
/* Tarif de Korhogo (mêmes valeurs que le serveur ; /api/tarif les remplace au chargement) :
   moins de 3 km = forfait ; sinon base + km × tarif. Pas de frais d'attente. Le prix reste discutable. */
const TARIF = { base: 500, per_km: 350, flat: 1000, flat_below_km: 3, round: 25, route_factor: 1.3 };
const tarifTotal = (km) => {
  const k = Math.max(0, km);
  const course = k < TARIF.flat_below_km ? TARIF.flat : TARIF.base + TARIF.per_km * k;
  const brut = course;
  return Math.floor(brut / TARIF.round + 0.5) * TARIF.round;
};
const tarifLoad = () => api('/api/tarif').then((d) => { if (d && d.tarif) Object.assign(TARIF, d.tarif); }).catch(() => {});
const fcfa = (n) => `${Math.round(Number(n) || 0).toLocaleString('fr-FR').replace(/[\u202f\u00a0]/g, ' ')} FCFA`;
const fdate = (t) => (t ? `${t.slice(8, 10)}/${t.slice(5, 7)} ${t.slice(11, 16)}` : '');
const REQ_ST = { pending: ['En attente', 'sun'], approved: ['Validée', 'ok'], rejected: ['Refusée', 'bad'], cancelled: ['Annulée', ''], paid: ['Envoyé', 'ok'] };

/* Petite fenêtre avec un formulaire de montant. fields : [[nom, libellé, placeholder, attributs]] */
function moneyForm(title, intro, fields, okLabel, onSubmit) {
  const m = modal(`<h2>${esc(title)}</h2>${intro}
    <form id="mf" class="form" novalidate>
      ${fields.map(([n, l, ph, extra]) => `<label>${esc(l)}<input name="${n}" placeholder="${esc(ph || '')}" autocomplete="off" ${extra || ''}></label>`).join('')}
      <p class="banner bad" id="mf-err" role="alert" hidden></p>
      <div class="row"><button type="button" class="btn btn-ghost grow" id="mf-cancel">Annuler</button><button class="btn grow" type="submit" id="mf-ok">${esc(okLabel)}</button></div>
    </form>`);
  $('#mf-cancel', m.el).onclick = () => m.close();
  const form = $('#mf', m.el), err = $('#mf-err', m.el), ok = $('#mf-ok', m.el);
  form.onsubmit = async (ev) => {
    ev.preventDefault();
    err.hidden = true; ok.disabled = true;
    try { await onSubmit(form); m.close(); }
    catch (e) { err.textContent = e.message; err.hidden = false; ok.disabled = false; }
  };
  return m;
}

function topupModal(d, done) {
  moneyForm('Demander une recharge',
    `<p class="muted">${esc(d.help || "Envoyez le montant à l'administrateur (Wave, Orange Money, espèces…), puis indiquez ici le montant et la référence du paiement. Votre solde est crédité après vérification.")}</p>`,
    [['amount', 'Montant (FCFA)', 'Ex. 5000', 'inputmode="numeric" required'], ['ref', 'Référence du paiement', 'Opérateur, numéro ou code de transaction', 'maxlength="80"']],
    'Envoyer la demande',
    async (f) => { await api('/api/wallet/topup', { method: 'POST', body: { amount: f.amount.value, reference: f.ref.value } }); toast('Demande envoyée. L\'administrateur va la vérifier.'); done(); });
}

function withdrawModal(d, done) {
  moneyForm('Demander un retrait',
    `<p class="muted">Solde disponible : <b>${fcfa(d.balance)}</b>. Le montant demandé est retiré de votre solde tout de suite ; il vous est rendu si l'administrateur refuse. Minimum : ${fcfa(d.withdraw_min)}.</p>`,
    [['amount', 'Montant (FCFA)', 'Ex. 10000', 'inputmode="numeric" required'], ['details', 'Où envoyer l\'argent ?', 'Opérateur et numéro (ex. Wave 07 00 00 00 00)', 'maxlength="120" required']],
    'Envoyer la demande',
    async (f) => { await api('/api/wallet/withdraw', { method: 'POST', body: { amount: f.amount.value, details: f.details.value } }); toast('Demande de retrait envoyée.'); done(); });
}

async function walletView() {
  const main = $('#main');
  main.innerHTML = '<div class="stack"><div class="empty"><p>Chargement…</p></div></div>';
  let busy = false;
  async function load() {
    if (busy) return;
    busy = true;
    try { const d = await api('/api/wallet'); if (state.tab === 'wallet') paint(d); }
    catch (e) { if (e.status !== 401) toast(e.message, 'bad'); }
    finally { busy = false; }
  }
  function paint(d) {
    const client = d.role === 'client';
    const payCards = (list, mine) => list.map((p) => `<div class="card flat stack">
      <b>${mine ? `En attente de ${esc(p.other_name)}` : `${esc(p.other_name)} propose ${fcfa(p.amount)}`}</b>
      <p class="tiny muted">${mine ? `${fcfa(p.amount)} proposés` : ''}${p.destination ? ` ${mine ? '· ' : ''}${esc(p.destination)}` : ''}</p>
      <div class="row">${mine
        ? `<button class="btn btn-ghost btn-sm grow" data-pcancel="${p.id}">Annuler la proposition</button>`
        : `<button class="btn btn-ghost btn-sm grow" data-pdecline="${p.id}">Refuser</button><button class="btn btn-ok btn-sm grow" data-paccept="${p.id}" data-amount="${p.amount}" data-who="${esc(p.other_name)}">Valider</button>`}</div></div>`).join('');
    const reqs = d.requests.length ? `<h2>${client ? 'Mes demandes de recharge' : 'Mes demandes de retrait'}</h2><div class="list">` + d.requests.map((q) => {
      const st = REQ_ST[q.status] || [q.status, ''];
      return `<div class="card flat"><div class="row"><b class="grow">${fcfa(q.amount)}</b><span class="chip ${st[1]}">${st[0]}</span></div>
        <p class="tiny muted">${esc((client ? q.reference : q.details) || '')}${(client ? q.reference : q.details) ? ' · ' : ''}${fdate(q.created_at)}</p>
        ${q.admin_note ? `<p class="tiny">${esc(q.admin_note)}</p>` : ''}
        ${q.status === 'pending' ? `<button class="btn btn-ghost btn-sm" data-rcancel="${q.id}">Annuler la demande</button>` : ''}</div>`;
    }).join('') + '</div>' : '';
    const txs = d.transactions.length ? '<h2>Historique</h2><div class="list">' + d.transactions.map((t) => `<div class="card flat">
      <div class="row"><b class="grow">${esc(t.label)}</b><b style="color:var(--${t.amount > 0 ? 'ok' : 'danger'})">${t.amount > 0 ? '+' : '−'}${fcfa(Math.abs(t.amount))}</b></div>
      <p class="tiny muted">${esc(t.note || '')}${t.note ? ' · ' : ''}${fdate(t.created_at)} · solde ${fcfa(t.balance_after)}</p></div>`).join('') + '</div>' : '<div class="empty"><p>Aucune opération pour le moment.</p></div>';
    main.innerHTML = `<div class="stack">
      <section class="card stack" style="text-align:center"><p class="tiny muted">Mon solde</p><b style="font-size:2rem">${fcfa(d.balance)}</b>
        ${client ? '<button class="btn btn-block" id="w-topup">➕ Demander une recharge</button><p class="tiny muted">Seul l\'administrateur peut créditer votre solde, après réception de votre paiement.</p>'
                 : '<button class="btn btn-block" id="w-withdraw">💸 Demander un retrait</button>'}</section>
      ${d.to_confirm.length ? `<h2>À valider (${d.to_confirm.length})</h2>${payCards(d.to_confirm, false)}` : ''}
      ${d.waiting.length ? `<h2>Propositions envoyées</h2>${payCards(d.waiting, true)}` : ''}
      ${reqs}${txs}</div>`;
    main.onclick = async (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      const post = async (url, msg) => {
        b.disabled = true;
        try { await api(url, { method: 'POST' }); if (msg) toast(msg); } catch (err) { toast(err.message, 'bad'); }
        load();
      };
      if (b.id === 'w-topup') return topupModal(d, load);
      if (b.id === 'w-withdraw') return withdrawModal(d, load);
      if (b.dataset.paccept) {
        const ask = client ? `Payer ${fcfa(b.dataset.amount)} à ${b.dataset.who} avec votre solde ?` : `Confirmer que ${b.dataset.who} vous paie ${fcfa(b.dataset.amount)} ?`;
        if (!confirm(ask)) return;
        return post(`/api/payments/${b.dataset.paccept}/accept`, '✅ Paiement confirmé');
      }
      if (b.dataset.pdecline) return post(`/api/payments/${b.dataset.pdecline}/decline`, 'Montant refusé');
      if (b.dataset.pcancel) return post(`/api/payments/${b.dataset.pcancel}/cancel`, 'Proposition annulée');
      if (b.dataset.rcancel) return post(client ? `/api/wallet/topup/${b.dataset.rcancel}/cancel` : `/api/wallet/withdraw/${b.dataset.rcancel}/cancel`, 'Demande annulée');
    };
  }
  await load();
  every(20000, load);
}

/* Régler une course terminée : l'un propose un montant, l'autre le valide (l'argent bouge à la validation). */
async function payModal(rid, after) {
  let d;
  try { d = await api(`/api/requests/${rid}/payment`); } catch (e) { toast(e.message, 'bad'); return; }
  const p = d.payment, client = d.role === 'client', who = esc(d.other_name);
  const fin = () => { if (after) after(); };
  const act = async (m, url, msg) => { try { await api(url, { method: 'POST' }); m.close(); toast(msg); fin(); } catch (e) { toast(e.message, 'bad'); } };
  if (p && p.status === 'accepted') {
    const m = modal(`<h2>Course réglée</h2><p class="banner ok">✅ ${fcfa(p.amount)} ${client ? `payés à ${who}` : `reçus de ${who}`} avec le solde Sunrise.</p><button class="btn btn-block" id="pm-close">Fermer</button>`);
    $('#pm-close', m.el).onclick = () => m.close();
    return;
  }
  if (p && p.status === 'pending' && p.mine) {
    const m = modal(`<h2>Proposition envoyée</h2><p class="banner warn">⏳ Vous avez proposé <b>${fcfa(p.amount)}</b>. En attente de ${who}.</p>
      <div class="row"><button class="btn btn-ghost grow" id="pm-cancel">Annuler la proposition</button><button class="btn grow" id="pm-close">Fermer</button></div>`);
    $('#pm-close', m.el).onclick = () => m.close();
    $('#pm-cancel', m.el).onclick = () => act(m, `/api/payments/${p.id}/cancel`, 'Proposition annulée');
    return;
  }
  if (p && p.status === 'pending') {
    const low = client && d.balance < p.amount;
    const m = modal(`<h2>Paiement à valider</h2><p class="banner warn">💰 ${who} propose <b>${fcfa(p.amount)}</b> pour cette course.</p>
      ${client ? `<p class="muted">Votre solde : <b>${fcfa(d.balance)}</b>.${low ? ' Il est insuffisant : demandez d\'abord une recharge dans l\'onglet Solde.' : ''}</p>` : ''}
      <div class="row"><button class="btn btn-ghost grow" id="pm-no">Refuser</button><button class="btn btn-ok grow" id="pm-yes" ${low ? 'disabled' : ''}>${client ? 'Payer' : 'Confirmer'} ${fcfa(p.amount)}</button></div>`);
    $('#pm-no', m.el).onclick = () => act(m, `/api/payments/${p.id}/decline`, 'Montant refusé');
    $('#pm-yes', m.el).onclick = () => act(m, `/api/payments/${p.id}/accept`, '✅ Paiement confirmé');
    return;
  }
  if (!d.can_propose) {
    const m = modal(`<h2>Paiement</h2><p class="muted">Cette course ne peut pas (ou plus) être réglée dans l'application. On règle une course après qu'elle est terminée, dans les 7 jours.</p><button class="btn btn-block" id="pm-close">Fermer</button>`);
    $('#pm-close', m.el).onclick = () => m.close();
    return;
  }
  if (d.tarif) Object.assign(TARIF, d.tarif);
  const hasEst = d.est_km != null && d.est_price != null;
  const fields = [['amount', 'Montant convenu (FCFA)', 'Ex. 1500', `inputmode="numeric" required${hasEst ? ` value="${d.est_price}"` : ''}`]];
  const m = moneyForm(client ? 'Régler avec mon solde' : 'Demander le paiement',
    `<p class="muted">${client ? `Indiquez le montant convenu avec ${who}. Il devra le valider, puis ce montant sera retiré de votre solde (<b>${fcfa(d.balance)}</b>).`
                              : `Indiquez le montant convenu avec ${who}. Il devra le valider : vous recevez alors le montant en entier sur votre solde.`}</p>
      ${hasEst ? `<p class="banner">💰 Prix indicatif : <b>${fcfa(d.est_price)}</b> (${String(d.est_km).replace('.', ',')} km). <span class="tiny">Le montant reste discutable : modifiez-le selon ce que vous avez convenu.</span></p>` : ''}`,
    fields,
    client ? 'Proposer le paiement' : 'Demander le paiement',
    async (f) => { await api(`/api/requests/${rid}/payment`, { method: 'POST', body: { amount: f.amount.value } }); toast('Proposition envoyée. En attente de l\'autre personne.'); fin(); });
}

/* Administrateur : onglet Finances */
async function adminFinance() {
  const main = $('#main');
  main.innerHTML = '<div class="stack"><div class="empty"><p>Chargement…</p></div></div>';
  let d, picked = null, found = [];
  async function load() {
    try { d = await api('/api/admin/wallet'); paint(); }
    catch (e) { if (e.status !== 401) toast(e.message, 'bad'); }
  }
  const who = (u) => `${esc(u.name)} <span class="tiny muted">${fmtPhone(u.phone)}</span>`;
  function paint() {
    const topups = d.topups.map((t) => `<div class="card flat stack"><div class="row"><b class="grow">${who(t)}</b><b>${fcfa(t.amount)}</b></div>
      <p class="tiny muted">Référence : ${esc(t.reference || '—')} · ${fdate(t.created_at)}</p>
      <div class="row"><button class="btn btn-ghost btn-sm grow" data-tno="${t.id}">Refuser</button><button class="btn btn-ok btn-sm grow" data-tok="${t.id}" data-amount="${t.amount}" data-name="${esc(t.name)}">Valider</button></div></div>`).join('');
    const wds = d.withdrawals.map((w) => `<div class="card flat stack"><div class="row"><b class="grow">${who(w)}</b><b>${fcfa(w.amount)}</b></div>
      <p class="tiny muted">À envoyer à : <b>${esc(w.details || '—')}</b> · ${fdate(w.created_at)}</p>
      <div class="row"><button class="btn btn-ghost btn-sm grow" data-wno="${w.id}">Refuser</button><button class="btn btn-ok btn-sm grow" data-wok="${w.id}" data-amount="${w.amount}" data-details="${esc(w.details || '')}">J'ai envoyé</button></div></div>`).join('');
    const recent = d.recent.map((r) => `<div class="card flat"><div class="row"><b class="grow">${esc(r.name)} <span class="tiny muted">${r.role === 'driver' ? 'chauffeur' : 'client'}</span></b><b style="color:var(--${r.amount > 0 ? 'ok' : 'danger'})">${r.amount > 0 ? '+' : '−'}${fcfa(Math.abs(r.amount))}</b></div>
      <p class="tiny muted">${esc(r.label)}${r.note ? ' · ' + esc(r.note) : ''} · ${fdate(r.created_at)}</p></div>`).join('');
    const box = (n, l) => `<div class="card flat" style="text-align:center"><b style="font-size:1.15rem">${n}</b><p class="tiny muted">${l}</p></div>`;
    main.innerHTML = `<div class="stack">
      <div class="section-head"><h2>Finances</h2><button class="btn btn-ghost btn-sm" id="f-refresh">Actualiser</button></div>
      <div class="row">${box(fcfa(d.total_balances), 'Soldes détenus')}${box(fcfa(d.pending_withdrawals), 'Retraits en attente')}</div>
      <h2>Recharges à valider (${d.topups.length})</h2>${topups || '<p class="muted">Aucune demande en attente.</p>'}
      <h2>Retraits à payer (${d.withdrawals.length})</h2>${wds || '<p class="muted">Aucune demande en attente.</p>'}
      <h2>Créditer ou corriger un compte</h2>
      <form id="f-search" class="form" novalidate><label>Nom ou téléphone<input name="q" placeholder="Au moins 2 caractères" autocomplete="off"></label><button class="btn btn-ghost" type="submit">Chercher</button></form>
      <div class="list" id="f-found">${found.map((u) => `<button class="card flat" data-pick="${u.id}" style="text-align:left">${who(u)} · ${u.role === 'driver' ? 'chauffeur' : 'client'} · solde <b>${fcfa(u.balance)}</b></button>`).join('')}</div>
      ${picked ? `<form id="f-adjust" class="form card flat" novalidate><b>${who(picked)}</b><p class="tiny muted">Solde actuel : ${fcfa(picked.balance)}</p>
        <label>Opération<select name="dir"><option value="credit">Crédit (ajouter)</option><option value="debit">Débit (corriger)</option></select></label>
        <label>Montant (FCFA)<input name="amount" inputmode="numeric" placeholder="Ex. 5000" required></label>
        <label>Motif (obligatoire)<input name="note" maxlength="200" placeholder="Ex. Espèces reçues en agence" required></label>
        <p class="banner bad" id="f-err" role="alert" hidden></p><button class="btn" type="submit">Enregistrer</button></form>` : ''}
      <h2>Message affiché aux clients</h2>
      <p class="tiny muted">Indiquez où envoyer l'argent pour une recharge (numéro Wave, Orange Money…).</p>
      <textarea id="f-help" maxlength="600" placeholder="Ex. Envoyez votre montant par Wave au 07 00 00 00 00, puis faites votre demande.">${esc(d.help || '')}</textarea>
      <button class="btn btn-ghost" id="f-savehelp">Enregistrer le message</button>
      <h2>Dernières opérations</h2><div class="list">${recent || '<p class="muted">Aucune opération.</p>'}</div></div>`;
    $('#f-search').onsubmit = async (ev) => {
      ev.preventDefault();
      try { found = (await api('/api/admin/wallet/users?q=' + encodeURIComponent(ev.target.q.value))).users; picked = null; paint(); if (!found.length) toast('Aucun compte trouvé.'); }
      catch (e) { toast(e.message, 'bad'); }
    };
    const af = $('#f-adjust');
    if (af) af.onsubmit = async (ev) => {
      ev.preventDefault();
      const err = $('#f-err'); err.hidden = true;
      const credit = af.dir.value === 'credit';
      if (!confirm(`${credit ? 'Créditer' : 'Débiter'} ${fcfa(String(af.amount.value).replace(/\D/g, ''))} ${credit ? 'à' : 'de'} ${picked.name} ?`)) return;
      try { await api('/api/admin/wallet/adjust', { method: 'POST', body: { user_id: picked.id, direction: af.dir.value, amount: af.amount.value, note: af.note.value } }); toast('Opération enregistrée ✅'); picked = null; found = []; load(); }
      catch (e) { err.textContent = e.message; err.hidden = false; }
    };
  }
  main.onclick = async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const send = async (url, body, msg) => { b.disabled = true; try { await api(url, { method: 'POST', body }); toast(msg); } catch (err) { toast(err.message, 'bad'); } load(); };
    if (b.id === 'f-refresh') return load();
    if (b.id === 'f-savehelp') return send('/api/admin/wallet/help', { text: $('#f-help').value }, 'Message enregistré');
    if (b.dataset.pick) { picked = found.find((u) => String(u.id) === b.dataset.pick) || null; return paint(); }
    if (b.dataset.tok) { if (!confirm(`Créditer ${fcfa(b.dataset.amount)} à ${b.dataset.name} ?`)) return; return send(`/api/admin/wallet/topups/${b.dataset.tok}`, { decision: 'approve' }, 'Solde crédité ✅'); }
    if (b.dataset.tno) { const note = await askNote('Refuser la recharge', 'Motif (facultatif)', 'Refuser'); if (note === null) return; return send(`/api/admin/wallet/topups/${b.dataset.tno}`, { decision: 'reject', note }, 'Recharge refusée'); }
    if (b.dataset.wok) { if (!confirm(`Confirmez-vous avoir envoyé ${fcfa(b.dataset.amount)} à : ${b.dataset.details} ?`)) return; return send(`/api/admin/wallet/withdrawals/${b.dataset.wok}`, { decision: 'paid' }, 'Retrait marqué comme envoyé ✅'); }
    if (b.dataset.wno) { const note = await askNote('Refuser le retrait', 'Motif (le montant est rendu au chauffeur)', 'Refuser'); if (note === null) return; return send(`/api/admin/wallet/withdrawals/${b.dataset.wno}`, { decision: 'reject', note }, 'Retrait refusé : montant rendu'); }
  };
  await load();
}

/* ---------- Authentification ---------- */
const AUTH_ICONS = {
  phone: svgI('<rect x="7" y="2.5" width="10" height="19" rx="2.5"/><path d="M11 18.5h2"/>'),
  lock: svgI('<rect x="5" y="10.5" width="14" height="10" rx="2.5"/><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5"/>'),
  eye: svgI('<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/>'),
};

function renderAuth() {
  let mode = 'login', role = 'client';
  const communes = (state.meta.communes || []).map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join('');
  $('#app').innerHTML = `
    <div class="auth-scene" id="scene" style="--rise:.12">
      <header class="auth-bar"><button type="button" class="bar-menu" id="auth-menu" aria-label="Menu"><span></span><span></span><span></span></button><b>SUNRISE SPACE</b><i></i></header>
      <div class="sky" aria-hidden="true"><div class="dawn"></div><div class="sun"></div>
        <svg class="land" viewBox="0 0 400 140" preserveAspectRatio="none"><path d="M0 70 C60 40 120 60 190 48 C260 36 330 62 400 44 L400 140 L0 140Z" fill="#0F2547"/><path d="M0 100 L0 80 h22 v-18 h16 v18 h14 v-30 h18 v30 h20 v-12 h14 v12 h26 v-22 h16 v22 h18 v-34 h16 v34 h22 v-16 h14 v16 h24 v-26 h16 v26 h18 v-12 h22 v12 h24 H400 V140 H0Z" fill="#081630"/></svg>
      </div>
      <div class="auth-wrap">
        <header class="auth-head">
          <img src="/icon-192.png" alt="Logo Sunrise Space" width="64" height="64">
          <h1 class="vh">Sunrise Space</h1>
          <p id="auth-sub">Bon retour. Connectez-vous pour demander ou recevoir une course.</p>
        </header>
        <section class="glass">
        <div class="seg" role="group" aria-label="Mode">
          <button type="button" data-mode="login" aria-pressed="true">Connexion</button>
          <button type="button" data-mode="register" aria-pressed="false">Créer un compte</button>
        </div>
        <form class="form" id="authform" novalidate>
          <div id="role-box" hidden>
            <div class="seg" role="group" aria-label="Je suis">
              <button type="button" data-role="client" aria-pressed="true">🙋 Je suis client</button>
              <button type="button" data-role="driver" aria-pressed="false">🏍️ Je suis chauffeur</button>
            </div>
          </div>
          <label id="f-name" hidden>Nom complet<input name="name" autocomplete="name" maxlength="60" placeholder="Ex. Awa Koné"></label>
          <label>Numéro de téléphone<span class="fld"><i class="fi">${AUTH_ICONS.phone}</i><input name="phone" type="tel" inputmode="numeric" autocomplete="tel" placeholder="07 07 07 07 07" maxlength="18" required></span></label>
          <label>Mot de passe<span class="fld"><i class="fi">${AUTH_ICONS.lock}</i><input name="password" type="password" autocomplete="current-password" minlength="6" placeholder="Au moins 6 caractères" required><button type="button" class="eye" id="eye" aria-label="Afficher le mot de passe" aria-pressed="false">${AUTH_ICONS.eye}</button></span></label>
          <label class="remember" id="remember-box"><span class="switch"><input type="checkbox" name="remember" checked><i></i></span><span>Se souvenir de moi</span></label>
          <button type="button" class="link" id="forgot">Mot de passe oublié ?</button>
          <div id="driver-box" class="stack" hidden>
            <label>Votre véhicule<select name="vehicle_type">${Object.entries(VEHICLES).map(([k, v]) => `<option value="${k}">${v.icon} ${esc(v.label)}</option>`).join('')}</select></label>
            <label>Plaque d'immatriculation<input name="plate" maxlength="20" placeholder="Ex. 1234 AB 01"></label>
            <label>Numéro de permis de conduire<input name="permis" maxlength="30"></label>
            <label>Modèle du véhicule <span class="hint">(facultatif)</span><input name="moto_model" maxlength="40" placeholder="Ex. Jakarta 125, Toyota Corolla…"></label>
            <label>Commune / ville<select name="commune"><option value="">Choisir…</option>${communes}</select></label>
            <label>Numéro WhatsApp <span class="hint">(si différent du téléphone)</span><input name="whatsapp" type="tel" inputmode="numeric" maxlength="18"></label>
            <p class="banner warn">Votre profil sera vérifié par l'équipe Sunrise Space (plaque, permis) avant d'apparaître aux clients.</p>
          </div>
          <p class="banner bad" id="auth-error" role="alert" hidden></p>
          <div class="hp" aria-hidden="true"><label>Ne pas remplir<input name="website" type="text" tabindex="-1" autocomplete="off"></label></div>
          <p class="legal" id="auth-legal" hidden>En créant un compte, vous acceptez les <a href="/conditions" target="_blank" rel="noopener">conditions d'utilisation</a> et la <a href="/confidentialite" target="_blank" rel="noopener">politique de confidentialité</a>.</p>
          <button class="btn btn-block" id="auth-submit" type="submit">Se connecter</button>
        </form>
        </section>
        <nav class="auth-bottom" aria-label="Aide">
          <button type="button" id="b-assist">Assistance</button><a href="/bienvenue.html">Qui sommes-nous ?</a>
        </nav>
        <ul class="trust" aria-label="Nos engagements">
          <li>${FEAT_ICONS.shield}<span>Chauffeurs vérifiés</span></li>
          <li>${FEAT_ICONS.call}<span>Appel gratuit</span></li>
          <li>${FEAT_ICONS.pin}<span>Numéros protégés</span></li>
        </ul>
        <div class="auth-foot">
          <a href="/bienvenue.html">Qui sommes-nous ? Pourquoi nous faire confiance</a>
          <span class="legal-links"><a href="/confidentialite" target="_blank" rel="noopener">Confidentialité</a> · <a href="/conditions" target="_blank" rel="noopener">Conditions</a></span>
          ${installButtonHTML()}
        </div>
      </div>
    </div>`;

  const form = $('#authform'), err = $('#auth-error');
  const sync = () => {
    const reg = mode === 'register';
    $$('[data-mode]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.mode === mode)));
    $$('[data-role]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.role === role)));
    $('#role-box').hidden = !reg;
    $('#f-name').hidden = !reg;
    $('#driver-box').hidden = !(reg && role === 'driver');
    $('#auth-submit').textContent = reg ? 'Créer mon compte' : 'Se connecter';
    $('#auth-sub').textContent = reg ? 'Créez votre compte en une minute.' : 'Bon retour. Connectez-vous pour demander ou recevoir une course.';
    $('#forgot').hidden = reg;
    $('#remember-box').hidden = reg;
    $('#auth-legal').hidden = !reg;
    form.password.autocomplete = reg ? 'new-password' : 'current-password';
    err.hidden = true;
  };
  $$('[data-mode]').forEach((b) => (b.onclick = () => { mode = b.dataset.mode; sync(); }));
  $$('[data-role]').forEach((b) => (b.onclick = () => { role = b.dataset.role; sync(); }));
  $('#forgot').onclick = () => openForgot(form.phone.value);
  const assist = () => window.open(waLink(SUPPORT_WA, "Bonjour, j'ai besoin d'aide pour Sunrise Space."), '_blank', 'noopener');
  $('#b-assist').onclick = assist;
  $('#auth-menu').onclick = () => {
    const m = modal(`<h2>Menu</h2><div class="list">
      <a class="card flat" href="/bienvenue.html">ℹ️ Qui sommes-nous ?</a>
      <button type="button" class="card flat" id="m-assist" style="text-align:left">💬 Assistance WhatsApp</button>
      <a class="card flat" href="/confidentialite" target="_blank" rel="noopener">🔒 Confidentialité</a>
      <a class="card flat" href="/conditions" target="_blank" rel="noopener">📄 Conditions d'utilisation</a></div>
      <button class="btn btn-ghost" id="m-close">Fermer</button>`);
    $('#m-assist', m.el).onclick = assist;
    $('#m-close', m.el).onclick = () => m.close();
  };
  // Le soleil se lève au fur et à mesure que le formulaire se remplit.
  const scene = $('#scene');
  const rise = () => {
    const p = Math.min(form.phone.value.replace(/\D/g, '').length, 10) / 10;
    const w = Math.min(form.password.value.length, 6) / 6;
    scene.style.setProperty('--rise', (0.12 + 0.88 * (p * 0.55 + w * 0.45)).toFixed(3));
  };
  form.addEventListener('input', rise);
  $('#eye').onclick = () => {
    const show = form.password.type === 'password';
    form.password.type = show ? 'text' : 'password';
    $('#eye').setAttribute('aria-pressed', String(show));
    $('#eye').setAttribute('aria-label', show ? 'Masquer le mot de passe' : 'Afficher le mot de passe');
  };

  form.onsubmit = async (ev) => {
    ev.preventDefault();
    err.hidden = true;
    const btn = $('#auth-submit');
    btn.disabled = true;
    try {
      let data;
      if (mode === 'login') {
        data = await api('/api/auth/login', { method: 'POST', body: { phone: form.phone.value, password: form.password.value } });
      } else {
        const body = { role, name: form.name.value, phone: form.phone.value, password: form.password.value, website: form.website.value };
        if (role === 'driver') body.driver = { vehicle_type: form.vehicle_type.value, plate: form.plate.value, permis: form.permis.value, moto_model: form.moto_model.value, commune: form.commune.value, whatsapp: form.whatsapp.value };
        data = await api('/api/auth/register', { method: 'POST', body });
      }
      state.token = data.token;
      saveToken(data.token, mode === 'register' || form.remember.checked);
      state.user = data.user; state.driver = data.driver;
      render();
      if (mode === 'register') toast(role === 'driver' ? 'Compte créé. Validation en cours.' : 'Bienvenue sur Sunrise Space !');
    } catch (e) {
      err.textContent = e.message; err.hidden = false;
    } finally { btn.disabled = false; }
  };
}

function openForgot(prefill) {
  const m = modal(`<h2>Mot de passe oublié</h2>
    <p class="muted">Entrez le numéro de votre compte. L'équipe Sunrise Space vérifie votre identité puis vous contacte (appel ou WhatsApp) pour vous remettre un mot de passe provisoire.</p>
    <form id="fgf" class="form" novalidate>
      <label>Numéro de téléphone<input name="phone" type="tel" inputmode="numeric" autocomplete="tel" maxlength="18" placeholder="07 07 07 07 07" value="${esc(prefill || '')}" required></label>
      <p class="banner bad" id="fg-err" role="alert" hidden></p>
      <div class="row"><button type="button" class="btn btn-ghost grow" id="fg-cancel">Annuler</button><button class="btn grow" type="submit" id="fg-ok">Envoyer la demande</button></div>
    </form>`);
  $('#fg-cancel', m.el).onclick = () => m.close();
  $('#fgf', m.el).onsubmit = async (ev) => {
    ev.preventDefault();
    const err = $('#fg-err', m.el), btn = $('#fg-ok', m.el);
    err.hidden = true; btn.disabled = true;
    try {
      await api('/api/auth/forgot', { method: 'POST', body: { phone: ev.target.phone.value } });
      m.el.innerHTML = `<h2>Demande envoyée ✅</h2>
        <p>Si ce numéro correspond à un compte, l'équipe Sunrise Space a été prévenue. Elle vous contactera avec un <b>mot de passe provisoire</b> que vous changerez dès votre connexion.</p>
        <p class="muted">Gardez votre téléphone à portée. Pas besoin de refaire une demande.</p>
        <button class="btn btn-block" id="fg-done">OK</button>`;
      $('#fg-done', m.el).onclick = () => m.close();
    } catch (e) { err.textContent = e.message; err.hidden = false; btn.disabled = false; }
  };
}

function passwordFormHTML(currentLabel) {
  return `<label>${currentLabel}<input name="cur" type="password" autocomplete="current-password" required></label>
    <label>Nouveau mot de passe<input name="new" type="password" autocomplete="new-password" minlength="6" placeholder="Au moins 6 caractères" required></label>
    <label>Répétez le nouveau mot de passe<input name="new2" type="password" autocomplete="new-password" required></label>
    <p class="banner bad" id="pw-err" role="alert" hidden></p>`;
}

function bindPasswordForm(form, btn, done) {
  const err = $('#pw-err', form);
  form.onsubmit = async (ev) => {
    ev.preventDefault();
    err.hidden = true;
    if (form.new.value !== form.new2.value) { err.textContent = 'Les deux mots de passe ne sont pas identiques.'; err.hidden = false; return; }
    btn.disabled = true;
    try {
      const r = await api('/api/auth/change-password', { method: 'POST', body: { current: form.cur.value, new: form.new.value } });
      done(r.user);
    } catch (e) { err.textContent = e.message; err.hidden = false; btn.disabled = false; }
  };
}

function openChangePassword() {
  const m = modal(`<h2>Changer mon mot de passe</h2>
    <form id="pwf" class="form" novalidate>${passwordFormHTML('Mot de passe actuel')}
      <p class="muted tiny">Vos autres appareils seront déconnectés.</p>
      <div class="row"><button type="button" class="btn btn-ghost grow" id="pw-cancel">Annuler</button><button class="btn grow" type="submit" id="pw-ok">Enregistrer</button></div>
    </form>`);
  $('#pw-cancel', m.el).onclick = () => m.close();
  bindPasswordForm($('#pwf', m.el), $('#pw-ok', m.el), (user) => { m.close(); state.user = user; toast('Mot de passe modifié.'); });
}

/* Après une réinitialisation par l'équipe : on doit choisir son propre mot de passe avant de continuer. */
function renderForcedChange() {
  $('#app').innerHTML = `
    <div class="shell">
      <section class="hero">
        <img src="/icon-192.png" alt="Logo Sunrise Space">
        <h1>Choisissez votre mot de passe</h1>
        <p>Vous êtes connecté avec un mot de passe provisoire. Choisissez maintenant le vôtre.</p>
      </section>
      <section class="card auth-card">
        <form class="form" id="pwf" novalidate>${passwordFormHTML('Mot de passe provisoire (reçu de l\'équipe)')}
          <button class="btn btn-block" type="submit" id="pw-ok">Enregistrer et continuer</button>
          <button class="link" type="button" id="pw-out">Me déconnecter</button>
        </form>
      </section>
    </div>`;
  bindPasswordForm($('#pwf'), $('#pw-ok'), (user) => { state.user = user; render(); toast('Mot de passe modifié. Bienvenue !'); });
  $('#pw-out').onclick = logout;
}

/* Suppression de son propre compte (exigée par le Play Store) */
function openDeleteAccount() {
  const m = modal(`<h2>Supprimer mon compte</h2>
    <p class="muted">Votre compte, vos courses, vos messages et votre profil seront effacés <b>définitivement</b>. Cette action ne peut pas être annulée.</p>
    <form id="delf" class="form" novalidate>
      <label>Mot de passe<input name="pw" type="password" autocomplete="current-password" required></label>
      <label>Tapez SUPPRIMER pour confirmer<input name="confirm" autocomplete="off" autocapitalize="characters" required></label>
      <p class="banner bad" id="del-err" role="alert" hidden></p>
      <div class="row"><button type="button" class="btn btn-ghost grow" id="del-cancel">Annuler</button><button class="btn btn-danger grow" type="submit" id="del-ok">Supprimer</button></div>
    </form>`);
  $('#del-cancel', m.el).onclick = () => m.close();
  const form = $('#delf', m.el), err = $('#del-err', m.el), ok = $('#del-ok', m.el);
  form.onsubmit = async (ev) => {
    ev.preventDefault();
    err.hidden = true;
    ok.disabled = true;
    try {
      await api('/api/me/delete', { method: 'POST', body: { password: form.pw.value, confirm: form.confirm.value } });
      m.close();
      await forgetPush();
      clearToken();
      stopLocSharing();
      state.token = null; state.user = null; state.driver = null; state.pos = null;
      render();
      toast('Votre compte a été supprimé.');
    } catch (e) { err.textContent = e.message; err.hidden = false; ok.disabled = false; }
  };
}

async function logout() {
  clearInterval(state.unreadTimer); clearInterval(state.callTimer); clearInterval(state.posTimer);
  if (callState.id || callState.pc) await hangUp();
  await forgetPush();   // cet appareil ne doit plus recevoir les notifications de ce compte
  try { await api('/api/auth/logout', { method: 'POST' }); } catch { /* on se déconnecte quand même */ }
  clearToken();
  stopLocSharing();
  state.token = null; state.user = null; state.driver = null; state.pos = null;
  render();
}

function accountView() {
  const u = state.user;
  const d = state.driver;
  $('#main').innerHTML = `
    <section class="card stack">
      <h2>Mon compte</h2>
      <dl class="kv"><dt>Nom</dt><dd>${esc(u.name)}</dd><dt>Téléphone</dt><dd>${esc(fmtPhone(u.phone))}</dd>
        <dt>Profil</dt><dd>${{ client: 'Client', driver: 'Chauffeur', admin: 'Administrateur' }[u.role]}</dd>
        ${d ? `<dt>Véhicule</dt><dd>${veh(d.vehicle_type).icon} ${esc(veh(d.vehicle_type).label)}${d.moto_model ? ' · ' + esc(d.moto_model) : ''} · ${esc(d.plate)}</dd><dt>Commune</dt><dd>${esc(d.commune)}</dd>
        <dt>Courses</dt><dd>${d.rides_done || 0} terminée${(d.rides_done || 0) > 1 ? 's' : ''}</dd><dt>Ma note</dt><dd>${starsText(d.rating_avg, d.rating_count)}</dd>
        <dt>Validation</dt><dd>${{ pending: 'En attente', approved: 'Validé ✅', rejected: 'Refusé' }[d.approval]}</dd>` : ''}
      </dl>
      ${installButtonHTML()}
      ${pushAccountHTML()}
      <p class="muted tiny"><a href="/confidentialite" target="_blank" rel="noopener">Confidentialité</a> · <a href="/conditions" target="_blank" rel="noopener">Conditions d'utilisation</a></p>
      ${state.user && state.user.role === 'driver' ? `<div class="row"><button class="btn btn-ghost grow" id="btn-alarm">${alarmEnabled() ? '🔊 Sirène des demandes : activée' : '🔇 Sirène des demandes : coupée'}</button><button class="btn btn-ghost btn-sm" id="btn-alarm-test">Tester</button></div>` : ''}
      <button class="btn btn-ghost btn-block" id="btn-pw">🔒 Changer mon mot de passe</button>
      <button class="btn btn-dark btn-block" id="btn-logout">Se déconnecter</button>
      <button class="link" type="button" id="btn-del" style="justify-self:center">Supprimer mon compte</button>
    </section>
    <section class="card flat"><h3>À propos</h3>
      <p class="muted">Sunrise Space met en relation clients et chauffeurs (moto-taxi, taxi, tricycle) partout en Côte d'Ivoire. Le prix de la course se discute directement avec le chauffeur et se règle en espèces.</p>
    </section>`;
  $('#btn-pw').onclick = openChangePassword;
  $('#btn-logout').onclick = logout;
  $('#btn-del').onclick = openDeleteAccount;
  const ba = $('#btn-alarm');
  if (ba) {
    ba.onclick = () => { try { localStorage.setItem('ss_alarm', alarmEnabled() ? '0' : '1'); } catch { /* rien */ } accountView(); };
    $('#btn-alarm-test').onclick = () => { unlockAudio(); startAlarm(true); };
  }
  const bp = $('#btn-push');
  if (bp) bp.onclick = async () => { const ok = await enablePush(); toast(ok ? 'Notifications activées ✅' : 'Notifications non activées', ok ? undefined : 'bad'); updatePushBar(); accountView(); };
}

/* ---------- Signalement ---------- */
function openReport(targetId, targetName, requestId) {
  const reasons = Object.entries(state.meta.report_reasons || {}).map(([k, v]) => `<option value="${esc(k)}">${esc(v)}</option>`).join('');
  const m = modal(`<h2>Signaler ${esc(targetName)}</h2>
    <p class="muted">Votre signalement est envoyé à l'équipe Sunrise Space qui l'examinera.</p>
    <label>Motif<select id="r-reason"><option value="">Choisir…</option>${reasons}</select></label>
    <label>Détails <span class="hint">(facultatif)</span><textarea id="r-details" maxlength="500"></textarea></label>
    <p class="banner bad" id="r-err" hidden></p>
    <div class="row"><button class="btn btn-ghost grow" id="r-cancel">Annuler</button><button class="btn btn-danger grow" id="r-send">Envoyer</button></div>`);
  $('#r-cancel', m.el).onclick = m.close;
  $('#r-send', m.el).onclick = async () => {
    const reason = $('#r-reason', m.el).value;
    if (!reason) { const e = $('#r-err', m.el); e.textContent = 'Choisissez un motif.'; e.hidden = false; return; }
    try {
      await api('/api/reports', { method: 'POST', body: { target_user_id: targetId, reason, details: $('#r-details', m.el).value, request_id: requestId || null } });
      m.close(); toast('Signalement envoyé. Merci.');
    } catch (e) { const el = $('#r-err', m.el); el.textContent = e.message; el.hidden = false; }
  };
}

/* ======================= CLIENT ======================= */
function empty(icon, title, text) {
  return `<div class="empty"><div class="big">${icon}</div><h3>${esc(title)}</h3><p>${esc(text)}</p></div>`;
}

async function clientRequest() {
  $('#main').innerHTML = '<div id="reqbox"></div><div id="hist" class="stack"></div>';
  let lastKey = null, destPick = null, redo = null;   // destPick : point d'arrivée choisi (recherche ou carte)
  let routeKm = null, routeSeq = 0;      // routeKm : kilomètres par la route (itinéraire), sinon estimation
  tarifLoad().then(() => priceNote());   // tarif officiel du serveur

  function priceNote() {
    const b = $('#pricebox');
    if (!b) return;
    if (!destPick || !state.pos) {
      routeKm = null;
      b.innerHTML = `💰 <b>Prix de la course</b><br><span class="tiny">Choisissez la destination pour voir le prix indicatif. Le prix reste discutable avec le chauffeur.</span>`;
      return;
    }
    const seq = ++routeSeq;
    const show = (km, exact) => {
      routeKm = km;
      b.innerHTML = `💰 Prix indicatif : <b>≈ ${fcfa(tarifTotal(km))}</b> <span class="tiny">(${kmFr(km)} km${exact ? ' par la route' : ', estimé'})</span><br><span class="tiny">Ce prix est une base : il reste discutable avec le chauffeur.</span>`;
    };
    show(Math.round(distKm(state.pos, destPick) * TARIF.route_factor * 10) / 10, false);
    fetchRoute(state.pos, destPick).then((rt) => { if (rt && seq === routeSeq && destPick) show(rt.km, true); });
  }

  function destNote() {
    const n = $('#dnote');
    if (!n) return;
    const km = destPick && state.pos ? distKm(state.pos, destPick) : null;
    n.textContent = destPick
      ? `✅ Destination placée sur la carte${km != null ? ` · environ ${km.toFixed(1).replace('.', ',')} km` : ''}. Le chauffeur verra la distance et l'itinéraire.`
      : 'Astuce : choisissez un lieu proposé ou placez-le sur la carte, le chauffeur verra la distance et l\'itinéraire.';
    priceNote();
  }

  function bindDestination() {
    const inp = $('#dest'), box = $('#dsug');
    if (!inp) return;
    let timer;
    inp.addEventListener('input', () => {
      destPick = null; destNote();
      clearTimeout(timer);
      const q = inp.value.trim();
      if (q.length < 3) { box.hidden = true; return; }
      timer = setTimeout(async () => {
        try {
          let p = state.pos;
          if (!p) {   // les suggestions dépendent de la position : on la demande d'abord (GPS), jamais de recherche sur tout le pays
            try { p = { ...(await getPosition({ timeout: 8000 })), source: 'gps' }; setPos(p); } catch { /* refusé ou introuvable */ }
          }
          if (!p) { box.innerHTML = '<p class="tiny muted">Activez le GPS ou choisissez votre commune pour voir les lieux près de vous.</p>'; box._res = []; box.hidden = false; return; }
          const r = await api(`/api/geocode?q=${encodeURIComponent(q)}&lat=${p.lat}&lng=${p.lng}`);
          if (inp.value.trim() !== q) return;
          box._res = r.results || [];
          box.innerHTML = box._res.map((x, i) => `<button type="button" class="sug" data-i="${i}">📍 ${esc(x.label)}${x.km != null ? ` <span class="tiny muted">· ${fmtDist(x.km)}</span>` : ''}</button>`).join('');
          box.hidden = !box._res.length;
        } catch { /* la saisie libre reste possible */ }
      }, 600);
    });
    box.addEventListener('click', (e) => {
      const b = e.target.closest('[data-i]');
      if (!b) return;
      const x = box._res[Number(b.dataset.i)];
      inp.value = x.label.slice(0, 120); destPick = { lat: x.lat, lng: x.lng }; box.hidden = true; destNote();
    });
    $('#btn-pick').onclick = pickOnMap;
    destNote();
  }

  function pickOnMap() {
    if (!window.L) { toast('La carte est indisponible pour le moment. Tapez le nom du lieu.', 'bad'); return; }
    const start = destPick || state.pos || { lat: 7.54, lng: -5.55 };   // sans position : centre de la Côte d'Ivoire
    const m = modal(`<h2>Choisir la destination</h2><p class="muted tiny">Touchez la carte à l'endroit où vous allez, puis confirmez.</p>
      <div id="pickmap" class="map" style="height:52vh"></div>
      <div class="row"><button class="btn btn-ghost grow" id="pk-cancel">Annuler</button><button class="btn grow" id="pk-ok" disabled>Confirmer ce lieu</button></div>`);
    const map = L.map('pickmap').setView([start.lat, start.lng], destPick ? 16 : (state.pos ? 14 : 7));
    addBase(map);
    setTimeout(() => map.invalidateSize(), 200);
    let mk = null, pick = destPick;
    const put = (ll) => { pick = { lat: ll.lat, lng: ll.lng }; if (mk) mk.setLatLng(ll); else mk = L.marker(ll, { icon: pinIcon('🏁') }).addTo(map); $('#pk-ok', m.el).disabled = false; };
    if (destPick) put(destPick);
    if (state.pos) L.marker([state.pos.lat, state.pos.lng], { icon: pinIcon('🙋'), interactive: false }).addTo(map);
    map.on('click', (e) => put(e.latlng));
    const done = () => { try { map.remove(); } catch { /* rien */ } m.close(); };
    $('#pk-cancel', m.el).onclick = done;
    $('#pk-ok', m.el).onclick = () => {
      destPick = pick; done();
      const inp = $('#dest');
      if (inp && inp.value.trim().length < 2) inp.value = 'Lieu choisi sur la carte';
      const box = $('#dsug'); if (box) box.hidden = true;
      destNote();
    };
  }

  function freshGps() { return state.pos && state.pos.source === 'gps' && Date.now() - (state.pos.at || 0) < 60000; }

  function formHTML() {
    return `<section class="card stack">
      <h2>Demander un chauffeur</h2>
      <p class="muted">Votre position est détectée automatiquement. Indiquez seulement où vous allez.</p>
      <div class="posline" id="posline">${freshGps() ? posLineHTML() : '<span class="chip">📡 Détection de votre position…</span>'}</div>
      <button type="button" class="link" id="btn-redetect" style="justify-self:start">↻ Actualiser ma position</button>
      <form id="reqform" class="form" style="margin-top:0">
        <label>Où allez-vous ?<input name="dest" id="dest" required maxlength="120" autocomplete="off" placeholder="Ex. Marché de Cocody"></label>
        <div class="sugs" id="dsug" hidden></div>
        <button type="button" class="btn btn-ghost btn-sm" id="btn-pick" style="justify-self:start">📍 Choisir la destination sur la carte</button>
        <p class="tiny muted" id="dnote"></p>
        <div class="banner" id="pricebox"></div>
        <label>Quel véhicule ?<select name="vtype" id="vtype"><option value="any">Peu importe (le plus proche)</option>${Object.entries(VEHICLES).map(([k, v]) => `<option value="${k}"${state.wantType === k ? ' selected' : ''}>${v.icon} ${esc(v.label)}</option>`).join('')}</select></label>
        <p class="tiny muted" id="vhint"></p>
        <p class="banner bad" id="req-err" role="alert" hidden></p>
        <button class="btn btn-block" type="submit">🛵 Demander un chauffeur</button>
      </form></section>`;
  }

  async function detectPosition() {
    const line = $('#posline');
    if (!line) return;
    line.innerHTML = '<span class="chip">📡 Détection de votre position…</span>';
    try { setPos({ ...(await getPosition()), source: 'gps' }); }
    catch (e) {
      const l = $('#posline');
      if (l) l.innerHTML = `<span class="chip bad">⚠ Position introuvable</span><p class="tiny muted">${esc(e.message)}</p>`;
    }
  }

  function driverBlock(d, rid) {
    return `<div class="card flat">
      <div class="row"><div class="avatar" aria-hidden="true">🏍️</div><div class="grow"><h3>${esc(d.name)}</h3><p class="muted">${esc(d.moto_model || veh(d.vehicle_type).label)} · ${esc(d.plate)}</p>${d.rating_avg != null ? `<p class="tiny muted">${starsText(d.rating_avg, d.rating_count)}</p>` : ''}</div></div>
      <div class="row" style="margin-top:10px"><button class="btn btn-sm grow" data-call="${rid}">${ic('phone')} Appeler le chauffeur</button><button class="btn btn-ghost btn-sm grow" data-quick="${rid}">💬 Message</button></div>
      <p class="tiny muted">🔒 Les numéros de téléphone restent privés : l'appel passe par Sunrise.</p></div>`;
  }

  function payBlockHTML(r) {
    const p = r.payment;
    if (p && p.status === 'accepted') return `<div class="banner ok">✅ Course réglée : ${fcfa(p.amount)}</div>`;
    if (p && p.status === 'pending' && !p.mine) return `<div class="banner warn">💰 ${esc(r.driver.name)} propose ${fcfa(p.amount)} pour cette course.</div><button class="btn btn-ok btn-block" data-pay="${r.id}">Voir et valider</button>`;
    if (p && p.status === 'pending') return `<div class="banner warn">⏳ Proposition de ${fcfa(p.amount)} envoyée. En attente du chauffeur.</div><button class="btn btn-ghost btn-sm" data-pay="${r.id}">Voir la proposition</button>`;
    return `<button class="btn btn-block" data-pay="${r.id}">💰 Régler avec mon solde</button>`;
  }

  function paint(r) {
    const box = $('#reqbox');
    const key = r ? `${r.id}:${r.status}:${r.queued_behind || 0}:${r.payment ? r.payment.status + r.payment.amount + (r.payment.mine ? 'm' : 'o') : ''}` : 'none';
    if (key === lastKey) {
      const a = $('#age'); if (a && r) a.textContent = ago(r.age_min);
      if (r && r.status === 'accepted' && r.driver) updateClientMap(r, false);  // la moto avance : on met la carte à jour
      return;
    }
    lastKey = key;
    destroyMap();
    if (!r) {
      box.innerHTML = formHTML();
      destPick = null;
      $('#reqform').onsubmit = submit;
      $('#btn-redetect').onclick = detectPosition;
      bindDestination();
      if (redo) {   // demande annulée à l'instant : on réaffiche la même destination, un seul geste pour renvoyer
        $('#dest').value = redo.dest; destPick = redo.pick; $('#vtype').value = redo.vtype; destNote(); redo = null;
      }
      if (!freshGps()) detectPosition();
      return;
    }
    const wantedLabel = r.vehicle_type && r.vehicle_type !== 'any' ? `${veh(r.vehicle_type).icon} ${esc(veh(r.vehicle_type).label)}` : 'Peu importe';
    const where = `<dl class="kv"><dt>Véhicule</dt><dd>${wantedLabel}</dd><dt>Départ</dt><dd>${esc(r.pickup_text || 'Ma position (GPS)')}</dd><dt>Destination</dt><dd>${esc(r.destination_text || '—')}</dd>${r.est_price ? `<dt>Prix indicatif</dt><dd>≈ ${fcfa(r.est_price)} <span class="tiny muted">(discutable avec le chauffeur)</span></dd>` : ''}${r.note ? `<dt>Précision</dt><dd>${esc(r.note)}</dd>` : ''}</dl>`;
    if (r.status === 'open') {
      box.innerHTML = `<section class="card stack"><h2><span class="pulse"></span>Recherche d'un chauffeur…</h2>
        <p class="muted">Demande envoyée <span id="age">${esc(ago(r.age_min))}</span>. Elle expire au bout de 30 minutes.</p>${where}
        <button class="btn btn-ghost btn-block" id="btn-cancel">Annuler la demande</button></section>`;
    } else if (r.status === 'accepted' && r.driver) {
      box.innerHTML = `<section class="card stack job"><h2>${r.queued_behind ? '✅ Un chauffeur a accepté' : '✅ Un chauffeur arrive !'}</h2>
        ${r.queued_behind ? `<div class="banner warn">Votre chauffeur termine d'abord ${r.queued_behind > 1 ? r.queued_behind + ' courses' : 'une course'}, puis viendra vous chercher. Vous pouvez suivre sa position.</div>` : ''}
        <div id="cmap" class="map" aria-label="Carte : votre position et le chauffeur"></div>
        <p id="ceta" class="muted">Recherche du chauffeur sur la carte…</p>${driverBlock(r.driver, r.id)}${where}
        <div class="row"><button class="btn btn-ghost btn-sm grow" id="btn-cancel">Annuler la course</button>
        <button class="btn btn-ghost btn-sm grow" data-report="${r.driver.id}" data-name="${esc(r.driver.name)}">${ic('flag')} Signaler</button></div></section>`;
    } else {
      const label = { completed: ['🎉', 'Course terminée', 'Merci d\'avoir utilisé Sunrise Space.'], cancelled: ['✖️', 'Demande annulée', ''], expired: ['⌛', 'Demande expirée', "Aucun chauffeur n'a pu la prendre. Réessayez."] }[r.status] || ['', '', ''];
      box.innerHTML = `<section class="card stack"><div class="empty"><div class="big">${label[0]}</div><h3>${label[1]}</h3><p>${esc(label[2])}</p></div>
        ${r.status === 'completed' && r.driver ? payBlockHTML(r) : ''}
        ${r.status === 'completed' && r.driver ? ratingHTML(r) : ''}
        ${r.status === 'completed' && r.driver ? `<button class="btn btn-ghost btn-sm" data-report="${r.driver.id}" data-name="${esc(r.driver.name)}">${ic('flag')} Signaler ce chauffeur</button>` : ''}
        <button class="btn btn-block" id="btn-new">Nouvelle demande</button></section>`;
      const nb = $('#btn-new'); if (nb) nb.onclick = () => { lastKey = null; paint(null); };
    }
    if (r.status === 'accepted' && r.driver) initClientMap(r);
    const c = $('#btn-cancel'); if (c) c.onclick = () => {
      if (r.status === 'accepted' && !confirm('Annuler cette course ? Le chauffeur sera prévenu.')) return;
      redo = { dest: r.destination_text || '', pick: r.dest_lat != null ? { lat: r.dest_lat, lng: r.dest_lng } : null, vtype: r.vehicle_type || 'any' };
      act(`/api/requests/${r.id}/cancel`, 'Demande annulée. Vous pouvez en refaire une.');
    };
  }

  async function act(url, msg) {
    try { await api(url, { method: 'POST' }); toast(msg); lastKey = null; load(); loadHist(); }
    catch (e) { toast(e.message, 'bad'); }
  }

  async function submit(ev) {
    ev.preventDefault();
    const f = ev.target, err = $('#req-err'), btn = f.querySelector('button[type=submit]');
    err.hidden = true;
    const dest = f.dest.value.trim();
    if (dest.length < 2) { err.textContent = 'Indiquez votre destination.'; err.hidden = false; return; }
    const label = btn.textContent;
    btn.disabled = true; btn.textContent = '📡 Détection de votre position…';
    try {
      let p = freshGps() ? state.pos : null;
      if (!p) { p = { ...(await getPosition()), source: 'gps' }; setPos(p); }
      if (p.accuracy > 150 && !confirm(`Votre position est approximative (±${p.accuracy} m). Le chauffeur risque de ne pas vous trouver. Envoyer quand même ?`)) {
        throw new Error("Demande non envoyée. Sortez à l'air libre, touchez « Actualiser ma position », puis réessayez.");
      }
      await api('/api/requests', { method: 'POST', body: { lat: p.lat, lng: p.lng, accuracy: p.accuracy, pickup_text: '', destination_text: dest, note: '', vehicle_type: f.vtype.value, ...(destPick ? { dest_lat: destPick.lat, dest_lng: destPick.lng, ...(routeKm != null ? { route_km: routeKm } : {}) } : {}) } });
      state.wantType = f.vtype.value === 'any' ? '' : f.vtype.value;
      toast('Demande envoyée !'); lastKey = null; load();
    } catch (e) { err.textContent = e.message; err.hidden = false; }
    finally { btn.disabled = false; btn.textContent = label; }
  }

  async function load() {
    try {
      const r = (await api('/api/requests/current')).request;
      paint(r);
      if (r && (r.status === 'open' || r.status === 'accepted')) startClientTracking(r.id); else stopClientTracking();
    } catch (e) { if (e.status !== 401) toast(e.message, 'bad'); }
  }

  const STATUS = { open: ['En recherche', 'sun'], accepted: ['En cours', 'ok'], completed: ['Terminée', 'ok'], cancelled: ['Annulée', ''], expired: ['Expirée', ''] };
  async function loadHist() {
    try {
      const { requests } = await api('/api/requests/history');
      $('#hist').innerHTML = requests.length ? `<h2>Mes dernières demandes</h2>` + requests.slice(0, 6).map((r) => `
        <div class="card flat"><div class="row"><b class="grow">${esc(r.destination_text || 'Course')}</b><span class="chip ${STATUS[r.status][1]}">${STATUS[r.status][0]}</span></div>
        ${r.driver ? `<p class="tiny muted">Chauffeur : ${esc(r.driver.name)} · ${esc(r.driver.plate)}</p>` : ''}
        ${r.status === 'completed' && r.driver ? (r.payment && r.payment.status === 'accepted' ? `<span class="chip ok">✅ Réglée ${fcfa(r.payment.amount)}</span>` : `<button class="btn btn-ghost btn-sm" data-pay="${r.id}">💰 ${r.payment ? 'Paiement en attente' : 'Régler avec mon solde'}</button>`) : ''}</div>`).join('') : '';
    } catch { /* l'historique est secondaire */ }
  }

  $('#reqbox').addEventListener('click', async (e) => {
    const st = e.target.closest('[data-stars]');
    if (st) {
      try { await api(`/api/requests/${st.dataset.rid}/rate`, { method: 'POST', body: { stars: Number(st.dataset.stars) } }); toast('Merci pour votre note ⭐'); lastKey = null; load(); }
      catch (err) { toast(err.message, 'bad'); }
      return;
    }
    const pb = e.target.closest('[data-pay]');
    if (pb) { payModal(Number(pb.dataset.pay), () => { lastKey = null; load(); loadHist(); }); return; }
    const b = e.target.closest('[data-report]'); if (b) openReport(Number(b.dataset.report), b.dataset.name, null);
  });
  $('#hist').addEventListener('click', (e) => {
    const pb = e.target.closest('[data-pay]');
    if (pb) payModal(Number(pb.dataset.pay), () => { lastKey = null; load(); loadHist(); });
  });
  await load(); loadHist();
  every(5000, load);
  every(30000, loadHist);
}

/* ======================= CHAUFFEUR ======================= */
let wakeLock = null;
async function keepAwake() {
  try {
    if (!('wakeLock' in navigator) || wakeLock) return;
    wakeLock = await navigator.wakeLock.request('screen');
    wakeLock.addEventListener('release', () => { wakeLock = null; });
  } catch { wakeLock = null; }
}
function releaseWake() { try { if (wakeLock) wakeLock.release(); } catch { /* rien */ } wakeLock = null; }
document.addEventListener('visibilitychange', () => { if (!document.hidden && state.locTimer) keepAwake(); });

function stopLocSharing() {
  if (state.locTimer) { try { navigator.geolocation.clearWatch(state.locTimer.id); } catch { /* rien */ } }
  state.locTimer = null; state.locOk = null; state.locAcc = null; state.locLast = 0; state.locWeak = false; state.locDenied = false; state.lastFix = null;
  releaseWake();
}

function refreshBadge() { const b = $('#locbadge'); if (b) b.innerHTML = locBadge(); }

async function onDriverFix(p) {
  const acc = Math.round(p.coords.accuracy || 0);
  state.locAcc = acc; state.locDenied = false;
  if (acc > 150) { state.locWeak = true; refreshBadge(); return; }   // trop imprécis : on ne l'envoie pas
  state.locWeak = false;
  state.lastFix = { lat: p.coords.latitude, lng: p.coords.longitude };
  updateMaps();
  const t = Date.now();
  if (t - (state.locLast || 0) < 8000) { refreshBadge(); return; }  // un envoi toutes les ~8 s
  state.locLast = t;
  try {
    await api('/api/driver/location', { method: 'POST', body: { lat: p.coords.latitude, lng: p.coords.longitude, accuracy: acc } });
    state.locOk = true;
  } catch { state.locOk = false; }
  refreshBadge();
}

function onDriverErr(e) { state.locOk = false; state.locDenied = e.code === 1; refreshBadge(); }

function startLocSharing() {
  stopLocSharing();
  if (!navigator.geolocation) { state.locOk = false; return; }
  const id = navigator.geolocation.watchPosition(onDriverFix, onDriverErr, { enableHighAccuracy: true, maximumAge: 0, timeout: 30000 });
  state.locTimer = { id };
  keepAwake();
}

function locBadge() {
  if (state.locDenied) return '<span class="chip bad">⚠ Localisation refusée</span>';
  if (state.locWeak) return `<span class="chip warn">📡 Signal GPS faible (±${state.locAcc} m) : position non envoyée</span>`;
  if (state.locOk === false) return '<span class="chip bad">⚠ Position non partagée</span>';
  if (state.locOk) return `<span class="chip ok">📡 Position partagée${state.locAcc != null ? ` · ±${state.locAcc} m` : ''}</span>`;
  return '<span class="chip">📡 Localisation…</span>';
}

/* ---------- Cartes du chauffeur : client + itinéraire ---------- */
const OSRM_URL = 'https://router.project-osrm.org/route/v1/driving';
const jobMap = { job: null, cm: null, dm: null, dst: null, trip: null, tripLine: null, phase: 'pickup', line: null, lastFrom: null, lastAt: 0, busy: false, fitted: false };
const reqMap = { dm: null };
const cliMap = { req: null, cm: null, dm: null, line: null, lastFrom: null, lastAt: 0, busy: false, fitted: false };

/* Plein écran du GPS chauffeur : s'active tout seul quand une course devient « en cours », avec un bouton pour en sortir. */
let jobFull = false, fsJobId = null;
function setJobFull(on) {
  jobFull = !!on;
  const w = $('#jobwrap');
  if (w) w.classList.toggle('full', jobFull);
  document.body.classList.toggle('fs-lock', jobFull && !!w);
  const b = $('#btn-fs'); if (b) b.textContent = jobFull ? '✕ Quitter le plein écran' : '⛶ Plein écran';
  if (state.map) { setTimeout(() => { try { state.map.invalidateSize(); } catch { /* rien */ } }, 120); }
}
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && jobFull) setJobFull(false); });

function destroyMap() {
  document.body.classList.remove('fs-lock');
  if (state.map) { try { state.map.remove(); } catch { /* rien */ } }
  state.map = null; state.layers = null; state.meMarker = null; state.accCircle = null;
  Object.assign(jobMap, { job: null, cm: null, dm: null, dst: null, trip: null, tripLine: null, phase: 'pickup', line: null, lastFrom: null, lastAt: 0, busy: false, fitted: false });
  reqMap.dm = null;
  Object.assign(cliMap, { req: null, cm: null, dm: null, line: null, lastFrom: null, lastAt: 0, busy: false, fitted: false });
}

function distKm(a, b) {
  const r = Math.PI / 180, dLat = (b.lat - a.lat) * r, dLng = (b.lng - a.lng) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLng / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
}

const pinIcon = (emoji) => L.divIcon({ className: 'pin', html: emoji, iconSize: [34, 34], iconAnchor: [17, 17] });
const appleLink = (lat, lng) => `https://maps.apple.com/?daddr=${lat},${lng}&dirflg=d`;
const myPos = () => state.lastFix || (state.driver && state.driver.lat != null ? { lat: state.driver.lat, lng: state.driver.lng } : null);

async function fetchRoute(a, b) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 8000);
  try {
    const res = await fetch(`${OSRM_URL}/${a.lng},${a.lat};${b.lng},${b.lat}?overview=full&geometries=geojson`, { signal: ctl.signal });
    if (!res.ok) return null;
    const data = await res.json();
    const rt = data.routes && data.routes[0];
    if (!rt) return null;
    return { coords: rt.geometry.coordinates.map(([lng, lat]) => [lat, lng]), km: Math.round(rt.distance / 100) / 10, min: Math.max(1, Math.round(rt.duration / 60)) };
  } catch { return null; } finally { clearTimeout(timer); }
}

function setEta(html) { ['#jobeta', '#jobeta-fs'].forEach((s) => { const el = $(s); if (el) el.innerHTML = html; }); }

function newMap(elId) {
  const map = L.map(elId, { zoomControl: true });
  addBase(map);
  state.map = map;
  state.layers = L.layerGroup().addTo(map);
  setTimeout(() => map.invalidateSize(), 150);
  return map;
}

const hasDest = (job) => job && job.dest_lat != null && job.dest_lng != null;
const kmFr = (km) => km.toFixed(1).replace('.', ',');

/* Cible actuelle de la navigation : le client (étape 1) ou la destination (étape 2). */
function jobTarget() {
  const job = jobMap.job;
  if (hasDest(job) && jobMap.phase === 'dest') return { lat: job.dest_lat, lng: job.dest_lng, dest: true };
  return { lat: job.lat, lng: job.lng, dest: false };
}

function updateNavLinks() {
  const job = jobMap.job;
  if (!job) return;
  const t = jobTarget();
  const nt = $('#navtarget');
  $$('#lnk-apple, [data-nav="apple"]').forEach((a) => { a.href = appleLink(t.lat, t.lng); });
  $$('#lnk-google, [data-nav="google"]').forEach((a) => { a.href = mapsLink(t.lat, t.lng); });
  if (nt) nt.textContent = t.dest ? '🏁 Navigation vers : la destination' : '🙋 Navigation vers : le client';
  $$('#phaseseg [data-ph], #jobwrap [data-ph]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.ph === (t.dest ? 'dest' : 'pickup'))));
}

function setPhase(ph) {
  const job = jobMap.job;
  if (!job) return;
  jobMap.phase = hasDest(job) && ph === 'dest' ? 'dest' : 'pickup';
  try { localStorage.setItem('ss_phase_' + job.id, jobMap.phase); } catch { /* rien */ }
  jobMap.fitted = false; jobMap.lastFrom = null;
  updateNavLinks();
  refreshJobRoute(true);
}

function showTrip() {
  const el = $('#jobtrip'), job = jobMap.job;
  if (!el || !hasDest(job)) return;
  const tr = jobMap.trip;
  el.innerHTML = tr
    ? `🏁 Trajet du client : <b>${kmFr(tr.km)} km</b> · environ <b>${tr.min} min</b> par la route`
    : job.trip_km != null ? `🏁 Trajet du client : environ <b>${kmFr(job.trip_km)} km</b> <span class="tiny">(à vol d'oiseau)</span>` : '';
}

function initJobMap(job) {
  const el = $('#jobmap');
  if (!el) return;
  jobMap.job = job;
  let ph = 'pickup';
  try { ph = localStorage.getItem('ss_phase_' + job.id) || 'pickup'; } catch { /* rien */ }
  jobMap.phase = hasDest(job) && ph === 'dest' ? 'dest' : 'pickup';
  updateNavLinks();
  showTrip();
  if (!window.L) {
    el.innerHTML = '<div class="map-fallback">Carte indisponible. Utilisez les boutons Plans ou Google Maps.</div>';
    refreshJobRoute(true);
    return;
  }
  const map = newMap('jobmap').setView([job.lat, job.lng], 15);
  jobMap.cm = L.marker([job.lat, job.lng], { icon: pinIcon('🙋'), zIndexOffset: 900 }).bindPopup(`Client : ${esc(job.client_name)}`).addTo(map);
  if (hasDest(job)) {
    jobMap.dst = L.marker([job.dest_lat, job.dest_lng], { icon: pinIcon('🏁'), zIndexOffset: 800 }).bindPopup(`Destination : ${esc(job.destination_text || '')}`).addTo(map);
    fetchRoute({ lat: job.lat, lng: job.lng }, { lat: job.dest_lat, lng: job.dest_lng }).then((r) => {   // trajet du client (une seule fois)
      if (state.map !== map || !r) return;
      jobMap.trip = r; showTrip();
      jobMap.tripLine = L.polyline(r.coords, { color: '#1E6CFF', weight: 4, opacity: 0.55, dashArray: '2 8' }).addTo(map);
    });
  }
  refreshJobRoute(true);
}

async function refreshJobRoute(force) {
  const job = jobMap.job, map = state.map;
  if (!job) return;
  const me = myPos();
  if (!window.L || !map) {   // sans carte : distance à vol d'oiseau vers la cible
    if (me) { const t = jobTarget(); setEta(`${t.dest ? '🏁 Vers la destination' : '🛵 Vers le client'} : <b>${fmtDist(distKm(me, t))}</b> à vol d'oiseau`); }
    return;
  }
  if (!me) { setEta('En attente de votre position GPS…'); return; }
  const tgt = jobTarget();
  if (jobMap.dm) jobMap.dm.setLatLng([me.lat, me.lng]);
  else jobMap.dm = L.marker([me.lat, me.lng], { icon: pinIcon(veh(state.driver && state.driver.vehicle_type).icon), zIndexOffset: 1000 }).addTo(map);
  if (distKm(me, tgt) * 1000 < 30) {  // déjà sur place : pas de ligne à tracer
    if (jobMap.line) { map.removeLayer(jobMap.line); jobMap.line = null; }
    setEta(tgt.dest ? '🏁 Vous êtes <b>arrivé à la destination</b>' : '📍 Vous êtes <b>au point de rendez-vous</b>');
    return;
  }
  const moved = jobMap.lastFrom ? distKm(jobMap.lastFrom, me) * 1000 : Infinity;
  if (!force && moved < 80 && Date.now() - jobMap.lastAt < 45000) return;
  if (jobMap.busy) return;
  jobMap.busy = true; jobMap.lastFrom = me; jobMap.lastAt = Date.now();
  const route = await fetchRoute(me, tgt);
  jobMap.busy = false;
  if (state.map !== map) return;  // la carte a été remplacée entre-temps
  if (jobTarget().dest !== tgt.dest) return refreshJobRoute(true);   // le chauffeur a changé d'étape pendant le calcul
  if (jobMap.line) map.removeLayer(jobMap.line);
  const pts = route ? route.coords : [[me.lat, me.lng], [tgt.lat, tgt.lng]];
  jobMap.line = L.polyline(pts, { color: tgt.dest ? '#1E9E5A' : '#FF7A1A', weight: 5, opacity: 0.9, dashArray: route ? null : '8 8' }).addTo(map);
  if (!jobMap.fitted) { jobMap.fitted = true; map.fitBounds(L.latLngBounds(pts).pad(0.2), { maxZoom: 17 }); }
  const what = tgt.dest ? '🏁 Vers la destination' : '🛵 Vers le client';
  setEta(route
    ? `${what} : environ <b>${route.min} min</b> · ${kmFr(route.km)} km par la route`
    : `${what} : <b>${fmtDist(distKm(me, tgt))}</b> à vol d'oiseau <span class="tiny">(itinéraire routier indisponible, utilisez Plans ou Google Maps)</span>`);
}

function initReqMap(requests) {
  const el = $('#reqmap');
  if (!el) return;
  if (!window.L) { el.innerHTML = '<div class="map-fallback">Carte indisponible. Utilisez la liste ci-dessous.</div>'; return; }
  const map = newMap('reqmap');
  const pts = [];
  requests.forEach((r) => {
    L.marker([r.lat, r.lng], { icon: pinIcon('🙋') }).bindPopup(`<b>${esc(r.client_name)}</b><br>${fmtDist(r.distance_km)}`).addTo(state.layers);
    pts.push([r.lat, r.lng]);
  });
  const me = myPos();
  if (me) { reqMap.dm = L.marker([me.lat, me.lng], { icon: pinIcon(veh(state.driver && state.driver.vehicle_type).icon), zIndexOffset: 1000 }).addTo(map); pts.push([me.lat, me.lng]); }
  map.fitBounds(L.latLngBounds(pts).pad(0.25), { maxZoom: 16 });
}

function stopClientTracking() {
  if (state.cliWatch) { try { navigator.geolocation.clearWatch(state.cliWatch.id); } catch { /* rien */ } }
  state.cliWatch = null;
}

/* Tant que la demande est ouverte ou acceptée, la position du client est envoyée automatiquement. */
function startClientTracking(rid) {
  if (state.cliWatch && state.cliWatch.rid === rid) return;
  stopClientTracking();
  if (!navigator.geolocation) return;
  const w = { rid, last: null, at: 0, id: null };
  w.id = navigator.geolocation.watchPosition(async (p) => {
    if (p.coords.accuracy > 150) return;
    const cur = { lat: p.coords.latitude, lng: p.coords.longitude };
    const now = Date.now();
    if (now - w.at < 8000) return;
    if (w.last && distKm(w.last, cur) * 1000 < 25) return;
    w.at = now; w.last = cur;
    try { await api(`/api/requests/${rid}/location`, { method: 'POST', body: cur }); } catch { /* on réessaiera au prochain point */ }
  }, () => { /* refus : la position initiale reste valable */ }, { enableHighAccuracy: true, maximumAge: 0, timeout: 30000 });
  state.cliWatch = w;
}

function setCEta(html) { const el = $('#ceta'); if (el) el.innerHTML = html; }

/* Côté client : voir la moto arriver (position du chauffeur, trajet et temps estimé). */
function initClientMap(r) {
  const el = $('#cmap');
  if (!el) return;
  if (!window.L) {
    el.innerHTML = '<div class="map-fallback">Carte indisponible. Appelez le chauffeur pour vous coordonner.</div>';
    updateClientMap(r, true);
    return;
  }
  const map = newMap('cmap').setView([r.lat, r.lng], 15);
  cliMap.cm = L.marker([r.lat, r.lng], { icon: pinIcon('🙋'), zIndexOffset: 900 }).bindPopup('Vous êtes ici').addTo(map);
  updateClientMap(r, true);
}

async function updateClientMap(r, force) {
  cliMap.req = r;
  const d = r.driver;
  if (!d || d.lat == null) { setCEta('En attente de la position du chauffeur…'); return; }
  const me = { lat: d.lat, lng: d.lng }, dest = { lat: r.lat, lng: r.lng };
  const map = state.map;
  if (cliMap.cm) cliMap.cm.setLatLng([dest.lat, dest.lng]);  // le client a pu bouger
  if (!window.L || !map) { setCEta(`Le chauffeur est à <b>${fmtDist(distKm(me, dest))}</b> (à vol d'oiseau)`); return; }
  if (cliMap.dm) cliMap.dm.setLatLng([me.lat, me.lng]);
  else cliMap.dm = L.marker([me.lat, me.lng], { icon: pinIcon(veh(d.vehicle_type).icon), zIndexOffset: 1000 }).addTo(map);
  if (distKm(me, dest) * 1000 < 30) {  // le chauffeur est là : pas de ligne à tracer
    if (cliMap.line) { map.removeLayer(cliMap.line); cliMap.line = null; }
    setCEta(`${veh(d.vehicle_type).icon} Le chauffeur est <b>tout près</b> de vous`);
    return;
  }
  const moved = cliMap.lastFrom ? distKm(cliMap.lastFrom, me) * 1000 : Infinity;
  if (!force && moved < 80 && Date.now() - cliMap.lastAt < 45000) return;
  if (cliMap.busy) return;
  cliMap.busy = true; cliMap.lastFrom = me; cliMap.lastAt = Date.now();
  const route = await fetchRoute(me, dest);
  cliMap.busy = false;
  if (state.map !== map) return;
  if (cliMap.line) map.removeLayer(cliMap.line);
  const pts = route ? route.coords : [[me.lat, me.lng], [dest.lat, dest.lng]];
  cliMap.line = L.polyline(pts, { color: '#FF7A1A', weight: 5, opacity: 0.9, dashArray: route ? null : '8 8' }).addTo(map);
  if (!cliMap.fitted) { cliMap.fitted = true; map.fitBounds(L.latLngBounds(pts).pad(0.2), { maxZoom: 17 }); }
  setCEta(route
    ? `${veh(d.vehicle_type).icon} Arrivée dans environ <b>${route.min} min</b> · à ${route.km.toFixed(1).replace('.', ',')} km`
    : `Le chauffeur est à <b>${fmtDist(distKm(me, dest))}</b> (à vol d'oiseau)`);
}

function updateMaps() {
  const me = myPos();
  if (reqMap.dm && me) reqMap.dm.setLatLng([me.lat, me.lng]);
  if (jobMap.job) refreshJobRoute(false);
}

async function driverHistory() {
  $('#main').innerHTML = '<div class="stack"><div class="empty"><p>Chargement…</p></div></div>';
  let data;
  try { data = await api('/api/driver/history'); } catch (e) { if (e.status !== 401) toast(e.message, 'bad'); return; }
  const { rides, stats } = data;
  const ST = { accepted: ['En cours', 'sun'], completed: ['Terminée', 'ok'], cancelled: ['Annulée', ''] };
  const when = (r) => { const t = r.closed_at || r.accepted_at || r.created_at || ''; return t ? `${t.slice(8, 10)}/${t.slice(5, 7)}/${t.slice(0, 4)} à ${t.slice(11, 16)}` : ''; };
  const box = (n, l) => `<div class="card flat" style="text-align:center"><b style="font-size:1.4rem">${n}</b><p class="tiny muted">${l}</p></div>`;
  $('#main').innerHTML = `<div class="stack"><div class="section-head"><h2>Mon historique</h2></div>
    <div class="row">${box(stats.today, 'Aujourd\'hui')}${box(stats.week, '7 jours')}${box(stats.completed, 'Terminées')}</div>
    ${rides.length ? '<div class="list">' + rides.map((r) => `<article class="card item">
      <h3>${esc(r.client_name)} <span class="chip ${ST[r.status][1]}">${ST[r.status][0]}</span>${r.rating ? `<span class="chip sun">${'★'.repeat(r.rating)}</span>` : ''}</h3>
      <dl class="kv"><dt>Départ</dt><dd>${esc(r.pickup_text || 'Position du client')}</dd><dt>Destination</dt><dd>${esc(r.destination_text || '—')}</dd>${r.trip_km != null ? `<dt>Trajet</dt><dd>≈ ${kmFr(r.trip_km)} km</dd>` : ''}${r.est_price ? `<dt>Prix indicatif</dt><dd>≈ ${fcfa(r.est_price)}</dd>` : ''}</dl>
      <p class="tiny muted">${esc(when(r))}</p>
      ${r.status === 'completed' ? (r.payment && r.payment.status === 'accepted' ? `<span class="chip ok">✅ Réglée ${fcfa(r.payment.amount)}</span>` : `<button class="btn btn-ghost btn-sm" data-pay="${r.id}">💰 ${r.payment ? (r.payment.mine ? 'Proposition envoyée' : 'Paiement à valider') : 'Demander le paiement'}</button>`) : ''}</article>`).join('') + '</div>' : empty('🧾', 'Aucune course pour le moment', 'Vos courses acceptées apparaîtront ici.')}</div>`;
  $('#main').onclick = (e) => {
    const pb = e.target.closest('[data-pay]');
    if (pb) payModal(Number(pb.dataset.pay), driverHistory);
  };
}

async function driverHome() {
  $('#main').innerHTML = '<div id="dhome" class="stack"><div class="empty"><p>Chargement…</p></div></div>';
  tarifLoad();
  let sig = null, last = null, seen = null;

  async function load(force) {
    try { last = await api('/api/driver/dashboard'); } catch (e) { if (e.status !== 401) toast(e.message, 'bad'); return; }
    state.driver = last.driver;
    const a = last.driver.availability;
    const ids = last.requests.map((r) => r.id);
    if (seen && (a === 'available' || last.chain.can) && ids.some((id) => !seen.has(id))) startAlarm();   // nouvelle demande : sirène
    if ((a !== 'available' && !last.chain.can) || !ids.length) stopAlarm();
    seen = new Set(ids);
    if ((a === 'available' || a === 'busy') && !state.locTimer) startLocSharing();
    if (a === 'unavailable' && state.locTimer) stopLocSharing();
    const s = JSON.stringify([a, last.driver.approval, last.job && last.job.id, last.queue.map((r) => r.id), last.requests.map((r) => r.id)]);
    if (force || s !== sig) { sig = s; paint(last); }
    else {  // même contenu : on met à jour distance et ancienneté sans redessiner (la carte reste en place)
      last.requests.forEach((r) => {
        const c = $('#rq-d-' + r.id); if (c) c.textContent = fmtDist(r.distance_km);
        const t = $('#rq-a-' + r.id); if (t) t.textContent = 'Demandé ' + ago(r.age_min);
      });
    }
    if (last.job && jobMap.job && jobMap.job.id === last.job.id) {  // le client a pu bouger
      jobMap.job.lat = last.job.lat; jobMap.job.lng = last.job.lng;
      if (jobMap.cm) jobMap.cm.setLatLng([last.job.lat, last.job.lng]);
      updateNavLinks();
    }
    updateMaps();
  }

  function paint({ driver: d, job, requests, queue, chain }) {
    let banner = '';
    if (d.approval === 'pending') banner = '<div class="banner warn"><b>Profil en cours de vérification.</b> L\'équipe Sunrise Space contrôle votre plaque et votre permis. Vous pourrez passer « Disponible » dès la validation.</div>';
    if (d.approval === 'rejected') banner = `<div class="banner bad"><b>Profil refusé.</b> ${esc(d.approval_note || 'Contactez le support Sunrise Space.')}</div>`;
    const canToggle = d.approval === 'approved' && d.availability !== 'busy';
    const label = { available: 'Disponible', busy: 'Course en cours', unavailable: 'Indisponible' }[d.availability];
    const hint = { available: 'Vous recevez les demandes des clients proches, même application fermée, 24 h/24, tant que vous êtes connecté. Coupez l\'interrupteur pour ne plus en recevoir.', busy: 'Vous restez en ligne : vous pouvez accepter des demandes proches de la destination de votre client.', unavailable: 'Vous ne recevez aucune demande.' }[d.availability];
    if (d.approval === 'approved' && d.availability !== 'unavailable' && PUSH_OK && Notification.permission !== 'granted') banner += '<div class="banner warn"><b>Activez les notifications</b> pour recevoir les demandes même application fermée (onglet Compte).</div>';
    let html = `${banner}<section class="card statuscard ${d.availability}">
      <div class="grow"><p class="tiny muted">Mon statut</p><h2>${label}</h2><p class="muted tiny">${hint}</p><p style="margin-top:6px" id="locbadge">${d.availability === 'unavailable' ? '' : locBadge()}</p></div>
      <button class="switch ${d.availability === 'available' ? 'on' : ''}" id="btn-toggle" role="switch" aria-checked="${d.availability === 'available'}" aria-label="Je suis disponible" ${canToggle ? '' : 'disabled'}><span></span></button></section>`;

    if (job && job.id !== fsJobId) { fsJobId = job.id; jobFull = true; }   // nouvelle course en cours : GPS en plein écran
    if (!job) { fsJobId = null; jobFull = false; }
    if (job) {
      html += `<section class="card job stack"><h2>🛵 Course en cours</h2>
        <dl class="kv"><dt>Client</dt><dd>${esc(job.client_name)}</dd><dt>Départ</dt><dd>${esc(job.pickup_text || 'Position GPS du client (voir la carte)')}</dd><dt>Destination</dt><dd>${esc(job.destination_text || '—')}</dd>
        ${job.est_price ? `<dt>Prix indicatif</dt><dd>≈ ${fcfa(job.est_price)} <span class="tiny muted">(discutable)</span></dd>` : ''}${job.note ? `<dt>Précision</dt><dd>${esc(job.note)}</dd>` : ''}${job.distance_km != null ? `<dt>Distance</dt><dd>${fmtDist(job.distance_km)}</dd>` : ''}</dl>
        <div class="row"><button class="btn btn-sm grow" data-call="${job.id}">${ic('phone')} Appeler le client</button><button class="btn btn-ghost btn-sm grow" data-quick="${job.id}">💬 Message</button></div>
        <p class="tiny muted">🔒 Le numéro du client reste privé : l'appel passe par Sunrise.</p>
        ${hasDest(job) ? `<div class="seg" id="phaseseg" role="group" aria-label="Étape de la course"><button type="button" data-ph="pickup" aria-pressed="true">① Rejoindre le client</button><button type="button" data-ph="dest" aria-pressed="false">② Aller à la destination</button></div>` : ''}
        <div id="jobwrap" class="mapwrap${jobFull ? ' full' : ''}">
          <div id="jobmap" class="map" aria-label="Carte : votre position, le client et la destination"></div>
          <div class="fs-top"><p id="jobeta-fs" class="fs-eta">Calcul de l'itinéraire…</p><button type="button" class="fs-btn" id="btn-fs" data-fs="toggle" aria-label="Plein écran">${jobFull ? '✕ Quitter le plein écran' : '⛶ Plein écran'}</button></div>
          <div class="fs-bottom">
            ${(requests.length || queue.length) ? `<button type="button" class="fs-badge" data-fs="off">🙋 ${requests.length ? `${requests.length} demande${requests.length > 1 ? 's' : ''} sur votre trajet` : ''}${requests.length && queue.length ? ' · ' : ''}${queue.length ? `⏳ ${queue.length} en attente` : ''} — voir</button>` : ''}
            ${hasDest(job) ? `<div class="seg" role="group" aria-label="Étape de la course"><button type="button" data-ph="pickup" aria-pressed="true">① Client</button><button type="button" data-ph="dest" aria-pressed="false">② Destination</button></div>` : ''}
            <div class="row"><a class="btn btn-dark btn-sm grow" target="_blank" rel="noopener" data-nav="apple" href="${appleLink(job.lat, job.lng)}">${ic('compass')} Plans</a>
              <a class="btn btn-dark btn-sm grow" target="_blank" rel="noopener" data-nav="google" href="${mapsLink(job.lat, job.lng)}">${ic('compass')} Google Maps</a></div>
            <button class="btn btn-ok btn-block" data-act="complete" data-id="${job.id}">Course terminée</button>
          </div>
        </div>
        <p id="jobeta" class="muted">Calcul de l'itinéraire…</p>
        <p id="jobtrip" class="muted"></p>
        <p id="navtarget" class="tiny muted"></p>
        <div class="row"><a id="lnk-apple" class="btn btn-dark btn-sm grow" target="_blank" rel="noopener" href="${appleLink(job.lat, job.lng)}">${ic('compass')} Plans (Apple)</a>
          <a id="lnk-google" class="btn btn-dark btn-sm grow" target="_blank" rel="noopener" href="${mapsLink(job.lat, job.lng)}">${ic('compass')} Google Maps</a></div>
        ${!hasDest(job) && job.destination_text ? `<div class="row"><a class="btn btn-ghost btn-sm grow" target="_blank" rel="noopener" href="https://maps.apple.com/?daddr=${encodeURIComponent(job.destination_text + ', Côte d\'Ivoire')}&dirflg=d">🏁 Destination : Plans</a>
          <a class="btn btn-ghost btn-sm grow" target="_blank" rel="noopener" href="https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(job.destination_text + ', Côte d\'Ivoire')}">🏁 Destination : Google</a></div>` : ''}
        <button class="btn btn-ok btn-block" data-act="complete" data-id="${job.id}">Course terminée</button>
        <div class="row"><button class="btn btn-ghost btn-sm grow" data-act="release" data-id="${job.id}">Abandonner</button>
        <button class="btn btn-ghost btn-sm grow" data-act="report" data-cid="${job.client_id || ''}" data-name="${esc(job.client_name)}" data-id="${job.id}">${ic('flag')} Signaler le client</button></div></section>`;
      if (queue.length) html += `<div class="section-head"><h2>⏳ Courses en attente (${queue.length})</h2></div><div class="list">` + queue.map((q, i) => `<article class="card item">
          <h3>${i + 1}. ${esc(q.client_name)}</h3>
          <dl class="kv"><dt>Départ</dt><dd>${esc(q.pickup_text || 'Position du client')}</dd><dt>Destination</dt><dd>${esc(q.destination_text || '—')}</dd></dl>
          <div class="row"><button class="btn btn-sm grow" data-call="${q.id}">${ic('phone')} Appeler</button><button class="btn btn-ghost btn-sm grow" data-quick="${q.id}">💬 Message</button><button class="btn btn-ghost btn-sm grow" data-act="release" data-id="${q.id}">Abandonner</button></div></article>`).join('') + '</div>';
      if (chain.can || requests.length) {
        html += `<div class="section-head"><h2>🙋 Demandes sur votre trajet</h2></div><p class="muted tiny">Clients à moins de ${chain.radius_km} km de la destination de votre client actuel. Vous pouvez en garder jusqu'à ${chain.max_queue} en attente.</p>`;
        html += requests.length ? '<div class="list">' + requests.map((r) => `<article class="card item">
          <h3>${esc(r.client_name)} <span class="chip sun">${kmFr(r.chain_km)} km de l'arrivée</span></h3>
          <dl class="kv"><dt>Départ</dt><dd>${esc(r.pickup_text || 'Position du client')}</dd><dt>Destination</dt><dd>${esc(r.destination_text || '—')}</dd></dl>
          <div class="actions"><button class="btn grow" data-act="accept" data-id="${r.id}">${ic('check')} Accepter (après ma course)</button></div></article>`).join('') + '</div>' : '<p class="muted">Aucune demande pour le moment sur votre trajet.</p>';
      } else if (!chain.has_dest) html += '<p class="tiny muted">Cette course n\'a pas de destination précise : pas de demandes en attente possibles.</p>';
    } else if (d.approval === 'approved') {
      html += '<div class="section-head"><h2>Demandes près de vous</h2></div>';
      if (d.availability !== 'available') html += empty('😴', 'Vous êtes indisponible', 'Passez « Disponible » pour recevoir les demandes des clients proches.');
      else if (!requests.length) html += empty('🌅', 'Aucune demande pour le moment', 'Restez disponible : les nouvelles demandes apparaissent ici automatiquement.');
      else html += '<p class="muted tiny">🔒 Le numéro du client n\'est jamais affiché : après acceptation, vous l\'appelez via Sunrise.</p><div id="reqmap" class="map" aria-label="Carte des demandes"></div><div class="list">' + requests.map((r) => `<article class="card item">
          <h3>${esc(r.client_name)} <span class="chip sun" id="rq-d-${r.id}">${fmtDist(r.distance_km)}</span>${r.vehicle_type && r.vehicle_type !== 'any' ? `<span class="chip">Demande : ${veh(r.vehicle_type).icon} ${esc(veh(r.vehicle_type).short)}</span>` : ''}</h3>
          <dl class="kv"><dt>Départ</dt><dd>${esc(r.pickup_text || 'Position du client')}</dd><dt>Destination</dt><dd>${esc(r.destination_text || '—')}</dd>${r.trip_km != null ? `<dt>Trajet</dt><dd>🏁 environ ${kmFr(r.trip_km)} km <span class="tiny muted">(à vol d'oiseau)</span></dd>` : ''}${r.est_price ? `<dt>Prix indicatif</dt><dd>💰 ≈ ${fcfa(r.est_price)} <span class="tiny muted">(discutable)</span></dd>` : ''}${r.note ? `<dt>Précision</dt><dd>${esc(r.note)}</dd>` : ''}</dl>
          <p class="tiny muted" id="rq-a-${r.id}">Demandé ${esc(ago(r.age_min))}</p>
          <div class="actions"><button class="btn grow" data-act="accept" data-id="${r.id}">${ic('check')} Accepter la course</button></div></article>`).join('') + '</div>';
    }
    destroyMap();
    $('#dhome').innerHTML = html;
    if (job) { initJobMap(job); setJobFull(jobFull); }
    else if (d.approval === 'approved' && d.availability === 'available' && requests.length) initReqMap(requests);
  }

  $('#dhome').addEventListener('click', async (e) => {
    const fs = e.target.closest('[data-fs]');
    if (fs) { setJobFull(fs.dataset.fs === 'off' ? false : !jobFull); return; }
    const ph = e.target.closest('#phaseseg [data-ph], #jobwrap [data-ph]');
    if (ph) { setPhase(ph.dataset.ph); return; }
    const t = e.target.closest('#btn-toggle, [data-act]');
    if (!t) return;
    try {
      if (t.id === 'btn-toggle') {
        const want = state.driver.availability === 'available' ? 'unavailable' : 'available';
        if (want === 'available') {
          const p = await getPosition();
          if (p.accuracy > 200) throw new Error(`Signal GPS trop faible (±${p.accuracy} m). Placez-vous à l'extérieur et réessayez.`);
          await api('/api/driver/location', { method: 'POST', body: p });
        }
        const r = await api('/api/driver/status', { method: 'PUT', body: { availability: want } });
        state.driver = r.driver;
        if (want === 'available') startLocSharing(); else stopLocSharing();
        toast(want === 'available' ? 'Vous êtes disponible' : 'Vous êtes indisponible');
        return load(true);
      }
      const { act, id, cid, name } = t.dataset;
      if (act === 'accept') { await api(`/api/requests/${id}/accept`, { method: 'POST' }); toast('Course acceptée'); return load(true); }
      if (act === 'complete') { await api(`/api/requests/${id}/complete`, { method: 'POST' }); toast('Course terminée. Bravo !'); return load(true); }
      if (act === 'release') {
        if (!confirm('Abandonner cette course ? La demande sera rendue aux autres chauffeurs.')) return;
        await api(`/api/requests/${id}/release`, { method: 'POST' }); toast('Course abandonnée'); return load(true);
      }
      if (act === 'report') { const target = Number(cid) || (last.job && last.job.client_id); if (target) openReport(target, name, Number(id)); else toast('Signalement indisponible.', 'bad'); }
    } catch (err) { toast(err.message, 'bad'); load(true); }
  });

  await load(true);
  every(6000, () => load(false));
  state.onPush = () => load(false);   // une notification vient d'arriver : on actualise tout de suite
}

/* ======================= ADMIN ======================= */
function filterTabs(items, current, attr) {
  return `<div class="tabs">${items.map(([v, l]) => `<button data-${attr}="${v}" aria-pressed="${v === current}">${esc(l)}</button>`).join('')}</div>`;
}

async function saveBackupFile(prefix) {
  const res = await fetch('/api/admin/backup', { headers: { Authorization: 'Bearer ' + state.token } });
  if (!res.ok) throw new Error('Sauvegarde impossible pour le moment.');
  const blob = await res.blob();
  const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${prefix}-${stamp}.json`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}

async function downloadBackup(btn) {
  btn.disabled = true;
  try {
    await saveBackupFile('sunrise-sauvegarde');
    toast('Sauvegarde téléchargée. Gardez ce fichier en lieu sûr.');
  } catch (e) { toast(e.message, 'bad'); }
  finally { btn.disabled = false; }
}

const RESTORE_LABELS = { users: 'Comptes', drivers: 'Profils chauffeurs', ride_requests: 'Courses', reports: 'Signalements', announcements: 'Annonces', messages: 'Messages' };

async function pickRestoreFile(input) {
  const file = input.files && input.files[0];
  input.value = '';
  if (!file) return;
  if (file.size > 25 * 1024 * 1024) return toast('Fichier trop volumineux.', 'bad');
  let backup;
  try { backup = JSON.parse(await file.text()); }
  catch { return toast("Ce fichier n'est pas une sauvegarde lisible (il doit se terminer par .json).", 'bad'); }
  let info;
  try { info = await api('/api/admin/restore', { method: 'POST', body: { backup } }); }
  catch (e) { return toast(e.message, 'bad'); }
  confirmRestore(backup, info);
}

function confirmRestore(backup, info) {
  const rows = Object.keys(RESTORE_LABELS).map((t) =>
    `<tr><td>${RESTORE_LABELS[t]}</td><td>${info.backup[t] ?? 0}</td><td>${info.current[t] ?? 0}</td></tr>`).join('');
  const when = info.created_at ? esc(String(info.created_at).replace('T', ' ').slice(0, 16)) + ' (UTC)' : 'date inconnue';
  const phones = (info.admin_phones || []).map((p) => esc(fmtPhone(p))).join(', ');
  const m = modal(`<h2>Restaurer cette sauvegarde ?</h2>
    <p class="muted">Sauvegarde du <b>${when}</b>.</p>
    <table class="rtable"><thead><tr><th></th><th>Dans le fichier</th><th>Actuellement</th></tr></thead><tbody>${rows}</tbody></table>
    <div class="warnbox"><b>Tout le contenu actuel sera remplacé</b> par celui du fichier. Ce qui a été fait après la date de la sauvegarde sera perdu, et tout le monde sera déconnecté.
      Pour vous reconnecter, utilisez le compte administrateur de la sauvegarde (téléphone : <b>${phones}</b>) avec le mot de passe qu'il avait à cette date.</div>
    <button class="btn btn-ghost btn-block" id="rs-safe">1. Télécharger d'abord une copie de sécurité de l'état actuel</button>
    <label class="muted" for="rs-word">2. Tapez RESTAURER en majuscules pour confirmer</label>
    <input id="rs-word" autocomplete="off" autocapitalize="characters" placeholder="RESTAURER" disabled>
    <div class="row"><button class="btn btn-ghost grow" id="rs-cancel">Annuler</button><button class="btn btn-danger grow" id="rs-go" disabled>Restaurer</button></div>`);
  let saved = false;
  const refresh = () => { $('#rs-go', m.el).disabled = !(saved && $('#rs-word', m.el).value === 'RESTAURER'); };
  $('#rs-cancel', m.el).onclick = () => m.close();
  $('#rs-word', m.el).oninput = refresh;
  $('#rs-safe', m.el).onclick = async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    try {
      await saveBackupFile('sunrise-avant-restauration');
      saved = true;
      btn.textContent = '✓ Copie de sécurité téléchargée (vérifiez qu’elle est bien dans vos fichiers)';
      $('#rs-word', m.el).disabled = false;
      refresh();
    } catch (err) { toast(err.message, 'bad'); btn.disabled = false; }
  };
  $('#rs-go', m.el).onclick = async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true; btn.textContent = 'Restauration…';
    try {
      await api('/api/admin/restore', { method: 'POST', body: { backup, dry_run: false, confirmation: $('#rs-word', m.el).value } });
    } catch (err) {
      if (err.status === 401) return;   // session déjà perdue : l'application affiche la connexion
      toast(err.message, 'bad'); btn.disabled = false; btn.textContent = 'Restaurer';
      return;
    }
    m.close();
    clearInterval(state.unreadTimer);
    clearToken();
    stopLocSharing();
    state.token = null; state.user = null; state.driver = null; state.pos = null;
    render();
    toast('Restauration terminée. Reconnectez-vous.');
  };
}

async function adminStats() {
  $('#main').innerHTML = `<div id="st" class="stack"></div><div id="online"></div><div id="reqs"></div>
    <section class="card stack"><h3>💾 Sauvegarde</h3>
      <p class="muted">Téléchargez une copie de toutes les données (comptes, courses, messages…). Ce fichier contient des informations personnelles : gardez-le privé.</p>
      <button class="btn btn-ghost btn-block" id="bk">Télécharger une sauvegarde</button>
      <p class="muted">Pour revenir à une ancienne sauvegarde, choisissez le fichier .json téléchargé ici. Un aperçu s'affiche d'abord, rien n'est modifié avant votre confirmation.</p>
      <button class="btn btn-ghost btn-block" id="rs">Restaurer depuis un fichier</button>
      <input type="file" id="rsfile" accept=".json,application/json" hidden>
      <div id="sc"></div></section>`;
  (async () => {
    try {
      const { copies } = await api('/api/admin/safety-copies');
      const list = copies.filter((c) => c.kind === 'restore');
      $('#sc').innerHTML = list.length ? `<h4>Copies automatiques avant restauration</h4><p class="muted tiny">Le serveur garde l'état précédent à chaque restauration. Téléchargez-le puis « Restaurer depuis un fichier » pour annuler.</p>
        ${list.map((c) => `<div class="row"><span class="grow tiny">${esc(c.label)}</span><button class="btn btn-sm btn-ghost" data-sc="${c.id}">Télécharger</button></div>`).join('')}` : '';
    } catch { /* secondaire */ }
  })();
  $('#sc').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-sc]');
    if (!b) return;
    try {
      const res = await fetch(`/api/admin/safety-copies/${b.dataset.sc}/download`, { headers: { Authorization: 'Bearer ' + state.token } });
      if (!res.ok) throw new Error('Téléchargement impossible.');
      const a = document.createElement('a'); a.href = URL.createObjectURL(await res.blob()); a.download = `sunrise-avant-restauration-${b.dataset.sc}.json`;
      document.body.appendChild(a); a.click(); a.remove();
    } catch (err) { toast(err.message, 'bad'); }
  });
  $('#bk').onclick = (e) => downloadBackup(e.currentTarget);
  $('#rs').onclick = () => $('#rsfile').click();
  $('#rsfile').onchange = (e) => pickRestoreFile(e.currentTarget);
  async function loadOnline() {
    try {
      const o = await api('/api/admin/online');
      const row = (u, extra) => `<li><span class="dotlive"></span><b>${esc(u.name)}</b> <span class="muted">${esc(fmtPhone(u.phone))}${extra || ''}${u.away ? ' · 📴 app fermée' : ''} · ${ago(u.seen_min)}</span> <button class="btn btn-sm" data-callu="${u.id}" data-name="${esc(u.name)}" aria-label="Appeler ${esc(u.name)} dans l'application">${ic('phone')} Appeler</button></li>`;
      const dst = { available: ' · 🟢 disponible', busy: ' · 🔴 en course', unavailable: ' · ⚪ indisponible' };
      $('#online').innerHTML = `<section class="card stack"><h3>🟢 En ligne maintenant</h3>
        <p class="muted tiny">Application ouverte, ou chauffeur disponible ayant quitté l'application il y a moins de 2 h (📴 = application fermée, il reçoit toujours les demandes par notification).</p>
        <h4>Chauffeurs (${o.drivers.length})</h4>${o.drivers.length ? `<ul class="onlist">${o.drivers.map((u) => row(u, ` · ${veh(u.vehicle_type).icon}${dst[u.availability] || ''}`)).join('')}</ul>` : '<p class="muted">Aucun chauffeur en ligne.</p>'}
        <h4>Clients (${o.clients.length})</h4>${o.clients.length ? `<ul class="onlist">${o.clients.map((u) => row(u)).join('')}</ul>` : '<p class="muted">Aucun client en ligne.</p>'}</section>`;
    } catch (e) { if (e.status !== 401) toast(e.message, 'bad'); }
  }
  let rq = 'cancelled';
  async function loadReqs() {
    try {
      const { requests, counts } = await api('/api/admin/requests?status=' + rq);
      const lab = { cancelled: 'Annulée par le client', expired: 'Expirée (personne n\'a accepté)', completed: 'Terminée', open: 'En attente' };
      $('#reqs').innerHTML = `<section class="card stack"><h3>📋 Demandes de course</h3>
        <div id="rqf">${filterTabs([['cancelled', `Annulées (${counts.cancelled})`], ['expired', `Expirées (${counts.expired})`], ['completed', `Terminées (${counts.completed})`], ['open', `En attente (${counts.open})`]], rq, 'q')}</div>
        ${requests.length ? requests.map((r) => `<article class="card flat"><p><b>${esc(r.client_name)}</b> · ${esc(fmtPhone(r.client_phone))}</p>
          <p class="muted">${esc(r.pickup_text || 'Position GPS')} → ${esc(r.destination_text || '—')}${r.vehicle_type && r.vehicle_type !== 'any' ? ' · ' + veh(r.vehicle_type).icon : ''}</p>
          <p class="muted tiny">${lab[r.status] || r.status} · demandée ${fmtWhen(r.created_at)}${r.closed_at ? ' · fermée ' + fmtWhen(r.closed_at) : ''}${r.driver_name ? ' · chauffeur : ' + esc(r.driver_name) : ''}</p></article>`).join('') : '<p class="muted">Rien dans cette catégorie.</p>'}</section>`;
      $$('#rqf [data-q]').forEach((b) => (b.onclick = () => { rq = b.dataset.q; loadReqs(); }));
    } catch (e) { if (e.status !== 401) toast(e.message, 'bad'); }
  }
  loadOnline(); loadReqs(); every(20000, loadOnline);
  async function load() {
    try {
      const s = await api('/api/admin/stats');
      const card = (n, l, hot) => `<div class="stat ${hot ? 'hot' : ''}"><b>${n}</b><span>${l}</span></div>`;
      $('#st').innerHTML = `<h2>Aperçu de la plateforme</h2><div class="stats">
        ${card(s.drivers_available_now, 'Chauffeurs disponibles maintenant')}
        ${card(s.drivers_pending, 'Chauffeurs à valider', s.drivers_pending > 0)}
        ${card(s.reports_open, 'Signalements ouverts', s.reports_open > 0)}
        ${card(s.messages_unread, 'Messages non lus', s.messages_unread > 0)}
        ${card(s.password_resets_open, 'Mots de passe oubliés', s.password_resets_open > 0)}
        ${card(s.requests_open, 'Demandes en attente')}
        ${card(s.clients, 'Clients inscrits')}
        ${card(s.drivers, 'Chauffeurs inscrits')}
        ${card(s.requests_today, 'Demandes aujourd\'hui')}
        ${card(s.rides_completed, 'Courses terminées')}
        ${card(s.rides_week, 'Courses sur 7 jours')}
        ${card(s.avg_rating == null ? '—' : String(s.avg_rating).replace('.', ',') + ' ⭐', 'Note moyenne')}</div>`;
    } catch (e) { if (e.status !== 401) toast(e.message, 'bad'); }
  }
  await load(); every(15000, load);
}

/* ---------- Validateur : accès réduit ---------- */
async function validatorUsers() {
  let role = '', q = '';
  $('#main').innerHTML = `<h2>Inscrits</h2>
    <div class="row"><input id="uq" type="search" placeholder="Rechercher un nom ou un numéro…" style="flex:1" aria-label="Rechercher"></div>
    <div id="ft"></div><div id="ul" class="list cols"></div>`;
  async function load() {
    $('#ft').innerHTML = filterTabs([['', 'Tous'], ['client', 'Clients'], ['driver', 'Chauffeurs']], role, 'r');
    $$('#ft [data-r]').forEach((b) => (b.onclick = () => { role = b.dataset.r; load(); }));
    try {
      const { users } = await api(`/api/admin/users?role=${role}&q=${encodeURIComponent(q)}`);
      $('#ul').innerHTML = users.length ? users.map((u) => `<article class="card item">
        <h3>${esc(u.name)} <span class="chip">${u.role === 'driver' ? 'Chauffeur' : 'Client'}</span></h3>
        <dl class="kv"><dt>Téléphone</dt><dd>${esc(fmtPhone(u.phone))}</dd><dt>Inscrit</dt><dd>${fmtWhen(u.created_at)}</dd></dl></article>`).join('')
        : empty('👥', 'Aucun résultat', 'Aucun inscrit ne correspond.');
    } catch (e) { if (e.status !== 401) toast(e.message, 'bad'); }
  }
  let timer; $('#uq').oninput = (e) => { q = e.target.value.trim(); clearTimeout(timer); timer = setTimeout(load, 300); };
  await load();
}

function validatorAccount() {
  $('#main').innerHTML = `<section class="card stack"><h2>Mon compte</h2>
    <dl class="kv"><dt>Nom</dt><dd>${esc(state.user.name)}</dd><dt>Téléphone</dt><dd>${esc(fmtPhone(state.user.phone))}</dd><dt>Accès</dt><dd>Validation des chauffeurs et liste des inscrits</dd></dl>
    <button class="btn btn-ghost btn-block" id="btn-pw">Changer mon mot de passe</button>
    <button class="btn btn-ghost btn-block" id="btn-logout">Se déconnecter</button></section>`;
  $('#btn-pw').onclick = openChangePassword;
  $('#btn-logout').onclick = logout;
}

/* Côté administrateur : ouvrir, réinitialiser ou retirer un accès validateur */
function validatorForm(m0, title, withName, onSubmit) {
  const m = modal(`<h2>${esc(title)}</h2>
    ${withName ? `<label for="vn">Nom</label><input id="vn" autocomplete="off" placeholder="Ex. Valérie Koffi">
    <label for="vph">Téléphone (10 chiffres)</label><input id="vph" inputmode="tel" autocomplete="off" placeholder="07 07 07 07 07">` : ''}
    <label for="vp">Mot de passe provisoire (6 caractères minimum)</label><input id="vp" autocomplete="off" placeholder="Ex. Soleil26">
    <p class="muted tiny">La personne devra choisir son propre mot de passe à sa première connexion.</p>
    <div class="row"><button class="btn btn-ghost grow" id="v-cancel">Annuler</button><button class="btn grow" id="v-ok">Valider</button></div>`);
  $('#v-cancel', m.el).onclick = () => m.close();
  $('#v-ok', m.el).onclick = async (e) => {
    e.currentTarget.disabled = true;
    try { await onSubmit({ name: withName ? $('#vn', m.el).value : undefined, phone: withName ? $('#vph', m.el).value : undefined, password: $('#vp', m.el).value }); m.close(); }
    catch (err) { toast(err.message, 'bad'); e.currentTarget.disabled = false; }
  };
}

async function loadValidators() {
  const box = $('#vals');
  if (!box) return;
  try {
    const { validators } = await api('/api/admin/validators');
    box.innerHTML = `<section class="card stack"><h3>🧑‍💼 Validateurs</h3>
      <p class="muted">Un validateur peut seulement <b>valider ou refuser les chauffeurs</b> et <b>voir la liste des clients et chauffeurs inscrits</b>. Il ne voit ni les messages, ni les signalements, ni les sauvegardes, et ne peut rien supprimer.</p>
      ${validators.map((v) => `<article class="card flat"><p><b>${esc(v.name)}</b> · ${esc(fmtPhone(v.phone))}</p><p class="muted tiny">ajouté ${fmtWhen(v.created_at)}</p>
        <div class="actions"><button class="btn btn-sm btn-ghost" data-vpw="${v.id}">Nouveau mot de passe</button><button class="btn btn-sm btn-danger" data-vdel="${v.id}" data-name="${esc(v.name)}">Retirer l'accès</button></div></article>`).join('')}
      <button class="btn btn-block" id="v-add">＋ Ajouter un validateur</button></section>`;
    $('#v-add').onclick = () => validatorForm(null, 'Nouveau validateur', true, async (d) => { await api('/api/admin/validators', { method: 'POST', body: d }); toast('Validateur ajouté ✅'); loadValidators(); });
    $$('[data-vpw]', box).forEach((b) => (b.onclick = () => validatorForm(null, 'Nouveau mot de passe', false, async (d) => { await api(`/api/admin/validators/${b.dataset.vpw}/password`, { method: 'POST', body: { password: d.password } }); toast('Mot de passe changé. Il sera déconnecté.'); })));
    $$('[data-vdel]', box).forEach((b) => (b.onclick = async () => {
      if (!confirm(`Retirer l'accès de ${b.dataset.name} ? Son compte sera supprimé.`)) return;
      try { await api(`/api/admin/validators/${b.dataset.vdel}`, { method: 'DELETE' }); toast('Accès retiré'); loadValidators(); } catch (err) { toast(err.message, 'bad'); }
    }));
  } catch (e) { if (e.status !== 401) toast(e.message, 'bad'); }
}

async function adminDrivers() {
  let filter = 'pending';
  $('#main').innerHTML = '<h2>Chauffeurs</h2><div id="ft"></div><div id="dl" class="list cols"></div>';
  async function load() {
    $('#ft').innerHTML = filterTabs([['available', '🟢 Disponibles'], ['pending', 'À valider'], ['approved', 'Validés'], ['rejected', 'Refusés'], ['all', 'Tous']], filter, 'f');
    $$('#ft [data-f]').forEach((b) => (b.onclick = () => { filter = b.dataset.f; load(); }));
    try {
      const { drivers } = await api(filter === 'available' ? '/api/admin/drivers?availability=available' : '/api/admin/drivers?approval=' + filter);
      const ap = { pending: ['À valider', 'warn'], approved: ['Validé', 'ok'], rejected: ['Refusé', 'bad'] };
      $('#dl').innerHTML = drivers.length ? drivers.map((d) => `<article class="card item">
        <h3>${esc(d.name)} <span class="chip ${ap[d.approval][1]}">${ap[d.approval][0]}</span>${d.availability === 'available' ? '<span class="chip ok">🟢 Disponible</span>' : d.availability === 'busy' ? '<span class="chip warn">En course</span>' : ''}${d.is_blocked ? '<span class="chip bad">Suspendu</span>' : ''}</h3>
        <dl class="kv"><dt>Téléphone</dt><dd>${esc(fmtPhone(d.phone))}</dd><dt>Véhicule</dt><dd>${veh(d.vehicle_type).icon} ${esc(veh(d.vehicle_type).label)}${d.moto_model ? ' · ' + esc(d.moto_model) : ''} · ${esc(d.plate)}</dd>
        <dt>Permis</dt><dd>${esc(d.permis)}</dd><dt>Commune</dt><dd>${esc(d.commune)}</dd>${d.availability !== 'unavailable' ? `<dt>Position</dt><dd>${d.position_min == null ? 'inconnue (n\'a pas encore ouvert l\'app)' : ago(d.position_min)}</dd>` : ''}</dl>
        <div class="actions">
          ${d.approval !== 'approved' ? `<button class="btn btn-ok btn-sm" data-ap="approved" data-id="${d.id}">${ic('check')} Valider</button>` : ''}
          ${d.approval !== 'rejected' ? `<button class="btn btn-danger btn-sm" data-ap="rejected" data-id="${d.id}">Refuser</button>` : ''}
          <a class="btn btn-ghost btn-sm" href="tel:+225${esc(d.phone)}">${ic('phone')} Appeler</a></div></article>`).join('')
        : empty('✅', 'Rien ici', 'Aucun chauffeur dans cette catégorie.');
    } catch (e) { if (e.status !== 401) toast(e.message, 'bad'); }
  }
  $('#dl').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-ap]');
    if (!b) return;
    const decision = b.dataset.ap;
    const note = decision === 'rejected' ? await askNote('Motif du refus', 'Ex. Plaque illisible, permis expiré…', 'Refuser') : '';
    if (note === null) return;
    try { await api(`/api/admin/drivers/${b.dataset.id}/approval`, { method: 'POST', body: { decision, note } }); toast(decision === 'approved' ? 'Chauffeur validé' : 'Chauffeur refusé'); load(); }
    catch (err) { toast(err.message, 'bad'); }
  });
  await load();
}

function showTempPassword(r) {
  const msg = `Bonjour ${r.name}, voici votre mot de passe provisoire Sunrise Space : ${r.temp_password}\nConnectez-vous avec votre numéro, puis choisissez votre propre mot de passe.`;
  const m = modal(`<h2>Mot de passe provisoire</h2>
    <p>Pour <b>${esc(r.name)}</b> · ${esc(fmtPhone(r.phone))}</p>
    <div class="tempcode" id="tp">${esc(r.temp_password)}</div>
    <p class="muted">Il ne sera <b>plus affiché</b> après cette fenêtre. La personne devra en choisir un nouveau dès sa connexion.</p>
    <a class="btn btn-wa btn-block" target="_blank" rel="noopener" href="${waLink(r.phone, msg)}">Envoyer par WhatsApp</a>
    <button class="btn btn-ghost btn-block" id="tp-copy">Copier le message</button>
    <button class="btn btn-block" id="tp-ok">Terminé</button>`);
  $('#tp-copy', m.el).onclick = async () => { try { await navigator.clipboard.writeText(msg); toast('Message copié'); } catch { toast('Copie impossible : notez le code.', 'bad'); } };
  $('#tp-ok', m.el).onclick = () => m.close();
}

async function adminUsers() {
  let role = '', q = '', period = null;   // period = { from, to } quand le filtre « connectés sur une période » est actif
  $('#main').innerHTML = `<div id="pwr"></div><h2>Utilisateurs</h2>
    <div class="row"><input id="uq" type="search" placeholder="Rechercher un nom ou un numéro…" style="flex:1" aria-label="Rechercher"></div>
    <section class="card stack">
      <h3>📅 Connectés sur une période</h3>
      <div class="row">
        <input id="pf" type="date" aria-label="Du"><input id="pt" type="date" aria-label="Au">
        <button class="btn btn-sm" id="pgo">Voir</button><button class="btn btn-sm btn-ghost" id="pclear" hidden>Annuler</button>
      </div>
      <p class="muted tiny" id="psum"></p>
    </section>
    <section class="card stack">
      <h3>🕘 Journal des connexions</h3>
      <p class="muted tiny">Chaque connexion de vos utilisateurs : qui, quand, avec quel appareil.</p>
      <div class="row"><button class="btn btn-sm" id="jopen">Voir le journal</button><button class="btn btn-sm btn-ghost" id="fopen">📊 Fréquentation</button></div>
    </section>
    <section class="card stack">
      <h3>📲 Application Android</h3>
      <p class="muted tiny">Version publiée, lien de téléchargement direct et mise à jour obligatoire.</p>
      <div class="row"><button class="btn btn-sm" id="aopen">Voir</button></div>
    </section>
    <div id="ft"></div><div id="ul" class="list cols"></div><div id="bin"></div><div id="vals"></div>`;
  loadValidators();
  $('#aopen').onclick = async () => {
    const { el, close } = modal(`<h2>📲 Application Android</h2><div id="ab">Chargement…</div><button class="btn btn-ghost" data-close>Fermer</button>`);
    el.querySelector('[data-close]').onclick = close;
    const link = `${location.origin}/app/sunrise-space.apk`;
    async function aload() {
      try {
        const { release: r } = await api('/api/admin/app-release');
        const box = el.querySelector('#ab');
        if (!r) { box.innerHTML = '<p class="muted">Aucune version publiée pour le moment. Elle apparaît ici après la première compilation sur GitHub.</p>'; return; }
        box.innerHTML = `<div class="card flat"><p><b>Version ${esc(r.versionName)}</b> <span class="muted tiny">(n° ${r.versionCode})</span></p>
          <p class="muted">Publiée le ${esc(fmtWhen(r.createdAt))} · ${(r.size / 1048576).toFixed(1)} Mo</p>
          ${r.notes ? `<p class="muted tiny">${esc(r.notes)}</p>` : ''}</div>
          <p class="muted tiny">Lien de téléchargement direct :</p><p class="card flat tiny" style="word-break:break-all">${esc(link)}</p>
          <div class="row"><button class="btn btn-sm grow" id="acopy">Copier le lien</button>
          <button class="btn btn-sm btn-ghost grow" id="aforce">${r.force ? '🔒 Mise à jour obligatoire : OUI' : '🔓 Mise à jour obligatoire : non'}</button></div>`;
        el.querySelector('#acopy').onclick = async () => { try { await navigator.clipboard.writeText(link); toast('Lien copié ✅'); } catch { toast(link); } };
        el.querySelector('#aforce').onclick = async () => { try { await api('/api/admin/app-release', { method: 'POST', body: { force: !r.force } }); aload(); } catch (e) { toast(e.message, 'bad'); } };
      } catch (e) { el.querySelector('#ab').innerHTML = `<p class="muted">${esc(e.message)}</p>`; }
    }
    aload();
  };
  $('#fopen').onclick = () => {
    const { el, close } = modal(`<h2>📊 Fréquentation</h2><div id="ff"></div><div id="fb">Chargement…</div><button class="btn btn-ghost" data-close>Fermer</button>`);
    el.querySelector('[data-close]').onclick = close;
    let days = 7;
    async function fload() {
      el.querySelector('#ff').innerHTML = filterTabs([['7', '7 jours'], ['30', '30 jours'], ['90', '90 jours']], String(days), 'f');
      el.querySelectorAll('#ff [data-f]').forEach((b) => (b.onclick = () => { days = +b.dataset.f; fload(); }));
      try {
        const r = await api(`/api/admin/frequentation?days=${days}`);
        const reg = r.registered.clients + r.registered.drivers, act = r.active.clients + r.active.drivers;
        const rate = reg ? Math.round((act / reg) * 100) : 0;
        const max = Math.max(1, ...r.series.map((d) => d.clients + d.drivers));
        el.querySelector('#fb').innerHTML = `
          <div class="card flat"><p><b>${rate} %</b> des inscrits actifs sur ${days} jours</p>
            <p class="muted">${act} personne${act > 1 ? 's' : ''} sur ${reg} inscrit${reg > 1 ? 's' : ''} (clients : ${r.active.clients}/${r.registered.clients} · chauffeurs : ${r.active.drivers}/${r.registered.drivers})</p>
            <p class="muted">Aujourd'hui : ${r.today} personne${r.today > 1 ? 's' : ''} · ${r.opens} connexion${r.opens > 1 ? 's' : ''} / ouverture${r.opens > 1 ? 's' : ''} sur la période</p></div>
          <p class="muted tiny">Personnes différentes par jour (clients + chauffeurs)</p>
          <div style="max-height:46vh;overflow:auto">${r.series.slice().reverse().map((d) => {
            const n = d.clients + d.drivers;
            return `<div style="display:flex;align-items:center;gap:8px;margin:4px 0"><span class="muted tiny" style="width:46px">${esc(d.day.slice(8))}/${esc(d.day.slice(5, 7))}</span><div style="flex:1;background:rgba(128,128,128,.15);border-radius:6px;height:16px"><div style="width:${Math.round((n / max) * 100)}%;height:100%;border-radius:6px;background:#f59e0b"></div></div><span class="tiny" style="width:34px;text-align:right">${n}</span></div>`;
          }).join('')}</div>`;
      } catch (err) { el.querySelector('#fb').innerHTML = `<p class="muted">${esc(err.message)}</p>`; }
    }
    fload();
  };
  $('#jopen').onclick = () => {
    const { el, close } = modal(`<h2>Journal des connexions</h2><div id="jf"></div><div id="jl" class="list">Chargement…</div><button class="btn btn-ghost" id="jmore" hidden>Voir plus ancien</button><button class="btn btn-ghost" data-close>Fermer</button>`);
    el.querySelector('[data-close]').onclick = close;
    let jrole = '', last = 0;
    const jl = el.querySelector('#jl'), more = el.querySelector('#jmore');
    async function jload(reset) {
      if (reset) { last = 0; jl.innerHTML = 'Chargement…'; }
      el.querySelector('#jf').innerHTML = filterTabs([['', 'Tous'], ['client', 'Clients'], ['driver', 'Chauffeurs']], jrole, 'j');
      el.querySelectorAll('#jf [data-j]').forEach((b) => (b.onclick = () => { jrole = b.dataset.j; jload(true); }));
      try {
        const { logins } = await api(`/api/admin/logins?role=${jrole}&before=${last}`);
        const html = logins.map((l) => `<article class="card flat"><p><b>${esc(l.name)}</b> <span class="chip">${l.role === 'driver' ? 'Chauffeur' : 'Client'}</span></p>
          <p class="muted">${esc(fmtPhone(l.phone))} · ${esc(fmtWhen(l.at))}</p>
          <p class="muted tiny">${l.kind === 'reprise' ? '📱 App ouverte (session active)' : '🔑 Connexion'} · ${esc(deviceLabel(l.device))}${l.ip ? ' · IP ' + esc(l.ip) : ''}</p></article>`).join('');
        if (reset) jl.innerHTML = '';
        if (!logins.length && reset) jl.innerHTML = '<p class="muted">Aucune connexion enregistrée pour le moment.</p>';
        else jl.insertAdjacentHTML('beforeend', html);
        if (logins.length) last = logins[logins.length - 1].id;
        more.hidden = logins.length < 100;
      } catch (err) { jl.innerHTML = `<p class="muted">${esc(err.message)}</p>`; }
    }
    more.onclick = () => jload(false);
    jload(true);
  };
  const today = new Date().toISOString().slice(0, 10);
  $('#pf').value = $('#pt').value = today;
  $('#pgo').onclick = () => {
    const from = $('#pf').value, to = $('#pt').value;
    if (!from || !to) return toast('Choisissez les deux dates', 'bad');
    period = { from, to };
    $('#pclear').hidden = false;
    load();
  };
  $('#pclear').onclick = () => { period = null; $('#pclear').hidden = true; $('#psum').textContent = ''; load(); };
  async function loadBin() {
    try {
      const { copies } = await api('/api/admin/safety-copies');
      const gone = copies.filter((c) => c.kind === 'user_delete');
      $('#bin').innerHTML = gone.length ? `<section class="card stack"><h3>♻️ Corbeille (30 jours)</h3>
        <p class="muted">Comptes supprimés par erreur ? Vous pouvez les remettre, avec leur mot de passe, leurs messages et leurs courses.</p>
        ${gone.map((c) => `<article class="card flat"><p><b>${esc(c.label)}</b></p><p class="muted">supprimé ${fmtWhen(c.created_at)}</p>
          <button class="btn btn-sm" data-undel="${c.id}">Restaurer ce compte</button></article>`).join('')}</section>` : '';
    } catch (e) { if (e.status !== 401) toast(e.message, 'bad'); }
  }
  $('#bin').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-undel]');
    if (!b) return;
    b.disabled = true;
    try { await api(`/api/admin/safety-copies/${b.dataset.undel}/restore-user`, { method: 'POST', body: {} }); toast('Compte restauré ✅'); load(); }
    catch (err) { toast(err.message, 'bad'); b.disabled = false; }
  });
  async function loadResets() {
    try {
      const { requests } = await api('/api/admin/password-resets');
      $('#pwr').innerHTML = requests.length ? `<section class="card stack"><h3>🔑 Mots de passe oubliés (${requests.length})</h3>
        <p class="muted">Avant de donner un mot de passe provisoire, vérifiez que c'est bien la personne : rappelez-la sur le numéro du compte.</p>
        ${requests.map((r) => `<article class="card flat"><p><b>${esc(r.name)}</b> <span class="chip">${r.role === 'driver' ? 'Chauffeur' : 'Client'}</span>${r.is_blocked ? '<span class="chip bad">Suspendu</span>' : ''}</p>
          <p class="muted">${esc(fmtPhone(r.phone))} · demandé ${fmtWhen(r.created_at)}</p>
          <div class="actions"><button class="btn btn-sm" data-pw="reset" data-id="${r.id}">Donner un mot de passe provisoire</button><button class="btn btn-sm btn-ghost" data-pw="dismiss" data-id="${r.id}">Ignorer</button></div></article>`).join('')}</section>` : '';
    } catch (e) { if (e.status !== 401) toast(e.message, 'bad'); }
  }
  $('#pwr').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-pw]');
    if (!b) return;
    const reset = b.dataset.pw === 'reset';
    if (reset && !confirm("Avez-vous vérifié l'identité de cette personne ? Son ancien mot de passe ne marchera plus et elle sera déconnectée.")) return;
    b.disabled = true;
    try {
      const r = await api(`/api/admin/password-resets/${b.dataset.id}`, { method: 'POST', body: { action: b.dataset.pw } });
      if (reset) showTempPassword(r);
      else toast('Demande ignorée');
      loadResets();
    } catch (err) { toast(err.message, 'bad'); b.disabled = false; loadResets(); }
  });
  async function load() {
    loadResets(); loadBin();
    $('#ft').innerHTML = filterTabs([['', 'Tous'], ['client', 'Clients'], ['driver', 'Chauffeurs']], role, 'r');
    $$('#ft [data-r]').forEach((b) => (b.onclick = () => { role = b.dataset.r; load(); }));
    try {
      const { users } = period
        ? await api(`/api/admin/users/connected?from=${period.from}&to=${period.to}&role=${role}`)
        : await api(`/api/admin/users?role=${role}&q=${encodeURIComponent(q)}`);
      if (period) {
        const n = users.length;
        $('#psum').textContent = n ? `${n} personne${n > 1 ? 's' : ''} connectée${n > 1 ? 's' : ''} entre le ${period.from.split('-').reverse().join('/')} et le ${period.to.split('-').reverse().join('/')}.` : `Personne connectée entre le ${period.from.split('-').reverse().join('/')} et le ${period.to.split('-').reverse().join('/')}.`;
      }
      $('#ul').innerHTML = users.length ? users.map((u) => `<article class="card item">
        <h3>${esc(u.name)} <span class="chip">${u.role === 'driver' ? 'Chauffeur' : 'Client'}</span>${u.is_blocked ? '<span class="chip bad">Suspendu</span>' : ''}</h3>
        <p class="muted">${esc(fmtPhone(u.phone))} · ${period ? `${u.n} connexion${u.n > 1 ? 's' : ''}, dernière ${fmtWhen(u.last_at)}` : `inscrit le ${esc(u.created_at.slice(0, 10))}`}</p>
        <div class="actions"><button class="btn btn-sm btn-ghost" data-write="${u.id}" data-name="${esc(u.name)}">✉️ Écrire</button><button class="btn btn-sm btn-ghost" data-hist="${u.id}" data-name="${esc(u.name)}">🕘 Historique</button><button class="btn btn-sm ${u.is_blocked ? 'btn-ok' : 'btn-danger'}" data-block="${u.is_blocked ? 0 : 1}" data-id="${u.id}">${u.is_blocked ? 'Réactiver' : 'Suspendre'}</button><button class="btn btn-sm btn-danger" data-del="${u.id}" data-name="${esc(u.name)}">🗑️ Supprimer</button></div></article>`).join('')
        : empty('🔍', 'Aucun résultat', '');
    } catch (e) { if (e.status !== 401) toast(e.message, 'bad'); }
  }
  let t; $('#uq').oninput = (e) => { q = e.target.value.trim(); clearTimeout(t); t = setTimeout(load, 300); };
  $('#ul').addEventListener('click', async (e) => {
    const w = e.target.closest('[data-write]');
    if (w) { state.openThread = { id: +w.dataset.write, name: w.dataset.name }; return openTab('admin', 'inbox'); }
    const h = e.target.closest('[data-hist]');
    if (h) {
      const { el, close } = modal(`<h2>Connexions de ${esc(h.dataset.name)}</h2><div id="hl" class="list">Chargement…</div><button class="btn btn-ghost" data-close>Fermer</button>`);
      el.querySelector('[data-close]').onclick = close;
      try {
        const { details } = await api(`/api/admin/users/${h.dataset.hist}/history`);
        el.querySelector('#hl').innerHTML = details.length
          ? details.map((c) => `<p class="card flat">${esc(fmtWhen(c.at))}<br><span class="muted tiny">${c.kind === 'reprise' ? '📱 App ouverte · ' : '🔑 Connexion · '}${esc(deviceLabel(c.device))}${c.ip ? ' · IP ' + esc(c.ip) : ''}</span></p>`).join('')
          : '<p class="muted">Aucune connexion enregistrée pour le moment.</p>';
      } catch (err) { el.querySelector('#hl').innerHTML = `<p class="muted">${esc(err.message)}</p>`; }
      return;
    }
    const d = e.target.closest('[data-del]');
    if (d) {
      const typed = prompt(`SUPPRESSION DÉFINITIVE de « ${d.dataset.name} ».\nSon compte, ses messages et ses demandes seront effacés. Impossible d'annuler.\n\nPour confirmer, tapez SUPPRIMER :`);
      if (typed === null) return;
      try { await api(`/api/admin/users/${d.dataset.del}`, { method: 'DELETE', body: { confirm: typed.trim() } }); toast('Compte supprimé définitivement'); load(); }
      catch (err) { toast(err.message, 'bad'); }
      return;
    }
    const b = e.target.closest('[data-block]');
    if (!b) return;
    if (b.dataset.block === '1' && !confirm('Suspendre ce compte ? La personne sera déconnectée.')) return;
    try { await api(`/api/admin/users/${b.dataset.id}/block`, { method: 'POST', body: { blocked: b.dataset.block === '1' } }); toast('Compte mis à jour'); load(); }
    catch (err) { toast(err.message, 'bad'); }
  });
  await load();
}

async function adminReports() {
  let status = 'open';
  $('#main').innerHTML = '<h2>Signalements</h2><div id="ft"></div><div id="rl" class="list cols"></div>';
  async function load() {
    $('#ft').innerHTML = filterTabs([['open', 'Ouverts'], ['resolved', 'Traités'], ['dismissed', 'Rejetés'], ['all', 'Tous']], status, 's');
    $$('#ft [data-s]').forEach((b) => (b.onclick = () => { status = b.dataset.s; load(); }));
    try {
      const { reports } = await api('/api/admin/reports?status=' + status);
      const st = { open: ['Ouvert', 'warn'], resolved: ['Traité', 'ok'], dismissed: ['Rejeté', ''] };
      $('#rl').innerHTML = reports.length ? reports.map((r) => `<article class="card item">
        <h3>${esc(r.reason_label)} <span class="chip ${st[r.status][1]}">${st[r.status][0]}</span></h3>
        <dl class="kv"><dt>Signalé</dt><dd>${esc(r.target_name)} (${r.target_role === 'driver' ? 'chauffeur' : 'client'}) · ${esc(fmtPhone(r.target_phone))}${r.target_blocked ? ' — suspendu' : ''}</dd>
        <dt>Par</dt><dd>${esc(r.reporter_name)} (${r.reporter_role === 'driver' ? 'chauffeur' : 'client'}) · ${esc(fmtPhone(r.reporter_phone))}</dd>
        <dt>Date</dt><dd>${esc(r.created_at)} UTC</dd>${r.details ? `<dt>Détails</dt><dd>${esc(r.details)}</dd>` : ''}${r.admin_note ? `<dt>Note admin</dt><dd>${esc(r.admin_note)}</dd>` : ''}</dl>
        ${r.status === 'open' ? `<div class="actions">
          <button class="btn btn-danger btn-sm" data-rs="resolved" data-block="1" data-id="${r.id}">Traiter + suspendre</button>
          <button class="btn btn-ok btn-sm" data-rs="resolved" data-id="${r.id}">Traité</button>
          <button class="btn btn-ghost btn-sm" data-rs="dismissed" data-id="${r.id}">Rejeter</button></div>` : ''}</article>`).join('')
        : empty('✅', 'Aucun signalement', 'Tout est calme.');
    } catch (e) { if (e.status !== 401) toast(e.message, 'bad'); }
  }
  $('#rl').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-rs]');
    if (!b) return;
    const note = await askNote('Note interne', 'Décision / explication (facultatif)');
    if (note === null) return;
    try {
      await api(`/api/admin/reports/${b.dataset.id}`, { method: 'POST', body: { status: b.dataset.rs, note, block_target: b.dataset.block === '1' } });
      toast('Signalement mis à jour'); load();
    } catch (err) { toast(err.message, 'bad'); }
  });
  await load();
}

/* ---------- Écran dédié : conversations client ↔ chauffeur (administrateur) ---------- */
async function adminChats() {
  $('#main').innerHTML = '<h2>Conversations</h2><p class="tiny muted">Les messages sont supprimés pour le client et le chauffeur à la fin de la course ; ils restent ici.</p><input id="cq" type="search" placeholder="Rechercher un nom ou un numéro…" aria-label="Rechercher"><div id="cl" class="list cols"></div>';
  let all = [];
  const st = { accepted: ['Course en cours', 'warn'], completed: ['Terminée', 'ok'], cancelled: ['Annulée', ''], expired: ['Expirée', ''], open: ['Ouverte', ''] };
  const draw = () => {
    const q = $('#cq').value.trim().toLowerCase().replace(/\s+/g, '');
    const rows = all.filter((c) => !q || [c.client_name, c.driver_name, c.client_phone, c.driver_phone].some((v) => String(v || '').toLowerCase().replace(/\s+/g, '').includes(q)));
    $('#cl').innerHTML = rows.length ? rows.map((c) => `<article class="card item"><h3>${esc(c.client_name)} ↔ ${esc(c.driver_name || 'chauffeur')} <span class="chip ${(st[c.status] || ['', ''])[1]}">${esc((st[c.status] || [c.status])[0])}</span></h3>
      <dl class="kv"><dt>Client</dt><dd>${esc(fmtPhone(c.client_phone))}</dd><dt>Chauffeur</dt><dd>${esc(fmtPhone(c.driver_phone))}</dd><dt>Messages</dt><dd>${c.n} · dernier ${esc(fmtWhen(c.last_at))}</dd></dl>
      <div class="actions"><button class="btn btn-sm" data-chat="${c.id}" data-t="${esc(c.client_name)} ↔ ${esc(c.driver_name || 'chauffeur')}">💬 Lire la conversation</button></div></article>`).join('')
      : empty('💬', 'Aucune conversation', 'Les échanges client ↔ chauffeur apparaîtront ici.');
  };
  try { all = (await api('/api/admin/chats')).chats; } catch (e) { if (e.status !== 401) toast(e.message, 'bad'); }
  draw();
  $('#cq').oninput = draw;
  $('#cl').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-chat]'); if (!b) return;
    try {
      const { messages } = await api(`/api/admin/chats/${b.dataset.chat}`);
      const m = modal(`<div class="stack"><h2>💬 ${b.dataset.t}</h2>
        <div style="display:flex;flex-direction:column;gap:6px;max-height:55vh;overflow:auto">${messages.map((x) => `<div class="bubble ${x.role === 'driver' ? 'me' : 'them'}"><b class="tiny">${esc(x.name)} (${x.role === 'driver' ? 'chauffeur' : 'client'})</b><br>${esc(x.text)}<time>${esc(fmtWhen(x.at))}</time></div>`).join('')}</div>
        <button class="btn btn-ghost btn-sm btn-block" id="chat-x">Fermer</button></div>`);
      $('#chat-x').onclick = m.close;
    } catch (err) { toast(err.message, 'bad'); }
  });
}

/* ---------- Démarrage ---------- */

/* ======================= MESSAGERIE ======================= */
const fmtWhen = (s) => {
  if (!s) return '';
  const d = new Date(String(s).replace(' ', 'T') + 'Z');
  return d.toLocaleString('fr-FR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
};
const deviceLabel = (ua) => {
  ua = String(ua || '');
  if (!ua) return 'Appareil inconnu';
  const os = /iPhone|iPad/.test(ua) ? 'iPhone/iPad' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac OS/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : 'Autre';
  const br = /Edg\//.test(ua) ? 'Edge' : /OPR\/|Opera/.test(ua) ? 'Opera' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : '';
  return br ? `${os} · ${br}` : os;
};
const nl = (t) => esc(t).replace(/\n/g, '<br>');
const bubbles = (msgs, mine) => msgs.length
  ? msgs.map((m) => `<div class="bubble ${m.sender === mine ? 'me' : 'them'}${m.unread ? ' new' : ''}">${nl(m.body)}<time>${fmtWhen(m.created_at)}</time></div>`).join('')
  : '<p class="muted center">Aucun message pour le moment.</p>';
const stickBottom = (el) => { if (el) el.scrollTop = el.scrollHeight; };

async function userInbox() {
  $('#main').innerHTML = `<h2>Messages</h2>
    <section class="card stack"><h3>📣 Annonces de Sunrise Space</h3><div id="ann" class="list"></div></section>
    <section class="card stack"><h3>💬 Écrire à l'équipe Sunrise Space</h3>
      <p class="muted">Une question, une idée, un problème ? Écrivez-nous ici, nous vous répondons dans cette boîte.</p>
      <div id="thread" class="thread" aria-live="polite"></div>
      <form id="mf" class="msgform"><textarea id="mt" maxlength="1000" rows="2" placeholder="Votre message…" aria-label="Votre message"></textarea>
        <button class="btn btn-primary" id="ms">Envoyer</button></form></section>`;
  let sig = '';
  async function load() {
    try {
      const r = await api('/api/inbox');
      const key = JSON.stringify([r.announcements.map((a) => [a.id, a.unread]), r.messages.map((m) => [m.id, m.unread])]);
      if (key !== sig) {
        sig = key;
        $('#ann').innerHTML = r.announcements.length ? r.announcements.map((a) => `<article class="ann${a.unread ? ' new' : ''}">
          <h4>${a.unread ? '<span class="chip warn">Nouveau</span> ' : ''}${esc(a.title)}</h4><p>${nl(a.body)}</p><time>${fmtWhen(a.created_at)}</time></article>`).join('')
          : '<p class="muted">Aucune annonce pour le moment.</p>';
        const th = $('#thread'); th.innerHTML = bubbles(r.messages, 'user'); stickBottom(th);
      }
      if (r.announcements.some((a) => a.unread) || r.messages.some((m) => m.unread)) {
        await api('/api/inbox/read', { method: 'POST' });
        refreshUnread();
      }
    } catch (e) { if (e.status !== 401) toast(e.message, 'bad'); }
  }
  $('#mf').onsubmit = async (ev) => {
    ev.preventDefault();
    const t = $('#mt').value.trim();
    if (!t) return;
    $('#ms').disabled = true;
    try { await api('/api/inbox/messages', { method: 'POST', body: { body: t } }); $('#mt').value = ''; sig = ''; await load(); }
    catch (e) { toast(e.message, 'bad'); }
    finally { $('#ms').disabled = false; }
  };
  await load(); every(15000, load);
}

async function adminInbox() {
  let view = 'conv', thread = state.openThread || null;
  state.openThread = null;
  $('#main').innerHTML = '<h2>Messages</h2><div id="ft"></div><div id="box" class="stack"></div>';
  const tabs = () => { $('#ft').innerHTML = thread ? '' : filterTabs([['conv', 'Boîte de réception'], ['ann', 'Annonces'], ['wel', 'Bienvenue']], view, 'v'); $$('#ft [data-v]').forEach((b) => (b.onclick = () => { view = b.dataset.v; draw(); })); };

  async function drawConversations() {
    try {
      const { conversations } = await api('/api/admin/conversations');
      $('#box').innerHTML = conversations.length ? `<div class="list cols">${conversations.map((c) => `<button class="card item conv${c.unread ? ' new' : ''}" data-uid="${c.id}" data-name="${esc(c.name)}">
        <h3>${esc(c.name)} <span class="chip">${c.role === 'driver' ? 'Chauffeur' : 'Client'}</span>${c.unread ? `<span class="chip warn">${c.unread} non lu${c.unread > 1 ? 's' : ''}</span>` : ''}</h3>
        <p class="muted">${c.last_sender === 'admin' ? 'Vous : ' : ''}${esc(c.last_body.slice(0, 90))}</p><time>${fmtWhen(c.last_at)}</time></button>`).join('')}</div>`
        : empty('✉️', 'Boîte vide', "Les messages des utilisateurs arriveront ici. Pour écrire à quelqu'un, ouvrez l'onglet Utilisateurs.");
      $$('#box [data-uid]').forEach((b) => (b.onclick = () => { thread = { id: +b.dataset.uid, name: b.dataset.name }; draw(); }));
    } catch (e) { if (e.status !== 401) toast(e.message, 'bad'); }
  }

  async function drawThread() {
    $('#box').innerHTML = `<button class="btn btn-ghost btn-sm" id="back">← Retour</button>
      <section class="card stack"><h3>💬 ${esc(thread.name)}</h3><div id="thread" class="thread tall"></div>
      <form id="mf" class="msgform"><textarea id="mt" maxlength="1000" rows="2" placeholder="Votre réponse…" aria-label="Votre réponse"></textarea><button class="btn btn-primary" id="ms">Envoyer</button></form></section>`;
    $('#back').onclick = () => { thread = null; draw(); };
    let sig = '';
    async function load() {
      try {
        const r = await api(`/api/admin/conversations/${thread.id}`);
        const key = r.messages.map((m) => m.id).join(',');
        if (key !== sig) { sig = key; const th = $('#thread'); th.innerHTML = bubbles(r.messages, 'admin'); stickBottom(th); }
        refreshUnread();
      } catch (e) { if (e.status !== 401) toast(e.message, 'bad'); }
    }
    $('#mf').onsubmit = async (ev) => {
      ev.preventDefault();
      const t = $('#mt').value.trim();
      if (!t) return;
      $('#ms').disabled = true;
      try { await api(`/api/admin/conversations/${thread.id}`, { method: 'POST', body: { body: t } }); $('#mt').value = ''; sig = ''; await load(); }
      catch (e) { toast(e.message, 'bad'); }
      finally { $('#ms').disabled = false; }
    };
    await load(); every(10000, load);
  }

  async function drawWelcome() {
    let w = { client: '', driver: '' };
    try { w = await api('/api/admin/welcome'); } catch (e) { toast(e.message, 'bad'); }
    $('#box').innerHTML = `<section class="card stack"><h3>👋 Message de bienvenue automatique</h3>
      <p class="muted">Envoyé dans la messagerie de chaque <b>nouvel</b> inscrit, dès la création de son compte. Laissez vide pour ne rien envoyer. Écrivez <b>{prenom}</b> pour insérer son prénom.</p>
      <form id="wf" class="stack">
        <label>Aux nouveaux clients<textarea id="wc" maxlength="800" rows="5" placeholder="Ex. Bienvenue {prenom} sur Sunrise Space ! Envoyez votre demande de course : un chauffeur proche vous répondra.">${esc(w.client)}</textarea></label>
        <label>Aux nouveaux chauffeurs<textarea id="wd" maxlength="800" rows="5" placeholder="Ex. Bienvenue {prenom} ! Votre profil sera vérifié par l'équipe avant de recevoir des demandes.">${esc(w.driver)}</textarea></label>
        <button class="btn btn-primary btn-block" id="wsave">Enregistrer</button></form></section>`;
    $('#wf').onsubmit = async (e) => {
      e.preventDefault();
      try { await api('/api/admin/welcome', { method: 'PUT', body: { client: $('#wc').value, driver: $('#wd').value } }); toast('Message de bienvenue enregistré ✅'); }
      catch (err) { toast(err.message, 'bad'); }
    };
  }

  async function drawAnnouncements() {
    $('#box').innerHTML = `<section class="card stack"><h3>📣 Nouvelle annonce</h3>
      <p class="muted">Elle apparaîtra dans la boîte de réception des personnes choisies, avec une pastille « non lu ».</p>
      <form id="af" class="stack"><label>Destinataires<select id="aud"><option value="all">Tout le monde</option><option value="client">Clients</option><option value="driver">Chauffeurs</option></select></label>
      <label>Titre<input id="at" maxlength="80" placeholder="Ex. La phase test commence"></label>
      <label>Message<textarea id="ab" maxlength="1500" rows="4" placeholder="Votre information…"></textarea></label>
      <button class="btn btn-primary btn-block" id="as">Envoyer l'annonce</button></form></section>
      <h3>Annonces envoyées</h3><div id="al" class="list"></div>`;
    async function list() {
      try {
        const { announcements } = await api('/api/admin/announcements');
        $('#al').innerHTML = announcements.length ? announcements.map((a) => `<article class="card item"><h3>${esc(a.title)} <span class="chip">${esc(a.audience_label)}</span></h3>
          <p>${nl(a.body)}</p><p class="muted">${fmtWhen(a.created_at)} · lue par ${a.reads} / ${a.audience_size}</p>
          <div class="actions"><button class="btn btn-danger btn-sm" data-del="${a.id}">Supprimer</button></div></article>`).join('')
          : '<p class="muted">Aucune annonce envoyée.</p>';
      } catch (e) { if (e.status !== 401) toast(e.message, 'bad'); }
    }
    $('#af').onsubmit = async (ev) => {
      ev.preventDefault();
      $('#as').disabled = true;
      try {
        await api('/api/admin/announcements', { method: 'POST', body: { audience: $('#aud').value, title: $('#at').value, body: $('#ab').value } });
        $('#at').value = ''; $('#ab').value = ''; toast('Annonce envoyée'); list();
      } catch (e) { toast(e.message, 'bad'); }
      finally { $('#as').disabled = false; }
    };
    $('#al').addEventListener('click', async (e) => {
      const b = e.target.closest('[data-del]');
      if (!b || !confirm('Supprimer cette annonce ? Elle disparaîtra des boîtes de réception.')) return;
      try { await api(`/api/admin/announcements/${b.dataset.del}`, { method: 'DELETE' }); toast('Annonce supprimée'); list(); }
      catch (err) { toast(err.message, 'bad'); }
    });
    await list();
  }

  function draw() {
    clearTimers(); tabs();
    if (thread) return drawThread();
    if (view === 'wel') return drawWelcome();
    if (view === 'ann') return drawAnnouncements();
    drawConversations(); every(15000, drawConversations);
  }
  draw();
}

function endSplash() { const sp = document.getElementById('splash'); if (sp) sp.remove(); }
async function boot() {
  const sp = document.getElementById('splash');
  if (sp) { sp.addEventListener('pointerdown', endSplash, { once: true }); setTimeout(endSplash, 3200); }
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
    // Les notifications de demande restent affichées jusqu'à l'ouverture de l'application : on les efface à ce moment-là
    const clearNotifs = () => navigator.serviceWorker.getRegistration().then((r) => r && r.getNotifications().then((l) => l.forEach((n) => n.close()))).catch(() => {});
    clearNotifs();
    document.addEventListener('visibilitychange', () => { if (!document.hidden) clearNotifs(); });
    navigator.serviceWorker.addEventListener('message', (e) => { if (e.data && e.data.type === 'push') { if (state.onPush) state.onPush(); checkIncomingCall(); if (e.data.urgent && state.user && state.user.role === 'admin') startAlarm(false, state.user.scope === 'validator' ? '🔔 Chauffeur à valider !' : '🔔 Nouveau chauffeur ou message !'); } });
  }
  try { state.meta = await api('/api/meta'); }
  catch { state.meta = { communes: [], report_reasons: {}, default_center: { lat: 5.36, lng: -4.0083 } }; }
  if (state.token) {
    try { const r = await api('/api/me'); state.user = r.user; state.driver = r.driver; }
    catch (e) { if (e.status === 401 || e.status === 403) { clearToken(); state.token = null; } }
  }
  render();
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
else boot();
