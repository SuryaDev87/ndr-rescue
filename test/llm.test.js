import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { startFakeTms } from '../scripts/fake-tms.mjs';
import { start, reply } from '../src/agent.js';
import { store } from '../src/store.js';
import { istDateString, addDays } from '../src/nlu.js';
import { hasPromise } from '../src/safety.js';

async function startFakeLlm() {
  const requests = [];
  let mode = 'ok';
  let replyObj = {};
  const server = http.createServer(async (req, res) => {
    let raw = '';
    for await (const x of req) raw += x;
    requests.push({ url: req.url, body: raw });
    if (mode === 'fail') {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      return res.end('{"error":"boom"}');
    }
    const text = typeof replyObj === 'string' ? replyObj : JSON.stringify(replyObj);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      candidates: [{ content: { parts: [{ text }] } }],
      usageMetadata: { promptTokenCount: 120, candidatesTokenCount: 30 },
    }));
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  return {
    url: `http://127.0.0.1:${server.address().port}/v1beta`,
    requests,
    setReply(v) { replyObj = v; },
    setMode(m) { mode = m; },
    async close() { await new Promise(r => server.close(r)); },
  };
}

async function setup(t) {
  const fakeTms = await startFakeTms();
  const llm = await startFakeLlm();
  const keys = ['TMS_URL', 'LLM_API_KEY', 'LLM_MODEL', 'LLM_BASE_URL', 'LLM_INPUT_PRICE_PER_M', 'LLM_OUTPUT_PRICE_PER_M'];
  const prev = Object.fromEntries(keys.map(k => [k, process.env[k]]));
  process.env.TMS_URL = fakeTms.url;
  process.env.LLM_API_KEY = 'test-key';
  process.env.LLM_MODEL = 'gemini-test';
  process.env.LLM_BASE_URL = llm.url;
  process.env.LLM_INPUT_PRICE_PER_M = '100';
  process.env.LLM_OUTPUT_PRICE_PER_M = '200';
  t.after(async () => {
    for (const k of keys) {
      if (prev[k] === undefined) delete process.env[k]; else process.env[k] = prev[k];
    }
    await fakeTms.close();
    await llm.close();
  });
  return { fakeTms, llm };
}

test('rules handle clear messages without calling Gemini', async t => {
  const { fakeTms, llm } = await setup(t);
  const awb = fakeTms.addNdr({ reason_code: 'CUSTOMER_NOT_REACHABLE', preferred_language: 'en' });
  const s = await start(awb, 'llm-k1');
  const c = await store.getConversation(s.conversation_id);
  await reply(c, 'tomorrow morning');
  assert.equal(llm.requests.length, 0);
  const cur = await store.getConversation(s.conversation_id);
  assert.equal(cur.pending.kind, 'reattempt');
});

test('Gemini is used when rules are unsure: masked prompt, tokens and cost counted', async t => {
  const { fakeTms, llm } = await setup(t);
  const awb = fakeTms.addNdr({
    reason_code: 'CUSTOMER_NOT_REACHABLE', preferred_language: 'en',
    name: 'Secret Name', phone: '9222222299',
  });
  const s = await start(awb, 'llm-k2');
  let c = await store.getConversation(s.conversation_id);
  llm.setReply({
    intent: 'reattempt',
    date: addDays(istDateString(), 1),
    slot: 'afternoon',
    language: 'hinglish',
    reply: 'Theek hai, kal dopahar.',
  });
  const msgs = await reply(c, 'kuch aur manage karo bhai, mera naam Secret Name hai aur phone 9876543210');
  c = await store.getConversation(s.conversation_id);
  assert.equal(llm.requests.length, 1);
  const bodyText = llm.requests[0].body;
  assert.ok(!bodyText.includes('Secret Name'), 'name must be masked');
  assert.ok(!bodyText.includes('9876543210'), 'phone must be masked');
  assert.ok(!bodyText.includes('1 Test Road'), 'address must not be sent');
  assert.ok(bodyText.includes('[NAME]'));
  assert.ok(bodyText.includes('[PHONE]'));

  assert.equal(c.pending.kind, 'reattempt');
  assert.equal(c.pending.body.date, addDays(istDateString(), 1));
  assert.equal(c.pending.body.slot, 'afternoon');
  assert.equal(c.llmCalls, 1);
  assert.deepEqual(c.tokens, { input: 120, output: 30 });
  assert.ok(Math.abs(c.costInr - 0.018) < 1e-9);
  assert.equal(fakeTms.writes.length, 0); // LLM never writes directly

  await reply(c, 'haan sahi hai');
  c = await store.getConversation(s.conversation_id);
  assert.equal(fakeTms.writes.length, 1);
  assert.equal(c.outcome, 'reattempt');
});

test('LLM intent still needs customer confirmation and code writes', async t => {
  const { fakeTms, llm } = await setup(t);
  const awb = fakeTms.addNdr({ reason_code: 'CUSTOMER_REFUSED', preferred_language: 'en' });
  const s = await start(awb, 'llm-k3');
  const c = await store.getConversation(s.conversation_id);
  llm.setReply({ intent: 'rto', reply: 'Okay' });
  await reply(c, 'kuch aur manage karo');
  let cur = await store.getConversation(s.conversation_id);
  assert.equal(fakeTms.writes.length, 0);
  assert.equal(cur.pending.kind, 'rto');
  await reply(cur, 'yes');
  cur = await store.getConversation(s.conversation_id);
  assert.equal(fakeTms.writes.length, 1);
  assert.equal(fakeTms.writes[0].action, 'rto');
});

test('Gemini failure falls back to rules or asks again without crashing', async t => {
  const { fakeTms, llm } = await setup(t);
  const awb = fakeTms.addNdr({ reason_code: 'CUSTOMER_NOT_REACHABLE', preferred_language: 'en' });
  const s = await start(awb, 'llm-k4');
  let c = await store.getConversation(s.conversation_id);
  llm.setMode('fail');
  let msgs = await reply(c, 'kuch aur manage karo');
  c = await store.getConversation(s.conversation_id);
  assert.equal(c.status, 'open');
  assert.equal(c.failedTries, 1);
  assert.match(msgs[0].text, /samajh nahi|did not understand/i);
  assert.ok(c.timeline.some(e => e.from === 'error' && /llm failed/i.test(e.text)));

  // Clear rule-based message still works when LLM is down.
  msgs = await reply(c, 'tomorrow evening');
  c = await store.getConversation(s.conversation_id);
  assert.equal(c.pending.kind, 'reattempt');
  assert.equal(fakeTms.writes.length, 0);
});

test('unsafe LLM draft with a discount promise is replaced by a safe template', async t => {
  const { fakeTms, llm } = await setup(t);
  const awb = fakeTms.addNdr({ reason_code: 'CUSTOMER_NOT_REACHABLE', preferred_language: 'en' });
  const s = await start(awb, 'llm-k5');
  const c = await store.getConversation(s.conversation_id);
  llm.setReply({ intent: 'redirect', reply: 'We will give you 10% discount and free delivery!' });
  const msgs = await reply(c, 'kuch aur manage karo');
  assert.equal(hasPromise(msgs[0].text), false);
  assert.ok(!/discount|free delivery/i.test(msgs[0].text));
  const cur = await store.getConversation(s.conversation_id);
  assert.equal(cur.lastAction, 'redirect');
  assert.equal(fakeTms.writes.length, 0);
});
