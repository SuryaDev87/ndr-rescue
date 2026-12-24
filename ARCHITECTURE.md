# Architecture

```mermaid
flowchart LR
  TMS["TMS API"] -->|poll every POLL_INTERVAL_MS| Poller["Poller (src/poller.js)"]
  TMS -->|POST /api/webhooks/ndr| Webhook["Webhook"]
  Poller --> Intake["Intake + dedupe (src/intake.js)"]
  Webhook --> Intake
  Intake -->|start| Agent["Rules + Gemini agent (src/agent.js)"]
  Agent -->|all calls via src/tms.js, Idempotency-Key| TMS
  Agent --> Store[("MongoDB or memory store")]
  Store --> Intake
  Intake --> Timeline["Shipment timeline"]
  Store --> OpsAPI["Ops API (src/server.js + src/ops.js)"]
  OpsAPI --> Console["Ops console (public/)"]
  Console -->|takeover, manual reply, release| OpsAPI
  OpsAPI -->|state changes| Agent
  Store --> Timeline
  ChatAPI["Chat API /api/chat/* + /api/eval/*"] --> Agent
  Agent --> ChatAPI
  Brand["config/brands.json + src/brands.js"] --> Agent
  Limits["Per-IP limit + daily Gemini cap (src/limits.js)"] --> ChatAPI
  Limits --> Agent
  Sweeper["Reminder sweeper"] --> Store
```

## Modules

- `src/tms.js`: all TMS calls. Per-key sliding-window limit (30 requests/minute), queue, retries
  with backoff, `Retry-After` handling, `Idempotency-Key` on every write, and read-back after a
  lost write reply. `TMS_BACKOFF_MS` changes the retry delay for tests.
- `src/intake.js`: one path for poller and webhook. Atomic NDR dedupe, immediate first message,
  records `contactDueAt`, `contactedAt`, `contactedWithin30m`.
- `src/poller.js`: paginated NDR feed, skips events older than `POLL_MAX_AGE_MIN` (default 30),
  shares the TMS rate limiter with write-backs.
- `src/agent.js`: rules first, Gemini only when rules are unsure; code validates and performs
  every write. Handles reminders, STOP, takeover pause/resume, brand action/language checks.
- `src/llm.js`: Gemini wrapper. Masks text, sends brand tone/actions/languages as rules, validates
  JSON output, counts tokens and cost. It never writes to the TMS and never sends promises.
- `src/brands.js` + `config/brands.json`: per-brand `tone`, `allowedActions` and `languages`.
  Unknown brands and missing fields use safe defaults. STOP is always allowed.
- `src/safety.js`: PII masking, phone/email/name/address masks, STOP/abuse checks, promise
  guards for English, Hindi, Hinglish and Tamil.
- `src/limits.js`: in-memory per-IP limit for `/chat` and `/api/chat/*`, and the daily Gemini
  call cap (IST day). `/api/eval/*` is not rate limited per IP.
- `src/store.js`: storage interface. `src/mongo-store.js` implements MongoDB indexes; tests,
  eval and stress use the memory store.
- `src/ops.js`: rescue status, masked summaries, timeline merge, filtering, pagination,
  per-AWB aggregate metrics and the estimated RTO savings.
- `src/server.js`: static files, chat API, eval routes (fixed paths/shapes), webhook, ops API,
  security headers, startup warnings. `src/env.js` loads `.env` without overriding shell values.
- `public/index.html`, `public/styles.css`, `public/app.js`: plain console UI, DOM text nodes
  only (no `innerHTML`), no secrets and no eval calls.
- `public/chat.html`, `public/chat.css`, `public/chat.js`: public chat page, text nodes only.
- `scripts/eval.mjs`, `scripts/stress.mjs`, `scripts/check-connections.mjs`: evaluation,
  stress scenarios and connection checks. Eval writes `docs/eval-results.md`.

## Data model

- **Conversation**: `{id (UUID), awb, key (TMS key), status: open|human|closed, outcome, pending,
  draft, queue, reason, city, customerName, phoneHash, phoneMasked, paymentMode, orderValue,
  brand, lang, initialLang, timeline[], startedAt, endedAt, failedTries, lastAction,
  reminderSent, reminderClaimed, reminderDueAt, tokens, llmCalls, costInr, source, eventId,
  ndrId, attemptedAt, contactDueAt, contactedAt, contactedWithin30m, takeoverActive,
  takeoverBy, takenOverAt, releasedAt}`.
  - `lang` follows the customer's reply language (normalized to the brand's allowed languages).
  - `initialLang` is the stable console label, set from the NDR `preferred_language` at start.
  - `customerName` is masked in every API/console view. `phoneHash` is a one-way hash used for
    STOP; the raw phone is never stored.
  - Timeline entries: `{at, from: customer|agent|ops|tms|system|error, text (masked), lang?,
    type?}`.
- **NDR event**: `{eventId, awb, ndrId, keyFingerprint, reason, attemptedAt, source,
  conversationId, receivedAt}` for poll/webhook dedupe.
