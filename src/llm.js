// Gemini wrapper. The LLM only classifies and drafts. Code validates and writes.
import { mask } from './safety.js';
import { consumeLlmCall } from './limits.js';
import { toneInstruction } from './brands.js';

const DEFAULT_BASE = 'https://generativelanguage.googleapis.com/v1beta';

export const llmEnabled = () => Boolean(process.env.LLM_API_KEY && process.env.LLM_MODEL);

export function costInr(tokens = {}) {
  const inPrice = Number(process.env.LLM_INPUT_PRICE_PER_M) || 0; // INR per 1M input tokens
  const outPrice = Number(process.env.LLM_OUTPUT_PRICE_PER_M) || 0; // INR per 1M output tokens
  return ((tokens.input || 0) * inPrice + (tokens.output || 0) * outPrice) / 1e6;
}

const INTENTS = new Set([
  'reattempt', 'address', 'prepaid', 'rto', 'opt_out', 'abuse', 'redirect', 'no_promise',
  'confirm', 'change_request', 'unclear',
]);
const SLOTS = new Set(['morning', 'afternoon', 'evening']);
const LANGS = new Set(['en', 'hi', 'hinglish', 'ta']);

const SYSTEM = `You help a delivery support chat for failed cash-on-delivery parcels.
Return only one JSON object with keys: intent, date, slot, day_offset, language, reply.
intent must be one of: reattempt, address, prepaid, rto, opt_out, abuse, redirect, no_promise, confirm, change_request, unclear.
- reattempt: customer wants a new delivery day or time slot.
- address: customer talks about a wrong or incomplete address.
- prepaid: customer wants to pay online instead of cash on delivery.
- rto: customer refuses the parcel or wants it returned. Ignore cancelled or negated requests ("don't cancel", "cancel mat karo").
- opt_out: customer asks to stop messages.
- abuse: insults or abuse.
- redirect: off-topic question not about this delivery.
- no_promise: customer asks for a refund, discount or free delivery. A negated mention like "discount nahi chahiye" is not a request.
- confirm: a confirmation (pending_action is set) or agreeing reply such as "yesss", "okkk done", "sounds good, go ahead", "don't change anything, it's fine".
- change_request: customer wants to change the pending request but gave no new date, slot or address value.
- unclear: anything else.
date must be YYYY-MM-DD only if the customer named a specific day. day_offset is 0 for today, 1 for tomorrow, 2 for day after tomorrow, 3 for three days ahead. slot is morning, afternoon or evening. language is en, hi, hinglish or ta.
If a message contains two requests, choose the one the customer named last with full date/slot details, but still set date/slot for a reattempt if present.
Rules:
- Never promise a refund, discount or free delivery.
- Never claim that you changed anything. Code will ask for confirmation and save changes.
- Keep reply short, polite, in the customer's language, and about this delivery.
- Do not ask for bank details, OTPs or phone numbers.`;

function retryAfterMs(v) {
  if (!v) return -1;
  const n = Number(v);
  if (Number.isFinite(n) && n >= 0) return n * 1000;
  const d = Date.parse(v);
  return Number.isNaN(d) ? -1 : Math.max(0, d - Date.now());
}

function extractJson(text) {
  const s = String(text ?? '').trim().replace(/^```(?:json)?/i, '').replace(/```$/i, '').trim();
  try { return JSON.parse(s); } catch {}
  const a = s.indexOf('{'), b = s.lastIndexOf('}');
  if (a >= 0 && b > a) {
    try { return JSON.parse(s.slice(a, b + 1)); } catch {}
  }
  throw new Error('LLM returned invalid JSON');
}

export async function classifyMessage({
  text, lang, reason, today, allowed, pending, turn, tone, allowedActions, languages,
}, allowRetry = true) {
  if (!llmEnabled()) throw new Error('LLM not configured');
  // The daily cap covers every Gemini request, including a short Retry-After retry.
  if (!consumeLlmCall()) {
    const e = new Error('LLM daily cap reached');
    e.code = 'LLM_CAP';
    throw e;
  }
  const apiKey = process.env.LLM_API_KEY;
  const model = process.env.LLM_MODEL;
  const base = (process.env.LLM_BASE_URL || DEFAULT_BASE).replace(/\/+$/, '');
  const timeout = Number(process.env.LLM_TIMEOUT_MS) || 8000;

  // Defensive mask: phone and email never reach the model. Address replies are routed away before this call.
  const safeText = mask(text);
  const brandRules = [
    tone ? `Brand tone: ${toneInstruction(tone)}` : '',
    Array.isArray(allowedActions) && allowedActions.length ? `Allowed actions: ${allowedActions.join(', ')}.` : '',
    Array.isArray(languages) && languages.length ? `Reply only in these languages: ${languages.join(', ')}.` : '',
  ].filter(Boolean).join(' ');
  const payload = {
    systemInstruction: { parts: [{ text: brandRules ? `${SYSTEM}\n${brandRules}` : SYSTEM }] },
    contents: [{
      role: 'user',
      parts: [{
        text: JSON.stringify({
          customer_message: safeText,
          language_hint: lang,
          reason_code: reason || null,
          today,
          allowed_dates: allowed,
          pending_action: pending?.kind || null,
          pending_date: pending?.body?.date || null,
          pending_slot: pending?.body?.slot || null,
          turn: turn ?? 0,
          brand_tone: tone || null,
          allowed_actions: allowedActions || null,
          allowed_languages: languages || null,
        }),
      }],
    }],
    generationConfig: { temperature: 0.2, responseMimeType: 'application/json' },
  };

  let res;
  try {
    res = await fetch(`${base}/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(timeout),
    });
  } catch {
    throw new Error('LLM unavailable');
  }
  if (!res.ok) {
    const err = new Error(res.status === 429 ? 'LLM 429 rate limited' : `LLM ${res.status}`);
    err.status = res.status;
    err.retryAfterMs = retryAfterMs(res.headers.get('retry-after'));
    if (allowRetry && res.status === 429 && err.retryAfterMs >= 0 && err.retryAfterMs <= 3000) {
      await new Promise(r => setTimeout(r, err.retryAfterMs));
      return classifyMessage({ text, lang, reason, today, allowed, pending, turn, tone, allowedActions, languages }, false);
    }
    throw err;
  }

  const json = await res.json();
  const raw = (json?.candidates?.[0]?.content?.parts || []).map(p => p.text || '').join('');
  const usage = {
    input: Number(json?.usageMetadata?.promptTokenCount) || 0,
    output: Number(json?.usageMetadata?.candidatesTokenCount) || 0,
  };
  const out = extractJson(raw);

  const intent = INTENTS.has(out.intent) ? out.intent : 'unclear';
  const slot = SLOTS.has(out.slot) ? out.slot : null;
  const date = /^\d{4}-\d{2}-\d{2}$/.test(String(out.date || '')) ? out.date : null;
  const dayOffset = Number.isInteger(out.day_offset) && out.day_offset >= 0 && out.day_offset <= 7
    ? out.day_offset : null;
  const language = LANGS.has(out.language) ? out.language : null;
  const reply = typeof out.reply === 'string' ? out.reply.slice(0, 500) : null;
  return { intent, date, slot, dayOffset, language, reply, usage };
}
