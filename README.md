# Dellivery NDR Rescue
Chat agent that rescues failed COD deliveries, writes back to the TMS, and gives operations staff a live console.

## Setup (Node 20+)
    npm install
    cp .env.example .env
    # fill .env (never commit it)
    npm start        # loads .env; uses MongoDB when MONGODB_URI is set
    npm test
    npm run eval     # loads .env; uses local fake TMS + in-memory store
Optional checks:
    npm run check    # test Gemini and MongoDB connections (no secrets printed)
    npm run stress   # 40 new stress messages (needs Gemini key)

Open `http://localhost:3000/` and enter the `OPS_TOKEN` value to sign in to the operations console.
Open `http://localhost:3000/chat` for the customer chat page (no login; it asks for an AWB).

## Test logins
- **Operations console (`/`)**: one shared token, no username and no password. Sign in with the
  `OPS_TOKEN` value from `.env` or from the Render environment variables. If `OPS_TOKEN` is
  unset or wrong, every ops route returns 401. No token is stored in the repository; set your
  own value locally.
- **Customer chat (`/chat`)**: no login. Enter a valid AWB (local fake TMS: `DLVVERIFY0001`) or
  open `/chat?awb=DLVVERIFY0001`.
- **Eval routes** (local and contest live deployment, when `ENABLE_EVAL=true`): no auth. Keep
  them off in normal production; see `SECURITY.md`.
- There are no named user accounts or roles yet. All ops users share the same token.

## Feature status
| Req | State |
|---|---|
| M1 discovery | done: `docs/discovery.md`, from the client brief and kickoff transcript |
| M2 TMS client | built: retries, 30/min per-key limit, pagination, idempotency keys, read-back. Tested with the fake TMS; real sandbox polling/writes were not run locally (no `TMS_API_KEY` in local `.env`) |
| M3 agent | built: rules first + Gemini when unsure; en/hi/hinglish/ta; one reminder then ops. Eval 300/300 rules-only; stress 40/40 (1 live Gemini call). Not checked by a native speaker |
| M4 write-back/timeline | built: idempotent writes; MongoDB or memory store; per-shipment timeline endpoint. Real MongoDB checks passed |
| M5 console | built: live dashboard, search/filters, conversation viewer, human takeover, metrics, estimated RTO savings. APIs and a local fake-TMS flow tested; not click-tested in a real browser by the assistant |
| M6 safety | built: phone/email/name/address masking in prompts, logs, APIs and timelines; opt-out stored in DB; security headers. `ENABLE_EVAL=true` risk is accepted and documented in `SECURITY.md` |
| Intake | built: poller + webhook with shared dedupe; 30-minute contact SLA metric. Webhook accepts any POST when `WEBHOOK_SECRET` is unset |
| Reminders | built: stored due time, one reminder, survives restart (sweeper) |
| Customer chat `/chat` | built: WhatsApp-style bubbles, starts a conversation for an AWB, reuses the active chat for the same AWB, responsive, no CDN, DOM text nodes only. It is a web page, not a real WhatsApp Business integration. Public with per-IP rate limit and daily Gemini cap; closed chats reply briefly without writes (documented in `SECURITY.md`) |

## Operations console
Console files are in `public/` (`index.html`, `styles.css`, `app.js`). The console is plain HTML/CSS/JS
with no extra framework, served by the same Node server. It uses only live data from the ops API.

### Dashboard
- Summary metrics: total NDRs, contacted, rescued, rescue rate, pending, escalated, human takeover and opted out.
- Estimated RTO cost avoided: `rescued shipments × RTO_COST_INR` (default 175, brief range 150-200).
  The UI labels it as an estimate and shows the low-high range. It is not confirmed actual savings.
- Breakdown by language and by failure reason, with rescue rate per segment.
- Table columns: AWB, masked customer name and phone, order value, COD/prepaid, language,
  failure reason, rescue status and last updated time (IST).
