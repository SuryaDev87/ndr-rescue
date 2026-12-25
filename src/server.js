import './env.js';
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import {
  start, reply, startReminderSweeper,
  takeOverConversation, sendOpsMessage, releaseConversation,
} from './agent.js';
import { store, setStore } from './store.js';
import { createMongoStore } from './mongo-store.js';
import { intakeNdr, defaultTmsKey } from './intake.js';
import { tms } from './tms.js';
import { startPoller } from './poller.js';
import { clientIp, checkPublicRateLimit } from './limits.js';
import {
  aggregate, parseOpsQuery, queryOps, serializeSummary, buildTimeline, badRequest,
} from './ops.js';

const { PORT = 3000, HOST, ENABLE_EVAL, OPS_TOKEN, WEBHOOK_SECRET, MONGODB_URI, MONGO_PREFIX } = process.env;

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
};

const PUBLIC_FILES = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/index.html', ['index.html', 'text/html; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/styles.css', ['styles.css', 'text/css; charset=utf-8']],
  ['/chat', ['chat.html', 'text/html; charset=utf-8']],
  ['/chat.html', ['chat.html', 'text/html; charset=utf-8']],
  ['/chat.js', ['chat.js', 'text/javascript; charset=utf-8']],
  ['/chat.css', ['chat.css', 'text/css; charset=utf-8']],
]);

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

function chatMessages(c) {
  return (c.timeline || [])
    .filter(e => e.from === 'customer' || e.from === 'agent' || e.from === 'ops')
    .map(e => ({ from: e.from === 'customer' ? 'customer' : 'agent', text: e.text, at: e.at }));
}

async function conversationDetail(c) {
  const [events, convs] = await Promise.all([
    store.getShipmentEvents(c.awb),
    store.listConversationsByAwb(c.awb),
  ]);
  const timeline = buildTimeline(events, convs);
  return {
    ...serializeSummary(c),
    pendingKind: c.pending?.kind || c.draft?.kind || null,
    takenOverAt: c.takenOverAt ? new Date(c.takenOverAt).toISOString() : null,
    releasedAt: c.releasedAt ? new Date(c.releasedAt).toISOString() : null,
    endedAt: c.endedAt ? new Date(c.endedAt).toISOString() : null,
    contactedAt: c.contactedAt ? new Date(c.contactedAt).toISOString() : null,
    llmCalls: c.llmCalls || 0,
    tokens: c.tokens || { input: 0, output: 0 },
    costInr: c.costInr || 0,
    timeline,
  };
}

if (process.env.NOW_OVERRIDE) {
  console.warn('warning: NOW_OVERRIDE is set; date rules use a fixed clock (do not set this in production)');
}
if (ENABLE_EVAL === 'true') {
  // Required by the contest on the live deployment. See SECURITY.md for the accepted risk.
  console.warn('warning: ENABLE_EVAL=true exposes /api/eval/* without OPS_TOKEN (see SECURITY.md)');
}

