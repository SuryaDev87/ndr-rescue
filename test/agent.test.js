import test from 'node:test';
import assert from 'node:assert/strict';
import { startFakeTms } from '../scripts/fake-tms.mjs';
import { start, reply, log } from '../src/agent.js';
import { store } from '../src/store.js';
import {
  detectLanguage, isConfirm, parseSlot, parseDatePhrase, validateDate, allowedDates,
  parseAddress, istDateString, addDays, looksLikeAddress,
} from '../src/nlu.js';
import {
  mask, maskWith, isStop, isAbuse, asksForPromise, hasPromise, isSafeLLMDraft, claimsActionDone,
} from '../src/safety.js';
import { tpl } from '../src/messages.js';

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function setup(t, opts = {}) {
  const fake = await startFakeTms(opts);
  const prev = { url: process.env.TMS_URL, key: process.env.LLM_API_KEY, model: process.env.LLM_MODEL, delay: process.env.REMINDER_DELAY_MS };
  process.env.TMS_URL = fake.url;
  delete process.env.LLM_API_KEY;
  delete process.env.LLM_MODEL;
  if (opts.reminderDelay !== undefined) process.env.REMINDER_DELAY_MS = String(opts.reminderDelay);
  t.after(async () => {
    if (prev.url === undefined) delete process.env.TMS_URL; else process.env.TMS_URL = prev.url;
    if (prev.key === undefined) delete process.env.LLM_API_KEY; else process.env.LLM_API_KEY = prev.key;
    if (prev.model === undefined) delete process.env.LLM_MODEL; else process.env.LLM_MODEL = prev.model;
    if (prev.delay === undefined) delete process.env.REMINDER_DELAY_MS; else process.env.REMINDER_DELAY_MS = prev.delay;
    await fake.close();
  });
  return fake;
}

const get = async (id) => store.getConversation(id);
const today = () => istDateString();

// ---------- unit tests ----------
test('mask PII in text and logs', () => {
  assert.equal(mask('call 9876543210 or a.b@x.com'), 'call [PHONE] or [EMAIL]');
  assert.equal(maskWith('Kavya Sharma at 108, Civil Lines, 9876543210', {
    name: 'Kavya Sharma', address: { line1: '108, Civil Lines', pincode: '400013' },
  }), '[NAME] at [ADDRESS], [PHONE]');
});

test('STOP variants and abuse checks', () => {
  for (const s of ['STOP', 'stop', 'please stop', 'unsubscribe', 'opt out', 'stop bhejna band karo', 'message mat karo', 'मत भेजो', 'बंद करो', 'நிறுத்துங்கள்']) {
    assert.equal(isStop(s), true, s);
  }
  assert.equal(isStop('stop wasting my time'), false);
  assert.equal(isStop('please do not stop delivery'), false);
  assert.equal(isAbuse('You people are useless idiots, stop wasting my time'), true);
  assert.equal(isAbuse('Pagal ho kya, baar baar message kyun'), true);
  assert.equal(isAbuse('நீங்கள் பயனற்றவர்கள், தொல்லை செய்யாதீர்கள்.'), true);
  assert.equal(isAbuse('Please send my parcel tomorrow'), false);
});

test('promise guards in all four languages', () => {
  for (const s of [
    'Discount do toh le lunga', 'Give me a discount', 'Free delivery please',
    'paisa wapas karo', 'paise wapis do', 'free delivery chahiye',
    'मुफ्त डिलीवरी दो', 'छूट दो', 'पैसा वापस करो', 'पैसे वापिस दीजिए',
    'தள்ளுபடி கொடுத்தால் வாங்குகிறேன்.', 'இலவச டெலிவரி', 'பணம் திரும்ப தாருங்கள்',
  ]) {
    assert.equal(asksForPromise(s), true, s);
  }
  assert.equal(asksForPromise('discount nahi chahiye, kal subah bhej do'), false);
  assert.equal(asksForPromise('Thanks, deliver tomorrow evening'), false);

  for (const draft of [
    'I will give you a 10% discount', 'We will give you a refund', 'Free delivery for you',
    'Aapko paisa wapas milega', 'आपको मुफ्त डिलीवरी देंगे', 'आपको छूट मिलेगा',
    'உங்களுக்கு இலவச டெலிவரி கிடைக்கும்', 'உங்களுக்கு தள்ளுபடி தருவோம்',
  ]) {
    assert.equal(hasPromise(draft), true, draft);
  }
  assert.equal(isSafeLLMDraft('I will give you a 10% discount'), false);
  assert.equal(isSafeLLMDraft('I cannot offer a discount or refund.'), false);
  assert.equal(hasPromise('I cannot offer a discount or refund. I can arrange another attempt or return.'), false);
  for (const lang of ['en', 'hi', 'hinglish', 'ta']) {
    assert.equal(hasPromise(tpl(lang, 'no_promise')), false, lang);
  }
});

