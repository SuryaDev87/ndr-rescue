// Language, intent and field parsing. Address replies are parsed here in code only.
import { isStop, isAbuse, asksForPromise } from './safety.js';

export const normalizeText = s => String(s ?? '')
  .normalize('NFC')
  .toLowerCase()
  .replace(/[\u200b-\u200d\ufeff]/g, '')
  .replace(/\s+/g, ' ')
  .trim();

const has = (s, re) => re.test(s);

// Collapse repeated Latin letters (parsso -> parso, yesss -> yes, okkk -> ok).
export const collapseRepeats = s => String(s ?? '').replace(/([a-z])\1+/gi, '$1');

// Negation markers near a word, bounded to the same clause (comma/sentence stop).
const NEG_BEFORE_RE = /\b(?:not|no|never|don'?t|dont|isn'?t|won'?t|nahi|nahin|nai|mat|na)\b|instead\s+of|rather\s+than|(?:नहीं|नही|मत|ना)|(?:இல்லை|வேண்டாம்)/iu;
const NEG_AFTER_RE = /\b(?:not|no|never|dont|nahi|nahin|nai|mat|na)\b|ki\s+jagah|ke\s+bajaye|instead\s+of|rather\s+than|(?:नहीं|नही|मत|ना)|(?:இல்லை|வேண்டாம்)/iu;

export function isNegated(s, start, end) {
  const before = s.slice(Math.max(0, start - 20), start).split(/[,.;!?:\n]/).pop();
  const after = s.slice(end, end + 24).split(/[,.;!?:\n]/)[0];
  return NEG_BEFORE_RE.test(before) || NEG_AFTER_RE.test(after);
}

// ---------- language ----------
const HINGLISH_WORDS = /\b(haan|han|haa|nahi|nahin|nai|chahiye|chaiye|parso|parson|kal|kall|aaj|subah|subha|subeh|shaam|sham|shyaam|dopahar|dopehar|dopher|karo|kro|kardo|bhejo|bhej|bhejna|hai|hain|tha|thi|hoon|hu|ghar|wapas|paas|band|mat|kyun|kyu|kya|sahi|theek|thik|bhaiya|bhai|galat|baad|din|mein|mujhe|mera|meri|aap|tum|abhi|phir|toh|accha|achha|batao|bata|kaun|jeeta|jita|ek|karna|karta|karti|kijiye|dijiye|bilkul|ji|karna|kro|namba|tarikh|tarekh|tareekh|jagah|bajaye|bas|yaar)\b/i;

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
  'fine', 'good', 'perfect', 'great', 'cool', 'alright', 'works', 'go', 'ahead',
  'haan', 'han', 'ha', 'haa', 'haanji', 'sahi', 'theek', 'thek', 'thik', 'accha', 'achha',
  'badhiya', 'chalega', 'bilkul', 'zaroor', 'ji', 'jee',
  'ஆம்', 'ஆமாம்', 'ஆமா', 'சரி', 'ஓகே',
  'हाँ', 'हां', 'जी', 'बिल्कुल', 'सही', 'अच्छा', 'ठीक',
]);
const CONFIRM_FILLER = new Set([
  'please', 'pls', 'bhaiya', 'bhai', 'sir', 'madam', 'it', 'is', 'the', 'that', 'this',
  'toh', 'to', 'now', 'thanks', 'thank', 'you', 'hai', 'hain', 'है', 'हैं', 'जी',
  'हाँ', 'हां', 'सही', 'ठीक', 'हो', 'गया', 'ஆம்', 'சரி', 'ஆமாம்', 'ஆமா',
  'theek', 'thek', 'thik', 'accha', 'achha', 'hai', 'na', 'ho', 'gaya', 'kar', 'karo',
  'kro', 'kardo', 'do', 'dijiye', 'kijiye', 'aage', 'badhao', 'badha', 'chal', 's',
  'it', 'its', 'thats', 'okay', 'ok', 'a', 'an', 'for', 'me', 'my', 'all', 'right',
  'bilkul', 'bhai', 'yaar', 'ji', 'haan', 'sounds', 'looks', 'seems',
]);

