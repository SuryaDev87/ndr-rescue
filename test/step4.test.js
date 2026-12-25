import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { startFakeTms } from '../scripts/fake-tms.mjs';
import { maskName, maskPhone } from '../src/safety.js';
import { rescueStatus, buildTimeline, parseOpsQuery, badRequest } from '../src/ops.js';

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

async function startServer(t, { enableEval = true, host = '' } = {}) {
  const fake = await startFakeTms();
  const port = await freePort();
  const env = {
    ...process.env,
    PORT: String(port),
    HOST: host,
    TMS_URL: fake.url,
    MONGODB_URI: '',
    LLM_API_KEY: '',
    LLM_MODEL: '',
    ENABLE_EVAL: enableEval ? 'true' : 'false',
    OPS_TOKEN: 'ops-test',
    WEBHOOK_SECRET: '',
    TMS_API_KEY: 'ops-key',
    POLL_ENABLED: 'false',
    REMINDER_DELAY_MS: '3600000',
    REMINDER_SWEEP_MS: '3600000',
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

function authHeaders(token = 'ops-test') {
  return { Authorization: `Bearer ${token}` };
}

async function opsGet(base, path, token = 'ops-test') {
  return fetch(base + path, { headers: authHeaders(token) });
}

async function createViaWebhook(base, fake, opts = {}) {
  const awb = fake.addNdr(opts);
  const ndr = fake.ndrs.get(awb);
  const res = await fetch(`${base}/api/webhooks/ndr`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ event: 'ndr.created', data: ndr }),
  });
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.created, true);
  return { awb, id: data.conversation_id };
}

async function say(base, id, text) {
  const res = await fetch(`${base}/api/eval/conversations/${id}/messages`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text }),
  });
  assert.equal(res.status, 200);
  return res.json();
}

async function opsPost(base, path, body) {
  return fetch(base + path, {
    method: 'POST',
    headers: { ...authHeaders(), 'Content-Type': 'application/json' },
    body: JSON.stringify(body || {}),
  });
}

// ---------- unit checks ----------

test('PII display masks never expose full name or phone', () => {
  assert.equal(maskName('Kavya Sharma'), 'K**** S*****');
  assert.equal(maskPhone('9167021521'), '••••••1521');
  assert.ok(!maskPhone('9167021521').includes('916702'));
  assert.equal(maskName(''), '');
  assert.equal(maskPhone(''), '');
});

test('rescueStatus maps stored states to dashboard indicators', () => {
  assert.equal(rescueStatus({ status: 'open', timeline: [] }), 'pending');
  assert.equal(rescueStatus({ status: 'open', timeline: [{ from: 'customer' }] }), 'contacting');
  assert.equal(rescueStatus({ status: 'open', pending: { kind: 'reattempt' }, timeline: [] }), 'contacting');
  assert.equal(rescueStatus({ status: 'closed', outcome: 'reattempt' }), 'rescued');
  assert.equal(rescueStatus({ status: 'closed', outcome: 'address_update' }), 'rescued');
  assert.equal(rescueStatus({ status: 'closed', outcome: 'prepaid' }), 'rescued');
  assert.equal(rescueStatus({ status: 'closed', outcome: 'rto' }), 'failed');
  assert.equal(rescueStatus({ status: 'closed', outcome: 'opt-out' }), 'opted_out');
  assert.equal(rescueStatus({ status: 'closed', lastAction: 'close_politely' }), 'closed_no_action');
  assert.equal(rescueStatus({ status: 'closed' }), 'closed_no_action');
  assert.equal(rescueStatus({ status: 'closed', outcome: 'other' }), 'closed_no_action');
  assert.equal(rescueStatus({ status: 'closed', outcome: 'rto', lastAction: 'rto' }), 'failed');
  assert.equal(rescueStatus({ status: 'human', takeoverActive: true }), 'human_takeover');
  assert.equal(rescueStatus({ status: 'human', lastAction: 'handover' }), 'escalated');
});

