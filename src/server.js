import './env.js';
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { start, reply, log, startReminderSweeper } from './agent.js';
import { store, setStore } from './store.js';
import { createMongoStore } from './mongo-store.js';
import { intakeNdr } from './intake.js';
import { startPoller } from './poller.js';

const { PORT = 3000, ENABLE_EVAL, OPS_TOKEN, WEBHOOK_SECRET, MONGODB_URI, MONGO_PREFIX } = process.env;
const view = ({ key, phoneHash, reminder, customerName, _id, ...c }) => c;
const RESCUED = new Set(['reattempt', 'address_update', 'prepaid']);

if (MONGODB_URI) {
  try {
    const mongo = await createMongoStore({ uri: MONGODB_URI, prefix: MONGO_PREFIX || '' });
    setStore(mongo);
    console.log(`store: MongoDB (${mongo.dbName})`);
  } catch (e) {
    console.error('MongoDB connection failed: ' + String(e?.message || 'unknown').replace(/mongodb(\+srv)?:\/\/\S+/gi, 'mongodb://<hidden>'));
    process.exit(1);
  }
} else {
  console.log('store: memory (MONGODB_URI not set)');
}

function webhookAuthorized(req, url) {
  if (!WEBHOOK_SECRET) return true;
  const h = req.headers['x-webhook-secret'] || req.headers['x-tms-secret'];
  return h === WEBHOOK_SECRET || url.searchParams.get('secret') === WEBHOOK_SECRET;
}

const server = http.createServer(async (req, res) => {
  const send = (code, data) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(data)); };
  try {
    let raw = '';
    for await (const x of req) { raw += x; if (raw.length > 1e5) return send(413, {}); }
    const body = raw ? JSON.parse(raw) : {};
    const url = new URL(req.url, 'http://x');
    const path = url.pathname;

    if (path === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      return res.end(await readFile(new URL('../public/index.html', import.meta.url)));
    }

    // TMS webhook (drops events sometimes; the poller covers gaps and dedupe is shared).
    if (req.method === 'POST' && path === '/api/webhooks/ndr') {
      if (!webhookAuthorized(req, url)) return send(401, {});
      const wrapped = body?.data?.ndr || body?.ndr || body?.data || body;
      const ndr = Array.isArray(wrapped) ? wrapped[0] : wrapped;
      if (!ndr || !ndr.awb) return send(400, { error: 'awb is required' });
      try {
        const r = await intakeNdr({ ndr, source: 'webhook' });
        return send(200, { ok: true, created: r.created, conversation_id: r.conversationId });
      } catch (e) {
        console.error('webhook error: ' + (e?.message || 'unknown'));
        return send(503, { error: 'intake failed' });
      }
    }

    // Eval routes: keep paths and response shapes exactly.
    if (ENABLE_EVAL === 'true' && req.method === 'POST') {
      if (path === '/api/eval/conversations') return send(200, await start(body.awb, body.tms_api_key));
      const m = path.match(/^\/api\/eval\/conversations\/([\w-]+)\/messages$/);
      if (m) {
        const c = await store.getConversation(m[1]);
        return c ? send(200, { messages: await reply(c, String(body.text || '')) }) : send(404, {});
      }
    }

    if (!OPS_TOKEN || req.headers.authorization !== `Bearer ${OPS_TOKEN}`) return send(401, {});

    if (path === '/api/ops') {
      const all = await store.listConversations();
      const saved = all.filter(c => RESCUED.has(c.outcome)).length;
      const within30 = all.filter(c => c.contactedWithin30m).length;
      return send(200, {
        metrics: {
          contacted: all.length,
          resolved: all.filter(c => c.outcome).length,
          rescuedPct: all.length ? Math.round(saved * 100 / all.length) : 0,
          contactedWithin30m: within30,
          within30mPct: all.length ? Math.round(within30 * 100 / all.length) : 0,
        },
        chats: all.map(view),
      });
    }

    // Per-shipment timeline: shipment events plus every conversation timeline entry for that AWB.
    const tl = path.match(/^\/api\/(?:ops\/)?shipments\/([^/]+)\/timeline$/);
    if (tl && req.method === 'GET') {
      const awb = decodeURIComponent(tl[1]);
      const [events, convs] = await Promise.all([
        store.getShipmentEvents(awb),
        store.listConversationsByAwb(awb),
      ]);
      const timeline = [];
      for (const e of events) timeline.push({ ...e });
      for (const c of convs) {
        for (const entry of c.timeline || []) {
          const type = entry.from === 'customer' ? 'customer_message'
            : entry.from === 'agent' ? 'agent_message'
            : entry.from === 'tms' ? 'tms_write' : entry.from;
          timeline.push({ at: entry.at, type, from: entry.from, text: entry.text, conversation_id: c.id });
        }
      }
      timeline.sort((a, b) => String(a.at || '').localeCompare(String(b.at || '')));
      return send(200, { awb, timeline });
    }

    const t = path.match(/^\/api\/ops\/([\w-]+)\/takeover$/);
    if (t && req.method === 'POST') {
      const c = await store.getConversation(t[1]);
      if (c) {
        c.status = 'human';
        if (body.text) log(c, 'ops', body.text);
        await store.saveConversation(c);
        return send(200, view(c));
      }
    }
    send(404, {});
  } catch (e) { console.error(e.message); send(500, { error: 'server error' }); }
});

server.listen(PORT, () => {
  startReminderSweeper(); // sends reminders that became due while the service was down
  startPoller();
});
