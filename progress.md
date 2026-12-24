# NDR Rescue — Progress

Last updated: 2026-12-21

## What this project is
Dellivery NDR Rescue is an AI chat agent that rescues failed cash-on-delivery (COD)
deliveries. It contacts the customer in their language, agrees a reattempt, address change,
prepaid payment or return, writes the result to the TMS, and gives operations staff a live
console to watch and take over chats.

Repository: `ndr-rescue` (branch `main`).
Backend deployment (Step 3): `https://ndr-rescue-czqf.onrender.com`.
Step 4 console is implemented locally; it is not committed or deployed by the assistant.

## Steps completed

### Step 1 — TMS client (commit `5b180b0` includes this and Step 2)
- `src/tms.js`: all TMS calls go through one module.
- Per-key sliding-window rate limit (30 requests/minute) with a per-key queue.
- Retries on network errors and 5xx with the same `Idempotency-Key`.
- Honours `Retry-After` on 429.
- No retry on 4xx; keeps the TMS error code.
- Writes require an `Idempotency-Key` (`idemKey` from AWB, action and body).
- Lost write response: reads back `GET /v1/shipments/{awb}` and confirms the write landed.
- NDR feed pagination with `next_page` and `data`.

### Step 2 — Multilingual AI agent
- `src/agent.js`: rules first, Gemini only when rules are unsure; code decides every write.
- Languages: English, Hindi, Hinglish, Tamil. Language follows the customer's message.
- Flows: reattempt date/slot, address update, prepaid, RTO/refusal, STOP opt-out, abuse close,
  off-topic redirect, no-promise guard, unclear twice → handover.
- Every write asks for customer confirmation first. "Yes, but change it" is not a yes.
- Dates: today to 3 days ahead, not Sunday. Slots: morning, afternoon, evening.
- PII (phone, email, name, address) is masked in LLM prompts, logs and timelines. Address
  replies are parsed in code and never sent to the LLM.
- The LLM never writes to the TMS and never promises refunds, discounts or free delivery.
- `src/llm.js`: Gemini REST, real token usage, token prices from env, cost per rescued shipment.
  429 retry once only when `Retry-After` is at most 3 seconds; otherwise error and rules fallback.
- `src/messages.js`: localized templates.
- Step 2 stress test (`scripts/stress.mjs`): 40 extra messages with typos, slang, mixed
  languages, indirect requests, "not tomorrow, day after", "don't cancel" and two requests in
  one message. Before fixes 19/40; after general fixes 40/40. The final run used 1 Gemini call
  (576 input / 75 output tokens, INR 0.032427) and 0 errors. One real Gemini 503 was seen during
  testing; it fell back to asking again with no write.
- Eval: 300/300 conversations (train 240/240, holdout 60/60), rules only (0 LLM tokens).
  Holdout is 20% (conversation number divisible by 5) and rules were not written from it.

### Step 3 — Persistence, intake, timeline, reminders (commit `cecf94c`)
- `.env` loading in `src/env.js` for `npm start` and `npm run eval`; shell variables win.
- `src/store.js` storage interface; `src/mongo-store.js` MongoDB implementation with indexes and
  atomic `claimNdr` / `claimReminder`. Tests and eval use the in-memory store.
- `src/intake.js`: one intake path for poller and webhook with shared dedupe. Partial webhook
  payloads are completed from TMS. Records first contact and 30-minute SLA.
- `src/poller.js`: paginated NDR poll, dedupe, skips events older than `POLL_MAX_AGE_MIN`
  (default 30), caps new chats per cycle, shares the TMS rate limiter with write-backs.
- Webhook `POST /api/webhooks/ndr` with optional `WEBHOOK_SECRET`; returns
  `{ok, created, conversation_id}`.
- Per-shipment timeline merges NDR intake events and all conversation entries for the AWB.
- Reminders: stored due time, one reminder then hand to ops, cancelled by any customer reply,
  atomic claim prevents double send, startup sweeper sends overdue reminders after a restart.
- `/api/eval/conversations` and `/api/eval/conversations/{id}/messages` kept exact paths and
  response shapes behind `ENABLE_EVAL=true`.
