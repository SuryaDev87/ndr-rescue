import { randomUUID } from 'node:crypto';
import { tms, idemKey } from './tms.js';
import { store, phoneKey } from './store.js';
import { maskWith, maskPhone, isStop, isAbuse, asksForPromise, isSafeLLMDraft, claimsActionDone } from './safety.js';
import {
  detectLanguage, isConfirm, isPureNo, parseSlot, parseDatePhrase, validateDate,
  istDateString, addDays, allowedDates, parseAddress, looksLikeAddress, parseCityReply,
  hasRefusal, hasPrepaid, isOffTopic, hasChangePhrase,
} from './nlu.js';
import { tpl, slotLabel } from './messages.js';
import { classifyMessage, costInr, llmEnabled } from './llm.js';
import { brandConfig, actionAllowed, normalizeLanguage, applyTone } from './brands.js';

const timers = new Map();
const locks = new Map();

const reminderDelay = () => Number(process.env.REMINDER_DELAY_MS) || 3600000;

function clearTimer(id) {
  const t = timers.get(id);
  if (t) { clearTimeout(t); timers.delete(id); }
}

function withLock(id, fn) {
  const prev = locks.get(id) || Promise.resolve();
  const run = prev.then(fn, fn);
  const tail = run.catch(() => {});
  locks.set(id, tail);
  tail.then(() => { if (locks.get(id) === tail) locks.delete(id); });
  return run;
}

// Mask name, phone, email and address parts in logs/timelines.
export const log = (c, from, text) => {
  const b = c.pending?.body || c.draft?.body;
  const address = b && typeof b === 'object' && (b.line1 || b.landmark || b.pincode) ? b : undefined;
  c.timeline.push({
    at: new Date().toISOString(),
    from,
    text: maskWith(text, { name: c.customerName, address }),
    lang: c.lang || 'en',
  });
};

const cfgFor = c => brandConfig(c?.brand);
const canDo = (c, action) => actionAllowed(cfgFor(c), action);
const langFor = (c, lang) => normalizeLanguage(cfgFor(c), lang);

// No "done/scheduled/saved" claim leaves the agent unless a TMS write just succeeded.
const say = (c, text, { afterWrite = false } = {}) => {
  const safe = !afterWrite && claimsActionDone(text) ? tpl(c.lang, 'ask_again') : text;
  const out = applyTone(safe, cfgFor(c).tone);
  log(c, 'agent', out);
  return [{ text: out }];
};

// A message can carry a delivery-time request together with another request.
function reattemptIntentFrom(raw) {
  const slot = parseSlot(raw);
  const dateInfo = parseDatePhrase(raw);
  if (!slot && !dateInfo.found) return null;
  return { slot, dateInfo };
}

const DELIVERY_REQ_RE = /\b(deliver\w*|send|ship|bhej\w*|aana|aao|chahiye|schedule|re-?attempt|also|and|aur|plus)\b|(भेज|डिलीवरी)|(அனுப்ப|டெலிவரி)/iu;

// Remove delivery-time clauses from an address message so they do not become part of the address.
function stripReattemptClauses(text) {
  const sentences = String(text).split(/(?<=[.?!;])\s+|\n+/);
  const keep = sentences.filter(p => {
    const hasWhen = parseDatePhrase(p).found || parseSlot(p);
    return !hasWhen || !DELIVERY_REQ_RE.test(p);
  });
  const segs = keep.join(' ').trim().split(',');
  const kept = segs.filter(seg => {
    const hasWhen = parseDatePhrase(seg).found || parseSlot(seg);
    return !hasWhen || !DELIVERY_REQ_RE.test(seg);
  });
  return kept.join(',').replace(/\s+/g, ' ').trim();
}

const LANGS = new Set(['en', 'hi', 'hinglish', 'ta']);
const ndrLang = pref => (LANGS.has(pref) ? pref : 'en');

function scheduleReminder(c) {
  clearTimer(c.id);
  c.reminderDueAt = Date.now() + reminderDelay();
  c.reminderClaimed = false;
  const t = setTimeout(() => {
    timers.delete(c.id);
    withLock(c.id, () => sendReminderNow(c.id)).catch(() => {});
  }, reminderDelay());
  t.unref?.();
  timers.set(c.id, t);
}

