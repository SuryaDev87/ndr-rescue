// Operations console helpers: rescue status, masked summaries, filtering, metrics and timeline.
import { mask, maskName } from './safety.js';

export const RESCUED_OUTCOMES = new Set(['reattempt', 'address_update', 'prepaid']);
export const RESCUE_STATUSES = ['pending', 'contacting', 'rescued', 'failed', 'closed_no_action', 'opted_out', 'escalated', 'human_takeover'];
export const LANGUAGES = ['en', 'hi', 'hinglish', 'ta'];
export const RTO_LOW_INR = 150;
export const RTO_HIGH_INR = 200;
export const RTO_DEFAULT_INR = 175;

// Stable console language label; the reply language (c.lang) can change during a chat.
export const conversationLanguage = c => c.initialLang || c.lang || 'en';

const isRescued = c => RESCUED_OUTCOMES.has(c.outcome);
const hasCustomerReply = c => (c.timeline || []).some(e => e.from === 'customer');

// One clear status for the dashboard, derived from the stored conversation state.
export function rescueStatus(c) {
  if (c.outcome === 'opt-out') return 'opted_out';
  if (isRescued(c)) return 'rescued';
  if (c.outcome === 'rto') return 'failed';
  if (c.status === 'human') return c.takeoverActive ? 'human_takeover' : 'escalated';
  // Closed without an RTO write (for example an abuse close) is not a failure.
  if (c.status === 'closed') return 'closed_no_action';
  if (c.pending || c.draft || (Array.isArray(c.queue) && c.queue.length) || (c.failedTries || 0) > 0 || hasCustomerReply(c)) {
    return 'contacting';
  }
  return 'pending';
}

