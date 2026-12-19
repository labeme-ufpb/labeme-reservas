/* ============================================================
   push.js — Notificações no celular/computador (v11.34)
   Web Push padrão (sem Firebase Cloud Messaging): o navegador assina com a chave pública
   publicada pelo GitHub Actions em config/push; a assinatura fica em pushSubs/{hash do endereço}.
   Quem envia é o GitHub Actions (scripts/notificacoes.js), a cada ~5 minutos.
   iPhone/iPad: só funciona com o site adicionado à Tela de Início (iOS 16.4+).
   ============================================================ */
const PUSH_DISMISS_KEY = 'labemePushAskLater';
let _pushKey = null, _pushReg = null;

function pushSupported() { return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window && window.isSecureContext; }
function isAppleMobile() { return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1); }
function isStandaloneApp() { return (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true; }
function pushNeedsHomeScreen() { return isAppleMobile() && !isStandaloneApp(); }
function pushDeviceLabel() {
  const ua = navigator.userAgent;
  const os = /Android/.test(ua) ? 'Android' : isAppleMobile() ? 'iPhone/iPad' : /Windows/.test(ua) ? 'Windows' : /Mac/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : 'Outro';
  const br = /Edg\//.test(ua) ? 'Edge' : /SamsungBrowser/.test(ua) ? 'Samsung' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Navegador';
  return `${os} · ${br}`;
}
function b64urlToBytes(s) {
  const pad = '='.repeat((4 - s.length % 4) % 4);
  const raw = atob((s + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, c => c.charCodeAt(0));
}
function bytesToB64url(buf) {
  return btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
async function pushSubId(endpoint) {
  const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(endpoint));
  return Array.from(new Uint8Array(h), b => b.toString(16).padStart(2, '0')).join('').slice(0, 40);
}
async function pushRegistration() {
  if (!_pushReg) _pushReg = await navigator.serviceWorker.register('sw.js', { scope: './' });
  const reg = _pushReg;
  if (!reg.active) {   // espera o service worker ficar ativo (assinar exige um ativo)
    const w = reg.installing || reg.waiting;
    if (w) await new Promise(res => { const t = setTimeout(res, 8000); w.addEventListener('statechange', () => { if (w.state === 'activated') { clearTimeout(t); res(); } }); });
  }
  return reg;
}
async function pushPublicKey() {
  if (_pushKey) return _pushKey;
  const snap = await fb.fs.doc('config/push').get();
  _pushKey = snap.exists ? (snap.data().publicKey || null) : null;
  return _pushKey;
}
async function currentPushSub() {
  if (!pushSupported()) return null;
  const reg = await navigator.serviceWorker.getRegistration('./');
  return reg ? reg.pushManager.getSubscription() : null;
}

/* Ativa neste aparelho. quiet = sem mensagens (renovação automática ao entrar). */
async function enablePush({ quiet = false } = {}) {
  const u = typeof realCurrentUser === 'function' ? realCurrentUser() : currentUser();
  if (!u) return false;
  const say = (m, t) => { if (!quiet) toast(m, t); };
  if (pushNeedsHomeScreen()) { if (!quiet) showIosPushHelp(); return false; }
  if (!pushSupported()) { say('Este navegador não recebe notificações. Use o Chrome, Edge ou Firefox.', 'error'); return false; }
  try {
    let perm = Notification.permission;
    if (perm === 'default' && !quiet) perm = await Notification.requestPermission();
    if (perm !== 'granted') {
      say(perm === 'denied' ? 'As notificações estão bloqueadas neste navegador. Libere nas configurações do site (ícone ao lado do endereço).' : 'Notificações não ativadas.', 'warn');
      return false;
    }
    const key = await pushPublicKey();
    if (!key) { say('As notificações ainda estão sendo preparadas pelo sistema. Tente de novo em alguns minutos.', 'warn'); return false; }
    const reg = await pushRegistration();
    let sub = await reg.pushManager.getSubscription();
    if (sub && sub.options && sub.options.applicationServerKey && bytesToB64url(sub.options.applicationServerKey) !== key) { await sub.unsubscribe(); sub = null; }
    if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64urlToBytes(key) });
    const j = sub.toJSON();
    await fb.fs.doc('pushSubs/' + await pushSubId(j.endpoint)).set({
      userId: u.id, endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth,
      device: pushDeviceLabel(), updatedAt: Date.now()
    });
    say('Notificações ativadas neste aparelho.', 'success');
    return true;
  } catch (e) {
    console.warn('push:', e);
    say('Não foi possível ativar as notificações: ' + (e.message || e), 'error');
    return false;
  }
}
async function disablePush() {
  try {
    const sub = await currentPushSub();
    if (sub) {
      try { await fb.fs.doc('pushSubs/' + await pushSubId(sub.endpoint)).delete(); } catch (_) {}
      await sub.unsubscribe();
    }
    toast('Notificações desativadas neste aparelho.', 'warn');
  } catch (e) { toast('Não foi possível desativar: ' + (e.message || e), 'error'); }
  renderPushPanel();
}
/* Ao sair: este aparelho deixa de receber avisos da conta (o próximo a entrar assina de novo). */
async function pushForgetDevice() {
  try {
    const sub = await currentPushSub();
    if (sub) await Promise.race([fb.fs.doc('pushSubs/' + await pushSubId(sub.endpoint)).delete(), new Promise(r => setTimeout(r, 2500))]);
  } catch (_) {}
}
async function testPush() {
  try {
    const reg = await pushRegistration();
    await reg.showNotification('LABEME', { body: 'Teste: é assim que os avisos do laboratório vão aparecer.', icon: 'assets/icon-192.png', badge: 'assets/badge-96.png', tag: 'teste' });
  } catch (e) { toast('Não foi possível mostrar o teste: ' + (e.message || e), 'error'); }
}

