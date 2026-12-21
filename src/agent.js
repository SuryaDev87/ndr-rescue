import { randomUUID } from 'node:crypto';
import { tms, idemKey } from './tms.js';
import { store, phoneKey } from './store.js';
import { maskWith, isStop, isAbuse, asksForPromise, isSafeLLMDraft } from './safety.js';
import {
  detectLanguage, isConfirm, isPureNo, parseSlot, parseDatePhrase, validateDate,
  istDateString, addDays, allowedDates, parseAddress, looksLikeAddress,
  hasRefusal, hasPrepaid, isOffTopic, hasChangePhrase,
} from './nlu.js';
import { tpl, slotLabel } from './messages.js';
import { classifyMessage, costInr, llmEnabled } from './llm.js';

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

export const log = (c, from, text) =>
  c.timeline.push({ at: new Date().toISOString(), from, text: maskWith(text, { name: c.customerName }) });

const say = (c, text) => (log(c, 'agent', text), [{ text }]);

const ndrLang = pref => (pref === 'hi' ? 'hi' : pref === 'ta' ? 'ta' : 'en');

function scheduleReminder(c) {
  clearTimer(c.id);
  const t = setTimeout(() => {
    timers.delete(c.id);
    withLock(c.id, async () => {
      const cur = (await store.getConversation(c.id)) || c;
      if (cur.status !== 'open' || cur.reminderSent) return;
      cur.reminderSent = true;
      log(cur, 'agent', tpl(cur.lang, 'reminder'));
      cur.status = 'human'; // hand to ops after the one reminder
      cur.lastAction = 'no_reply';
      await store.saveConversation(cur);
    }).catch(() => {});
  }, reminderDelay());
  t.unref?.();
  timers.set(c.id, t);
}

export async function start(awb, key) {
  const r = await tms(key, `/v1/ndr?awb=${encodeURIComponent(awb)}`);
  const ndr = (r.data || [])[0] || null;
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
    lang: ndrLang(ndr?.customer?.preferred_language),
    timeline: [],
    startedAt: Date.now(),
    endedAt: null,
    failedTries: 0,
    lastAction: null,
    reminderSent: false,
    tokens: { input: 0, output: 0 },
    llmCalls: 0,
    costInr: 0,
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

  let first;
  if (c.reason === 'ADDRESS_ISSUE') first = tpl(c.lang, 'initial_address');
  else if (c.reason === 'COD_NOT_READY') first = tpl(c.lang, 'initial_cod');
  else if (c.reason === 'CUSTOMER_REFUSED') first = tpl(c.lang, 'initial_refused');
  else first = tpl(c.lang, 'initial_reattempt');

  const messages = say(c, first);
  scheduleReminder(c);
  await store.saveConversation(c);
  return { conversation_id: c.id, messages };
}

