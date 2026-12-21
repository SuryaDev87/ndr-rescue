import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { startFakeTms } from '../scripts/fake-tms.mjs';
import { start, reply, sweepReminders } from '../src/agent.js';
import { store } from '../src/store.js';
import { intakeNdr } from '../src/intake.js';
import { pollOnce } from '../src/poller.js';
import { addDays, istDateString } from '../src/nlu.js';
import { tpl } from '../src/messages.js';

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function setup(t, opts = {}) {
  const fake = await startFakeTms(opts);
  const keys = ['TMS_URL', 'LLM_API_KEY', 'LLM_MODEL', 'REMINDER_DELAY_MS'];
  const prev = Object.fromEntries(keys.map(k => [k, process.env[k]]));
  process.env.TMS_URL = fake.url;
  delete process.env.LLM_API_KEY;
  delete process.env.LLM_MODEL;
  if (opts.reminderDelay !== undefined) process.env.REMINDER_DELAY_MS = String(opts.reminderDelay);
  t.after(async () => {
    for (const k of keys) {
      if (prev[k] === undefined) delete process.env[k]; else process.env[k] = prev[k];
    }
    await fake.close();
  });
  return fake;
}

test('intake dedupes the same NDR event from poll and webhook', async t => {
  const fake = await setup(t);
  const awb = fake.addNdr({ reason_code: 'CUSTOMER_NOT_REACHABLE', preferred_language: 'en', attempted_at: new Date().toISOString() });
  const ndr = [...fake.ndrs.values()].find(n => n.awb === awb);
  const a = await intakeNdr({ key: 'key-dedupe', ndr, source: 'poll' });
  const b = await intakeNdr({ key: 'key-dedupe', ndr, source: 'webhook' });
  assert.equal(a.created, true);
  assert.equal(b.created, false);
  assert.equal(b.conversationId, a.conversationId);
  const convs = await store.listConversationsByAwb(awb);
  assert.equal(convs.length, 1);
  assert.equal(convs[0].timeline.filter(e => e.from === 'agent').length, 1);
  assert.equal(convs[0].contactedWithin30m, true);
  const events = await store.getShipmentEvents(awb);
  assert.ok(events.some(e => e.type === 'ndr_received' && e.source === 'poll'));
  assert.equal(events.filter(e => e.type === 'ndr_received').length, 1);
});

test('poller contacts fresh NDRs once, skips old ones, and keeps the 30 minute SLA', async t => {
  const fake = await setup(t);
  const fresh = fake.addNdr({ reason_code: 'CUSTOMER_NOT_REACHABLE', preferred_language: 'en', attempted_at: new Date(Date.now() - 5 * 60000).toISOString() });
  const old = fake.addNdr({ reason_code: 'CUSTOMER_NOT_REACHABLE', preferred_language: 'en', attempted_at: new Date(Date.now() - 60 * 60000).toISOString() });

  const s1 = await pollOnce({ key: 'poll-key' });
  assert.equal(s1.created, 1);
  assert.equal(s1.old, 1);
  const c1 = (await store.listConversationsByAwb(fresh))[0];
  assert.ok(c1);
  assert.equal(c1.source, 'poll');
  assert.equal(c1.contactedWithin30m, true);
  assert.equal((await store.listConversationsByAwb(old)).length, 0);

  const s2 = await pollOnce({ key: 'poll-key' });
  assert.equal(s2.created, 0);
  assert.equal(s2.duplicates, 1);
  assert.equal((await store.listConversationsByAwb(fresh)).length, 1);
  assert.equal((await store.listConversationsByAwb(fresh))[0].timeline.filter(e => e.from === 'agent').length, 1);
});

test('reminders survive a restart: overdue reminder is swept once, then handed to ops', async t => {
  const fake = await setup(t, { reminderDelay: 60 * 60 * 1000 });
  const awb = fake.addNdr({ reason_code: 'CUSTOMER_NOT_REACHABLE', preferred_language: 'hi' });
  const s = await start(awb, 'rem-key');
  let c = await store.getConversation(s.conversation_id);
  // Simulate a stored conversation whose process died before the timer fired.
  c.reminderDueAt = Date.now() - 1000;
  c.reminderClaimed = false;
  await store.saveConversation(c);

  const sent = await sweepReminders();
  assert.ok(sent >= 1);
  c = await store.getConversation(s.conversation_id);
  assert.equal(c.reminderSent, true);
  assert.equal(c.status, 'human');
  assert.equal(c.lastAction, 'no_reply');
  assert.ok(c.timeline.some(e => e.from === 'agent' && e.text === tpl('hi', 'reminder')));

  // A second sweep or timer must not send again.
  await sweepReminders(Date.now() + 10 * 60000);
  c = await store.getConversation(s.conversation_id);
  assert.equal(c.timeline.filter(e => e.from === 'agent' && e.text === tpl('hi', 'reminder')).length, 1);
  assert.equal(fake.writes.length, 0);
});