/* ---------- Ajuda para iPhone ---------- */
function showIosPushHelp() {
  openModal(`
    <div class="modal-head">
      <div><div class="modal-title">Notificações no iPhone</div><div class="modal-sub">Precisa abrir o LABEME pelo ícone da Tela de Início</div></div>
      <button class="modal-close" onclick="closeModal()" aria-label="Fechar">${icon('x')}</button>
    </div>
    <div class="modal-body">
      <ol class="push-steps">
        <li>No Safari, toque em <strong>Compartilhar</strong> (quadrado com a seta para cima).</li>
        <li>Escolha <strong>Adicionar à Tela de Início</strong> e confirme.</li>
        <li>Abra o LABEME pelo novo ícone, entre na sua conta e vá em <strong>Perfil → Notificações</strong>.</li>
      </ol>
      <div class="small muted">Funciona a partir do iOS 16.4.</div>
    </div>
    <div class="modal-foot"><button class="btn dark" onclick="closeModal()">Entendi</button></div>`);
}

/* ---------- Painel no Perfil ---------- */
async function renderPushPanel() {
  const el = document.getElementById('pushPanelBody'); if (!el) return;
  let html;
  if (pushNeedsHomeScreen()) {
    html = `<p class="small">No iPhone/iPad, os avisos só chegam com o LABEME adicionado à Tela de Início.</p>
      <button class="btn" onclick="showIosPushHelp()">${icon('info', 16)} Como fazer</button>`;
  } else if (!pushSupported()) {
    html = `<p class="small muted">Este navegador não recebe notificações. No celular, use o Chrome; no computador, Chrome, Edge ou Firefox.</p>`;
  } else if (Notification.permission === 'denied') {
    html = `<p class="small">As notificações estão <strong>bloqueadas</strong> neste navegador. Toque no ícone ao lado do endereço do site → Permissões → Notificações → Permitir, e volte aqui.</p>`;
  } else {
    let on = false;
    try { const sub = await currentPushSub(); on = !!sub && Notification.permission === 'granted'; } catch (_) {}
    html = on
      ? `<p class="small"><span class="push-on">${icon('check', 14)} Ativadas neste aparelho</span></p>
         <div class="btn-row"><button class="btn" onclick="testPush()">${icon('bell', 16)} Testar</button><button class="btn" onclick="disablePush()">Desativar</button></div>`
      : `<p class="small">Ative para receber avisos mesmo com o site fechado.</p>
         <button class="btn dark" onclick="enablePush().then(renderPushPanel)">${icon('bell', 16)} Ativar notificações</button>`;
  }
  el.innerHTML = html;
}
function pushPanelHtml() {
  const u = currentUser();
  const staff = u && (u.role === 'admin' || u.role === 'technician');
  return `
    <div class="panel" style="margin-bottom:18px;">
      <div class="panel-head"><div>
        <div class="panel-title">Notificações</div>
        <div class="panel-sub">Avisos no celular ou no computador, mesmo com o site fechado. Vale só para este aparelho.</div>
      </div></div>
      <div class="panel-body" style="padding:16px 24px 20px;">
        <ul class="push-what small muted">
          <li>Reserva aprovada, recusada ou cancelada; foto de devolução recusada; mensagens recebidas.</li>
          <li>Lembrete na véspera da reserva e aviso de devolução atrasada.</li>
          ${staff ? '<li>Equipe: nova solicitação aguardando análise e foto de devolução para conferir.</li>' : ''}
        </ul>
        <div id="pushPanelBody"><span class="small muted">Verificando…</span></div>
        <div class="field-help" style="margin-top:8px;">Os avisos podem levar alguns minutos para chegar.</div>
      </div>
    </div>`;
}