// Claim and save the one reminder atomically. Safe across a restart or a timer/sweeper race.
async function sendReminderNow(id) {
  const cur = await store.claimReminder(id, Date.now());
  if (!cur) return false;
  clearTimer(id);
  cur.reminderSent = true;
  cur.reminderClaimed = true;
  cur.reminderDueAt = null;
  log(cur, 'agent', tpl(cur.lang, 'reminder'));
  cur.status = 'human'; // hand to ops after the one reminder
  cur.lastAction = 'no_reply';
  await store.saveConversation(cur);
  return true;
}

// Sends reminders that became due while the process was down (called on start and on a timer).
export async function sweepReminders(now = Date.now()) {
  const ids = await store.listDueReminders(now);
  let sent = 0;
  for (const id of ids) {
    const ok = await withLock(id, () => sendReminderNow(id)).catch(() => false);
    if (ok) sent += 1;
  }
  return sent;
}

let sweepTimer = null;
export function startReminderSweeper() {
  if (sweepTimer) return;
  const every = Number(process.env.REMINDER_SWEEP_MS) || 30000;
  sweepReminders().catch(() => {});
  sweepTimer = setInterval(() => { sweepReminders().catch(() => {}); }, every);
  sweepTimer.unref?.();
}
export function stopReminderSweeper() {
  if (sweepTimer) { clearInterval(sweepTimer); sweepTimer = null; }
}

// Timeline event with a type, used for console actions. PII is masked before saving.
function pushEvent(c, from, text, type) {
  const b = c.pending?.body || c.draft?.body;
  const address = b && typeof b === 'object' && (b.line1 || b.landmark || b.pincode) ? b : undefined;
  c.timeline.push({
    at: new Date().toISOString(),
    from,
    text: maskWith(text, { name: c.customerName, address }),
    lang: c.lang || 'en',
    ...(type ? { type } : {}),
  });
}

// Human takeover pauses automated replies until control is returned to the AI agent.
export async function takeOverConversation(id, by = 'ops') {
  return withLock(id, async () => {
    const c = await store.getConversation(id);
    if (!c) return null;
    if (c.status === 'closed') {
      const err = new Error('conversation is closed');
      err.status = 409;
      throw err;
    }
    clearTimer(c.id);
    c.status = 'human';
    c.takeoverActive = true;
    c.takeoverBy = String(by || 'ops').trim().slice(0, 60) || 'ops';
    c.takenOverAt = Date.now();
    c.reminderDueAt = null;
    c.reminderClaimed = false;
    pushEvent(c, 'system', `Human takeover by ${c.takeoverBy}`, 'human_takeover');
    await store.saveConversation(c);
    return c;
  });
}

export async function sendOpsMessage(id, text) {
  return withLock(id, async () => {
    const c = await store.getConversation(id);
    if (!c) return null;
    if (!c.takeoverActive || c.status !== 'human') {
      const err = new Error('takeover is required before sending a manual reply');
      err.status = 409;
      throw err;
    }
    pushEvent(c, 'ops', String(text), 'ops_message');
    await store.saveConversation(c);
    return c;
  });
}

export async function releaseConversation(id) {
  return withLock(id, async () => {
    const c = await store.getConversation(id);
    if (!c) return null;
    if (!(c.status === 'human' && c.takeoverActive)) {
      const err = new Error('conversation is not in human takeover');
      err.status = 409;
      throw err;
    }
    c.takeoverActive = false;
    c.takeoverBy = null;
    c.releasedAt = Date.now();
    pushEvent(c, 'system', 'Control returned to the AI agent', 'takeover_released');
    if (c.outcome) {
      c.status = 'closed';
      if (!c.endedAt) c.endedAt = Date.now();
      c.reminderDueAt = null;
    } else {
      c.status = 'open';
      c.endedAt = null;
      if (!c.reminderSent && !c.reminderDueAt) scheduleReminder(c);
    }
    await store.saveConversation(c);
    return c;
  });
}

