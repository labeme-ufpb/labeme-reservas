/* ============================================================
   db.js — Camada de persistência (v11 — Firebase)
   - Firestore como banco único (todos os usuários veem os mesmos dados)
   - window.db continua sendo o espelho em memória usado pelas telas;
     saveDB() descobre o que mudou e grava só esses documentos
   - Fotos (data:image/…) vão para a coleção photos (plano gratuito,
     sem Cloud Storage); o documento guarda só a referência "photo:<id>"
     e cada aparelho baixa a foto uma vez e guarda em cache
   - E-mail e telefone ficam em contacts/{uid} (LGPD): só o próprio
     usuário e a equipe leem; na tela continuam em window.db.users
   - Atualização em tempo real: mudanças feitas em outro aparelho
     chegam por onSnapshot e redesenham a tela atual
   ============================================================ */

const SESSION_KEY = 'labeme_session_v10';   // mantido por compatibilidade (sessão agora é do Firebase Auth)
const SCHEMA_VERSION = 11;
const COLLECTIONS = ['users', 'resources', 'reservations', 'stock', 'messages', 'announcements', 'maintenance', 'waitlist'];

const DEFAULT_SETTINGS = {
  minAdvanceHours: 24,
  maxAdvanceDays: 30,
  maxActivePerUser: 6,          // reservas futuras simultâneas por usuário (0 = sem limite)
  allowWeekends: false,
  closedDates: [],              // feriados / recessos (AAAA-MM-DD)
  notifyInApp: true,
  labName: 'LABEME — UFPB',
  adminEmail: 'labeme.ufpb@gmail.com',
  turnoManha: { start: '08:00', end: '12:00' },
  turnoTarde: { start: '14:00', end: '17:00' },
  autoApproveCategories: ['mestrado','doutorado','prof_depto','prof_externo','tecnico'],
  labRules: 'Uso obrigatório de EPI (jaleco, óculos, calçado fechado). Equipamentos de grande porte somente com técnico presente. Limpe e devolva o equipamento e a bancada nas mesmas condições em que recebeu. Comunique imediatamente qualquer dano ou mau funcionamento à equipe técnica.'
};

function emptyDB() {
  return {
    schema: SCHEMA_VERSION,
    users: [], resources: [], reservations: [], messages: [], stock: [], announcements: [], maintenance: [], waitlist: [], passwordResets: [],
    settings: JSON.parse(JSON.stringify(DEFAULT_SETTINGS))
  };
}

function normalizeSettings(s) {
  const out = Object.assign(JSON.parse(JSON.stringify(DEFAULT_SETTINGS)), s || {});
  if (!Array.isArray(out.closedDates)) out.closedDates = [];
  if (!Array.isArray(out.autoApproveCategories)) out.autoApproveCategories = DEFAULT_SETTINGS.autoApproveCategories.slice();
  return out;
}
// Valores padrão por coleção (aplicados antes de comparar, para não gerar gravações fantasmas)
function normalizeDoc(c, d) {
  if (c === 'resources') {
    if (!d.status) d.status = 'available';
    if (d.active === undefined) d.active = true;
    if (!d.totalQuantity) d.totalQuantity = 1;
  } else if (c === 'users') {
    if (d.active === undefined) d.active = true;
    if (!d.role) d.role = 'user';
  } else if (c === 'reservations') {
    if (!Array.isArray(d.history)) d.history = [{ at: d.createdAt || Date.now(), by: d.userId, action: 'created', status: d.status }];
    if (!d.quantity) d.quantity = 1;
  }
  return d;
}
function normalizeDB(d) {
  const out = Object.assign(emptyDB(), d || {});
  ['users','resources','reservations','messages','stock','announcements','maintenance','waitlist','passwordResets'].forEach(k => { if (!Array.isArray(out[k])) out[k] = []; });
  out.settings = normalizeSettings(out.settings);
  COLLECTIONS.forEach(c => out[c].forEach(x => normalizeDoc(c, x)));
  out.schema = SCHEMA_VERSION;
  return out;
}

/* ---------- Firebase ---------- */
let fb = null;
function initFirebase() {
  if (fb) return fb;
  const app = firebase.initializeApp(FIREBASE_CONFIG);
  const auth = firebase.auth();
  auth.languageCode = 'pt-BR';
  fb = { app, auth, fs: firebase.firestore() };
  return fb;
}

// JSON com chaves ordenadas: compara documentos sem depender da ordem dos campos
function stableStringify(v) {
  return JSON.stringify(v, (k, val) => (val && typeof val === 'object' && !Array.isArray(val))
    ? Object.keys(val).sort().reduce((o, key) => { o[key] = val[key]; return o; }, {})
    : val);
}