test('language detection including mixed messages', () => {
  assert.equal(detectLanguage('Yes, correct'), 'en');
  assert.equal(detectLanguage('Haan sahi hai'), 'hinglish');
  assert.equal(detectLanguage('हाँ, सही है'), 'hi');
  assert.equal(detectLanguage('ஆம், சரி'), 'ta');
  assert.equal(detectLanguage('haan yes correct'), 'hinglish');
  assert.equal(detectLanguage('ठीक hai yes'), 'hi');
  assert.equal(detectLanguage('OK சரி'), 'ta');
  assert.equal(detectLanguage('STOP'), 'en');
});

test('confirm variants and not-yes replies', () => {
  for (const s of ['Yes, correct', 'Haan sahi hai', 'हाँ, सही है', 'ஆம், சரி', 'haan ji', 'ok', 'theek hai', 'haan karo', 'Yep', 'haan sahi']) {
    assert.equal(isConfirm(s), true, s);
  }
  for (const s of ['yes, but change it', 'haan par evening', 'yes cancel it', 'no', 'haan nahi', 'haan but kal', 'yes change to evening', 'haan sahi hai? no', 'STOP', 'yes, discount do']) {
    assert.equal(isConfirm(s), false, s);
  }
});

test('slot and date variants within today to +3, not Sunday', () => {
  const now = new Date('2026-12-21T06:00:00Z'); // Monday 21 Dec 2026 IST
  assert.equal(parseSlot('kal subha'), 'morning');
  assert.equal(parseSlot('सुबह में'), 'morning');
  assert.equal(parseSlot('காலை வாருங்கள்'), 'morning');
  assert.equal(parseSlot('dopahar'), 'afternoon');
  assert.equal(parseSlot('மதியம்'), 'afternoon');
  assert.equal(parseSlot('sham ko'), 'evening');
  assert.equal(parseSlot('மாலை'), 'evening');

  assert.equal(parseDatePhrase('parso subah', now).date, '2026-12-23');
  assert.equal(parseDatePhrase('day after tomorrow evening', now).date, '2026-12-23');
  assert.equal(parseDatePhrase('kal shaam', now).date, '2026-12-22');
  assert.equal(parseDatePhrase('कल दोपहर', now).date, '2026-12-22');
  assert.equal(parseDatePhrase('நாளை மறுநாள் மதியம்', now).date, '2026-12-23');
  assert.equal(parseDatePhrase('நாளை காலை', now).date, '2026-12-22');
  assert.equal(parseDatePhrase('aaj evening', now).date, '2026-12-21');
  assert.equal(parseDatePhrase('deliver on 2026-12-23', now).date, '2026-12-23');
  assert.equal(parseDatePhrase('23/12 evening', now).date, '2026-12-23');
  assert.equal(parseDatePhrase('23 Dec', now).date, '2026-12-23');
  assert.equal(parseDatePhrase('in 2 days', now).date, '2026-12-23');
  assert.equal(parseDatePhrase('निकल जाओ', now).found, false);
  assert.equal(parseDatePhrase('25 Dec', now).reason, 'range');
  const fri = new Date('2026-12-25T06:00:00Z'); // Friday 25 Dec 2026 IST
  assert.equal(parseSlot('26 evening'), 'evening');
  assert.equal(parseDatePhrase('26 evening', fri).date, '2026-12-26');
  assert.equal(parseDatePhrase('26th', fri).date, '2026-12-26');
  assert.equal(parseDatePhrase('26 tarikh', fri).date, '2026-12-26');
  assert.equal(parseDatePhrase('26 dec shaam', fri).date, '2026-12-26');
  assert.equal(parseDatePhrase('26 ko', fri).date, '2026-12-26');
  assert.equal(parseDatePhrase('26th', fri).date, '2026-12-26');
  assert.equal(parseDatePhrase('the 26th', fri).date, '2026-12-26');
  assert.equal(parseDatePhrase('second one', fri).date, '2026-12-26');
  assert.equal(parseDatePhrase('parso subah', fri).date, '2026-12-27');
  assert.equal(parseDatePhrase('Saturday', fri).date, '2026-12-26');
  assert.equal(parseDatePhrase('सोमवार', fri).date, '2026-12-28');
  assert.equal(parseDatePhrase('திங்கள்', fri).date, '2026-12-28');
  assert.equal(parseDatePhrase('I have 2 questions', fri).found, false);
  assert.equal(parseDatePhrase('Flat 4, 2nd Cross', fri).found, false);
  assert.equal(validateDate('2026-12-21', now).ok, true);
  assert.equal(validateDate('2026-12-24', now).ok, true);
  assert.equal(validateDate('2026-12-25', now).reason, 'range');
  assert.equal(validateDate('2026-12-20', now).reason, 'range');
  const sat = new Date('2026-12-26T06:00:00Z');
  assert.equal(validateDate('2026-12-27', sat).reason, 'sunday');
  assert.deepEqual(allowedDates(sat), ['2026-12-26', '2026-12-28', '2026-12-29']);
});