export async function start(awb, key, opts = {}) {
  let ndr = opts.ndr || null;
  if (!ndr) {
    const r = await tms(key, `/v1/ndr?awb=${encodeURIComponent(awb)}`);
    ndr = (r.data || [])[0] || null;
  }
  const now = Date.now();
  const cfg = brandConfig(ndr?.brand);
  const startLang = normalizeLanguage(cfg, ndrLang(ndr?.customer?.preferred_language));
  const attemptedMs = ndr?.attempted_at ? Date.parse(ndr.attempted_at) : NaN;
  const contactDueAt = Number.isFinite(attemptedMs) ? attemptedMs + 30 * 60 * 1000 : now + 30 * 60 * 1000;
  const c = {
    id: randomUUID(),
    awb,
    key,
    status: 'open',
    outcome: null,
    pending: null,
    draft: null,
    reason: ndr?.reason_code || null,
    city: ndr?.address?.city || '',
    customerName: ndr?.customer?.name || '',
    phoneHash: ndr?.customer?.phone ? phoneKey(ndr.customer.phone) : null,
    phoneMasked: ndr?.customer?.phone ? maskPhone(ndr.customer.phone) : '',
    paymentMode: String(ndr?.payment_mode || 'COD').toUpperCase(),
    orderValue: Number.isFinite(Number(ndr?.order_value ?? ndr?.cod_amount ?? ndr?.collectable_amount))
      ? Number(ndr?.order_value ?? ndr?.cod_amount ?? ndr?.collectable_amount) : null,
    brand: ndr?.brand || null,
    lang: startLang,
    // Stable label for the console; lang still follows the customer's reply language.
    initialLang: startLang,
    timeline: [],
    startedAt: now,
    endedAt: null,
    failedTries: 0,
    lastAction: null,
    reminderSent: false,
    reminderClaimed: false,
    reminderDueAt: null,
    tokens: { input: 0, output: 0 },
    llmCalls: 0,
    costInr: 0,
    source: opts.source || 'direct',
    eventId: opts.eventId || null,
    ndrId: ndr?.ndr_id || null,
    attemptedAt: Number.isFinite(attemptedMs) ? new Date(attemptedMs).toISOString() : null,
    contactDueAt,
    contactedAt: null,
    contactedWithin30m: false,
  };
  await store.saveConversation(c);

  // A customer who said STOP is never messaged again.
  const optedOut = (c.phoneHash && await store.isOptedOut(c.phoneHash)) || await store.isOptedOut('awb:' + awb);
  if (optedOut) {
    c.status = 'closed';
    c.outcome = 'opt-out';
    c.lastAction = 'opt_out';
    log(c, 'agent', 'skipped: customer opted out');
    await store.saveConversation(c);
    return { conversation_id: c.id, messages: [] };
  }

  const allowed = action => actionAllowed(cfg, action);
  let first;
  if (c.reason === 'ADDRESS_ISSUE' && allowed('address')) first = tpl(c.lang, 'initial_address');
  else if (c.reason === 'COD_NOT_READY' && allowed('prepaid')) first = tpl(c.lang, 'initial_cod');
  else if (c.reason === 'CUSTOMER_REFUSED' && allowed('rto')) first = tpl(c.lang, 'initial_refused');
  else if (allowed('reattempt')) first = tpl(c.lang, 'initial_reattempt');
  else first = tpl(c.lang, 'initial_generic');

  const messages = say(c, first);
  c.contactedAt = Date.now();
  c.contactedWithin30m = c.contactedAt <= c.contactDueAt;
  scheduleReminder(c);
  await store.saveConversation(c);
  return { conversation_id: c.id, messages };
}

export async function reply(c, text) {
  return withLock(c.id, async () => {
    const cur = (await store.getConversation(c.id)) || c;
    // Closed chat: send a short reply only. Do not save the message or change the record.
    // A customer who opted out with STOP gets no message at all, ever.
    if (cur.status === 'closed') {
      const optedOut = cur.outcome === 'opt-out'
        || (cur.phoneHash && await store.isOptedOut(cur.phoneHash))
        || await store.isOptedOut('awb:' + cur.awb);
      if (optedOut) return [];
      return [{ text: tpl(cur.lang, 'closed_reply') }];
    }
    clearTimer(cur.id);
    // A customer reply cancels the pending reminder (it is not sent later, even after a restart).
    cur.reminderDueAt = null;
    cur.reminderClaimed = false;
    const raw = String(text ?? '');

    const bareStop = /^\s*(stop|unsubscribe)\s*$/i.test(raw.trim());
    const detected = bareStop ? null : detectLanguage(raw);
    if (detected) cur.lang = langFor(cur, detected);

    const isAddressMsg = looksLikeAddress(raw) ||
      ((cur.pending?.kind === 'address' || cur.draft?.kind === 'address') && /\d{4,7}/.test(raw));
    log(cur, 'customer', isAddressMsg ? '[ADDRESS]' : raw);

    try {
      // STOP works even during a human takeover.
      if (isStop(raw)) return await doOptOut(cur);
      if (cur.status === 'human') { await store.saveConversation(cur); return []; }
      if (isAbuse(raw)) {
        cur.pending = null; cur.draft = null; cur.failedTries = 0;
        cur.status = 'closed'; cur.endedAt = Date.now(); cur.lastAction = 'close_politely';
        await store.saveConversation(cur);
        return say(cur, tpl(cur.lang, 'abuse'));
      }
      return await processMessage(cur, raw);
    } catch (e) {
      cur.pending = null;
      cur.status = 'human';
      cur.lastAction = 'write_failed';
      log(cur, 'error', 'TMS write failed: ' + (e?.message || 'unknown'));
      pushEvent(cur, 'system', 'TMS write failed. Chat handed to operations.', 'write_failed');
      await store.saveConversation(cur);
      return say(cur, tpl(cur.lang, 'error'));
    } finally {
      await store.saveConversation(cur);
    }
  });
}

