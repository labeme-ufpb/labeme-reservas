/* ============================================================
   admin.js — Painel da coordenação (v10)
   Abas: Pendentes · Devoluções · Recursos · Usuários · Reservas ·
         Relatórios · Configurações · Backup
   ============================================================ */

let adminTab = 'pending';
let adminResSearch = '', adminUserSearch = '', adminUserCat = 'all';
let allResFilters = { status: 'all', from: '', to: '', q: '' };
let histFilters = { resourceId: 'all', q: '', from: '', to: '' };   // v11.25: Histórico de uso
let reportPeriod = 'semester';

const ADMIN_TABS = [
  ['pending', 'Pendentes', 'clock'], ['today', 'Hoje', 'calendar'], ['week', 'Próximos 7 dias', 'calendar'], ['future', 'Reservas futuras', 'calendar'], ['returns', 'Devoluções', 'camera'], ['resources', 'Recursos', 'box'], ['maintenance', 'Manutenção', 'wrench'],
  ['users', 'Usuários', 'users'], ['announcements', 'Avisos', 'megaphone'], ['all-res', 'Reservas', 'list'], ['history', 'Histórico de uso', 'history'], ['reports', 'Relatórios', 'chart'],
  ['settings', 'Configurações', 'settings'], ['backup', 'Backup', 'database']
];