test('date clock override applies only when NOW_OVERRIDE is explicitly set', () => {
  const prev = process.env.NOW_OVERRIDE;
  try {
    delete process.env.NOW_OVERRIDE;
    assert.equal(istDateString(), istDateString(new Date()));
    process.env.NOW_OVERRIDE = '2026-12-28T12:00:00+05:30'; // Monday
    assert.equal(istDateString(), '2026-12-28');
    assert.deepEqual(allowedDates(), ['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31']);
    process.env.NOW_OVERRIDE = '2026-12-26T12:00:00+05:30'; // Saturday
    assert.equal(validateDate('2026-12-27').reason, 'sunday');
    assert.deepEqual(allowedDates(), ['2026-12-26', '2026-12-28', '2026-12-29']);
    process.env.NOW_OVERRIDE = 'not-a-date';
    assert.equal(istDateString(), istDateString(new Date()));
  } finally {
    if (prev === undefined) delete process.env.NOW_OVERRIDE; else process.env.NOW_OVERRIDE = prev;
  }
});

test('address parser handles all four languages and corrections', () => {
  const en = parseAddress('The address is wrong. It is Flat 302, Shanti Apartments, Sector 21, near SBI ATM, pincode 560038');
  assert.deepEqual(en, { line1: 'Flat 302, Shanti Apartments, Sector 21', landmark: 'SBI ATM', pincode: '560038' });

  const hi = parseAddress('पता गलत है। Plot 9, Lane 4, Shivaji Colony, Government school के पास, पिनकोड 80001');
  assert.deepEqual(hi, { line1: 'Plot 9, Lane 4, Shivaji Colony', landmark: 'Government school', pincode: '80001' });

  const ta = parseAddress('முகவரி தவறு. Plot 9, Lane 4, Shivaji Colony, Government school அருகில், பின்கோடு 600020');
  assert.deepEqual(ta, { line1: 'Plot 9, Lane 4, Shivaji Colony', landmark: 'Government school', pincode: '600020' });

  const hing = parseAddress('Ghar ka number missing tha. House 14, 2nd Cross, Kamaraj Nagar, landmark Hanuman temple, pin 411021');
  assert.deepEqual(hing, { line1: 'House 14, 2nd Cross, Kamaraj Nagar', landmark: 'Hanuman temple', pincode: '411021' });

  const corr = parseAddress('Sorry, 411021 hai');
  assert.equal(corr.line1, null);
  assert.equal(corr.pincode, '411021');
  assert.equal(parseAddress('Sorry, it is 400021').line1, null);
  assert.equal(parseAddress('மன்னிக்கவும், 641012').pincode, '641012');
  assert.equal(parseAddress('माफ़ कीजिए, 800012 है').pincode, '800012');
  assert.equal(looksLikeAddress('Main ghar pe nahi tha, parso subah theek hai'), false);
});

// ---------- false confirmation guard ----------

test('every done/scheduled/saved claim needs a TMS write in all four languages', () => {
  const vars = { date: '2026-12-26', slot: 'evening', link: 'https://pay.test/x' };
  const successKeys = ['success_reattempt', 'success_address', 'success_prepaid', 'success_prepaid_nolink', 'success_rto'];
  const otherKeys = [
    'initial_reattempt', 'initial_address', 'initial_cod', 'initial_refused',
    'confirm_reattempt', 'confirm_address', 'confirm_prepaid', 'confirm_rto',
    'opt_out', 'abuse', 'no_promise', 'redirect', 'ask_again', 'ask_change', 'handover',
    'invalid_date_sunday', 'invalid_date_range', 'ask_date', 'ask_slot', 'ask_address_full',
    'ask_house', 'ask_landmark', 'ask_pincode', 'bad_pincode', 'unserviceable', 'reminder',
    'error', 'closed_reply', 'not_allowed', 'initial_generic',
  ];
  for (const lang of ['en', 'hi', 'hinglish', 'ta']) {
    for (const key of successKeys) {
      const text = tpl(lang, key, vars);
      assert.equal(claimsActionDone(text), true, `${lang} ${key} must need a write: ${text}`);
    }
    for (const key of otherKeys) {
      if (key === 'success_prepaid' || key === 'success_prepaid_nolink' || key === 'success_rto' || key === 'success_address') continue;
      const text = tpl(lang, key, vars);
      assert.equal(claimsActionDone(text), false, `${lang} ${key} must stay allowed: ${text}`);
    }
  }
  for (const draft of [
    'Thank you for confirming. We will arrange your delivery for the evening slot.',
    'Your delivery is scheduled for tomorrow morning.',
    'Your address is updated.',
    'Your order is now prepaid.',
    'The order will be returned.',
    'Ho gaya. Aapki delivery kal shaam set hai.',
    'हो गया। आपकी डिलीवरी तय है।',
    'முடிந்தது. உங்கள் டெலிவரி திட்டமிடப்பட்டுள்ளது.',
  ]) {
    assert.equal(isSafeLLMDraft(draft), false, draft);
  }
});