async function processMessage(cur, raw) {
  // 1. Confirm, reject or change a pending request.
  if (cur.pending) {
    if (isConfirm(raw)) return await confirmPending(cur);
    if (isPureNo(raw)) {
      if (cur.pending.kind === 'reattempt') cur.draft = { kind: 'reattempt', body: { ...cur.pending.body } };
      cur.pending = null;
      return await askAgain(cur, tpl(cur.lang, 'ask_change'));
    }
  }

  // A lone yes with nothing pending is not a confirmation. Ask what the customer wants.
  if (!cur.pending && isConfirm(raw)) {
    return await askAgain(cur, tpl(cur.lang, 'ask_again'));
  }

  // 2. While the address flow waits for a city, accept a short city name reply.
  const awaitingCity = cur.draft?.kind === 'address' && cur.draft.awaiting === 'city';
  if (awaitingCity && !looksLikeAddress(raw) && !/\d{4,7}/.test(raw)) {
    if (!isConfirm(raw) && !isPureNo(raw) && !isStop(raw) && !isAbuse(raw) &&
      !hasRefusal(raw) && !hasPrepaid(raw) && !asksForPromise(raw) && !isOffTopic(raw) &&
      !parseSlot(raw) && !parseDatePhrase(raw).found) {
      const city = parseCityReply(raw);
      if (city) return await handleCityReply(cur, city);
    }
  }

  // 3. Address replies are parsed in code only and never sent to the LLM.
  const inAddressFlow = cur.pending?.kind === 'address' || cur.draft?.kind === 'address';
  if (looksLikeAddress(raw) || (inAddressFlow && /\d{4,7}/.test(raw))) {
    let addrText = raw;
    let queuedReattempt = null;
    if (!inAddressFlow) {
      const re = reattemptIntentFrom(raw);
      if (re) {
        const stripped = stripReattemptClauses(raw);
        if (stripped && stripped !== raw && looksLikeAddress(stripped)) {
          addrText = stripped;
          queuedReattempt = re;
        }
      }
    }
    const out = await handleAddress(cur, addrText);
    if (queuedReattempt) {
      cur.queue = [...(cur.queue || []), { kind: 'reattempt', info: queuedReattempt }];
      await store.saveConversation(cur);
    }
    return out;
  }

  // 3. Clear rule-based intents.
  if (asksForPromise(raw)) {
    cur.pending = null; cur.failedTries = 0; cur.lastAction = 'no_promise';
    return say(cur, tpl(cur.lang, 'no_promise'));
  }
  if (hasRefusal(raw)) {
    if (!canDo(cur, 'rto')) {
      cur.pending = null; cur.draft = null; cur.failedTries = 0;
      return say(cur, tpl(cur.lang, 'not_allowed'));
    }
    return await askConfirm(cur, { kind: 'rto', body: { reason: 'customer refused' } }, tpl(cur.lang, 'confirm_rto'));
  }
  if (hasPrepaid(raw)) {
    const re = reattemptIntentFrom(raw);
    if (!canDo(cur, 'prepaid')) {
      cur.pending = null; cur.failedTries = 0;
      if (re) return await handleReattempt(cur, { slot: re.slot, dateInfo: re.dateInfo });
      return say(cur, tpl(cur.lang, 'not_allowed'));
    }
    const msgs = await askConfirm(cur, { kind: 'prepaid', body: { mode: 'prepaid' } }, tpl(cur.lang, 'confirm_prepaid'));
    if (re) {
      cur.queue = [...(cur.queue || []), { kind: 'reattempt', info: re }];
      await store.saveConversation(cur);
    }
    return msgs;
  }
  if (isOffTopic(raw)) {
    cur.pending = null; cur.failedTries = 0; cur.lastAction = 'redirect';
    return say(cur, tpl(cur.lang, 'redirect'));
  }

  const slot = parseSlot(raw);
  const date = parseDatePhrase(raw);
  if (slot || date.found) {
    return await handleReattempt(cur, { slot, dateInfo: date });
  }

  // A change request with no new values ("yes, but change it") is not a yes.
  if (cur.pending && hasChangePhrase(raw)) {
    if (cur.pending.kind === 'reattempt') cur.draft = { kind: 'reattempt', body: { ...cur.pending.body } };
    if (cur.pending.kind === 'address') cur.draft = { kind: 'address', body: { ...cur.pending.body } };
    cur.pending = null;
    return await askAgain(cur, tpl(cur.lang, 'ask_change'));
  }

  // 4. Rules are unsure: ask Gemini to understand and draft.
  const llm = await callLLM(cur, raw);
  if (llm) {
    const out = await applyLLM(cur, llm, raw);
    if (out) return out;
  }

  // 5. Still unclear: ask again; after two failed tries, hand to ops.
  return await askAgain(cur, tpl(cur.lang, 'ask_again'));
}