const _sync = { unsubs: [], known: {}, pending: {}, settingsKnown: null, ready: false, uid: null, msg: { to: new Map(), from: new Map() },
  contacts: new Map(), legacyContact: new Set() };
const CONTACT_FIELDS = ['email', 'phone'];
const _refreshSoon = debounce(() => { if (typeof onExternalDataChange === 'function') onExternalDataChange(); }, 120);

/* Configurações públicas (normas exibidas no cadastro, antes do login) */
async function loadPublicSettings() {
  try {
    const snap = await fb.fs.doc('settings/global').get();
    window.db.settings = normalizeSettings(snap.exists ? snap.data() : {});
  } catch (e) { console.warn('Configurações indisponíveis:', e.message); }
}

/* Liga os ouvintes em tempo real. Resolve quando todas as coleções chegaram pela 1ª vez. */
function startSync(uid) {
  stopSync();
  _sync.uid = uid; _sync.ready = false;
  COLLECTIONS.forEach(c => { _sync.known[c] = new Map(); _sync.pending[c] = new Map(); });
  _sync.msg = { to: new Map(), from: new Map() };
  _sync.contacts = new Map(); _sync.legacyContact = new Set();
  const firsts = [];
  const watch = (key, ref, apply) => firsts.push(new Promise(resolve => {
    let first = true;
    _sync.unsubs.push(ref.onSnapshot(snap => {
      apply(snap);
      if (first) { first = false; resolve(); } else if (_sync.ready) _refreshSoon();
    }, err => {
      console.error('Sincronização (' + key + '):', err);
      if (first) { first = false; resolve(); }
      if (err.code === 'permission-denied' && _sync.ready) toast('Sem permissão para ler parte dos dados. Entre novamente.', 'error');
    }));
  }));

  watch('settings', fb.fs.doc('settings/global'), snap => {
    window.db.settings = normalizeSettings(snap.exists ? snap.data() : {});
    _sync.settingsKnown = stableStringify(window.db.settings);
  });
  ['users', 'resources', 'reservations', 'stock', 'announcements', 'maintenance', 'waitlist'].forEach(c =>
    watch(c, fb.fs.collection(c), snap => _applyCollection(c, snap.docs.map(d => Object.assign({}, d.data(), { id: d.id })))));
  // Mensagens: cada pessoa só lê as próprias (enviadas e recebidas)
  const applyMsgs = () => _applyCollection('messages', [...new Map([..._sync.msg.from, ..._sync.msg.to]).values()]);
  watch('msg-to', fb.fs.collection('messages').where('toUserId', '==', uid), snap => {
    _sync.msg.to = new Map(snap.docs.map(d => [d.id, Object.assign({}, d.data(), { id: d.id })])); applyMsgs();
  });
  watch('msg-from', fb.fs.collection('messages').where('fromUserId', '==', uid), snap => {
    _sync.msg.from = new Map(snap.docs.map(d => [d.id, Object.assign({}, d.data(), { id: d.id })])); applyMsgs();
  });
  // Contatos (e-mail/telefone): a equipe lê todos; cada usuário, só o próprio
  return Promise.all(firsts).then(() => {
    const me = getUser(uid);
    const staff = me && me.active !== false && (me.role === 'admin' || me.role === 'technician');
    return new Promise(resolve => {
      let first = true;
      const done = () => { if (first) { first = false; resolve(); } };
      const onErr = err => { console.warn('Contatos:', err.code || err); done(); };
      const ref = staff ? fb.fs.collection('contacts') : fb.fs.doc('contacts/' + uid);
      _sync.unsubs.push(ref.onSnapshot(snap => {
        const docs = staff ? snap.docs : (snap.exists ? [snap] : []);
        _sync.contacts = new Map(docs.filter(d => isSafeId(d.id)).map(d => [d.id, { email: String(d.data().email || ''), phone: String(d.data().phone || '') }]));
        _mergeContacts();
        if (!first && _sync.ready) _refreshSoon();
        done();
      }, onErr));
    });
  }).then(() => { _sync.ready = true; });
}

/* Junta e-mail/telefone (de contacts) aos usuários da tela, sem gerar gravação */
function _mergeContacts(list = window.db.users) {
  list.forEach(u => {
    const c = _sync.contacts.get(u.id);
    if (c) { u.email = c.email; u.phone = c.phone; }
    if (_sync.known.users && list === window.db.users) _sync.known.users.set(u.id, stableStringify(u));
  });
}

/* Defesa extra no navegador: documentos com ID ou campos fora do formato esperado são ignorados
   (as regras do servidor já recusam, mas dados antigos ou adulterados não chegam à tela). */