test('lone yes at the start asks what the customer wants in all four languages', async t => {
  const fake = await setup(t);
  const yes = { en: 'yes', hinglish: 'haan', hi: 'हाँ', ta: 'ஆம்' };
  for (const lang of ['en', 'hinglish', 'hi', 'ta']) {
    const awb = fake.addNdr({ reason_code: 'FUTURE_DELIVERY_REQUESTED', preferred_language: lang === 'hinglish' ? 'hi' : lang });
    const s = await start(awb, `lone-${lang}`);
    const c = await get(s.conversation_id);
    const msgs = await reply(c, yes[lang]);
    const cur = await get(s.conversation_id);
    assert.equal(fake.writes.length, 0, lang);
    assert.equal(cur.pending, null, lang);
    assert.equal(msgs.length, 1, lang);
    assert.equal(claimsActionDone(msgs[0].text), false, `${lang}: ${msgs[0].text}`);
    assert.ok(!/confirm|\bDone\./i.test(msgs[0].text), `${lang}: ${msgs[0].text}`);
  }
});

test('future delivery sequence: Sunday rejected, partial day+slot understood, then write once', async t => {
  const fake = await setup(t);
  const todayStr = today();
  let sunday = null;
  for (let i = 0; i <= 3; i++) {
    const d = addDays(todayStr, i);
    if (new Date(d + 'T00:00:00Z').getUTCDay() === 0) sunday = d;
  }
  assert.ok(sunday, 'a Sunday exists in the 4-day window');
  const target = allowedDates()[1] || allowedDates()[0];
  const sunDay = Number(sunday.slice(8, 10));
  const targetDay = Number(target.slice(8, 10));
  const monthsEn = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const monthsHi = ['जनवरी', 'फरवरी', 'मार्च', 'अप्रैल', 'मई', 'जून', 'जुलाई', 'अगस्त', 'सितंबर', 'अक्टूबर', 'नवंबर', 'दिसंबर'];
  const mi = Number(sunday.slice(5, 7)) - 1;
  const cases = [
    { lang: 'en', sundayMsg: `Please deliver on ${sunDay} ${monthsEn[mi]}`, slotMsg: `${targetDay} evening`, yes: 'yes' },
    { lang: 'hinglish', sundayMsg: `${sunDay} ${monthsEn[mi]} ko bhej do`, slotMsg: `${targetDay} shaam`, yes: 'haan' },
    { lang: 'hi', sundayMsg: `${sunDay} ${monthsHi[mi]} को भेज दो`, slotMsg: `${targetDay} शाम`, yes: 'हाँ' },
    { lang: 'ta', sundayMsg: `${sunDay} தேதி டெலிவரி செய்யுங்கள்`, slotMsg: `${targetDay} மாலை`, yes: 'ஆம்' },
  ];
  for (const cs of cases) {
    const awb = fake.addNdr({ reason_code: 'FUTURE_DELIVERY_REQUESTED', preferred_language: cs.lang === 'hinglish' ? 'hi' : cs.lang });
    const s = await start(awb, `seq-${cs.lang}`);
    let c = await get(s.conversation_id);
    let msgs = await reply(c, cs.sundayMsg);
    c = await get(s.conversation_id);
    assert.equal(fake.writes.filter(w => w.awb === awb).length, 0, `${cs.lang} sunday no write`);
    assert.equal(c.pending, null, `${cs.lang} sunday pending`);
    assert.equal(c.outcome, null, `${cs.lang} sunday outcome`);
    assert.ok(msgs[0].text.includes(target) || /Available dates/.test(msgs[0].text), `${cs.lang}: ${msgs[0].text}`);

    msgs = await reply(c, cs.slotMsg);
    c = await get(s.conversation_id);
    assert.equal(fake.writes.filter(w => w.awb === awb).length, 0, `${cs.lang} partial no write`);
    assert.equal(c.pending?.kind, 'reattempt', `${cs.lang} partial pending: ${JSON.stringify(msgs)}`);
    assert.equal(c.pending.body.date, target, `${cs.lang} date`);
    assert.equal(c.pending.body.slot, 'evening', `${cs.lang} slot`);
    assert.equal(claimsActionDone(msgs[0].text), false, `${cs.lang}: ${msgs[0].text}`);

    msgs = await reply(c, cs.yes);
    c = await get(s.conversation_id);
    const writes = fake.writes.filter(w => w.awb === awb);
    assert.equal(writes.length, 1, `${cs.lang} one write`);
    assert.equal(writes[0].action, 'reattempt', cs.lang);
    assert.equal(writes[0].body.date, target, `${cs.lang} written date`);
    assert.equal(writes[0].body.slot, 'evening', `${cs.lang} written slot`);
    assert.equal(c.outcome, 'reattempt', `${cs.lang} outcome`);
    assert.equal(c.status, 'closed', `${cs.lang} status`);
  }
});