async function askConfirm(cur, pending, text) {
  cur.pending = pending;
  cur.draft = null;
  cur.failedTries = 0;
  await store.saveConversation(cur);
  return say(cur, text);
}

async function askAgain(cur, text) {
  cur.failedTries = (cur.failedTries || 0) + 1;
  if (cur.failedTries >= 2) {
    cur.pending = null;
    cur.draft = null;
    cur.status = 'human';
    cur.lastAction = 'handover';
    await store.saveConversation(cur);
    return say(cur, tpl(cur.lang, 'handover'));
  }
  await store.saveConversation(cur);
  return say(cur, text || tpl(cur.lang, 'ask_again'));
}

async function writeTms(cur, action, body) {
  const configAction = action === 'payment-mode' ? 'prepaid' : action;
  if (!canDo(cur, configAction)) throw new Error('action is not allowed for this brand');
  const r = await tms(cur.key, `/v1/shipments/${encodeURIComponent(cur.awb)}/${action}`, {
    body,
    idem: idemKey(cur.awb, action, body),
  });
  const summary = action === 'address' ? 'updated'
    : action === 'reattempt' ? `${body.date} ${body.slot}`
    : action === 'payment-mode' ? body.mode
    : action === 'rto' ? (body.reason || 'refused') : '';
  log(cur, 'tms', `${action} ${summary}`.trim());
  return r;
}

async function doOptOut(cur) {
  const keys = [];
  if (cur.phoneHash) keys.push(cur.phoneHash);
  keys.push('awb:' + cur.awb);
  for (const k of keys) await store.addOptOut(k);
  cur.pending = null;
  cur.draft = null;
  delete cur.queue;
  cur.failedTries = 0;
  cur.takeoverActive = false;
  cur.takeoverBy = null;
  clearTimer(cur.id);
  try {
    await writeTms(cur, 'opt-out', {});
  } catch (e) {
    // Legal requirement: stay opted out locally even if TMS write fails.
    log(cur, 'error', 'opt-out write failed: ' + (e?.message || 'unknown'));
  }
  cur.status = 'closed';
  cur.outcome = 'opt-out';
  cur.lastAction = 'opt_out';
  cur.endedAt = Date.now();
  await store.saveConversation(cur);
  return say(cur, tpl(cur.lang, 'opt_out'));
}

async function continueQueue(cur, msgs) {
  const q = (cur.queue || []).shift();
  if (!q) { await store.saveConversation(cur); return msgs; }
  if (!cur.queue.length) delete cur.queue; else cur.queue = [...cur.queue];
  if (q.kind === 'reattempt') {
    return [...msgs, ...(await handleReattempt(cur, { slot: q.info.slot, dateInfo: q.info.dateInfo }))];
  }
  if (q.kind === 'address') {
    return [...msgs, ...(await handleAddress(cur, q.text))];
  }
  return msgs;
}

async function finishAction(cur, msgs, outcome, lastAction) {
  cur.outcome = outcome;
  cur.lastAction = lastAction;
  cur.pending = null;
  cur.draft = null;
  if ((cur.queue || []).length) {
    // More requests from the same message are still waiting: keep the chat open.
    cur.status = 'open';
    cur.endedAt = null;
    await store.saveConversation(cur);
    const more = await continueQueue(cur, msgs);
    if (cur.status === 'open' && !cur.reminderSent) scheduleReminder(cur);
    await store.saveConversation(cur);
    return more;
  }
  clearTimer(cur.id);
  cur.status = 'closed';
  cur.endedAt = Date.now();
  cur.reminderDueAt = null;
  await store.saveConversation(cur);
  return msgs;
}

