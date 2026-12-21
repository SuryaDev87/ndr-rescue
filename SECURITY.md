# Security
- Secrets only in .env; never commit keys.
- `.env` is loaded by `npm start` and `npm run eval` without overriding shell variables.
- TMS keys stay in memory and are never returned by the console. The MongoDB store keeps the
  conversation's TMS key so a later reply can write back; protect database access.
- ENABLE_EVAL routes are unauthenticated as the contest requires; use sandbox keys only.
- Webhook: set `WEBHOOK_SECRET` to require `x-webhook-secret` or `?secret=`. If unset, the
  endpoint accepts any POST with an awb.
- PII: phone/email/name and address parts are masked in prompts, logs, timelines and API views.
- Opt-outs are stored in MongoDB (`opt_outs`) and survive restarts; STOP stays local if the TMS
  write fails.
- Gaps: rate limit on public routes, per-tenant webhook signatures, TMS key encryption at rest.