- Real Gemini and MongoDB connection check (`npm run check`) passed without printing secrets.
- Real MongoDB verified with temporary prefixed collections (dedupe, restart persistence,
  opt-out, reminder swept once, events persisted). Temporary collections were dropped.
- Docs updated: README, ARCHITECTURE, SECURITY, `.env.example`.

### Step 4 — Operations Console (this change, not committed yet)
Implemented:
- `src/ops.js`: rescue status mapping, masked summaries, timeline merge with action types,
  query validation, filtering, sorting, pagination, aggregate metrics, language and failure
  reason breakdowns, estimated RTO savings with an explicit estimate label.
- `src/agent.js`: stores masked phone, payment mode, order value and brand at intake. Adds
  `takeOverConversation`, `sendOpsMessage` and `releaseConversation`. Takeover cancels pending
  reminders, blocks AI replies (`status=human`) and records timeline events. STOP clears takeover.
- `src/server.js`: serves `public/` console files with security headers; protected ops routes:
  - `GET /api/ops` — live list with metrics, search/filters/sort/pagination.
  - `GET /api/ops/conversations/{id}` — safe conversation detail and merged timeline.
  - `POST /api/ops/conversations/{id}/takeover` — start human takeover.
  - `POST /api/ops/conversations/{id}/messages` — manual reply during takeover.
  - `POST /api/ops/conversations/{id}/release` — return control to the AI agent.
  - Existing `/api/ops/shipments/{awb}/timeline` and `/api/ops/{id}/takeover` kept working.
  - Request validation (400 for bad JSON, query values, empty or oversized text), 404 for
    missing conversations, 409 for state conflicts, 401 for missing or wrong token.
- `public/index.html`, `public/styles.css`, `public/app.js`: production-quality responsive
  console with login (OPS_TOKEN), summary cards, estimate/SLA notes, language and reason
  breakdowns, filters, search, sort, pagination, table with status chips, conversation drawer
  with chat bubbles, timeline/actions, takeover/reply/release controls, auto refresh, loading,
  empty and error states. Uses DOM text nodes only (no `innerHTML`).
- `test/step4.test.js`: 11 new tests (unit + HTTP) for dashboard data, masking, filters, sort,
  pagination, authorization, conversation viewer, takeover, manual reply, AI pause/resume,
  timeline events, validation, eval isolation, security headers and static file checks.
- Docs updated: README, ARCHITECTURE, SECURITY, `.env.example`, this `progress.md`.

### Local verification with synthetic data (not committed)
- `scripts/fake-tms.mjs`: `startFakeTms()` accepts an optional `port`; default is still `0`
  (random port), so tests and eval are unchanged.
- `scripts/local-fake-tms.mjs`: local-only fake TMS on `127.0.0.1:4100` with one fresh
  synthetic NDR `DLVVERIFY0001` (synthetic name `Asha Local Test`, phone `9000000001`, COD 499,
  reason `CUSTOMER_NOT_REACHABLE`, language `en`). It never loads `.env` and never calls the
  real TMS or any LLM.
- `src/server.js`: optional `HOST` variable. With `HOST=127.0.0.1` the server binds localhost
  only. Without `HOST` (Render), the bind is unchanged.
- Local server setup: `ENV_FILE` points to a missing file so `src/env.js` skips `.env`; known
  credential variables are cleared in the shell. `MONGODB_URI` is unset (memory store),
  `TMS_URL` points to the fake TMS, `OPS_TOKEN` is a throwaway local token, and
  `ENABLE_EVAL=true` is set only for the local process.