const _HHMM = /^[0-2]\d:[0-5]\d$/, _ISO = /^\d{4}-[0-1]\d-[0-3]\d$/;
function sanitizeDoc(c, d) {
  if (!d || !isSafeId(d.id)) return null;
  if (c === 'reservations') {
    if (!isSafeId(d.userId) || !isSafeId(d.resourceId) || !_ISO.test(d.date || '')) return null;
    if (!['turno', 'slot', 'days'].includes(d.mode)) return null;
    d.slot = d.slot && typeof d.slot === 'object' ? d.slot : {};
    if (d.mode === 'slot' && !(_HHMM.test(d.slot.start || '') && _HHMM.test(d.slot.end || ''))) return null;
    if (d.mode === 'turno' && !['manha', 'tarde'].includes(d.slot.turno)) d.slot = { turno: 'manha' };
    if (d.mode === 'days' && !_ISO.test(d.endDate || '')) return null;
    d.quantity = Math.max(1, Math.min(1000, parseInt(d.quantity, 10) || 1));
    if (!RES_STATUS[d.status]) return null;
    if (!Array.isArray(d.history)) d.history = [];
  } else if (c === 'messages') {
    if (!isSafeId(d.fromUserId) || !isSafeId(d.toUserId)) return null;
    d.body = String(d.body == null ? '' : d.body).slice(0, 4000);
    d.sentAt = Number(d.sentAt) || 0;
    if ('system' in d) d.system = d.system === true;
  } else if (c === 'stock') {
    if (d.quantity != null && !Number.isFinite(Number(d.quantity))) d.quantity = null;
    ['name', 'type', 'unit', 'location', 'notes', 'professorName', 'advisee'].forEach(k => { if (d[k] != null) d[k] = String(d[k]); });
  } else if (c === 'resources') {
    d.totalQuantity = Math.max(1, parseInt(d.totalQuantity, 10) || 1);
    if (d.maxDays != null) d.maxDays = Math.max(1, Math.min(90, parseInt(d.maxDays, 10) || 7));
    d.name = String(d.name || '');
    if (d.calibrationDue != null && !_ISO.test(d.calibrationDue)) delete d.calibrationDue;
    if (d.videoId != null && !/^[A-Za-z0-9_-]{11}$/.test(d.videoId)) delete d.videoId;
    if (d.fixedBlocks != null) d.fixedBlocks = typeof cleanFixedBlocks === 'function' ? cleanFixedBlocks(d.fixedBlocks) : [];
  } else if (c === 'maintenance') {
    if (!isSafeId(d.resourceId) || !['problema', 'manutencao', 'calibracao', 'outro'].includes(d.kind) || !_ISO.test(d.date || '')) return null;
    d.status = d.status === 'aberto' ? 'aberto' : 'resolvido';
    d.description = String(d.description || '').slice(0, 2000);
    ['provider', 'certificate', 'resolution'].forEach(k => { if (d[k] != null) d[k] = String(d[k]); });
    if (d.nextDue != null && !_ISO.test(d.nextDue)) delete d.nextDue;
  } else if (c === 'waitlist') {
    if (!isSafeId(d.userId) || !isSafeId(d.resourceId) || !_ISO.test(d.date || '')) return null;
    if (!['turno', 'slot', 'days'].includes(d.mode)) return null;
    d.slot = d.slot && typeof d.slot === 'object' ? d.slot : {};
    if (d.mode === 'slot' && !(_HHMM.test(d.slot.start || '') && _HHMM.test(d.slot.end || ''))) return null;
    if (d.mode === 'turno' && !['manha', 'tarde'].includes(d.slot.turno)) return null;
    if (d.mode === 'days' && !_ISO.test(d.endDate || '')) return null;
    d.quantity = Math.max(1, Math.min(1000, parseInt(d.quantity, 10) || 1));
    d.createdAt = Number(d.createdAt) || 0;
  } else if (c === 'announcements') {
    d.title = String(d.title || '').slice(0, 120);
    d.body = String(d.body || '').slice(0, 3000);
    if (!d.title || !d.body) return null;
    d.level = d.level === 'important' ? 'important' : 'info';
    d.active = d.active !== false;
    d.createdAt = Number(d.createdAt) || 0;
    if (d.expiresAt != null && !_ISO.test(d.expiresAt)) delete d.expiresAt;
  } else if (c === 'users') {
    d.name = String(d.name || '');
    if ('seenAnnouncements' in d && !Array.isArray(d.seenAnnouncements)) d.seenAnnouncements = [];
    if ('email' in d || 'phone' in d) _sync.legacyContact.add(d.id);   // cadastro antigo: migrar para contacts
  }
  return d;
}

