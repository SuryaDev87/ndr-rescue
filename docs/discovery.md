# Discovery: Dellivery NDR Rescue pilot

Source: `pilot-pack/client_brief.md` and `pilot-pack/kickoff_transcript.md`.

## Users

- **Customers** with a failed cash-on-delivery (COD) order. They write in English, Hindi,
  Hinglish (Roman script) or Tamil. Some are angry or say "I never ordered this".
- **NDR desk** (40 people, Gurugram; lead Fatima): calls customers from a spreadsheet and
  needs a live console to watch chats and take over any conversation.
- **Ops head** (Ritu): needs rescue numbers, a takeover screen and cost per rescued shipment.
  If cost is above INR 10, she needs a story for finance.
- **TMS engineer** (Karan): owns the feed, write endpoints, pincode check and rate limit.
- **Brands**: care about RTO rates and are strict about promises.

## Current process

1. About 18% of COD shipments fail on the first attempt and become an NDR.
2. The courier sends the NDR to the TMS; the desk sees it in a spreadsheet.
3. Desk staff call the customer. They reach about 35%, often after the shipment is marked RTO.
4. The shipment is re-attempted or returned to origin (RTO). Each RTO costs the brand about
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

What is measured now: contact within 30 minutes, rescue rate, language and failure reason
breakdowns, and LLM cost per rescued shipment in `npm run eval`. True re-attempt success and
median time to resolve need delivery-outcome timestamps that the current TMS feed does not
return, so they stay targets. When polling is off, the console shows the contact-SLA metric as
not measured. RTO savings are an estimate (`rescued × INR 150-200`), not confirmed savings.

## Scope (pilot)

- Chat rescue in English, Hindi, Hinglish and Tamil, in the customer's language.
- Fix what can be fixed: new delivery slot (today to 3 days ahead, not Sunday; morning,
  afternoon, evening), corrected address (house number, landmark, pincode; check pincode
  serviceability before writing), or COD to prepaid with the TMS payment link.
- Mark RTO when the customer refuses or insists they never ordered; do not argue.
- One reminder if the customer does not reply, then hand over to the NDR desk. No spam.
- STOP opt-out: write opt-out to the TMS and never message that customer again.
- End abusive chats politely.
- Write every outcome to the TMS with an Idempotency-Key so retries never double-book.
  All TMS calls share the 30 requests/minute per-key limit.
- Intake from the paginated NDR feed (50 per page) with a webhook path; shared dedupe.
- Ops console: live dashboard, filters/search, conversation viewer, human takeover and manual
  reply, hand back to AI, metrics and estimated RTO savings.
- Legal: mask PII in prompts, logs, timelines and API views; STOP is stored and survives
  restarts, and after STOP chat and eval send no messages.
- Per-brand config in `config/brands.json` for tone, allowed actions and languages; unknown
  brands use safe defaults.
- AI supports the flow but never writes to the TMS and never promises refunds, discounts or
  free delivery.

## Non-scope

- Refunds, discounts, cashback, free delivery or any price promise.
- Building or changing the TMS, courier app or Excel-based desk tools.
- Voice calls or IVR.
- Real WhatsApp Business API integration (the `/chat` page is a web page, not WhatsApp).
- Per-user ops accounts, roles or audit identity (one shared `OPS_TOKEN`).
- Sending more than one reminder.
- Multi-brand billing or finance reporting beyond the cost estimate.

## Risks and mitigations

| Risk | Impact | Mitigation |
|---|---|---|
| TMS slow, 5xx or down | missed writes, stuck chats | retries, 30/min per-key queue, read-back after lost write, safe message and handover to ops |
| Retry double-books a re-attempt | courier penalised | Idempotency-Key on every write, same key on retries |
| Pincode wrong or not served | failed address write | validate format, call TMS pincode endpoint first |
| PII in third-party AI logs | legal breach | mask phone, email, name and address; address parsed in code, never sent to LLM |
| Wrong language, date or slot | bad experience, wrong write | language detection, fixed allowed dates/slots, confirm before every write |
| AI promises refund or discount | brand bills Dellivery | promise guard on requests and LLM drafts; code decides all writes |
| Abuse or off-topic messages | wasted time | close politely or redirect; hand over after two unclear tries |
| Messages after STOP | legal breach | opt-out stored in MongoDB and written to TMS; chat and eval send nothing |
| No reply | shipment goes to RTO | one stored reminder, then ops; sweeper recovers after restart |
| Open webhook when `WEBHOOK_SECRET` unset | fake NDR events | set `WEBHOOK_SECRET` in production; shared dedupe |
| `ENABLE_EVAL=true` in production | unauthenticated eval routes | accepted for contest, documented in `SECURITY.md`; strong token, monitor, turn off after |
| Public chat abuse | spam or LLM cost | per-IP limit on `/chat` and `/api/chat/*`, AWB/message validation, daily Gemini cap |