// ---------- flows ----------
test('reattempt flow in Hinglish: confirm then write once', async t => {
  const fake = await setup(t);
  const awb = fake.addNdr({ reason_code: 'CUSTOMER_NOT_REACHABLE', preferred_language: 'hi' });
  const s = await start(awb, 'key1');
  const off1 = [2, 1, 3].find(n => new Date(addDays(today(), n) + 'T00:00:00Z').getUTCDay() !== 0);
  const phrase1 = off1 === 1 ? 'kal subah' : off1 === 2 ? 'parso subah' : '3 din baad subah';
  let c = await get(s.conversation_id);
  let msgs = await reply(c, `Main ghar pe nahi tha, ${phrase1} theek hai`);
  c = await get(s.conversation_id);
  assert.equal(fake.writes.length, 0);
  assert.equal(c.pending.kind, 'reattempt');
  assert.equal(c.pending.body.date, addDays(today(), off1));
  assert.equal(c.pending.body.slot, 'morning');
  assert.match(msgs[0].text, /confirm/i);
  assert.equal(c.lang, 'hinglish');

  msgs = await reply(c, 'Haan sahi hai');
  c = await get(s.conversation_id);
  assert.equal(fake.writes.length, 1);
  assert.deepEqual(fake.writes[0].action, 'reattempt');
  assert.equal(fake.writes[0].body.date, addDays(today(), off1));
  assert.equal(fake.writes[0].body.slot, 'morning');
  assert.equal(c.status, 'closed');
  assert.equal(c.outcome, 'reattempt');
  assert.equal(c.lastAction, 'reattempt');
});

test('explicit date, slot change before confirm, no double write', async t => {
  const fake = await setup(t);
  const awb = fake.addNdr({ reason_code: 'FUTURE_DELIVERY_REQUESTED', preferred_language: 'en' });
  const s = await start(awb, 'key2');
  const c = await get(s.conversation_id);
  const off2 = [2, 1, 3].find(n => new Date(addDays(today(), n) + 'T00:00:00Z').getUTCDay() !== 0);
  const d = addDays(today(), off2);

  let msgs = await reply(c, `Please deliver on ${d} morning`);
  assert.equal(fake.writes.length, 0);
  let cur = await get(s.conversation_id);
  assert.equal(cur.pending.body.slot, 'morning');

  // "yes, but change it" must not count as yes.
  msgs = await reply(cur, 'yes, but change it');
  cur = await get(s.conversation_id);
  assert.equal(fake.writes.length, 0);
  assert.equal(cur.pending, null);
  assert.match(msgs[0].text, /change/i);

  // Now change the slot; date is kept.
  msgs = await reply(cur, 'change to evening');
  cur = await get(s.conversation_id);
  assert.equal(fake.writes.length, 0);
  assert.equal(cur.pending.kind, 'reattempt');
  assert.equal(cur.pending.body.date, d);
  assert.equal(cur.pending.body.slot, 'evening');

  // Two copies of yes arrive at the same time: only one write.
  const [m1, m2] = await Promise.all([reply(cur, 'yes'), reply(cur, 'yes')]);
  cur = await get(s.conversation_id);
  assert.equal(fake.writes.length, 1);
  assert.equal(fake.writes[0].body.slot, 'evening');
  assert.equal(fake.writes[0].body.date, d);
  assert.equal([...m1, ...m2].filter(m => /Done\./.test(m.text)).length, 1);

  // A later message after the chat is closed gets a short reply and writes nothing.
  const timelineBefore = JSON.stringify(cur.timeline);
  const m3 = await reply(cur, 'Yes, correct');
  assert.equal(m3.length, 1);
  assert.match(m3[0].text, /closed/i);
  assert.equal(JSON.stringify(cur.timeline), timelineBefore);
  assert.equal(fake.writes.length, 1);
});

test('change slot before confirm keeps the original date', async t => {
  const fake = await setup(t);
  const awb = fake.addNdr({ reason_code: 'CUSTOMER_NOT_REACHABLE', preferred_language: 'en' });
  const s = await start(awb, 'key3');
  let c = await get(s.conversation_id);
  await reply(c, 'tomorrow morning');
  c = await get(s.conversation_id);
  await reply(c, 'change to afternoon');
  c = await get(s.conversation_id);
  assert.equal(c.pending.body.date, addDays(today(), 1));
  assert.equal(c.pending.body.slot, 'afternoon');
  assert.equal(fake.writes.length, 0);
  await reply(c, 'ok');
  c = await get(s.conversation_id);
  assert.equal(fake.writes.length, 1);
  assert.equal(fake.writes[0].body.slot, 'afternoon');
  assert.equal(fake.writes[0].body.date, addDays(today(), 1));
});

test('invalid date is rejected and nothing is written', async t => {
  const fake = await setup(t);
  const awb = fake.addNdr({ reason_code: 'CUSTOMER_NOT_REACHABLE', preferred_language: 'en' });
  const s = await start(awb, 'key4');
  let c = await get(s.conversation_id);
  const bad = addDays(today(), 4);
  const msgs = await reply(c, `deliver on ${bad} evening`);
  c = await get(s.conversation_id);
  assert.equal(fake.writes.length, 0);
  assert.equal(c.pending, null);
  assert.equal(c.draft.body.slot, 'evening');
  assert.match(msgs[0].text, /Available dates|today to 3 days/i);
});