test('timeline merge masks text and keeps action types', () => {
  const timeline = buildTimeline(
    [{ at: '2026-12-21T10:00:00.000Z', type: 'ndr_received', source: 'webhook' }],
    [{ id: 'c1', lang: 'en', timeline: [
      { at: '2026-12-21T10:00:01.000Z', from: 'agent', text: 'Hi call 9876543210' },
      { at: '2026-12-21T10:01:00.000Z', from: 'system', type: 'human_takeover', text: 'Human takeover by ops' },
    ] }],
  );
  assert.equal(timeline.length, 3);
  assert.equal(timeline[0].type, 'ndr_received');
  assert.equal(timeline[1].type, 'agent_message');
  assert.equal(timeline[1].text, 'Hi call [PHONE]');
  assert.equal(timeline[1].lang, 'en');
  assert.equal(timeline[2].type, 'human_takeover');
});

test('ops query validation rejects bad parameters', () => {
  assert.throws(() => parseOpsQuery(new URLSearchParams('status=bogus')), /invalid status/);
  assert.throws(() => parseOpsQuery(new URLSearchParams('language=fr')), /invalid language/);
  assert.throws(() => parseOpsQuery(new URLSearchParams('payment=CASH')), /invalid payment/);
  assert.throws(() => parseOpsQuery(new URLSearchParams('sort=random')), /invalid sort/);
  assert.throws(() => parseOpsQuery(new URLSearchParams('page=0')), /invalid page/);
  assert.throws(() => parseOpsQuery(new URLSearchParams('pageSize=999')), /invalid pageSize/);
  const bad = badRequest('x');
  assert.equal(bad.status, 400);
  assert.match(bad.message, /x/);
  const ok = parseOpsQuery(new URLSearchParams('q=dlv&status=rescued&page=2&pageSize=10&sort=oldest'));
  assert.equal(ok.q, 'dlv');
  assert.equal(ok.page, 2);
  assert.equal(ok.pageSize, 10);
});

// ---------- HTTP console tests ----------

test('console files load with security headers and no eval or secret references', async t => {
  const { base } = await startServer(t);

  const res = await fetch(base + '/');
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /text\/html/);
  assert.match(res.headers.get('content-security-policy'), /default-src 'self'/);
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  const html = await res.text();
  assert.ok(html.includes('Dellivery NDR Rescue'));
  assert.ok(!html.includes('/api/eval'));
  assert.ok(!html.includes('LLM_API_KEY'));
  assert.ok(!html.includes('MONGODB_URI'));
  assert.ok(!html.includes('ops-test'));

  const js = await fetch(base + '/app.js');
  assert.equal(js.status, 200);
  const jsText = await js.text();
  assert.ok(!jsText.includes('innerHTML'), 'no unsafe HTML rendering');
  assert.ok(!jsText.includes('/api/eval'), 'console does not call eval routes');
  assert.ok(!jsText.includes('ops-test'), 'token is not hardcoded');
  assert.ok(jsText.includes('Closed, no action'), 'closed no-action label exists');
  assert.ok(!jsText.includes('renderSummary(data.metrics || {});'), 'polling flag is passed on every summary render');
  assert.ok(jsText.includes('renderSummary(data.metrics || {}, data.pollingEnabled !== false)'));

  const css = await fetch(base + '/styles.css');
  assert.equal(css.status, 200);
  assert.match(css.headers.get('content-type'), /text\/css/);

  // Ops API needs the token.
  assert.equal((await fetch(base + '/api/ops')).status, 401);
  assert.equal((await opsGet(base, '/api/ops', 'wrong')).status, 401);
  const ok = await opsGet(base, '/api/ops');
  assert.equal(ok.status, 200);
  const data = await ok.json();
  assert.equal(data.chats.length, 0);
  assert.equal(data.metrics.totalNdrs, 0);
  assert.equal(data.pagination.total, 0);
});

