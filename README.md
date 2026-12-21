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

## Feature status
| Req | State |
|---|---|
| M1 discovery | draft, from pilot pack |
| M2 TMS client | retries, 30/min per-key limit, pagination, idempotency keys, read-back |
| M3 agent | rules first + Gemini when unsure; en/hi/hinglish/ta; one reminder then ops |
| M4 write-back/timeline | idempotent writes; MongoDB or memory store; per-shipment timeline endpoint |
| M5 console | live dashboard, search/filters, conversation viewer, human takeover, metrics, estimated RTO savings |
| M6 safety | phone/email/name/address masking in logs, APIS and timelines; opt-out stored in DB |
| Intake | poller + webhook with shared dedupe; 30-minute contact SLA metric |
| Reminders | stored due time, one reminder, survives restart (sweeper) |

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
- Set `ENABLE_EVAL=false` in production so the internal evaluation routes are disabled. The
  console UI never calls or links to `/api/eval`.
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
  and response shapes and stay behind `ENABLE_EVAL=true`. They are not exposed in the console
  and should be disabled in production (`ENABLE_EVAL=false`).

## Tests
- `npm test`: 58 tests. Includes TMS client, agent, LLM fallback and 429, webhook/poller/reminder
  persistence, plus Step 4 tests for dashboard APIs, authorization, filters, pagination, masking,
  conversation viewer, takeover/reply/release, AI pause/resume, input validation and security headers.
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