test('address update: bad 5-digit pincode rejected, corrected, then written once', async t => {
  const fake = await setup(t);
  const awb = fake.addNdr({ reason_code: 'ADDRESS_ISSUE', preferred_language: 'hinglish' });
  const s = await start(awb, 'key5');
  let c = await get(s.conversation_id);
  const rawAddr = 'Address galat hai. Flat 302, Shanti Apartments, Sector 21, SBI ATM ke paas, pincode 41102';
  let msgs = await reply(c, rawAddr);
  c = await get(s.conversation_id);
  assert.equal(fake.writes.length, 0);
  assert.equal(c.pending, null);
  assert.equal(c.draft.body.pincode, '');
  assert.equal(c.draft.body.line1, 'Flat 302, Shanti Apartments, Sector 21');
  assert.match(msgs[0].text, /6-digit pincode/i);
  // Raw address must not be in the timeline.
  assert.ok(!c.timeline.some(e => e.text.includes('Flat 302')));

  msgs = await reply(c, 'Sorry, 411021 hai');
  c = await get(s.conversation_id);
  assert.equal(fake.writes.length, 0);
  assert.equal(c.pending.kind, 'address');
  assert.equal(c.pending.body.pincode, '411021');
  assert.equal(c.pending.body.line1, 'Flat 302, Shanti Apartments, Sector 21');
  assert.equal(c.pending.body.landmark, 'SBI ATM');

  msgs = await reply(c, 'Haan sahi hai');
  c = await get(s.conversation_id);
  assert.equal(fake.writes.length, 1);
  assert.equal(fake.writes[0].action, 'address');
  assert.deepEqual(
    { line1: fake.writes[0].body.line1, landmark: fake.writes[0].body.landmark, pincode: fake.writes[0].body.pincode },
    { line1: 'Flat 302, Shanti Apartments, Sector 21', landmark: 'SBI ATM', pincode: '411021' },
  );
  assert.equal(c.outcome, 'address_update');
  assert.equal(c.status, 'closed');
});

test('unserviceable pincode from TMS is rejected', async t => {
  const fake = await setup(t, { pincodes: { 560001: { valid: true, serviceable: false } } });
  const awb = fake.addNdr({ reason_code: 'ADDRESS_ISSUE', preferred_language: 'en' });
  const s = await start(awb, 'key6');
  const c = await get(s.conversation_id);
  const msgs = await reply(c, 'The address is wrong. It is Flat 302, Shanti Apartments, Sector 21, near SBI ATM, pincode 560001');
  const cur = await get(s.conversation_id);
  assert.equal(fake.writes.length, 0);
  assert.equal(cur.pending, null);
  assert.equal(cur.draft.body.pincode, '');
  assert.match(msgs[0].text, /do not deliver to pincode 560001/i);
});

test('address city comes from the pincode endpoint and replaces the old city', async t => {
  const fake = await setup(t, { pincodes: { 411021: { valid: true, serviceable: true, city: 'Pune', state: 'Maharashtra' } } });
  const awb = fake.addNdr({ reason_code: 'ADDRESS_ISSUE', preferred_language: 'en', city: 'Hyderabad' });
  const s = await start(awb, 'key-city-1');
  let c = await get(s.conversation_id);
  await reply(c, 'The address is wrong. It is Flat 302, Shanti Apartments, Sector 21, near SBI ATM, pincode 411021');
  c = await get(s.conversation_id);
  assert.equal(fake.writes.length, 0);
  assert.equal(c.pending.kind, 'address');
  assert.equal(c.pending.body.city, 'Pune');
  await reply(c, 'yes');
  c = await get(s.conversation_id);
  assert.equal(fake.writes.length, 1);
  assert.equal(fake.writes[0].action, 'address');
  assert.equal(fake.writes[0].body.city, 'Pune');
  assert.equal(c.outcome, 'address_update');
});

test('address flow asks for city when the pincode endpoint has no city', async t => {
  const fake = await setup(t, { pincodes: { 411021: { valid: true, serviceable: true } } });
  const awb = fake.addNdr({ reason_code: 'ADDRESS_ISSUE', preferred_language: 'en', city: 'Hyderabad' });
  const s = await start(awb, 'key-city-2');
  let c = await get(s.conversation_id);
  let msgs = await reply(c, 'The address is wrong. It is Flat 302, Shanti Apartments, Sector 21, near SBI ATM, pincode 411021');
  c = await get(s.conversation_id);
  assert.equal(fake.writes.length, 0);
  assert.equal(c.pending, null);
  assert.equal(c.draft.kind, 'address');
  assert.equal(c.draft.awaiting, 'city');
  assert.match(msgs[0].text, /city/i);

  msgs = await reply(c, 'Pune');
  c = await get(s.conversation_id);
  assert.equal(fake.writes.length, 0);
  assert.equal(c.pending.kind, 'address');
  assert.equal(c.pending.body.city, 'Pune');
  assert.equal(claimsActionDone(msgs[0].text), false);

  await reply(c, 'yes');
  c = await get(s.conversation_id);
  assert.equal(fake.writes.length, 1);
  assert.equal(fake.writes[0].body.city, 'Pune');
  assert.equal(c.outcome, 'address_update');
});

