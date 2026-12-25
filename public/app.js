(() => {
  'use strict';

  const TOKEN_KEY = 'ndr_ops_token';
  const $ = id => document.getElementById(id);

  const state = {
    token: '',
    q: '',
    status: 'all',
    language: 'all',
    reason: 'all',
    payment: 'all',
    sort: 'latest',
    page: 1,
    pageSize: 25,
    listData: null,
    listSeq: 0,
    detailId: null,
    detail: null,
    detailSeq: 0,
    lastTimelineKey: '',
    busy: false,
  };

  const STATUS_LABELS = {
    pending: 'Pending',
    contacting: 'Contacting',
    rescued: 'Rescued',
    failed: 'Failed / RTO',
    closed_no_action: 'Closed, no action',
    opted_out: 'Opted out',
    escalated: 'Escalated',
    human_takeover: 'Human takeover',
  };
  const LANGUAGE_LABELS = { en: 'English', hi: 'Hindi', hinglish: 'Hinglish', ta: 'Tamil' };
  const REASON_LABELS = {
    CUSTOMER_NOT_REACHABLE: 'Customer not reachable',
    ADDRESS_ISSUE: 'Address issue',
    COD_NOT_READY: 'COD not ready',
    CUSTOMER_REFUSED: 'Customer refused',
    FUTURE_DELIVERY_REQUESTED: 'Future delivery requested',
  };

  const statusLabel = s => STATUS_LABELS[s] || s || '—';
  const langLabel = l => LANGUAGE_LABELS[l] || l || '—';
  const reasonLabel = r => REASON_LABELS[r] || r || '—';

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function clear(node) {
    while (node.firstChild) node.removeChild(node.firstChild);
  }

  const inr = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });

  function formatMoney(value) {
    if (value === null || value === undefined || Number.isNaN(Number(value))) return '—';
    return '₹' + inr.format(Number(value));
  }

  function formatDateTime(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '—';
    return d.toLocaleString('en-IN', {
      timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit',
    });
  }

  function formatClock(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '—';
    return d.toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', second: '2-digit' });
  }

  function fullDate(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleString('en-IN', {
      timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit',
    }) + ' IST';
  }

  function chip(status) {
    return el('span', `chip ${status}`, statusLabel(status));
  }

  function paymentChip(mode) {
    const m = String(mode || 'COD').toUpperCase();
    const cls = m === 'PREPAID' ? 'prepaid' : 'cod';
    return el('span', `chip payment ${cls}`, m === 'PREPAID' ? 'Prepaid' : m === 'COD' ? 'COD' : m);
  }

  function toast(message, isError) {
    const t = $('toast');
    t.textContent = message;
    t.className = 'toast' + (isError ? ' error' : '');
    t.classList.remove('hidden');
    clearTimeout(toast._timer);
    toast._timer = setTimeout(() => t.classList.add('hidden'), 3200);
  }

  // ---------- auth ----------
  function showLogin(message) {
    stopTimers();
    state.token = '';
    state.detailId = null;
    state.detail = null;
    sessionStorage.removeItem(TOKEN_KEY);
    $('app').classList.add('hidden');
    $('login-screen').classList.remove('hidden');
    $('login-error').textContent = message || '';
    const input = $('token-input');
    input.value = '';
    setTimeout(() => input.focus(), 0);
  }

  async function api(path, options = {}) {
    const opts = { ...options, headers: { ...(options.headers || {}) } };
    if (opts.body !== undefined) opts.headers['Content-Type'] = 'application/json';
    opts.headers.Authorization = 'Bearer ' + state.token;
    const res = await fetch(path, opts);
    if (res.status === 401) {
      showLogin('The token is missing or invalid. Please sign in again.');
      const err = new Error('unauthorized');
      err.status = 401;
      throw err;
    }
    let data = {};
    try { data = await res.json(); } catch { data = {}; }
    if (!res.ok) {
      const err = new Error(data.error || `Request failed (${res.status})`);
      err.status = res.status;
      throw err;
    }
    return data;
  }

  // ---------- list ----------
  function listQuery() {
    const p = new URLSearchParams();
    if (state.q.trim()) p.set('q', state.q.trim());
    if (state.status !== 'all') p.set('status', state.status);
    if (state.language !== 'all') p.set('language', state.language);
    if (state.reason !== 'all') p.set('reason', state.reason);
    if (state.payment !== 'all') p.set('payment', state.payment);
    p.set('sort', state.sort);
    p.set('page', String(state.page));
    p.set('pageSize', String(state.pageSize));
    return p.toString();
  }

  async function loadList(silent) {
    if (!state.token) return;
    const seq = ++state.listSeq;
    if (!silent) showListLoading();
    try {
      const data = await api('/api/ops?' + listQuery());
      if (seq !== state.listSeq) return;
      state.listData = data;
      state.page = data.pagination?.page || state.page;
      renderList();
      renderSummary(data.metrics || {}, data.pollingEnabled !== false);
      renderBreakdowns(data.metrics || {});
      renderReasonOptions(data.metrics || {});
      $('last-refresh').textContent = 'Updated ' + formatClock(new Date().toISOString());
    } catch (e) {
      if (e.status === 401) return;
      if (seq !== state.listSeq) return;
      showListError(e.message || 'Could not load shipments');
      if (silent) toast('Refresh failed: ' + (e.message || 'server error'), true);
    }
  }

  function showListLoading() {
    const box = $('list-state');
    clear(box);
    box.className = 'state-box';
    box.appendChild(el('div', 'state-title', 'Loading shipments…'));
    box.appendChild(el('div', 'small', 'Reading live NDR data from the server.'));
    box.classList.remove('hidden');
    $('table-wrap').classList.add('hidden');
    $('pagination').classList.add('hidden');
  }

  function showListError(message) {
    const box = $('list-state');
    clear(box);
    box.className = 'state-box error';
    box.appendChild(el('div', 'state-title', 'Could not load shipments'));
    box.appendChild(el('div', 'small', message));
    const retry = el('button', 'btn', 'Try again');
    retry.type = 'button';
    retry.addEventListener('click', () => loadList());
    box.appendChild(retry);
    box.classList.remove('hidden');
    $('table-wrap').classList.add('hidden');
    $('pagination').classList.add('hidden');
    $('list-count').textContent = '—';
  }

  function renderList() {
    const data = state.listData;
    if (!data) return;
    const chats = data.chats || [];
    const pg = data.pagination || { page: 1, pageSize: state.pageSize, total: chats.length, totalPages: 1 };
    const total = pg.total ?? chats.length;
    $('list-count').textContent = `${total} shipment${total === 1 ? '' : 's'} found` + (state.q.trim() ? ` for “${state.q.trim()}”` : '');

    const rows = $('shipment-rows');
    clear(rows);
    const box = $('list-state');

    if (!chats.length) {
      box.className = 'state-box';
      clear(box);
      box.appendChild(el('div', 'state-title', 'No matching NDR shipments'));
      box.appendChild(el('div', 'small', total === 0 ? 'Try clearing filters or wait for new NDR events from the poller or webhook.' : 'Go to another page.'));
      box.classList.remove('hidden');
      $('table-wrap').classList.add('hidden');
      $('pagination').classList.add('hidden');
      return;
    }

    box.classList.add('hidden');
    $('table-wrap').classList.remove('hidden');

    for (const c of chats) {
      const tr = el('tr');
      tr.tabIndex = 0;
      if (c.id === state.detailId) tr.classList.add('selected');
      tr.setAttribute('aria-label', `Open conversation ${c.awb}`);
      tr.addEventListener('click', () => openConversation(c.id));
      tr.addEventListener('keydown', ev => {
        if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); openConversation(c.id); }
      });

      const tdAwb = el('td');
      const awbBtn = el('button', 'awb-link', c.awb);
      awbBtn.type = 'button';
      awbBtn.addEventListener('click', ev => { ev.stopPropagation(); openConversation(c.id); });
      tdAwb.appendChild(awbBtn);
      if (c.source) tdAwb.appendChild(el('span', 'cell-sub', 'via ' + c.source));
      tr.appendChild(tdAwb);

      const tdCust = el('td');
      tdCust.appendChild(el('span', 'cell-strong', c.customerNameMasked || '—'));
      tdCust.appendChild(el('span', 'cell-sub', c.phoneMasked || 'Phone masked'));
      tr.appendChild(tdCust);

      const tdOrder = el('td');
      tdOrder.appendChild(el('span', 'cell-strong', formatMoney(c.orderValue)));
      if (c.brand) tdOrder.appendChild(el('span', 'cell-sub', c.brand));
      tr.appendChild(tdOrder);

      const tdPay = el('td');
      tdPay.appendChild(paymentChip(c.paymentMode));
      tr.appendChild(tdPay);

      const tdLang = el('td', 'nowrap', langLabel(c.language));
      tr.appendChild(tdLang);

      const tdReason = el('td');
      tdReason.appendChild(el('span', '', reasonLabel(c.reason)));
      if (c.reason && reasonLabel(c.reason) !== c.reason) tdReason.appendChild(el('span', 'cell-sub', c.reason));
      tr.appendChild(tdReason);

      const tdStatus = el('td');
      tdStatus.appendChild(chip(c.rescueStatus));
      tr.appendChild(tdStatus);

      const tdTime = el('td', 'nowrap');
      const timeText = formatDateTime(c.lastUpdatedAt);
      const timeSpan = el('span', '', timeText);
      const full = fullDate(c.lastUpdatedAt);
      if (full) timeSpan.title = full;
      tdTime.appendChild(timeSpan);
      tr.appendChild(tdTime);

      rows.appendChild(tr);
    }

    const pag = $('pagination');
    if (total > pg.pageSize || pg.totalPages > 1) {
      pag.classList.remove('hidden');
      $('page-info').textContent = `Page ${pg.page} of ${pg.totalPages} · ${total} shipment${total === 1 ? '' : 's'}`;
      $('prev-page').disabled = pg.page <= 1;
      $('next-page').disabled = pg.page >= pg.totalPages;
    } else {
      pag.classList.add('hidden');
    }
  }

  function renderSummary(m, pollingEnabled = true) {
    const cards = $('summary-cards');
    clear(cards);
    const pollingOff = pollingEnabled === false;
    const totalNdrs = m.totalNdrs ?? 0;
    const contactSub = pollingOff ? 'SLA not measured (polling off)' : `${m.within30mPct ?? 0}% within 30 min`;
    const entries = [
      { key: '', label: 'Total NDRs', value: totalNdrs, sub: 'One per AWB' },
      { key: 'contacting', label: 'Contacted', value: m.contacted ?? 0, sub: contactSub },
      { key: 'rescued', label: 'Rescued', value: m.rescued ?? 0, sub: 'Reattempt, address or prepaid' },
      { key: 'rescued', label: 'Rescue rate', value: (m.rescueRatePct ?? 0) + '%', sub: 'Rescued / all NDR shipments' },
      { key: 'pending', label: 'Pending', value: m.pending ?? 0, sub: `${m.contacting ?? 0} in active chat` },
      { key: 'escalated', label: 'Escalated', value: m.escalated ?? 0, sub: 'Handed to operations' },
      { key: 'takeover', label: 'Human takeover', value: m.humanTakeover ?? 0, sub: 'Operations in control' },
      { key: 'pending', label: 'Opted out', value: m.optedOut ?? 0, sub: 'Customer said STOP' },
    ];
    for (const e of entries) {
      const card = el('div', 'stat-card' + (e.key ? ' ' + e.key : ''));
      card.appendChild(el('p', 'stat-label', e.label));
      card.appendChild(el('p', 'stat-value', typeof e.value === 'number' ? inr.format(e.value) : e.value));
      card.appendChild(el('p', 'stat-sub', e.sub));
      cards.appendChild(card);
    }

    const est = m.estimatedRtoSaved;
    if (est) {
      $('estimate-value').textContent = formatMoney(est.amountInr);
      $('estimate-note').textContent =
        `Estimate only for ${est.rescuedShipments} rescued shipment${est.rescuedShipments === 1 ? '' : 's'} ` +
        `(INR ${est.lowInr}–${est.highInr} range, ${formatMoney(est.perRtoInr)} average per RTO). Not confirmed actual savings.`;
      $('estimate-note').title = est.assumption || '';
    } else {
      $('estimate-value').textContent = '—';
      $('estimate-note').textContent = 'Estimate only. Assumes a return-to-origin cost range; not confirmed savings.';
    }
    if (pollingOff) {
      $('sla-value').textContent = 'Not measured';
      $('sla-note').textContent = 'Polling is off. Contact within 30 minutes cannot be measured for manual or eval chats. Turn POLL_ENABLED on to measure the SLA.';
    } else if (!totalNdrs) {
      $('sla-value').textContent = '—';
      $('sla-note').textContent = 'No NDRs yet. The contact SLA will show after the first NDR.';
    } else {
      $('sla-value').textContent = (m.within30mPct ?? 0) + '%';
      $('sla-note').textContent = `${m.contactedWithin30m ?? 0} of ${totalNdrs} NDRs got a first message within 30 minutes.`;
    }
  }

  function renderBreakdownTable(container, buckets, labelFn) {
    clear(container);
    const keys = Object.keys(buckets || {}).sort((a, b) => (buckets[b].total || 0) - (buckets[a].total || 0));
    if (!keys.length) {
      container.appendChild(el('p', 'empty-mini', 'No data yet.'));
      return;
    }
    const table = el('table', 'breakdown-table');
    const thead = document.createElement('thead');
    const hr = document.createElement('tr');
    for (const [text, cls] of [['Segment', ''], ['Total', 'num'], ['Rescued', 'num'], ['Rescue rate', '']]) {
      hr.appendChild(el('th', cls, text));
    }
    thead.appendChild(hr);
    table.appendChild(thead);
    const tbody = document.createElement('tbody');
    for (const key of keys) {
      const b = buckets[key];
      const tr = document.createElement('tr');
      const tdName = el('td');
      tdName.appendChild(el('span', 'cell-strong', labelFn(key)));
      if (labelFn(key) !== key) tdName.appendChild(el('span', 'cell-sub', key));
      tr.appendChild(tdName);
      tr.appendChild(el('td', 'num', inr.format(b.total || 0)));
      tr.appendChild(el('td', 'num', inr.format(b.rescued || 0)));
      const tdRate = el('td');
      const progress = document.createElement('progress');
      progress.max = 100;
      progress.value = Math.max(0, Math.min(100, b.rescueRatePct || 0));
      progress.setAttribute('aria-label', `Rescue rate ${b.rescueRatePct || 0}%`);
      tdRate.appendChild(progress);
      tdRate.appendChild(document.createTextNode(' ' + (b.rescueRatePct || 0) + '%'));
      tr.appendChild(tdRate);
      tbody.appendChild(tr);
    }
    table.appendChild(tbody);
    container.appendChild(table);
  }

  function renderBreakdowns(m) {
    renderBreakdownTable($('language-breakdown'), m.byLanguage, langLabel);
    renderBreakdownTable($('reason-breakdown'), m.byReason, reasonLabel);
  }

  function renderReasonOptions(m) {
    const select = $('reason-filter');
    const current = state.reason;
    const keys = Object.keys(m.byReason || {}).sort();
    const known = Object.keys(REASON_LABELS);
    const all = [...new Set([...known.filter(k => keys.includes(k)), ...keys])];
    const optionKey = all.join('|') + '#' + current;
    if (select.dataset.optionsKey === optionKey) { select.value = current; return; }
    select.dataset.optionsKey = optionKey;
    clear(select);
    const allOpt = el('option', '', 'All reasons');
    allOpt.value = 'all';
    select.appendChild(allOpt);
    for (const k of all) {
      const opt = el('option', '', reasonLabel(k));
      opt.value = k;
      select.appendChild(opt);
    }
    if (current !== 'all' && !all.includes(current)) {
      const opt = el('option', '', reasonLabel(current));
      opt.value = current;
      select.appendChild(opt);
    }
    select.value = current;
  }

  // ---------- conversation drawer ----------
  function openConversation(id) {
    state.detailId = id;
    state.lastTimelineKey = '';
    state.detail = null;
    $('drawer-backdrop').classList.remove('hidden');
    const drawer = $('conversation-drawer');
    drawer.classList.remove('hidden');
    drawer.setAttribute('aria-hidden', 'false');
    $('conv-awb').textContent = 'Loading…';
    clear($('conv-meta'));
    clear($('conv-actions'));
    clear($('conv-timeline'));
    $('conv-timeline').appendChild(el('p', 'empty-mini', 'Loading conversation…'));
    $('conv-reply').classList.add('hidden');
    loadDetail();
    if (state.listData) renderList();
  }

  function closeConversation() {
    state.detailId = null;
    state.detail = null;
    state.lastTimelineKey = '';
    $('drawer-backdrop').classList.add('hidden');
    const drawer = $('conversation-drawer');
    drawer.classList.add('hidden');
    drawer.setAttribute('aria-hidden', 'true');
    if (state.listData) renderList();
  }

  async function loadDetail(silent) {
    const id = state.detailId;
    if (!id || !state.token) return;
    const seq = ++state.detailSeq;
    try {
      const data = await api('/api/ops/conversations/' + encodeURIComponent(id));
      if (seq !== state.detailSeq || state.detailId !== id) return;
      state.detail = data;
      renderDetail(data);
    } catch (e) {
      if (e.status === 401) return;
      if (seq !== state.detailSeq) return;
      if (!silent) {
        clear($('conv-timeline'));
        const box = el('div', 'state-box error');
        box.appendChild(el('div', 'state-title', 'Could not load conversation'));
        box.appendChild(el('div', 'small', e.message || 'server error'));
        $('conv-timeline').appendChild(box);
      }
    }
  }

  function metaItem(label, valueNode) {
    const item = el('div', 'meta-item');
    item.appendChild(el('span', 'meta-label', label));
    if (typeof valueNode === 'string' || typeof valueNode === 'number') {
      item.appendChild(el('span', 'meta-value', valueNode));
    } else {
      const wrap = el('span', 'meta-value');
      wrap.appendChild(valueNode);
      item.appendChild(wrap);
    }
    return item;
  }

  function renderDetail(c) {
    $('conv-awb').textContent = c.awb || '—';
    const meta = $('conv-meta');
    clear(meta);
    meta.appendChild(metaItem('Customer', `${c.customerNameMasked || '—'} · ${c.phoneMasked || 'masked'}`));
    meta.appendChild(metaItem('Rescue status', chip(c.rescueStatus)));
    meta.appendChild(metaItem('Order value', formatMoney(c.orderValue)));
    meta.appendChild(metaItem('Payment', paymentChip(c.paymentMode)));
    meta.appendChild(metaItem('Language', langLabel(c.language)));
    meta.appendChild(metaItem('Failure reason', reasonLabel(c.reason)));
    meta.appendChild(metaItem('Last updated', formatDateTime(c.lastUpdatedAt)));
    meta.appendChild(metaItem('Source', c.source || '—'));
    meta.appendChild(metaItem('Contact SLA', c.contactedWithin30m ? 'Contacted within 30 min' : 'Not within 30 min'));
    if (c.takeoverActive && c.takeoverBy) meta.appendChild(metaItem('Takeover by', c.takeoverBy));

    renderActions(c);
    renderTimeline(c);
  }

  function renderActions(c) {
    const box = $('conv-actions');
    clear(box);
    const closed = c.status === 'closed';
    const takeover = Boolean(c.takeoverActive && c.status === 'human');

    if (closed) {
      box.appendChild(el('span', 'muted small', `Conversation closed${c.outcome ? ' · outcome: ' + c.outcome : ''}. No reply actions.`));
      $('conv-reply').classList.add('hidden');
      return;
    }

    if (takeover) {
      box.appendChild(el('span', 'chip human_takeover', 'AI paused · ' + (c.takeoverBy || 'ops')));
      const releaseBtn = el('button', 'btn', 'Return control to AI agent');
      releaseBtn.type = 'button';
      releaseBtn.addEventListener('click', () => releaseToAi(c.id, releaseBtn));
      box.appendChild(releaseBtn);
      $('conv-reply').classList.remove('hidden');
      $('reply-input').disabled = false;
      $('send-reply').disabled = false;
      $('reply-hint').textContent = 'The AI agent will not send automated messages while takeover is active.';
      return;
    }

    $('conv-reply').classList.add('hidden');
    const takeBtn = el('button', 'btn primary', c.rescueStatus === 'escalated' ? 'Take over to reply' : 'Take over conversation');
    takeBtn.type = 'button';
    takeBtn.addEventListener('click', () => takeOver(c.id, takeBtn));
    box.appendChild(takeBtn);
    if (c.rescueStatus === 'escalated') {
      box.appendChild(el('span', 'muted small', 'This chat was handed to operations' + (c.lastAction ? ` (${c.lastAction})` : '') + '.'));
    } else {
      box.appendChild(el('span', 'muted small', 'Pause the AI agent and reply manually from here.'));
    }
  }

  function timelineEventText(e) {
    if (e.type === 'ndr_received') {
      const parts = ['NDR received'];
      if (e.reason_code) parts.push(e.reason_code);
      if (e.source) parts.push('via ' + e.source);
      return parts.join(' · ');
    }
    if (e.type === 'conversation_started') {
      const parts = ['Conversation started'];
      if (e.source) parts.push('via ' + e.source);
      parts.push(e.contacted ? 'first message sent' : 'no message sent');
      return parts.join(' · ');
    }
    if (e.type === 'human_takeover') return e.text || 'Human takeover started';
    if (e.type === 'takeover_released') return e.text || 'Control returned to AI agent';
    if (e.type === 'tms_write') return 'TMS write: ' + (e.text || 'saved');
    if (!e.text) return e.type.replace(/_/g, ' ');
    return e.text;
  }

  function messageClass(e) {
    if (e.type === 'customer_message') return 'customer';
    if (e.type === 'agent_message') return 'agent';
    if (e.type === 'ops_message') return 'ops';
    return 'event';
  }

  function messageLabel(e) {
    if (e.type === 'customer_message') return 'Customer';
    if (e.type === 'agent_message') return 'AI agent';
    if (e.type === 'ops_message') return 'Operations';
    if (e.type === 'tms_write') return 'TMS';
    if (e.type === 'error') return 'Error';
    if (e.type === 'ndr_received') return 'NDR';
    if (e.type === 'conversation_started') return 'Intake';
    if (e.type === 'human_takeover') return 'Takeover';
    if (e.type === 'takeover_released') return 'Takeover';
    return 'System';
  }

  function renderTimeline(c) {
    const entries = c.timeline || [];
    const key = JSON.stringify(entries);
    if (key === state.lastTimelineKey) {
      $('conv-refresh-note').textContent = 'Up to date · ' + formatClock(new Date().toISOString());
      return;
    }
    state.lastTimelineKey = key;
    const box = $('conv-timeline');
    clear(box);
    if (!entries.length) {
      box.appendChild(el('p', 'empty-mini', 'No timeline entries yet.'));
      return;
    }
    for (const e of entries) {
      const isMessage = e.type === 'customer_message' || e.type === 'agent_message' || e.type === 'ops_message';
      if (isMessage) {
        const row = el('div', 'msg-row ' + messageClass(e));
        const bubble = el('div', 'msg-bubble', e.text || '');
        row.appendChild(bubble);
        const meta = el('div', 'msg-meta');
        meta.appendChild(el('span', 'msg-label', messageLabel(e)));
        meta.appendChild(document.createTextNode('· ' + formatDateTime(e.at)));
        if (e.lang) meta.appendChild(document.createTextNode('· ' + langLabel(e.lang)));
        row.appendChild(meta);
        box.appendChild(row);
      } else {
        const row = el('div', 'msg-row event');
        const pillClass = 'event-pill' + (e.type && e.type !== 'system_event' ? ' ' + e.type : '');
        const pill = el('div', pillClass, `${messageLabel(e)}: ${timelineEventText(e)}`);
        if (e.at) pill.title = fullDate(e.at);
        row.appendChild(pill);
        const meta = el('div', 'msg-meta');
        meta.appendChild(document.createTextNode(formatDateTime(e.at)));
        row.appendChild(meta);
        box.appendChild(row);
      }
    }
    box.scrollTop = box.scrollHeight;
    $('conv-refresh-note').textContent = 'Updated ' + formatClock(new Date().toISOString());
  }

  async function takeOver(id, button) {
    if (state.busy) return;
    state.busy = true;
    button.disabled = true;
    try {
      const c = await api('/api/ops/conversations/' + encodeURIComponent(id) + '/takeover', {
        method: 'POST',
        body: JSON.stringify({ by: 'ops' }),
      });
      state.detail = c;
      renderDetail(c);
      loadList(true);
      toast('Human takeover active. AI messages are paused.');
      setTimeout(() => { if (state.detailId === id) $('reply-input').focus(); }, 50);
    } catch (e) {
      if (e.status !== 401) toast(e.message || 'Takeover failed', true);
      if (state.detail) renderDetail(state.detail);
      else loadDetail();
    } finally {
      state.busy = false;
      button.disabled = false;
    }
  }

  async function releaseToAi(id, button) {
    if (state.busy) return;
    state.busy = true;
    button.disabled = true;
    try {
      const c = await api('/api/ops/conversations/' + encodeURIComponent(id) + '/release', {
        method: 'POST',
        body: JSON.stringify({}),
      });
      state.detail = c;
      renderDetail(c);
      loadList(true);
      toast('Control returned to the AI agent.');
    } catch (e) {
      if (e.status !== 401) toast(e.message || 'Release failed', true);
      loadDetail();
    } finally {
      state.busy = false;
      button.disabled = false;
    }
  }

  async function sendReply() {
    const id = state.detailId;
    if (!id || state.busy) return;
    const input = $('reply-input');
    const text = input.value.trim();
    if (!text) {
      toast('Write a reply before sending.', true);
      input.focus();
      return;
    }
    state.busy = true;
    const btn = $('send-reply');
    btn.disabled = true;
    try {
      const c = await api('/api/ops/conversations/' + encodeURIComponent(id) + '/messages', {
        method: 'POST',
        body: JSON.stringify({ text }),
      });
      input.value = '';
      state.detail = c;
      renderDetail(c);
      loadList(true);
      toast('Reply added to the conversation.');
    } catch (e) {
      if (e.status !== 401) toast(e.message || 'Could not send reply', true);
    } finally {
      state.busy = false;
      btn.disabled = false;
    }
  }

  // ---------- timers ----------
  let listTimer = null;
  let detailTimer = null;

  function startTimers() {
    stopTimers();
    listTimer = setInterval(() => {
      if (document.visibilityState === 'visible' && state.token) loadList(true);
    }, 15000);
    detailTimer = setInterval(() => {
      if (document.visibilityState === 'visible' && state.token && state.detailId) loadDetail(true);
    }, 5000);
  }

  function stopTimers() {
    if (listTimer) { clearInterval(listTimer); listTimer = null; }
    if (detailTimer) { clearInterval(detailTimer); detailTimer = null; }
  }

  // ---------- events ----------
  function bind() {
    $('login-form').addEventListener('submit', ev => {
      ev.preventDefault();
      const token = $('token-input').value.trim();
      if (!token) return;
      state.token = token;
      // Verify the token before showing the console.
      api('/api/ops')
        .then(data => {
          $('login-screen').classList.add('hidden');
          $('app').classList.remove('hidden');
          sessionStorage.setItem(TOKEN_KEY, token);
          state.token = token;
          state.listData = data;
          state.page = data.pagination?.page || 1;
          renderList();
          renderSummary(data.metrics || {}, data.pollingEnabled !== false);
          renderBreakdowns(data.metrics || {});
          renderReasonOptions(data.metrics || {});
          $('last-refresh').textContent = 'Updated ' + formatClock(new Date().toISOString());
          startTimers();
        })
        .catch(e => {
          if (e.status === 401) {
            $('login-error').textContent = 'That token was not accepted. Check OPS_TOKEN and try again.';
          } else {
            $('login-error').textContent = 'Cannot reach the server. ' + (e.message || '');
          }
          state.token = '';
        });
    });

    $('logout-btn').addEventListener('click', () => {
      closeConversation();
      showLogin('');
    });

    $('refresh-btn').addEventListener('click', () => {
      loadList();
      if (state.detailId) loadDetail();
    });

    $('drawer-close').addEventListener('click', closeConversation);
    $('drawer-backdrop').addEventListener('click', closeConversation);
    document.addEventListener('keydown', ev => {
      if (ev.key === 'Escape' && state.detailId) closeConversation();
    });

    $('send-reply').addEventListener('click', sendReply);
    $('reply-input').addEventListener('keydown', ev => {
      if ((ev.ctrlKey || ev.metaKey) && ev.key === 'Enter') {
        ev.preventDefault();
        sendReply();
      }
    });

    let searchTimer = null;
    $('search-input').addEventListener('input', ev => {
      const v = ev.target.value;
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => {
        state.q = v;
        state.page = 1;
        loadList();
      }, 260);
    });

    const bindSelect = (id, key) => {
      $(id).addEventListener('change', ev => {
        state[key] = ev.target.value;
        state.page = 1;
        loadList();
      });
    };
    bindSelect('status-filter', 'status');
    bindSelect('language-filter', 'language');
    bindSelect('reason-filter', 'reason');
    bindSelect('payment-filter', 'payment');
    bindSelect('sort-filter', 'sort');

    $('clear-filters').addEventListener('click', () => {
      state.q = '';
      state.status = 'all';
      state.language = 'all';
      state.reason = 'all';
      state.payment = 'all';
      state.sort = 'latest';
      state.page = 1;
      $('search-input').value = '';
      $('status-filter').value = 'all';
      $('language-filter').value = 'all';
      $('reason-filter').value = 'all';
      $('payment-filter').value = 'all';
      $('sort-filter').value = 'latest';
      loadList();
    });

    $('prev-page').addEventListener('click', () => {
      if (state.page > 1) { state.page -= 1; loadList(); }
    });
    $('next-page').addEventListener('click', () => {
      const totalPages = state.listData?.pagination?.totalPages || 1;
      if (state.page < totalPages) { state.page += 1; loadList(); }
    });
  }

  function boot() {
    bind();
    const saved = sessionStorage.getItem(TOKEN_KEY);
    if (!saved) {
      showLogin('');
      return;
    }
    state.token = saved;
    api('/api/ops')
      .then(data => {
        $('login-screen').classList.add('hidden');
        $('app').classList.remove('hidden');
        state.listData = data;
        state.page = data.pagination?.page || 1;
        renderList();
        renderSummary(data.metrics || {}, data.pollingEnabled !== false);
        renderBreakdowns(data.metrics || {});
        renderReasonOptions(data.metrics || {});
        $('last-refresh').textContent = 'Updated ' + formatClock(new Date().toISOString());
        startTimers();
      })
      .catch(e => {
        if (e.status !== 401) showLogin('Cannot reach the server. ' + (e.message || ''));
      });
  }

  boot();
})();