test('dashboard returns masked live data, filters, sorting, pagination and estimated savings', async t => {
  const { base, fake } = await startServer(t);

  const a = await createViaWebhook(base, fake, {
    awb: 'DLVA100001', reason_code: 'CUSTOMER_NOT_REACHABLE', preferred_language: 'en',
    name: 'Kavya Sharma', phone: '9167021521', payment_mode: 'COD', cod_amount: 399, brand: 'Bewakoof',
  });
  const b = await createViaWebhook(base, fake, {
    awb: 'DLVB100002', reason_code: 'ADDRESS_ISSUE', preferred_language: 'hi',
    name: 'Sneha Yadav', phone: '9215336851', payment_mode: 'PREPAID', cod_amount: 0, order_value: 749, brand: 'Plum',
  });
  const c = await createViaWebhook(base, fake, {
    awb: 'DLVC100003', reason_code: 'COD_NOT_READY', preferred_language: 'hinglish',
    name: 'Ravi Kumar', phone: '9322333344', payment_mode: 'COD', cod_amount: 599,
  });
  const d = await createViaWebhook(base, fake, {
    awb: 'DLVD100004', reason_code: 'CUSTOMER_NOT_REACHABLE', preferred_language: 'ta',
    name: 'Priya Nair', phone: '9444555566', payment_mode: 'COD', cod_amount: 899,
  });
  const e = await createViaWebhook(base, fake, {
    awb: 'DLVE100005', reason_code: 'CUSTOMER_NOT_REACHABLE', preferred_language: 'en',
    name: 'Rahul Verma', phone: '9333333399', payment_mode: 'COD', cod_amount: 299,
  });
  const f = await createViaWebhook(base, fake, {
    awb: 'DLVF100006', reason_code: 'CUSTOMER_REFUSED', preferred_language: 'en',
    name: 'Neha Singh', phone: '9555666677', payment_mode: 'COD', cod_amount: 1099,
  });
  const g = await createViaWebhook(base, fake, {
    awb: 'DLVG100007', reason_code: 'CUSTOMER_NOT_REACHABLE', preferred_language: 'en',
    name: 'Arjun Mehta', phone: '9666777788', payment_mode: 'COD', cod_amount: 649,
  });

  // B rescued via reattempt, C rescued via prepaid, F failed via RTO, G escalated, E opted out.
  await say(base, b.id, 'कल शाम');
  await say(base, b.id, 'हाँ, सही है');
  await say(base, c.id, 'I did not have cash. Can I pay online instead?');
  await say(base, c.id, 'haan sahi hai');
  for (let i = 0; i < 2; i++) await say(base, g.id, 'asdfgh qwerty');
  await say(base, e.id, 'STOP');
  await say(base, f.id, 'I never ordered this. Cancel it.');
  await say(base, f.id, 'yes');

  const res = await opsGet(base, '/api/ops?pageSize=50');
  assert.equal(res.status, 200);
  const data = await res.json();
  const m = data.metrics;
  assert.equal(m.totalNdrs, 7);
  assert.equal(m.contacted, 7);
  assert.equal(m.rescued, 2);
  assert.equal(m.rescueRatePct, 29);
  assert.equal(m.rescuedPct, 29);
  assert.equal(m.pending, 2);
  assert.equal(m.escalated, 1);
  assert.equal(m.optedOut, 1);
  assert.equal(m.failed, 1);
  assert.equal(m.humanTakeover, 0);
  assert.equal(m.contactedWithin30m, 7);
  assert.equal(m.within30mPct, 100);

  assert.equal(m.estimatedRtoSaved.estimated, true);
  assert.equal(m.estimatedRtoSaved.rescuedShipments, 2);
  assert.equal(m.estimatedRtoSaved.amountInr, 350);
  assert.equal(m.estimatedRtoSaved.lowInr, 300);
  assert.equal(m.estimatedRtoSaved.highInr, 400);
  assert.match(m.estimatedRtoSaved.assumption, /Estimate only/i);

  assert.equal(m.byLanguage.ta.total, 1);
  assert.equal(m.byLanguage.ta.pending, 1);
  assert.equal(m.byLanguage.hi.total, 1);
  assert.equal(m.byLanguage.hi.rescued, 1);
  assert.equal(m.byLanguage.en.total, 4);
  assert.equal(m.byReason.CUSTOMER_NOT_REACHABLE.total, 4);
  assert.equal(m.byReason.CUSTOMER_REFUSED.failed, 1);
  assert.equal(m.byReason.ADDRESS_ISSUE.rescueRatePct, 100);

  assert.equal(data.chats.length, 7);
  const rowA = data.chats.find(x => x.awb === 'DLVA100001');
  assert.equal(rowA.customerNameMasked, 'K**** S*****');
  assert.equal(rowA.phoneMasked, '••••••1521');
  assert.equal(rowA.orderValue, 399);
  assert.equal(rowA.paymentMode, 'COD');
  assert.equal(rowA.language, 'en');
  assert.equal(rowA.reason, 'CUSTOMER_NOT_REACHABLE');
  assert.equal(rowA.rescueStatus, 'pending');
  assert.ok(Date.parse(rowA.lastUpdatedAt) >= Date.parse(rowA.startedAt));
  assert.ok(!Number.isNaN(Date.parse(rowA.lastUpdatedAt)));
  const rowB = data.chats.find(x => x.awb === 'DLVB100002');
  assert.equal(rowB.paymentMode, 'PREPAID');
  assert.equal(rowB.orderValue, 749);
  assert.equal(rowB.rescueStatus, 'rescued');
  assert.equal(rowB.brand, 'Plum');
  assert.ok(Date.parse(rowB.lastUpdatedAt) > Date.parse(rowB.startedAt));

  const text = JSON.stringify(data);
  for (const secret of ['9167021521', 'Kavya Sharma', 'Sneha Yadav', '9333333399', 'ops-key', '"phoneHash"', '"key"', '"customerName"', '"reminder"']) {
    assert.ok(!text.includes(secret), `must not expose ${secret}`);
  }

  // Search, filters and sort.
  let r = await (await opsGet(base, '/api/ops?q=100004')).json();
  assert.deepEqual(r.chats.map(x => x.awb), ['DLVD100004']);
  assert.equal(r.pagination.total, 1);

  r = await (await opsGet(base, '/api/ops?status=rescued')).json();
  assert.equal(r.pagination.total, 2);
  assert.ok(r.chats.every(x => x.rescueStatus === 'rescued'));

  r = await (await opsGet(base, '/api/ops?status=escalated')).json();
  assert.deepEqual(r.chats.map(x => x.awb), ['DLVG100007']);

  r = await (await opsGet(base, '/api/ops?language=hi')).json();
  assert.deepEqual(r.chats.map(x => x.awb), ['DLVB100002']);

  r = await (await opsGet(base, '/api/ops?reason=CUSTOMER_REFUSED')).json();
  assert.deepEqual(r.chats.map(x => x.awb), ['DLVF100006']);
  assert.equal(r.chats[0].rescueStatus, 'failed');

  r = await (await opsGet(base, '/api/ops?payment=PREPAID')).json();
  assert.deepEqual(r.chats.map(x => x.awb), ['DLVB100002']);

  // Sort order is by latest activity.
  r = await (await opsGet(base, '/api/ops?sort=latest&pageSize=50')).json();
  const latestTimes = r.chats.map(x => Date.parse(x.lastUpdatedAt));
  assert.deepEqual(latestTimes, [...latestTimes].sort((x, y) => y - x));
  r = await (await opsGet(base, '/api/ops?sort=oldest&pageSize=50')).json();
  const oldestTimes = r.chats.map(x => Date.parse(x.lastUpdatedAt));
  assert.deepEqual(oldestTimes, [...oldestTimes].sort((x, y) => x - y));

  // Pagination.
  r = await (await opsGet(base, '/api/ops?page=2&pageSize=2')).json();
  assert.equal(r.chats.length, 2);
  assert.equal(r.pagination.page, 2);
  assert.equal(r.pagination.total, 7);
  assert.equal(r.pagination.totalPages, 4);

  // Bad inputs are rejected with 400.
  for (const q of ['status=bogus', 'language=fr', 'payment=CASH', 'sort=bad', 'page=0', 'pageSize=abc', 'pageSize=500']) {
    const bad = await opsGet(base, '/api/ops?' + q);
    assert.equal(bad.status, 400, q);
    assert.ok((await bad.json()).error);
  }
});

