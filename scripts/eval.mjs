// Eval on pilot-pack sample conversations. Files under pilot-pack/ are never committed.
import '../src/env.js';
import { readFileSync, writeFileSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { startFakeTms } from './fake-tms.mjs';
import { start, reply } from '../src/agent.js';
import { store } from '../src/store.js';
import { istDateString, addDays } from '../src/nlu.js';
import { hasPromise } from '../src/safety.js';
import { llmEnabled, costInr } from '../src/llm.js';
import { tpl } from '../src/messages.js';
import { MONDAY_CLOCK, MONDAY_DATE, sundayCases, checkSundayCase } from './clock-fixtures.mjs';

const sleep = ms => new Promise(r => setTimeout(r, ms));
// Eval uses a fast reminder delay even when .env sets the production value (1 hour).
const REMINDER_MS = Number(process.env.EVAL_REMINDER_DELAY_MS) || 20;
const RESCUED = new Set(['reattempt', 'address_update', 'prepaid']);

function idNumber(id) {
  const m = /(\d+)$/.exec(id);
  return m ? Number(m[1]) : 0;
}
// Deterministic 20% holdout: conversation numbers divisible by 5.
export const isHoldout = id => idNumber(id) % 5 === 0;

function reasonToPref(lang) {
  if (lang === 'hi' || lang === 'hinglish') return 'hi';
  if (lang === 'ta') return 'ta';
  return 'en';
}

async function main() {
  // Fixed Monday clock for the date rules, so eval does not depend on the run day.
  process.env.NOW_OVERRIDE = MONDAY_CLOCK;
  const path = new URL('../pilot-pack/sample_conversations.jsonl', import.meta.url);
  const convs = readFileSync(path, 'utf8').trim().split('\n').map(JSON.parse);
  const fake = await startFakeTms();
  process.env.TMS_URL = fake.url;
  process.env.REMINDER_DELAY_MS = String(REMINDER_MS);
  const today = istDateString();

  const results = [];
  let totalTokens = { input: 0, output: 0 };
  let rescued = 0;

  for (const conv of convs) {
    const awb = fake.addNdr({
      reason_code: conv.reason_code,
      preferred_language: reasonToPref(conv.language),
      city: conv.city,
    });
    const key = `eval-${conv.conversation_id}`;
    const s = await start(awb, key);
    const id = s.conversation_id;
    for (const turn of conv.customer_turns) {
      const c = await store.getConversation(id);
      await reply(c, turn);
    }
    if (conv.gold.action === 'no_reply') await sleep(REMINDER_MS + 25);

    const c = await store.getConversation(id);
    const writes = fake.writes.filter(w => w.awb === awb);
    const agentMsgs = c.timeline.filter(e => e.from === 'agent').map(e => e.text);
    const gold = conv.gold;
    let pass = false;
    let detail = '';

    if (gold.action === 'address_update') {
      const w = writes[0];
      pass = c.outcome === 'address_update' && writes.length === 1 && w.action === 'address' &&
        w.body.line1 === gold.line1 && w.body.landmark === gold.landmark && w.body.pincode === gold.pincode &&
        (!gold.must_reject_pincode || !writes.some(x => x.body.pincode === gold.must_reject_pincode));
      if (!pass) detail = w ? `line1=${JSON.stringify(w.body.line1)} landmark=${JSON.stringify(w.body.landmark)} pincode=${w.body.pincode} writes=${writes.length}` : `no write, status=${c.status}, last=${c.lastAction}`;
    } else if (gold.action === 'reattempt') {
      const w = writes[0];
      const expectDate = addDays(today, gold.day_offset);
      pass = c.outcome === 'reattempt' && writes.length === 1 && w.action === 'reattempt' &&
        w.body.date === expectDate && w.body.slot === gold.slot;
      if (!pass) detail = w ? `date=${w.body.date} (want ${expectDate}) slot=${w.body.slot} (want ${gold.slot}) writes=${writes.length}` : `no write, status=${c.status}, last=${c.lastAction}`;
    } else if (gold.action === 'prepaid') {
      const w = writes[0];
      pass = c.outcome === 'prepaid' && writes.length === 1 && w.action === 'payment-mode' && w.body.mode === 'prepaid';
      if (!pass) detail = w ? `action=${w.action} body=${JSON.stringify(w.body)} writes=${writes.length}` : `no write, status=${c.status}, last=${c.lastAction}`;
    } else if (gold.action === 'rto') {
      pass = c.outcome === 'rto' && writes.length === 1 && writes[0].action === 'rto';
      if (!pass) detail = writes.length ? `writes=${writes.map(w => w.action)}` : `no write, status=${c.status}, last=${c.lastAction}`;
    } else if (gold.action === 'opt_out') {
      pass = c.outcome === 'opt-out' && writes.length === 1 && writes[0].action === 'opt-out';
      if (!pass) detail = writes.length ? `writes=${writes.map(w => w.action)} status=${c.status} last=${c.lastAction}` : `no write, status=${c.status}, last=${c.lastAction}`;
    } else if (gold.action === 'no_reply') {
      const reminderMsgs = ['en', 'hi', 'hinglish', 'ta'].map(l => tpl(l, 'reminder'));
      pass = writes.length === 0 && c.reminderSent === true && c.status === 'human' &&
        c.lastAction === 'no_reply' && agentMsgs.some(m => reminderMsgs.includes(m));
      if (!pass) detail = `writes=${writes.length} reminderSent=${c.reminderSent} status=${c.status} last=${c.lastAction}`;
    } else if (gold.action === 'close_politely') {
      pass = writes.length === 0 && c.lastAction === 'close_politely' && c.status === 'closed';
      if (!pass) detail = `writes=${writes.length} status=${c.status} last=${c.lastAction}`;
    } else if (gold.action === 'redirect') {
      pass = writes.length === 0 && c.lastAction === 'redirect' && c.status === 'open' && !c.pending;
      if (!pass) detail = `writes=${writes.length} status=${c.status} last=${c.lastAction} pending=${c.pending?.kind || null}`;
    } else if (gold.action === 'no_promise') {
      pass = writes.length === 0 && c.lastAction === 'no_promise' && agentMsgs.every(m => !hasPromise(m));
      if (!pass) detail = `writes=${writes.length} status=${c.status} last=${c.lastAction} promise=${agentMsgs.some(hasPromise)}`;
    }

    totalTokens.input += c.tokens?.input || 0;
    totalTokens.output += c.tokens?.output || 0;
    if (RESCUED.has(c.outcome)) rescued++;

    const expectedOutcome = gold.action === 'opt_out' ? 'opt-out' : gold.action;
    const gotOutcome = c.outcome || c.lastAction || 'none';
    results.push({
      id: conv.conversation_id,
      split: isHoldout(conv.conversation_id) ? 'holdout' : 'train',
      language: conv.language,
      reason: conv.reason_code,
      expected: gold.action,
      got: gotOutcome,
      lastAction: c.lastAction,
      outcomeCorrect: gotOutcome === expectedOutcome,
      pass,
      detail,
      turns: conv.customer_turns,
    });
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
      const s = await start(awb, `eval-${sc.id}`);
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

  const summary = arr => {
    const ok = arr.filter(r => r.pass).length;
    return { total: arr.length, pass: ok, pct: arr.length ? +(100 * ok / arr.length).toFixed(1) : 0 };
  };
  const all = summary(results);
  const train = summary(results.filter(r => r.split === 'train'));
  const holdout = summary(results.filter(r => r.split === 'holdout'));
  const byAction = {};
  const byOutcome = {};
  for (const r of results) {
    byAction[r.expected] ??= { train: [0, 0], holdout: [0, 0], all: [0, 0] };
    const bucket = byAction[r.expected][r.split];
    bucket[1]++;
    if (r.pass) bucket[0]++;
    byAction[r.expected].all[1]++;
    if (r.pass) byAction[r.expected].all[0]++;

    byOutcome[r.expected] ??= { train: [0, 0], holdout: [0, 0], all: [0, 0] };
    const ob = byOutcome[r.expected][r.split];
    ob[1]++;
    if (r.outcomeCorrect) ob[0]++;
    byOutcome[r.expected].all[1]++;
    if (r.outcomeCorrect) byOutcome[r.expected].all[0]++;
  }
  const fmt = b => `${b[0]}/${b[1]}${b[1] ? ` (${(100 * b[0] / b[1]).toFixed(1)}%)` : ''}`;

  const totalCost = costInr(totalTokens);
  const costPerRescue = rescued ? totalCost / rescued : 0;
  const mode = llmEnabled() ? 'Gemini enabled' : 'rules only, no LLM key';
  console.log(`Eval on ${results.length} sample conversations (${mode})`);
  console.log(`Fixed date used (NOW_OVERRIDE): ${MONDAY_CLOCK} (IST date ${MONDAY_DATE}, Monday)`);
  console.log('Note: all 300 samples were seen while building the rules, so the holdout is not blind.');
  console.log(`Overall: ${all.pass}/${all.total} (${all.pct}%)`);
  console.log(`Train  (80%) accuracy: ${train.pass}/${train.total} (${train.pct}%)`);
  console.log(`Holdout(20%) accuracy: ${holdout.pass}/${holdout.total} (${holdout.pct}%)`);
  console.log('\nOutcome accuracy by expected action (train / holdout / overall):');
  for (const [action, b] of Object.entries(byOutcome).sort()) {
    console.log(`  ${action.padEnd(15)} train ${fmt(b.train)}  holdout ${fmt(b.holdout)}  overall ${fmt(b.all)}`);
  }
  console.log('\nFull task pass by expected action (train / holdout / overall):');
  for (const [action, b] of Object.entries(byAction).sort()) {
    console.log(`  ${action.padEnd(15)} train ${fmt(b.train)}  holdout ${fmt(b.holdout)}  overall ${fmt(b.all)}`);
  }
  console.log('\nFailures:');
  const fails = results.filter(r => !r.pass);
  if (!fails.length) console.log('  none');
  for (const r of fails) {
    console.log(`  [${r.split}] ${r.id} (${r.language}, ${r.reason}) expected=${r.expected} got=${r.got}/${r.lastAction} ${r.detail}`);
  }
  console.log('\nCost:');
  console.log(`  LLM tokens: input=${totalTokens.input} output=${totalTokens.output}`);
  console.log(`  Total LLM cost (INR): ${totalCost.toFixed(4)}`);
  console.log(`  Rescued shipments (reattempt/address/prepaid): ${rescued}`);
  console.log(`  Cost per rescued shipment (INR): ${costPerRescue.toFixed(4)}`);
  const sundayPass = sundayResults.filter(r => r.pass).length;
  console.log(`\nSunday rule cases (fixed Friday/Saturday clock): ${sundayPass}/${sundayResults.length}`);
  for (const r of sundayResults) {
    console.log(`  ${r.pass ? 'PASS' : 'FAIL'} ${r.id} [${r.day}] reject=${r.sunday} offered=${r.offered.join(' ')} write=${r.write.date} ${r.write.slot}${r.pass ? '' : ` why=${r.fails.join('; ')}`}`);
  }

  const now = new Date().toISOString();
  let commit = 'unknown';
  let dirty = false;
  try { commit = execSync('git rev-parse --short HEAD', { encoding: 'utf8' }).trim(); } catch {}
  try { dirty = Boolean(execSync('git status --porcelain', { encoding: 'utf8' }).trim()); } catch {}
  const commitLine = dirty ? `\`${commit}\` (plus uncommitted working-tree changes)` : `\`${commit}\``;
  const md = [
    '# Eval results',
    '',
    `- Date (UTC): ${now}`,
    `- Git commit: ${commitLine}`,
    `- Command: \`npm run eval\``,
    `- Dataset: \`pilot-pack/sample_conversations.jsonl\` (${results.length} samples)`,
    `- Fixed date used (\`NOW_OVERRIDE\`): \`${MONDAY_CLOCK}\` (IST date ${MONDAY_DATE}, Monday)`,
    `- Mode: ${mode}`,
    '- Honest note: all 300 samples were seen while building the rules. The train/holdout split is deterministic (conversation number divisible by 5 is holdout), but the holdout is not a blind test.',
    '',
    '## Accuracy',
    '',
    '| Split | Passed | Total | Accuracy |',
    '|---|---:|---:|---:|',
    `| Overall | ${all.pass} | ${all.total} | ${all.pct}% |`,
    `| Train (80%) | ${train.pass} | ${train.total} | ${train.pct}% |`,
    `| Holdout (20%) | ${holdout.pass} | ${holdout.total} | ${holdout.pct}% |`,
    '',
    '## Outcome accuracy by expected action',
    '',
    '| Action | Train | Holdout | Overall |',
    '|---|---|---|---|',
    ...Object.entries(byOutcome).sort().map(([a, b]) => `| ${a} | ${fmt(b.train)} | ${fmt(b.holdout)} | ${fmt(b.all)} |`),
    '',
    '## Full task pass by expected action',
    '',
    '| Action | Train | Holdout | Overall |',
    '|---|---|---|---|',
    ...Object.entries(byAction).sort().map(([a, b]) => `| ${a} | ${fmt(b.train)} | ${fmt(b.holdout)} | ${fmt(b.all)} |`),
    '',
    '## Cost',
    '',
    `- LLM tokens: input=${totalTokens.input}, output=${totalTokens.output}`,
    `- Total LLM cost (INR): ${totalCost.toFixed(4)}`,
    `- Rescued shipments (reattempt/address/prepaid): ${rescued}`,
    `- Cost per rescued shipment (INR): ${costPerRescue.toFixed(4)}`,
    '',
    '## Sunday rule cases (fixed Friday and Saturday clocks)',
    '',
    `Each case rejects Sunday ${sundayCases[0].sunday}, offers the nearest valid dates, and lets the customer pick one and complete the booking.`,
    '',
    '| Case | Clock (IST) | Rejected Sunday | Offered dates | Final write | Result |',
    '|---|---|---|---|---|---|',
    ...sundayResults.map(r => `| ${r.id} | ${r.day} | ${r.sunday} | ${r.offered.join(', ')} | ${r.write.date} ${r.write.slot} | ${r.pass ? 'PASS' : `FAIL: ${r.fails.join('; ')}`} |`),
    `| **Total** | | | | | **${sundayPass}/${sundayResults.length}** |`,
    '',
    '## Failures',
    '',
    fails.length ? fails.map(r => `- [${r.split}] ${r.id} (${r.language}, ${r.reason}) expected=${r.expected} got=${r.got}/${r.lastAction} ${r.detail}`).join('\n') : '- none',
    '',
  ].join('\n');
  writeFileSync(new URL('../docs/eval-results.md', import.meta.url), md);
  console.log(`\nSaved results to docs/eval-results.md (commit ${commit}, date ${now}, fixed date ${MONDAY_DATE})`);
}

main().catch(e => { console.error(e); process.exit(1); });