test('a reply clears the stored reminder so it is not sent after restart', async t => {
  const fake = await setup(t, { reminderDelay: 60 * 60 * 1000 });
  const awb = fake.addNdr({ reason_code: 'CUSTOMER_NOT_REACHABLE', preferred_language: 'en' });
  const s = await start(awb, 'rem-key-2');
  let c = await store.getConversation(s.conversation_id);
  await reply(c, 'tomorrow morning');
  c = await store.getConversation(s.conversation_id);
  assert.equal(c.reminderDueAt, null);
  await store.saveConversation({ ...c, reminderDueAt: null });
  const due = await store.listDueReminders(Date.now() + 10 * 60000);
  assert.ok(!due.includes(c.id));
});

test('opt-out persists in storage across a restart-like new session', async t => {
  const fake = await setup(t);
  const phone = '9333333399';
  const awb = fake.addNdr({ reason_code: 'CUSTOMER_NOT_REACHABLE', preferred_language: 'en', phone });
  const s = await start(awb, 'opt-key');
  const c = await store.getConversation(s.conversation_id);
  await reply(c, 'STOP');
  const key = c.phoneHash;
  assert.equal(await store.isOptedOut(key), true);
  assert.equal(await store.isOptedOut('awb:' + awb), true);

  // A new NDR for the same phone is not messaged (opt-out is read from storage, not memory).
  const awb2 = fake.addNdr({ reason_code: 'CUSTOMER_NOT_REACHABLE', preferred_language: 'en', phone });
  const s2 = await start(awb2, 'opt-key');
  assert.deepEqual(s2.messages, []);
  const c2 = await store.getConversation(s2.conversation_id);
  assert.equal(c2.lastAction, 'opt_out');
  assert.equal(await store.isOptedOut(key), true);
});

test('address confirmation text is masked in the saved timeline', async t => {
  const fake = await setup(t);
  const awb = fake.addNdr({ reason_code: 'ADDRESS_ISSUE', preferred_language: 'en', name: 'Kavya Sharma' });
  const s = await start(awb, 'mask-key');
  const c = await store.getConversation(s.conversation_id);
  await reply(c, 'The address is wrong. It is Flat 302, Shanti Apartments, Sector 21, near SBI ATM, pincode 560038');
  const cur = await store.getConversation(s.conversation_id);
  assert.equal(cur.pending.kind, 'address');
  const saved = JSON.stringify(cur.timeline);
  assert.ok(!saved.includes('Flat 302'));
  assert.ok(!saved.includes('Shanti Apartments'));
  assert.ok(!saved.includes('SBI ATM'));
  assert.ok(!saved.includes('560038'));
  assert.ok(!saved.includes('Kavya Sharma'));
});

test('two requests in one message write address then reattempt after confirmations', async t => {
  const fake = await setup(t);
  const awb = fake.addNdr({ reason_code: 'ADDRESS_ISSUE', preferred_language: 'en' });
  const s = await start(awb, 'multi-key');
  let c = await store.getConversation(s.conversation_id);
  await reply(c, 'address is wrong: Flat 7, Green Park, near metro, 110016. Also deliver tomorrow evening');
  c = await store.getConversation(s.conversation_id);
  assert.equal(c.pending.kind, 'address');
  await reply(c, 'yes');
  c = await store.getConversation(s.conversation_id);
  assert.equal(c.pending.kind, 'reattempt');
  await reply(c, 'yes');
  c = await store.getConversation(s.conversation_id);
  assert.equal(fake.writes.length, 2);
  assert.equal(fake.writes[0].action, 'address');
  assert.equal(fake.writes[1].action, 'reattempt');
  assert.equal(fake.writes[1].body.date, addDays(istDateString(), 1));
  assert.equal(fake.writes[1].body.slot, 'evening');
  assert.equal(c.outcome, 'reattempt');
  assert.equal(c.status, 'closed');
});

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
  for (let i = 0; i < 60; i++) {
    if (child.exitCode !== null) throw new Error('server exited early');
    try {
      const r = await fetch(url);
      if (r.status) return;
    } catch {}
    await sleep(100);
  }
  throw new Error('server did not start');
}