test('conversation viewer shows masked history, language and shipment timeline', async t => {
  const { base, fake } = await startServer(t);
  const a = await createViaWebhook(base, fake, {
    awb: 'DLVVIEW0001', reason_code: 'ADDRESS_ISSUE', preferred_language: 'en',
    name: 'Kavya Sharma', phone: '9167021521',
  });
  await say(base, a.id, 'The address is wrong. It is Flat 302, Shanti Apartments, Sector 21, near SBI ATM, pincode 560038');

  assert.equal((await fetch(`${base}/api/ops/conversations/${a.id}`)).status, 401);
  assert.equal((await opsGet(base, '/api/ops/conversations/does-not-exist')).status, 404);

  const res = await opsGet(base, `/api/ops/conversations/${a.id}`);
  assert.equal(res.status, 200);
  const c = await res.json();
  assert.equal(c.awb, 'DLVVIEW0001');
  assert.equal(c.customerNameMasked, 'K**** S*****');
  assert.equal(c.phoneMasked, '••••••1521');
  assert.equal(c.language, 'en');
  assert.equal(c.pendingKind, 'address');
  assert.ok(c.timeline.length >= 4);
  assert.ok(c.timeline.some(e => e.type === 'ndr_received'));
  assert.ok(c.timeline.some(e => e.type === 'conversation_started'));
  const customerMsg = c.timeline.find(e => e.type === 'customer_message');
  const agentMsg = c.timeline.find(e => e.type === 'agent_message');
  assert.ok(customerMsg);
  assert.ok(agentMsg);
  assert.equal(customerMsg.text, '[ADDRESS]');
  assert.equal(customerMsg.lang, 'en');
  assert.ok(agentMsg.text.length > 0);
  assert.ok(agentMsg.lang === 'en');

  const raw = JSON.stringify(c);
  for (const secret of ['9167021521', 'Kavya Sharma', 'Flat 302', 'Shanti Apartments', '560038', '"key"', '"phoneHash"', '"customerName"', '"pending"', '"draft"']) {
    assert.ok(!raw.includes(secret), `must not expose ${secret}`);
  }

  // Existing shipment timeline route keeps its shape and merges the same events.
  const tl = await opsGet(base, `/api/ops/shipments/${a.awb}/timeline`);
  assert.equal(tl.status, 200);
  const tlData = await tl.json();
  assert.equal(tlData.awb, 'DLVVIEW0001');
  assert.ok(Array.isArray(tlData.timeline));
  assert.ok(tlData.timeline.some(e => e.type === 'ndr_received'));
  assert.ok(tlData.timeline.some(e => e.type === 'agent_message'));
  assert.ok(!JSON.stringify(tlData).includes('9167021521'));
});