function iso(v) {
  if (!v) return null;
  if (typeof v === 'number') return new Date(v).toISOString();
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

export function lastUpdatedAt(c) {
  let best = 0;
  const consider = v => {
    if (!v) return;
    const t = new Date(v).getTime();
    if (Number.isFinite(t) && t > best) best = t;
  };
  consider(c.startedAt);
  consider(c.endedAt);
  consider(c.takenOverAt);
  consider(c.releasedAt);
  for (const e of c.timeline || []) consider(e.at);
  return best ? new Date(best).toISOString() : null;
}

// Safe summary for the dashboard. Never includes TMS key, phone hash, raw name, raw phone or pending body.
export function serializeSummary(c) {
  return {
    id: c.id,
    awb: c.awb,
    customerNameMasked: maskName(c.customerName),
    phoneMasked: c.phoneMasked || '',
    orderValue: Number.isFinite(Number(c.orderValue)) && c.orderValue !== null && c.orderValue !== undefined
      ? Number(c.orderValue) : null,
    paymentMode: c.paymentMode || null,
    language: conversationLanguage(c),
    reason: c.reason || null,
    brand: c.brand || null,
    city: c.city || '',
    status: c.status || 'open',
    rescueStatus: rescueStatus(c),
    outcome: c.outcome || null,
    lastAction: c.lastAction || null,
    takeoverActive: Boolean(c.takeoverActive),
    takeoverBy: c.takeoverBy || null,
    source: c.source || null,
    reminderSent: Boolean(c.reminderSent),
    contactedWithin30m: Boolean(c.contactedWithin30m),
    startedAt: iso(c.startedAt),
    lastUpdatedAt: lastUpdatedAt(c),
  };
}

const SIGNAL_FROM = {
  customer: 'customer_message',
  agent: 'agent_message',
  ops: 'ops_message',
  tms: 'tms_write',
  system: 'system_event',
  error: 'error',
};

// Merge shipment-level NDR events with every conversation entry for the same AWB.
export function buildTimeline(events = [], conversations = []) {
  const timeline = [];
  for (const e of events) {
    timeline.push({ ...e, type: e.type || 'shipment_event' });
  }
  for (const c of conversations) {
    for (const entry of c.timeline || []) {
      const type = entry.type || SIGNAL_FROM[entry.from] || entry.from || 'event';
      timeline.push({
        at: entry.at,
        type,
        from: entry.from,
        text: mask(entry.text),
        conversation_id: c.id,
        lang: entry.lang || conversationLanguage(c),
      });
    }
  }
  timeline.sort((a, b) => String(a.at || '').localeCompare(String(b.at || '')));
  return timeline;
}

function emptyBucket() {
  return { total: 0, rescued: 0, rescueRatePct: 0, pending: 0, contacting: 0, escalated: 0, human_takeover: 0, opted_out: 0, failed: 0, closed_no_action: 0 };
}

function count(bucket, c, status) {
  bucket.total += 1;
  if (isRescued(c)) bucket.rescued += 1;
  if (status in bucket && status !== 'rescued') bucket[status] += 1;
}

function finishBucket(b) {
  b.rescueRatePct = b.total ? Math.round((b.rescued * 100) / b.total) : 0;
  return b;
}

function rtoPerShipment() {
  const n = Number(process.env.RTO_COST_INR);
  return Number.isFinite(n) && n > 0 ? n : RTO_DEFAULT_INR;
}

// One row per shipment AWB (the most recently updated conversation represents it).
function uniqueShipments(all) {
  const map = new Map();
  const activity = c => {
    const t = new Date(lastUpdatedAt(c) || c.startedAt || 0).getTime();
    return Number.isFinite(t) ? t : 0;
  };
  all.forEach((c, i) => {
    const key = c.awb ? `awb:${c.awb}` : `conv:${c.id ?? i}`;
    const prev = map.get(key);
    if (!prev || activity(c) >= activity(prev)) map.set(key, c);
  });
  return [...map.values()];
}

// Summary metrics across shipments (one per AWB). The RTO figure is an estimate with a stated assumption.
export function aggregate(all = []) {
  const shipments = uniqueShipments(all);
  const totals = emptyBucket();
  const byLanguage = {};
  const byReason = {};
  let contactedWithin30m = 0;
  let resolved = 0;

  for (const c of shipments) {
    const status = rescueStatus(c);
    count(totals, c, status);
    if (c.contactedWithin30m) contactedWithin30m += 1;
    if (c.outcome) resolved += 1;

    const lang = conversationLanguage(c);
    byLanguage[lang] ??= emptyBucket();
    count(byLanguage[lang], c, status);

    const reason = c.reason || 'UNKNOWN';
    byReason[reason] ??= emptyBucket();
    count(byReason[reason], c, status);
  }

  finishBucket(totals);
  for (const b of Object.values(byLanguage)) finishBucket(b);
  for (const b of Object.values(byReason)) finishBucket(b);

  const total = shipments.length;
  const perRto = rtoPerShipment();
  const rescued = totals.rescued;
  const estimatedRtoSaved = {
    estimated: true,
    currency: 'INR',
    rescuedShipments: rescued,
    perRtoInr: perRto,
    amountInr: rescued * perRto,
    lowInr: rescued * RTO_LOW_INR,
    highInr: rescued * RTO_HIGH_INR,
    assumption: `Estimate only: assumes INR ${RTO_LOW_INR}-${RTO_HIGH_INR} per return to origin. Not confirmed actual savings.`,
  };

  return {
    // Existing fields kept for compatibility.
    contacted: total,
    resolved,
    rescuedPct: total ? Math.round((rescued * 100) / total) : 0,
    contactedWithin30m,
    within30mPct: total ? Math.round((contactedWithin30m * 100) / total) : 0,
    // Console metrics.
    totalNdrs: total,
    rescued,
    rescueRatePct: totals.rescueRatePct,
    pending: totals.pending + totals.contacting,
    contacting: totals.contacting,
    escalated: totals.escalated,
    humanTakeover: totals.human_takeover,
    optedOut: totals.opted_out,
    failed: totals.failed,
    closedNoAction: totals.closed_no_action,
    estimatedRtoSaved,
    byLanguage,
    byReason,
  };
}

export function badRequest(message) {
  const e = new Error(message);
  e.status = 400;
  return e;
}

const digits = s => /^\d+$/.test(String(s));

// Validate and normalize list query parameters. Unknown values are rejected with 400.
export function parseOpsQuery(searchParams) {
  const get = k => (searchParams.get(k) ?? '').trim();
  const q = get('q');
  if (q.length > 80) throw badRequest('q is too long');

  const status = get('status');
  if (status && status !== 'all' && !RESCUE_STATUSES.includes(status)) throw badRequest('invalid status');

  const language = get('language');
  if (language && language !== 'all' && !LANGUAGES.includes(language)) throw badRequest('invalid language');

  const reason = get('reason');
  if (reason && reason !== 'all' && !/^[A-Za-z0-9_ -]{1,60}$/.test(reason)) throw badRequest('invalid reason');

  const paymentRaw = get('payment');
  const payment = paymentRaw ? paymentRaw.toUpperCase() : '';
  if (payment && payment !== 'ALL' && payment !== 'COD' && payment !== 'PREPAID') throw badRequest('invalid payment');

  const sort = get('sort') || 'latest';
  if (sort !== 'latest' && sort !== 'oldest') throw badRequest('invalid sort');

  const pageRaw = get('page');
  const page = pageRaw ? Number(pageRaw) : 1;
  if (!digits(pageRaw || '1') || !Number.isInteger(page) || page < 1) throw badRequest('invalid page');

  const sizeRaw = get('pageSize');
  const pageSize = sizeRaw ? Number(sizeRaw) : 25;
  if (!digits(sizeRaw || '25') || !Number.isInteger(pageSize) || pageSize < 1 || pageSize > 200) {
    throw badRequest('invalid pageSize');
  }

  return {
    q: q.toLowerCase(),
    status: status === 'all' ? '' : status,
    language: language === 'all' ? '' : language,
    reason: reason === 'all' ? '' : reason,
    payment: payment === 'ALL' ? '' : payment,
    sort,
    page,
    pageSize,
  };
}

export function queryOps(all = [], filters) {
  const f = filters || parseOpsQuery(new URLSearchParams());
  let rows = all.filter(c => {
    if (f.q && !String(c.awb || '').toLowerCase().includes(f.q)) return false;
    if (f.status && rescueStatus(c) !== f.status) return false;
    if (f.language && conversationLanguage(c) !== f.language) return false;
    if (f.reason && (c.reason || 'UNKNOWN') !== f.reason) return false;
    if (f.payment) {
      const pm = String(c.paymentMode || 'COD').toUpperCase();
      if (pm !== f.payment) return false;
    }
    return true;
  });
  const time = c => new Date(lastUpdatedAt(c) || c.startedAt || 0).getTime() || 0;
  rows.sort((a, b) => (f.sort === 'oldest' ? time(a) - time(b) : time(b) - time(a)));
  const total = rows.length;
  const totalPages = Math.max(1, Math.ceil(total / f.pageSize));
  const start = (f.page - 1) * f.pageSize;
  return {
    chats: rows.slice(start, start + f.pageSize),
    pagination: { page: f.page, pageSize: f.pageSize, total, totalPages },
    filters: { q: f.q, status: f.status, language: f.language, reason: f.reason, payment: f.payment, sort: f.sort },
  };
}
