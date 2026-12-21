# Architecture
```mermaid
flowchart LR
 TMS -->|poll / webhook| Intake -->|dedupe| Agent --> Chat[Customer chat]
 Agent -->|idempotent write| TMS
 Agent --> Store[(MongoDB / memory)]
 Agent --> Console[Ops console]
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
- `src/server.js`: eval routes (unchanged), webhook, ops API, shipment timeline, takeover.

Data: conversation `{id, awb, status: open|human|closed, pending, outcome, timeline[], reminderDueAt}`;
NDR event `{eventId, awb, ndrId, source, conversationId}`; shipment `{awb, events[]}`.

Trade-offs: rules before LLM (predictable, free, weaker language coverage); MongoDB persistence
with in-memory locks per process (single server instance); reminder timed by local timer plus a
restart-safe sweeper; TMS key kept with a conversation for later write-back (protect DB access).
