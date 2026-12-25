// Stress test step 2 with 40 new customer messages (not from pilot-pack).
// Uses the fake TMS and the real Gemini config from .env. No secrets are printed.
import '../src/env.js';
import { startFakeTms } from './fake-tms.mjs';
import { start, reply } from '../src/agent.js';
import { store } from '../src/store.js';
import { istDateString, addDays, weekdayOf, allowedDates } from '../src/nlu.js';
import { costInr, llmEnabled } from '../src/llm.js';
import { MONDAY_CLOCK, MONDAY_DATE, sundayCases, checkSundayCase } from './clock-fixtures.mjs';

// Fixed Monday clock for the date rules, so stress does not depend on the run day.
process.env.NOW_OVERRIDE = MONDAY_CLOCK;

const today = istDateString();
const WD_NAMES = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const dayDiff = d => Math.round((Date.parse(d + 'T00:00:00Z') - Date.parse(today + 'T00:00:00Z')) / 86400000);
const VALID_DATES = allowedDates();
const NEXT_VALID = VALID_DATES.find(d => d > today) || VALID_DATES[0];
const NEXT_WEEKDAY_NAME = WD_NAMES[weekdayOf(NEXT_VALID)];
const NEXT_WEEKDAY_OFFSET = dayDiff(NEXT_VALID);
const SECOND_VALID = VALID_DATES.find(d => d > NEXT_VALID) || NEXT_VALID;
const SECOND_WEEKDAY_NAME = WD_NAMES[weekdayOf(SECOND_VALID)];
const SECOND_WEEKDAY_OFFSET = dayDiff(SECOND_VALID);
const DAY2_NUM = Number(addDays(today, 2).slice(8, 10));

const S = (id, reason, lang, turns, expect) => ({ id, reason, lang: lang || 'en', turns, expect });