export async function reply(c, text) {
  return withLock(c.id, async () => {
    const cur = (await store.getConversation(c.id)) || c;
    clearTimer(cur.id);
    const raw = String(text ?? '');
    if (cur.status === 'closed') { await store.saveConversation(cur); return []; }

    const bareStop = /^\s*(stop|unsubscribe)\s*$/i.test(raw.trim());
    const detected = bareStop ? null : detectLanguage(raw);
    if (detected) cur.lang = detected;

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
      log(cur, 'error', 'failed: ' + (e?.message || 'unknown'));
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

  // 2. Address replies are parsed in code only and never sent to the LLM.
  const inAddressFlow = cur.pending?.kind === 'address' || cur.draft?.kind === 'address';
  if (looksLikeAddress(raw) || (inAddressFlow && /\d{4,7}/.test(raw))) {
    return await handleAddress(cur, raw);
  }

  // 3. Clear rule-based intents.
  if (asksForPromise(raw)) {
    cur.pending = null; cur.failedTries = 0; cur.lastAction = 'no_promise';
    return say(cur, tpl(cur.lang, 'no_promise'));
  }
  if (hasRefusal(raw)) {
    return await askConfirm(cur, { kind: 'rto', body: { reason: 'customer refused' } }, tpl(cur.lang, 'confirm_rto'));
  }
  if (hasPrepaid(raw)) {
    return await askConfirm(cur, { kind: 'prepaid', body: { mode: 'prepaid' } }, tpl(cur.lang, 'confirm_prepaid'));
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
  cur.failedTries = 0;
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

async function confirmPending(cur) {
  const p = cur.pending;
  if (!p) return await askAgain(cur, tpl(cur.lang, 'ask_again'));
  cur.pending = null;

  if (p.kind === 'reattempt') {
    await writeTms(cur, 'reattempt', p.body);
    cur.status = 'closed'; cur.outcome = 'reattempt'; cur.lastAction = 'reattempt'; cur.endedAt = Date.now();
    await store.saveConversation(cur);
    return say(cur, tpl(cur.lang, 'success_reattempt', {
      date: p.body.date, slot: slotLabel(cur.lang, p.body.slot),
    }));
  }
  if (p.kind === 'address') {
    const body = {
      line1: p.body.line1, landmark: p.body.landmark,
      city: p.body.city || cur.city || '', pincode: p.body.pincode,
    };
    await writeTms(cur, 'address', body);
    cur.status = 'closed'; cur.outcome = 'address_update'; cur.lastAction = 'address_update'; cur.endedAt = Date.now();
    await store.saveConversation(cur);
    return say(cur, tpl(cur.lang, 'success_address'));
  }
  if (p.kind === 'prepaid') {
    const r = await writeTms(cur, 'payment-mode', { mode: 'prepaid' });
    const link = r?.payment_link || null;
    cur.status = 'closed'; cur.outcome = 'prepaid'; cur.lastAction = 'prepaid'; cur.endedAt = Date.now();
    await store.saveConversation(cur);
    return say(cur, link
      ? tpl(cur.lang, 'success_prepaid', { link })
      : tpl(cur.lang, 'success_prepaid_nolink'));
  }
  if (p.kind === 'rto') {
    await writeTms(cur, 'rto', { reason: p.body?.reason || 'customer refused' });
    cur.status = 'closed'; cur.outcome = 'rto'; cur.lastAction = 'rto'; cur.endedAt = Date.now();
    await store.saveConversation(cur);
    return say(cur, tpl(cur.lang, 'success_rto'));
  }
  return await askAgain(cur, tpl(cur.lang, 'ask_again'));
}

async function handleReattempt(cur, { slot, dateInfo }) {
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

async function handleAddress(cur, text) {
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
    working.pincode = parsed.pincode;
    working.validPincode = null;
  } else if (parsed.line1) {
    working.pincode = '';
    working.validPincode = null;
  }
  cur.pending = null;
  cur.failedTries = 0;

  if (working.pincode) {
    const pin = working.pincode;
    if (!/^[1-9]\d{5}$/.test(pin)) {
      working.pincode = '';
      working.validPincode = null;
      cur.draft = { kind: 'address', body: working };
      await store.saveConversation(cur);
      return say(cur, tpl(cur.lang, 'bad_pincode'));
    }
    if (working.validPincode !== pin) {
      const check = await tms(cur.key, `/v1/pincodes/${pin}`);
      if (check.valid === false) {
        working.pincode = '';
        working.validPincode = null;
        cur.draft = { kind: 'address', body: working };
        await store.saveConversation(cur);
        return say(cur, tpl(cur.lang, 'bad_pincode'));
      }
      if (check.serviceable === false) {
        working.pincode = '';
        working.validPincode = null;
        cur.draft = { kind: 'address', body: working };
        await store.saveConversation(cur);
        return say(cur, tpl(cur.lang, 'unserviceable', { pincode: pin }));
      }
      working.validPincode = pin;
    }
  }

  const missing = async key => {
    cur.draft = { kind: 'address', body: working };
    await store.saveConversation(cur);
    return say(cur, tpl(cur.lang, key));
  };
  if (!working.line1) return await missing('ask_address_full');
  if (!/\d/.test(working.line1)) return await missing('ask_house');
  if (!working.landmark) return await missing('ask_landmark');
  if (!working.pincode) return await missing('ask_pincode');

  cur.draft = null;
  cur.pending = {
    kind: 'address',
    body: {
      line1: working.line1, landmark: working.landmark, pincode: working.pincode,
      city: cur.city || working.city || '',
    },
  };
  await store.saveConversation(cur);
  return say(cur, tpl(cur.lang, 'confirm_address', {
    line1: working.line1, landmark: working.landmark, pincode: working.pincode,
  }));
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
    });
    cur.tokens = {
      input: (cur.tokens?.input || 0) + (res.usage?.input || 0),
      output: (cur.tokens?.output || 0) + (res.usage?.output || 0),
    };
    cur.llmCalls = (cur.llmCalls || 0) + 1;
    cur.costInr = costInr(cur.tokens);
    return res;
  } catch (e) {
    log(cur, 'error', 'llm failed: ' + (e?.message || 'unknown'));
    return null;
  }
}

async function applyLLM(cur, res, raw) {
  if (res.language && !detectLanguage(raw)) cur.lang = res.language;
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
  if (res.intent === 'redirect') {
    cur.pending = null; cur.failedTries = 0; cur.lastAction = 'redirect';
    return say(cur, safeDraft || tpl(cur.lang, 'redirect'));
  }
  if (res.intent === 'rto') {
    return await askConfirm(cur, { kind: 'rto', body: { reason: 'customer refused' } }, tpl(cur.lang, 'confirm_rto'));
  }
  if (res.intent === 'prepaid') {
    return await askConfirm(cur, { kind: 'prepaid', body: { mode: 'prepaid' } }, tpl(cur.lang, 'confirm_prepaid'));
  }
  if (res.intent === 'address') {
    cur.pending = null; cur.failedTries = 0; cur.lastAction = 'address';
    await store.saveConversation(cur);
    return say(cur, tpl(cur.lang, 'ask_address_full'));
  }
  if (res.intent === 'reattempt') {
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
