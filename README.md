# Dellivery NDR Rescue
Chat agent that rescues failed COD deliveries and writes back to the TMS.

## Setup (Node 20+, no dependencies)
    cp .env.example .env
    node --env-file=.env src/server.js
    npm test
Test login: the OPS_TOKEN value.

## Feature status
| Req | State |
|---|---|
| M1 discovery | draft, fill from pilot pack |
| M2 TMS client | retries, limit, pagination, idempotency keys; response fields unverified |
| M3 agent | basic rules; replies English only; reminder 1h |
| M4 write-back/timeline | basic, in memory |
| M5 console | raw JSON; no filters, chat view, takeover button, time-to-resolve |
| M6 safety | phone/email masking, opt-out; names and addresses not masked |
| Webhook/polling, database, G1, G2, deploy | TODO |

## AI usage log
- Starter code and docs generated with Claude. Add your own changes daily.