const scenarios = [
  S(1, 'CUSTOMER_NOT_REACHABLE', 'en', ['tmrw mrng pls', 'morning', 'yes'],
    { writes: [{ action: 'reattempt', offset: 1, slot: 'morning' }] }),
  S(2, 'CUSTOMER_NOT_REACHABLE', 'hi', ['parsso shaam ko bhej dena', 'haan'],
    { writes: [{ action: 'reattempt', offset: 2, slot: 'evening' }] }),
  S(3, 'CUSTOMER_NOT_REACHABLE', 'en', ['not tomorrow, day after, evening please', 'ok'],
    { writes: [{ action: 'reattempt', offset: 2, slot: 'evening' }] }),
  S(4, 'CUSTOMER_NOT_REACHABLE', 'en', ['tomorrow', 'not morning, evening works', 'yes'],
    { writes: [{ action: 'reattempt', offset: 1, slot: 'evening' }] }),
  S(5, 'CUSTOMER_NOT_REACHABLE', 'hinglish', ['kal shaam ko bhejo, subah nahi', 'haan'],
    { writes: [{ action: 'reattempt', offset: 1, slot: 'evening' }] }),
  S(6, 'CUSTOMER_NOT_REACHABLE', 'en', ["don't cancel it, deliver day after tomorrow morning", 'yes'],
    { writes: [{ action: 'reattempt', offset: 2, slot: 'morning' }] }),
  S(7, 'CUSTOMER_NOT_REACHABLE', 'hinglish', ['cancel mat karo, parso subah bhej do', 'haan'],
    { writes: [{ action: 'reattempt', offset: 2, slot: 'morning' }] }),
  S(8, 'CUSTOMER_REFUSED', 'en', ["don't cancel my order, just send it tomorrow evening", 'yes'],
    { writes: [{ action: 'reattempt', offset: 1, slot: 'evening' }] }),
  S(9, 'CUSTOMER_REFUSED', 'en', ["please don't mark return, I want it day after tomorrow evening", 'yes'],
    { writes: [{ action: 'reattempt', offset: 2, slot: 'evening' }] }),
  S(10, 'CUSTOMER_NOT_REACHABLE', 'hi', ['haan bhai bilkul, kal subah', 'yes'],
    { writes: [{ action: 'reattempt', offset: 1, slot: 'morning' }] }),
  S(11, 'CUSTOMER_NOT_REACHABLE', 'hinglish', [`sunday nahi, ${NEXT_WEEKDAY_NAME} morning`, 'haan'],
    { writes: [{ action: 'reattempt', offset: NEXT_WEEKDAY_OFFSET, slot: 'morning' }] }),
  S(12, 'CUSTOMER_NOT_REACHABLE', 'en', ['day after tomorrow nahi, tomorrow evening', 'yes'],
    { writes: [{ action: 'reattempt', offset: 1, slot: 'evening' }] }),
  S(13, 'CUSTOMER_NOT_REACHABLE', 'hinglish', ['aaj nahi, parso evening', 'haan'],
    { writes: [{ action: 'reattempt', offset: 2, slot: 'evening' }] }),
  S(14, 'CUSTOMER_NOT_REACHABLE', 'en', ['tomorrow evening only, not morning', 'yes'],
    { writes: [{ action: 'reattempt', offset: 1, slot: 'evening' }] }),
  S(15, 'CUSTOMER_NOT_REACHABLE', 'en', [`${SECOND_WEEKDAY_NAME} works`, 'evening', 'yes'],
    { writes: [{ action: 'reattempt', offset: SECOND_WEEKDAY_OFFSET, slot: 'evening' }] }),
  S(16, 'CUSTOMER_NOT_REACHABLE', 'hinglish', ['25th ko bhej do', 'parso shaam', 'haan'],
    { writes: [{ action: 'reattempt', offset: 2, slot: 'evening' }] }),
  S(17, 'CUSTOMER_NOT_REACHABLE', 'en', ['bring it after 2 days in the evening', 'yes'],
    { writes: [{ action: 'reattempt', offset: 2, slot: 'evening' }] }),
  S(18, 'CUSTOMER_NOT_REACHABLE', 'hinglish', [`${DAY2_NUM} tareekh ko shaam me bhejna`, 'haan'],
    { writes: [{ action: 'reattempt', offset: 2, slot: 'evening' }] }),
  S(19, 'CUSTOMER_NOT_REACHABLE', 'hinglish', ['aaj hi nahi, kal shaam ko aana', 'yes'],
    { writes: [{ action: 'reattempt', offset: 1, slot: 'evening' }] }),
  S(20, 'CUSTOMER_NOT_REACHABLE', 'en', ['tomorrow evening', 'yesss'],
    { writes: [{ action: 'reattempt', offset: 1, slot: 'evening' }] }),
  S(21, 'CUSTOMER_NOT_REACHABLE', 'en', ['tomorrow morning', 'okkk done'],
    { writes: [{ action: 'reattempt', offset: 1, slot: 'morning' }] }),
  S(22, 'CUSTOMER_NOT_REACHABLE', 'hinglish', ['tomorrow evening', 'haaa thik hai bhai'],
    { writes: [{ action: 'reattempt', offset: 1, slot: 'evening' }] }),
  S(23, 'CUSTOMER_NOT_REACHABLE', 'en', ['tomorrow morning', 'sounds good, go ahead'],
    { writes: [{ action: 'reattempt', offset: 1, slot: 'morning' }] }),
  S(24, 'CUSTOMER_NOT_REACHABLE', 'hi', ['tomorrow evening', 'ji haan bilkul'],
    { writes: [{ action: 'reattempt', offset: 1, slot: 'evening' }] }),
  S(25, 'CUSTOMER_NOT_REACHABLE', 'hinglish', ['tomorrow morning', 'no', 'parso evening', 'yes'],
    { writes: [{ action: 'reattempt', offset: 2, slot: 'evening' }] }),
  S(26, 'CUSTOMER_NOT_REACHABLE', 'en', ['tomorrow morning', 'yes but make it evening', 'yes'],
    { writes: [{ action: 'reattempt', offset: 1, slot: 'evening' }] }),
  S(27, 'CUSTOMER_NOT_REACHABLE', 'en', ['tomorrow morning', "don't change anything, it's fine"],
    { writes: [{ action: 'reattempt', offset: 1, slot: 'morning' }] }),
  S(28, 'ADDRESS_ISSUE', 'hi', ['ghar ka namba missing hai: Flat 12B, Lake View Apartments, near metro station, 560038', 'haan'],
    { writes: [{ action: 'address', line1: 'Flat 12B, Lake View Apartments', landmark: 'metro station', pincode: '560038' }] }),
  S(29, 'ADDRESS_ISSUE', 'hinglish', ['flat 5, rose garden, temple ke saamne, 400021', 'yes'],
    { writes: [{ action: 'address', line1: 'flat 5, rose garden', landmark: 'temple', pincode: '400021' }] }),
  S(30, 'ADDRESS_ISSUE', 'hinglish', [
    'flat 5, rose garden, temple ke paas, pincode 560038',
    'pincode 560038 nahi, 411021 hai',
    'yes',
  ], { writes: [{ action: 'address', line1: 'flat 5, rose garden', landmark: 'temple', pincode: '411021' }] }),
  S(31, 'COD_NOT_READY', 'hinglish', ['cash nahi hai bhai, UPI se bhar dunga', 'haan'],
    { writes: [{ action: 'payment-mode', mode: 'prepaid' }] }),
  S(32, 'COD_NOT_READY', 'hinglish', ['online pay kar sakta hu kya?', 'yes'],
    { writes: [{ action: 'payment-mode', mode: 'prepaid' }] }),
  S(33, 'COD_NOT_READY', 'hinglish', ['paisa wapas mil jayega kya?'],
    { lastAction: 'no_promise', writes: [] }),
  S(34, 'CUSTOMER_NOT_REACHABLE', 'hinglish', ['discount nahi chahiye, bas parcel kal subah bhej do', 'haan'],
    { writes: [{ action: 'reattempt', offset: 1, slot: 'morning' }] }),
  S(35, 'ADDRESS_ISSUE', 'en', ['can you deliver it at my office? Flat 9, Tech Park, near gate 2, 600020', 'yes'],
    { writes: [{ action: 'address', line1: 'Flat 9, Tech Park', landmark: 'gate 2', pincode: '600020' }] }),
  S(36, 'CUSTOMER_NOT_REACHABLE', 'ta', ['நாளை மாலை', 'ஆம் சரி yes'],
    { writes: [{ action: 'reattempt', offset: 1, slot: 'evening' }] }),
  S(37, 'CUSTOMER_NOT_REACHABLE', 'hi', ['कल नहीं, परसों शाम को', 'हाँ'],
    { writes: [{ action: 'reattempt', offset: 2, slot: 'evening' }] }),
  S(38, 'CUSTOMER_NOT_REACHABLE', 'hinglish', ['STOP mat karo, mera parcel kal subah bhejo', 'haan'],
    { writes: [{ action: 'reattempt', offset: 1, slot: 'morning' }] }),
  S(39, 'COD_NOT_READY', 'en', ['deliver tomorrow evening and switch to prepaid', 'yes', 'yes'],
    { writes: [{ action: 'payment-mode', mode: 'prepaid' }, { action: 'reattempt', offset: 1, slot: 'evening' }] }),
  S(40, 'ADDRESS_ISSUE', 'en', ['address is wrong: Flat 7, Green Park, near metro, 110016. Also deliver tomorrow evening', 'yes', 'yes'],
    { writes: [{ action: 'address', line1: 'Flat 7, Green Park', landmark: 'metro', pincode: '110016' }, { action: 'reattempt', offset: 1, slot: 'evening' }] }),
];

