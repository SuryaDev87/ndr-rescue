# Walkthrough notes

Short practice notes based only on this project.

## How a wrong reschedule happens, and how to explain it

A wrong reschedule means the TMS ends up with a date or slot the customer did not mean.
In this project the common causes are:

- **Unclear language or mixed requests.** A message can contain a date, a slot and a second
  request. The rules and Gemini only understand one pending action at a time; the code queues a
  second request, but an unclear phrase can still be read in the wrong order.
- **Confirmation mismatch.** The agent asks for confirmation before every write. A reply like
  "yes, but change it" is not treated as yes. If the customer says only "ok" after a change,
  check which pending request is still open.
- **Retry or lost reply.** Every TMS write uses an `Idempotency-Key`. If the TMS times out after
  applying the write, the client retries with the same key and reads the shipment back. This
  prevents a double reschedule; it does not undo a wrong request the customer confirmed.
- **Write failure.** If the TMS stays down, the chat goes to operations with `write_failed`.
  The customer gets a "could not save" message, not a false "Done" message.

How to explain it to the ops head: the agent never writes without a confirmed pending action,
never writes directly from Gemini, and each write has one stable key. A wrong slot means the
confirmed values were wrong or the customer changed their mind after confirmation. The console
timeline shows the customer message, the agent confirmation and the TMS write. Ops can take
over the chat before confirming, or fix the record in the TMS. We do not promise that the bot
can read every language perfectly; escalation is the safe path.

## Scoping trade-offs I chose

- **Rules first, Gemini only when unsure.** This keeps cost low and behaviour predictable. It
  gives weaker coverage for unusual phrasing; those chats ask again or go to ops.
- **Fixed allowed dates and slots.** Delivery is offered from today to 3 days ahead, not Sunday,
  morning/afternoon/evening. This prevents invalid dates but limits customer choice.
- **Web chat page instead of WhatsApp.** `/chat` is a web page. It is not a WhatsApp Business
  API integration, so it does not reach customers on WhatsApp.
- **One shared `OPS_TOKEN`.** No per-user accounts or roles. Fast to ship for a pilot; not
  suitable for a 40-person desk without adding identity and audit later.
- **One reminder, then ops.** Prevents spam and keeps the legal STOP rule simple.
- **MongoDB stores the conversation TMS key.** Needed for later write-back. Database access
  must be protected.
- **Metrics count each AWB once.** `/api/eval/*` still creates a fresh conversation per call
  because the contest spec fixes that route. These eval conversations do not inflate shipment
  metrics.
- **Per-brand config is a file.** `config/brands.json` sets tone, allowed actions and
  languages. Unknown brands get defaults. No admin UI for editing it yet.
- **Limits are in memory per process.** Rate limits and the daily Gemini cap reset on restart
  and do not share state across multiple instances.
- **Estimated RTO savings.** The dashboard uses `rescued × INR 150-200` as an estimate, not
  confirmed savings. Cost per rescued shipment is printed by `npm run eval`.

## What to measure in week 1 of a real rollout

Start with the brief's targets and the four-week pilot:

- **Contact within 30 minutes:** share of NDRs where the first message was saved within 30
  minutes of the failed attempt. Keep polling on; if polling is off, the console says the SLA
  is not measured.
- **RTO rate on pilot brands:** baseline 31%, target below 24%.
- **Re-attempt success:** target above 70%. This needs delivery-outcome data from the TMS,
  which the current feed does not return. Agree with Karan's team how to receive it.
- **Median time to resolve:** target under 2 hours; also needs outcome timestamps.
- **Rescue rate and outcomes:** rescued (reattempt, address update, prepaid) versus failed/RTO
  and opted out. Watch the language and failure-reason breakdowns.
- **Escalations and takeovers:** how often the bot hands to ops and how quickly ops replies.
- **Cost per rescued shipment:** target under INR 10; check the `npm run eval` cost line and
  real Gemini usage.
- **Safety checks:** no promise of refund, discount or free delivery; no message after STOP;
  masked PII in logs, timeline and console; no double reschedules in TMS writes.
- **Sample quality:** read a sample of timelines each day, especially failed writes and
  language switches, before trusting the dashboard totals.
