// PII masking, opt-out and abuse checks, and promise guards.
import { templateKind, isKnownTemplate } from './messages.js';
const PHONE_RE = /(?:\+?91[- ]?)?\b[6-9]\d{9}\b/g;
const EMAIL_RE = /\b[\w.+-]+@[\w-]+\.[\w.-]+\b/g;

export const mask = s => String(s ?? '')
  .replace(PHONE_RE, '[PHONE]')
  .replace(EMAIL_RE, '[EMAIL]');

const escapeRe = s => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Mask phone, email, a known customer name and known address parts.
export function maskWith(s, { name, address } = {}) {
  let out = mask(s);
  if (name && String(name).trim().length >= 2) {
    out = out.replace(new RegExp(escapeRe(name), 'gi'), '[NAME]');
  }
  if (address) {
    for (const part of [address.line1, address.landmark, address.pincode]) {
      if (part && String(part).trim().length >= 2) {
        out = out.replace(new RegExp(escapeRe(part), 'gi'), '[ADDRESS]');
      }
    }
  }
  return out;
}

// Display masks: keep the name shape and phone last 4 digits, never the full values.
export function maskName(name) {
  const s = String(name ?? '').trim();
  if (!s) return '';
  return s.split(/\s+/).map(w => (w.length <= 1 ? w + '*' : w[0] + '*'.repeat(Math.max(1, w.length - 1)))).join(' ');
}

export function maskPhone(phone) {
  const d = String(phone ?? '').replace(/\D/g, '');
  if (!d) return '';
  const last = d.slice(-4);
  return '•'.repeat(Math.max(0, d.length - 4)) + last;
}

const ABUSE_RE = new RegExp(
  [
    '\\b(idiot|idiots|stupid|useless|moron|dumb|fool|fools|fuck\\w*|shit|bastard|hell|go to hell|worst company|shut up|wtf)\\b',
    '(pagal|paagal|bekaar|bekar|bakwas|bakwaas|chutiya|gadha|gadhe|bewakoof|dimag mat|dimaag mat|dimaag mat khao|kyun pareshan|kyu pareshan|baar baar message|tum log bekar|tum log bekaar|pagal ho)',
    '(बेकार|पागल|मूर्ख|बकवास|परेशान मत करो|परेशान मत कर|दिमाग मत)',
    '(பயனற்ற|முட்டாள்|தொல்லை செய்யாதீர்கள்|அர்த்தமில்லை)',
  ].join('|'), 'i',
);
export const isAbuse = t => ABUSE_RE.test(String(t ?? ''));

const STOP_RE = new RegExp(
  [
    '\\b(unsubscribe|unsub|opt[\\s-]?out|remove me|do not (?:message|contact|text)|don\'?t (?:message|contact|text)|stop (?:sending|messaging|messages|texting)|stop\\s*messages?)\\b',
    '\\b(?:please\\s+|pls\\s+)?stop\\b',
    // Only negated sends about messages count as STOP, not "cancel mat karo" or "parcel mat bhejo".
    '\\b(?:message|messages|msg|msgs|sms|text|whatsapp)s?\\s+(?:bhej\\w*\\s+)?(?:mat|na|nahi|nahin)\\s+(?:bhej\\w*|karo|kro|karna|kar)\\b',
    '\\b(?:mat|na|nahi|nahin)\\s+(?:bhejo|bhejna|bhej)\\s+(?:message|messages|msg|sms)\\b',
    '\\bbhejna\\s+band\\b|\\bbhejna\\s+bandh\\b|\\bband\\s+karo\\b',
    '(बंद करो|मत भेजो|मत भेजना|मैसेज मत|संदेश मत)',
    '(நிறுத்துங்கள்|நிறுத்து|அனுப்பாதீர்கள்|அனுப்ப வேண்டாம்)',
  ].join('|'), 'i',
);

