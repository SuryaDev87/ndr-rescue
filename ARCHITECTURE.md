# Architecture
```mermaid
flowchart LR
 TMS -->|poll / webhook| Intake -->|dedupe| Agent --> Chat[Customer chat]
 Agent -->|idempotent write| TMS
 Agent --> Store[(MongoDB / memory)]
 Store --> Intake
 Store --> Ops[Ops API and Console]
 Ops -->|takeover, manual reply, release| Agent
 Store --> Timeline[Per-shipment timeline]
 Sweeper[Reminder sweeper] --> Store
```
- `src/tms.js`: all TMS calls, per-key 30/min sliding window and queue, retries, idempotency keys.
- `src/intake.js`: one path for poller and webhook; atomic event dedupe; immediate first message;
  records `contactDueAt`, `contactedAt`, `contactedWithin30m`.
- `src/poller.js`: paginated NDR feed, skips events older than the 30-minute window, shares the
  TMS rate limiter with write-backs.
- `src/store.js`: storage interface (conversations, opt-outs, NDR events, shipments, reminders).
  `src/mongo-store.js` implements it with MongoDB indexes; tests and eval use memory.
- `src/agent.js`: rules first, Gemini only when unsure, code decides every write; reminders have a
  stored due time, are claimed atomically once, and are swept on startup after a restart.
  Owns conversation state changes: takeover, ops messages and release to AI.
- `src/ops.js`: operations helpers: rescue status, masked summaries, timeline merge with action
  types, filtering, pagination, aggregate metrics and estimated RTO savings.
- `src/server.js`: serves the console and API, eval routes (unchanged), webhook, ops list and
  conversation routes, takeover actions, shipment timeline, security headers.
- `public/index.html`, `public/styles.css`, `public/app.js`: plain HTML/CSS/JS operations console.
  Uses DOM text nodes only (no `innerHTML`); no secrets or eval routes in client code.

Data: conversation `{id, awb, status: open|human|closed, pending, outcome, timeline[],
reminderDueAt, lang, reason, customerName, phoneHash, phoneMasked, paymentMode, orderValue,
brand, source, contactedWithin30m, takeoverActive, takeoverBy, takenOverAt, releasedAt}`;
NDR event `{eventId, awb, ndrId, source, conversationId}`; shipment `{awb, events[]}`.

Rescue status mapping (computed in `src/ops.js`):
- `rescued`: outcome `reattempt`, `address_update` or `prepaid`.
- `failed`: outcome `rto`, or closed without a rescue outcome.
- `opted_out`: outcome `opt-out`.
- `human_takeover`: status `human` with `takeoverActive=true`.
- `escalated`: status `human` without takeover (AI handover, no reply after reminder, write failure).
- `contacting`: open chat with a pending confirmation, draft, failed try or customer reply.
- `pending`: open chat waiting for the first customer reply.

Takeover flow: POST takeover sets `status=human`, `takeoverActive=true`, cancels the reminder
and adds a `human_takeover` timeline event. POST messages requires an active takeover and adds an
`ops_message` event (PII masked before saving). POST release clears takeover, adds a
`takeover_released` event, reopens the chat (or closes it if an outcome exists) and re-arms the
reminder if one was not sent. `reply()` in `src/agent.js` already returns no automated message
when status is `human`, so the AI stays paused during takeover.

Security headers: all responses set `X-Content-Type-Options: nosniff`, `Referrer-Policy:
no-referrer`, `X-Frame-Options: DENY` and a strict `Content-Security-Policy` (self only, no inline
scripts or styles). API responses use `Cache-Control: no-store`.

Trade-offs: rules before LLM (predictable, free, weaker language coverage); MongoDB persistence
with in-memory locks per process (single server instance); reminder timed by local timer plus a
restart-safe sweeper; TMS key kept with a conversation for later write-back (protect DB access);
dashboard list loads conversations into memory for metrics and filtering (fine for pilot scale,
would need DB-side queries at much larger scale); old conversations created before Step 4 lack
`phoneMasked`/`paymentMode`/`orderValue` and show masked/— fallbacks.
