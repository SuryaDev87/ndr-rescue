import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { startFakeTms } from '../scripts/fake-tms.mjs';
import { consumeLlmCall, resetLimits } from '../src/limits.js';

const sleep = ms => new Promise(r => setTimeout(r, ms));

function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.on('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const p = s.address().port;
      s.close(() => resolve(p));
    });
  });
}

async function waitUp(url, child) {
  for (let i = 0; i < 80; i++) {
    if (child.exitCode !== null) throw new Error('server exited early');
    try {
      const r = await fetch(url);
      if (r.status) return;
    } catch {}
    await sleep(100);
  }
  throw new Error('server did not start');
}

async function startServer(t, envOverrides = {}) {
  const fake = await startFakeTms();
  const port = await freePort();
  const env = {
    ...process.env,
    PORT: String(port),
    HOST: '',
    TMS_URL: fake.url,
    MONGODB_URI: '',
    LLM_API_KEY: '',
    LLM_MODEL: '',
    ENABLE_EVAL: 'true',
    OPS_TOKEN: 'ops-test',
    WEBHOOK_SECRET: '',
    TMS_API_KEY: 'ops-key',
    POLL_ENABLED: 'false',
    REMINDER_DELAY_MS: '3600000',
    REMINDER_SWEEP_MS: '3600000',
    PUBLIC_RATE_LIMIT_PER_MIN: '100',
    ...envOverrides,
  };
  const child = spawn(process.execPath, ['src/server.js'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let logs = '';
  child.stdout.on('data', d => { logs += d; });
  child.stderr.on('data', d => { logs += d; });
  t.after(async () => {
    child.kill();
    await new Promise(r => child.once('exit', r));
    await fake.close();
  });
  const base = `http://127.0.0.1:${port}`;
  await waitUp(`${base}/`, child);
  return { base, fake, logs: () => logs };
}

async function startFakeLlm() {
  const requests = [];
  let replyObj = {};
  const server = http.createServer(async (req, res) => {
    let raw = '';
    for await (const x of req) raw += x;
    requests.push({ url: req.url, body: raw });
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      candidates: [{ content: { parts: [{ text: JSON.stringify(replyObj) }] } }],
      usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5 },
    }));
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  return {
    requests,
    url: `http://127.0.0.1:${server.address().port}/v1beta`,
    setReply(v) { replyObj = v; },
    async close() { await new Promise(r => server.close(r)); },
  };
}

const jsonPost = (url, body, headers = {}) => fetch(url, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', ...headers },
  body: JSON.stringify(body),
});

const opsGet = (base, path) => fetch(base + path, { headers: { Authorization: 'Bearer ops-test' } });

test('customer chat reuses the open conversation, eval stays fresh and metrics count each AWB once', async t => {
  const { base, fake } = await startServer(t);
  const awb = fake.addNdr({ awb: 'DLVREUSE0001', preferred_language: 'en' });

  const first = await (await jsonPost(`${base}/api/chat/start`, { awb })).json();
  assert.ok(first.conversation_id);
  assert.equal(first.messages.length, 1);

  const second = await (await jsonPost(`${base}/api/chat/start`, { awb })).json();
  assert.equal(second.conversation_id, first.conversation_id, 'open chat is reused');

  let res = await jsonPost(`${base}/api/chat/conversations/${first.conversation_id}/messages`, { text: 'tomorrow morning' });
  assert.equal(res.status, 200);
  assert.equal((await res.json()).status, 'open');

  // A later start returns the same conversation with its history.
  const again = await (await jsonPost(`${base}/api/chat/start`, { awb })).json();
  assert.equal(again.conversation_id, first.conversation_id);
  assert.ok(again.messages.some(m => m.from === 'customer' && m.text === 'tomorrow morning'));

  // Eval still creates a fresh conversation per call for the same AWB.
  const e1 = await (await jsonPost(`${base}/api/eval/conversations`, { awb, tms_api_key: 'eval-key' })).json();
  const e2 = await (await jsonPost(`${base}/api/eval/conversations`, { awb, tms_api_key: 'eval-key' })).json();
  assert.notEqual(e1.conversation_id, first.conversation_id);
  assert.notEqual(e2.conversation_id, e1.conversation_id);

  const ops = await (await opsGet(base, '/api/ops?pageSize=50')).json();
  assert.equal(ops.chats.length, 3, 'console still lists each conversation');
  assert.equal(ops.metrics.totalNdrs, 1, 'metrics count the shipment once');
  assert.equal(ops.metrics.contacted, 1);
});

