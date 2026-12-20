/* ============================================================
   LABEME — envio das notificações (Firebase Cloud Messaging)
   Roda no Google Apps Script da conta labeme.ufpb@gmail.com (dona do projeto Firebase), a cada minuto.
   Grátis: FCM não tem custo; Apps Script tem cota diária (gatilhos: 90 min/dia em contas Gmail) — cada rodada leva ~1 s.

   Instalação (uma vez): colar este arquivo e o appsscript.json num projeto em script.google.com,
   escolher a função  instalar  e clicar em Executar (autorizar com a conta labeme.ufpb@gmail.com).
   Outras funções: testar (manda um teste para os aparelhos da coordenação), parar (desliga o envio automático).

   O que envia (só para quem ativou em Perfil → Notificações; tokens em pushSubs):
     1. Mensagens novas e não lidas (avisos automáticos do sistema e conversas) — para o destinatário.
     2. Nova solicitação aguardando análise — para técnicos e coordenação.
     3. Foto de devolução enviada (ou trocada) — para técnicos e coordenação.
     4. Lembrete na véspera (a partir das 17h) — para o dono da reserva aprovada.
     5. Devolução atrasada (a partir das 8h, uma vez por dia) — para o dono.
   Lê só o que é novo desde a rodada anterior (marcador em Propriedades do script), para não gastar a cota do Firestore.
   ============================================================ */
const PROJECT = 'labeme-reservas';
const FS = 'https://firestore.googleapis.com/v1/projects/' + PROJECT + '/databases/(default)/documents';
const FCM = 'https://fcm.googleapis.com/v1/projects/' + PROJECT + '/messages:send';
const TZ = 'America/Sao_Paulo';
const MIN = 60 * 1000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const TURNO_LABELS = { manha: 'Manhã', tarde: 'Tarde' };
const WEEK = ['dom.', 'seg.', 'ter.', 'qua.', 'qui.', 'sex.', 'sáb.'];

/* ---------------- Funções para executar à mão ---------------- */
function instalar() {
  parar();
  ScriptApp.newTrigger('enviar').timeBased().everyMinutes(1).create();
  PropertiesService.getScriptProperties().setProperty('cursor', String(Date.now() - 10 * MIN));
  Logger.log('Envio automático ligado (a cada minuto).');
  testar();
}
function parar() {
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'enviar').forEach(t => ScriptApp.deleteTrigger(t));
  Logger.log('Envio automático desligado.');
}
function testar() {
  const subs = runQueries_([query_('pushSubs', [])])[0];
  Logger.log('Acesso ao Firestore OK. Aparelhos com notificações ativas: ' + subs.length);
  const admins = runQueries_([query_('users', [['role', '==', 'admin']])])[0].map(u => u._id);
  const tokens = subs.filter(s => admins.indexOf(s.userId) >= 0 && s.token);
  if (!tokens.length) { Logger.log('Nenhum aparelho da coordenação ativado ainda — ative em Perfil → Notificações e rode "testar" de novo.'); return; }
  const r = sendAll_(tokens.map(s => ({ sub: s, data: { title: 'LABEME', body: 'Teste do envio automático: está funcionando.', view: 'profile', tag: 'teste' } })));
  Logger.log('Teste enviado para ' + r.ok + ' aparelho(s) da coordenação' + (r.fail ? ' · falhas: ' + r.fail : '') + (r.gone ? ' · removidos: ' + r.gone : '') + '.');
}