- Rescue status indicators: `pending`, `contacting`, `rescued`, `failed`, `opted_out`,
  `escalated`, `human_takeover`.
- Search by AWB; filter by status, language, failure reason and COD/prepaid; sort by latest or
  oldest activity; server-side pagination (`pageSize` up to 200).
- The list refreshes every 15 seconds while the tab is visible. The conversation drawer refreshes
  every 5 seconds. No full page reload is needed.

### Conversation viewer and human takeover
- Click an AWB or a table row to open the conversation drawer. It shows the full masked message
  history (customer, AI agent, operations), timestamps, language, shipment intake events, TMS writes,
  takeover events and other actions.
- **Take over** pauses automated AI replies (`takeoverActive=true`, status `human`). A pending
  reminder is cancelled.
- While takeover is active, operations staff can send a manual reply from the drawer. Manual
  messages are saved as `ops_message` timeline entries.
- **Return control to AI agent** sets the chat back to `open` and resumes normal agent replies.
  Closed conversations and chats not in takeover reject these actions with `409`.
- While takeover is active, `src/agent.js` saves incoming customer messages to the timeline but
  returns no automated reply (only STOP still works and opts the customer out).

### Ops API (all need `Authorization: Bearer <OPS_TOKEN>`)
| Method | Path | Use |
|---|---|---|
| GET | `/api/ops` | Live list and metrics. Query: `q`, `status`, `language`, `reason`, `payment`, `sort=latest|oldest`, `page`, `pageSize` |
| GET | `/api/ops/conversations/{id}` | Safe conversation details and merged shipment timeline |
| POST | `/api/ops/conversations/{id}/takeover` | Take over a chat. Body: `{ "by": "ops" }` (optional string) |
| POST | `/api/ops/conversations/{id}/messages` | Send manual reply during takeover. Body: `{ "text": "..." }` (1-4000 chars) |
| POST | `/api/ops/conversations/{id}/release` | Return control to the AI agent |
| GET | `/api/ops/shipments/{awb}/timeline` | Timeline for a shipment (existing route kept) |

The old alias `POST /api/ops/{id}/takeover` still works (with optional `text` for a first message).
Invalid inputs return `400`, missing conversations `404`, state conflicts `409`, and a missing or
wrong token `401`. Customer name, phone, address and TMS keys are never returned by the list API.
Raw phone numbers are not stored; the store keeps a phone hash for opt-outs and a masked phone
(with last 4 digits) for display.

### Deployment on Render (no Docker)
- Build command: `npm install`; start command: `npm start`.
- Set `OPS_TOKEN`, `MONGODB_URI`, `TMS_API_KEY`, `LLM_API_KEY`, `LLM_MODEL` and token prices in
  Render environment variables. Keep secrets out of git.
- Set `ENABLE_EVAL=true` on the contest live deployment (required by the contest). This exposes
  `/api/eval/*` without `OPS_TOKEN`; the accepted risk is documented in `SECURITY.md`. Set
  `ENABLE_EVAL=false` after the contest. The console UI never calls or links to `/api/eval`.
  All other non-public routes need `Authorization: Bearer <OPS_TOKEN>`; the server returns 401
  without it. The server logs a warning at startup while `ENABLE_EVAL=true`.
- The server listens on `PORT`. Static console files are served from `public/`.

## Intake, timeline and reminders
- Poller: `src/poller.js` polls `GET /v1/ndr` every `POLL_INTERVAL_MS`. It dedupes by NDR event
  and skips events older than `POLL_MAX_AGE_MIN` (default 30). All calls use `src/tms.js`, so
  polling and write-backs share the 30 requests/minute per-key limit.
- Webhook: `POST /api/webhooks/ndr` accepts `ndr.created` payloads and shares the same dedupe
  with polling. Set `WEBHOOK_SECRET` to require header `x-webhook-secret` or `?secret=`.
- Contact SLA: the first message is saved at intake. `/api/ops` reports `contactedWithin30m`
  and `within30mPct`.
