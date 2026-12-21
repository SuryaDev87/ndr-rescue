// PII masking, opt-out and abuse checks, and promise guards.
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
    '\\b(?:message|messages|msg|sms)\\s+(?:mat|na|nahi|nahin)\\s+(?:bhej|bhejo|karo|kro|bhejna|bhejo)',
    '\\b(?:mat|na|nahi|nahin)\\s+(?:bhejo|bhejna|bhej|karo)\\b',
    '\\bbhejna\\s+band\\b|\\bbhejna\\s+bandh\\b|\\bband\\s+karo\\b',
    '(बंद करो|मत भेजो|मत भेजना|मैसेज मत|संदेश मत)',
    '(நிறுத்துங்கள்|நிறுத்து|அனுப்பாதீர்கள்|அனுப்ப வேண்டாம்)',
  ].join('|'), 'i',
);

export function isStop(t) {
  const s = String(t ?? '').trim();
  if (!s) return false;
  if (/stop\s+wasting/i.test(s)) return false;
  if (/do not stop|don'?t stop|stop\s+mat|mat\s+roko|बंद\s+मत/i.test(s)) return false;
  return STOP_RE.test(s);
}

const PROMISE_WORDS_RE = /(discount|refund|free delivery|free shipping|cashback|% ?off|percent off|छूट|डिस्काउंट|रिफंड|தள்ளுபடி|இலவச|பணத்தை\s+திருப்பி)/i;

// A customer asks for a refund, discount or free delivery.
export const asksForPromise = t => PROMISE_WORDS_RE.test(String(t ?? ''));

// Positive promise patterns in agent text (used by eval).
export function hasPromise(t) {
  const s = String(t ?? '');
  return new RegExp(
    [
      '%\\s*off|percent\\s+off|₹\\s*\\d+\\s*off',
      '(?:we|i)\\s+(?:will|can|shall)\\s+(?:give|offer|provide|arrange)\\s+(?:you\\s+)?(?:a\\s+)?(?:refund|discount|cashback|free\\s+delivery)',
      '(?:refund|discount|cashback)\\s+(?:milega|denge|de\\s+denge|diya\\s+jayega|will\\s+be\\s+given)',
      '(?:free\\s+delivery|free\\s+shipping|delivery\\s+free)',
      '(?:छूट|डिस्काउंट|रिफंड).{0,15}(?:देंगे|मिलेगा|करेंगे)',
      '(?:தள்ளுபடி|இலவச).{0,15}(?:தருவோம்|கிடைக்கும்)',
    ].join('|'), 'i',
  ).test(s);
}

// Strict check for LLM drafts: any promise-related word means use the safe template.
export const isSafeLLMDraft = t => {
  const s = String(t ?? '').trim();
  if (!s) return false;
  return !PROMISE_WORDS_RE.test(s);
};