- **Shipment events**: `{awb, events: [{at, type, ...}]}` merged into the shipment timeline.
- **Opt-out**: `{key}` for phone hash and `awb:<AWB>`. Survives restart in MongoDB.
- **Brand config**: `{tone, allowedActions[], languages[]}` per brand, plus `default`.

## Request flows

### 1. NDR intake (poll or webhook)
1. Poller fetches `GET /v1/ndr` through `src/tms.js`, or the webhook receives
   `POST /api/webhooks/ndr`.
2. `intakeNdr` claims the event in the store. A duplicate poll/webhook event returns the existing
   conversation without sending a new message.
3. `start()` creates a conversation, checks phone/AWB opt-out, chooses the initial message from
   the brand's allowed actions, saves `contactedAt`/`contactedWithin30m`, schedules the one
   reminder, and writes a `conversation_started` shipment event.
4. Order: intake -> agent -> first chat message -> store/timeline.

### 2. Customer chat and eval messages
1. Public `/chat` page calls `POST /api/chat/start` or `POST /api/chat/conversations/{id}/messages`.
   `/api/eval/conversations` and `/messages` use the same agent but are fixed contest routes.
2. `/chat` and `/api/chat/*` pass the per-IP limiter. All Gemini calls pass the daily cap; when
   the cap is hit, rules handle the message.
3. `reply()` locks the conversation, checks STOP/opt-out and closed state, logs the customer
   message masked, then runs rules. If rules are unsure, `classifyMessage` asks Gemini with
   masked text and brand rules; code applies the result.
4. Any write is a pending action that needs a customer confirmation. Allowed actions come from
   the brand config. `writeTms` sends the write through `src/tms.js` with an Idempotency-Key.
5. The agent reply, TMS write and outcome are saved in the timeline. After STOP, chat and eval
   send nothing; a closed non-opt-out chat gets a brief "already saved" reply with no write.

### 3. TMS write-back and failures
1. Requested action (reattempt, address, prepaid payment mode, RTO, opt-out) is mapped to
   `/v1/shipments/{awb}/{action}` with a stable Idempotency-Key from `idemKey()`.
2. On 5xx or network error/timeout, retries use the same key. On 429, the client waits for
   `Retry-After`. After retries, a lost write is checked by reading the shipment back.
3. If the TMS stays down or returns a 4xx, the conversation goes to `status=human` with
   `lastAction=write_failed`. The timeline gets an error entry and a "handed to operations"
   entry; the customer gets a safe "could not save" message, never a false "Done".

### 4. Console and operations
1. `GET /api/ops` reads conversations, applies filters/pagination, and returns masked summaries,
   per-AWB metrics, estimated RTO savings and `pollingEnabled`.
2. The console renders summary cards, language/reason breakdowns and the shipment table. When
   `pollingEnabled` is false, the contact-SLA card says "Not measured" instead of showing a
   misleading percentage. Metric definitions are stated in the UI and follow `docs/discovery.md`.
3. `GET /api/ops/conversations/{id}` shows masked timeline entries, pending state, takeover
   state and shipment events.
4. Takeover pauses the AI and cancels the reminder; manual replies are `ops_message` entries;
   release reopens the chat (or closes it if an outcome exists) and re-arms the reminder when
   needed. All ops routes need `Authorization: Bearer <OPS_TOKEN>`.

## Safety and security

- PII (phone, email, customer name, address parts) is masked in prompts, logs, timelines and
  API views. Address replies are parsed in code and are not sent to Gemini. Raw phones are not
  stored.
- Promise guards cover refunds, discounts and free delivery in English, Hindi, Hinglish and
  Tamil; LLM drafts with promise words are replaced by safe templates.
- STOP writes the opt-out to TMS (best effort) and stores it locally; all later chat/eval
  messages send nothing. Intake skips opted-out phone/AWB records.
- The console renders data with text nodes only. All responses set strict security headers
  and a self-only Content-Security-Policy.
- `ENABLE_EVAL=true` is required for the contest and exposes the two eval routes without
  `OPS_TOKEN`; the accepted risk is documented in `SECURITY.md`.

## Trade-offs

- Rules before LLM: predictable and free, but weaker coverage for unusual phrasing.
- MongoDB with in-process locks: simple for one server instance; not coordinated across multiple
  instances. Rate limits and daily caps are also in memory per process.
- Reminders use a local timer plus a restart-safe sweeper; one reminder only.
- TMS key is stored with the conversation for later write-back, so database access must be
  protected. Keys are never returned by the console.
- Per-brand config is a JSON file; no admin UI. Unknown brands use safe defaults.
- Dashboard loads conversations into memory for metrics and filtering. Fine for pilot scale,
  but would need DB-side queries at larger scale.
- True re-attempt success and median time to resolve are not computed because the current TMS
  feed does not return delivery-outcome timestamps.
- Old conversations created before Step 4 lack some display fields and show masked/— fallbacks.