test('human takeover pauses AI replies, allows manual messages, records events and releases back', async t => {
  const { base, fake, logs } = await startServer(t);
  const a = await createViaWebhook(base, fake, {
    awb: 'DLVTAKE0001', reason_code: 'CUSTOMER_NOT_REACHABLE', preferred_language: 'en',
    name: 'Kavya Sharma', phone: '9167021521',
  });

  // Sending a manual message requires takeover first.
  let res = await opsPost(base, `/api/ops/conversations/${a.id}/messages`, { text: 'Hello from support' });
  assert.equal(res.status, 409);

  // Invalid input is rejected.
  res = await opsPost(base, `/api/ops/conversations/${a.id}/takeover`, { by: 'x'.repeat(61) });
  assert.equal(res.status, 400);
  res = await opsPost(base, '/api/ops/conversations/missing-id/takeover', {});
  assert.equal(res.status, 404);
  res = await opsPost(base, `/api/ops/conversations/${a.id}/release`, {});
  assert.equal(res.status, 409);

  // Takeover.
  res = await opsPost(base, `/api/ops/conversations/${a.id}/takeover`, { by: 'ops' });
  assert.equal(res.status, 200);
  let c = await res.json();
  assert.equal(c.status, 'human');
  assert.equal(c.rescueStatus, 'human_takeover');
  assert.equal(c.takeoverActive, true);
  assert.equal(c.takeoverBy, 'ops');
  assert.ok(c.timeline.some(e => e.type === 'human_takeover' && e.from === 'system'));
  const agentCountBefore = c.timeline.filter(e => e.type === 'agent_message').length;

  // Empty or oversized message is rejected.
  res = await opsPost(base, `/api/ops/conversations/${a.id}/messages`, { text: '   ' });
  assert.equal(res.status, 400);
  res = await opsPost(base, `/api/ops/conversations/${a.id}/messages`, { text: 'a'.repeat(4001) });
  assert.equal(res.status, 400);

  // Manual reply.
  res = await opsPost(base, `/api/ops/conversations/${a.id}/messages`, { text: 'Hello, I am from Dellivery support. I will help you.' });
  assert.equal(res.status, 200);
  c = await res.json();
  assert.ok(c.timeline.some(e => e.type === 'ops_message' && e.from === 'ops' && /Dellivery support/.test(e.text)));

  // Customer writes while takeover is active: AI must stay silent.
  const paused = await say(base, a.id, 'tomorrow morning');
  assert.deepEqual(paused.messages, []);
  c = await (await opsGet(base, `/api/ops/conversations/${a.id}`)).json();
  assert.equal(c.status, 'human');
  assert.equal(c.takeoverActive, true);
  assert.equal(c.pendingKind, null);
  assert.equal(c.timeline.filter(e => e.type === 'agent_message').length, agentCountBefore);
  assert.ok(c.timeline.some(e => e.type === 'customer_message' && e.text === 'tomorrow morning'));

  // Return control to the AI.
  res = await opsPost(base, `/api/ops/conversations/${a.id}/release`, {});
  assert.equal(res.status, 200);
  c = await res.json();
  assert.equal(c.status, 'open');
  assert.equal(c.takeoverActive, false);
  assert.equal(c.takeoverBy, null);
  assert.ok(c.timeline.some(e => e.type === 'takeover_released'));
  assert.equal(c.lastAction, null);

  // AI works again after release.
  const resumed = await say(base, a.id, 'tomorrow morning');
  assert.ok(resumed.messages.length > 0);
  c = await (await opsGet(base, `/api/ops/conversations/${a.id}`)).json();
  assert.equal(c.pendingKind, 'reattempt');
  assert.ok(c.timeline.filter(e => e.type === 'agent_message').length > agentCountBefore);

  // Closed conversations cannot be taken over.
  const b = await createViaWebhook(base, fake, {
    awb: 'DLVTAKE0002', reason_code: 'CUSTOMER_NOT_REACHABLE', preferred_language: 'en',
  });
  await say(base, b.id, 'tomorrow evening');
  await say(base, b.id, 'yes');
  res = await opsPost(base, `/api/ops/conversations/${b.id}/takeover`, {});
  assert.equal(res.status, 409);
  res = await opsPost(base, `/api/ops/conversations/${a.id}/release`, {});
  assert.equal(res.status, 409, 'cannot release when AI already has control');

  // Old alias path still works and accepts an optional first message.
  const d = await createViaWebhook(base, fake, {
    awb: 'DLVTAKE0003', reason_code: 'CUSTOMER_NOT_REACHABLE', preferred_language: 'hi',
  });
  res = await opsPost(base, `/api/ops/${d.id}/takeover`, { text: 'Namaste, main support se hoon.' });
  assert.equal(res.status, 200);
  c = await res.json();
  assert.equal(c.takeoverActive, true);
  assert.ok(c.timeline.some(e => e.type === 'ops_message' && /support se hoon/.test(e.text)));

  // Server logs do not leak raw PII or tokens.
  for (const secret of ['9167021521', 'Kavya Sharma', 'ops-key', 'ops-test']) {
    assert.ok(!logs().includes(secret), `logs must not include ${secret}`);
  }
});