test('console language label stays stable while reply language follows the customer', async t => {
  const { base, fake } = await startServer(t);
  const awb = fake.addNdr({ awb: 'DLVLANG0001', preferred_language: 'en' });
  const ndr = fake.ndrs.get(awb);
  const w = await jsonPost(`${base}/api/webhooks/ndr`, { event: 'ndr.created', data: ndr });
  const { conversation_id: id } = await w.json();

  // Customer writes in Hindi, so replies switch to Hindi.
  const msg = await jsonPost(`${base}/api/eval/conversations/${id}/messages`, { text: 'कल शाम' });
  assert.equal(msg.status, 200);

  const detail = await (await opsGet(base, `/api/ops/conversations/${id}`)).json();
  assert.equal(detail.language, 'en', 'conversation label stays at its starting language');
  const firstAgent = detail.timeline.find(e => e.type === 'agent_message');
  const customer = detail.timeline.find(e => e.type === 'customer_message');
  assert.equal(firstAgent.lang, 'en');
  assert.equal(customer.lang, 'hi');
  assert.ok(detail.timeline.some(e => e.type === 'agent_message' && e.lang === 'hi'));

  const row = (await (await opsGet(base, '/api/ops?q=DLVLANG0001')).json()).chats[0];
  assert.equal(row.language, 'en');
  const hi = await (await opsGet(base, '/api/ops?language=hi')).json();
  assert.equal(hi.chats.length, 0);
  const en = await (await opsGet(base, '/api/ops?language=en')).json();
  assert.equal(en.chats.length, 1);
});

test('per-IP rate limit covers /api/chat but not /api/eval, and returns 429 with Retry-After', async t => {
  const { base, fake } = await startServer(t, { PUBLIC_RATE_LIMIT_PER_MIN: '2' });
  const awb = fake.addNdr({ awb: 'DLVLIMIT0001', preferred_language: 'en' });

  assert.equal((await jsonPost(`${base}/api/chat/start`, { awb })).status, 200);
  assert.equal((await jsonPost(`${base}/api/chat/start`, { awb })).status, 200);
  let res = await jsonPost(`${base}/api/chat/start`, { awb });
  assert.equal(res.status, 429);
  assert.ok(Number(res.headers.get('retry-after')) >= 1);
  assert.match((await res.json()).error, /too many/i);

  // A different IP has its own bucket.
  const otherIp = { 'x-forwarded-for': '198.51.100.7' };
  assert.equal((await jsonPost(`${base}/api/chat/start`, { awb }, otherIp)).status, 200);

  // Automated eval calls from the same IP are not blocked by the per-IP chat limit.
  for (let i = 0; i < 4; i++) {
    const r = await jsonPost(`${base}/api/eval/conversations`, { awb, tms_api_key: 'eval-key' });
    assert.equal(r.status, 200);
  }
});

test('daily Gemini cap is shared and falls back to rules; it resets on the next day', async t => {
  const llm = await startFakeLlm();
  t.after(() => llm.close());
  llm.setReply({ intent: 'redirect', reply: 'I can only help with this delivery.' });
  const { base, fake } = await startServer(t, {
    LLM_API_KEY: 'test-key',
    LLM_MODEL: 'gemini-test',
    LLM_BASE_URL: llm.url,
    LLM_DAILY_CAP: '1',
  });

  const awbA = fake.addNdr({ awb: 'DLVCAPA0001', preferred_language: 'en' });
  const awbB = fake.addNdr({ awb: 'DLVCAPB0002', preferred_language: 'en' });

  // First unclear message on eval uses the one Gemini call.
  const startedA = await (await jsonPost(`${base}/api/eval/conversations`, { awb: awbA, tms_api_key: 'eval-key' })).json();
  const first = await (await jsonPost(`${base}/api/eval/conversations/${startedA.conversation_id}/messages`, { text: 'kuch aur manage karo bhai' })).json();
  assert.equal(llm.requests.length, 1);
  assert.match(first.messages[0].text, /only help with this delivery/i);

  // Chat message now gets the rules fallback and no Gemini request.
  const chat = await (await jsonPost(`${base}/api/chat/start`, { awb: awbB })).json();
  let res = await jsonPost(`${base}/api/chat/conversations/${chat.conversation_id}/messages`, { text: 'kuch aur manage karo bhai' });
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(llm.requests.length, 1, 'cap blocks the second Gemini call');
  assert.match(data.messages[0].text, /did not understand|samajh nahi/i);
  assert.equal(data.status, 'open');

  // Clear rule-based request still works while the cap is reached.
  res = await jsonPost(`${base}/api/chat/conversations/${chat.conversation_id}/messages`, { text: 'tomorrow morning' });
  const rule = await res.json();
  assert.match(rule.messages[0].text, /confirm/i);
  assert.equal(llm.requests.length, 1);

  // Unit check: the cap resets on the next IST day.
  const prev = process.env.LLM_DAILY_CAP;
  process.env.LLM_DAILY_CAP = '2';
  resetLimits();
  const day = Date.parse('2026-12-24T10:00:00Z');
  assert.equal(consumeLlmCall(day), true);
  assert.equal(consumeLlmCall(day), true);
  assert.equal(consumeLlmCall(day), false);
  assert.equal(consumeLlmCall(day + 24 * 3600 * 1000), true);
  resetLimits();
  if (prev === undefined) delete process.env.LLM_DAILY_CAP; else process.env.LLM_DAILY_CAP = prev;
});