function _applyCollection(c, docs) {
  docs = docs.map(d => sanitizeDoc(c, d)).filter(Boolean);
  docs.forEach(d => normalizeDoc(c, d));
  if (c === 'users') _mergeContacts(docs);
  _sync.known[c] = new Map(docs.map(d => [d.id, stableStringify(d)]));
  // Documentos ainda enviando foto continuam visíveis com a versão local
  _sync.pending[c].forEach((obj, id) => {
    const i = docs.findIndex(d => d.id === id);
    if (i >= 0) docs[i] = obj; else docs.push(obj);
    _sync.known[c].set(id, stableStringify(obj));
  });
  window.db[c] = docs;
}

function stopSync() {
  _sync.unsubs.forEach(u => { try { u(); } catch (_) {} });
  _sync.unsubs = []; _sync.ready = false; _sync.uid = null;
}
function isSynced() { return _sync.ready; }

/* Grava o que mudou desde o último estado conhecido do servidor */
function saveDB() {
  if (!fb || !_sync.ready) { console.warn('saveDB antes da sincronização — ignorado'); return true; }
  COLLECTIONS.forEach(c => {
    const known = _sync.known[c], seen = new Set();
    (window.db[c] || []).forEach(obj => {
      if (!obj || !obj.id || !isSafeId(obj.id)) return;
      seen.add(obj.id);
      const s = stableStringify(obj);
      if (known.get(obj.id) !== s) { known.set(obj.id, s); _writeDoc(c, obj); }
    });
    [...known.keys()].forEach(id => {
      if (seen.has(id)) return;
      known.delete(id);
      fb.fs.collection(c).doc(id).delete().catch(_reportWriteError);
    });
  });
  const s = stableStringify(window.db.settings);
  if (s !== _sync.settingsKnown) {
    _sync.settingsKnown = s;
    fb.fs.doc('settings/global').set(JSON.parse(JSON.stringify(window.db.settings))).catch(_reportWriteError);
  }
  return true;
}

async function _writeDoc(c, obj) {
  const id = obj.id;
  try {
    let data = JSON.parse(JSON.stringify(obj));   // remove undefined e referências
    if (_hasDataUrl(data)) {
      _sync.pending[c].set(id, obj);
      await _storePhotos(data, obj);
      _sync.pending[c].delete(id);
      _sync.known[c].set(id, stableStringify(obj));
    }
    if (c === 'users') return await _writeUser(data);
    await fb.fs.collection(c).doc(id).set(data);
  } catch (e) {
    _sync.pending[c].delete(id);
    _reportWriteError(e);
  }
}

function _hasDataUrl(v) {
  if (typeof v === 'string') return v.startsWith('data:image/');
  if (v && typeof v === 'object') return Object.values(v).some(_hasDataUrl);
  return false;
}
// Grava cada foto embutida como documento da coleção photos e troca, no dado e na tela, por "photo:<id>"
async function _storePhotos(data, live) {
  for (const k of Object.keys(data)) {
    const v = data[k];
    if (typeof v === 'string' && v.startsWith('data:image/')) {
      const ref = await storePhoto(v);
      data[k] = ref;
      if (live && live[k] === v) live[k] = ref;
    } else if (v && typeof v === 'object') {
      await _storePhotos(v, live && typeof live[k] === 'object' ? live[k] : null);
    }
  }
}
async function storePhoto(dataUrl) {
  const pid = uid('ph');
  await fb.fs.collection('photos').doc(pid).set({ data: dataUrl, owner: fb.auth.currentUser.uid, createdAt: Date.now() });
  photoCachePut(pid, dataUrl);
  // v11.37: miniatura junto (listas e cartões baixam só ela)
  try {
    const t = await makeThumb(dataUrl);
    if (t) { thumbCachePut(pid, t); await fb.fs.collection('thumbs').doc(pid).set({ data: t, createdAt: Date.now() }); }
  } catch (e) { console.warn('Miniatura', pid, e.code || e); }
  return 'photo:' + pid;
}

/* Usuário: dados gerais em users/{uid}; e-mail e telefone em contacts/{uid} */
async function _writeUser(data) {
  const id = data.id;
  const contact = { email: String(data.email || '').toLowerCase(), phone: String(data.phone || '') };
  CONTACT_FIELDS.forEach(k => delete data[k]);
  await fb.fs.collection('users').doc(id).set(data);
  const prev = _sync.contacts.get(id);
  if (contact.email && (!prev || prev.email !== contact.email || prev.phone !== contact.phone)) {
    // e-mail só muda pela coordenação; o próprio usuário altera apenas o telefone
    const patch = prev && prev.email === contact.email && !isAdmin() ? { phone: contact.phone } : contact;
    await fb.fs.collection('contacts').doc(id).set(patch, { merge: true });
    _sync.contacts.set(id, contact);
  }
  _sync.legacyContact.delete(id);
}

