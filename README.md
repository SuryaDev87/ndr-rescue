# Dellivery NDR Rescue
Chat agent that rescues failed COD deliveries and writes back to the TMS.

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
Test login: the OPS_TOKEN value.

## Feature status
| Req | State |
|---|---|
| M1 discovery | draft, from pilot pack |
| M2 TMS client | retries, 30/min per-key limit, pagination, idempotency keys, read-back |
| M3 agent | rules first + Gemini when unsure; en/hi/hinglish/ta; one reminder then ops |
| M4 write-back/timeline | idempotent writes; MongoDB or memory store; per-shipment timeline endpoint |
| M5 console | `/api/ops` JSON with metrics, hidden keys/phoneHash/customerName, takeover |
| M6 safety | phone/email/name/address masking in logs; opt-out stored in DB |
| Intake | poller + webhook with shared dedupe; 30-minute contact SLA metric |
| Reminders | stored due time, one reminder, survives restart (sweeper) |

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
  and response shapes and stay behind `ENABLE_EVAL=true`.

## AI usage log
- Starter code and docs generated with Claude. Add your own changes daily.
- Steps 2 and 3 changes (agent logic, stress tests, MongoDB store, poller, webhook, timeline,
  reminder persistence) were written with an AI coding agent.