function setAdminTab(tab) { adminTab = tab; renderAdmin(); }
/* v11.15: caixas do topo abrem a lista correspondente e rolam a tela até ela */
function openAdminCard(tab) {
  setAdminTab(tab);
  const el = document.getElementById('adminContent'); if (!el) return;
  const top = el.getBoundingClientRect().top + window.scrollY - 84;
  window.scrollTo({ top: Math.max(0, top), behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  const h = el.querySelector('.panel-title'); if (h) { h.setAttribute('tabindex', '-1'); h.focus({ preventScroll: true }); }
}
function adminLists() {
  const R = window.db.reservations, today = todayISO(), weekEnd = addDaysISO(today, 7);
  const live = ['approved', 'in_use', 'awaiting_return'];
  const byTime = (a, b) => (a.date + reservationRange(a).start).localeCompare(b.date + reservationRange(b).start);
  return {
    today, byTime,
    pending: R.filter(r => r.status === 'pending'),
    todayList: R.filter(r => showsInToday(r, today)).sort(byTime),
    // próximos 7 dias: de amanhã em diante (o que é de hoje fica na caixa "Hoje")
    week: R.filter(r => live.includes(r.status) && resOverlapsDates(r, addDaysISO(today, 1), weekEnd)).sort(byTime),
    returns: R.filter(r => r.status === 'awaiting_return' || isOverdueReturn(r)),
    // v11.16: reservas futuras = próximos 60 dias, a partir de amanhã
    future: upcomingReservations(addDaysISO(today, 1), FUTURE_DAYS)
  };
}

function renderAdmin() {
  if (!isAdmin()) return showView('calendar');
  const L = adminLists(), today = L.today;
  const pending = L.pending.length, returns = L.returns.length;
  const badges = { pending, today: L.todayList.length, returns, maintenance: maintenanceBadgeCount() };

  document.getElementById('adminSide').innerHTML = ADMIN_TABS.map(([k, l, ic]) =>
    `<button class="${adminTab === k ? 'active' : ''}" aria-current="${adminTab === k ? 'page' : 'false'}" onclick="setAdminTab('${k}')">${icon(ic, 17)}<span>${l}</span>${badges[k] ? `<span class="badge">${badges[k]}</span>` : ''}</button>`).join('');

  const maint = window.db.resources.filter(r => r.active && r.status === 'maintenance').length;
  const card = (tab, accent, label, value, foot) =>
    `<button class="stat-card ${accent} ${adminTab === tab ? 'is-active' : ''}" aria-pressed="${adminTab === tab}" onclick="openAdminCard('${tab}')"><div class="stat-label">${label}</div><div class="stat-value">${value}</div><div class="stat-foot">${foot}</div></button>`;
  document.getElementById('statsRow').innerHTML =
    card('pending', 'accent-amber', 'Pendentes', pending, pending ? 'toque para aprovar ou recusar' : 'aguardando aprovação') +
    card('today', 'accent-green', 'Hoje', L.todayList.length, fmtDateShort(today)) +
    card('week', 'accent-steel', 'Próximos 7 dias', L.week.length, 'reservas confirmadas') +
    card('future', 'accent-steel', 'Reservas futuras', L.future.length, `próximos ${FUTURE_DAYS} dias`) +
    card('returns', 'accent-steel', 'Devoluções', returns, 'a conferir / atrasadas') +
    card('maintenance', 'accent-navy', 'Em manutenção', maint, `de ${window.db.resources.filter(r => r.active).length} recursos ativos`);

  const content = document.getElementById('adminContent');
  const fn = { pending: adminPending, today: adminToday, week: adminWeek, future: adminFuture, returns: adminReturns, resources: adminResources, maintenance: maintenanceOverviewHtml, users: adminUsers, announcements: adminAnnouncements, 'all-res': adminAllReservations, history: adminHistory,
    reports: adminReports, settings: adminSettings, backup: adminBackup }[adminTab] || adminPending;
  content.innerHTML = fn();
}

function panel(title, sub, body, actions = '') {
  return `<div class="panel"><div class="panel-head"><div><div class="panel-title">${title}</div>${sub ? `<div class="panel-sub">${sub}</div>` : ''}</div>${actions ? `<div class="flex-row wrap">${actions}</div>` : ''}</div>${body}</div>`;
}
function emptyBox(msg, ic = 'check') { return `<div class="empty">${icon(ic, 28)}<div>${msg}</div></div>`; }

function adminPending() {
  const list = window.db.reservations.filter(r => r.status === 'pending').sort((a, b) => a.date.localeCompare(b.date) || a.createdAt - b.createdAt);
  return panel('Reservas pendentes', list.length ? `${list.length} aguardando análise — mais próximas primeiro.` : '',
    list.length ? `<div class="panel-body"><div class="res-list">${list.map(r => reservationRow(r, { quick: true })).join('')}</div></div>` : emptyBox('Nenhuma reserva pendente — tudo em dia!'));
}
function adminToday() {
  const { todayList, today } = adminLists();
  return panel(`Hoje — ${fmtDateLong(today)}`, todayList.length ? `${todayList.length} uso(s) previsto(s). Inicie, conclua ou confira devoluções na própria linha.` : '',
    todayList.length ? `<div class="panel-body"><div class="res-list">${todayList.map(r => reservationRow(r, { quick: true })).join('')}</div></div>` : emptyBox('Nenhum uso previsto para hoje.', 'calendar'));
}
function adminWeek() {
  const { week, today } = adminLists();
  const byDay = {};
  week.forEach(r => (byDay[r.date <= today ? addDaysISO(today, 1) : r.date] ||= []).push(r));
  return panel('Próximos 7 dias', week.length ? `${week.length} reserva(s) confirmada(s), a partir de amanhã.` : '',
    week.length ? `<div class="panel-body">${Object.entries(byDay).map(([d, list]) =>
      `<section class="agenda-day"><h3>${fmtDateLong(d)}</h3><div class="res-list">${list.map(r => reservationRow(r, { quick: true })).join('')}</div></section>`).join('')}</div>`
      : emptyBox('Nenhuma reserva confirmada nos próximos 7 dias.', 'calendar'));
}
function adminFuture() {
  const { future, today } = adminLists(), from = addDaysISO(today, 1);
  return panel('Reservas futuras', future.length ? `${future.length} reserva(s) confirmada(s) nos próximos ${FUTURE_DAYS} dias — de amanhã até ${fmtDateLong(addDaysISO(today, FUTURE_DAYS))}.` : '',
    future.length ? `<div class="panel-body">${agendaByDayHtml(future, from)}</div>` : emptyBox(`Nenhuma reserva confirmada nos próximos ${FUTURE_DAYS} dias.`, 'calendar'));
}
function adminReturns() {
  const list = window.db.reservations.filter(r => r.status === 'awaiting_return' || isOverdueReturn(r)).sort((a, b) => a.date.localeCompare(b.date));
  return panel('Devoluções', 'Fotos aguardando conferência e devoluções atrasadas.',
    list.length ? `<div class="panel-body"><div class="res-list">${list.map(r => reservationRow(r, { quick: true })).join('')}</div></div>` : emptyBox('Nenhuma devolução pendente.'));
}

/* ---------------- Recursos ---------------- */
function adminResources() {
  const t = normalizeTxt(adminResSearch);
  const list = window.db.resources.filter(r => !t || normalizeTxt([r.name, r.model, r.patrimonio, r.location, r.group].join(' ')).includes(t))
    .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR', { numeric: true }));
  const actions = `<div class="input-icon">${icon('search', 16)}<input type="search" placeholder="Buscar recurso" value="${escapeHtml(adminResSearch)}" oninput="adminResSearch=this.value;debouncedAdmin()"></div>
    <button class="btn" onclick="exportResourcesCSV()">${icon('download', 16)} CSV</button>
    <button class="btn" onclick="openQrLabelsModal()">${icon('qr', 16)} Etiquetas QR</button>
    <button class="btn dark" onclick="openResourceModal()">${icon('plus', 16)} Adicionar</button>`;
  return panel('Recursos', `${window.db.resources.length} cadastrados · ${window.db.resources.filter(r => r.active).length} ativos · ${window.db.resources.filter(r => r.status === 'maintenance').length} em manutenção`,
    `<div class="panel-body table-wrap"><table class="data-table res-admin-table">
      <thead><tr><th class="col-img"></th><th class="col-name">Nome</th><th class="col-loc">Local</th><th class="col-qty">Qtd</th><th class="col-rules">Regras</th><th class="col-st">Situação</th><th class="col-act right">Ações</th></tr></thead>
      <tbody>${list.map(r => {
        const img = safeImg(r.photo);
        const st = !r.active ? '<span class="pill denied">Inativo</span>' : r.status === 'maintenance' ? '<span class="pill maintenance">Manutenção</span>' : '<span class="pill approved">Disponível</span>';
        return `<tr>
          <td class="col-img">${img ? zoomPhotoBtn(`<img src="${img}" class="resource-thumb" alt="" loading="lazy">`, `viewResourcePhoto('${r.id}')`, `Ampliar foto de ${r.name}`) : `<div class="resource-thumb-empty">${icon('box', 16)}</div>`}</td>
          <td class="col-name"><strong>${escapeHtml(r.name)}</strong><div class="small muted">${escapeHtml([r.model, r.patrimonio && 'Pat. ' + r.patrimonio].filter(Boolean).join(' · '))}</div></td>
          <td class="col-loc small">${escapeHtml(r.location || '—')}</td>
          <td class="col-qty"><span class="m-label">Qtd </span>${r.totalQuantity || 1}</td>
          <td class="col-rules small">${(() => { const rules = [r.requiresTechnicianPresence && 'Técnico', r.requiresReturnPhoto && 'Foto'].filter(Boolean).join(' · '); return rules ? `<span class="m-label">Exige: </span>${rules}` : '<span class="m-hide">—</span>'; })()}</td>
          <td class="col-st">${st}</td>
          <td class="col-act right"><div class="row-actions">
            <button class="icon-btn" title="Histórico de uso" aria-label="Histórico de uso de ${escapeHtml(r.name)}" onclick="openResourceHistory('${r.id}')">${icon('history', 16)}</button>
            <button class="icon-btn" title="Editar" aria-label="Editar ${escapeHtml(r.name)}" onclick="openResourceModal('${r.id}')">${icon('edit', 16)}</button>
            <button class="icon-btn danger" title="Excluir" aria-label="Excluir ${escapeHtml(r.name)}" onclick="deleteResource('${r.id}')">${icon('trash', 16)}</button>
          </div></td></tr>`;
      }).join('')}</tbody></table></div>`, actions);
}
const debouncedAdmin = debounce(() => {
  const active = document.activeElement; const val = active?.value; const isSearch = active?.type === 'search';
  renderAdmin();
  if (isSearch) { const el = document.querySelector('#adminContent input[type=search]'); if (el) { el.focus(); el.setSelectionRange(val.length, val.length); } }
}, 200);

function openResourceModal(id) {
  if (!isAdmin()) return;
  const r = id ? getResource(id) : { name: '', type: 'equipment', mode: 'both', group: '', model: '', code: '', patrimonio: '', requiresTechnicianAssist: false,
    requiresTechnicianPresence: false, requiresReturnPhoto: false, description: '', active: true, status: 'available', photo: null, location: '', totalQuantity: 1, conditionNote: '' };
  const groups = [...new Set(window.db.resources.map(x => x.group).filter(Boolean))].sort();
  const locations = [...new Set(window.db.resources.map(x => x.location).filter(Boolean))].sort();
  window._resourcePhotoData = r.photo || null; window._resourcePhotoOriginal = null;
  const img = safeImg(r.photo, true);
  const chk = (idf, val, title, help) => `<label class="checkbox-field"><input type="checkbox" id="${idf}" ${val ? 'checked' : ''}><div class="cf-text"><strong>${title}</strong>${help}</div></label>`;
  openModal(`
    <div class="modal-head"><div><div class="modal-title">${id ? 'Editar' : 'Adicionar'} recurso</div></div>
      <button class="modal-close" onclick="closeModal()" aria-label="Fechar">${icon('x')}</button></div>
    <div class="modal-body">
      <div class="field"><span class="label">Foto</span>
        <label class="file-upload ${img ? 'has-file' : ''}" id="rPhotoLabel"><input type="file" accept="image/*" onchange="onResourcePhotoChange(event)">
          <div id="rPhotoText">${img ? 'Foto carregada — clique para trocar' : icon('camera') + ' Adicionar foto'}</div></label>
        <img id="rPhotoPreview" class="file-preview crop-preview" src="${img}" ${img ? '' : 'hidden'} alt="Prévia">
        <button type="button" class="btn small" id="rPhotoAdjust" onclick="adjustCurrentResourcePhoto()" ${img ? '' : 'hidden'} style="margin-top:8px;">${icon('edit', 15)} Ajustar enquadramento</button>
        <div class="field-help">Prefira foto na horizontal, com o equipamento centralizado. Depois de escolher, você ajusta o enquadramento (formato do cartão do catálogo).</div></div>
      <div class="field"><label for="rName">Nome <span class="req">*</span></label><input type="text" id="rName" value="${escapeHtml(r.name)}" placeholder="Ex.: Prensa hidráulica 100T"></div>
      <div class="field-row">
        <div class="field"><label for="rPatr">Patrimônio UFPB</label><input type="text" id="rPatr" value="${escapeHtml(r.patrimonio || '')}" placeholder="Ex.: 65-114.419"></div>
        <div class="field"><label for="rModel">Marca / modelo</label><input type="text" id="rModel" value="${escapeHtml(r.model || '')}"></div>
      </div>
      <div class="field-row">
        <div class="field"><label for="rGroupSel">Grupo</label>
          <select id="rGroupSel" onchange="document.getElementById('rGroupNew').hidden = this.value !== '__new__'; if (this.value === '__new__') document.getElementById('rGroupNew').focus();">
            <option value="">Selecione…</option>
            ${groups.map(g => `<option value="${escapeHtml(g)}" ${r.group === g ? 'selected' : ''}>${escapeHtml(g)}</option>`).join('')}
            <option value="__new__">+ Novo grupo…</option>
          </select>
          <input type="text" id="rGroupNew" placeholder="Nome do novo grupo" maxlength="60" hidden style="margin-top:8px;"></div>
        <div class="field"><label for="rLocation">Local</label><input type="text" id="rLocation" list="locList" value="${escapeHtml(r.location || '')}"><datalist id="locList">${locations.map(g => `<option value="${escapeHtml(g)}">`).join('')}</datalist></div>
      </div>
      <div class="field"><label for="rDesc">Descrição</label><textarea id="rDesc" rows="2" placeholder="Capacidade, normas aplicáveis, cuidados…">${escapeHtml(r.description || '')}</textarea></div>
      <div class="field-row three">
        <div class="field"><label for="rType">Tipo</label><select id="rType">${Object.entries(RESOURCE_TYPES).map(([k, v]) => `<option value="${k}" ${r.type === k ? 'selected' : ''}>${v}</option>`).join('')}</select></div>
        <div class="field"><label for="rMode">Modo de reserva</label><select id="rMode">${Object.entries(RESOURCE_MODES).map(([k, v]) => `<option value="${k}" ${r.mode === k ? 'selected' : ''}>${v}</option>`).join('')}</select></div>
        <div class="field"><label for="rQty">Quantidade</label><input type="number" id="rQty" value="${r.totalQuantity || 1}" min="1"></div>
      </div>
      <div class="section-label">Regras de uso</div>
      ${chk('rTechPresence', r.requiresTechnicianPresence, 'Presença de técnico obrigatória', 'Destaque ao usuário e no painel técnico.')}
      ${chk('rTechAssist', r.requiresTechnicianAssist, 'Acompanhamento técnico recomendado', 'Apenas informativo.')}
      ${chk('rReturnPhoto', r.requiresReturnPhoto, 'Devolução com foto obrigatória', 'Para itens portáteis: peneiras, ferramentas, moldes…')}
      ${chk('rMultiDay', r.allowMultiDay, 'Permitir reserva de vários dias (de… até…)', 'Para equipamentos usados por dias seguidos: estufas, câmaras, tanques de cura…')}
      <div class="field" id="rMaxDaysField" ${r.allowMultiDay ? '' : 'hidden'} style="margin-left:30px;max-width:260px;"><label for="rMaxDays">Máximo de dias por reserva</label>
        <input type="number" id="rMaxDays" min="2" max="90" value="${r.maxDays || 7}"></div>
      <div class="field-row" style="margin-top:14px;">
        <div class="field"><label for="rStatus">Situação</label><select id="rStatus">
          <option value="available" ${r.status !== 'maintenance' ? 'selected' : ''}>Disponível</option>
          <option value="maintenance" ${r.status === 'maintenance' ? 'selected' : ''}>Em manutenção</option></select>
          <div class="field-help">Ao entrar em manutenção, as reservas futuras são canceladas e os usuários avisados.</div></div>
        <div class="field"><label for="rActive">Visibilidade</label><select id="rActive">
          <option value="true" ${r.active ? 'selected' : ''}>Ativo</option><option value="false" ${!r.active ? 'selected' : ''}>Inativo (inservível / baixado)</option></select></div>
      </div>
      ${fixedBlocksEditorHtml(r)}
      <div class="section-label" style="margin-top:14px;">Vídeo explicativo</div>
      <div class="field"><label for="rVideo">Link do vídeo no YouTube</label>
        <input type="url" id="rVideo" value="${r.videoId ? ytWatch(r.videoId) : ''}" placeholder="https://youtu.be/…" oninput="previewVideoLink(this.value, 'rVideoPrev')">
        <div class="field-help">Aparece na ficha do equipamento (e ao escanear o QR code). Pode ser vídeo não listado.</div>
        <div id="rVideoPrev" class="video-prev">${r.videoId ? `<img src="${ytThumb(r.videoId)}" alt="Miniatura do vídeo">` : ''}</div></div>
      <div class="section-label" style="margin-top:14px;">Calibração</div>
      <div class="field-row">
        <div class="field"><label for="rCalEvery">Periodicidade (meses)</label><input type="number" id="rCalEvery" min="1" max="120" value="${r.calibrationEveryMonths || ''}" placeholder="Ex.: 12 (vazio = não controla)"></div>
        <div class="field"><label for="rCalDue">Próxima calibração</label><input type="date" id="rCalDue" value="${r.calibrationDue || ''}">
          <div class="field-help">Gera alerta para a equipe 30 dias antes do vencimento.</div></div>
      </div>
      <div class="field"><label for="rCond">Observação de estado</label><input type="text" id="rCond" value="${escapeHtml(r.conditionNote || '')}" placeholder="Ex.: falta instalação; aguardando peça"></div>
    </div>
    <div class="modal-foot"><button class="btn" onclick="closeModal()">Cancelar</button><button class="btn dark" onclick="saveResource('${id || ''}')">Salvar</button></div>`, true);
  document.getElementById('rMultiDay').addEventListener('change', e => { document.getElementById('rMaxDaysField').hidden = !e.target.checked; });
  document.getElementById('rType').addEventListener('change', e => { document.getElementById('rFixedSection').hidden = e.target.value !== 'space'; });
  renderFixedDraft();
}
function onResourcePhotoChange(e) {
  const file = e.target.files[0]; if (!file) return;
  e.target.value = '';   // permite escolher o mesmo arquivo de novo
  fileToDataURL(file, 2000, 0.9).then(d => {
    window._resourcePhotoOriginal = d;
    cropResourcePhoto(d);
  }).catch(err => toast(err.message, 'error'));
}
async function saveResource(id) {
  const v = x => document.getElementById(x).value.trim();
  if (v('rVideo') && !youtubeId(v('rVideo'))) return toast('Link do vídeo não reconhecido. Use o link do YouTube (ou deixe em branco).', 'error');
  const data = {
    name: v('rName'), description: v('rDesc'), location: v('rLocation'),
    group: v('rGroupSel') === '__new__' ? v('rGroupNew') : v('rGroupSel'), model: v('rModel'),
    patrimonio: v('rPatr'), conditionNote: v('rCond'),
    type: v('rType'), mode: v('rMode'), totalQuantity: Math.max(1, parseInt(v('rQty'), 10) || 1),
    active: v('rActive') === 'true', status: v('rStatus'),
    requiresTechnicianAssist: document.getElementById('rTechAssist').checked,
    requiresTechnicianPresence: document.getElementById('rTechPresence').checked,
    requiresReturnPhoto: document.getElementById('rReturnPhoto').checked,
    allowMultiDay: document.getElementById('rMultiDay').checked,
    maxDays: Math.min(90, Math.max(2, parseInt(v('rMaxDays'), 10) || 7)),
    photo: window._resourcePhotoData || null,
    videoId: youtubeId(v('rVideo')) || null,
    calibrationEveryMonths: Math.min(120, Math.max(1, parseInt(v('rCalEvery'), 10) || 0)) || null,
    calibrationDue: /^\d{4}-\d{2}-\d{2}$/.test(v('rCalDue')) ? v('rCalDue') : null,
    fixedBlocks: v('rType') === 'space' ? cleanFixedBlocks(_fixedDraft) : []
  };
  if (!data.name) return toast('Informe o nome.', 'error');
  if (!data.group) return toast(document.getElementById('rGroupSel').value === '__new__' ? 'Digite o nome do novo grupo.' : 'Escolha o grupo do equipamento.', 'error');
  { const same = window.db.resources.map(x => x.group).find(g => g && normalizeTxt(g) === normalizeTxt(data.group)); if (same) data.group = same; } // evita grupo duplicado por acento/maiúscula
  let cancelled = 0;
  const target = id ? getResource(id) : null;
  if (target && ((target.status !== 'maintenance' && data.status === 'maintenance') || (target.active && !data.active))) {
    cancelled = cancelFutureReservationsOf(id, data.status === 'maintenance' ? 'Equipamento entrou em manutenção' : 'Recurso retirado de uso');
  }
  const saved = target || { id: uid('r'), ...data, createdAt: Date.now() };
  if (target) Object.assign(target, data);
  else window.db.resources.push(saved);
  if (!saveDB()) return;
  window._resourcePhotoData = null; window._resourcePhotoOriginal = null;
  closeModal();
  toast(cancelled ? `Salvo — ${cancelled} reserva(s) futura(s) cancelada(s) e usuários avisados.` : 'Recurso salvo.', cancelled ? 'warn' : 'success');
  refreshCurrentView();
  if (saved.fixedBlocks?.length && saved.active && saved.status !== 'maintenance') {   // reservas que já estavam nesses horários
    const n = await resolveFixedConflicts(saved);
    if (n) { toast(`${n} reserva(s) em horário fixo cancelada(s) e usuários avisados.`, 'warn'); refreshCurrentView(); }
  }
}
function cancelFutureReservationsOf(resourceId, reason) {
  let n = 0;
  window.db.reservations.forEach(x => {
    if (x.resourceId === resourceId && resEnd(x) >= todayISO() && ['pending','approved'].includes(x.status)) {
      x.status = 'cancelled'; x.cancelReason = reason; x.cancelledAt = Date.now(); x.cancelledBy = currentUser()?.id;
      logReservation(x, 'maintenance_cancel', { reason });
      notifyUser(x.userId, `⚠️ Sua reserva foi cancelada: ${resLabel(x)}. Motivo: ${reason}. Desculpe o transtorno — procure a equipe técnica para remarcar.`);
      n++;
    }
  });
  return n;
}
async function deleteResource(id) {
  const r = getResource(id); if (!r) return;
  const used = window.db.reservations.some(x => x.resourceId === id);
  if (used) {
    const ans = await askConfirm({ title: 'Recurso com histórico', body: `<strong>${escapeHtml(r.name)}</strong> tem reservas registradas. Para preservar o histórico ele será marcado como <strong>inativo</strong> (some do catálogo) e as reservas futuras serão canceladas.`, okLabel: 'Inativar', danger: true });
    if (!ans) return;
    const n = cancelFutureReservationsOf(id, 'Recurso retirado de uso');
    r.active = false; saveDB(); toast(`Recurso inativado${n ? ` — ${n} reserva(s) cancelada(s)` : ''}.`, 'warn');
  } else {
    const ans = await askConfirm({ title: 'Excluir recurso', body: `Excluir <strong>${escapeHtml(r.name)}</strong> definitivamente?`, okLabel: 'Excluir', danger: true });
    if (!ans) return;
    window.db.resources = window.db.resources.filter(x => x.id !== id); saveDB(); toast('Recurso excluído.', 'warn');
  }
  renderAdmin();
}
function exportResourcesCSV() {
  const rows = [['Nome','Marca/modelo','Patrimônio','Grupo','Local','Quantidade','Situação','Ativo','Técnico obrigatório','Foto na devolução','Observação']];
  window.db.resources.forEach(r => rows.push([r.name, r.model, r.patrimonio, r.group, r.location, r.totalQuantity, r.status === 'maintenance' ? 'Em manutenção' : 'Disponível', r.active ? 'Sim' : 'Não', r.requiresTechnicianPresence ? 'Sim' : 'Não', r.requiresReturnPhoto ? 'Sim' : 'Não', r.conditionNote]));
  downloadFile(`labeme-recursos-${todayISO()}.csv`, toCSV(rows), 'text/csv');
}

/* ---------------- Usuários ---------------- */
function adminUsers() {
  const t = normalizeTxt(adminUserSearch);
  const byText = window.db.users.filter(u => !t || normalizeTxt([u.name, u.email, u.advisor, u.institution, CATEGORY_LABELS[u.category]].join(' ')).includes(t));
  const list = byText.filter(u => adminUserCat === 'all' || (adminUserCat === 'none' ? !CATEGORY_LABELS[u.category] : u.category === adminUserCat))
    .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  // v11.21: legenda de cores por vínculo, que também filtra a lista
  const catCount = k => byText.filter(u => k === 'none' ? !CATEGORY_LABELS[u.category] : u.category === k).length;
  const chip = (k, label, c) => `<button type="button" class="cat-chip ${adminUserCat === k ? 'is-on' : ''}" aria-pressed="${adminUserCat === k}" onclick="adminUserCat='${k}';renderAdmin()" style="--chip-bg:${c.bg};--chip-fg:${c.fg}">${escapeHtml(label)} <b>${k === 'all' ? byText.length : catCount(k)}</b></button>`;
  const legend = `<div class="cat-legend">${chip('all', 'Todos', { bg: '#ffffff', fg: '#092B4D' })}${CATEGORY_ORDER.filter(k => catCount(k) || adminUserCat === k).map(k => chip(k, CATEGORY_LABELS[k], categoryColor(k))).join('')}${catCount('none') ? chip('none', 'Sem vínculo', categoryColor('')) : ''}</div>`;
  const counts = {}; window.db.reservations.forEach(r => counts[r.userId] = (counts[r.userId] || 0) + 1);
  const actions = `<div class="input-icon">${icon('search', 16)}<input type="search" placeholder="Buscar usuário" value="${escapeHtml(adminUserSearch)}" oninput="adminUserSearch=this.value;debouncedAdmin()"></div>
    <button class="btn" onclick="exportUsersCSV()">${icon('download', 16)} CSV</button>
    <button class="btn dark" onclick="openCreateUserModal()">${icon('plus', 16)} Cadastrar</button>`;
  return panel('Usuários', `${window.db.users.length} contas · ${window.db.users.filter(u => u.active === false).length} desativadas`,
    `${legend}<div class="panel-body table-wrap"><table class="data-table users-table">
      <thead><tr><th class="col-av"></th><th>Nome</th><th class="col-cat">Categoria</th><th class="col-role">Papel</th><th class="col-adv">Orientador / instituição</th><th class="col-num">Reservas</th><th class="col-last">Último acesso</th><th class="col-edit"><span class="visually-hidden">Editar</span></th></tr></thead>
      <tbody>${list.map(u => {
        const role = (u.role === 'admin' ? '<span class="pill approved">Coordenação</span>' : u.role === 'technician' ? '<span class="pill completed">Técnico</span>' : 'Usuário') + (u.active === false ? ' <span class="pill denied">Desativado</span>' : '');
        const staffPill = u.role === 'admin' ? '<span class="pill approved">Coordenação</span>' : u.role === 'technician' ? '<span class="pill completed">Técnico</span>' : '';
        const mobileMeta = [categoryPill(u.category), staffPill, u.active === false ? '<span class="pill denied">Desativado</span>' : ''].filter(Boolean).join(' ') || 'Usuário';
        return `<tr class="clickable ${u.active === false ? 'row-muted' : ''}" onclick="openUserModal('${u.id}')">
        <td class="col-av">${categoryAvatar(u, 'small')}</td>
        <td class="col-name"><strong>${escapeHtml(u.name)}</strong>${profileMissing(u).length ? ` <span class="pill pending" title="Falta: ${escapeHtml(profileMissing(u).join(', '))}">Cadastro incompleto</span>` : ''}<div class="small muted">${escapeHtml(u.email)}</div><div class="users-mobile-meta">${mobileMeta}</div></td>
        <td class="col-cat">${categoryPill(u.category) || '—'}</td>
        <td class="col-role">${role}</td>
        <td class="col-adv small">${escapeHtml(u.advisor || u.institution || '—')}</td>
        <td class="col-num">${counts[u.id] || 0}</td>
        <td class="col-last small muted">${u.lastLoginAt ? fmtDateTime(u.lastLoginAt) : 'nunca'}</td>
        <td class="col-edit right"><button class="icon-btn" title="Editar" aria-label="Editar ${escapeHtml(u.name)}" onclick="event.stopPropagation();openUserModal('${u.id}')">${icon('edit', 16)}</button></td>
      </tr>`; }).join('')}</tbody></table></div>`, actions);
}
function exportUsersCSV() {
  const rows = [['Nome','E-mail','WhatsApp','Categoria','Papel','Orientador','Instituição','Ativo','Cadastro','Último acesso']];
  window.db.users.forEach(u => rows.push([u.name, u.email, u.phone, CATEGORY_LABELS[u.category], ROLE_LABELS[u.role], u.advisor, u.institution, u.active === false ? 'Não' : 'Sim', u.createdAt ? fmtDateTime(u.createdAt) : '', u.lastLoginAt ? fmtDateTime(u.lastLoginAt) : '']));
  downloadFile(`labeme-usuarios-${todayISO()}.csv`, toCSV(rows), 'text/csv');
}

function userFormFields(u = {}) {
  return `
    <div class="field"><label for="cuName">Nome completo <span class="req">*</span></label><input type="text" id="cuName" value="${escapeHtml(u.name || '')}"></div>
    <div class="field-row">
      <div class="field"><label for="cuEmail">E-mail <span class="req">*</span></label><input type="email" id="cuEmail" value="${escapeHtml(u.email || '')}" ${u.id ? 'disabled' : ''}></div>
      <div class="field"><label for="cuPhone">WhatsApp</label><input type="tel" id="cuPhone" value="${escapeHtml(u.phone || '')}" placeholder="(83) 9XXXX-XXXX"></div>
    </div>
    <div class="field-row">
      <div class="field"><label for="cuCategory">Categoria <span class="req">*</span></label>
        <select id="cuCategory" onchange="onCreateUserCategoryChange()"><option value="">Selecione…</option>
        ${CATEGORY_ORDER.map(k => `<option value="${k}" ${u.category === k ? 'selected' : ''}>${CATEGORY_LABELS[k]}</option>`).join('')}</select>
        <div class="field-help">"Graduação com vínculo" é só atribuída pela coordenação, para alunos com autonomia no laboratório.</div></div>
      <div class="field"><label for="cuRole">Papel no sistema</label>
        <select id="cuRole" ${u.id && u.id === currentUser()?.id ? 'disabled' : ''}>
          ${Object.entries(ROLE_LABELS).map(([k, v]) => `<option value="${k}" ${(u.role || 'user') === k ? 'selected' : ''}>${v}</option>`).join('')}</select>
        ${u.id && u.id === currentUser()?.id ? '<div class="field-help">Você não pode alterar o próprio papel.</div>' : '<div class="field-help">Técnicos e coordenação aprovam reservas.</div>'}</div>
    </div>
    <div class="field" id="cuAdvisorField" ${ADVISOR_CATEGORIES.includes(u.category) ? '' : 'hidden'}><label for="cuAdvisor">Orientador(a)</label><input type="text" id="cuAdvisor" value="${escapeHtml(u.advisor || '')}"></div>
    <div class="field" id="cuInstitutionField" ${EXTERNAL_CATEGORIES.includes(u.category) ? '' : 'hidden'}><label for="cuInstitution">Instituição</label><input type="text" id="cuInstitution" value="${escapeHtml(u.institution || '')}"></div>`;
}
function onCreateUserCategoryChange() {
  const cat = document.getElementById('cuCategory').value;
  document.getElementById('cuAdvisorField').hidden = !ADVISOR_CATEGORIES.includes(cat);
  document.getElementById('cuInstitutionField').hidden = !EXTERNAL_CATEGORIES.includes(cat);
  if (cat === 'tecnico' && document.getElementById('cuRole').value === 'user') document.getElementById('cuRole').value = 'technician';
}
function openCreateUserModal() {
  if (!isAdmin()) return;
  openModal(`
    <div class="modal-head"><div><div class="modal-title">Cadastrar usuário</div><div class="modal-sub">Alunos, professores, técnicos ou coordenação</div></div>
      <button class="modal-close" onclick="closeModal()" aria-label="Fechar">${icon('x')}</button></div>
    <div class="modal-body">${userFormFields()}
      <div class="field"><span class="label">Senha</span>
        <div class="seg">
          <label><input type="radio" name="cuPwdMode" value="email" checked onchange="onCreateUserPwdMode()"><span>A pessoa cria por e-mail (recomendado)</span></label>
          <label><input type="radio" name="cuPwdMode" value="manual" onchange="onCreateUserPwdMode()"><span>Definir senha inicial agora</span></label>
        </div></div>
      <div class="info-box" id="cuPwdEmailInfo">Enviaremos um e-mail para a pessoa criar a própria senha. Depois ela usa <strong>Entrar</strong> — não "Criar conta".</div>
      <div id="cuPwdManual" hidden>
        <div class="field-row">
          <div class="field"><label for="cuPwd">Senha inicial <span class="req">*</span></label><input type="password" id="cuPwd" autocomplete="new-password"></div>
          <div class="field"><label for="cuPwdConfirm">Confirmar <span class="req">*</span></label><input type="password" id="cuPwdConfirm" autocomplete="new-password"></div>
        </div>
        <div class="field-help">Informe a senha à pessoa e oriente a usar <strong>Entrar</strong> (não "Criar conta") e a trocar a senha no primeiro acesso.</div>
      </div>
    </div>
    <div class="modal-foot"><button class="btn" onclick="closeModal()">Cancelar</button><button class="btn dark" onclick="submitCreateUser()">Criar usuário</button></div>`);
}
function onCreateUserPwdMode() {
  const manual = document.querySelector('input[name=cuPwdMode]:checked')?.value === 'manual';
  document.getElementById('cuPwdManual').hidden = !manual;
  document.getElementById('cuPwdEmailInfo').hidden = manual;
}
function randomPassword() {
  const a = new Uint8Array(18); crypto.getRandomValues(a);
  return 'Lb' + Array.from(a, b => 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789'[b % 56]).join('') + '7';
}
async function submitCreateUser() {
  if (!isAdmin()) return;
  const v = x => document.getElementById(x).value.trim();
  const name = v('cuName'), email = v('cuEmail').toLowerCase(), category = v('cuCategory'), role = v('cuRole');
  const byEmail = document.querySelector('input[name=cuPwdMode]:checked')?.value !== 'manual';
  const pwd = byEmail ? randomPassword() : document.getElementById('cuPwd').value, conf = byEmail ? pwd : document.getElementById('cuPwdConfirm').value;
  if (!name || !email || !category || !pwd) return toast('Preencha os campos obrigatórios.', 'error');
  if (!validEmail(email)) return toast('E-mail inválido.', 'error');
  const prob = passwordProblem(pwd); if (prob) return toast(prob, 'error');
  if (pwd !== conf) return toast('As senhas não coincidem.', 'error');
  if (window.db.users.some(u => (u.email || '').toLowerCase() === email)) return toast('E-mail já cadastrado.', 'error');
  const btn = document.querySelector('#modal .modal-foot .btn.dark'); if (btn) { btn.disabled = true; btn.textContent = 'Criando…'; }
  try {
    const id = await createAuthAccount(email, pwd);
    const u = { id, name, email, phone: v('cuPhone'), category, role, advisor: v('cuAdvisor'), institution: v('cuInstitution'),
      active: true, avatar: null, profileReminderShown: false, createdAt: Date.now(), createdBy: currentUser().id };
    await writeDocNow('users', u);
    let mailed = false;
    if (byEmail) { try { await sendResetEmail(email); mailed = true; } catch (e) { console.error(e); } }
    closeModal(); renderAdmin();
    openModal(`
      <div class="modal-head"><div><div class="modal-title">Usuário criado</div><div class="modal-sub">${escapeHtml(name)} · ${escapeHtml(email)}</div></div>
        <button class="modal-close" onclick="closeModal()" aria-label="Fechar">${icon('x')}</button></div>
      <div class="modal-body">
        ${byEmail ? (mailed
          ? `<div class="info-box success">Enviamos para <strong>${escapeHtml(email)}</strong> um link para a pessoa criar a própria senha (pode cair no spam).</div>`
          : `<div class="info-box danger">A conta foi criada, mas o e-mail de senha não foi enviado. Use "Enviar e-mail de nova senha" na ficha do usuário.</div>`)
          : `<div class="info-box">Informe a senha inicial à pessoa.</div>`}
        <p style="margin-top:12px;">Oriente a pessoa a usar <strong>Entrar</strong> com este e-mail — <strong>não</strong> "Criar conta", porque a conta já existe.</p>
        <p class="small muted">No primeiro acesso, o sistema pede o que faltar no cadastro (WhatsApp, orientador…).</p>
      </div>
      <div class="modal-foot"><button class="btn dark" onclick="closeModal()">Entendi</button></div>`);
  } catch (e) {
    if (btn) { btn.disabled = false; btn.textContent = 'Criar usuário'; }
    if (e && e.code === 'auth/email-already-in-use')
      return toast('Este e-mail já tem conta de acesso (provavelmente de um cadastro excluído daqui). Peça para a pessoa usar "Entrar" ou "Esqueci minha senha": o perfil é recriado no primeiro acesso.', 'error');
    toast(authErrorMessage(e), 'error');
  }
}
function openUserModal(id) {
  const u = getUser(id); if (!u || !isAdmin()) return;
  const self = u.id === currentUser().id;
  openModal(`
    <div class="modal-head"><div><div class="modal-title">Editar usuário</div><div class="modal-sub">Cadastro em ${u.createdAt ? fmtDate(localISO(new Date(u.createdAt))) : '—'}${u.rulesAcceptedAt ? ' · normas aceitas em ' + fmtDate(localISO(new Date(u.rulesAcceptedAt))) : ''}</div></div>
      <button class="modal-close" onclick="closeModal()" aria-label="Fechar">${icon('x')}</button></div>
    <div class="modal-body">
      <div class="center" style="margin-bottom:14px;">${renderAvatar(u, 'large')}</div>
      ${userFormFields(u)}
      <div class="section-label">Acesso</div>
      <div class="flex-row wrap">
        <button class="btn" onclick="closeModal();adminGenerateResetLink('${u.id}')">${icon('key', 16)} Enviar e-mail de nova senha</button>
        ${!self ? `<button class="btn ${u.active === false ? 'success' : 'danger'}" onclick="toggleUserActive('${u.id}')">${u.active === false ? 'Reativar conta' : 'Desativar conta'}</button>` : ''}
      </div>
    </div>
    <div class="modal-foot">
      ${!self ? `<button class="btn danger" onclick="deleteUser('${u.id}')">${icon('trash', 16)} Excluir</button>` : ''}
      <button class="btn" onclick="closeModal()">Cancelar</button><button class="btn dark" onclick="saveUser('${u.id}')">Salvar</button>
    </div>`);
}
function saveUser(id) {
  const u = getUser(id); if (!u || !isAdmin()) return;
  const v = x => document.getElementById(x).value.trim();
  if (!v('cuName')) return toast('Nome obrigatório.', 'error');
  u.name = v('cuName'); u.phone = v('cuPhone'); u.category = v('cuCategory') || u.category;
  if (!document.getElementById('cuRole').disabled) u.role = v('cuRole');
  u.advisor = ADVISOR_CATEGORIES.includes(u.category) ? v('cuAdvisor') : '';
  u.institution = EXTERNAL_CATEGORIES.includes(u.category) ? v('cuInstitution') : (u.institution || '');
  saveDB(); closeModal(); toast('Usuário atualizado.', 'success'); renderAdmin(); refreshAuthUI();
}
async function toggleUserActive(id) {
  const u = getUser(id); if (!u) return;
  if (u.active !== false) {
    const future = window.db.reservations.filter(r => r.userId === id && resEnd(r) >= todayISO() && ['pending','approved'].includes(r.status));
    const ans = await askConfirm({ title: 'Desativar conta', body: `${escapeHtml(u.name)} não conseguirá mais entrar.${future.length ? ` ${future.length} reserva(s) futura(s) serão canceladas.` : ''} O histórico é preservado.`, okLabel: 'Desativar', danger: true });
    if (!ans) return;
    future.forEach(r => { r.status = 'cancelled'; r.cancelReason = 'Conta desativada'; logReservation(r, 'cancelled', { reason: 'Conta desativada' }); });
    u.active = false;
  } else u.active = true;
  saveDB(); toast(u.active ? 'Conta reativada.' : 'Conta desativada.', u.active ? 'success' : 'warn'); renderAdmin();
}
async function deleteUser(id) {
  const u = getUser(id); if (!u) return;
  const resList = window.db.reservations.filter(r => r.userId === id);
  let ans;
  if (resList.length) {
    // Contas de teste: apaga também as reservas. Para contas reais, o certo é desativar (preserva o histórico).
    ans = await askConfirm({ title: 'Excluir usuário e reservas',
      body: `<strong>${escapeHtml(u.name)}</strong> tem <strong>${resList.length} reserva(s)</strong> no histórico. Excluir apaga o perfil, a conta de acesso (e-mail e senha), essas reservas e as mensagens trocadas com você — use só para contas de teste ou cadastros errados. Para quem já usou o laboratório, prefira <strong>Desativar conta</strong>.`,
      okLabel: `Excluir conta e ${resList.length} reserva(s)`, danger: true });
    if (!ans) return;
    window.db.reservations = window.db.reservations.filter(r => r.userId !== id);
    window.db.messages = window.db.messages.filter(m => m.fromUserId !== id && m.toUserId !== id);
  } else {
    ans = await askConfirm({ title: 'Excluir usuário', body: `Excluir <strong>${escapeHtml(u.name)}</strong>? Apaga o perfil e a conta de acesso (e-mail e senha): a pessoa poderá se cadastrar de novo com o mesmo e-mail. Para só impedir o acesso, prefira "Desativar conta".`, okLabel: 'Excluir', danger: true });
    if (!ans) return;
  }
  window.db.users = window.db.users.filter(x => x.id !== id);
  saveDB(); closeModal(); renderAdmin();
  // v11.13: apaga também o contato (e-mail/WhatsApp) e pede a exclusão da conta de acesso,
  // feita pelo GitHub Actions a cada ~10 min (o navegador não pode apagar a conta de outra pessoa)
  try {
    await fb.fs.collection('users').doc(id).delete();
    await fb.fs.collection('contacts').doc(id).delete();
    _sync.contacts?.delete(id);
    await fb.fs.collection('authDeletions').doc(id).set({ requestedAt: Date.now(), requestedBy: currentUser().id, status: 'pending' });
    toast('Usuário excluído. A conta de acesso (e-mail e senha) é apagada automaticamente em até 15 minutos; depois disso o e-mail pode ser cadastrado de novo.', 'warn');
  } catch (e) {
    console.error(e);
    toast('Perfil excluído, mas não foi possível pedir a exclusão da conta de acesso. Verifique a internet e exclua de novo, ou apague em Firebase → Authentication.', 'error');
  }
}

/* ---------------- Todas as reservas ---------------- */
function filteredAllReservations() {
  const f = allResFilters; const t = normalizeTxt(f.q);
  return window.db.reservations.filter(r => {
    if (f.status !== 'all' && r.status !== f.status) return false;
    if (f.from && resEnd(r) < f.from) return false;
    if (f.to && r.date > f.to) return false;
    if (t && !normalizeTxt([resourceName(r.resourceId), userName(r.userId), r.purpose, r.project].join(' ')).includes(t)) return false;
    return true;
  }).sort((a, b) => b.date.localeCompare(a.date) || reservationRange(b).start.localeCompare(reservationRange(a).start));
}
function adminAllReservations() {
  const list = filteredAllReservations();
  const f = allResFilters;
  const actions = `<button class="btn" onclick="exportReservationsCSV()">${icon('download', 16)} Exportar CSV (${list.length})</button>`;
  return panel('Todas as reservas', 'Filtre por período, status, recurso ou pessoa.',
    `<div class="panel-body">
      <div class="filter-bar">
        <div class="input-icon grow">${icon('search', 16)}<input type="search" placeholder="Recurso, pessoa, projeto…" value="${escapeHtml(f.q)}" oninput="allResFilters.q=this.value;debouncedAdmin()"></div>
        <select onchange="allResFilters.status=this.value;renderAdmin()" aria-label="Status"><option value="all">Todos os status</option>${Object.entries(RES_STATUS).map(([k, v]) => `<option value="${k}" ${f.status === k ? 'selected' : ''}>${v}</option>`).join('')}</select>
        <label class="inline-label">De <input type="date" value="${f.from}" onchange="allResFilters.from=this.value;renderAdmin()"></label>
        <label class="inline-label">Até <input type="date" value="${f.to}" onchange="allResFilters.to=this.value;renderAdmin()"></label>
      </div>
      ${list.length ? `<div class="res-list">${list.slice(0, 200).map(r => reservationRow(r, { quick: true })).join('')}</div>${list.length > 200 ? `<div class="small muted center mt-4">Mostrando 200 de ${list.length}. Refine os filtros ou exporte o CSV.</div>` : ''}` : emptyBox('Nenhuma reserva com esses filtros.', 'search')}
    </div>`, actions);
}
/* ---------- v11.25: Histórico de uso (quem usou e quando, por equipamento) ----------
   Conta como uso: em uso, aguardando conferência, devolvida, concluída e aprovada de hoje ou de antes.
   (Aprovadas que já passaram viram "concluída" automaticamente na manutenção diária.) */
const HIST_STATUSES = ['approved', 'in_use', 'awaiting_return', 'returned', 'completed'];
function historyList() {
  const f = histFilters, today = todayISO(), t = normalizeTxt(f.q);
  return window.db.reservations.filter(r => {
    if (!HIST_STATUSES.includes(r.status) || r.date > today) return false;
    if (f.resourceId !== 'all' && r.resourceId !== f.resourceId) return false;
    if (f.from && resEnd(r) < f.from) return false;
    if (f.to && r.date > f.to) return false;
    if (t) { const u = getUser(r.userId); if (!normalizeTxt([u?.name, u?.email, CATEGORY_LABELS[u?.category], u?.advisor, r.purpose, r.project].join(' ')).includes(t)) return false; }
    return true;
  }).sort((a, b) => b.date.localeCompare(a.date) || reservationRange(b).start.localeCompare(reservationRange(a).start));
}
function openResourceHistory(id) {
  histFilters = { resourceId: id, q: '', from: '', to: '' };
  if (typeof closeModal === 'function') closeModal();
  if (currentView !== 'admin') showView('admin');
  openAdminCard('history');
}
function histTrail(r) {
  const h = Array.isArray(r.history) ? r.history : [];
  const who = id => id === 'system' ? 'sistema' : shortName(userName(id), 2);
  const at = ms => new Date(ms).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  const parts = [];
  const ci = h.find(e => e.action === 'check_in');
  if (ci) parts.push(`início registrado ${at(ci.at)} por ${escapeHtml(who(ci.by))}`);
  const rs = h.find(e => e.action === 'return_sent');
  if (rs) parts.push(`devolução enviada ${at(rs.at)}`);
  const end = [...h].reverse().find(e => ['completed', 'return_confirmed', 'auto_completed'].includes(e.action));
  if (end) parts.push(end.action === 'auto_completed' ? 'concluída automaticamente' : `${end.action === 'return_confirmed' ? 'devolução conferida' : 'concluída'} ${at(end.at)} por ${escapeHtml(who(end.by))}`);
  return parts.join(' · ');
}
function histRowHtml(r, showRes) {
  const u = getUser(r.userId), res = getResource(r.resourceId);
  const rg = reservationRange(r), hrs = reservationHours(r);
  const nDays = Math.round((parseISO(resEnd(r)) - parseISO(r.date)) / 864e5) + 1;
  const when = isMultiDay(r) ? `${fmtDateShort(r.date)} a ${fmtDateShort(resEnd(r))} · ${nDays} dias` : `${rg.start}–${rg.end} · ${String(Math.round(hrs * 10) / 10).replace('.', ',')} h`;
  const trail = histTrail(r);
  const st = r.status === 'approved' ? '<span class="pill approved">Aprovada</span>' : statusPill(r.status);
  return `<button type="button" class="hist-row" onclick="showResDetail('${r.id}')">
    ${resRowLeadHtml(r.date, res, { noImg: !showRes })}
    <div class="hist-main">
      ${showRes ? `<div class="hist-res">${escapeHtml(res?.name || 'Recurso removido')}${r.quantity > 1 ? ` ×${r.quantity}` : ''}</div>` : ''}
      <div class="hist-who">${u ? categoryAvatar(u, 'small') : ''}<span class="hist-name">${escapeHtml(u?.name || 'Usuário removido')}</span>${u ? categoryPill(u.category) : ''}</div>
      <div class="hist-meta">${when}${r.purpose ? ` · ${escapeHtml(r.purpose)}` : ''}${r.project ? ` · ${escapeHtml(r.project)}` : ''}</div>
      ${trail ? `<div class="hist-trail">${trail}</div>` : ''}
    </div>
    <div class="hist-side">${st}</div>
  </button>`;
}
function adminHistory() {
  const f = histFilters, list = historyList();
  const res = f.resourceId !== 'all' ? getResource(f.resourceId) : null;
  if (f.resourceId !== 'all' && !res) f.resourceId = 'all';
  const groups = {};
  [...window.db.resources].sort((a, b) => a.name.localeCompare(b.name, 'pt-BR', { numeric: true }))
    .forEach(r => (groups[r.group || (r.type === 'space' ? 'Espaços' : 'Outros')] ||= []).push(r));
  const options = Object.keys(groups).sort((a, b) => a.localeCompare(b, 'pt-BR')).map(g =>
    `<optgroup label="${escapeHtml(g)}">${groups[g].map(r => `<option value="${r.id}" ${f.resourceId === r.id ? 'selected' : ''}>${escapeHtml(r.name)}${r.active ? '' : ' (inativo)'}</option>`).join('')}</optgroup>`).join('');
  const hours = list.reduce((s, r) => s + reservationHours(r), 0);
  const people = new Set(list.map(r => r.userId)).size;
  const last = list[0];
  const kpis = `<div class="kpi-grid hist-kpis">
      <div class="kpi"><span class="kpi-n">${list.length}</span><span class="kpi-l">usos</span></div>
      <div class="kpi"><span class="kpi-n">${String(Math.round(hours * 10) / 10).replace('.', ',')}</span><span class="kpi-l">horas</span></div>
      <div class="kpi"><span class="kpi-n">${people}</span><span class="kpi-l">pessoas</span></div>
      <div class="kpi"><span class="kpi-n">${last ? last.date.split('-').reverse().join('/') : '—'}</span><span class="kpi-l">último uso</span></div>
    </div>`;
  const head = res ? (() => { const img = safeImg(res.photo); return `<div class="hist-head">
      ${img ? zoomPhotoBtn(`<img src="${img}" alt="" class="hist-head-img">`, `viewResourcePhoto('${res.id}')`, `Ampliar foto de ${res.name}`) : `<div class="hist-head-img ph">${icon('box', 22)}</div>`}
      <div><div class="hist-head-name">${escapeHtml(res.name)}</div><div class="small muted">${escapeHtml([res.model, res.patrimonio && 'Pat. ' + res.patrimonio, res.location].filter(Boolean).join(' · ') || '—')}</div></div>
    </div>`; })() : '';
  // agrupa por mês
  const months = {};
  list.slice(0, 300).forEach(r => (months[r.date.slice(0, 7)] ||= []).push(r));
  const monthName = ym => { const s = new Date(ym + '-15T12:00:00').toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' }); return s.charAt(0).toUpperCase() + s.slice(1); };
  const body = list.length ? Object.entries(months).map(([ym, rs]) => `<section class="hist-month"><h3>${monthName(ym)} <span class="agenda-count">${rs.length}</span></h3>
      <div class="hist-list">${rs.map(r => histRowHtml(r, f.resourceId === 'all')).join('')}</div></section>`).join('')
      + (list.length > 300 ? `<div class="small muted center mt-4">Mostrando os 300 usos mais recentes de ${list.length}. Use o período ou exporte o CSV.</div>` : '')
    : emptyBox(f.resourceId === 'all' && !f.q && !f.from && !f.to ? 'Nenhum uso registrado ainda.' : 'Nenhum uso encontrado com esses filtros.', 'history');
  const actions = `<button class="btn" onclick="exportReservationsCSV(historyList())">${icon('download', 16)} Exportar CSV (${list.length})</button>`;
  return panel('Histórico de uso', 'Quem usou cada equipamento ou espaço, e quando. Toque num uso para ver a ficha completa.',
    `<div class="panel-body">
      <div class="filter-bar hist-filters">
        <label class="hist-res-pick"><span class="sr-only">Equipamento ou espaço</span>
          <select onchange="histFilters.resourceId=this.value;renderAdmin()" aria-label="Equipamento ou espaço"><option value="all" ${f.resourceId === 'all' ? 'selected' : ''}>Todos os equipamentos e espaços</option>${options}</select></label>
        <div class="input-icon grow">${icon('search', 16)}<input type="search" placeholder="Pessoa, vínculo, orientador, projeto…" value="${escapeHtml(f.q)}" oninput="histFilters.q=this.value;debouncedAdmin()"></div>
        <label class="inline-label">De <input type="date" value="${f.from}" onchange="histFilters.from=this.value;renderAdmin()"></label>
        <label class="inline-label">Até <input type="date" value="${f.to}" onchange="histFilters.to=this.value;renderAdmin()"></label>
        ${f.resourceId !== 'all' || f.q || f.from || f.to ? `<button class="btn small" onclick="histFilters={resourceId:'all',q:'',from:'',to:''};renderAdmin()">Limpar filtros</button>` : ''}
      </div>
      ${head}${kpis}${body}
    </div>`, actions);
}

function exportReservationsCSV(list = filteredAllReservations()) {
  const rows = [['Data','Data final','Início','Fim','Horas','Recurso','Grupo','Quantidade','Solicitante','E-mail','Categoria','Orientador','Atividade','Projeto','Descrição','Status','Criada em','Decidida por','Motivo recusa/cancelamento']];
  list.forEach(r => {
    const u = getUser(r.userId), res = getResource(r.resourceId), rg = reservationRange(r);
    rows.push([r.date, resEnd(r), isMultiDay(r) ? 'dia inteiro' : rg.start, isMultiDay(r) ? 'dia inteiro' : rg.end, reservationHours(r).toFixed(1).replace('.', ','), res?.name, res?.group, r.quantity, u?.name, u?.email, CATEGORY_LABELS[u?.category], u?.advisor,
      PURPOSE_TYPES[r.purposeType] || '', r.project, r.purpose, RES_STATUS[r.status], fmtDateTime(r.createdAt), r.decidedBy === 'auto' ? 'Automática' : (r.decidedBy ? userName(r.decidedBy) : ''), r.denyReason || r.cancelReason || '']);
  });
  downloadFile(`labeme-reservas-${todayISO()}.csv`, toCSV(rows), 'text/csv');
}

/* ---------------- Relatórios ---------------- */
function reportRange() {
  const today = todayISO(), d = new Date();
  if (reportPeriod === 'month') return [localISO(new Date(d.getFullYear(), d.getMonth(), 1)), today];
  if (reportPeriod === 'semester') return [localISO(new Date(d.getFullYear(), d.getMonth() < 6 ? 0 : 6, 1)), today];
  if (reportPeriod === 'year') return [`${d.getFullYear()}-01-01`, today];
  return ['0000-01-01', '9999-12-31'];
}
function barList(entries, unit = '') {
  const max = Math.max(1, ...entries.map(e => e[1]));
  return entries.length ? `<div class="bars">${entries.map(([label, val, sub]) => `<div class="bar-row"><div class="bar-label" title="${escapeHtml(label)}">${escapeHtml(label)}</div><div class="bar-track"><div class="bar-fill" style="width:${(val / max * 100).toFixed(1)}%"></div></div><div class="bar-val">${String(Math.round(val * 10) / 10).replace('.', ',')}${unit}${sub ? ` <span class="muted">${sub}</span>` : ''}</div></div>`).join('')}</div>` : '<div class="small muted">Sem dados no período.</div>';
}
function adminReports() {
  const [from, to] = reportRange();
  const inPeriod = window.db.reservations.filter(r => resOverlapsDates(r, from, to));
  const used = inPeriod.filter(r => ['approved','in_use','awaiting_return','returned','completed'].includes(r.status));
  const decided = inPeriod.filter(r => r.decidedAt && r.decidedBy !== 'auto');
  const avgDecisionH = decided.length ? decided.reduce((s, r) => s + (r.decidedAt - r.createdAt), 0) / decided.length / 36e5 : 0;
  const hours = used.reduce((s, r) => s + reservationHours(r), 0);
  const users = new Set(used.map(r => r.userId)).size;
  const denied = inPeriod.filter(r => r.status === 'denied').length;
  const cancelled = inPeriod.filter(r => r.status === 'cancelled').length;

  const agg = (keyFn, valFn = () => 1) => { const m = {}; used.forEach(r => { const k = keyFn(r); if (k) m[k] = (m[k] || 0) + valFn(r); }); return Object.entries(m).sort((a, b) => b[1] - a[1]); };
  const byRes = agg(r => resourceName(r.resourceId), reservationHours).slice(0, 10);
  const byGroup = agg(r => getResource(r.resourceId)?.group || 'Outros', reservationHours);
  const byCat = agg(r => CATEGORY_LABELS[getUser(r.userId)?.category] || 'Removido');
  const byPurpose = agg(r => PURPOSE_TYPES[r.purposeType] || 'Não informado');
  const byAdvisor = agg(r => getUser(r.userId)?.advisor || null).slice(0, 8);
  const neverUsed = window.db.resources.filter(x => x.active && x.status !== 'maintenance' && !used.some(r => r.resourceId === x.id)).length;
  const maint = window.db.resources.filter(x => x.active && x.status === 'maintenance');
  const periods = [['month', 'Este mês'], ['semester', 'Semestre'], ['year', 'Ano'], ['all', 'Tudo']];

  return `
    <div class="panel">
      <div class="panel-head"><div><div class="panel-title">Relatório de uso</div><div class="panel-sub">${from === '0000-01-01' ? 'Todo o período' : `${fmtDate(from)} a ${fmtDate(to)}`} · útil para relatórios institucionais, editais e prestação de contas.</div></div>
        <div class="flex-row wrap"><div class="seg small">${periods.map(([k, l]) => `<button class="${reportPeriod === k ? 'active' : ''}" onclick="reportPeriod='${k}';renderAdmin()">${l}</button>`).join('')}</div>
        <button class="btn" onclick="exportReservationsCSV(window.db.reservations.filter(r=>resOverlapsDates(r,'${from}','${to}')))">${icon('download', 16)} CSV</button></div></div>
      <div class="panel-body">
        <div class="kpi-grid">
          <div class="kpi"><span class="kpi-n">${used.length}</span><span class="kpi-l">usos confirmados</span></div>
          <div class="kpi"><span class="kpi-n">${Math.round(hours)}</span><span class="kpi-l">horas de equipamento</span></div>
          <div class="kpi"><span class="kpi-n">${users}</span><span class="kpi-l">usuários atendidos</span></div>
          <div class="kpi"><span class="kpi-n">${avgDecisionH ? avgDecisionH.toFixed(1).replace('.', ',') + ' h' : '—'}</span><span class="kpi-l">tempo médio de aprovação</span></div>
          <div class="kpi"><span class="kpi-n">${denied}</span><span class="kpi-l">recusadas</span></div>
          <div class="kpi"><span class="kpi-n">${cancelled}</span><span class="kpi-l">canceladas</span></div>
        </div>
      </div>
    </div>
    <div class="report-grid">
      ${panel('Equipamentos mais usados', 'Horas reservadas (top 10)', `<div class="panel-body">${barList(byRes, ' h')}</div>`)}
      ${panel('Uso por grupo', 'Horas reservadas', `<div class="panel-body">${barList(byGroup, ' h')}</div>`)}
      ${panel('Por categoria de usuário', 'Nº de reservas', `<div class="panel-body">${barList(byCat)}</div>`)}
      ${panel('Por tipo de atividade', 'Nº de reservas', `<div class="panel-body">${barList(byPurpose)}</div>`)}
      ${panel('Por orientador(a)', 'Nº de reservas dos orientandos', `<div class="panel-body">${barList(byAdvisor)}</div>`)}
      ${panel('Parque de equipamentos', '', `<div class="panel-body">
        <p><strong>${maint.length}</strong> em manutenção · <strong>${neverUsed}</strong> disponíveis sem nenhum uso no período.</p>
        ${maint.length ? `<ul class="plain-list">${maint.map(m => `<li>${escapeHtml(m.name)}${m.conditionNote ? ` <span class="muted small">— ${escapeHtml(m.conditionNote)}</span>` : ''}</li>`).join('')}</ul>` : ''}
      </div>`)}
    </div>`;
}

/* ---------------- Configurações ---------------- */
function adminSettings() {
  const s = window.db.settings;
  const auto = s.autoApproveCategories || [];
  return `
    ${panel('Aprovação automática por categoria', 'Categorias marcadas têm reservas aprovadas na hora. As demais ficam pendentes para técnicos/coordenação.',
      `<div class="panel-body"><div class="check-grid">${CATEGORY_ORDER.map(c => `<label class="checkbox-field"><input type="checkbox" class="auto-approve-cat" data-cat="${c}" ${auto.includes(c) ? 'checked' : ''}><div class="cf-text"><strong>${CATEGORY_LABELS[c]}</strong></div></label>`).join('')}</div>
      <div class="info-box mt-4">Sugestão: manter <strong>Graduação</strong> e <strong>Externo à UFPB</strong> com aprovação manual.</div>
      <button class="btn dark" onclick="saveAutoApproveSettings()">Salvar critérios</button></div>`)}
    <div style="height:16px"></div>
    ${panel('Regras de agendamento', '', `<div class="panel-body">
      <div class="field-row three">
        <div class="field"><label for="setMin">Antecedência mínima (h)</label><input type="number" id="setMin" value="${s.minAdvanceHours}" min="0"></div>
        <div class="field"><label for="setMax">Antecedência máxima (dias)</label><input type="number" id="setMax" value="${s.maxAdvanceDays}" min="1"></div>
        <div class="field"><label for="setMaxActive">Reservas futuras por usuário</label><input type="number" id="setMaxActive" value="${s.maxActivePerUser || 0}" min="0"><div class="field-help">0 = sem limite. Não se aplica à equipe.</div></div>
      </div>
      <div class="field-row">
        <div class="field"><label>Manhã</label><div class="flex-row">${timePickerHtml('setManhaStart', s.turnoManha.start, { label: 'Manhã, início' })}<span>às</span>${timePickerHtml('setManhaEnd', s.turnoManha.end, { label: 'Manhã, fim' })}</div></div>
        <div class="field"><label>Tarde</label><div class="flex-row">${timePickerHtml('setTardeStart', s.turnoTarde.start, { label: 'Tarde, início' })}<span>às</span>${timePickerHtml('setTardeEnd', s.turnoTarde.end, { label: 'Tarde, fim' })}</div></div>
      </div>
      <label class="checkbox-field"><input type="checkbox" id="setWeekends" ${s.allowWeekends ? 'checked' : ''}><div class="cf-text"><strong>Permitir reservas aos sábados e domingos</strong></div></label>
      <div class="field mt-4"><label for="setClosed">Feriados e recessos (um por linha, AAAA-MM-DD)</label>
        <textarea id="setClosed" rows="4" placeholder="2026-11-20&#10;2026-12-24">${escapeHtml((s.closedDates || []).join('\n'))}</textarea></div>
      <div class="field"><label for="setRules">Normas de uso (exibidas no cadastro)</label><textarea id="setRules" rows="9" oninput="document.getElementById('setRulesPrev').innerHTML = rulesHtml(this.value)">${escapeHtml(s.labRules || '')}</textarea>
        <div class="field-help">Use Enter para separar parágrafos. Linhas que começam com "-" aparecem como tópicos. Prévia de como fica no cadastro:</div>
        <div class="rules-box"><div id="setRulesPrev" class="rules-text">${rulesHtml(s.labRules || '')}</div></div></div>
      <div class="field-row">
        <div class="field"><label for="setAdminEmail">E-mail de contato do laboratório</label><input type="email" id="setAdminEmail" value="${escapeHtml(s.adminEmail || '')}"></div>
        <div class="field"><label class="checkbox-field" style="margin-top:22px;"><input type="checkbox" id="setNotify" ${s.notifyInApp ? 'checked' : ''}><div class="cf-text"><strong>Avisar usuários por mensagem interna</strong>Aprovações, recusas, cancelamentos e devoluções.</div></label></div>
      </div>
      <button class="btn dark" onclick="saveSettings()">Salvar regras</button>
    </div>`)}
    <div style="height:16px"></div>
    ${adminVideoSettings()}`;
}

/* Vídeos explicativos: link do YouTube de cada equipamento (aparece na ficha / QR code) */
let videoFilter = '';
function adminVideoSettings() {
  const all = window.db.resources.filter(r => r.active !== false);
  const withVid = all.filter(r => r.videoId).length;
  return panel('Vídeos explicativos dos equipamentos', `${withVid} de ${all.length} equipamentos com vídeo. Cole o link do YouTube do laboratório; a miniatura aparece na ficha do equipamento e ao escanear o QR code.`, `
    <div class="panel-body">
      <div class="input-icon" style="max-width:420px;margin-bottom:12px;">${icon('search', 16)}<input type="search" id="vidFilter" placeholder="Filtrar equipamentos" value="${escapeHtml(videoFilter)}" oninput="videoFilter=this.value;renderVideoRows()"></div>
      <div id="videoRows">${videoRowsHtml()}</div>
    </div>`);
}
function videoRowsHtml() {
  const t = normalizeTxt(videoFilter);
  const list = window.db.resources.filter(r => r.active !== false && (!t || normalizeTxt([r.name, r.group, r.location].join(' ')).includes(t)))
    .sort((a, b) => (a.group || '').localeCompare(b.group || '', 'pt-BR') || a.name.localeCompare(b.name, 'pt-BR', { numeric: true }));
  if (!list.length) return '<div class="small muted">Nenhum equipamento encontrado.</div>';
  return list.map(r => `<div class="video-row">
      <div class="video-row-thumb" id="vthumb_${r.id}">${r.videoId ? `<img src="${ytThumb(r.videoId)}" alt="">` : icon('play', 18)}</div>
      <div class="video-row-main"><strong>${escapeHtml(r.name)}</strong><span class="small muted">${escapeHtml([r.group, r.location].filter(Boolean).join(' · '))}</span></div>
      <input type="url" class="video-row-input" value="${r.videoId ? ytWatch(r.videoId) : ''}" placeholder="https://youtu.be/…" aria-label="Link do vídeo: ${escapeHtml(r.name)}" onchange="saveEquipVideo('${r.id}', this)">
    </div>`).join('');
}
function renderVideoRows() { const el = document.getElementById('videoRows'); if (el) el.innerHTML = videoRowsHtml(); }
function saveEquipVideo(rid, input) {
  const r = getResource(rid); if (!r || !isAdmin()) return;
  const raw = input.value.trim();
  const id = raw ? youtubeId(raw) : null;
  if (raw && !id) { input.classList.add('invalid'); return toast('Link do YouTube não reconhecido. Use o link de compartilhar do vídeo.', 'error'); }
  input.classList.remove('invalid');
  r.videoId = id; if (id) input.value = ytWatch(id);
  saveDB();
  const th = document.getElementById('vthumb_' + rid); if (th) th.innerHTML = id ? `<img src="${ytThumb(id)}" alt="">` : icon('play', 18);
  toast(id ? `Vídeo salvo: ${r.name}.` : `Vídeo removido: ${r.name}.`, 'success');
}
function previewVideoLink(val, boxId) {
  const box = document.getElementById(boxId); if (!box) return;
  const id = youtubeId(val);
  box.innerHTML = id ? `<img src="${ytThumb(id)}" alt="Miniatura do vídeo">` : (val.trim() ? '<span class="small" style="color:var(--danger)">Link do YouTube não reconhecido.</span>' : '');
}
function saveAutoApproveSettings() {
  window.db.settings.autoApproveCategories = [...document.querySelectorAll('.auto-approve-cat')].filter(c => c.checked).map(c => c.dataset.cat);
  saveDB(); toast('Critérios de aprovação salvos.', 'success');
}
function saveSettings() {
  const s = window.db.settings, v = id => document.getElementById(id).value;
  const m = { start: v('setManhaStart'), end: v('setManhaEnd') }, t = { start: v('setTardeStart'), end: v('setTardeEnd') };
  if (!(m.start < m.end && t.start < t.end && m.end <= t.start)) return toast('Turnos inválidos: o início deve vir antes do fim, e a manhã antes da tarde.', 'error');
  const closed = v('setClosed').split(/[\s,;]+/).map(x => x.trim()).filter(Boolean);
  const bad = closed.filter(x => !/^\d{4}-\d{2}-\d{2}$/.test(x));
  if (bad.length) return toast(`Data inválida: ${bad[0]} (use AAAA-MM-DD).`, 'error');
  Object.assign(s, {
    minAdvanceHours: Math.max(0, parseInt(v('setMin'), 10) || 0), maxAdvanceDays: Math.max(1, parseInt(v('setMax'), 10) || 30),
    maxActivePerUser: Math.max(0, parseInt(v('setMaxActive'), 10) || 0), turnoManha: m, turnoTarde: t,
    allowWeekends: document.getElementById('setWeekends').checked, closedDates: [...new Set(closed)].sort(),
    labRules: v('setRules').trim(), adminEmail: v('setAdminEmail').trim(), notifyInApp: document.getElementById('setNotify').checked
  });
  saveDB(); toast('Regras salvas.', 'success');
}

/* ---------------- Backup ---------------- */
function adminBackup() {
  const last = window.db.settings.lastBackupAt;
  const stale = !last || Date.now() - last > 30 * 864e5;
  return `
    ${panel('Cópia de segurança', 'Os dados ficam no servidor do Google (Firebase, São Paulo). A cópia mensal em arquivo protege contra exclusões por engano.', `<div class="panel-body">
      <div class="info-box ${stale ? 'warn' : 'success'}">${icon(stale ? 'alert' : 'check', 16)} Última cópia: <strong>${last ? fmtDateTime(last) : 'nunca'}</strong>${stale ? ' — recomendado exportar uma vez por mês e guardar no OneDrive do laboratório.' : ''}</div>
      <div class="flex-row wrap">
        <button class="btn dark" onclick="exportBackup();renderAdmin()">${icon('download', 16)} Exportar cópia (.json)</button>
        <label class="btn">${icon('upload', 16)} Restaurar cópia<input type="file" accept="application/json,.json" hidden onchange="restoreBackup(event)"></label>
      </div>
      <p class="small muted mt-4">A restauração repõe equipamentos, reservas, estoque e configurações. As contas de usuário não são alteradas.</p>
    </div>`)}`;
}
async function restoreBackup(e) {
  const file = e.target.files[0]; if (!file) return;
  const ans = await askConfirm({ title: 'Restaurar cópia', body: `Equipamentos, reservas, estoque e configurações serão <strong>substituídos</strong> pelo conteúdo de <strong>${escapeHtml(file.name)}</strong> para todos os usuários.`, okLabel: 'Restaurar', danger: true });
  if (!ans) return;
  importBackupFile(file, ok => { if (ok) { toast('Backup restaurado.', 'success'); refreshAuthUI(); if (!currentUser()) showView('auth'); else renderAdmin(); } });
}
async function purgeOldReturnPhotos() {
  const cutoff = Date.now() - 90 * 864e5;
  const list = window.db.reservations.filter(r => r.returnPhoto && (r.returnedAt || 0) < cutoff && CLOSED_STATUSES.includes(r.status));
  if (!list.length) return toast('Nenhuma foto antiga para remover.');
  const ans = await askConfirm({ title: 'Remover fotos antigas', body: `${list.length} foto(s) serão removidas (a reserva continua no histórico). Exporte um backup antes se quiser guardá-las.`, okLabel: 'Remover', danger: true });
  if (!ans) return;
  list.forEach(r => { r.returnPhoto = null; r.returnPhotoPurged = true; });
  saveDB(); toast('Fotos removidas.', 'success'); renderAdmin();
}