/* ---------------- Rodada automática ---------------- */
function enviar() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return;
  try { enviar_(); } finally { lock.releaseLock(); }
}
function enviar_() {
  const props = PropertiesService.getScriptProperties();
  const now = Date.now();
  const cursor = Number(props.getProperty('cursor')) || now - 10 * MIN;
  const since = Math.max(cursor - 3 * MIN, now - 6 * HOUR);          // 3 min de folga (relógios diferentes)
  const sent = JSON.parse(props.getProperty('sent') || '{}');         // chave -> quando foi enviado
  const today = Utilities.formatDate(new Date(now), TZ, 'yyyy-MM-dd');
  const hour = Number(Utilities.formatDate(new Date(now), TZ, 'H'));
  const tomorrow = Utilities.formatDate(new Date(now + DAY), TZ, 'yyyy-MM-dd');
  const doRem = hour >= 17 && hour < 22 && props.getProperty('remDay') !== today;
  const doLate = hour >= 8 && hour < 13 && props.getProperty('lateDay') !== today;

  const qs = [query_('messages', [['sentAt', '>', since]]), query_('reservations', [['createdAt', '>', since]]), query_('reservations', [['returnedAt', '>', since]])];
  if (doRem) qs.push(query_('reservations', [['date', '==', tomorrow]]));
  if (doLate) qs.push(query_('reservations', [['returnPhotoRequired', '==', true]]));
  const res = runQueries_(qs);
  const msgs = res[0], created = res[1], returned = res[2];
  const remList = doRem ? res[3] : [], lateList = doLate ? res[doRem ? 4 : 3] : [];

  // itens: { key, to: [uid] | 'staff', exclude, make(names) -> data }
  const items = [];
  msgs.forEach(m => {
    if (m.readAt || !m.toUserId) return;
    items.push({ key: 'm:' + m._id, to: [m.toUserId], need: m.system ? [] : ['users/' + m.fromUserId], make: n => m.system
      ? { title: 'LABEME', body: clip_(m.body, 230), view: 'myres', tag: 'msg-' + m._id }
      : { title: 'Mensagem de ' + (shortName_(n['users/' + m.fromUserId]) || 'alguém do LABEME'), body: clip_(m.body, 180), view: 'messages', tag: 'chat-' + m.fromUserId } });
  });
  created.forEach(r => {
    if (r.status !== 'pending') return;
    items.push({ key: 'p:' + r._id, to: 'staff', exclude: r.userId, need: ['users/' + r.userId, 'resources/' + r.resourceId, 'settings/global'], make: (n, s) => ({
      title: 'Nova solicitação de reserva', body: shortName_(n['users/' + r.userId]) + ' — ' + (n['resources/' + r.resourceId] || 'Recurso') + ' · ' + fmtShort_(r.date) + ' · ' + slotText_(r, s),
      view: '', resId: r._id, tag: 'res-' + r._id }) });
  });
  returned.forEach(r => {
    if (r.status !== 'awaiting_return') return;
    items.push({ key: 'r:' + r._id + ':' + r.returnedAt, to: 'staff', exclude: r.userId, need: ['users/' + r.userId, 'resources/' + r.resourceId], make: n => ({
      title: 'Foto de devolução para conferir', body: shortName_(n['users/' + r.userId]) + ' — ' + (n['resources/' + r.resourceId] || 'Recurso') + ' (' + fmtShort_(r.date) + ')',
      view: '', resId: r._id, tag: 'res-' + r._id }) });
  });
  remList.forEach(r => {
    if (r.status !== 'approved') return;
    items.push({ key: 'v:' + r._id + ':' + r.date, to: [r.userId], need: ['resources/' + r.resourceId, 'settings/global'], make: (n, s) => ({
      title: 'Lembrete: reserva amanhã', body: (n['resources/' + r.resourceId] || 'Recurso') + ' · ' + fmtShort_(r.date) + ' · ' + slotText_(r, s), view: 'myres', resId: r._id, tag: 'res-' + r._id }) });
  });
  lateList.forEach(r => {
    const end = r.mode === 'days' && r.endDate ? r.endDate : r.date;
    if (['approved', 'in_use'].indexOf(r.status) < 0 || !(end < today)) return;
    items.push({ key: 'a:' + r._id + ':' + today, to: [r.userId], need: ['resources/' + r.resourceId], make: n => ({
      title: 'Devolução pendente', body: 'Envie a foto de devolução de ' + (n['resources/' + r.resourceId] || 'Recurso') + ' (' + fmtShort_(r.date) + ').', view: 'myres', resId: r._id, tag: 'late-' + r._id }) });
  });

  const todo = items.filter(it => !sent[it.key]);
  let ok = 0, fail = 0, gone = 0, retry = false;
  if (todo.length) {
    // equipe (técnicos e coordenação), guardada por 1 hora
    let staff = null;
    if (todo.some(it => it.to === 'staff')) {
      const cache = CacheService.getScriptCache(), c = cache.get('staff');
      if (c) staff = JSON.parse(c);
      else {
        staff = runQueries_([query_('users', [['role', 'in', ['admin', 'technician']]])])[0].filter(u => u.active !== false).map(u => ({ id: u._id, role: u.role }));
        cache.put('staff', JSON.stringify(staff), 3600);
      }
    }
    todo.forEach(it => { it.uids = it.to === 'staff' ? staff.filter(s => s.id !== it.exclude).map(s => s.id) : it.to; });
    // aparelhos de quem vai receber
    const uids = unique_([].concat.apply([], todo.map(it => it.uids)));
    const subsBy = {};
    chunk_(uids, 30).forEach(part => runQueries_([query_('pushSubs', [['userId', 'in', part]])])[0].forEach(s => { if (s.token) (subsBy[s.userId] = subsBy[s.userId] || []).push(s); }));
    const withSubs = todo.filter(it => it.uids.some(u => subsBy[u]));
    todo.filter(it => withSubs.indexOf(it) < 0).forEach(it => { sent[it.key] = now; });   // ninguém com aparelho: não tenta de novo
    if (withSubs.length) {
      const names = getNames_(unique_([].concat.apply([], withSubs.map(it => it.need || []))));
      const settings = names.__settings || {};
      const roleOf = {}; (staff || []).forEach(s => { roleOf[s.id] = s.role; });
      const jobs = [];
      withSubs.forEach(it => it.uids.forEach(uid => (subsBy[uid] || []).forEach(sub => {
        const data = it.make(names, settings);
        if (data.view === '') data.view = roleOf[uid] === 'admin' ? 'admin' : 'tech';
        jobs.push({ sub: sub, data: data, item: it });
      })));
      const r = sendAll_(jobs);
      ok = r.ok; fail = r.fail; gone = r.gone;
      withSubs.forEach(it => { if (!r.retryKeys[it.key]) sent[it.key] = now; else retry = true; });
    }
  }
  if (doRem && !retry) props.setProperty('remDay', today);
  if (doLate && !retry) props.setProperty('lateDay', today);
  Object.keys(sent).forEach(k => { if (now - sent[k] > 2 * DAY) delete sent[k]; });
  props.setProperties({ cursor: String(now), sent: JSON.stringify(sent) });
  if (ok || fail || gone) Logger.log('Entregues: ' + ok + ' · falhas: ' + fail + ' · aparelhos removidos: ' + gone);
}