- Actual workflow run with PowerShell commands:
  - Server log: `store: memory (MONGODB_URI not set)` and
    `poller: new=1 duplicate=0 old=0 errors=0`. Port 3100 listened on `127.0.0.1` only.
  - Customer `tomorrow morning` → AI asked to confirm `2026-12-22` morning. Conversation
    became `open` / `contacting`, `pendingKind=reattempt`, `llmCalls=0`.
  - Takeover → `status=human`, `rescueStatus=human_takeover`, `takeoverBy=local-ops`.
    Manual reply was saved as an `ops_message`.
  - Customer `yes` during takeover → response `{"messages":[]}`. `agent_message` stayed 2
    before and after; `tms_write` stayed 0 before and after; fake TMS stayed `NDR` with
    `next_attempt=null`.
  - Release → `takeover_released` in timeline. Next customer `yes` → AI reply and
    `tms_write` (`reattempt 2026-12-22 morning`).
  - Final conversation: `status=closed`, `rescueStatus=rescued`, `outcome=reattempt`.
    Final fake TMS shipment: `status=REATTEMPT_SCHEDULED`, `next_attempt={date:2026-12-22,
    slot:morning}`.
  - Final dashboard metrics matched the one record: `totalNdrs=1`, `contacted=1`,
    `rescued=1`, `rescueRatePct=100`, `pending=0`; `byLanguage.en` and
    `byReason.CUSTOMER_NOT_REACHABLE` each `total=1, rescued=1`; estimated RTO saved INR 175
    (range 150-200). Masked name `A*** L**** T***`, masked phone `••••••0001`.
  - Local servers were stopped, ports 3100 and 4100 were closed, and temporary verification
    scripts were removed. No commit, push or deploy was done.

## Verification results (Step 4)
- `npm test`: 59/59 pass (new test for fixed-port fake TMS operations and `HOST` binding).
- `npm run eval`: 300/300 (train 240/240, holdout 60/60), 0 failures, 0 LLM tokens, 0 cost.
- `npm run check`: Gemini OK, MongoDB OK (`ndr_rescue`). This existing check reads `.env`;
  it is separate from the local test process.
- Local HTTP tests cover the console files, security headers, all ops APIs and takeover flow.
- Local workflow verified end to end with fake TMS, memory store and synthetic data: poller
  intake, conversation, takeover, AI pause, manual reply, release and TMS write-back.
- Not verified: visual click-through of the console in a real browser was not done by the
  assistant. Tests and APIs pass. Real Render deployment of Step 4 was not done (no commit or
  push). Real TMS sandbox polling/webhook was not exercised because no `TMS_API_KEY` is set in
  the local `.env`; tested with the fake TMS.

## Limitations and notes
- Single server process model: in-memory per-conversation locks. For multiple instances, move
  locks/claims fully into MongoDB (NDR and reminder claims are already atomic in MongoDB).
- Dashboard list reads all conversations for metrics; fine for pilot scale, would need
  DB-side aggregation for much larger data.
- Old conversations created before Step 4 do not have `phoneMasked`, `paymentMode` or
  `orderValue`; the API falls back to masked name and `—` for missing fields.
- RTO savings is an explicit estimate: `rescued × RTO_COST_INR` (default INR 175, brief range
  INR 150-200), shown with a range and "estimate only" label. It is not confirmed savings.
- One shared `OPS_TOKEN` and a free-text `by` label for takeover; no per-user accounts yet.
- Console uses no external framework or CDN, so it works under a strict CSP and offline.
- The local fake TMS helper is for manual verification only: data is in memory, it has one
  synthetic NDR, and the NDR is fresh at startup. Restart the helper if it has run longer
  than `POLL_MAX_AGE_MIN` (30 minutes).

## How to run
    npm install
    cp .env.example .env   # fill secrets; never commit
    npm start              # console at http://localhost:3000/ (sign in with OPS_TOKEN)
    npm test
    npm run eval
    npm run check

Local manual verification with synthetic data (PowerShell or any shell):
- Terminal A: `node scripts/local-fake-tms.mjs` (fake TMS on `127.0.0.1:4100`).
- Terminal B: start the server with `HOST=127.0.0.1`, `PORT=3100`, `MONGODB_URI` unset,
  `ENV_FILE` pointing to a missing file, `TMS_URL=http://127.0.0.1:4100`,
  `TMS_API_KEY=local-fake-key`, `OPS_TOKEN=local-verify-token`, `ENABLE_EVAL=true`,
  `POLL_ENABLED=true`. Never use real tokens or the production database for this.
- Open `http://127.0.0.1:3100/` and enter the local token. Customer messages can be simulated
  with `POST /api/eval/conversations/{id}/messages` on this local server only.

For production on Render: keep `ENABLE_EVAL=false`, set `OPS_TOKEN`, `MONGODB_URI`,
`TMS_API_KEY`, `LLM_API_KEY`, `LLM_MODEL` and token prices as environment variables.