// "don't change anything" / "change nahi karna" / "cancel mat karo" style negated commands.
const NEGATED_CHANGE_RE = new RegExp(
  [
    "\\b(?:don'?t|do\\s+not|no\\s+need\\s+to|never|not|nahi[n]?|mat)\\s+(?:change|changing|badl\\w*|badal\\w*)\\b[^,.;!?]*",
    '(?:कुछ\\s+)?(?:change|badl\\w*|badal\\w*|बदल\\w*)\\s+(?:नहीं|नही|मत|ना)\\s*(?:करो|कर|करना|karo|kro|karna)?[^,।.;!?]*',
    '(?:बदल\\w*)\\s+(?:नहीं|नही|मत|ना)[^,।.;!?]*',
    '(?:மாற்ற\\w*)\\s+(?:வேண்டாம்|இல்லை)[^,.;!?]*',
  ].join('|'), 'i',
);
export const isNegatedChange = text => NEGATED_CHANGE_RE.test(normalizeText(text));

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
  const base = s.replace(NEGATED_CHANGE_RE, ' ').replace(/\s+/g, ' ').trim();
  if (!base) return false;
  if (NEG_OR_CHANGE.test(base)) return false;
  if (isStop(base) || isAbuse(base) || hasRefusal(base) || hasPrepaid(base) || asksForPromise(base)) return false;
  if (looksLikeAddress(base) || isOffTopic(base)) return false;
  if (parseSlot(base) || parseDatePhrase(base).found) return false;
  const tokens = base.split(/[\s,.!?;:()"'\-–—]+/).filter(Boolean);
  if (!tokens.length) return false;
  let affirmative = false;
  for (const tok of tokens) {
    const simple = collapseRepeats(tok);
    if (AFFIRM.has(tok) || AFFIRM.has(simple)) { affirmative = true; continue; }
    if (CONFIRM_FILLER.has(tok) || CONFIRM_FILLER.has(simple)) continue;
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
  return tokens.length > 0 && tokens.every(t => NO_TOKENS.has(t) || NO_TOKENS.has(collapseRepeats(t)));
}

const CHANGE_RE = new RegExp(
  [
    '\\b(change|badal|badlo|badal\\s+do|change\\s+it|instead|different|another|shift|reschedule|prepone|postpone|but|par|lekin|wait|actually)\\b',
    '(बदल|बदलो|अलग|लेकिन|इंतज़ार|रुको)',
    '(மாற்று|மாற்றவும்|வேறு|ஆனால்)',
  ].join('|'), 'i',
);
export const hasChangePhrase = text => {
  const s = normalizeText(text);
  const base = s.replace(NEGATED_CHANGE_RE, ' ').replace(/\s+/g, ' ').trim();
  return CHANGE_RE.test(base);
};

// ---------- slots ----------
const SLOT_PATTERNS = [
  ['morning', /\b(morning|morn|subah|subha|subeh|savere|saveri|sawere)\b|(सुबह|सवेरे|सुभ|காலை)/giu],
  ['afternoon', /\b(afternoon|afternon|noon|dopahar|dopehar|dopher|dopahr)\b|(दोपहर|दुपहर|மதியம்|பகல்)/giu],
  ['evening', /\b(evening|eve|shaam|sham|shyaam|shyam|sandhya|sandhiya)\b|(शाम|संध्या|மாலை)/giu],
];
export function parseSlot(text) {
  const s = collapseRepeats(normalizeText(text));
  const found = [];
  for (const [slot, re] of SLOT_PATTERNS) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(s))) {
      if (!isNegated(s, m.index, m.index + m[0].length)) {
        found.push({ index: m.index, slot });
      }
      if (m.index === re.lastIndex) re.lastIndex++;
    }
  }
  if (!found.length) return null;
  found.sort((a, b) => a.index - b.index);
  const choices = [...new Set(found.map(f => f.slot))];
  return choices.length === 1 ? choices[0] : null;
}

