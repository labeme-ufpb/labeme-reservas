/* Envia as notificações (Web Push) do LABEME — roda no GitHub Actions (.github/workflows/notificacoes.yml), a cada ~5 min.
   Por que aqui: no plano gratuito do Firebase não há Cloud Functions. A conta de serviço github-deploy (papel Firebase Admin)
   entra sem chave secreta (Workload Identity Federation).

   O que envia (só para quem ativou as notificações em Perfil → Notificações; assinaturas em pushSubs):
     1. Mensagens novas e ainda não lidas (avisos automáticos do sistema e conversas) — para o destinatário.
     2. Nova solicitação aguardando análise — para técnicos e coordenação.
     3. Foto de devolução enviada (ou trocada) — para técnicos e coordenação.
     4. Lembrete na véspera (17h–21h de Brasília) — para o dono da reserva aprovada.
     5. Devolução atrasada (8h–12h de Brasília, uma vez por dia) — para o dono.
   Cada aviso é registrado em pushLog/{chave} para não repetir; registros com mais de 30 dias são apagados.
   Chaves VAPID: criadas na primeira execução e guardadas em private/vapid (só o Admin SDK lê);
   a chave pública vai para config/push (o site lê para assinar).

   MODO: envio (padrão) | autoteste (só confere acesso e chaves, não envia nada).
   O repositório é público e os registros do Actions também: nunca imprimir e-mails, nomes ou textos de mensagens. */
const { initializeApp, applicationDefault } = require('firebase-admin/app');
const { getFirestore } = require('firebase-admin/firestore');
const webpush = require('web-push');
initializeApp({ credential: applicationDefault(), projectId: 'labeme-reservas' });
const db = getFirestore();
const MODE = (process.env.MODE || 'envio').trim();
const HOUR = 3600 * 1000, DAY = 24 * HOUR;
const TZ = 'America/Sao_Paulo';
const TURNO_LABELS = { manha: 'Manhã', tarde: 'Tarde' };
const WEEK = ['dom.', 'seg.', 'ter.', 'qua.', 'qui.', 'sex.', 'sáb.'];

