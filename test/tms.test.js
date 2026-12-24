import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { tms, allNdr, idemKey } from '../src/tms.js';

async function withServer(handler, fn) {
  const srv = http.createServer(handler);
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const prev = process.env.TMS_URL;
  process.env.TMS_URL = `http://127.0.0.1:${srv.address().port}`;
  try {
    return await fn();
  } finally {
    if (prev === undefined) delete process.env.TMS_URL;
    else process.env.TMS_URL = prev;
    await new Promise(r => srv.close(r));
  }
}

const readBody = req => new Promise(r => {
  let s = '';
  req.on('data', d => { s += d; });
  req.on('end', () => r(s));
});

test('idemKey is stable and depends on body', () => {
  const a = idemKey('AWB1', 'reattempt', { date: '2026-12-22', slot: 'evening' });
  assert.equal(a, idemKey('AWB1', 'reattempt', { date: '2026-12-22', slot: 'evening' }));
  assert.notEqual(a, idemKey('AWB1', 'reattempt', { date: '2026-12-22', slot: 'morning' }));
});

test('retries 5xx with the same Idempotency-Key', async () => {
  let calls = 0;
  const keys = [];
  await withServer(async (req, res) => {
    calls++;
    keys.push(req.headers['idempotency-key']);
    await readBody(req);
    if (calls < 3) { res.writeHead(503, { 'Content-Type': 'application/json' }); return res.end('{"error":{"message":"flaky"}}'); }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end('{"status":"REATTEMPT_SCHEDULED"}');
  }, async () => {
    const r = await tms('key-retry', '/v1/shipments/AWB1/reattempt',
      { body: { date: '2026-12-22', slot: 'evening' }, idem: 'idem-1', backoffMs: 2 });
    assert.equal(r.status, 'REATTEMPT_SCHEDULED');
  });
  assert.equal(calls, 3);
  assert.deepEqual(keys, ['idem-1', 'idem-1', 'idem-1']);
});

test('honours Retry-After on 429', async () => {
  let calls = 0;
  await withServer(async (req, res) => {
    calls++;
    if (calls === 1) {
      res.writeHead(429, { 'Retry-After': '1', 'Content-Type': 'application/json' });
      return res.end('{"error":{"code":"RATE_LIMITED"}}');
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end('{"data":[]}');
  }, async () => {
    const t0 = Date.now();
    await tms('key-429', '/v1/ndr');
    assert.ok(Date.now() - t0 >= 900, 'waited for Retry-After');
  });
  assert.equal(calls, 2);
});

test('does not retry non-retryable 4xx and keeps error code', async () => {
  let calls = 0;
  await withServer(async (req, res) => {
    calls++;
    res.writeHead(422, { 'Content-Type': 'application/json' });
    res.end('{"error":{"code":"NOT_SERVICEABLE","message":"We do not deliver to this pincode"}}');
  }, async () => {
    await assert.rejects(
      tms('key-422', '/v1/shipments/AWB1/address',
        { body: { line1: 'x', city: 'y', pincode: '000000' }, idem: 'idem-2', backoffMs: 2 }),
      /TMS 422 NOT_SERVICEABLE/
    );
  });
  assert.equal(calls, 1);
});

test('writes require an Idempotency-Key', async () => {
  await assert.rejects(
    tms('key-no-idem', '/v1/shipments/AWB1/opt-out', { body: {} }),
    /Idempotency-Key required/
  );
});

test('lost write response: reads back the shipment and confirms the write', async () => {
  let posts = 0, gets = 0;
  await withServer((req, res) => {
    if (req.method === 'POST') {
      posts++;
      return req.socket.destroy(); // response lost
    }
    gets++;
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      awb: 'AWB1', status: 'REATTEMPT_SCHEDULED',
      next_attempt: { date: '2026-12-22', slot: 'evening' },
    }));
  }, async () => {
    const r = await tms('key-lost', '/v1/shipments/AWB1/reattempt',
      { body: { date: '2026-12-22', slot: 'evening' }, idem: 'idem-3', tries: 1, backoffMs: 2 });
    assert.equal(r.status, 'REATTEMPT_SCHEDULED');
  });
  assert.equal(posts, 1);
  assert.equal(gets, 1);
});

test('lost write response that did not land still fails', async () => {
  await withServer((req, res) => {
    if (req.method === 'POST') return req.socket.destroy();
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ awb: 'AWB1', status: 'NDR', next_attempt: null }));
  }, async () => {
    await assert.rejects(
      tms('key-lost-2', '/v1/shipments/AWB1/reattempt',
        { body: { date: '2026-12-22', slot: 'evening' }, idem: 'idem-4', tries: 1, backoffMs: 2 }),
      /TMS unavailable/
    );
  });
});

test('500s retry with the same key and apply the write once', async () => {
  let posts = 0;
  const keys = [];
  const applied = new Map();
  await withServer(async (req, res) => {
    posts += 1;
    const key = req.headers['idempotency-key'];
    keys.push(key);
    const body = JSON.parse((await readBody(req)) || '{}');
    if (!applied.has(key)) {
      applied.set(key, { awb: 'AWB1', status: 'REATTEMPT_SCHEDULED', next_attempt: body });
      res.writeHead(500, { 'Content-Type': 'application/json' });
      return res.end('{"error":{"message":"temporary"}}');
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(applied.get(key)));
  }, async () => {
    const r = await tms('key-500', '/v1/shipments/AWB1/reattempt',
      { body: { date: '2026-12-22', slot: 'evening' }, idem: 'idem-500', backoffMs: 1 });
    assert.equal(r.status, 'REATTEMPT_SCHEDULED');
  });
  assert.equal(posts, 2);
  assert.deepEqual(keys, ['idem-500', 'idem-500']);
  assert.equal(applied.size, 1, 'only one reschedule applied');
});