/* ---------------- Envio pelo FCM ---------------- */
function sendAll_(jobs) {
  const out = { ok: 0, fail: 0, gone: 0, retryKeys: {} };
  if (!jobs.length) return out;
  const reqs = jobs.map(j => ({
    url: FCM, method: 'post', contentType: 'application/json', headers: headers_(), muteHttpExceptions: true,
    payload: JSON.stringify({ message: { token: j.sub.token, data: strings_(j.data), webpush: { headers: { Urgency: 'high', TTL: '43200' } } } })
  }));
  const deletes = [];
  UrlFetchApp.fetchAll(reqs).forEach((resp, i) => {
    const code = resp.getResponseCode(), txt = resp.getContentText();
    if (code === 200) { out.ok++; return; }
    if (code === 404 || /UNREGISTERED|registration-token-not-registered|not a valid FCM registration token/i.test(txt)) {
      out.gone++; deletes.push({ url: 'https://firestore.googleapis.com/v1/' + jobs[i].sub._name, method: 'delete', headers: headers_(), muteHttpExceptions: true });
      return;
    }
    out.fail++;
    if (jobs[i].item && (code === 429 || code >= 500)) out.retryKeys[jobs[i].item.key] = true;
    Logger.log('Falha no envio (' + code + '): ' + txt.slice(0, 300));
  });
  if (deletes.length) UrlFetchApp.fetchAll(deletes);
  return out;
}