const server = http.createServer(async (req, res) => {
  const send = (code, data, extraHeaders = {}) => {
    res.writeHead(code, {
      ...SECURITY_HEADERS,
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...extraHeaders,
    });
    res.end(JSON.stringify(data));
  };
  try {
    let raw = '';
    for await (const x of req) { raw += x; if (raw.length > 1e5) return send(413, { error: 'payload too large' }); }
    let body = {};
    if (raw) {
      try { body = JSON.parse(raw); } catch { return send(400, { error: 'invalid JSON body' }); }
      if (!body || typeof body !== 'object' || Array.isArray(body)) return send(400, { error: 'JSON body must be an object' });
    }
    const url = new URL(req.url, 'http://x');
    const path = url.pathname;

    // Per-IP rate limit on the public chat page and chat API. Eval stays open for automated tests.
    const limited = path === '/chat' || path === '/chat.html' || path.startsWith('/api/chat/');
    if (limited) {
      const rl = checkPublicRateLimit(clientIp(req));
      if (!rl.allowed) {
        return send(429, { error: 'too many requests' }, { 'Retry-After': String(rl.retryAfterSec) });
      }
    }

    if (req.method === 'GET' && PUBLIC_FILES.has(path)) {
      const [file, type] = PUBLIC_FILES.get(path);
      const content = await readFile(new URL(`../public/${file}`, import.meta.url));
      res.writeHead(200, {
        ...SECURITY_HEADERS,
        'Content-Type': type,
        'Cache-Control': 'no-store',
      });
      return res.end(content);
    }

    // TMS webhook (drops events sometimes; the poller covers gaps and dedupe is shared).
    if (req.method === 'POST' && path === '/api/webhooks/ndr') {
      if (!webhookAuthorized(req, url)) return send(401, { error: 'unauthorized' });
      const wrapped = body?.data?.ndr || body?.ndr || body?.data || body;
      const ndr = Array.isArray(wrapped) ? wrapped[0] : wrapped;
      if (!ndr || typeof ndr !== 'object' || !ndr.awb || typeof ndr.awb !== 'string') {
        return send(400, { error: 'awb is required' });
      }
      try {
        const r = await intakeNdr({ ndr, source: 'webhook' });
        return send(200, { ok: true, created: r.created, conversation_id: r.conversationId });
      } catch (e) {
        console.error('webhook error: ' + (e?.message || 'unknown'));
        return send(503, { error: 'intake failed' });
      }
    }

    // Customer chat page API. Public on purpose: customers have no ops token.
    // All TMS calls go through src/tms.js and use the server-side TMS key.
    if (path === '/api/chat/start' && req.method === 'POST') {
      const awb = typeof body.awb === 'string' ? body.awb.trim() : '';
      if (!awb || awb.length > 64 || !/^[A-Za-z0-9_-]+$/.test(awb)) throw badRequest('awb is required');
      // Reuse an active chat for the same AWB instead of creating a duplicate conversation.
      const open = (await store.listConversationsByAwb(awb))
        .filter(c => c.status !== 'closed')
        .sort((a, b) => new Date(b.startedAt || 0) - new Date(a.startedAt || 0))[0];
      if (open) {
        return send(200, { conversation_id: open.id, awb, messages: chatMessages(open) });
      }
      const key = defaultTmsKey();
      if (!key) return send(503, { error: 'chat is not configured' });
      try {
        const r = await tms(key, `/v1/ndr?awb=${encodeURIComponent(awb)}`);
        if (!((r.data || [])[0])) return send(404, { error: 'AWB not found' });
      } catch (e) {
        console.error('chat lookup error: ' + (e?.message || 'unknown'));
        return send(502, { error: 'could not reach TMS' });
      }
      const started = await start(awb, key);
      const at = new Date().toISOString();
      return send(200, {
        conversation_id: started.conversation_id,
        awb,
        messages: (started.messages || []).map(m => ({ from: 'agent', text: m.text, at })),
      });
    }
    const chatConv = path.match(/^\/api\/chat\/conversations\/([\w-]+)$/);
    if (chatConv && req.method === 'GET') {
      const c = await store.getConversation(chatConv[1]);
      if (!c) return send(404, { error: 'conversation not found' });
      return send(200, { conversation_id: c.id, awb: c.awb, status: c.status, messages: chatMessages(c) });
    }
    const chatMsg = path.match(/^\/api\/chat\/conversations\/([\w-]+)\/messages$/);
    if (chatMsg && req.method === 'POST') {
      const text = typeof body.text === 'string' ? body.text.trim() : '';
      if (!text) throw badRequest('text is required');
      if (text.length > 4000) throw badRequest('text is too long');
      const c = await store.getConversation(chatMsg[1]);
      if (!c) return send(404, { error: 'conversation not found' });
      const out = await reply(c, text);
      const fresh = await store.getConversation(chatMsg[1]);
      const at = new Date().toISOString();
      return send(200, {
        status: fresh?.status || c.status,
        messages: (out || []).map(m => ({ from: 'agent', text: m.text, at })),
      });
    }

    // Eval routes: keep paths and response shapes exactly. They are gated by ENABLE_EVAL only.
    if (ENABLE_EVAL === 'true' && req.method === 'POST') {
      if (path === '/api/eval/conversations') return send(200, await start(body.awb, body.tms_api_key));
      const m = path.match(/^\/api\/eval\/conversations\/([\w-]+)\/messages$/);
      if (m) {
        const c = await store.getConversation(m[1]);
        return c ? send(200, { messages: await reply(c, String(body.text || '')) }) : send(404, {});
      }
    }

    // Operations API and console actions need the ops token.
    const authorized = Boolean(OPS_TOKEN) && req.headers.authorization === `Bearer ${OPS_TOKEN}`;
    if (!authorized) return send(401, { error: 'unauthorized' });

    // Live dashboard list with filters, sort and pagination.
    if (req.method === 'GET' && path === '/api/ops') {
      const all = await store.listConversations();
      const filters = parseOpsQuery(url.searchParams);
      const { chats, pagination } = queryOps(all, filters);
      const pollingEnabled = process.env.POLL_ENABLED !== 'false';
      return send(200, {
        metrics: aggregate(all),
        chats: chats.map(serializeSummary),
        pagination,
        filters,
        pollingEnabled,
      });
    }

    // Per-shipment timeline: shipment events plus every conversation timeline entry for that AWB.
    const tl = path.match(/^\/api\/(?:ops\/)?shipments\/([^/]+)\/timeline$/);
    if (tl && req.method === 'GET') {
      let awb;
      try { awb = decodeURIComponent(tl[1]); } catch { return send(400, { error: 'invalid awb' }); }
      const [events, convs] = await Promise.all([
        store.getShipmentEvents(awb),
        store.listConversationsByAwb(awb),
      ]);
      return send(200, { awb, timeline: buildTimeline(events, convs) });
    }

    // Conversation viewer: safe conversation details with the merged shipment timeline.
    const conv = path.match(/^\/api\/ops\/conversations\/([\w-]+)$/);
    if (conv && req.method === 'GET') {
      const c = await store.getConversation(conv[1]);
      if (!c) return send(404, { error: 'conversation not found' });
      return send(200, await conversationDetail(c));
    }

    // Human takeover, manual reply and release back to the AI agent.
    const act = path.match(/^\/api\/ops\/(?:conversations\/)?([\w-]+)\/(takeover|messages|release)$/);
    if (act && req.method === 'POST') {
      const [, id, action] = act;
      if (action === 'takeover') {
        const by = body.by === undefined ? 'ops' : body.by;
        if (typeof by !== 'string' || by.trim().length > 60) throw badRequest('by must be a short string');
        const c = await takeOverConversation(id, by);
        if (!c) return send(404, { error: 'conversation not found' });
        // Backward-compatible: old takeover callers could include a first manual message.
        if (body.text !== undefined) {
          const text = typeof body.text === 'string' ? body.text.trim() : '';
          if (text.length > 4000) throw badRequest('text is too long');
          if (text) await sendOpsMessage(id, text);
        }
        const fresh = await store.getConversation(id);
        return send(200, await conversationDetail(fresh));
      }
      if (action === 'messages') {
        const text = typeof body.text === 'string' ? body.text.trim() : '';
        if (!text) throw badRequest('text is required');
        if (text.length > 4000) throw badRequest('text is too long');
        const c = await sendOpsMessage(id, text);
        if (!c) return send(404, { error: 'conversation not found' });
        return send(200, await conversationDetail(c));
      }
      if (action === 'release') {
        const c = await releaseConversation(id);
        if (!c) return send(404, { error: 'conversation not found' });
        return send(200, await conversationDetail(c));
      }
    }

    send(404, { error: 'not found' });
  } catch (e) {
    if (e?.status === 400) return send(400, { error: e.message || 'invalid request' });
    if (e?.status === 409) return send(409, { error: e.message || 'conflict' });
    console.error(e?.message || 'server error');
    send(500, { error: 'server error' });
  }
});

const onReady = () => {
  startReminderSweeper(); // sends reminders that became due while the service was down
  startPoller();
};
// Default (no HOST) keeps the existing all-interface bind used by Render.
// Set HOST=127.0.0.1 for local-only runs.
if (HOST) server.listen(PORT, HOST, onReady);
else server.listen(PORT, onReady);
