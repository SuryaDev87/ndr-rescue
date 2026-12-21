// Language, intent and field parsing. Address replies are parsed here in code only.
import { isStop, isAbuse, asksForPromise } from './safety.js';

export const normalizeText = s => String(s ?? '')
  .normalize('NFC')
  .toLowerCase()
  .replace(/[\u200b-\u200d\ufeff]/g, '')
  .replace(/\s+/g, ' ')
  .trim();

const has = (s, re) => re.test(s);

// ---------- language ----------
const HINGLISH_WORDS = /\b(haan|han|haa|nahi|nahin|nai|chahiye|chaiye|parso|parson|kal|kall|aaj|subah|subha|subeh|shaam|sham|shyaam|dopahar|dopehar|dopher|karo|kro|kardo|bhejo|bhej|bhejna|hai|hain|tha|thi|hoon|hu|ghar|wapas|paas|band|mat|kyun|kyu|kya|sahi|theek|thik|bhaiya|bhai|galat|baad|din|mein|mujhe|mera|meri|aap|tum|abhi|phir|toh|accha|achha|batao|bata|kaun|jeeta|jita|ek|karna|karta|karti|kijiye|dijiye|bilkul|ji)\b/i;

export function detectLanguage(text) {
  const s = String(text ?? '');
  if (/[\u0B80-\u0BFF]/.test(s)) return 'ta';
  if (/[\u0900-\u097F]/.test(s)) return 'hi';
  const norm = normalizeText(s);
  if (!norm) return null;
  if (HINGLISH_WORDS.test(norm)) return 'hinglish';
  if (/[a-z]{2,}/i.test(s)) return 'en';
  return null;
}

// ---------- yes / no ----------
const AFFIRM = new Set([
  'yes', 'yeah', 'yep', 'yup', 'ya', 'ok', 'okay', 'k', 'sure', 'correct', 'right',
  'exactly', 'absolutely', 'definitely', 'confirm', 'confirmed', 'proceed', 'done',
  'haan', 'han', 'ha', 'haa', 'haanji', 'sahi', 'theek', 'thik', 'accha', 'achha',
  'badhiya', 'chalega', 'bilkul', 'zaroor', 'ji', 'jee',
  'ஆம்', 'ஆமாம்', 'ஆமா', 'சரி', 'ஓகே',
  'हाँ', 'हां', 'जी', 'बिल्कुल', 'सही', 'अच्छा', 'ठीक',
]);
const CONFIRM_FILLER = new Set([
  'please', 'pls', 'bhaiya', 'bhai', 'sir', 'madam', 'it', 'is', 'the', 'that', 'this',
  'toh', 'to', 'now', 'thanks', 'thank', 'you', 'hai', 'hain', 'है', 'हैं', 'जी',
  'हाँ', 'हां', 'सही', 'ठीक', 'हो', 'गया', 'ஆம்', 'சரி', 'ஆமாம்', 'ஆமா',
  'theek', 'thik', 'accha', 'achha', 'hai', 'na', 'ho', 'gaya', 'kar', 'karo',
  'kro', 'kardo', 'do', 'dijiye', 'kijiye', 'aage', 'badhao', 'badha', 'chal',
]);

const NEG_OR_CHANGE = new RegExp(
  [
    '\\b(no|not|nahi|nahin|nai|na|mat|don\'?t|dont|never|but|par|lekin|change|badal|badlo|different|instead|actually|wait|hold|change\\s+it)\\b',
    '(नहीं|नही|मत|ना|पर|लेकिन|बदल|अलग|रुको|इंतजार|इन्तजार)',
    '(வேண்டாம்|இல்லை|ஆனால்|மாற்று|மாற்றவும்|வேறு|காத்திருங்கள்)',
  ].join('|'), 'i',
);