- Timeline: `GET /api/ops/shipments/{awb}/timeline` (Bearer `OPS_TOKEN`) merges NDR intake
  events and every conversation entry for that shipment.
- Reminders: saved as a stored due time and claimed atomically. One reminder is sent, then the
  chat goes to ops. A customer reply cancels the reminder. A sweeper on startup sends overdue
  reminders after a restart.
- `/api/eval/conversations` and `/api/eval/conversations/{id}/messages` keep their exact paths
  and response shapes and stay behind `ENABLE_EVAL=true`. They are not exposed in the console.
  The contest live deployment keeps `ENABLE_EVAL=true`; the accepted risk is in `SECURITY.md`.
  Set `ENABLE_EVAL=false` after the contest.

## Customer chat page (`/chat`)
- Public page at `/chat` (`public/chat.html`, `chat.css`, `chat.js`). No external CDN or framework.
- Enter an AWB to start: `POST /api/chat/start { "awb" }` calls the TMS through `src/tms.js`
  with the server-side `TMS_API_KEY` (first key from `TMS_API_KEYS` or `TMS_API_KEY`).
- Send a message: `POST /api/chat/conversations/{id}/messages { "text" }` calls the same agent
  as the eval route and returns agent replies. `GET /api/chat/conversations/{id}` returns the
  masked message history and status.
- Messages use WhatsApp-style bubbles (agent left, customer right), timestamps, a typing
  indicator and a mobile-first layout. The page uses text nodes only (no `innerHTML`).
- Unknown AWBs return 404; missing `TMS_API_KEY` returns 503. Text is masked in the timeline
  like all other messages.
- Starting again for an AWB with an active chat reuses that conversation and returns its
  history. Metrics count each AWB once; `/api/eval/*` still creates a fresh conversation per
  call, as specified.
- A message after the chat is closed gets a short reply that the request is already saved.
  Nothing is written (no timeline entry, no TMS call).
- `PUBLIC_RATE_LIMIT_PER_MIN` (default 30) limits `/chat` and `/api/chat/*` per IP and returns
  429 with `Retry-After`. `/api/eval/*` is not rate limited per IP, so automated tests can call
  it often. `LLM_DAILY_CAP` (default 200 per IST day) limits Gemini calls on all routes,
  including eval; when the cap is reached, rules handle the message.
- The console language label stays at the conversation's starting language (from the NDR
  `preferred_language`, now including `hinglish`). Reply language still follows the customer.

## Tests
- `npm test`: 65 tests. Includes TMS client, agent, LLM fallback and 429, webhook/poller/reminder
  persistence, Step 4 tests for dashboard APIs, authorization, filters, pagination, masking,
  conversation viewer, takeover/reply/release, AI pause/resume, input validation and security
  headers, plus tests for chat reuse, per-AWB metrics, stable language labels, per-IP chat
  rate limits, the daily Gemini cap, closed-chat replies and no messages after STOP.
- `npm run eval`: 300/300 on the 300 sample conversations (train 240/240, holdout 60/60), rules
  only (0 LLM tokens). The holdout split is 20% (conversation number divisible by 5) and was not
  used to write rules.
- `npm run check`: checks Gemini and MongoDB connectivity without printing secrets.

## AI usage log
- Starter code and docs generated with Claude. Add your own changes daily.
- Steps 2 and 3 changes (agent logic, stress tests, MongoDB store, poller, webhook, timeline,
  reminder persistence) were written with an AI coding agent.
- Step 4 changes (operations console UI, ops APIs, takeover flow, tests and docs) were written
  with an AI coding agent.
- Step 5 changes (customer chat page and chat API, production eval config notes and risk
  documentation, discovery doc, README test logins and status) were written with an AI coding
  agent. No commit or deploy was done.
- Follow-up changes (chat reuse per AWB, per-AWB metrics, stable console language label, per-IP
  rate limit, daily Gemini cap with rules fallback, closed-chat reply with no writes, tests)
  were written with an AI coding agent. No commit was done.
