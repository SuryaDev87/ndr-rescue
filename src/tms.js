import { createHash } from 'node:crypto';

const DEFAULT_BASE = 'https://d2fx6o52qv8n2b.cloudfront.net';
const base = () => (process.env.TMS_URL || DEFAULT_BASE).replace(/\/+$/, '');
const sleep = ms => new Promise(r => setTimeout(r, ms));

// Per-key sliding-window rate limit (default 30 requests per 60s) and per-key queue.
const hits = new Map(); // key -> timestamps
const blocked = new Map(); // key -> retry-after timestamp
const queues = new Map(); // key -> promise chain

function schedule(key, fn) {
  const run = (queues.get(key) || Promise.resolve()).then(fn, fn);
  queues.set(key, run.catch(() => {}));
  return run;
}

async function throttle(key) {
  const rpm = Number(process.env.TMS_RPM) || 30;
  const win = Number(process.env.TMS_WINDOW_MS) || 60000;
  for (;;) {
    const now = Date.now();
    const wait = (blocked.get(key) || 0) - now;
    if (wait > 0) { await sleep(wait); continue; }
    const list = (hits.get(key) || []).filter(t => t > now - win);
    if (list.length >= rpm) { await sleep(list[0] + win - now + 1); continue; }
    list.push(now);
    hits.set(key, list);
    return;
  }
}

const block = (key, ms) =>
  blocked.set(key, Math.max(blocked.get(key) || 0, Date.now() + Math.max(0, ms)));

function retryDelay(res, i, backoffMs) {
  const ra = res.retryAfter;
  if (ra) {
    const n = Number(ra);
    if (Number.isFinite(n) && n >= 0) return n * 1000;
    const d = Date.parse(ra);
    if (!Number.isNaN(d)) return Math.max(0, d - Date.now());
  }
  return backoffMs * 2 ** i;
}

function parseError(raw) {
  try {
    const j = JSON.parse(raw);
    return j.error || j || {};
  } catch {
    return { message: raw };
  }
}

function tmsError(status, err) {
  const code = err?.code || '';
  const msg = err?.message || '';
  const e = new Error(`TMS ${status}${code ? ' ' + code : ''}${msg ? ': ' + msg : ''}`);
  e.status = status;
  e.code = code;
  return e;
}

export const idemKey = (awb, action, body) =>
  createHash('sha256').update(JSON.stringify([awb, action, body])).digest('hex');

async function attempt(key, path, { body, idem, timeoutMs }) {
  const isWrite = body !== undefined;
  return schedule(key, async () => {
    await throttle(key);
    try {
      const res = await fetch(base() + path, {
        method: isWrite ? 'POST' : 'GET',
        headers: {
          Authorization: `Bearer ${key}`,
          'Content-Type': 'application/json',
          ...(idem && { 'Idempotency-Key': idem }),
        },
        body: isWrite ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(timeoutMs),
      });
      const raw = await res.text();
      let data;
      try { data = raw ? JSON.parse(raw) : {}; } catch { data = undefined; }
      if (res.ok) return { ok: true, data };
      return {
        status: res.status,
        retryAfter: res.headers.get('retry-after'),
        error: parseError(raw),
      };
    } catch (e) {
      return { netError: e };
    }
  });
}

// Verify that a write landed, using the shipment state from GET /v1/shipments/{awb}.
function writeLanded(path, body, s) {
  const m = path.match(/^\/v1\/shipments\/([^/]+)\/(reattempt|address|payment-mode|rto|opt-out)$/);
  if (!m || !s) return false;
  const action = m[2];
  if (action === 'reattempt')
    return s.next_attempt?.date === body.date && s.next_attempt?.slot === body.slot;
  if (action === 'address') {
    const a = s.address || {};
    return ['line1', 'city', 'pincode'].every(f => a[f] === body[f]) &&
      (!body.landmark || a.landmark === body.landmark);
  }
  if (action === 'payment-mode')
    return String(s.payment_mode || '').toLowerCase().startsWith(String(body.mode || '').toLowerCase());
  if (action === 'rto') return /RTO/i.test(String(s.status || ''));
  if (action === 'opt-out') return s.opted_out === true;
  return false;
}

async function readBack(key, path, body, backoffMs) {
  const m = path.match(/^\/v1\/shipments\/([^/]+)\//);
  if (!m) return null;
  try {
    const s = await tms(key, `/v1/shipments/${encodeURIComponent(m[1])}`, { tries: 2, backoffMs });
    return writeLanded(path, body, s) ? s : null;
  } catch {
    return null;
  }
}

export async function tms(key, path, { body, idem, tries = 5, timeoutMs = 10000, backoffMs = Number(process.env.TMS_BACKOFF_MS) || 500 } = {}) {
  const isWrite = body !== undefined;
  if (isWrite && !idem) throw new Error('Idempotency-Key required for writes');
  let lastErr;
  for (let i = 0; i < tries; i++) {
    const res = await attempt(key, path, { body, idem, timeoutMs });
    if (res.ok) return res.data;
    if (res.netError) {
      lastErr = res.netError; // lost response or timeout: retry with the SAME idempotency key
      if (i < tries - 1) await sleep(backoffMs * 2 ** i);
    } else if (res.status === 429) {
      // Honour Retry-After for this key.
      if (i < tries - 1) { block(key, retryDelay(res, i, backoffMs)); continue; }
    } else if (res.status >= 500) {
      lastErr = new Error(`TMS ${res.status}`);
      if (i < tries - 1) await sleep(backoffMs * 2 ** i);
    } else {
      throw tmsError(res.status, res.error); // 4xx: do not retry
    }
  }
  // Write response still unknown: read the shipment back to see if the write landed.
  if (isWrite) {
    const s = await readBack(key, path, body, backoffMs);
    if (s) return s;
  }
  throw lastErr && /^TMS \d+/.test(lastErr.message) ? lastErr : new Error('TMS unavailable');
}

export async function allNdr(key, { status = 'open', perPage = 50 } = {}) {
  const out = [];
  const seen = new Set();
  let page = 1;
  while (page && !seen.has(page)) {
    seen.add(page);
    const r = await tms(key, `/v1/ndr?status=${encodeURIComponent(status)}&page=${page}&per_page=${perPage}`);
    out.push(...(r.data || [])); // sandbox returns the list in "data"
    page = r.next_page;
  }
  return out;
}
