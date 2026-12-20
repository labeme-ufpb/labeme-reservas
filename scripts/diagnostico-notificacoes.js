/* Diagnóstico das notificações (rodar à mão: Actions → Diagnóstico das notificações).
   Mostra só contagens (o repositório e os registros do Actions são públicos: nada de nomes ou e-mails).
   MODO=contar: só conta aparelhos. MODO=teste: além disso, cria uma mensagem de teste para a coordenação,
   espera 3 minutos (o Google Apps Script deve transformá-la em notificação) e apaga a mensagem. */
const { initializeApp, applicationDefault } = require('firebase-admin/app');
const { getFirestore } = require('firebase-admin/firestore');
initializeApp({ credential: applicationDefault(), projectId: 'labeme-reservas' });
const db = getFirestore();
const MODE = (process.env.MODE || 'contar').trim();
(async () => {
  const [subs, users] = await Promise.all([db.collection('pushSubs').get(), db.collection('users').get()]);
  const role = new Map(users.docs.map(d => [d.id, d.data().role]));
  const fcm = subs.docs.filter(d => d.data().token), old = subs.docs.filter(d => !d.data().token);
  const by = r => fcm.filter(d => role.get(d.data().userId) === r).length;
  console.log(`Aparelhos no formato novo (FCM): ${fcm.length} — coordenação: ${by('admin')}, técnicos: ${by('technician')}, usuários: ${by('user')}`);
  console.log(`Aparelhos no formato antigo (v11.34, ignorados): ${old.length}`);
  const newest = fcm.map(d => d.data().updatedAt || 0).sort((a, b) => b - a)[0];
  if (newest) console.log(`Último registro de aparelho: há ${Math.round((Date.now() - newest) / 60000)} min`);
  if (old.length) { const b = db.batch(); old.forEach(d => b.delete(d.ref)); await b.commit(); console.log('Formato antigo apagado.'); }
  if (MODE !== 'teste') return;
  const admins = [...new Set(fcm.map(d => d.data().userId).filter(u => role.get(u) === 'admin'))];
  const from = users.docs.find(d => d.data().role === 'technician' && d.data().active !== false)?.id;
  if (!admins.length || !from) { console.log('Sem aparelho da coordenação ou sem técnico para remetente — teste não criado.'); return; }
  const ids = [];
  for (const to of admins) {
    const ref = db.collection('messages').doc('msg_teste_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6));
    await ref.set({ fromUserId: from, toUserId: to, body: '🔔 Teste do LABEME: se esta notificação chegou no seu celular, o envio automático está funcionando.', sentAt: Date.now(), readAt: null, system: true });
    ids.push(ref);
  }
  console.log(`Mensagem de teste criada para ${ids.length} pessoa(s) da coordenação. Aguardando 3 min…`);
  await new Promise(r => setTimeout(r, 180000));
  for (const ref of ids) await ref.delete();
  console.log('Mensagem de teste apagada.');
})().catch(e => { console.error('Erro:', e.code || '', e.message); process.exit(1); });