/* ---------------- Firestore (REST) ---------------- */
function headers_() { return { Authorization: 'Bearer ' + ScriptApp.getOAuthToken(), 'x-goog-user-project': PROJECT }; }
function enc_(v) {
  if (Array.isArray(v)) return { arrayValue: { values: v.map(enc_) } };
  if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (v === null) return { nullValue: null };
  return { stringValue: String(v) };
}
function dec_(v) {
  if (!v) return null;
  if ('stringValue' in v) return v.stringValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return v.doubleValue;
  if ('booleanValue' in v) return v.booleanValue;
  if ('nullValue' in v) return null;
  if ('timestampValue' in v) return v.timestampValue;
  if ('mapValue' in v) { const o = {}, f = v.mapValue.fields || {}; Object.keys(f).forEach(k => { o[k] = dec_(f[k]); }); return o; }
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(dec_);
  return null;
}
function docToObj_(d) { const o = dec_({ mapValue: { fields: d.fields || {} } }); o._name = d.name; o._id = d.name.split('/').pop(); return o; }
const OPS = { '>': 'GREATER_THAN', '>=': 'GREATER_THAN_OR_EQUAL', '<': 'LESS_THAN', '==': 'EQUAL', 'in': 'IN' };
function query_(collection, filters) {
  const sq = { from: [{ collectionId: collection }] };
  const ff = filters.map(f => ({ fieldFilter: { field: { fieldPath: f[0] }, op: OPS[f[1]], value: enc_(f[2]) } }));
  if (ff.length === 1) sq.where = ff[0];
  else if (ff.length > 1) sq.where = { compositeFilter: { op: 'AND', filters: ff } };
  return { url: FS + ':runQuery', method: 'post', contentType: 'application/json', headers: headers_(), muteHttpExceptions: true, payload: JSON.stringify({ structuredQuery: sq }) };
}
function runQueries_(reqs) {
  return UrlFetchApp.fetchAll(reqs).map(resp => {
    const code = resp.getResponseCode(), txt = resp.getContentText();
    if (code !== 200) throw new Error('Firestore respondeu ' + code + ': ' + txt.slice(0, 400));
    return JSON.parse(txt).filter(x => x.document).map(x => docToObj_(x.document));
  });
}
/* nomes de usuários/recursos e as configurações, numa leitura só */
function getNames_(paths) {
  const out = {};
  if (!paths.length) return out;
  const base = 'projects/' + PROJECT + '/databases/(default)/documents/';
  const resp = UrlFetchApp.fetch(FS + ':batchGet', { method: 'post', contentType: 'application/json', headers: headers_(), muteHttpExceptions: true,
    payload: JSON.stringify({ documents: paths.map(p => base + p) }) });
  if (resp.getResponseCode() !== 200) throw new Error('Firestore (batchGet) respondeu ' + resp.getResponseCode() + ': ' + resp.getContentText().slice(0, 300));
  JSON.parse(resp.getContentText()).forEach(x => {
    if (!x.found) return;
    const o = docToObj_(x.found), p = x.found.name.slice(base.length);
    if (p === 'settings/global') out.__settings = o; else out[p] = o.name || '';
  });
  return out;
}

/* ---------------- Textos ---------------- */
function fmtShort_(iso) { if (!iso) return ''; const d = new Date(iso + 'T12:00:00Z'); return WEEK[d.getUTCDay()] + ', ' + iso.slice(8, 10) + '/' + iso.slice(5, 7); }
function slotText_(r, s) {
  if (r.mode === 'days') return r.endDate && r.endDate !== r.date ? 'até ' + fmtShort_(r.endDate) : 'dia inteiro';
  if (r.mode === 'slot' && r.slot) return r.slot.start + '–' + r.slot.end;
  const t = r.slot && r.slot.turno, rg = t && s && s['turno' + t.charAt(0).toUpperCase() + t.slice(1)];
  return rg && rg.start ? (TURNO_LABELS[t] || t) + ' (' + rg.start + '–' + rg.end + ')' : (TURNO_LABELS[t] || t || '');
}
function shortName_(n) { return String(n || '').trim().split(/\s+/).slice(0, 2).join(' '); }
function clip_(s, n) { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; }
function strings_(o) { const r = {}; Object.keys(o).forEach(k => { if (o[k] !== undefined && o[k] !== null) r[k] = String(o[k]); }); return r; }
function unique_(a) { return a.filter((x, i) => x && a.indexOf(x) === i); }
function chunk_(a, n) { const r = []; for (let i = 0; i < a.length; i += n) r.push(a.slice(i, i + n)); return r; }