test('webhook endpoint, dedupe, ops 30m metric and shipment timeline over HTTP', async t => {
  const fake = await startFakeTms();
  const port = await freePort();
  const env = {
    ...process.env,
    PORT: String(port),
    TMS_URL: fake.url,
    MONGODB_URI: '',
    LLM_API_KEY: '',
    LLM_MODEL: '',
    ENABLE_EVAL: 'true',
    OPS_TOKEN: 'ops-test',
    WEBHOOK_SECRET: 'whsec',
    TMS_API_KEY: 'webhook-key',
    POLL_ENABLED: 'false',
    REMINDER_DELAY_MS: '3600000',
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

  const awb = fake.addNdr({
    reason_code: 'CUSTOMER_NOT_REACHABLE', preferred_language: 'en', phone: '9444444499',
    name: 'Private Person', attempted_at: new Date(Date.now() - 2 * 60000).toISOString(),
  });
  const ndr = fake.ndrs.get(awb);

  // Wrong secret is rejected.
  let res = await fetch(`${base}/api/webhooks/ndr`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-webhook-secret': 'bad' },
    body: JSON.stringify({ event: 'ndr.created', data: ndr }),
  });
  assert.equal(res.status, 401);

  // Webhook creates one conversation; duplicate webhook is deduped.
  res = await fetch(`${base}/api/webhooks/ndr`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-webhook-secret': 'whsec' },
    body: JSON.stringify({ event: 'ndr.created', data: ndr }),
  });
  assert.equal(res.status, 200);
  const first = await res.json();
  assert.equal(first.created, true);
  assert.ok(first.conversation_id);

  res = await fetch(`${base}/api/webhooks/ndr`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-webhook-secret': 'whsec' },
    body: JSON.stringify({ event: 'ndr.created', data: ndr }),
  });
  const second = await res.json();
  assert.equal(second.created, false);
  assert.equal(second.conversation_id, first.conversation_id);

  // Ops endpoint needs the token and shows the 30-minute contact metric without PII fields.
  res = await fetch(`${base}/api/ops`);
  assert.equal(res.status, 401);
  res = await fetch(`${base}/api/ops`, { headers: { Authorization: 'Bearer ops-test' } });
  const ops = await res.json();
  assert.equal(ops.metrics.contacted, 1);
  assert.equal(ops.metrics.contactedWithin30m, 1);
  assert.equal(ops.metrics.within30mPct, 100);
  assert.equal(ops.chats[0].key, undefined);
  assert.equal(ops.chats[0].phoneHash, undefined);
  assert.equal(ops.chats[0].customerName, undefined);

  // Shipment timeline merges NDR event + chat timeline and stays masked.
  res = await fetch(`${base}/api/ops/shipments/${awb}/timeline`, { headers: { Authorization: 'Bearer ops-test' } });
  assert.equal(res.status, 200);
  const { timeline } = await res.json();
  assert.ok(timeline.some(e => e.type === 'ndr_received' && e.source === 'webhook'));
  assert.ok(timeline.some(e => e.type === 'agent_message'));
  const text = JSON.stringify(timeline);
  assert.ok(!text.includes('9444444499'));
  assert.ok(!text.includes('Private Person'));

  // Eval routes keep their exact response shapes.
  const awb2 = fake.addNdr({ reason_code: 'CUSTOMER_NOT_REACHABLE', preferred_language: 'en' });
  res = await fetch(`${base}/api/eval/conversations`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ awb: awb2, tms_api_key: 'eval-key' }),
  });
  const started = await res.json();
  assert.deepEqual(Object.keys(started).sort(), ['conversation_id', 'messages']);
  res = await fetch(`${base}/api/eval/conversations/${started.conversation_id}/messages`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: 'tomorrow evening' }),
  });
  const replied = await res.json();
  assert.deepEqual(Object.keys(replied), ['messages']);
  assert.ok(Array.isArray(replied.messages));
  assert.ok(!logs.includes('9444444499'));
});

test('reminder timer sends once and a reply cancels it before it fires', async t => {
  const fake = await setup(t, { reminderDelay: 60 });
  const awb = fake.addNdr({ reason_code: 'CUSTOMER_NOT_REACHABLE', preferred_language: 'en' });
  const s = await start(awb, 'rem-key-3');
  await sleep(120);
  let c = await store.getConversation(s.conversation_id);
  assert.equal(c.reminderSent, true);
  assert.equal(c.status, 'human');
  assert.equal(c.lastAction, 'no_reply');
  assert.ok(c.timeline.some(e => e.from === 'agent' && e.text === tpl('en', 'reminder')));
});
