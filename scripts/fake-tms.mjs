import http from 'node:http';

let globalSeq = 0;

// Small fake TMS. It mirrors the sandbox response fields used by the agent.
export async function startFakeTms({ pincodes = {}, port = 0 } = {}) {
  const shipments = new Map();
  const ndrs = new Map();
  const idem = new Map();
  const writes = [];
  const calls = [];

  const send = (res, code, data, headers = {}) => {
    res.writeHead(code, { 'Content-Type': 'application/json', ...headers });
    res.end(JSON.stringify(data));
  };
  const readBody = req => new Promise(r => {
    let s = '';
    req.on('data', d => { s += d; });
    req.on('end', () => r(s));
  });

  const server = http.createServer(async (req, res) => {
    const u = new URL(req.url, 'http://x');
    calls.push({ method: req.method, path: u.pathname, query: u.search });
    if (req.method === 'GET' && u.pathname === '/v1/ndr') {
      const awb = u.searchParams.get('awb');
      if (awb) {
        const n = ndrs.get(awb);
        if (!n) return send(res, 200, { data: [], page: 1, per_page: 1, total: 0, next_page: null });
        return send(res, 200, { data: [n], page: 1, per_page: 1, total: 1, next_page: null });
      }
      const all = [...ndrs.values()].filter(n => !u.searchParams.get('status') || (n.status || 'open') === u.searchParams.get('status'));
      const page = Number(u.searchParams.get('page') || 1);
      const per = Number(u.searchParams.get('per_page') || 50);
      const slice = all.slice((page - 1) * per, page * per);
      return send(res, 200, { data: slice, page, per_page: per, total: all.length, next_page: page * per < all.length ? page + 1 : null });
    }
    if (req.method === 'GET' && u.pathname.startsWith('/v1/pincodes/')) {
      const p = decodeURIComponent(u.pathname.split('/').pop());
      if (p in pincodes) return send(res, 200, { pincode: p, ...pincodes[p] });
      const ok = /^[1-9]\d{5}$/.test(p);
      // Unknown pincodes behave like the real endpoint: valid ones also return a city/state.
      return send(res, 200, { pincode: p, valid: ok, serviceable: ok, ...(ok ? { city: 'Test City', state: 'Test State' } : {}) });
    }
    if (req.method === 'GET' && u.pathname.startsWith('/v1/shipments/')) {
      const awb = decodeURIComponent(u.pathname.split('/')[3]);
      const s = shipments.get(awb);
      if (!s) return send(res, 404, { error: { code: 'NOT_FOUND', message: 'No such shipment' } });
      return send(res, 200, s);
    }
    if (req.method === 'POST' && u.pathname.startsWith('/v1/shipments/')) {
      const parts = u.pathname.split('/');
      const awb = decodeURIComponent(parts[3]);
      const action = parts[4];
      const key = req.headers['idempotency-key'];
      if (!key) return send(res, 400, { error: { code: 'MISSING_IDEMPOTENCY_KEY', message: 'Idempotency-Key required' } });
      const raw = await readBody(req);
      const body = raw ? JSON.parse(raw) : {};
      const replayKey = `${awb}:${key}`;
      if (idem.has(replayKey)) return send(res, 200, idem.get(replayKey), { 'idempotent-replay': 'true' });
      const s = shipments.get(awb);
      if (!s) return send(res, 404, { error: { code: 'NOT_FOUND', message: 'No such shipment' } });
      let out;
      if (action === 'reattempt') {
        s.status = 'REATTEMPT_SCHEDULED';
        s.next_attempt = { date: body.date, slot: body.slot };
        out = { ...s };
      } else if (action === 'address') {
        s.address = { line1: body.line1, landmark: body.landmark, city: body.city, pincode: body.pincode };
        out = { ...s };
      } else if (action === 'payment-mode') {
        s.payment_mode = 'PREPAID_PENDING';
        s.payment_link = `https://pay.test/${awb}`;
        out = { ...s };
      } else if (action === 'rto') {
        s.status = 'RTO_CONFIRMED';
        out = { ...s };
      } else if (action === 'opt-out') {
        s.opted_out = true;
        out = { ...s };
      } else {
        return send(res, 404, { error: { code: 'NOT_FOUND', message: 'Unknown action' } });
      }
      writes.push({ awb, action, body, idem: key });
      idem.set(replayKey, out);
      return send(res, 200, out);
    }
    send(res, 404, { error: { code: 'NOT_FOUND', message: 'No such route' } });
  });

  // Default port 0 keeps tests on an ephemeral port; a fixed port helps local manual runs.
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  const url = `http://127.0.0.1:${server.address().port}`;

  function addNdr({ awb, reason_code = 'CUSTOMER_NOT_REACHABLE', preferred_language = null, city = 'Mumbai', phone, name = 'Test User', attempted_at, payment_mode = 'COD', cod_amount = 499, order_value, brand = 'TestBrand' }) {
    const seq = ++globalSeq;
    const myAwb = awb || `DLVTEST${String(seq).padStart(4, '0')}`;
    const myPhone = phone || `90000${String(seq).padStart(5, '0')}`;
    const ndr = {
      ndr_id: `NDRTEST${seq}`,
      awb: myAwb,
      brand,
      reason_code,
      courier_remark: 'test',
      attempt_no: 1,
      attempted_at: attempted_at || new Date().toISOString(),
      payment_mode,
      cod_amount,
      ...(order_value !== undefined ? { order_value } : {}),
      customer: { name, phone: myPhone, preferred_language },
      address: { line1: '1 Test Road', city, pincode: '400013' },
      items: [{ sku: 'SKU1', name: 'Kurta', qty: 1 }],
      status: 'open',
    };
    ndrs.set(myAwb, ndr);
    shipments.set(myAwb, {
      awb: myAwb,
      brand,
      status: 'NDR',
      payment_mode,
      cod_amount,
      address: { line1: '1 Test Road', city, pincode: '400013' },
      next_attempt: null,
      opted_out: false,
      timeline: [{ at: new Date().toISOString(), event: 'DELIVERY_FAILED', detail: reason_code }],
    });
    return myAwb;
  }

  return {
    url,
    addNdr,
    writes,
    calls,
    shipments,
    ndrs,
    async close() { await new Promise(r => server.close(r)); },
  };
}
