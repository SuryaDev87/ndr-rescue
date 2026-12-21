import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { start, reply, log } from './agent.js';
import { store } from './store.js';

const { PORT = 3000, ENABLE_EVAL, OPS_TOKEN } = process.env;
const view = ({ key, phoneHash, reminder, customerName, ...c }) => c;
const RESCUED = new Set(['reattempt', 'address_update', 'prepaid']);

http.createServer(async (req, res) => {
  const send = (code, data) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(data)); };
  try {
    let raw = '';
    for await (const x of req) { raw += x; if (raw.length > 1e5) return send(413, {}); }
    const body = raw ? JSON.parse(raw) : {};
    const path = req.url.split('?')[0];
    if (path === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      return res.end(await readFile(new URL('../public/index.html', import.meta.url)));
    }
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
      return send(200, {
        metrics: {
          contacted: all.length,
          resolved: all.filter(c => c.outcome).length,
          rescuedPct: all.length ? Math.round(saved * 100 / all.length) : 0,
        },
        chats: all.map(view),
      });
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
}).listen(PORT);
