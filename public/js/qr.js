/* ============================================================
   qr.js — QR code dos equipamentos (v11.7)
   - Cada equipamento tem um link direto: …/#equip/<id>
   - Ao escanear, abre a ficha do equipamento (agenda, reservar,
     relatar problema). Sem login, entra primeiro e depois abre a ficha.
   - Etiquetas para impressão (A4) geradas no navegador
     (biblioteca qrcode-generator, MIT, em js/vendor/qrcode.js)
   ============================================================ */

function equipUrl(id) { return location.origin + location.pathname + '#equip/' + id; }
function qrSvg(text) {
  const q = qrcode(0, 'M'); q.addData(text); q.make();
  return q.createSvgTag({ cellSize: 4, margin: 0, scalable: true });
}
/* Rota do link: "#equip/<id>" → id do equipamento (ou null) */
function equipFromHash(hash = location.hash) {
  const m = /^#equip\/([A-Za-z0-9_-]{1,64})$/.exec(hash || '');
  return m ? m[1] : null;
}
function openEquipFromLink(id) {
  if (!getResource(id)) { toast('Equipamento não encontrado (link antigo ou removido).', 'warn'); showView('resources'); return; }
  showView('resources');
  showResourceDetail(id);
}

/* ---------- Etiquetas ---------- */
let _qrSel = new Set(), _qrSearch = '';
function openQrLabelsModal(preselect = []) {
  if (!isTechnician()) return;
  _qrSel = new Set(preselect); _qrSearch = '';
  openModal(`
    <div class="modal-head"><div><div class="modal-title">Etiquetas com QR code</div>
      <div class="modal-sub">Cole a etiqueta no equipamento: ao escanear com o celular, abre a ficha para reservar ou relatar problema.</div></div>
      <button class="modal-close" onclick="closeModal()" aria-label="Fechar">${icon('x')}</button></div>
    <div class="modal-body">
      <div class="flex-row wrap" style="margin-bottom:10px;">
        <div class="input-icon grow">${icon('search', 16)}<input type="search" id="qrSearch" placeholder="Filtrar por nome, grupo ou local" oninput="_qrSearch=this.value;renderQrPick()"></div>
        <button class="btn small" onclick="qrSelectVisible(true)">Marcar visíveis</button>
        <button class="btn small" onclick="qrSelectVisible(false)">Desmarcar</button>
      </div>
      <div id="qrPick" class="qr-pick"></div>
      <div class="field" style="margin-top:12px;"><span class="label">Tamanho</span>
        <div class="seg">
          <label><input type="radio" name="qrSize" value="small" checked><span>Pequena (12 por folha)</span></label>
          <label><input type="radio" name="qrSize" value="large"><span>Grande (4 por folha)</span></label>
        </div></div>
    </div>
    <div class="modal-foot"><span class="small muted grow" id="qrCount"></span>
      <button class="btn" onclick="closeModal()">Cancelar</button>
      <button class="btn dark" onclick="printQrLabels()">${icon('download', 16)} Imprimir / salvar PDF</button></div>`, true);
  renderQrPick();
}
function qrVisibleResources() {
  const t = normalizeTxt(_qrSearch);
  return window.db.resources.filter(r => r.active && (!t || normalizeTxt([r.name, r.group, r.location, r.patrimonio].join(' ')).includes(t)))
    .sort((a, b) => (a.group || '').localeCompare(b.group || '', 'pt-BR') || a.name.localeCompare(b.name, 'pt-BR', { numeric: true }));
}
function renderQrPick() {
  const list = qrVisibleResources();
  document.getElementById('qrPick').innerHTML = list.length ? list.map(r => `<label class="qr-pick-row">
      <input type="checkbox" ${_qrSel.has(r.id) ? 'checked' : ''} onchange="this.checked?_qrSel.add('${r.id}'):_qrSel.delete('${r.id}');qrCount()">
      <span><strong>${escapeHtml(r.name)}</strong><span class="small muted">${escapeHtml([r.group, r.location, r.patrimonio && 'Pat. ' + r.patrimonio].filter(Boolean).join(' · '))}</span></span></label>`).join('')
    : '<div class="small muted">Nenhum equipamento encontrado.</div>';
  qrCount();
}
function qrSelectVisible(on) { qrVisibleResources().forEach(r => on ? _qrSel.add(r.id) : _qrSel.delete(r.id)); renderQrPick(); }
function qrCount() { const el = document.getElementById('qrCount'); if (el) el.textContent = `${_qrSel.size} selecionada(s)`; }