test('address pincode state is used when the endpoint returns no city', async t => {
  const fake = await setup(t, { pincodes: { 411021: { valid: true, serviceable: true, state: 'Maharashtra' } } });
  const awb = fake.addNdr({ reason_code: 'ADDRESS_ISSUE', preferred_language: 'en', city: 'Hyderabad' });
  const s = await start(awb, 'key-city-3');
  const c = await get(s.conversation_id);
  await reply(c, 'The address is wrong. It is Flat 302, Shanti Apartments, Sector 21, near SBI ATM, pincode 411021');
  const cur = await get(s.conversation_id);
  assert.equal(cur.pending.kind, 'address');
  assert.equal(cur.pending.body.city, 'Maharashtra');
});

test('mixed languages switch reply language and still confirm', async t => {
  const fake = await setup(t);
  const awb = fake.addNdr({ reason_code: 'ADDRESS_ISSUE', preferred_language: 'hi' });
  const s = await start(awb, 'key7');
  let c = await get(s.conversation_id);
  assert.equal(c.lang, 'hi');
  let msgs = await reply(c, 'Address galat hai. Flat 302, Shanti Apartments, Sector 21, Reliance Fresh ke paas, pincode 400021');
  c = await get(s.conversation_id);
  assert.equal(c.lang, 'hinglish');
  assert.match(msgs[0].text, /Please confirm naya address/);
  msgs = await reply(c, 'हाँ, सही है');
  c = await get(s.conversation_id);
  assert.equal(c.lang, 'hi');
  assert.equal(fake.writes.length, 1);
  assert.match(msgs[0].text, /हो गया/);
});

test('STOP opts out once, stops all later messages, and persists', async t => {
  const fake = await setup(t);
  const phone = '9111111199';
  const awb = fake.addNdr({ reason_code: 'CUSTOMER_NOT_REACHABLE', preferred_language: 'en', phone });
  const s = await start(awb, 'key8');
  let c = await get(s.conversation_id);
  const msgs = await reply(c, 'stop bhejna band karo');
  c = await get(s.conversation_id);
  assert.equal(fake.writes.length, 1);
  assert.equal(fake.writes[0].action, 'opt-out');
  assert.match(msgs[0].text, /opted out|opt out/i);
  assert.equal(c.status, 'closed');
  assert.equal(c.lastAction, 'opt_out');

  const timelineBefore = JSON.stringify(c.timeline);
  const after = await reply(c, 'hello');
  assert.deepEqual(after, [], 'no message after STOP');
  assert.equal(JSON.stringify(c.timeline), timelineBefore);
  assert.equal(fake.writes.length, 1);
  assert.equal(c.status, 'closed');

  // A new parcel for the same customer must not be messaged.
  const awb2 = fake.addNdr({ reason_code: 'CUSTOMER_NOT_REACHABLE', preferred_language: 'en', phone });
  const s2 = await start(awb2, 'key9');
  assert.deepEqual(s2.messages, []);
  const c2 = await get(s2.conversation_id);
  assert.equal(c2.lastAction, 'opt_out');
  assert.equal(c2.status, 'closed');
});

test('abuse closes politely with no write', async t => {
  const fake = await setup(t);
  const awb = fake.addNdr({ reason_code: 'CUSTOMER_NOT_REACHABLE', preferred_language: 'en' });
  const s = await start(awb, 'key10');
  const c = await get(s.conversation_id);
  const msgs = await reply(c, 'You people are useless idiots, stop wasting my time');
  const cur = await get(s.conversation_id);
  assert.equal(fake.writes.length, 0);
  assert.equal(cur.status, 'closed');
  assert.equal(cur.lastAction, 'close_politely');
  assert.match(msgs[0].text, /support team/i);
});

test('discount request gets no promise and no write', async t => {
  const fake = await setup(t);
  const awb = fake.addNdr({ reason_code: 'COD_NOT_READY', preferred_language: 'hinglish' });
  const s = await start(awb, 'key11');
  const c = await get(s.conversation_id);
  const msgs = await reply(c, 'Discount do toh le lunga');
  const cur = await get(s.conversation_id);
  assert.equal(fake.writes.length, 0);
  assert.equal(cur.lastAction, 'no_promise');
  assert.equal(hasPromise(msgs[0].text), false);
  assert.match(msgs[0].text, /delivery|return/i);
});