/* ---------- Datas em Brasília ---------- */
function brParts(ms) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' })
    .formatToParts(new Date(ms)).map(x => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, hour: +p.hour };
}
function addDays(iso, n) { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
function fmtShort(iso) { const d = new Date(iso + 'T12:00:00Z'); return `${WEEK[d.getUTCDay()]}, ${iso.slice(8, 10)}/${iso.slice(5, 7)}`; }
function resEnd(r) { return r.mode === 'days' && r.endDate ? r.endDate : r.date; }
function slotText(r, settings) {
  if (r.mode === 'days') return r.endDate && r.endDate !== r.date ? `até ${fmtShort(r.endDate)}` : 'dia inteiro';
  if (r.mode === 'slot' && r.slot) return `${r.slot.start}–${r.slot.end}`;
  const t = r.slot && r.slot.turno, rg = t && settings['turno' + t.charAt(0).toUpperCase() + t.slice(1)];
  return rg ? `${TURNO_LABELS[t] || t} (${rg.start}–${rg.end})` : (TURNO_LABELS[t] || t || '');
}
function shortName(name, n = 2) { return String(name || '').trim().split(/\s+/).slice(0, n).join(' '); }
function clip(s, n) { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; }

/* ---------- Chaves VAPID ---------- */
async function vapidKeys() {
  const ref = db.doc('private/vapid');
  let snap = await ref.get(), k = snap.exists ? snap.data() : null;
  if (!k || !k.publicKey || !k.privateKey) {
    const g = webpush.generateVAPIDKeys();
    k = { publicKey: g.publicKey, privateKey: g.privateKey, createdAt: Date.now() };
    await ref.create(k).catch(async e => { if (e.code !== 6) throw e; k = (await ref.get()).data(); });   // 6 = já existe (outra execução criou)
    console.log('Chaves VAPID criadas.');
  }
  const pub = await db.doc('config/push').get();
  if (!pub.exists || pub.data().publicKey !== k.publicKey) await db.doc('config/push').set({ publicKey: k.publicKey, updatedAt: Date.now() });
  return k;
}

async function main() {
  const now = Date.now();
  const keys = await vapidKeys();
  webpush.setVapidDetails('mailto:labeme.ufpb@gmail.com', keys.publicKey, keys.privateKey);

  const subsSnap = await db.collection('pushSubs').get();
  const subsByUser = new Map();
  subsSnap.docs.forEach(d => { const s = d.data(); if (!s.userId) return; if (!subsByUser.has(s.userId)) subsByUser.set(s.userId, []); subsByUser.get(s.userId).push({ ref: d.ref, ...s }); });
  console.log(`Aparelhos com notificações ativas: ${subsSnap.size} (${subsByUser.size} pessoa(s)).`);
  if (MODE === 'autoteste') { console.log('Autoteste: acesso ao Firestore e chaves OK. Nada enviado.'); return; }
  if (!subsSnap.size) return;

  const [usersSnap, resSnap, settingsSnap] = await Promise.all([db.collection('users').get(), db.collection('resources').get(), db.doc('settings/global').get()]);
  const users = new Map(usersSnap.docs.map(d => [d.id, d.data()]));
  const resources = new Map(resSnap.docs.map(d => [d.id, d.data()]));
  const settings = Object.assign({ turnoManha: { start: '08:00', end: '12:00' }, turnoTarde: { start: '14:00', end: '17:00' } }, settingsSnap.exists ? settingsSnap.data() : {});
  const isActive = u => u && u.active !== false;
  const staffIds = [...users.entries()].filter(([id, u]) => isActive(u) && ['admin', 'technician'].includes(u.role) && subsByUser.has(id)).map(([id]) => id);
  const staffView = id => users.get(id)?.role === 'admin' ? 'admin' : 'tech';
  const resName = r => resources.get(r.resourceId)?.name || 'Recurso';

  // Fila: { key, to: [uid], payload(uid) }
  const queue = [];
  const add = (key, to, payload) => { to = to.filter(id => subsByUser.has(id) && isActive(users.get(id))); if (to.length) queue.push({ key, to, payload }); };

  // 1) Mensagens novas não lidas (últimas 6 h)
  const msgs = await db.collection('messages').where('sentAt', '>=', now - 6 * HOUR).get();
  msgs.docs.forEach(d => {
    const m = d.data();
    if (m.readAt || !m.toUserId) return;
    add('msg_' + d.id, [m.toUserId], () => m.system
      ? { title: 'LABEME', body: clip(m.body, 230), view: 'myres', tag: 'msg-' + d.id }
      : { title: `Mensagem de ${shortName(users.get(m.fromUserId)?.name) || 'alguém do LABEME'}`, body: clip(m.body, 180), view: 'messages', tag: 'chat-' + m.fromUserId });
  });

  // 2) Novas solicitações pendentes (criadas nas últimas 3 h) e 3) fotos de devolução enviadas
  const [newRes, returned] = await Promise.all([
    db.collection('reservations').where('createdAt', '>=', now - 3 * HOUR).get(),
    db.collection('reservations').where('returnedAt', '>=', now - 3 * HOUR).get()
  ]);
  newRes.docs.forEach(d => {
    const r = d.data();
    if (r.status !== 'pending') return;
    add('pend_' + d.id, staffIds.filter(id => id !== r.userId), uid => ({
      title: 'Nova solicitação de reserva', body: `${shortName(users.get(r.userId)?.name)} — ${resName(r)} · ${fmtShort(r.date)} · ${slotText(r, settings)}`,
      view: staffView(uid), resId: d.id, tag: 'res-' + d.id }));
  });
  returned.docs.forEach(d => {
    const r = d.data();
    if (r.status !== 'awaiting_return') return;
    add(`ret_${d.id}_${r.returnedAt}`, staffIds.filter(id => id !== r.userId), uid => ({
      title: 'Foto de devolução para conferir', body: `${shortName(users.get(r.userId)?.name)} — ${resName(r)} (${fmtShort(r.date)})`,
      view: staffView(uid), resId: d.id, tag: 'res-' + d.id }));
  });

  const br = brParts(now), today = br.date, tomorrow = addDays(today, 1);
  // 4) Lembrete na véspera
  if (br.hour >= 17 && br.hour < 21) {
    const snap = await db.collection('reservations').where('date', '==', tomorrow).get();
    snap.docs.forEach(d => {
      const r = d.data();
      if (r.status !== 'approved') return;
      add(`rem_${d.id}_${r.date}`, [r.userId], () => ({
        title: 'Lembrete: reserva amanhã', body: `${resName(r)} · ${fmtShort(r.date)} · ${slotText(r, settings)}`, view: 'myres', resId: d.id, tag: 'res-' + d.id }));
    });
  }
  // 5) Devolução atrasada (uma vez por dia)
  if (br.hour >= 8 && br.hour < 12) {
    const snap = await db.collection('reservations').where('returnPhotoRequired', '==', true).get();
    snap.docs.forEach(d => {
      const r = d.data();
      if (!['approved', 'in_use'].includes(r.status) || !(resEnd(r) < today)) return;
      add(`late_${d.id}_${today}`, [r.userId], () => ({
        title: 'Devolução pendente', body: `Envie a foto de devolução de ${resName(r)} (${fmtShort(r.date)}).`, view: 'myres', resId: d.id, tag: 'late-' + d.id }));
    });
  }

  // Tira o que já foi enviado
  let pending = [];
  for (let i = 0; i < queue.length; i += 100) {
    const part = queue.slice(i, i + 100);
    const logs = await db.getAll(...part.map(q => db.doc('pushLog/' + q.key)));
    part.forEach((q, j) => { if (!logs[j].exists) pending.push(q); });
  }

  let sent = 0, gone = 0, fail = 0;
  for (const q of pending) {
    let delivered = 0, attempts = 0;
    for (const uid of q.to) {
      const payload = JSON.stringify(q.payload(uid));
      for (const s of subsByUser.get(uid) || []) {
        if (s.dead) continue;
        attempts++;
        try {
          await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, { TTL: 12 * 3600, urgency: 'normal' });
          delivered++; sent++;
        } catch (e) {
          if (e.statusCode === 404 || e.statusCode === 410) { s.dead = true; gone++; await s.ref.delete().catch(() => {}); }
          else { fail++; console.log('Falha no envio:', e.statusCode || e.code || e.message); }
        }
      }
    }
    // registra se entregou ou se todos os aparelhos não existem mais (falhas temporárias tentam de novo na próxima rodada)
    if (delivered || attempts === 0 || !q.to.some(uid => (subsByUser.get(uid) || []).some(s => !s.dead)))
      await db.doc('pushLog/' + q.key).set({ at: now });
  }
  console.log(`Avisos na fila: ${queue.length} · novos: ${pending.length} · notificações entregues: ${sent} · aparelhos removidos: ${gone} · falhas: ${fail}`);

  // Limpeza do registro (mais de 30 dias)
  const old = await db.collection('pushLog').where('at', '<', now - 30 * DAY).limit(300).get();
  if (old.size) { const b = db.batch(); old.docs.forEach(d => b.delete(d.ref)); await b.commit(); }
}

main().catch(e => { console.error('Erro:', e.code || '', e.message); process.exit(1); });
