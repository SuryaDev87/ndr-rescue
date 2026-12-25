import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { startFakeTms } from '../scripts/fake-tms.mjs';
import { claimsActionDone, isAllowedAgentReply, isAllowedDraft } from '../src/safety.js';
import { tpl } from '../src/messages.js';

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
  for (let i = 0; i < 100; i++) {
    if (child.exitCode !== null) throw new Error('server exited early');
    try {
      const r = await fetch(url);
      if (r.status) return;
    } catch {}
    await sleep(100);
  }
  throw new Error('server did not start');
}

async function startFakeGemini() {
  const requests = [];
  let replyObj = { intent: 'unclear', reply: 'What day works for you?' };
  const server = http.createServer(async (req, res) => {
    let raw = '';
    for await (const x of req) raw += x;
    requests.push({ url: req.url, body: raw });
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      candidates: [{ content: { parts: [{ text: JSON.stringify(replyObj) }] } }],
      usageMetadata: { promptTokenCount: 20, candidatesTokenCount: 10 },
    }));
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  return {
    url: `http://127.0.0.1:${server.address().port}/v1beta`,
    requests,
    setReply(v) { replyObj = v; },
    async close() { await new Promise(r => server.close(r)); },
  };
}

async function startServer(t, { now, gemini = false, geminiReply } = {}) {
  const fake = await startFakeTms();
  const llm = await startFakeGemini();
  if (geminiReply) llm.setReply(geminiReply);
  const port = await freePort();
  const env = {
    ...process.env,
    PORT: String(port),
    HOST: '',
    TMS_URL: fake.url,
    MONGODB_URI: '',
    // Gemini off unless this test turns it on.
    LLM_API_KEY: gemini ? 'test-key' : '',
    LLM_MODEL: gemini ? 'gemini-test' : '',
    LLM_BASE_URL: gemini ? llm.url : '',
    LLM_TIMEOUT_MS: '2000',
    LLM_DAILY_CAP: '1000',
    ENABLE_EVAL: 'true',
    OPS_TOKEN: 'ops-test',
    WEBHOOK_SECRET: '',
    TMS_API_KEY: 'ops-key',
    POLL_ENABLED: 'false',
    REMINDER_DELAY_MS: '3600000',
    REMINDER_SWEEP_MS: '3600000',
    PUBLIC_RATE_LIMIT_PER_MIN: '1000',
    ...(now ? { NOW_OVERRIDE: now } : {}),
  };
  if (!now) delete env.NOW_OVERRIDE;
  const child = spawn(process.execPath, ['src/server.js'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let logs = '';
  child.stdout.on('data', d => { logs += d; });
  child.stderr.on('data', d => { logs += d; });
  t.after(async () => {
    child.kill();
    await new Promise(r => child.once('exit', r));
    await fake.close();
    await llm.close();
  });
  const base = `http://127.0.0.1:${port}`;
  await waitUp(`${base}/`, child);
  return { base, fake, llm, logs: () => logs };
}

const jsonPost = (url, body) => fetch(url, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

const LANG = {
  en: {
    pref: 'en', yes: 'yes',
    sunday: 'Please deliver on 27 December',
    target: day => `${day} evening`,
  },
  hinglish: {
    pref: 'hi', yes: 'haan',
    sunday: '27 December ko bhej do',
    target: day => `${day} evening`,
  },
  hi: {
    pref: 'hi', yes: 'हाँ',
    sunday: '27 दिसंबर को भेज दो',
    target: day => `${day} शाम`,
  },
  ta: {
    pref: 'ta', yes: 'ஆம்',
    sunday: '27 டிசம்பர் அன்று டெலிவரி செய்யுங்கள்',
    target: day => `${day} மாலை`,
  },
};

// Fixed days for the Sunday rule: Friday 25, Saturday 26, Sunday 27, Monday 28 Dec 2026.
const DAYS = {
  friday: {
    now: '2026-12-25T12:00:00+05:30',
    sundayMessage: true,
    targetDate: '2026-12-26',
    targetDay: 26,
    offered: ['2026-12-25', '2026-12-26', '2026-12-28'],
  },
  saturday: {
    now: '2026-12-26T12:00:00+05:30',
    sundayMessage: true,
    targetDate: '2026-12-26',
    targetDay: 26,
    offered: ['2026-12-26', '2026-12-28', '2026-12-29'],
  },
  sunday: {
    now: '2026-12-27T12:00:00+05:30',
    sundayMessage: true,
    targetDate: '2026-12-28',
    targetDay: 28,
    offered: ['2026-12-28', '2026-12-29', '2026-12-30'],
  },
  monday: {
    now: '2026-12-28T12:00:00+05:30',
    // No Sunday in Monday's 4-day window; 27 December is in the past (range check).
    sundayMessage: false,
    targetDate: '2026-12-28',
    targetDay: 28,
    offered: ['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31'],
  },
};

// Reproduce the exact live sequence over the real HTTP routes.
async function runSequence({ base, fake, route, lang, day }) {
  const L = LANG[lang];
  const D = DAYS[day];
  const awb = fake.addNdr({
    reason_code: 'FUTURE_DELIVERY_REQUESTED',
    preferred_language: L.pref,
  });

  let convId;
  let messages;
  if (route === 'chat') {
    let res = await jsonPost(`${base}/api/chat/start`, { awb });
    assert.equal(res.status, 200);
    const started = await res.json();
    convId = started.conversation_id;
    assert.ok(started.messages.length === 1);
  } else {
    let res = await jsonPost(`${base}/api/eval/conversations`, { awb, tms_api_key: 'eval-key' });
    assert.equal(res.status, 200);
    const started = await res.json();
    assert.deepEqual(Object.keys(started).sort(), ['conversation_id', 'messages']);
    convId = started.conversation_id;
  }

  const send = async text => {
    const res = await jsonPost(
      route === 'chat'
        ? `${base}/api/chat/conversations/${convId}/messages`
        : `${base}/api/eval/conversations/${convId}/messages`,
      { text },
    );
    assert.equal(res.status, 200);
    const data = await res.json();
    return route === 'chat' ? data.messages : data.messages;
  };

  // 1. Sunday (or past date on Monday) is rejected, with the offered valid dates.
  let out = await send(L.sunday);
  let reply = out.map(m => m.text).join(' ');
  assert.equal(fake.writes.filter(w => w.awb === awb).length, 0, 'reject must not write');
  assert.equal(claimsActionDone(reply), false, `reject must not claim done: ${reply}`);
  for (const d of D.offered) assert.ok(reply.includes(d), `offers ${d}: ${reply}`);

  // 2. Partial day + slot reply must become a confirmation request, not "ask date".
  out = await send(L.target(D.targetDay));
  reply = out.map(m => m.text).join(' ');
  assert.equal(fake.writes.filter(w => w.awb === awb).length, 0, 'partial must not write');
  assert.equal(claimsActionDone(reply), false, `partial must not claim done: ${reply}`);
  assert.ok(reply.includes(D.targetDate), `asks to confirm ${D.targetDate}: ${reply}`);
  assert.ok(/confirm|पुष्टि|உறுதிப்படுத்த/i.test(reply), `confirmation request: ${reply}`);

  // 3. Bare yes confirms and writes the TMS exactly once.
  out = await send(L.yes);
  reply = out.map(m => m.text).join(' ');
  const writes = fake.writes.filter(w => w.awb === awb);
  assert.equal(writes.length, 1, `one write after yes: ${reply}`);
  assert.equal(writes[0].action, 'reattempt');
  assert.equal(writes[0].body.date, D.targetDate);
  assert.equal(writes[0].body.slot, 'evening');

  if (route === 'chat') {
    const st = await (await fetch(`${base}/api/chat/conversations/${convId}`)).json();
    assert.equal(st.status, 'closed');
    assert.equal(st.messages.filter(m => m.from === 'agent').length, 4);
  }
}

test('live repro: Friday real-clock sequence via /api/chat and /api/eval, Gemini off', async t => {
  const { base, fake, llm } = await startServer(t, { now: DAYS.friday.now, gemini: false });
  for (const lang of ['hinglish', 'en', 'hi', 'ta']) {
    for (const route of ['chat', 'eval']) {
      await runSequence({ base, fake, route, lang, day: 'friday' });
    }
  }
  assert.equal(llm.requests.length, 0);
});

test('live repro: Friday real-clock sequence via /api/chat and /api/eval, Gemini on with unsafe draft', async t => {
  const { base, fake } = await startServer(t, {
    now: DAYS.friday.now,
    gemini: true,
    geminiReply: {
      intent: 'confirm',
      reply: 'Thank you for confirming. We will proceed with the delivery as discussed.',
    },
  });
  for (const lang of ['hinglish', 'en', 'hi', 'ta']) {
    await runSequence({ base, fake, route: 'chat', lang, day: 'friday' });
    await runSequence({ base, fake, route: 'eval', lang, day: 'friday' });
  }
});

test('live repro: bare yes with nothing pending is always a question in all four languages', async t => {
  for (const gemini of [false, true]) {
    const { base, fake } = await startServer(t, {
      now: DAYS.friday.now,
      gemini,
      geminiReply: {
        intent: 'confirm',
        reply: 'Thank you for confirming. We will proceed with the delivery as discussed.',
      },
    });
    const yes = { en: 'yes', hinglish: 'haan', hi: 'हाँ', ta: 'ஆம்' };
    for (const lang of ['en', 'hinglish', 'hi', 'ta']) {
      const awb = fake.addNdr({
        reason_code: 'FUTURE_DELIVERY_REQUESTED',
        preferred_language: LANG[lang].pref,
      });
      const started = await (await jsonPost(`${base}/api/chat/start`, { awb })).json();
      const res = await jsonPost(
        `${base}/api/chat/conversations/${started.conversation_id}/messages`,
        { text: yes[lang] },
      );
      const data = await res.json();
      const reply = data.messages.map(m => m.text).join(' ');
      assert.equal(fake.writes.filter(w => w.awb === awb).length, 0);
      assert.equal(claimsActionDone(reply), false, `${lang}/${gemini}: ${reply}`);
      assert.ok(reply.includes('?') || /batayein|बताएं|சொல்லுங்கள்|tell me/i.test(reply), `asks what they want: ${reply}`);
      assert.ok(!/thank|confirm|proceed|discussed|noted|arranged/i.test(reply), `${lang}/${gemini}: ${reply}`);
    }
  }
});

test('live repro: Gemini confirmation-style drafts are replaced by a question in all four languages', async t => {
  const drafts = [
    'Thank you for confirming. We will proceed with the delivery as discussed.',
    'We will proceed with the delivery as discussed.',
    'Noted.',
    'Arranged.',
    'Your delivery is arranged.',
    'Okay, noted. Theek hai.',
    'ठीक है, हम आगे बढ़ रहे हैं।',
    'சரி, நாங்கள் தொடர்கிறோம்.',
  ];
  for (const draft of drafts) {
    const { base, fake } = await startServer(t, {
      now: DAYS.friday.now,
      gemini: true,
      geminiReply: { intent: 'redirect', reply: draft },
    });
    const awb = fake.addNdr({ reason_code: 'FUTURE_DELIVERY_REQUESTED', preferred_language: 'en' });
    const started = await (await jsonPost(`${base}/api/chat/start`, { awb })).json();
    const res = await jsonPost(
      `${base}/api/chat/conversations/${started.conversation_id}/messages`,
      { text: 'hmm kuch samajh nahi aaya' },
    );
    const data = await res.json();
    const reply = data.messages.map(m => m.text).join(' ');
    assert.equal(fake.writes.filter(w => w.awb === awb).length, 0, draft);
    assert.equal(claimsActionDone(reply), false, `${draft} -> ${reply}`);
    assert.notEqual(reply, draft, `draft must not be sent as-is: ${reply}`);
    assert.ok(!/proceed|as discussed|noted|arranged|thank/i.test(reply), `${draft} -> ${reply}`);
    assert.ok(reply.includes('?') || /tell me|batayein|बताएं|சொல்லுங்கள்/i.test(reply), `${draft} -> ${reply}`);
  }
});

test('outbound guard allowlist: templates, pending confirmation, write-bound success, or a question', () => {
  for (const lang of ['en', 'hi', 'hinglish', 'ta']) {
    // Questions / clarifications / confirmation requests / system templates are allowed.
    for (const key of ['ask_again', 'ask_date', 'ask_change', 'redirect', 'invalid_date_sunday', 'confirm_reattempt', 'confirm_address', 'opt_out', 'error']) {
      assert.equal(isAllowedAgentReply(tpl(lang, key, { dates: '2026-12-26', date: '2026-12-26', slot: 'evening' }), { templateKey: key, lang }), true, `${lang} ${key}`);
    }
    // Success templates need a write that just succeeded, in every language.
    for (const key of ['success_reattempt', 'success_address', 'success_prepaid', 'success_rto']) {
      const text = tpl(lang, key, { date: '2026-12-26', slot: 'evening', link: 'https://pay.test/x' });
      assert.equal(isAllowedAgentReply(text, { templateKey: key, lang, afterWrite: false }), false, `${lang} ${key} no write`);
      assert.equal(isAllowedAgentReply(text, { templateKey: key, lang, afterWrite: true }), true, `${lang} ${key} after write`);
    }
    // Unknown template keys are not allowed.
    assert.equal(isAllowedAgentReply('anything', { templateKey: 'made_up_key', lang }), false, lang);
  }
  for (const draft of [
    'Thank you for confirming. We will proceed with the delivery as discussed.',
    'We will proceed with the delivery as discussed.',
    'Noted.',
    'Arranged.',
    'Your delivery is arranged.',
    'Okay, we will proceed.',
    'Theek hai, hum aage badh rahe hain.',
    'ठीक है, हम आगे बढ़ रहे हैं।',
    'சரி, நாங்கள் தொடர்கிறோம்.',
    'Can I offer you a discount?',
  ]) {
    assert.equal(isAllowedDraft(draft), false, draft);
  }
  assert.equal(isAllowedDraft('Which day works for you?'), true);
  assert.equal(isAllowedDraft('Would morning or evening be better?'), true);
});

test('live repro: day matrix Friday/Saturday/Sunday/Monday, four languages, Gemini on and off', async t => {
  for (const [day, D] of Object.entries(DAYS)) {
    for (const gemini of [false, true]) {
      const { base, fake, llm } = await startServer(t, {
        now: D.now,
        gemini,
        geminiReply: {
          intent: 'confirm',
          reply: 'Thank you for confirming. We will proceed with the delivery as discussed.',
        },
      });
      for (const lang of ['en', 'hinglish', 'hi', 'ta']) {
        for (const route of ['chat', 'eval']) {
          // Monday has no Sunday in the window: same sequence with a past date instead.
          if (!D.sundayMessage) {
            const L = LANG[lang];
            const awb = fake.addNdr({ reason_code: 'FUTURE_DELIVERY_REQUESTED', preferred_language: L.pref });
            const started = route === 'chat'
              ? await (await jsonPost(`${base}/api/chat/start`, { awb })).json()
              : await (await jsonPost(`${base}/api/eval/conversations`, { awb, tms_api_key: 'eval-key' })).json();
            const url = route === 'chat'
              ? `${base}/api/chat/conversations/${started.conversation_id}/messages`
              : `${base}/api/eval/conversations/${started.conversation_id}/messages`;
            const send = text => jsonPost(url, { text }).then(r => r.json());
            await send(L.sunday);
            const out = await send(L.target(D.targetDay));
            const reply = out.messages.map(m => m.text).join(' ');
            assert.ok(reply.includes(D.targetDate), `${day}/${lang}/${gemini}/${route}: ${reply}`);
            const yesOut = await send(L.yes);
            const writes = fake.writes.filter(w => w.awb === awb);
            assert.equal(writes.length, 1, `${day}/${lang}/${gemini}/${route}: ${JSON.stringify(yesOut)}`);
            assert.equal(writes[0].body.date, D.targetDate);
            assert.equal(writes[0].body.slot, 'evening');
          } else {
            await runSequence({ base, fake, route, lang, day });
          }
        }
      }
      // Rule-based sequence must not depend on Gemini.
      assert.equal(llm.requests.length, 0, `${day} Gemini calls: ${llm.requests.length}`);
    }
  }
});
