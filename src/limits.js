// Public route rate limits and the daily Gemini call cap. Both are in memory per process.
import { istDateString } from './nlu.js';

const WINDOW_MS = 60000;
const ipHits = new Map(); // ip -> request timestamps in the current window

let llmDay = '';
let llmUsed = 0;

function pruneIp(ip, now) {
  const list = (ipHits.get(ip) || []).filter(t => t > now - WINDOW_MS);
  if (list.length) ipHits.set(ip, list);
  else ipHits.delete(ip);
  return list;
}

function pruneAll(now) {
  if (ipHits.size < 5000) return;
  for (const ip of [...ipHits.keys()]) pruneIp(ip, now);
}

export function clientIp(req) {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    return forwarded.split(',')[0].trim();
  }
  return req.socket?.remoteAddress || 'unknown';
}

export function publicRateLimitPerMin() {
  const n = Number(process.env.PUBLIC_RATE_LIMIT_PER_MIN);
  return Number.isFinite(n) && n > 0 ? n : 30;
}

export function checkPublicRateLimit(ip, now = Date.now()) {
  pruneAll(now);
  const limit = publicRateLimitPerMin();
  const list = pruneIp(ip, now);
  if (list.length >= limit) {
    const retryMs = Math.max(0, list[0] + WINDOW_MS - now);
    return { allowed: false, retryAfterSec: Math.max(1, Math.ceil(retryMs / 1000)) };
  }
  list.push(now);
  ipHits.set(ip, list);
  return { allowed: true, retryAfterSec: 0 };
}

export function llmDailyCap() {
  const n = Number(process.env.LLM_DAILY_CAP);
  return Number.isFinite(n) && n >= 0 ? n : 200;
}

// Count one Gemini request against today's cap (IST day). Returns false when the cap is reached.
export function consumeLlmCall(now = Date.now()) {
  const day = istDateString(new Date(now));
  if (day !== llmDay) {
    llmDay = day;
    llmUsed = 0;
  }
  if (llmUsed >= llmDailyCap()) return false;
  llmUsed += 1;
  return true;
}

export function llmCallsToday(now = Date.now()) {
  if (istDateString(new Date(now)) !== llmDay) return 0;
  return llmUsed;
}

export function resetLimits() {
  ipHits.clear();
  llmDay = '';
  llmUsed = 0;
}