/* ---------- Fotos sob demanda ----------
   v11.37: listas, cartões e avatares usam a MINIATURA (thumbs/{pid}, até 400 px, ~25 KB), guardada no aparelho
   (localStorage "t:<pid>"); a foto original (photos/{pid}, 150–250 KB) só é baixada quando aparece grande ou é
   ampliada, e fica só na memória. Antes as originais iam para o localStorage, que no celular enche com ~30 fotos —
   aí tudo era baixado de novo a cada visita e as imagens demoravam ou ficavam em branco.
   Se a miniatura ainda não existe, o aparelho baixa a original, gera a miniatura e (equipe ou dono da foto) grava. */
const _photoMem = new Map(), _thumbMem = new Map(), _photoLoading = new Set();
const PHOTO_PLACEHOLDER = 'assets/blank.gif';
const THUMB_MAX = 400, THUMB_Q = 0.72;
const _DATA_IMG = /^data:image\/(png|jpe?g|webp);base64,[A-Za-z0-9+/=]+$/;
function _lsGet(k) { try { return localStorage.getItem(k); } catch (_) { return null; } }
function _lsSet(k, v) { try { localStorage.setItem(k, v); return true; } catch (_) { return false; } }
function purgeLegacyPhotoCache() {
  try { Object.keys(localStorage).filter(k => k.startsWith('ph:')).forEach(k => localStorage.removeItem(k)); } catch (_) {}
}
// uma vez por aparelho: as originais antigas saem do localStorage para dar lugar às miniaturas
if (_lsGet('labemePhotoCache') !== '2') { purgeLegacyPhotoCache(); _lsSet('labemePhotoCache', '2'); }

function photoCachePut(pid, data) { _photoMem.set(pid, data); }
function photoCacheGet(pid) { return _photoMem.get(pid) || null; }
function thumbCachePut(pid, data) {
  _thumbMem.set(pid, data);
  if (!_lsSet('t:' + pid, data)) { purgeLegacyPhotoCache(); _lsSet('t:' + pid, data); }
}
function thumbCacheGet(pid) {
  if (_thumbMem.has(pid)) return _thumbMem.get(pid);
  const v = _lsGet('t:' + pid);
  if (v) { _thumbMem.set(pid, v); return v; }
  return null;
}
function makeThumb(dataUrl) {
  return new Promise(resolve => {
    const img = new Image();
    img.onload = () => {
      try {
        const sc = Math.min(1, THUMB_MAX / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
        const w = Math.max(1, Math.round(img.naturalWidth * sc)), h = Math.max(1, Math.round(img.naturalHeight * sc));
        const c = document.createElement('canvas'); c.width = w; c.height = h;
        const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, w, h); x.drawImage(img, 0, 0, w, h);
        const out = c.toDataURL('image/jpeg', THUMB_Q);
        resolve(out.length < dataUrl.length ? out : dataUrl.startsWith('data:image/jpeg') && dataUrl.length <= 150000 ? dataUrl : out);
      } catch (_) { resolve(null); }
    };
    img.onerror = () => resolve(null);
    img.src = dataUrl;
  });
}
async function _fetchOriginal(pid) {
  const snap = await fb.fs.collection('photos').doc(pid).get();
  const d = snap.exists ? snap.data() : null;
  return d && typeof d.data === 'string' && _DATA_IMG.test(d.data) ? { data: d.data, owner: d.owner } : null;
}
async function loadThumb(pid) {
  const hit = thumbCacheGet(pid); if (hit) return hit;
  try {
    const s = await fb.fs.collection('thumbs').doc(pid).get();
    const d = s.exists ? s.data().data : null;
    if (typeof d === 'string' && _DATA_IMG.test(d)) { thumbCachePut(pid, d); return d; }
  } catch (_) { /* sem miniatura acessível: gera a partir da original */ }
  const orig = photoCacheGet(pid) ? { data: photoCacheGet(pid) } : await _fetchOriginal(pid);
  if (!orig) return null;
  photoCachePut(pid, orig.data);
  const t = await makeThumb(orig.data);
  if (!t) return orig.data;
  thumbCachePut(pid, t);
  const me = fb.auth.currentUser && fb.auth.currentUser.uid;
  if (me && (_isStaffRole() || orig.owner === me)) fb.fs.collection('thumbs').doc(pid).set({ data: t, createdAt: Date.now() }).catch(() => {});
  return t;
}
function _isStaffRole() { try { const u = typeof realCurrentUser === 'function' ? realCurrentUser() : currentUser(); return !!u && (u.role === 'admin' || u.role === 'technician'); } catch (_) { return false; } }
function _fillPlaceholders(pid, kind, data) {
  document.querySelectorAll(`img[src="${PHOTO_PLACEHOLDER}?${kind}=${pid}"]`).forEach(img => { img.src = data; });
}
// Chamado por safeImg: devolve a imagem se já está no aparelho; senão um marcador e busca em segundo plano.
// full = foto original (telas de detalhe); padrão = miniatura (listas, cartões, avatares).
function photoSrc(pid, full = false) {
  const thumb = thumbCacheGet(pid);
  if (!full && thumb) return thumb;
  const orig = photoCacheGet(pid); if (orig) return orig;
  if (full && thumb) {
    // tela de detalhe: mostra a miniatura na hora e troca pela original quando ela chega (só dentro da janela)
    if (fb && fb.auth.currentUser && !_photoLoading.has('f' + pid)) {
      _photoLoading.add('f' + pid);
      loadPhotoNow(pid).then(d => {
        if (d) document.querySelectorAll('#modalOverlay img').forEach(img => { if (img.getAttribute('src') === thumb) img.src = d; });
      }).finally(() => _photoLoading.delete('f' + pid));
    }
    return thumb;
  }
  const kind = full ? 'f' : 't', key = kind + pid;
  if (fb && fb.auth.currentUser && !_photoLoading.has(key)) {
    _photoLoading.add(key);
    (full ? loadPhotoNow(pid) : loadThumb(pid))
      .then(d => { if (d) _fillPlaceholders(pid, kind, d); })
      .catch(e => console.warn('Foto', pid, e.code || e))
      .finally(() => _photoLoading.delete(key));
  }
  return `${PHOTO_PLACEHOLDER}?${kind}=${pid}`;
}