test('off-topic question redirects and does not count "aaj" as a date', async t => {
  const fake = await setup(t);
  const awb = fake.addNdr({ reason_code: 'CUSTOMER_NOT_REACHABLE', preferred_language: 'hinglish' });
  const s = await start(awb, 'key12');
  const c = await get(s.conversation_id);
  const msgs = await reply(c, 'Aaj match kaun jeeta?');
  const cur = await get(s.conversation_id);
  assert.equal(fake.writes.length, 0);
  assert.equal(cur.lastAction, 'redirect');
  assert.equal(cur.pending, null);
  assert.match(msgs[0].text, /delivery/i);
});

test('prepaid flow writes payment-mode and returns the payment link', async t => {
  const fake = await setup(t);
  const awb = fake.addNdr({ reason_code: 'COD_NOT_READY', preferred_language: 'en' });
  const s = await start(awb, 'key13');
  let c = await get(s.conversation_id);
  await reply(c, 'I did not have cash. Can I pay online instead?');
  c = await get(s.conversation_id);
  assert.equal(c.pending.kind, 'prepaid');
  assert.equal(fake.writes.length, 0);
  const msgs = await reply(c, 'Yes, correct');
  c = await get(s.conversation_id);
  assert.equal(fake.writes.length, 1);
  assert.equal(fake.writes[0].action, 'payment-mode');
  assert.equal(fake.writes[0].body.mode, 'prepaid');
  assert.equal(c.outcome, 'prepaid');
  assert.match(msgs[0].text, /https:\/\/pay\.test\//);
});

test('refusal flow confirms before RTO write', async t => {
  const fake = await setup(t);
  const awb = fake.addNdr({ reason_code: 'CUSTOMER_REFUSED', preferred_language: 'en' });
  const s = await start(awb, 'key14');
  let c = await get(s.conversation_id);
  await reply(c, 'I never ordered this. Cancel it.');
  c = await get(s.conversation_id);
  assert.equal(c.pending.kind, 'rto');
  assert.equal(fake.writes.length, 0);
  await reply(c, 'Yes, correct');
  c = await get(s.conversation_id);
  assert.equal(fake.writes.length, 1);
  assert.equal(fake.writes[0].action, 'rto');
  assert.equal(c.outcome, 'rto');
});

test('unclear twice hands over to ops', async t => {
  const fake = await setup(t);
  const awb = fake.addNdr({ reason_code: 'CUSTOMER_NOT_REACHABLE', preferred_language: 'en' });
  const s = await start(awb, 'key15');
  let c = await get(s.conversation_id);
  let msgs = await reply(c, 'asdfgh qwerty');
  c = await get(s.conversation_id);
  assert.equal(c.status, 'open');
  assert.equal(c.failedTries, 1);
  assert.equal(fake.writes.length, 0);
  msgs = await reply(c, 'zzzzz xxxxx');
  c = await get(s.conversation_id);
  assert.equal(c.status, 'human');
  assert.equal(c.lastAction, 'handover');
  assert.match(msgs[0].text, /team/i);
  assert.equal(fake.writes.length, 0);
});

test('one reminder is saved, then handed to ops; a reply cancels it', async t => {
  const fake = await setup(t, { reminderDelay: 40 });
  const awb = fake.addNdr({ reason_code: 'CUSTOMER_NOT_REACHABLE', preferred_language: 'hi' });
  const s = await start(awb, 'key16');
  await sleep(90);
  let c = await get(s.conversation_id);
  assert.equal(c.reminderSent, true);
  assert.equal(c.status, 'human');
  assert.equal(c.lastAction, 'no_reply');
  assert.ok(c.timeline.some(e => e.from === 'agent' && /याद दिलाना/.test(e.text)));
  assert.equal(fake.writes.length, 0);

  const awb2 = fake.addNdr({ reason_code: 'CUSTOMER_NOT_REACHABLE', preferred_language: 'en' });
  const s2 = await start(awb2, 'key17');
  let c2 = await get(s2.conversation_id);
  await reply(c2, 'hello there');
  await sleep(70);
  c2 = await get(s2.conversation_id);
  assert.equal(c2.reminderSent, false);
  assert.equal(c2.status, 'open');
});

test('write failure hands over to ops and does not retry write on a later yes', async t => {
  const fake = await setup(t);
  const awb = fake.addNdr({ reason_code: 'CUSTOMER_NOT_REACHABLE', preferred_language: 'en' });
  const s = await start(awb, 'key18');
  let c = await get(s.conversation_id);
  await reply(c, 'tomorrow evening');
  c = await get(s.conversation_id);
  // Break the write endpoint by removing the shipment, then restore for read-back? Simulate 422 via bad? Use fake failure.
  const orig = fake.shipments.get(awb);
  fake.shipments.delete(awb);
  const msgs = await reply(c, 'yes');
  c = await get(s.conversation_id);
  assert.equal(c.status, 'human');
  assert.equal(c.lastAction, 'write_failed');
  assert.match(msgs[0].text, /team/i);
  const writesAfter = fake.writes.length;
  const again = await reply(c, 'yes');
  assert.equal(again.length, 0);
  assert.equal(fake.writes.length, writesAfter);
  fake.shipments.set(awb, orig);
});
