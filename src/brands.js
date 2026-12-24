// Per-brand configuration: tone, allowed actions and languages.
// Unknown brands and missing fields use the safe defaults below.
import { readFileSync } from 'node:fs';

export const DEFAULT_BRAND_CONFIG = Object.freeze({
  tone: 'friendly',
  allowedActions: Object.freeze(['reattempt', 'address', 'prepaid', 'rto', 'opt_out']),
  languages: Object.freeze(['en', 'hi', 'hinglish', 'ta']),
});

const ACTIONS = new Set(['reattempt', 'address', 'prepaid', 'rto', 'opt_out']);
const LANGUAGES = new Set(['en', 'hi', 'hinglish', 'ta']);

function cleanList(value, allowedSet, fallback) {
  if (!Array.isArray(value)) return [...fallback];
  const list = [...new Set(value.filter(v => allowedSet.has(v)))];
  return list.length ? list : [...fallback];
}

function normalizeConfig(raw, base = DEFAULT_BRAND_CONFIG) {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const tone = typeof src.tone === 'string' && src.tone.trim() ? src.tone.trim().toLowerCase() : base.tone;
  const actions = cleanList(src.allowedActions, ACTIONS, base.allowedActions);
  // STOP opt-out is a legal requirement and is always allowed.
  if (!actions.includes('opt_out')) actions.push('opt_out');
  const languages = cleanList(src.languages, LANGUAGES, base.languages);
  return { tone, allowedActions: actions, languages };
}

let loaded = {};
try {
  const raw = JSON.parse(readFileSync(new URL('../config/brands.json', import.meta.url), 'utf8'));
  const def = normalizeConfig(raw?.default, DEFAULT_BRAND_CONFIG);
  loaded.default = def;
  for (const [name, cfg] of Object.entries(raw || {})) {
    if (name === 'default' || !cfg || typeof cfg !== 'object') continue;
    loaded[name] = normalizeConfig(cfg, def);
  }
} catch {
  loaded = { default: normalizeConfig({}, DEFAULT_BRAND_CONFIG) };
}

const brands = loaded;
const fallback = brands.default || normalizeConfig({}, DEFAULT_BRAND_CONFIG);

export function brandConfig(name) {
  const key = String(name ?? '').trim();
  return brands[key] || fallback;
}

export function actionAllowed(cfg, action) {
  if (action === 'opt_out' || action === 'opt-out') return true;
  return (cfg?.allowedActions || fallback.allowedActions).includes(action);
}

export function normalizeLanguage(cfg, lang) {
  const list = cfg?.languages || fallback.languages;
  if (list.includes(lang)) return lang;
  return list.includes('en') ? 'en' : list[0];
}

export function toneInstruction(tone) {
  switch (tone) {
    case 'formal': return 'Use a polite, formal tone. Avoid slang and emojis.';
    case 'concise': return 'Use short, direct sentences. Keep replies brief.';
    case 'warm': return 'Use a warm, respectful tone.';
    default: return 'Use a simple, friendly tone.';
  }
}

// Rule templates already use a simple friendly voice. Formal brands get a formal greeting.
export function applyTone(text, tone) {
  const s = String(text ?? '');
  if (tone === 'formal' && /^Hi,\s/.test(s)) return s.replace(/^Hi,\s/, 'Hello, ');
  return s;
}