test('429 on a write retries after Retry-After and applies the write once', async () => {
  let posts = 0;
  const keys = [];
  const applied = new Map();
  await withServer(async (req, res) => {
    posts += 1;
    const key = req.headers['idempotency-key'];
    keys.push(key);
    if (posts === 1) {
      await readBody(req);
      res.writeHead(429, { 'Retry-After': '0', 'Content-Type': 'application/json' });
      return res.end('{"error":{"code":"RATE_LIMITED"}}');
    }
    const body = JSON.parse((await readBody(req)) || '{}');
    if (!applied.has(key)) applied.set(key, { awb: 'AWB1', status: 'REATTEMPT_SCHEDULED', next_attempt: body });
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(applied.get(key)));
  }, async () => {
    const r = await tms('key-429-write', '/v1/shipments/AWB1/reattempt',
      { body: { date: '2026-12-22', slot: 'evening' }, idem: 'idem-429', backoffMs: 1 });
    assert.equal(r.status, 'REATTEMPT_SCHEDULED');
  });
  assert.equal(posts, 2);
  assert.deepEqual(keys, ['idem-429', 'idem-429']);
  assert.equal(applied.size, 1, 'only one reschedule applied');
});

test('timeout on a write retries the same key and applies the write once', async () => {
  let posts = 0;
  const keys = [];
  const applied = new Map();
  await withServer(async (req, res) => {
    posts += 1;
    const key = req.headers['idempotency-key'];
    keys.push(key);
    const body = JSON.parse((await readBody(req)) || '{}');
    if (!applied.has(key)) applied.set(key, { awb: 'AWB1', status: 'REATTEMPT_SCHEDULED', next_attempt: body });
    const out = JSON.stringify(applied.get(key));
    if (posts === 1) {
      setTimeout(() => {
        try { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(out); } catch {}
      }, 150);
      return; // the client times out before this reply
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(out);
  }, async () => {
    const r = await tms('key-timeout', '/v1/shipments/AWB1/reattempt',
      { body: { date: '2026-12-22', slot: 'evening' }, idem: 'idem-timeout', tries: 3, timeoutMs: 40, backoffMs: 1 });
    assert.equal(r.status, 'REATTEMPT_SCHEDULED');
  });
  assert.equal(posts, 2);
  assert.deepEqual(keys, ['idem-timeout', 'idem-timeout']);
  assert.equal(applied.size, 1, 'only one reschedule applied');
});

test('lost response on an applied write retries the same key and applies the write once', async () => {
  let posts = 0;
  const keys = [];
  const applied = new Map();
  await withServer(async (req, res) => {
    posts += 1;
    const key = req.headers['idempotency-key'];
    keys.push(key);
    const body = JSON.parse((await readBody(req)) || '{}');
    if (!applied.has(key)) applied.set(key, { awb: 'AWB1', status: 'REATTEMPT_SCHEDULED', next_attempt: body });
    if (posts === 1) return req.socket.destroy(); // write applied, reply lost
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(applied.get(key)));
  }, async () => {
    const r = await tms('key-lost-retry', '/v1/shipments/AWB1/reattempt',
      { body: { date: '2026-12-22', slot: 'evening' }, idem: 'idem-lost-retry', tries: 2, backoffMs: 1 });
    assert.equal(r.status, 'REATTEMPT_SCHEDULED');
  });
  assert.equal(posts, 2);
  assert.deepEqual(keys, ['idem-lost-retry', 'idem-lost-retry']);
  assert.equal(applied.size, 1, 'only one reschedule applied');
});

test('allNdr paginates with next_page and data', async () => {
  const pages = [];
  await withServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    pages.push([u.searchParams.get('page'), u.searchParams.get('per_page')]);
    const page = Number(u.searchParams.get('page'));
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      data: [{ awb: `AWB${page}` }],
      page,
      next_page: page < 3 ? page + 1 : null,
    }));
  }, async () => {
    const rows = await allNdr('key-page');
    assert.deepEqual(rows.map(r => r.awb), ['AWB1', 'AWB2', 'AWB3']);
  });
  assert.deepEqual(pages, [['1', '50'], ['2', '50'], ['3', '50']]);
});

test('limits requests per minute per key', async () => {
  process.env.TMS_RPM = '2';
  process.env.TMS_WINDOW_MS = '400';
  let calls = 0;
  try {
    await withServer((req, res) => {
      calls++;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('{"data":[]}');
    }, async () => {
      const t0 = Date.now();
      for (let i = 0; i < 3; i++) await tms('key-limit', '/v1/ndr');
      assert.ok(Date.now() - t0 >= 300, 'third call waits for the window');
    });
  } finally {
    delete process.env.TMS_RPM;
    delete process.env.TMS_WINDOW_MS;
  }
  assert.equal(calls, 3);
});