test('message after a closed chat gets a brief reply and writes nothing', async t => {
  const { base, fake } = await startServer(t);
  const awb = fake.addNdr({ awb: 'DLVCLOSED0001', preferred_language: 'en' });
  const chat = await (await jsonPost(`${base}/api/chat/start`, { awb })).json();
  const id = chat.conversation_id;

  await jsonPost(`${base}/api/chat/conversations/${id}/messages`, { text: 'tomorrow evening' });
  const closedRes = await jsonPost(`${base}/api/chat/conversations/${id}/messages`, { text: 'yes' });
  assert.equal((await closedRes.json()).status, 'closed');
  const writesBefore = fake.writes.length;

  const before = await (await fetch(`${base}/api/chat/conversations/${id}`)).json();
  const res = await jsonPost(`${base}/api/chat/conversations/${id}/messages`, { text: 'please change it' });
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.status, 'closed');
  assert.equal(data.messages.length, 1);
  assert.match(data.messages[0].text, /already saved/i);

  const after = await (await fetch(`${base}/api/chat/conversations/${id}`)).json();
  assert.deepEqual(after.messages, before.messages, 'no message was saved');
  assert.equal(fake.writes.length, writesBefore, 'no TMS write happened');

  const detail = await (await opsGet(base, `/api/ops/conversations/${id}`)).json();
  assert.ok(!detail.timeline.some(e => e.text === 'please change it'));
});

test('customer who opted out with STOP gets no reply on chat or eval', async t => {
  const { base, fake } = await startServer(t);
  const phone = '9777777799';
  const awb = fake.addNdr({ awb: 'DLVOPTOUT0001', preferred_language: 'en', phone });
  const chat = await (await jsonPost(`${base}/api/chat/start`, { awb })).json();
  const id = chat.conversation_id;

  const stopRes = await jsonPost(`${base}/api/chat/conversations/${id}/messages`, { text: 'STOP' });
  const stopData = await stopRes.json();
  assert.equal(stopData.status, 'closed');
  assert.equal(stopData.messages.length, 1, 'STOP confirmation is the last message');
  const writesAfterStop = fake.writes.length;
  const before = await (await fetch(`${base}/api/chat/conversations/${id}`)).json();

  let res = await jsonPost(`${base}/api/chat/conversations/${id}/messages`, { text: 'please help' });
  assert.equal(res.status, 200);
  let data = await res.json();
  assert.equal(data.status, 'closed');
  assert.deepEqual(data.messages, []);

  const ev = await (await jsonPost(`${base}/api/eval/conversations/${id}/messages`, { text: 'please help' })).json();
  assert.deepEqual(ev.messages, []);

  const after = await (await fetch(`${base}/api/chat/conversations/${id}`)).json();
  assert.deepEqual(after.messages, before.messages, 'no message was saved');
  assert.equal(fake.writes.length, writesAfterStop, 'no TMS write happened');

  // Another AWB for the same opted-out phone also gets nothing.
  const awb2 = fake.addNdr({ awb: 'DLVOPTOUT0002', preferred_language: 'en', phone });
  const second = await (await jsonPost(`${base}/api/chat/start`, { awb: awb2 })).json();
  assert.deepEqual(second.messages, []);
  res = await jsonPost(`${base}/api/chat/conversations/${second.conversation_id}/messages`, { text: 'hello' });
  data = await res.json();
  assert.equal(data.status, 'closed');
  assert.deepEqual(data.messages, []);
  const ev2 = await (await jsonPost(`${base}/api/eval/conversations/${second.conversation_id}/messages`, { text: 'hello' })).json();
  assert.deepEqual(ev2.messages, []);
});
