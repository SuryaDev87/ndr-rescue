# Security
- Secrets only in `.env` or platform environment variables; never commit keys.
- `.env` is loaded by `npm start` and `npm run eval` without overriding shell variables.
- Operations APIs (`/api/ops`, conversation, takeover, message, release, timeline) require
  `Authorization: Bearer <OPS_TOKEN>`. If `OPS_TOKEN` is missing, every ops route returns 401.
- Console login asks for the token and keeps it in `sessionStorage` only. No token, API key or
  MongoDB credential is stored in frontend files. "Lock" clears the session token.
- PII: phone/email/name and address parts are masked in prompts, logs, timelines and API views.
  The dashboard list and conversation viewer return `customerNameMasked` and `phoneMasked`
  (last 4 digits) only. Raw customer names, raw phones, TMS keys, phone hashes, pending address
  bodies and drafts are not returned by the ops API.
- Raw phone numbers are not stored in conversations; only a salted-by-purpose hash for opt-outs
  (used for STOP) and a masked display value.
- Manual ops replies are logged to the timeline with PII masking like agent messages. Customer
  messages stay visible in the timeline but masked.
- XSS: the console renders all data with `textContent` / DOM text nodes. It does not use
  `innerHTML`, `document.write` or inline event handlers. Response headers set a strict
  Content-Security-Policy, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`
  and `X-Frame-Options: DENY`.
- Request validation: JSON body size limit 100 KB, invalid JSON returns 400, ops query parameters
  are whitelisted, manual reply text must be 1-4000 characters, takeover `by` is limited to 60
  characters, and unknown routes return 404.
- Eval isolation: `/api/eval/conversations` and `/api/eval/conversations/{id}/messages` keep their
  required paths and response shapes and are enabled only when `ENABLE_EVAL=true`. Set
  `ENABLE_EVAL=false` in production. The console never calls or links to these routes.
- TMS keys stay in memory and are never returned by the console. The MongoDB store keeps the
  conversation's TMS key so a later reply can write back; protect database access.
- Webhook: set `WEBHOOK_SECRET` to require `x-webhook-secret` or `?secret=`. If unset, the
  endpoint accepts any POST with an awb.
- Opt-outs are stored in MongoDB (`opt_outs`) and survive restarts; STOP stays local if the TMS
  write fails. STOP works during human takeover too, and takeover is cleared on opt-out.
- Human takeover: only an authorized ops user can pause the AI, send a manual reply or release
  control. The AI never sends automated messages while `status=human`/`takeoverActive=true`.
- Gaps: rate limit on public routes, per-tenant webhook signatures, TMS key encryption at rest,
  audit identity per ops user (currently a single shared OPS_TOKEN and free-text `by` label).