/* Foto original (para mostrar grande ou ampliar): memória ou busca agora */
async function loadPhotoNow(pid) {
  const hit = photoCacheGet(pid); if (hit) return hit;
  try {
    const o = await _fetchOriginal(pid);
    if (o) { photoCachePut(pid, o.data); return o.data; }
  } catch (e) { console.warn('Foto', pid, e.code || e); }
  return '';
}

/* Coordenação: gera as miniaturas que faltam (rodar uma vez no console: buildMissingThumbs()) */
async function buildMissingThumbs() {
  const refs = new Set();
  const add = v => { if (typeof v === 'string' && /^photo:[A-Za-z0-9_-]{1,64}$/.test(v)) refs.add(v.slice(6)); };
  (window.db.resources || []).forEach(r => add(r.photo));
  (window.db.stock || []).forEach(x => add(x.photo));
  (window.db.users || []).forEach(u => add(u.avatar));
  (window.db.maintenance || []).forEach(m => add(m.photo));
  let made = 0, had = 0, fail = 0;
  for (const pid of refs) {
    try {
      const s = await fb.fs.collection('thumbs').doc(pid).get();
      if (s.exists) { had++; continue; }
      const o = await _fetchOriginal(pid); if (!o) { fail++; continue; }
      const t = await makeThumb(o.data); if (!t) { fail++; continue; }
      await fb.fs.collection('thumbs').doc(pid).set({ data: t, createdAt: Date.now() });
      thumbCachePut(pid, t); made++;
    } catch (e) { fail++; console.warn('Miniatura', pid, e.code || e); }
  }
  return { fotos: refs.size, criadas: made, jaExistiam: had, falhas: fail };
}

let _lastWriteErr = 0;
function _reportWriteError(e) {
  console.error('Falha ao gravar:', e);
  if (Date.now() - _lastWriteErr < 3000) return;
  _lastWriteErr = Date.now();
  toast(e && e.code === 'permission-denied'
    ? 'Você não tem permissão para esta alteração — ela foi desfeita.'
    : 'Não foi possível salvar no servidor. Verifique a internet e tente de novo.', 'error');
}

// Grava um documento direto (cadastro do próprio perfil, contas criadas pela coordenação)
async function writeDocNow(c, obj) {
  const data = JSON.parse(JSON.stringify(obj));
  if (_hasDataUrl(data)) await _storePhotos(data, obj);
  const full = Object.assign({}, data);
  if (c === 'users') await _writeUser(data);
  else await fb.fs.collection(c).doc(obj.id).set(data);
  if (_sync.known[c]) _sync.known[c].set(obj.id, stableStringify(normalizeDoc(c, full)));
}