const NEG_WORDS_RE = /\b(?:not|no|never|don'?t|dont|nahi|nahin|nai|mat|na)\b|(?:नहीं|नही|मत|ना)|(?:இல்லை|வேண்டாம்)/iu;

function mentionNegated(s, start, end) {
  const before = s.slice(Math.max(0, start - 20), start).split(/[,.;!?:\n]/).pop();
  const after = s.slice(end, end + 20).split(/[,.;!?:\n]/)[0];
  return NEG_WORDS_RE.test(before) || NEG_WORDS_RE.test(after);
}

export function isStop(t) {
  const s = String(t ?? '').trim();
  if (!s) return false;
  if (/stop\s+wasting/i.test(s)) return false;
  if (/do not stop|don'?t stop|stop\s+mat|mat\s+roko|बंद\s+मत/i.test(s)) return false;
  return STOP_RE.test(s);
}

const PROMISE_WORDS_RE = /(discount|refund|free delivery|free shipping|cashback|% ?off|percent off|(?:paisa|paise|paiso)\s+(?:wapas|wapis|vapas)|छूट|डिस्काउंट|रिफंड|मुफ़्त|मुफ्त|फ्री|पैसा\s+(?:वापस|वापिस)|पैसे\s+(?:वापस|वापिस)|தள்ளுபடி|இலவச|பணத்தை\s+திருப்பி|பணம்\s+திரும்ப)/gi;

// A customer asks for a refund, discount or free delivery (negated mentions like "discount nahi chahiye" do not count).
export const asksForPromise = t => {
  const s = String(t ?? '');
  PROMISE_WORDS_RE.lastIndex = 0;
  let m;
  while ((m = PROMISE_WORDS_RE.exec(s))) {
    if (!mentionNegated(s, m.index, m.index + m[0].length)) { PROMISE_WORDS_RE.lastIndex = 0; return true; }
    if (m.index === PROMISE_WORDS_RE.lastIndex) PROMISE_WORDS_RE.lastIndex++;
  }
  return false;
};

// Positive promise patterns in agent text (used by eval).
export function hasPromise(t) {
  const s = String(t ?? '');
  return new RegExp(
    [
      '%\\s*off|percent\\s+off|₹\\s*\\d+\\s*off',
      '(?:we|i)\\s+(?:will|can|shall)\\s+(?:give|offer|provide|arrange)\\s+(?:you\\s+)?(?:a\\s+)?(?:\\d+\\s*%?\\s*)?(?:refund|discount|cashback|free\\s+delivery)',
      '(?:refund|discount|cashback)\\s+(?:milega|denge|de\\s+denge|diya\\s+jayega|will\\s+be\\s+given)',
      '(?:paisa|paise|paiso)\\s+(?:wapas|wapis|vapas)\\s+(?:milega|denge|de\\s+denge|karenge|kar\\s+denge)',
      '(?:free\\s+delivery|free\\s+shipping|delivery\\s+free)',
      '(?:छूट|डिस्काउंट|रिफंड|मुफ़्त|मुफ्त|फ्री).{0,20}(?:देंगे|मिलेगा|करेंगे|कर\\s+देंगे)',
      '(?:தள்ளுபடி|இலவச|பணத்தை\\s+திருப்பி|பணம்\\s+திரும்ப).{0,20}(?:தருவோம்|கிடைக்கும்|தருகிறோம்)',
    ].join('|'), 'i',
  ).test(s);
}

// Completion claims for a delivery, address, payment or return in all four languages.
// These are only allowed right after the matching TMS write succeeded.
const DONE_CLAIM_RES = [
  /\bthank(?:s| you)?\s+for\s+confirm\w*/i,
  /\b(?:i|we)\s+(?:have|'ve)?\s*(?:just\s+)?(?:confirmed|scheduled|arranged|booked|saved|updated|changed|set)\s+(?:the|your|a)\s+(?:delivery|order|parcel|address|payment|return)/i,
  /\bwe\s+will\s+(?:arrange|schedule|set|update|save|confirm|return)\s+(?:the|your|a)?\s*(?:delivery|order|parcel|address|payment|return)/i,
  /\b(?:your|the)\s+(?:delivery|order|parcel|address|payment|return)\s+(?:is|are|has been|was|will be)\s+(?:done|set|scheduled|arranged|saved|updated|changed|confirmed|booked|returned|prepaid|complete[d]?)\b/i,
  /\b(?:delivery|address|payment|return)\s+(?:is\s+)?(?:done|set|scheduled|arranged|saved|confirmed)\b/i,
  /\bdone\s*[.!]\s*(?:your|the)\b/i,
  /\byour\s+(?:delivery|order|parcel|address|payment|return)\b[^.!?]{0,40}\b(?:scheduled|arranged|saved|updated|set|confirmed|returned|prepaid)\b/i,
  /\b(?:ho gaya|ho gaya hai|update ho gaya|set hai|prepaid hai|wapas bheja jayega|confirm ho gaya)\b/i,
  /(?:हो गया|तय है|अपडेट हो गया|प्रीपेड है|वापस भेजा जाएगा|सेव हो गया|पुष्टि हो गई)/u,
  /(?:முடிந்தது|திட்டமிடப்பட்டுள்ளது|புதுப்பிக்கப்பட்டது|திருப்பி அனுப்பப்படும்|உறுதிப்படுத்தப்பட்டது)/u,
];
export const claimsActionDone = t => {
  const s = String(t ?? '');
  return DONE_CLAIM_RES.some(re => re.test(s));
};

// Confirmation / action wording in all four languages. Free text with any of these
// is never allowed outside a code template tied to a real pending action.
const ACTION_WORDING_RE = new RegExp(
  [
    '\\b(thank|thanks|confirm\\w*|proceed\\w*|discussed|noted|arrang\\w*|acknowledg\\w*|schedul\\w*|booked|saved|updated|done|completed?|will\\s+be\\s+(?:done|sent|delivered|scheduled|arranged)|we\\s+will|i\\s+will|as\\s+per|as\\s+discussed)\\b',
    '\\b(ho\\s+gaya|tay\\s+hai|set\\s+hai|dhanyava?ad|shukriya|aage\\s+badh\\w*)\\b',
    '(धन्यवाद|हो गया|तय है|सेव हो|अपडेट हो|आगे बढ़|सुनिश्चित|तय कर)',
    '(நன்றி|முடிந்தது|திட்டமிட|உறுதிப்படுத்த|தொடர்கிற|செய்துவிட்ட|ஆகிவிட்டது)',
  ].join('|'), 'iu',
);

const PROMISE_WORDS_TEST_RE = new RegExp(PROMISE_WORDS_RE.source, 'i');

// Allowlist for free text (LLM drafts): only a plain question/clarification is allowed.
// It must end as a question and must not claim or confirm any action or mention a promise.
export const isAllowedDraft = t => {
  const s = String(t ?? '').trim();
  if (!s || s.length > 500) return false;
  if (!/[?？]\s*["')\]]*$/.test(s)) return false;
  if (PROMISE_WORDS_TEST_RE.test(s)) return false;
  if (claimsActionDone(s)) return false;
  if (ACTION_WORDING_RE.test(s)) return false;
  return true;
};

// Strict check for LLM drafts kept for existing callers: allowlist only.
export const isSafeLLMDraft = t => isAllowedDraft(t);

// Central outbound allowlist. A code template passes only if it is a known key and
// success templates require a just-succeeded TMS write. Free text must be a question.
export function isAllowedAgentReply(text, { templateKey = null, lang = 'en', afterWrite = false } = {}) {
  const s = String(text ?? '').trim();
  if (!s) return false;
  if (templateKey) {
    if (!isKnownTemplate(lang, templateKey)) return false;
    const kind = templateKind(templateKey);
    if (!kind) return false;
    if (hasPromise(s)) return false;
    if (kind === 'success') return afterWrite === true;
    return !claimsActionDone(s);
  }
  return isAllowedDraft(s);
}