test('eval endpoints stay hidden when ENABLE_EVAL is not true', async t => {
  const { base } = await startServer(t, { enableEval: false });
  const res = await fetch(`${base}/api/eval/conversations`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ awb: 'DLVX1', tms_api_key: 'k' }),
  });
  assert.equal(res.status, 401);
  const withToken = await fetch(`${base}/api/eval/conversations`, {
    method: 'POST',
    headers: { ...authHeaders(), 'Content-Type': 'application/json' },
    body: JSON.stringify({ awb: 'DLVX1', tms_api_key: 'k' }),
  });
  assert.equal(withToken.status, 404);
});

test('bad JSON and invalid webhook payloads return 400', async t => {
  const { base } = await startServer(t);
  let res = await fetch(`${base}/api/webhooks/ndr`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{bad json',
  });
  assert.equal(res.status, 400);
  res = await fetch(`${base}/api/webhooks/ndr`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ data: {} }),
  });
  assert.equal(res.status, 400);
  res = await fetch(`${base}/api/ops/conversations/x/takeover`, {
    method: 'POST', headers: { ...authHeaders(), 'Content-Type': 'application/json' }, body: 'not json',
  });
  assert.equal(res.status, 400);
});

test('public UI files contain no secrets and the source has no innerHTML', () => {
  const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  const js = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  assert.ok(!html.includes('innerHTML'));
  assert.ok(!js.includes('innerHTML'));
  assert.ok(!js.includes('document.write'));
  assert.ok(!/api\/eval/.test(html + js));
});

