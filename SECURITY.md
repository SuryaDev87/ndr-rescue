# Security
- Secrets only in `.env` or platform environment variables; never commit keys. `.env` is in
  `.gitignore`; `.env.example` has placeholders only.
- A scan of the working tree and git history found no committed API keys, MongoDB URIs or
  tokens. The local `.env` has real values and is ignored by git; keep it private.
- `.env` is loaded by `npm start` and `npm run eval` without overriding shell variables.
- Operations APIs (`/api/ops`, conversation, takeover, message, release, timeline) require
  `Authorization: Bearer <OPS_TOKEN>`. If `OPS_TOKEN` is missing, every ops route returns 401.
- Console login asks for the token and keeps it in `sessionStorage` only. No token, API key or
  MongoDB credential is stored in frontend files. "Lock" clears the session token.
- PII: phone/email/name and address parts are masked in prompts, logs, timelines and API views.
  The dashboard list and conversation viewer return `customerNameMasked` and `phoneMasked`
  (last 4 digits) only. Raw customer names, raw phones, TMS keys, phone hashes, pending address
  bodies and drafts are not returned by the ops API. PII typed into chat (known customer name,
  phone, address) is masked in chat API, ops API, timelines and logs.
- Promise guard: refund, discount and free delivery requests/promises are checked in English,
  Hindi, Hinglish and Tamil; unsafe LLM drafts are replaced by safe templates.
- Brand config: `config/brands.json` sets tone, allowed actions and languages per brand. Code
  enforces allowed actions before offering or writing them and falls back to an allowed language.
  STOP/opt-out is always allowed and is never blocked by brand config. Unknown brands use safe
  defaults.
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
- Eval routes: `/api/eval/conversations` and `/api/eval/conversations/{id}/messages` keep their
  required paths and response shapes and are enabled only when `ENABLE_EVAL=true`. The contest
  live deployment requires `ENABLE_EVAL=true`. See "Accepted risk: eval routes in production"
  below. The ops console never calls or links to these routes.
- Public routes without `OPS_TOKEN`: the static console and chat page (`/`, `/chat`, and their
  JS/CSS files), `POST /api/webhooks/ndr` (accepts any POST with an awb when `WEBHOOK_SECRET` is
  unset), the `/api/eval/*` routes when enabled, and the customer chat API
  (`POST /api/chat/start`, `GET /api/chat/conversations/{id}`, `POST /api/chat/conversations/{id}/messages`).
  Every other route requires `Authorization: Bearer <OPS_TOKEN>`; without it the server returns
  401. Static files and the customer chat API contain no secrets, TMS keys, raw phone numbers or
  raw addresses. The customer chat API returns only masked timeline text and needs a valid AWB
  and conversation id (UUID).

## Accepted risk: eval routes in production
- The contest live deployment needs `ENABLE_EVAL=true`, so the two eval routes are reachable
  without `OPS_TOKEN`.
- `POST /api/eval/conversations` accepts any `awb` and `tms_api_key` in the body. Anyone can
  start conversations and make the server call the TMS with a key they supply.
- `POST /api/eval/conversations/{id}/messages` needs a conversation id, but has no auth. A
  person with a valid id can send customer messages into that conversation. This can trigger
  AI replies and TMS writes (reattempt, address, prepaid, RTO, opt-out) using the conversation's
  stored key. Ids are random UUIDs and are not listed by any public route, which makes guessing
  hard but not impossible.
- Impact: unwanted TMS writes, double-booking risk if the TMS does not dedupe, LLM cost, and
  opt-out abuse on a known conversation id.
- Limits for the contest: keep `OPS_TOKEN` long and random; do not post conversation ids or the
  eval URLs in public chat or shared logs; watch TMS writes and LLM cost during judging; check
  access logs for unexpected `/api/eval/` calls; after the contest, set `ENABLE_EVAL=false` and
  redeploy. The server logs a warning at startup while `ENABLE_EVAL=true`. Removing auth from
  these routes needs a code change because the route paths and response shapes are fixed by the
  specification.
- TMS keys stay in memory and are never returned by the console. The MongoDB store keeps the
  conversation's TMS key so a later reply can write back; protect database access.
- Webhook: set `WEBHOOK_SECRET` to require `x-webhook-secret` or `?secret=`. If unset, the
  endpoint accepts any POST with an awb.
- Opt-outs are stored in MongoDB (`opt_outs`) and survive restarts; STOP stays local if the TMS
  write fails. STOP works during human takeover too, and takeover is cleared on opt-out.
- Human takeover: only an authorized ops user can pause the AI, send a manual reply or release
  control. The AI never sends automated messages while `status=human`/`takeoverActive=true`.
- Customer chat API: public and has no login. Per-IP rate limit on `/chat` and `/api/chat/*`
  (`PUBLIC_RATE_LIMIT_PER_MIN`, default 30; excess requests get 429 with `Retry-After`).
  `/api/eval/*` is not rate limited per IP. Daily Gemini call cap (`LLM_DAILY_CAP`, default
  200, IST day) applies to all routes; when reached, rules handle the message without an LLM
  call. Uses the server-side TMS key from `TMS_API_KEY` (never returned). AWB input is limited
  to letters, digits, `_` and `-` (max 64 chars); message text is 1-4000 characters and is
  saved masked like other messages. Customer chat reuses the active conversation for the same
  AWB. Messages after a chat is closed get a short reply and are not saved; after STOP, chat
  and eval send nothing, ever. Metrics count each AWB once. The console shows the contact-SLA
  metric as "Not measured" when polling is off.
- Gaps: limits are in memory per process (not shared across multiple instances and reset on
  restart), per-tenant webhook signatures,
  TMS key encryption at rest, audit identity per ops user (currently a single shared OPS_TOKEN
  and free-text `by` label), CAPTCHA or phone verification on the customer chat.