function printQrLabels(ids = [..._qrSel], size = document.querySelector('input[name=qrSize]:checked')?.value || 'small') {
  const list = ids.map(getResource).filter(Boolean);
  if (!list.length) return toast('Selecione pelo menos um equipamento.', 'warn');
  let area = document.getElementById('printArea');
  if (!area) { area = document.createElement('div'); area.id = 'printArea'; document.body.appendChild(area); }
  area.className = 'qr-sheet ' + size;
  area.innerHTML = list.map(r => `<div class="qr-label">
      <div class="qr-code">${qrSvg(equipUrl(r.id))}</div>
      <div class="qr-info">
        <img src="assets/labeme-logo.png" alt="LABEME" class="qr-logo">
        <div class="qr-name">${escapeHtml(r.name)}</div>
        ${r.patrimonio ? `<div class="qr-meta">Patrimônio ${escapeHtml(r.patrimonio)}</div>` : ''}
        ${r.location ? `<div class="qr-meta">${escapeHtml(r.location)}</div>` : ''}
        <div class="qr-hint">Escaneie: reservar · agenda · relatar problema</div>
      </div></div>`).join('');
  closeModal();
  document.body.classList.add('printing-labels');
  const done = () => { document.body.classList.remove('printing-labels'); area.innerHTML = ''; window.removeEventListener('afterprint', done); };
  window.addEventListener('afterprint', done);
  // espera o logo carregar antes de abrir a impressão
  const logo = area.querySelector('img');
  const go = () => setTimeout(() => window.print(), 60);
  if (logo && !logo.complete) { logo.onload = logo.onerror = go; } else go();
}

/* QR de um equipamento só, na ficha (para mostrar na tela ou imprimir) */
function showEquipQr(id) {
  const r = getResource(id); if (!r) return;
  openModal(`
    <div class="modal-head"><div><div class="modal-title">QR code</div><div class="modal-sub">${escapeHtml(r.name)}</div></div>
      <button class="modal-close" onclick="closeModal()" aria-label="Fechar">${icon('x')}</button></div>
    <div class="modal-body center">
      <div class="qr-big">${qrSvg(equipUrl(r.id))}</div>
      <div class="small muted mono qr-url">${escapeHtml(equipUrl(r.id))}</div>
    </div>
    <div class="modal-foot">
      <button class="btn" onclick="showResourceDetail('${r.id}')">Voltar</button>
      <button class="btn" onclick="copyEquipLink('${r.id}')">${icon('copy', 16)} Copiar link</button>
      <button class="btn dark" onclick="printQrLabels(['${r.id}'], 'large')">${icon('download', 16)} Imprimir etiqueta</button>
    </div>`);
}
function copyEquipLink(id) {
  const url = equipUrl(id);
  (navigator.clipboard?.writeText(url) || Promise.reject()).then(() => toast('Link copiado.', 'success'), () => toast(url, 'info'));
}

/* ---------- v11.24: QR Code do sistema (Painel técnico) ----------
   Mostra o QR que leva ao site, e permite enviar o link pelo WhatsApp,
   compartilhar a imagem do QR (no celular, pela folha de compartilhamento → WhatsApp),
   baixar a imagem e copiar o link. */