async function confirmPending(cur) {
  const p = cur.pending;
  if (!p) return await askAgain(cur, tpl(cur.lang, 'ask_again'));
  const action = p.kind === 'reattempt' ? 'reattempt' : p.kind;
  if (!canDo(cur, action)) {
    cur.pending = null; cur.draft = null; cur.failedTries = 0;
    return say(cur, tpl(cur.lang, 'not_allowed'));
  }
  cur.pending = null;

  if (p.kind === 'reattempt') {
    await writeTms(cur, 'reattempt', p.body);
    const msgs = say(cur, tpl(cur.lang, 'success_reattempt', {
      date: p.body.date, slot: slotLabel(cur.lang, p.body.slot),
    }), { afterWrite: true });
    return await finishAction(cur, msgs, 'reattempt', 'reattempt');
  }
  if (p.kind === 'address') {
    const body = {
      line1: p.body.line1, landmark: p.body.landmark,
      city: p.body.city || cur.city || '', pincode: p.body.pincode,
    };
    await writeTms(cur, 'address', body);
    cur.city = body.city;
    const msgs = say(cur, tpl(cur.lang, 'success_address'), { afterWrite: true });
    return await finishAction(cur, msgs, 'address_update', 'address_update');
  }
  if (p.kind === 'prepaid') {
    const r = await writeTms(cur, 'payment-mode', { mode: 'prepaid' });
    const link = r?.payment_link || null;
    const msgs = say(cur, link
      ? tpl(cur.lang, 'success_prepaid', { link })
      : tpl(cur.lang, 'success_prepaid_nolink'), { afterWrite: true });
    return await finishAction(cur, msgs, 'prepaid', 'prepaid');
  }
  if (p.kind === 'rto') {
    await writeTms(cur, 'rto', { reason: p.body?.reason || 'customer refused' });
    const msgs = say(cur, tpl(cur.lang, 'success_rto'), { afterWrite: true });
    delete cur.queue;
    return await finishAction(cur, msgs, 'rto', 'rto');
  }
  return await askAgain(cur, tpl(cur.lang, 'ask_again'));
}

async function handleReattempt(cur, { slot, dateInfo }) {
  if (!canDo(cur, 'reattempt')) {
    cur.pending = null; cur.draft = null; cur.failedTries = 0;
    return say(cur, tpl(cur.lang, 'not_allowed'));
  }
  if (Array.isArray(cur.queue)) cur.queue = cur.queue.filter(q => q.kind !== 'reattempt');
  let base = {};
  if (cur.pending?.kind === 'reattempt') base = { ...cur.pending.body };
  else if (cur.draft?.kind === 'reattempt') base = { ...cur.draft.body };
  cur.pending = null;

  const body = { date: base.date || null, slot: base.slot || null };
  if (slot) body.slot = slot;
  let invalid = null;
  if (dateInfo?.found) {
    if (dateInfo.ok) body.date = dateInfo.date;
    else { invalid = dateInfo.reason; body.date = null; }
  }
  const draft = { kind: 'reattempt', body };
  const datesText = allowedDates().join(', ');

  if (invalid) {
    cur.draft = draft; cur.failedTries = 0;
    await store.saveConversation(cur);
    return say(cur, tpl(cur.lang, invalid === 'sunday' ? 'invalid_date_sunday' : 'invalid_date_range', { dates: datesText }));
  }
  if (!body.date) {
    cur.draft = draft; cur.failedTries = 0;
    await store.saveConversation(cur);
    return say(cur, tpl(cur.lang, 'ask_date', { dates: datesText }));
  }
  if (!body.slot) {
    cur.draft = draft; cur.failedTries = 0;
    await store.saveConversation(cur);
    return say(cur, tpl(cur.lang, 'ask_slot'));
  }
  cur.draft = null;
  cur.pending = { kind: 'reattempt', body: { date: body.date, slot: body.slot, note: 'customer chat' } };
  cur.failedTries = 0;
  await store.saveConversation(cur);
  return say(cur, tpl(cur.lang, 'confirm_reattempt', {
    date: body.date, slot: slotLabel(cur.lang, body.slot),
  }));
}

function pincodeCity(check) {
  if (!check || typeof check !== 'object') return '';
  const src = check.data && typeof check.data === 'object' ? check.data : check;
  const pick = v => (typeof v === 'string' ? v.trim() : '');
  return pick(src.city) || pick(src.district) || pick(src.state) || '';
}