test('fake TMS fixed port supports real client operations and server accepts HOST', async t => {
  const port = await freePort();
  const fake = await startFakeTms({ port });
  t.after(() => fake.close());
  assert.equal(fake.url, `http://127.0.0.1:${port}`);
  const awb = fake.addNdr({ awb: 'DLVLOCAL0001', name: 'Asha Local Test', phone: '9000000001' });

  const poll = await (await fetch(`${fake.url}/v1/ndr?status=open&page=1&per_page=50`)).json();
  assert.equal(poll.data.length, 1);
  assert.equal(poll.data[0].awb, awb);
  const shipment = await (await fetch(`${fake.url}/v1/shipments/${awb}`)).json();
  assert.equal(shipment.status, 'NDR');
  const pin = await (await fetch(`${fake.url}/v1/pincodes/400013`)).json();
  assert.equal(pin.serviceable, true);

  const body = JSON.stringify({ date: '2026-12-22', slot: 'morning' });
  const headers = { 'Content-Type': 'application/json', 'Idempotency-Key': 'local-k1' };
  const w1 = await fetch(`${fake.url}/v1/shipments/${awb}/reattempt`, { method: 'POST', headers, body });
  assert.equal(w1.status, 200);
  const w2 = await fetch(`${fake.url}/v1/shipments/${awb}/reattempt`, { method: 'POST', headers, body });
  assert.equal(w2.status, 200);
  assert.equal(w2.headers.get('idempotent-replay'), 'true');
  assert.equal(fake.writes.length, 1);

  const { base } = await startServer(t, { enableEval: false, host: '127.0.0.1' });
  assert.equal((await fetch(base + '/')).status, 200);
  assert.equal((await opsGet(base, '/api/ops')).status, 200);
});