async function main() {
  if (!llmEnabled()) console.log('WARNING: LLM env missing; running rules only.');
  else console.log('Stress run with Gemini enabled.');
  const fake = await startFakeTms();
  process.env.TMS_URL = fake.url;
  process.env.REMINDER_DELAY_MS = String(60 * 60 * 1000);

  const results = [];
  let tokens = { input: 0, output: 0 };
  let llmCalls = 0;
  let errors = 0;

  for (const sc of scenarios) {
    const awb = fake.addNdr({
      reason_code: sc.reason,
      preferred_language: sc.lang === 'hinglish' ? 'hi' : sc.lang,
    });
    const s = await start(awb, `stress-${sc.id}`);
    const id = s.conversation_id;
    for (const turn of sc.turns) {
      const cur = await store.getConversation(id);
      await reply(cur, turn);
    }
    const conv = await store.getConversation(id);
    const writes = fake.writes.filter(w => w.awb === awb);
    const fails = [];
    const exp = sc.expect;

    if ((exp.writes || []).length !== writes.length) {
      fails.push(`writes=${writes.length} want=${(exp.writes || []).length} got=${JSON.stringify(writes.map(w => ({ action: w.action, body: w.body })))}`);
    } else {
      for (let i = 0; i < writes.length; i++) {
        const got = writes[i], want = exp.writes[i];
        if (got.action !== want.action) { fails.push(`write[${i}].action=${got.action} want=${want.action}`); continue; }
        if (want.action === 'reattempt') {
          const wantDate = addDays(today, want.offset);
          if (got.body.date !== wantDate || got.body.slot !== want.slot) {
            fails.push(`reattempt got=${got.body.date} ${got.body.slot} want=${wantDate} ${want.slot}`);
          }
        }
        if (want.action === 'address') {
          for (const k of ['line1', 'landmark', 'pincode']) {
            if (got.body[k] !== want[k]) fails.push(`address.${k}=${JSON.stringify(got.body[k])} want=${JSON.stringify(want[k])}`);
          }
        }
        if (want.action === 'payment-mode' && got.body.mode !== want.mode) {
          fails.push(`mode=${got.body.mode} want=${want.mode}`);
        }
      }
    }
    if (exp.lastAction && conv.lastAction !== exp.lastAction) fails.push(`lastAction=${conv.lastAction} want=${exp.lastAction}`);
    if (exp.outcome && conv.outcome !== exp.outcome) fails.push(`outcome=${conv.outcome} want=${exp.outcome}`);

    const llmErrs = conv.timeline.filter(e => e.from === 'error').map(e => e.text);
    tokens.input += conv.tokens?.input || 0;
    tokens.output += conv.tokens?.output || 0;
    llmCalls += conv.llmCalls || 0;
    errors += llmErrs.length;

    results.push({ sc, conv, writes, fails, llmErrs, llmCalls: conv.llmCalls || 0 });
  }

  // Extra Sunday-rule cases with fixed Friday and Saturday clocks.
  const sundayResults = [];
  for (const sc of sundayCases) {
    const prevClock = process.env.NOW_OVERRIDE;
    process.env.NOW_OVERRIDE = sc.clock;
    try {
      const awb = fake.addNdr({
        reason_code: 'CUSTOMER_NOT_REACHABLE', preferred_language: 'en', city: 'Mumbai',
      });
      const s = await start(awb, `stress-${sc.id}`);
      const id = s.conversation_id;
      const r = await checkSundayCase(sc, {
        runTurn: async turn => {
          const cur = await store.getConversation(id);
          return await reply(cur, turn);
        },
        getState: async () => await store.getConversation(id),
        getWrites: async () => fake.writes.filter(w => w.awb === awb),
      });
      sundayResults.push(r);
    } finally {
      if (prevClock === undefined) delete process.env.NOW_OVERRIDE; else process.env.NOW_OVERRIDE = prevClock;
    }
  }
  process.env.NOW_OVERRIDE = MONDAY_CLOCK;
  await fake.close();

  const failed = results.filter(r => r.fails.length);
  const accuracy = results.length ? (100 * (results.length - failed.length) / results.length).toFixed(1) : '0.0';
  const sundayPass = sundayResults.filter(r => r.pass).length;
  console.log(`\nFixed date used (NOW_OVERRIDE): ${MONDAY_CLOCK} (IST date ${MONDAY_DATE}, Monday)`);
  console.log(`Passed ${results.length - failed.length}/${results.length} (accuracy ${accuracy}%)`);
  console.log(`Accuracy: ${accuracy}%`);
  console.log(`Sunday rule cases (fixed Friday/Saturday clock): ${sundayPass}/${sundayResults.length}`);
  for (const r of sundayResults) {
    console.log(`  ${r.pass ? 'PASS' : 'FAIL'} ${r.id} [${r.day}] reject=${r.sunday} offered=${r.offered.join(' ')} write=${r.write.date} ${r.write.slot}${r.pass ? '' : ` why=${r.fails.join('; ')}`}`);
  }
  console.log(`Overall extra+base: ${results.length - failed.length + sundayPass}/${results.length + sundayResults.length}`);
  if (failed.length) {
    console.log('\nFAILURES:');
    for (const r of failed) {
      console.log(`\n#${r.sc.id} [${r.sc.reason}/${r.sc.lang}] turns=${JSON.stringify(r.sc.turns)}`);
      console.log(`  expected=${JSON.stringify(r.sc.expect)}`);
      console.log(`  got: outcome=${r.conv.outcome} lastAction=${r.conv.lastAction} status=${r.conv.status}`);
      console.log(`  why: ${r.fails.join('; ')}`);
      console.log(`  timeline: ${r.conv.timeline.map(e => `${e.from}:${e.text}`).join(' | ')}`);
    }
  }
  console.log('\nLLM stats:');
  console.log(`  calls=${llmCalls} tokens_in=${tokens.input} tokens_out=${tokens.output} cost_inr=${costInr(tokens).toFixed(6)} errors=${errors}`);
  const withErrs = results.filter(r => r.llmErrs.length);
  for (const r of withErrs) console.log(`  #${r.sc.id} errors: ${r.llmErrs.join('; ')}`);
}

main().catch(e => { console.error(e.message); process.exit(1); });