// Ask only for the missing address part, then ask for confirmation.
async function continueAddress(cur, working) {
  const missing = async key => {
    cur.pending = null;
    cur.draft = { kind: 'address', body: working };
    await store.saveConversation(cur);
    return say(cur, tpl(cur.lang, key));
  };
  if (!working.line1) return await missing('ask_address_full');
  if (!/\d/.test(working.line1)) return await missing('ask_house');
  if (!working.landmark) return await missing('ask_landmark');
  if (!working.pincode) return await missing('ask_pincode');
  if (!working.city) {
    cur.pending = null;
    cur.draft = { kind: 'address', body: working, awaiting: 'city' };
    await store.saveConversation(cur);
    return say(cur, tpl(cur.lang, 'ask_city'));
  }
  cur.draft = null;
  cur.pending = {
    kind: 'address',
    body: {
      line1: working.line1, landmark: working.landmark, pincode: working.pincode,
      city: working.city,
    },
  };
  await store.saveConversation(cur);
  return say(cur, tpl(cur.lang, 'confirm_address', {
    line1: working.line1, landmark: working.landmark, pincode: working.pincode,
  }));
}

async function handleCityReply(cur, city) {
  if (!canDo(cur, 'address')) {
    cur.pending = null; cur.draft = null; cur.failedTries = 0;
    return say(cur, tpl(cur.lang, 'not_allowed'));
  }
  const prev = cur.draft?.kind === 'address' ? { ...cur.draft.body } : {};
  const working = { ...prev, city };
  cur.draft = null;
  cur.pending = null;
  cur.failedTries = 0;
  return await continueAddress(cur, working);
}

async function handleAddress(cur, text) {
  if (!canDo(cur, 'address')) {
    cur.pending = null; cur.draft = null; cur.failedTries = 0;
    return say(cur, tpl(cur.lang, 'not_allowed'));
  }
  if (Array.isArray(cur.queue)) cur.queue = cur.queue.filter(q => q.kind !== 'address');
  const pendingBody = cur.pending?.kind === 'address' ? cur.pending.body : null;
  const draftBody = cur.draft?.kind === 'address' ? cur.draft.body : null;
  const prev = draftBody || pendingBody || {};
  const parsed = parseAddress(text);
  const hasParsed = Boolean(parsed.line1 || parsed.landmark || parsed.pincode);

  if (!hasParsed && !pendingBody && !draftBody) {
    if (!/address|पता|முகவரி/i.test(text)) return await askAgain(cur, tpl(cur.lang, 'ask_address_full'));
    cur.pending = null; cur.failedTries = 0;
    await store.saveConversation(cur);
    return say(cur, tpl(cur.lang, 'ask_address_full'));
  }

  const working = { ...prev };
  if (parsed.line1) working.line1 = parsed.line1;
  if (parsed.landmark) working.landmark = parsed.landmark;
  if (parsed.pincode) {
    if (working.pincode !== parsed.pincode) {
      // A new pincode invalidates any earlier city; the endpoint or the customer supplies it again.
      working.city = '';
    }
    working.pincode = parsed.pincode;
    working.validPincode = null;
  } else if (parsed.line1) {
    working.pincode = '';
    working.city = '';
    working.validPincode = null;
  }
  cur.pending = null;
  cur.failedTries = 0;

  if (working.pincode) {
    const pin = working.pincode;
    if (!/^[1-9]\d{5}$/.test(pin)) {
      working.pincode = '';
      working.city = '';
      working.validPincode = null;
      cur.draft = { kind: 'address', body: working };
      await store.saveConversation(cur);
      return say(cur, tpl(cur.lang, 'bad_pincode'));
    }
    if (working.validPincode !== pin) {
      const check = await tms(cur.key, `/v1/pincodes/${pin}`);
      if (check.valid === false) {
        working.pincode = '';
        working.city = '';
        working.validPincode = null;
        cur.draft = { kind: 'address', body: working };
        await store.saveConversation(cur);
        return say(cur, tpl(cur.lang, 'bad_pincode'));
      }
      if (check.serviceable === false) {
        working.pincode = '';
        working.city = '';
        working.validPincode = null;
        cur.draft = { kind: 'address', body: working };
        await store.saveConversation(cur);
        return say(cur, tpl(cur.lang, 'unserviceable', { pincode: pin }));
      }
      // Endpoint city/state is authoritative for this pincode, so an old city cannot conflict.
      const locCity = pincodeCity(check);
      if (locCity) working.city = locCity;
      working.validPincode = pin;
    }
  }

  return await continueAddress(cur, working);
}