/* Carga inicial: inventário real e configurações completas (só a coordenação grava) */
async function ensureInitialData() {
  if (!isAdmin()) return;
  if (!window.db.resources.length && (window.LABEME_CATALOG || []).length) {
    const batch = fb.fs.batch();
    window.LABEME_CATALOG.forEach(c => batch.set(fb.fs.collection('resources').doc(c.id), JSON.parse(JSON.stringify(normalizeDoc('resources', { ...c })))));
    await batch.commit();
    toast(`Inventário carregado: ${window.LABEME_CATALOG.length} equipamentos.`, 'success');
  }
  // Grava os campos de configuração que ainda não existiam no banco
  const snap = await fb.fs.doc('settings/global').get();
  const cur = snap.exists ? snap.data() : {};
  const missing = Object.keys(DEFAULT_SETTINGS).filter(k => cur[k] === undefined);
  if (missing.length) await fb.fs.doc('settings/global').set(JSON.parse(JSON.stringify(window.db.settings)), { merge: true });
  // Migração única: a nova categoria "Graduação com vínculo" entra na lista de aprovação automática
  const done = Array.isArray(cur.migrations) ? cur.migrations : [];
  if (!done.includes('graduacao_vinculo')) {
    const list = Array.isArray(cur.autoApproveCategories) ? cur.autoApproveCategories.slice() : AUTO_APPROVE_CATEGORIES.slice();
    if (!list.includes('graduacao_vinculo')) list.unshift('graduacao_vinculo');
    await fb.fs.doc('settings/global').set({ autoApproveCategories: list, migrations: done.concat('graduacao_vinculo') }, { merge: true });
    done.push('graduacao_vinculo');
  }
  // Migração única (LGPD): e-mail e telefone saem de users e vão para contacts
  if (_sync.legacyContact.size) {
    let n = 0;
    for (const id of [..._sync.legacyContact]) {
      const u = getUser(id); if (!u) continue;
      try { await _writeUser(JSON.parse(JSON.stringify(u))); n++; } catch (e) { console.error('Migração de contato', id, e); }
    }
    if (n) console.info(`Contatos migrados: ${n}`);
  }
  // Migração única (plano gratuito): fotos do Cloud Storage passam para a coleção photos
  if (!done.includes('photos_firestore')) {
    const moved = await migrateStoragePhotos();
    if (moved >= 0) await fb.fs.doc('settings/global').set({ migrations: done.concat('photos_firestore') }, { merge: true });
  }
}
async function migrateStoragePhotos() {
  const isStorage = v => typeof v === 'string' && v.startsWith('https://firebasestorage.googleapis.com/');
  const jobs = [];
  [['users', 'avatar', 320], ['resources', 'photo', 900], ['stock', 'photo', 900], ['reservations', 'returnPhoto', 1024]].forEach(([c, field, max]) =>
    window.db[c].forEach(o => isStorage(o[field]) && jobs.push({ c, id: o.id, field, url: o[field], max })));
  let ok = 0, fail = 0;
  for (const j of jobs) {
    try {
      // cache: 'reload' — a foto já exibida na tela fica no cache sem o cabeçalho CORS
      const resp = await fetch(j.url, { cache: 'reload' });
      if (!resp.ok) throw new Error('HTTP ' + resp.status);
      const blob = await resp.blob();
      const ref = await storePhoto(await fileToDataURL(new File([blob], 'foto.jpg', { type: blob.type || 'image/jpeg' }), j.max, 0.8));
      // procura o objeto atual (a lista pode ter sido recarregada enquanto a foto era convertida)
      const cur = window.db[j.c].find(x => x.id === j.id);
      if (cur && cur[j.field] === j.url) { cur[j.field] = ref; saveDB(); }
      ok++;
    } catch (e) { fail++; console.error('Foto não migrada', j.id, e); }
  }
  if (ok) toast(`${ok} foto(s) transferida(s) para o banco de dados.`, 'success');
  return fail ? -1 : ok;
}

/* Conta criada pela coordenação sem trocar a sessão atual (instância secundária do Firebase) */
async function createAuthAccount(email, password) {
  const sec = firebase.apps.find(a => a.name === 'secondary') || firebase.initializeApp(FIREBASE_CONFIG, 'secondary');
  const auth = sec.auth();
  await auth.setPersistence(firebase.auth.Auth.Persistence.NONE);
  const cred = await auth.createUserWithEmailAndPassword(email, password);
  const id = cred.user.uid;
  await auth.signOut();
  return id;
}

function storageUsage() { return { bytes: 0, kb: 0, pct: 0 }; }

function uid(prefix = 'id') {
  const a = new Uint8Array(6);
  (window.crypto || {}).getRandomValues ? crypto.getRandomValues(a) : a.forEach((_, i) => a[i] = Math.random() * 256);
  return prefix + '_' + Array.from(a, b => b.toString(36).padStart(2, '0')).join('').slice(0, 10);
}

