# Discovery: Dellivery NDR Rescue pilot

Source: `pilot-pack/client_brief.md` and `pilot-pack/kickoff_transcript.md`.

## Users

- **Customers** with a failed cash-on-delivery (COD) order. They write in English, Hindi script,
  Hinglish (Roman script, common in the north) or Tamil. Some are angry or abusive. Some say
  "I never ordered this" and insist on return to origin (RTO).
- **NDR desk** (40 people, Gurugram; lead: Fatima). They call customers from a spreadsheet and
  need a live console to watch chats and take over any conversation.
- **Ops head** (Ritu). She needs rescue numbers, a takeover screen and the cost per rescued
  shipment. If cost is above INR 10, she needs a story for finance.
- **TMS engineer** (Karan) and the TMS team. They own the feed, write endpoints, pincode check
  and rate limit.
- **Brands** (clients of Dellivery). They care about RTO rates and are strict about promises.

## Current process

1. About 18% of COD shipments fail on the first attempt and become an NDR (non-delivery report).
2. The courier sends the NDR to the TMS, and the desk sees it in a spreadsheet.
3. Desk staff call the customer. They reach about 35%, often after the courier has already marked
   the shipment for RTO.
4. The shipment is either re-attempted or returned to origin. Each RTO costs the brand about
   INR 150-200 in two-way freight, and brands leave Dellivery over RTO rates.

## Metrics and targets

| Metric | Today | Target (4 weeks) |
|---|---|---|
| COD first-attempt failure (NDR) | about 18% | lower (implicit goal) |
| Customers reached | about 35% (phone) | every NDR customer contacted on chat within 30 minutes of the failed attempt |
| RTO rate, pilot brands | 31% | below 24% |
| Re-attempt success | not given | above 70% |
| Median time to resolve | not given | under 2 hours |
| Cost per rescued shipment | not given | under INR 10 (ops head's target) |

The pilot tracks contact within 30 minutes, rescue rate, re-attempt success, time to resolve,
language and failure reason breakdowns, and cost (LLM tokens per rescued shipment). RTO savings
on the console are shown as an estimate (`rescued × INR 150-200`), not confirmed savings.

## Scope (pilot)

- Chat rescue in English, Hindi, Hinglish and Tamil, in the customer's language.
- Fix what can be fixed: new delivery slot (today to 3 days ahead, not Sunday; morning,
  afternoon, evening), corrected address (house number, landmark, pincode; check pincode
  serviceability before the TMS write), or switch COD to prepaid with the TMS payment link.
- Mark RTO when the customer refuses or insists they never ordered; do not argue.
- One reminder if the customer does not reply, then hand the chat to the NDR desk. No spam.
- STOP opt-out: write the opt-out to the TMS and never message that customer again.
- End abusive chats politely.
- Write every outcome to the TMS with an Idempotency-Key so a retry never double-books a
  re-attempt. All TMS calls share the 30 requests/minute per-key limit.
- Intake from the paginated NDR feed (50 per page) with a webhook path; the webhook can drop
  events, so polling stays on and dedupe is shared.
- Ops console: live dashboard, filters and search, conversation viewer, human takeover and
  manual reply, hand back to the AI, metrics and estimated RTO savings.
- Legal: no customer phone numbers or addresses in third-party AI logs. Mask PII in prompts,
  logs, timelines and API views. STOP is stored and survives restarts.
- AI supports the flow but never writes to the TMS and never promises refunds, discounts or
  free delivery.

## Non-scope

- Refunds, discounts, cashback, free delivery or any price promise.
- Building or changing the TMS, the courier app or Excel-based desk tools.
- Voice calls or IVR.
- Real WhatsApp Business API integration. The `/chat` page is a web chat page, not WhatsApp.
- Per-user ops accounts, roles or audit identity (the console uses one shared `OPS_TOKEN`).
- Sending more than one reminder.
- Multi-brand billing or finance reporting beyond the cost estimate.

## Risks and mitigations

| Risk | Impact | Mitigation |
|---|---|---|
| TMS is slow, returns 5xx or is down | missed writes, stuck chats | retries with backoff, 30/min per-key queue, read-back after a lost write, safe error message and handover to ops |
| Retry double-books a re-attempt | courier penalised | `Idempotency-Key` on every write (same key on retries), tested replay on the fake TMS |
| Pincode is wrong or not served | failed address write | validate format, call the TMS pincode endpoint before writing |
| PII in third-party AI logs | legal breach | mask phone, email, name and address in prompts, logs and timelines; address is parsed in code and never sent to the LLM |
| Wrong language, date or slot | bad customer experience, wrong write | language detection per message, fixed allowed dates/slots, confirm before every write, "yes, but change it" is not a yes |
| AI promises a refund or discount | brand bills Dellivery | promise guard on customer requests, strict check on LLM drafts, code decides all writes |
| Abuse or off-topic messages | wasted time | close politely or redirect, then hand over after two unclear tries |
| Customer says STOP and still gets messages | legal breach | opt-out stored in MongoDB and written to TMS; STOP works during takeover; opt-outs skipped at intake |
| No reply | shipment goes to RTO | one stored reminder, then ops; sweeper recovers reminders after a restart |
| Webhook is open when `WEBHOOK_SECRET` is unset | fake NDR events | set `WEBHOOK_SECRET` in production; shared dedupe limits impact |
| `ENABLE_EVAL=true` in production | unauthenticated eval routes | accepted for the contest, documented in `SECURITY.md`; strong `OPS_TOKEN`, monitor TMS writes, turn off after the contest |
| Public chat page has no rate limit | spam or cost | AWB validation and message length limits; add rate limit before real launch |