const SYSTEM_URL = 'https://labeme-reservas.web.app/';
const SYSTEM_SHARE_TEXT = `Sistema de Reservas do LABEME (CT/UFPB) — agende equipamentos e espaços do laboratório e acompanhe suas reservas: ${SYSTEM_URL}`;
function showSystemQr() {
  openModal(`
    <div class="modal-head"><div><div class="modal-title">QR Code do sistema</div><div class="modal-sub">Aponte a câmera do celular para abrir o LABEME Reservas</div></div>
      <button class="modal-close" onclick="closeModal()" aria-label="Fechar">${icon('x')}</button></div>
    <div class="modal-body center">
      <div class="qr-big sys-qr">${qrSvg(SYSTEM_URL)}</div>
      <div class="small mono qr-url"><a href="${SYSTEM_URL}" target="_blank" rel="noopener">${SYSTEM_URL.replace('https://', '').replace(/\/$/, '')}</a></div>
      <div class="sys-qr-actions">
        <button class="btn wa-btn" onclick="shareSystemLinkWhatsApp()">${waIcon()} Enviar link pelo WhatsApp</button>
        <button class="btn" onclick="shareSystemQrImage()">${icon('share', 16)} Compartilhar imagem do QR</button>
        <button class="btn" onclick="downloadSystemQrImage()">${icon('download', 16)} Baixar imagem</button>
        <button class="btn" onclick="copySystemLink()">${icon('copy', 16)} Copiar link</button>
      </div>
    </div>`);
}
function waIcon() {
  return '<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2zm0 18.2c-1.5 0-3-.4-4.3-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8-.2-.1-.4-.1-.6.1l-.8 1c-.1.2-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.2-.4.2-.4.7-1.3.1-.2 0-.3 0-.4l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5c-.2 0-.4.1-.6.3-.2.2-.8.8-.8 2s.8 2.3.9 2.5c.1.2 1.6 2.5 4 3.5 1.5.6 2.1.7 2.8.6.5-.1 1.5-.6 1.7-1.2.2-.6.2-1.1.1-1.2l-.4-.1z"/></svg>';
}
function shareSystemLinkWhatsApp() {
  window.open('https://wa.me/?text=' + encodeURIComponent(SYSTEM_SHARE_TEXT), '_blank', 'noopener');
}
function copySystemLink() {
  (navigator.clipboard?.writeText(SYSTEM_URL) || Promise.reject()).then(() => toast('Link copiado.', 'success'), () => toast(SYSTEM_URL, 'info'));
}
/* Imagem para divulgar: cabeçalho azul-marinho com o logo, QR no centro e o endereço embaixo (PNG 1080×1350) */
async function systemQrCanvas() {
  const W = 1080, H = 1350, navy = '#092B4D', gold = '#E8B341';
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d');
  try { await document.fonts?.ready; } catch (_) {}
  const font = (w, px) => `${w} ${px}px Poppins, "Segoe UI", Roboto, Arial, sans-serif`;
  g.fillStyle = '#ffffff'; g.fillRect(0, 0, W, H);
  g.fillStyle = navy; g.fillRect(0, 0, W, 300);
  g.fillStyle = gold; g.fillRect(0, 300, W, 10);
  const logo = await new Promise(res => { const im = new Image(); im.onload = () => res(im); im.onerror = () => res(null); im.src = 'assets/labeme-logo-white.png'; });
  if (logo) { const h = 120, w = logo.width * h / logo.height; g.drawImage(logo, (W - w) / 2, 60, w, h); }
  g.textAlign = 'center'; g.fillStyle = '#ffffff'; g.font = font(600, 40);
  g.fillText('Sistema de Reservas', W / 2, logo ? 250 : 170);
  // QR
  const q = qrcode(0, 'M'); q.addData(SYSTEM_URL); q.make();
  const n = q.getModuleCount(), size = 700, cell = Math.floor(size / n), qs = cell * n;
  const x0 = (W - qs) / 2, y0 = 380;
  g.fillStyle = navy;
  for (let r = 0; r < n; r++) for (let col = 0; col < n; col++) if (q.isDark(r, col)) g.fillRect(x0 + col * cell, y0 + r * cell, cell, cell);
  g.fillStyle = '#0f1b2a'; g.font = font(700, 46);
  g.fillText('labeme-reservas.web.app', W / 2, y0 + qs + 110);
  g.fillStyle = '#44546a'; g.font = font(500, 32);
  g.fillText('Aponte a câmera do celular para acessar', W / 2, y0 + qs + 165);
  g.fillText('LABEME · CT/UFPB', W / 2, H - 50);
  return c;
}
async function systemQrBlob() {
  const c = await systemQrCanvas();
  return new Promise(res => c.toBlob(res, 'image/png'));
}
async function shareSystemQrImage() {
  try {
    const blob = await systemQrBlob();
    const file = new File([blob], 'qrcode-labeme-reservas.png', { type: 'image/png' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({ files: [file], text: SYSTEM_SHARE_TEXT, title: 'LABEME Reservas' });
      return;
    }
    downloadBlob(blob, 'qrcode-labeme-reservas.png');
    toast('Imagem baixada. No WhatsApp, anexe a imagem "qrcode-labeme-reservas.png".', 'info');
  } catch (e) {
    if (e && e.name === 'AbortError') return;   // a pessoa fechou a folha de compartilhamento
    console.warn(e); toast('Não foi possível compartilhar a imagem. Use "Baixar imagem".', 'warn');
  }
}
async function downloadSystemQrImage() {
  try { downloadBlob(await systemQrBlob(), 'qrcode-labeme-reservas.png'); toast('Imagem do QR Code baixada.', 'success'); }
  catch (e) { console.warn(e); toast('Não foi possível gerar a imagem.', 'error'); }
}
function downloadBlob(blob, name) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
