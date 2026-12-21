// Poll the TMS NDR feed. Every call goes through tms.js, so the 30 req/min per-key limit applies.
import { allNdr } from './tms.js';
import { tmsKeys, intakeNdr } from './intake.js';

function maxAgeMs() {
  if (process.env.POLL_INCLUDE_OLD === 'true') return Infinity;
  const raw = process.env.POLL_MAX_AGE_MIN;
  const min = raw === undefined ? 30 : Number(raw);
  return Number.isFinite(min) && min > 0 ? min * 60000 : Infinity;
}

export async function pollOnce({ key, now = Date.now() } = {}) {
  const keys = key ? [key] : tmsKeys();
  const stats = { keys: keys.length, seen: 0, created: 0, duplicates: 0, old: 0, errors: 0 };
  if (!keys.length) return stats;
  const maxAge = maxAgeMs();
  const maxNew = Number(process.env.POLL_MAX_NEW) || 50;

  for (const k of keys) {
    let ndrs;
    try {
      ndrs = await allNdr(k, { status: 'open', perPage: 50 });
    } catch (e) {
      stats.errors += 1;
      continue;
    }
    for (const ndr of ndrs) {
      stats.seen += 1;
      const attempted = ndr.attempted_at ? Date.parse(ndr.attempted_at) : NaN;
      // Contact SLA: do not start new chats for failed attempts older than the window.
      if (Number.isFinite(attempted) && now - attempted > maxAge) { stats.old += 1; continue; }
      if (stats.created >= maxNew) continue;
      try {
        const r = await intakeNdr({ key: k, ndr, source: 'poll', now });
        if (r.created) stats.created += 1; else stats.duplicates += 1;
      } catch {
        stats.errors += 1;
      }
    }
  }
  return stats;
}

let timer = null;
let running = false;

export function startPoller() {
  if (process.env.POLL_ENABLED === 'false') return;
  if (timer) return;
  const interval = Number(process.env.POLL_INTERVAL_MS) || 60000;
  const run = async () => {
    if (running) return;
    running = true;
    try {
      const s = await pollOnce();
      if (s.keys > 0 && (s.created || s.errors)) {
        console.log(`poller: new=${s.created} duplicate=${s.duplicates} old=${s.old} errors=${s.errors}`);
      }
    } catch (e) {
      console.error('poller error: ' + (e?.message || 'unknown'));
    } finally {
      running = false;
    }
  };
  run();
  timer = setInterval(run, interval);
  timer.unref?.();
}

export function stopPoller() {
  if (timer) { clearInterval(timer); timer = null; }
}