function getResource(id) { return window.db.resources.find(r => r.id === id); }
function getUser(id) { return window.db.users.find(u => u.id === id); }
function getReservation(id) { return window.db.reservations.find(r => r.id === id); }
function getStockItem(id) { return window.db.stock.find(s => s.id === id); }

/* ---------- Auditoria ---------- */
function logReservation(r, action, extra = {}) {
  if (!Array.isArray(r.history)) r.history = [];
  r.history.push({ at: Date.now(), by: (typeof currentUser === 'function' && currentUser()?.id) || 'system', action, status: r.status, ...extra });
}

/* ---------- Manutenção automática (equipe técnica e coordenação, ao abrir o sistema) ----------
   - Pendentes cuja data já passou → canceladas (expiradas sem análise)
   - v11.26: aprovadas/em uso cujo HORÁRIO DE FIM já passou (inclusive hoje) e sem foto obrigatória → concluídas
   - Com foto obrigatória e sem devolução → permanecem (aparecem como "devolução atrasada")
   Roda ao entrar e a cada minuto (app.js), para a equipe técnica e a coordenação. */
function runHousekeeping() {
  if (typeof isTechnician !== 'function' || !isTechnician()) return 0;
  const today = todayISO();
  let changed = 0;
  const now = Date.now();
  window.db.reservations.forEach(r => {
    if (r.status === 'pending') {
      if (resEnd(r) >= today) return;
      r.status = 'cancelled'; r.cancelReason = 'Expirada sem análise';
      logReservation(r, 'auto_expired'); changed++;
    } else if (['approved','in_use'].includes(r.status) && !r.returnPhotoRequired && resIsOver(r, now)) {
      r.status = 'completed'; logReservation(r, 'auto_completed'); changed++;
    }
  });
  // Lista de espera: encerra filas de datas passadas e apaga registros antigos já encerrados
  const old = Date.now() - 60 * 864e5;
  (window.db.waitlist || []).forEach(w => {
    if (w.status === 'waiting' && (w.endDate || w.date) < today) { w.status = 'expired'; w.closedAt = Date.now(); changed++; }
  });
  const before = (window.db.waitlist || []).length;
  window.db.waitlist = (window.db.waitlist || []).filter(w => w.status === 'waiting' || (w.closedAt || w.createdAt) > old);
  changed += before - window.db.waitlist.length;
  if (changed) saveDB();
  return changed;
}
function isOverdueReturn(r) {
  // v11.26: atrasada assim que passa o horário de fim (antes: só no dia seguinte)
  return r.returnPhotoRequired && ['approved','in_use'].includes(r.status) && resIsOver(r);
}

/* ---------- Backup (cópia local de segurança) ---------- */
function exportBackup() {
  const { passwordResets, ...data } = window.db;
  const json = JSON.stringify({ exportedAt: new Date().toISOString(), app: 'labeme-reservas', schema: SCHEMA_VERSION, db: data }, null, 1);
  downloadFile(`labeme-backup-${todayISO()}.json`, json, 'application/json');
  window.db.settings.lastBackupAt = Date.now();
  saveDB();
}

function sanitizeImported(d) {
  const clean = normalizeDB(d);
  const keep = (arr, ...idFields) => arr.filter(x => x && idFields.every(f => x[f] === undefined || x[f] === null || x[f] === '' || x[f] === 'custom' || x[f] === 'auto' || isSafeId(x[f])));
  clean.resources = keep(clean.resources, 'id');
  clean.reservations = keep(clean.reservations, 'id', 'userId', 'resourceId');
  clean.messages = keep(clean.messages, 'id', 'fromUserId', 'toUserId');
  clean.stock = keep(clean.stock, 'id', 'addedBy', 'professorId');
  return clean;
}

// Restaura recursos, reservas, estoque e configurações. As contas de usuário NÃO são alteradas
// (elas vivem no Firebase Authentication).
function importBackupFile(file, onDone) {
  const reader = new FileReader();
  reader.onload = e => {
    try {
      const parsed = JSON.parse(e.target.result);
      const payload = parsed.db || parsed;
      if (!Array.isArray(payload.resources) || !Array.isArray(payload.reservations)) throw new Error('Arquivo não parece um backup do sistema.');
      const clean = sanitizeImported(payload);
      ['resources', 'reservations', 'stock'].forEach(c => { window.db[c] = clean[c]; });
      window.db.settings = clean.settings;
      saveDB();
      onDone && onDone(true);
    } catch (err) {
      toast('Falha ao importar: ' + err.message, 'error');
      onDone && onDone(false);
    }
  };
  reader.readAsText(file);
}

function hasLegacyData() { return false; }
async function importLegacyData() { return false; }