// ---------- dates (IST) ----------
// Optional fixed clock for the date rules only. Unset in production, so the date
// helpers use the real clock. Set NOW_OVERRIDE to an ISO date or time (for example
// 2026-12-28T12:00:00+05:30) only for eval and stress. Invalid values are ignored.
export function dateClockNow() {
  const raw = process.env.NOW_OVERRIDE;
  if (raw) {
    const t = Date.parse(raw);
    if (!Number.isNaN(t)) return new Date(t);
  }
  return new Date();
}

export const istDateString = (now = dateClockNow()) =>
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

export function validateDate(dateStr, now = dateClockNow()) {
  if (!realDate(dateStr)) return { ok: false, reason: 'format' };
  const today = istDateString(now);
  if (dateStr < today || dateStr > addDays(today, 3)) return { ok: false, reason: 'range' };
  if (weekdayOf(dateStr) === 0) return { ok: false, reason: 'sunday' };
  return { ok: true };
}

export function allowedDates(now = dateClockNow()) {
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
// Patterns are matched on collapsed text, so "parsso" -> "parso" and "tomorrow" -> "tomorow".
const DAY_AFTER_RE = /\b(day\s+after\s+tomor+ow|day\s+after|parso|parson)\b|(?<![\p{L}\p{M}])(परसों|परसो|நாளை\s*மறுநாள்)(?![\p{L}\p{M}])/giu;
const TOMORROW_RE = /\b(tomor+ow|tmrw|tmr|kal)\b|(?<![\p{L}\p{M}])(कल|நாளை)(?![\p{L}\p{M}])/giu;
const TODAY_RE = /\b(today|aj)\b|(?<![\p{L}\p{M}])(आज|இன்று|இன்னைக்கு)(?![\p{L}\p{M}])/giu;
const IN_DAYS_RES = [
  /\b(?:in|after)\s+([1-7])\s+days?\b/gi,
  /\b([1-7])\s+days?\s+(?:later|from\s+now)\b/gi,
  /\b([1-7])\s+din\s+(?:bad|me|mein|later)\b/gi,
  /(?<![\p{L}\p{M}])([1-7])\s*दिन\s*(?:बाद|में)(?![\p{L}\p{M}])/giu,
];
const DATE_OF_MONTH_RES = [
  /\b([1-3]?\d)\s*(?:tarekh|tarikh|tarek|tarik)\b/gi,
  /(?<![\p{L}\p{M}])([1-3]?\d)\s*(?:तारीख|தேதி)(?![\p{L}\p{M}])/giu,
  /\b([1-3]?\d)(?:st|nd|rd|th)\s+ko\b/gi,
];
// A bare day number such as "26" in "26 evening" or "26 ko".
const BARE_DAY_RE = /(?<![\d\-/.])([1-3]?\d)(?:st|nd|rd|th)?(?![\d\-/.])/gi;
const ADDRESS_AFTER_DAY_RE = /^\s*(?:cross|street|st\b|road|lane|floor|block|sector|plot|flat|house|main|stage|phase|ward|nagar|colony|gate|park|office)\b/i;
const ADDRESS_BEFORE_DAY_RE = /\b(?:flat|house|h\.?\s*no\.?|plot|gate|sector|block|floor|room|door|shop|ward|near|number|no\.?|building|apartment|apartments|lane|street|road|cross|nagar|colony|phase|stage|main|office|park)\s*$/i;
const DAY_ONLY_FILLER_RE = /^(?:the|on|for|date|din|ko|tarikh|tarekh|please|pls|only|hi|just|about|around|is|hai|है|को|तारीख|दिन|தேதி|அன்று)+$/iu;
const DAY_CONTEXT_RE = /\b(?:ko|tarikh|tarekh|date)\b|(?:को|तारीख|दिन)|(?:தேதி|நாள்|அன்று)/iu;

const ORDINAL_PICK_WORDS = {
  first: 0, '1st': 0, pehla: 0, pehli: 0, 'पहला': 0, 'पहली': 0, 'முதல்': 0,
  second: 1, '2nd': 1, dusra: 1, doosra: 1, dusri: 1, 'दूसरा': 1, 'दूसरी': 1, 'இரண்டாவது': 1,
  third: 2, '3rd': 2, teesra: 2, tisra: 2, 'तीसरा': 2, 'तीसरी': 2, 'மூன்றாவது': 2,
  fourth: 3, '4th': 3, chautha: 3, 'चौथा': 3, 'நான்காவது': 3,
};
const ORDINAL_PICK_RE = new RegExp(
  [
    '\\b(?:the\\s+)?(first|second|third|fourth)\\s+(?:one|option|date|wala|wali)\\b',
    '\\b(?:the\\s+)?(first|second|third|fourth)\\s*$',
    '\\b(?:option|number|no\\.?|#)\\s*([1-4])\\b',
    '\\b([1-4])(?:st|nd|rd|th)\\s+(?:one|option|wala|wali)\\b',
    '(?<![\\p{L}\\p{M}])(pehla|pehli|dusra|doosra|dusri|teesra|tisra|chautha|पहला|पहली|दूसरा|दूसरी|तीसरा|तीसरी|चौथा|முதல்|இரண்டாவது|மூன்றாவது|நான்காவது)(?:\\s+(?:one|wala|wali|वाला|वाली))?(?![\\p{L}\\p{M}])',
  ].join('|'), 'iu',
);

// Pick a date by its position in the offered list ("second one", "option 2").
export function parseDatePick(text, now = dateClockNow()) {
  const s = collapseRepeats(normalizeText(text));
  const m = s.match(ORDINAL_PICK_RE);
  if (!m) return null;
  const token = (m[1] || m[2] || m[3] || '').toLowerCase();
  let index = Object.prototype.hasOwnProperty.call(ORDINAL_PICK_WORDS, token)
    ? ORDINAL_PICK_WORDS[token] : null;
  if (index === null && /^[1-4]$/.test(token)) index = Number(token) - 1;
  if (index === null) return null;
  const dates = allowedDates(now);
  const date = dates[index];
  if (!date) return null;
  return { found: true, date, ...validateDate(date, now) };
}

function isBareDayContext(s, start, end, matchedText) {
  const before = s.slice(0, start);
  const after = s.slice(end);
  if (ADDRESS_BEFORE_DAY_RE.test(before)) return false;
  if (/^\s*ko\b/i.test(after)) return true;
  if (/\d\s*(?:st|nd|rd|th)\s*$|\d\s*$/i.test(before) && ADDRESS_AFTER_DAY_RE.test(after)) return false;
  if (ADDRESS_AFTER_DAY_RE.test(after) && !parseSlot(s) && !DAY_CONTEXT_RE.test(s)) return false;
  if (parseSlot(s)) return true;
  if (DAY_CONTEXT_RE.test(s)) return true;
  // A short reply that is only the day phrase, e.g. "26", "26th", "the 26th".
  const rest = s.replace(matchedText, ' ').replace(/[\s,.!?;:'"()\-]+/g, ' ').trim();
  if (!rest) return true;
  if (DAY_ONLY_FILLER_RE.test(rest.replace(/\s+/g, ' ').trim())) return true;
  if (/^the$/i.test(rest)) return true;
  return false;
}
const MONTH_DAY_G_RE = new RegExp(MONTH_DAY_RE.source, 'giu');
const DAY_MONTH_G_RE = new RegExp(DAY_MONTH_RE.source, 'giu');
const WEEKDAY_G_RE = new RegExp(WEEKDAY_RE.source, 'giu');
const YMD_RE = /\b(20\d{2})[-/.](\d{1,2})[-/.](\d{1,2})\b/g;
const DMY_RE = /\b(\d{1,2})[-/.](\d{1,2})(?:[-/.](\d{2,4}))?\b/g;

const mkDate = (y, m, d) => `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

function dateInMonth(day, today) {
  let y = Number(today.slice(0, 4));
  let mo = Number(today.slice(5, 7));
  if (day < Number(today.slice(8, 10))) {
    mo += 1;
    if (mo > 12) { mo = 1; y += 1; }
  }
  return mkDate(y, mo, day);
}

export function parseDatePhrase(text, now = dateClockNow()) {
  const s = collapseRepeats(normalizeText(text));
  const result = dateStr => ({ found: true, date: dateStr, ...validateDate(dateStr, now) });
  const today = istDateString(now);
  const year = Number(today.slice(0, 4));
  const cands = [];

  const add = (re, make, bare = false) => {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(s))) {
      const d = make(m);
      if (d) cands.push({ start: m.index, end: m.index + m[0].length, date: d, bare });
      if (m.index === re.lastIndex) re.lastIndex++;
    }
  };

  add(YMD_RE, m => mkDate(m[1], m[2], m[3]));
  add(DMY_RE, m => {
    let y = m[3] ? Number(m[3]) : year;
    if (y < 100) y += 2000;
    const d = Number(m[1]), mo = Number(m[2]);
    if (d >= 1 && d <= 31 && mo >= 1 && mo <= 12) return mkDate(y, mo, d);
    return null;
  });
  add(MONTH_DAY_G_RE, m => mkDate(year, MONTHS[m[2].toLowerCase()], Number(m[1])));
  add(DAY_MONTH_G_RE, m => mkDate(year, MONTHS[m[1].toLowerCase()], Number(m[2])));
  add(DAY_AFTER_RE, () => addDays(today, 2));
  add(TOMORROW_RE, () => addDays(today, 1));
  add(TODAY_RE, () => today);
  for (const re of IN_DAYS_RES) add(re, m => {
    const n = Number(m[1]);
    return n >= 1 && n <= 7 ? addDays(today, n) : null;
  });
  for (const re of DATE_OF_MONTH_RES) add(re, m => {
    const day = Number(m[1]);
    return day >= 1 && day <= 31 ? dateInMonth(day, today) : null;
  });
  add(BARE_DAY_RE, m => {
    const day = Number(m[1]);
    if (day < 1 || day > 31) return null;
    if (!isBareDayContext(s, m.index, m.index + m[0].length, m[0])) return null;
    return dateInMonth(day, today);
  }, true);
  add(WEEKDAY_G_RE, m => {
    const target = WEEKDAYS[m[1].toLowerCase()];
    const delta = (target - weekdayOf(today) + 7) % 7;
    return addDays(today, delta);
  });

  // Prefer explicit date phrases over bare day numbers, then the earliest mention.
  // Longer matches at the same start win over inner words.
  const usable = cands.filter(c => !isNegated(s, c.start, c.end));
  const explicit = usable.filter(c => !c.bare);
  const pool = explicit.length ? explicit : usable;
  pool.sort((a, b) => a.start - b.start || (b.end - b.start) - (a.end - a.start));
  if (pool.length) return result(pool[0].date);
  const pick = parseDatePick(s, now);
  if (pick) return pick;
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

const PINCODE_KEYWORD_RE = /(?:pincode|pin\s*code|pin\s*no\.?|pin|पिनकोड|पिन\s*कोड|पिन|பின்கோடு|பின்\s*கோடு)\s*[:\-]?\s*(\d{4,7})/giu;
const PINCODE_BARE_RE = /(?<![\d])([1-9]\d{4,6})(?![\d])/g;
const PINCODE_WORD_RE = /\b(?:pincode|pin\s*code|pin\s*no\.?|pin)\b|(?:पिनकोड|पिन\s*कोड|पिन|பின்கோடு|பின்\s*கோடு)/giu;
const LANDMARK_RES = [
  /\blandmark\s*[:\-]?\s*([^,\n]+?)(?=\s*,|\s*(?:pincode|pin\b|पिनकोड|பின்கோடு|\b[1-9]\d{4,6}\b)|$)/i,
  /\b(?:near|opposite|opp\.?|beside|next\s+to|close\s+to)\s+([^,\n]+?)(?=\s*,|\s*(?:pincode|pin\b|पिनकोड|பின்கோடு|\b[1-9]\d{4,6}\b)|$)/i,
  /([A-Za-z][A-Za-z0-9 .&'\-]*?)\s+(?:ke\s+paas|ke\s+pas|ke\s+paas\s+mein|ke\s+samne|ke\s+saamne|ke\s+bagal)\b/i,
  /([^,\n।]+?)\s+(?:के\s+पास|के\s+पास\s+में|के\s+निकट|के\s+सामने|के\s+बगल)(?=[\s,।.]|$)/u,
  /([^,.\n]+?)\s+(?:அருகில்|அருகே|அருகாமையில்|எதிரில்)/u,
];

const FILLER_SEGMENT_RE = /^(sorry|maaf|maafi|माफ़ कीजिए|माफ कीजिए|माफ़|माफ|மன்னிக்கவும்|it|is|it\s+is|is\s+it|it's|this|hai|h|hain|correct|sahi|sahi hai|theek|thik|please|pls|sir|madam|ji|to|toh|ye|yeh|vo|wo|actually|no|na|ok|okay|yes|haan|हाँ|हां|ஆம்|சரி|है|आम|यह|वह|और|and|aur|மற்றும்|nahi|nahin|nai|mat|ho|ko|ki|ka|ke|se|me|mein|pin|pincode|code|galat|badal|badlo|change|karo|kar|kro|kardo|do|dena|dijiye|bas|sirf|yaar|bhai|namba|number|missing|wrong|incomplete|complete|full|also|plus|hi|hello|hey|thank|thanks|dhanyavad|shukriya|jagah|badle|liye)$/iu;

// Drop a leading chat clause like "ghar ka namba missing hai:" or "can you deliver it at my office?" before the address itself.
function stripAddressLead(body) {
  const m = body.match(/\b(flat|plot|house|h\.?\s*no\.?|door|building|apartment|apartments|sector|block|room|floor|shop|ward|makan)\b\s*[:\-]?\s*[A-Za-z0-9]/i);
  if (!m || m.index === 0) return body;
  const prefix = body.slice(0, m.index);
  if (/\d{4,}/.test(prefix)) return body;
  if (/(address|ghar|ghar\s+ka|pata|पता|घर|முகவரி|office|deliver|wrong|galat|missing|namba|number|incomplete|complete|full)/iu.test(prefix)) {
    return body.slice(m.index).trim();
  }
  return body;
}

export function parseAddress(text) {
  let body = String(text ?? '').trim();
  for (const re of ADDRESS_PREFIXES) body = body.replace(re, '').trim();
  body = stripAddressLead(body);

  // Collect all pincode candidates, ignore negated/old ones, and keep the latest valid mention.
  const pins = [];
  const addPins = re => {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(body))) {
      const start = m.index + (m[0].length - m[1].length);
      const end = start + m[1].length;
      if (!pins.some(p => p.start === start && p.end === end)) {
        pins.push({ start, end, value: m[1], negated: isNegated(body, start, end) });
      }
      if (m.index === re.lastIndex) re.lastIndex++;
    }
  };
  addPins(new RegExp(PINCODE_KEYWORD_RE.source, 'giu'));
  addPins(new RegExp(PINCODE_BARE_RE.source, 'g'));
  pins.sort((a, b) => a.start - b.start);
  const positivePins = pins.filter(p => !p.negated);
  const chosenPin = positivePins.length ? positivePins[positivePins.length - 1] : pins[0];
  const pincode = chosenPin ? chosenPin.value : null;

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

  // Remove landmark and all pincode spans (merge overlaps, descending order), then clean line1.
  const rawSpans = [...pins.map(p => [p.start, p.end]), landSpan].filter(Boolean).sort((a, b) => a[0] - b[0]);
  const merged = [];
  for (const [a, b] of rawSpans) {
    if (merged.length && a <= merged[merged.length - 1][1]) {
      merged[merged.length - 1][1] = Math.max(merged[merged.length - 1][1], b);
    } else merged.push([a, b]);
  }
  const spans = merged.sort((a, b) => b[0] - a[0]);
  let rest = body;
  for (const [a, b] of spans) rest = rest.slice(0, a) + ',' + rest.slice(b);

  rest = rest.replace(/^(?:it\s+is|this\s+is|it's|yeh\s+hai|ye\s+hai|यह\s+है)\s+/i, '');
  rest = rest.replace(PINCODE_WORD_RE, ' ');
  const segments = rest
    .split(/[,\n]+/)
    .map(seg => seg.trim().replace(/^[.\-:;]+|[.\-:;]+$/g, '').trim())
    .filter(Boolean)
    .filter(seg => !FILLER_SEGMENT_RE.test(seg));
  let line1 = segments.join(', ').replace(/\s+/g, ' ').replace(/[.।]+$/u, '').trim();
  if (!line1 || FILLER_SEGMENT_RE.test(line1)) line1 = null;

  return { line1, landmark, pincode };
}

// A short city-name reply while the address flow waits for the city.
const CITY_PREFIX_RE = /^\s*(?:city|sheher|shahar|district|शहर|जिला|நகரம்|மாவட்டம்)\s*(?:is|hai|है|:|-)?\s*/iu;
const CITY_SUFFIX_RE = /\s+(?:mein|me|only|please|pls|ji)\s*$/iu;
export function parseCityReply(text) {
  let s = String(text ?? '').trim().replace(CITY_PREFIX_RE, '');
  s = s.replace(/^[\s,.:;\-]+|[\s,.:;\-]+$/g, '').replace(CITY_SUFFIX_RE, '').replace(/\s+/g, ' ').trim();
  if (!s || s.length < 2 || s.length > 60) return null;
  if (!/^[\p{L}\p{M}][\p{L}\p{M}\s.'\-]*$/u.test(s)) return null;
  return s;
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
// Remove negated refusal commands ("don't cancel", "cancel mat karo") and "discount nahi chahiye".
const NEGATED_REFUSAL_RE = new RegExp(
  [
    "\\b(?:don'?t|do\\s+not|never|please\\s+don'?t|not|no\\s+need\\s+to)\\s+(?:cancel|return|reject|refuse|rto|send\\s+it\\s+back|mark\\s+return)\\b[^,.;!?]*",
    "\\b(?:cancel|return|rto|reject|refuse)\\s+(?:mat|na|nahi[n]?|not)\\s*(?:karo|kro|kar|kardo|karna|kijiye|bhejo|dena)?\\b",
    '(?:discount|refund|cashback|offer|discounts|छूट|डिस्काउंट|रिफंड|தள்ளுபடி)\\s+(?:nahi[n]?|nai|mat)\\s+chahiye\\b[^,.;!?]*',
    '(?:cancel|wapas\\s+bhej\\w*|wapas\\s+kar\\w*|वापस\\s+भेज\\w*|वापस\\s+कर\\w*|रद्द)\\s*(?:मत|ना|नहीं|न\\s+करें)[^,।.;!?]*',
    '(?:ரத்து|திருப்பி\\s*அனுப்ப\\w*)\\s*(?:வேண்டாம்|இல்லை)[^,.;!?]*',
  ].join('|'), 'gi',
);
export const hasRefusal = t => {
  const s = normalizeText(t);
  const base = s.replace(NEGATED_REFUSAL_RE, ' ').replace(/\s+/g, ' ').trim();
  return REFUSAL_RE.test(base);
};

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