/* ---------- Convite depois de entrar ---------- */
function pushAskedRecently() {
  try { const t = +localStorage.getItem(PUSH_DISMISS_KEY) || 0; return Date.now() - t < 14 * 86400000; } catch (_) { return false; }
}
function dismissPushOffer() {
  try { localStorage.setItem(PUSH_DISMISS_KEY, String(Date.now())); } catch (_) {}
  document.getElementById('pushOffer')?.remove();
}
async function acceptPushOffer() {
  document.getElementById('pushOffer')?.remove();
  const ok = await enablePush();
  if (!ok && Notification.permission !== 'granted') { try { localStorage.setItem(PUSH_DISMISS_KEY, String(Date.now())); } catch (_) {} }
}
function showPushOffer() {
  if (document.getElementById('pushOffer') || currentView === 'painel') return;
  const d = document.createElement('div');
  d.id = 'pushOffer'; d.className = 'push-offer'; d.setAttribute('role', 'dialog'); d.setAttribute('aria-label', 'Ativar notificações');
  d.innerHTML = `<div class="push-offer-icon">${icon('bell', 20)}</div>
    <div class="push-offer-text"><strong>Receber avisos neste aparelho?</strong><span>Aprovação de reservas, lembretes e mensagens do laboratório.</span></div>
    <div class="push-offer-btns"><button class="btn small" onclick="dismissPushOffer()">Agora não</button><button class="btn small dark" onclick="acceptPushOffer()">Ativar</button></div>`;
  document.body.appendChild(d);
}
/* Chamado após o login: renova a assinatura em silêncio ou oferece ativar. */
async function syncPushAfterLogin() {
  openReservationFromPush();
  if (!pushSupported() || pushNeedsHomeScreen()) return;
  if (Notification.permission === 'granted') { enablePush({ quiet: true }); return; }
  if (Notification.permission === 'default' && !pushAskedRecently()) {
    setTimeout(() => { if (currentUser() && !modalIsOpen()) showPushOffer(); }, 4000);
  }
}

/* ---------- Abrir o que a notificação aponta ---------- */
function openReservationFromPush(id) {
  if (!id) {
    const p = new URLSearchParams(location.search); id = p.get('reserva');
    if (id) history.replaceState(history.state, '', location.pathname + location.hash);
  }
  if (id && typeof getReservation === 'function' && getReservation(id)) setTimeout(() => showResDetail(id), 300);
}
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.addEventListener('message', ev => {
    const d = ev.data || {};
    if (d.type !== 'labeme-open' || !currentUser()) return;
    if (d.view && typeof showView === 'function') showView(d.view);
    if (d.resId) openReservationFromPush(d.resId);
  });
}
