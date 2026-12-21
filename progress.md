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

## Verification results (Step 4)
- `npm test`: 58/58 pass.
- `npm run eval`: 300/300 (train 240/240, holdout 60/60), 0 failures, 0 LLM tokens, 0 cost.
- `npm run check`: Gemini OK, MongoDB OK (`ndr_rescue`).
- Local HTTP tests cover the console files, security headers, all ops APIs and takeover flow.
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

## How to run
    npm install
    cp .env.example .env   # fill secrets; never commit
    npm start              # console at http://localhost:3000/ (sign in with OPS_TOKEN)
    npm test
    npm run eval
    npm run check

For production on Render: keep `ENABLE_EVAL=false`, set `OPS_TOKEN`, `MONGODB_URI`,
`TMS_API_KEY`, `LLM_API_KEY`, `LLM_MODEL` and token prices as environment variables.