export function isConfirm(text) {
  const s = normalizeText(text);
  if (!s) return false;
  if (NEG_OR_CHANGE.test(s)) return false;
  if (isStop(s) || isAbuse(s) || hasRefusal(s) || hasPrepaid(s) || asksForPromise(s)) return false;
  if (looksLikeAddress(s) || isOffTopic(s)) return false;
  if (parseSlot(s) || parseDatePhrase(s).found) return false;
  const tokens = s.split(/[\s,.!?;:()"'\-–—]+/).filter(Boolean);
  if (!tokens.length) return false;
  let affirmative = false;
  for (const tok of tokens) {
    if (AFFIRM.has(tok)) { affirmative = true; continue; }
    if (CONFIRM_FILLER.has(tok)) continue;
    return false;
  }
  return affirmative;
}

const NO_TOKENS = new Set([
  'no', 'nope', 'nahi', 'nahin', 'nai', 'na', 'n', 'not', 'mat', 'dont', "don't",
  'नहीं', 'नही', 'मत', 'ना', 'वेण्डாம்', 'வேண்டாம்', 'இல்லை', 'இல்ல',
]);
export function isPureNo(text) {
  const s = normalizeText(text);
  if (!s) return false;
  const tokens = s.split(/[\s,.!?;:()"'\-–—]+/).filter(Boolean);
  return tokens.length > 0 && tokens.every(t => NO_TOKENS.has(t));
}

export const hasChangePhrase = text => new RegExp(
  [
    '\\b(change|badal|badlo|badal\\s+do|change\\s+it|instead|different|another|shift|reschedule|prepone|postpone|but|par|lekin|wait|actually)\\b',
    '(बदल|बदलो|अलग|लेकिन|इंतज़ार|रुको)',
    '(மாற்று|மாற்றவும்|வேறு|ஆனால்)',
  ].join('|'), 'i',
).test(normalizeText(text));

// ---------- slots ----------
const SLOT_PATTERNS = [
  ['morning', /\b(morning|morn|subah|subha|subeh|savere|saveri|sawere)\b|(सुबह|सवेरे|सुभ|காலை)/i],
  ['afternoon', /\b(afternoon|noon|dopahar|dopehar|dopher|dopahr)\b|(दोपहर|दुपहर|மதியம்|பகல்)/i],
  ['evening', /\b(evening|eve|shaam|sham|shyaam|shyam|sandhya|sandhiya)\b|(शाम|संध्या|மாலை)/i],
];
export function parseSlot(text) {
  const s = normalizeText(text);
  for (const [slot, re] of SLOT_PATTERNS) if (re.test(s)) return slot;
  return null;
}

// ---------- dates (IST) ----------
export const istDateString = (now = new Date()) =>
  new Date(now.getTime() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);

export function addDays(dateStr, n) {
  const d = new Date(dateStr + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export const weekdayOf = dateStr => new Date(dateStr + 'T00:00:00Z').getUTCDay();

function realDate(dateStr) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return false;
  const d = new Date(dateStr + 'T00:00:00Z');
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === dateStr;
}

export function validateDate(dateStr, now = new Date()) {
  if (!realDate(dateStr)) return { ok: false, reason: 'format' };
  const today = istDateString(now);
  if (dateStr < today || dateStr > addDays(today, 3)) return { ok: false, reason: 'range' };
  if (weekdayOf(dateStr) === 0) return { ok: false, reason: 'sunday' };
  return { ok: true };
}

export function allowedDates(now = new Date()) {
  const today = istDateString(now);
  return [0, 1, 2, 3].map(n => addDays(today, n)).filter(d => weekdayOf(d) !== 0);
}

const MONTHS = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4,
  may: 5, jun: 6, june: 6, jul: 7, july: 7, aug: 8, august: 8, sep: 9, sept: 9,
  september: 9, oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12,
  'जनवरी': 1, 'फरवरी': 2, 'फ़रवरी': 2, 'मार्च': 3, 'अप्रैल': 4, 'मई': 5, 'जून': 6,
  'जुलाई': 7, 'अगस्त': 8, 'सितंबर': 9, 'सितम्बर': 9, 'अक्टूबर': 10, 'अक्तूबर': 10,
  'नवंबर': 11, 'नवम्बर': 11, 'दिसंबर': 12, 'दिसम्बर': 12,
};
const MONTH_KEYS = Object.keys(MONTHS).sort((a, b) => b.length - a.length);
const MONTH_ALT = MONTH_KEYS.map(k => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
const MONTH_DAY_RE = new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s*(${MONTH_ALT})(?![\\p{L}\\p{M}])`, 'iu');
const DAY_MONTH_RE = new RegExp(`(?<![\\p{L}\\p{M}])(${MONTH_ALT})(?![\\p{L}\\p{M}])\\s*(\\d{1,2})(?:st|nd|rd|th)?\\b`, 'iu');

const WEEKDAYS = {
  sunday: 0, sun: 0, monday: 1, mon: 1, tuesday: 2, tue: 2, tues: 2, wednesday: 3, wed: 3,
  thursday: 4, thu: 4, thur: 4, thurs: 4, friday: 5, fri: 5, saturday: 6, sat: 6,
  'रविवार': 0, 'इतवार': 0, 'सोमवार': 1, 'मंगलवार': 2, 'बुधवार': 3, 'गुरुवार': 4,
  'वीरवार': 4, 'शुक्रवार': 5, 'शनिवार': 6,
  'ஞாயிறு': 0, 'திங்கள்': 1, 'செவ்வாய்': 2, 'புதன்': 3, 'வியாழன்': 4, 'வெள்ளி': 5, 'சனி': 6,
};
const WEEKDAY_KEYS = Object.keys(WEEKDAYS).sort((a, b) => b.length - a.length);
const WEEKDAY_ALT = WEEKDAY_KEYS.map(k => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
const WEEKDAY_RE = new RegExp(`(?<![\\p{L}\\p{M}])(${WEEKDAY_ALT})(?![\\p{L}\\p{M}])`, 'iu');

// Day words with Unicode letter boundaries so "कल" does not match inside "निकल".
const DAY_AFTER_RE = /\b(day\s+after\s+tomorrow|day\s+after|parso|parson)\b|(?<![\p{L}\p{M}])(परसों|परसो|நாளை\s*மறுநாள்)(?![\p{L}\p{M}])/iu;
const TOMORROW_RE = /\b(tomorrow|tomorow|tommorow|tomorow|tmrw|tmr|kal|kall)\b|(?<![\p{L}\p{M}])(कल|நாளை)(?![\p{L}\p{M}])/iu;
const TODAY_RE = /\b(today|aaj|ajj)\b|(?<![\p{L}\p{M}])(आज|இன்று|இன்னைக்கு)(?![\p{L}\p{M}])/iu;
const IN_DAYS_RE = /\bin\s+([1-7])\s+days?\b|\b([1-7])\s+din\s+(?:baad|me|mein|later)\b|(?<![\p{L}\p{M}])([1-7])\s*दिन\s*(?:बाद|में)(?![\p{L}\p{M}])/iu;

const mkDate = (y, m, d) => `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

export function parseDatePhrase(text, now = new Date()) {
  const s = normalizeText(text);
  const result = dateStr => ({ found: true, date: dateStr, ...validateDate(dateStr, now) });
  const today = istDateString(now);
  const year = Number(today.slice(0, 4));

  // YYYY-MM-DD
  let m = s.match(/\b(20\d{2})[-/.](\d{1,2})[-/.](\d{1,2})\b/);
  if (m) return result(mkDate(m[1], m[2], m[3]));

  // DD-MM or DD-MM-YYYY (Indian order)
  m = s.match(/\b(\d{1,2})[-/.](\d{1,2})(?:[-/.](\d{2,4}))?\b/);
  if (m) {
    let y = m[3] ? Number(m[3]) : year;
    if (y < 100) y += 2000;
    const d = Number(m[1]), mo = Number(m[2]);
    if (d >= 1 && d <= 31 && mo >= 1 && mo <= 12) return result(mkDate(y, mo, d));
  }

  // 25 December / December 25
  if ((m = s.match(MONTH_DAY_RE))) return result(mkDate(year, MONTHS[m[2].toLowerCase()], Number(m[1])));
  if ((m = s.match(DAY_MONTH_RE))) return result(mkDate(year, MONTHS[m[1].toLowerCase()], Number(m[2])));

  // Relative day words: check "day after tomorrow" before "tomorrow".
  if (DAY_AFTER_RE.test(s)) return result(addDays(today, 2));
  if (TOMORROW_RE.test(s)) return result(addDays(today, 1));
  if (TODAY_RE.test(s)) return result(today);

  // in N days
  m = s.match(IN_DAYS_RE);
  if (m) {
    const n = Number(m[1] || m[2] || m[3]);
    if (n >= 1 && n <= 7) return result(addDays(today, n));
  }

  // Weekday name
  m = s.match(WEEKDAY_RE);
  if (m) {
    const target = WEEKDAYS[m[1].toLowerCase()];
    const delta = (target - weekdayOf(today) + 7) % 7;
    return result(addDays(today, delta));
  }

  return { found: false };
}

// ---------- address (code parser only, never sent to the LLM) ----------
const ADDRESS_PREFIXES = [
  /^\s*(?:the\s+)?address\s+is\s+wrong\.?\s*(?:it\s+is\s*)?/i,
  /^\s*house\s*(?:no\.?|number)\s*(?:is\s+)?missing\.?\s*(?:full\s+address\s*[:\-]?\s*)?/i,
  /^\s*address\s+galat\s+hai\.?\s*/i,
  /^\s*ghar\s+ka\s+(?:number|no\.?)\s+(?:missing\s+tha\.?|galat\s+hai\.?|nahi\s+hai\.?|nahin\s+hai\.?)\s*/i,
  /^\s*पता\s+गलत\s+है\s*[।.]?\s*/u,
  /^\s*घर\s+का\s+नंबर\s+[^।.]*[।.]?\s*/u,
  /^\s*முகவரி\s+தவறு\s*[.।]?\s*/u,
  /^\s*(?:full\s+address|पूरा\s+पता|முழு\s+முகவரி)\s*[:\-]\s*/iu,
  /^\s*my\s+address\s+is\s*[:\-]?\s*/i,
  /^\s*address\s*[:\-]\s*/i,
];

export function looksLikeAddress(t) {
  const s = String(t ?? '');
  if (/(pincode|pin\s*code|pin\s*no\.?|पिनकोड|पिन\s*कोड|பின்கோடு|பின்\s*கோடு)/iu.test(s)) return true;
  if (/\b(address|flat|plot|house\s*(?:no\.?|number|#|\d)|building|apartment|apartments|sector|colony|street|road|lane|nagar|extension|landmark)\b/i.test(s)) return true;
  if (/\bghar\s+ka\s+(?:number|no\.?)\b/i.test(s)) return true;
  if (/(घर\s+का\s+नंबर|पता|फ्लैट|प्लॉट|मकान|लैंडमार्क|गली|कॉलोनी)/u.test(s)) return true;
  if (/(முகவரி|வீடு|பிளாட்|அடுக்குமாடி|தெரு|லேன்|காலனி)/u.test(s)) return true;
  if (/\b(?:near|ke\s+paas|ke\s+pas|के\s+पास|அருகில்)\b/i.test(s) && /\d/.test(s)) return true;
  if (/(?<!\d)[1-9]\d{5}(?!\d)/.test(s)) return true; // standalone 6-digit pincode
  if (/^\s*\(?\d{5,6}\)?\s*$/u.test(s)) return true;
  return false;
}

const PINCODE_KEYWORD_RE = /(?:pincode|pin\s*code|pin\s*no\.?|pin|पिनकोड|पिन\s*कोड|पिन|பின்கோடு|பின்\s*கோடு)\s*[:\-]?\s*(\d{4,7})/iu;
const PINCODE_BARE_RE = /(?<![\d])([1-9]\d{4,5})(?![\d])/;
const LANDMARK_RES = [
  /\blandmark\s*[:\-]?\s*([^,\n]+?)(?=\s*,|\s*(?:pincode|pin\b|पिनकोड|பின்கோடு|\b[1-9]\d{4,6}\b)|$)/i,
  /\b(?:near|opposite|opp\.?|beside|next\s+to|close\s+to)\s+([^,\n]+?)(?=\s*,|\s*(?:pincode|pin\b|पिनकोड|பின்கோடு|\b[1-9]\d{4,6}\b)|$)/i,
  /([A-Za-z][A-Za-z0-9 .&'\-]*?)\s+(?:ke\s+paas|ke\s+pas|ke\s+paas\s+mein|ke\s+samne|ke\s+saamne|ke\s+bagal)\b/i,
  /([^,\n।]+?)\s+(?:के\s+पास|के\s+पास\s+में|के\s+निकट|के\s+सामने|के\s+बगल)(?=[\s,।.]|$)/u,
  /([^,.\n]+?)\s+(?:அருகில்|அருகே|அருகாமையில்|எதிரில்)/u,
];

const FILLER_SEGMENT_RE = /^(sorry|maaf|maafi|माफ़ कीजिए|माफ कीजिए|माफ़|माफ|மன்னிக்கவும்|it|is|it\s+is|is\s+it|it's|this|hai|h|hain|correct|sahi|sahi hai|theek|thik|please|pls|sir|madam|ji|to|toh|ye|yeh|vo|wo|actually|no|na|ok|okay|yes|haan|हाँ|हां|ஆம்|சரி|है|ஆम|यह|वह|और|and|aur|மற்றும்)$/iu;

export function parseAddress(text) {
  let body = String(text ?? '').trim();
  for (const re of ADDRESS_PREFIXES) body = body.replace(re, '').trim();

  const pinMatch = body.match(PINCODE_KEYWORD_RE);
  let pincode = null, pinSpan = null;
  if (pinMatch) {
    pincode = pinMatch[1];
    pinSpan = [pinMatch.index, pinMatch.index + pinMatch[0].length];
  } else {
    const bare = body.match(PINCODE_BARE_RE);
    if (bare) {
      pincode = bare[1];
      pinSpan = [bare.index, bare.index + bare[0].length];
    }
  }

  let landmark = null, landSpan = null;
  for (const re of LANDMARK_RES) {
    const lm = body.match(re);
    if (lm) {
      landmark = lm[1].trim().replace(/^[,\s.]+|[,\s.]+$/g, '');
      landmark = landmark.replace(/^(?:near|opposite|beside|next\s+to|close\s+to)\s+/i, '').trim();
      if (!landmark) { landmark = null; continue; }
      landSpan = [lm.index, lm.index + lm[0].length];
      break;
    }
  }

  // Remove landmark and pincode spans (descending order), then clean line1.
  const spans = [pinSpan, landSpan].filter(Boolean).sort((a, b) => b[0] - a[0]);
  let rest = body;
  for (const [a, b] of spans) rest = rest.slice(0, a) + ',' + rest.slice(b);

  rest = rest.replace(/^(?:it\s+is|this\s+is|it's|yeh\s+hai|ye\s+hai|यह\s+है)\s+/i, '');
  const segments = rest
    .split(/[,\n]+/)
    .map(seg => seg.trim().replace(/^[.\-:;]+|[.\-:;]+$/g, '').trim())
    .filter(Boolean)
    .filter(seg => !FILLER_SEGMENT_RE.test(seg));
  let line1 = segments.join(', ').replace(/\s+/g, ' ').replace(/[.।]+$/u, '').trim();
  if (!line1 || FILLER_SEGMENT_RE.test(line1)) line1 = null;

  return { line1, landmark, pincode };
}

// ---------- other intents ----------
const REFUSAL_RE = new RegExp(
  [
    '\\b(cancel|cancel\\s+it|don\'?t\\s+want|do\\s+not\\s+want|not\\s+interested|return\\s+it|send\\s+it\\s+back|never\\s+ordered|not\\s+ordered|refuse|refused|rto|return\\s+the\\s+(?:parcel|order|item)|reject|no\\s+longer\\s+want)\\b',
    '\\b(cancel\\s*karo|cancel\\s*kardo|cancel\\s*kar\\s*do|nahi[n]?\\s+chahiye|nahi\\s+chaiye|nai\\s+chahiye|nahin\\s+chahiye|wapas\\s+le|wapas\\s+bhej|wapas\\s+karo|wapas\\s+kar\\s+do|order\\s+nahi\\s+kiya|order\\s+hi\\s+nahi|maine\\s+order\\s+nahi|nahi\\s+lunga|nahi\\s+lena|mat\\s+bhejo\\s+(?:parcel|order|samaan))\\b',
    '(नहीं चाहिए|नही चाहिए|वापस ले|वापस भेज|रद्द|ऑर्डर नहीं|मैंने.{0,25}नहीं|वापस कर|लेना नहीं)',
    '(வேண்டாம்|ரத்து|திருப்பி|ஆர்டர் செய்யவில்லை|இனி வேண்டாம்|வாங்கவில்லை)',
  ].join('|'), 'i',
);
export const hasRefusal = t => REFUSAL_RE.test(normalizeText(t));

const PREPAID_RE = new RegExp(
  [
    '\\b(prepaid|pre-paid|online\\s*pay(?:ment)?|pay\\s*online|upi|gpay|google\\s*pay|phonepe|paytm|payment\\s*link|pay\\s*link|link\\s*(?:bhej|bhejo|send|do)|card\\s*payment|net\\s*banking)\\b',
    '\\b(cash\\s+nahi[n]?|cash\\s+nh|online\\s+pay|upi\\s+link|link\\s+bhej|link\\s+bhejo|abhi\\s+pay)\\b',
    '(ऑनलाइन|यूपीआई|कैश नहीं|नकद नहीं|पेमेंट लिंक|भुगतान.{0,10}ऑनलाइन)',
    '(ஆன்லைன்|ஆன்லைனில்|யூபிஐ|பணம் இல்லை|பணம் இல்ல|லிங்க் அனுப்பு)',
  ].join('|'), 'i',
);
export const hasPrepaid = t => PREPAID_RE.test(normalizeText(t));

const OFFTOPIC_RE = new RegExp(
  [
    '\\b(cricket|match|score|ipl|football|movie|weather|news|recommend|suggest|good\\s+phone|best\\s+phone|which\\s+phone|phone\\s+batao|phone\\s+bata|kaun\\s+jeeta|kon\\s+jeeta|kaun\\s+jita|kaunsi\\s+phone|accha\\s+phone|ek\\s+accha\\s+phone|batao|what\\s+is\\s+the)\\b',
    '(मैच|क्रिकेट|स्कोर|कौन जीता|फोन बताओ|अच्छा फोन|मौसम|सुझाव)',
    '(மேட்ச்|கிரிக்கெட்|ஸ்கோர்|யார் ஜெயித்தார்|ஜெயித்தார்|நல்ல போன்|போன் சொல்லுங்க|வானிலை)',
  ].join('|'), 'i',
);
export const isOffTopic = t => OFFTOPIC_RE.test(normalizeText(t));