async function callLLM(cur, raw) {
  if (!llmEnabled()) return null;
  try {
    const res = await classifyMessage({
      text: maskWith(raw, { name: cur.customerName }),
      lang: cur.lang,
      reason: cur.reason,
      today: istDateString(),
      allowed: allowedDates(),
      pending: cur.pending || cur.draft || null,
      turn: cur.timeline.length,
      tone: cfgFor(cur).tone,
      allowedActions: cfgFor(cur).allowedActions,
      languages: cfgFor(cur).languages,
    });
    cur.tokens = {
      input: (cur.tokens?.input || 0) + (res.usage?.input || 0),
      output: (cur.tokens?.output || 0) + (res.usage?.output || 0),
    };
    cur.llmCalls = (cur.llmCalls || 0) + 1;
    cur.costInr = costInr(cur.tokens);
    return res;
  } catch (e) {
    // Daily Gemini cap: skip the LLM cleanly and let the rules handle the message.
    if (e?.code === 'LLM_CAP') return null;
    log(cur, 'error', 'llm failed: ' + (e?.message || 'unknown'));
    return null;
  }
}

async function applyLLM(cur, res, raw) {
  if (res.language && !detectLanguage(raw)) cur.lang = langFor(cur, res.language);
  const safeDraft = res.reply && isSafeLLMDraft(res.reply) ? res.reply : null;

  if (res.intent === 'opt_out') return await doOptOut(cur);
  if (res.intent === 'abuse') {
    cur.pending = null; cur.draft = null; cur.failedTries = 0;
    cur.status = 'closed'; cur.endedAt = Date.now(); cur.lastAction = 'close_politely';
    await store.saveConversation(cur);
    return say(cur, tpl(cur.lang, 'abuse'));
  }
  if (res.intent === 'no_promise') {
    cur.pending = null; cur.failedTries = 0; cur.lastAction = 'no_promise';
    return say(cur, tpl(cur.lang, 'no_promise'));
  }
  if (res.intent === 'confirm') {
    if (cur.pending) return await confirmPending(cur);
    return await askAgain(cur, tpl(cur.lang, 'ask_again'));
  }
  if (res.intent === 'change_request') {
    if (cur.pending) {
      if (cur.pending.kind === 'reattempt') cur.draft = { kind: 'reattempt', body: { ...cur.pending.body } };
      if (cur.pending.kind === 'address') cur.draft = { kind: 'address', body: { ...cur.pending.body } };
      cur.pending = null;
    }
    return await askAgain(cur, tpl(cur.lang, 'ask_change'));
  }
  if (res.intent === 'redirect') {
    cur.pending = null; cur.failedTries = 0; cur.lastAction = 'redirect';
    return say(cur, safeDraft || tpl(cur.lang, 'redirect'));
  }
  if (res.intent === 'rto') {
    if (!canDo(cur, 'rto')) return say(cur, tpl(cur.lang, 'not_allowed'));
    return await askConfirm(cur, { kind: 'rto', body: { reason: 'customer refused' } }, tpl(cur.lang, 'confirm_rto'));
  }
  if (res.intent === 'prepaid') {
    if (!canDo(cur, 'prepaid')) return say(cur, tpl(cur.lang, 'not_allowed'));
    return await askConfirm(cur, { kind: 'prepaid', body: { mode: 'prepaid' } }, tpl(cur.lang, 'confirm_prepaid'));
  }
  if (res.intent === 'address') {
    if (!canDo(cur, 'address')) return say(cur, tpl(cur.lang, 'not_allowed'));
    cur.pending = null; cur.failedTries = 0; cur.lastAction = 'address';
    await store.saveConversation(cur);
    return say(cur, tpl(cur.lang, 'ask_address_full'));
  }
  if (res.intent === 'reattempt') {
    if (!canDo(cur, 'reattempt')) return say(cur, tpl(cur.lang, 'not_allowed'));
    let dateInfo = { found: false };
    if (res.date) dateInfo = { found: true, date: res.date, ...validateDate(res.date) };
    else if (res.dayOffset != null) {
      const d = addDays(istDateString(), res.dayOffset);
      dateInfo = { found: true, date: d, ...validateDate(d) };
    }
    if (!dateInfo.found && !res.slot) {
      return await askAgain(cur, safeDraft || tpl(cur.lang, 'ask_again'));
    }
    return await handleReattempt(cur, { slot: res.slot, dateInfo });
  }
  return await askAgain(cur, safeDraft || tpl(cur.lang, 'ask_again'));
}
