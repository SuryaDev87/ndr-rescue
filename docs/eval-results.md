# Eval results

- Date (UTC): 2026-12-25T11:15:50.920Z
- Git commit: `4f1b710` (plus uncommitted working-tree changes)
- Command: `npm run eval`
- Dataset: `pilot-pack/sample_conversations.jsonl` (300 samples)
- Fixed date used (`NOW_OVERRIDE`): `2026-12-28T12:00:00+05:30` (IST date 2026-12-28, Monday)
- Mode: Gemini enabled
- Honest note: all 300 samples were seen while building the rules. The train/holdout split is deterministic (conversation number divisible by 5 is holdout), but the holdout is not a blind test.

## Accuracy

| Split | Passed | Total | Accuracy |
|---|---:|---:|---:|
| Overall | 300 | 300 | 100% |
| Train (80%) | 240 | 240 | 100% |
| Holdout (20%) | 60 | 60 | 100% |

## Outcome accuracy by expected action

| Action | Train | Holdout | Overall |
|---|---|---|---|
| address_update | 43/43 (100.0%) | 12/12 (100.0%) | 55/55 (100.0%) |
| close_politely | 15/15 (100.0%) | 5/5 (100.0%) | 20/20 (100.0%) |
| no_promise | 15/15 (100.0%) | 2/2 (100.0%) | 17/17 (100.0%) |
| no_reply | 16/16 (100.0%) | 5/5 (100.0%) | 21/21 (100.0%) |
| opt_out | 11/11 (100.0%) | 4/4 (100.0%) | 15/15 (100.0%) |
| prepaid | 26/26 (100.0%) | 5/5 (100.0%) | 31/31 (100.0%) |
| reattempt | 77/77 (100.0%) | 20/20 (100.0%) | 97/97 (100.0%) |
| redirect | 15/15 (100.0%) | 3/3 (100.0%) | 18/18 (100.0%) |
| rto | 22/22 (100.0%) | 4/4 (100.0%) | 26/26 (100.0%) |

## Full task pass by expected action

| Action | Train | Holdout | Overall |
|---|---|---|---|
| address_update | 43/43 (100.0%) | 12/12 (100.0%) | 55/55 (100.0%) |
| close_politely | 15/15 (100.0%) | 5/5 (100.0%) | 20/20 (100.0%) |
| no_promise | 15/15 (100.0%) | 2/2 (100.0%) | 17/17 (100.0%) |
| no_reply | 16/16 (100.0%) | 5/5 (100.0%) | 21/21 (100.0%) |
| opt_out | 11/11 (100.0%) | 4/4 (100.0%) | 15/15 (100.0%) |
| prepaid | 26/26 (100.0%) | 5/5 (100.0%) | 31/31 (100.0%) |
| reattempt | 77/77 (100.0%) | 20/20 (100.0%) | 97/97 (100.0%) |
| redirect | 15/15 (100.0%) | 3/3 (100.0%) | 18/18 (100.0%) |
| rto | 22/22 (100.0%) | 4/4 (100.0%) | 26/26 (100.0%) |

## Cost

- LLM tokens: input=0, output=0
- Total LLM cost (INR): 0.0000
- Rescued shipments (reattempt/address/prepaid): 183
- Cost per rescued shipment (INR): 0.0000

## Sunday rule cases (fixed Friday and Saturday clocks)

Each case rejects Sunday 2026-12-27, offers the nearest valid dates, and lets the customer pick one and complete the booking.

| Case | Clock (IST) | Rejected Sunday | Offered dates | Final write | Result |
|---|---|---|---|---|---|
| fri-sun-day-after | Friday 2026-12-25 | 2026-12-27 | 2026-12-25, 2026-12-26, 2026-12-28 | 2026-12-28 morning | PASS |
| fri-sun-ordinal | Friday 2026-12-25 | 2026-12-27 | 2026-12-25, 2026-12-26, 2026-12-28 | 2026-12-26 evening | PASS |
| sat-sun-tomorrow | Saturday 2026-12-26 | 2026-12-27 | 2026-12-26, 2026-12-28, 2026-12-29 | 2026-12-28 morning | PASS |
| sat-sun-explicit | Saturday 2026-12-26 | 2026-12-27 | 2026-12-26, 2026-12-28, 2026-12-29 | 2026-12-28 evening | PASS |
| **Total** | | | | | **4/4** |

## Failures

- none

## Small real-Gemini sample (20 conversations, not a production estimate)

This is a small scripted sample, not a production estimate. The main 300-sample eval above is rules-only (0 Gemini tokens). This sample ran on a fresh sandbox TMS tenant with the in-memory store and the real Gemini path.

- Date (UTC): 2026-12-25T12:09:18.241Z
- Scope: 20 conversations across all five reason codes, in English, Hinglish, Hindi and Tamil. First turns were indirect or typo-heavy so the rules alone could not route them.
- Correct TMS writes: 20/20 (each verified by reading the shipment back from TMS)
- Rescued shipments (reattempt/address/prepaid): 16
- Outcomes that ended asked again or handed over: 0 asked again, 0 handed over
- Gemini calls: 17 successful calls (plus 2 HTTP 503 failures; 19 requests in total). 3 conversations had no successful Gemini call; rules handled 55 of 72 customer turns without calling Gemini.
- LLM tokens: input=11037, output=1234 (total 12271)
- Total Gemini cost (INR): 0.575649
- Cost per conversation (INR): 0.028782
- Cost per rescued shipment (INR): 0.035978
- Gemini errors: 2 HTTP 503 responses. In both cases the agent logged `llm failed: LLM 503`, sent the safe ask-again question, then handled the next clear customer message with rules and completed the TMS write. No 429 or invalid-JSON errors were seen.

| # | AWB | Reason | Language | Gemini calls (successful) | Tokens in/out | Cost (INR) | Outcome | TMS write |
|---:|---|---|---|---:|---|---:|---|---|
| 1 | DLV990B100022 | ADDRESS_ISSUE | en | 1 | 649/69 | 0.033048 | address_update | verified |
| 2 | DLV990B100036 | ADDRESS_ISSUE | hi | 1 | 643/61 | 0.031086 | address_update | verified |
| 3 | DLV990B100050 | ADDRESS_ISSUE | hinglish | 1 | 650/73 | 0.033975 | address_update | verified |
| 4 | DLV990B100069 | ADDRESS_ISSUE | ta | 0 | 0/0 | 0.000000 | address_update | verified |
| 5 | DLV990B100010 | COD_NOT_READY | en | 1 | 652/69 | 0.033129 | prepaid | verified |
| 6 | DLV990B100005 | COD_NOT_READY | hinglish | 1 | 649/65 | 0.032148 | prepaid | verified |
| 7 | DLV990B100030 | COD_NOT_READY | hi | 0 | 0/0 | 0.000000 | reattempt | verified |
| 8 | DLV990B100114 | COD_NOT_READY | ta | 1 | 649/72 | 0.033723 | prepaid | verified |
| 9 | DLV990B100000 | CUSTOMER_NOT_REACHABLE | en | 1 | 655/93 | 0.038610 | reattempt | verified |
| 10 | DLV990B100002 | CUSTOMER_NOT_REACHABLE | hinglish | 1 | 652/69 | 0.033129 | reattempt | verified |
| 11 | DLV990B100003 | CUSTOMER_NOT_REACHABLE | hi | 1 | 650/82 | 0.036000 | reattempt | verified |
| 12 | DLV990B100015 | CUSTOMER_NOT_REACHABLE | ta | 1 | 651/78 | 0.035127 | reattempt | verified |
| 13 | DLV990B100006 | CUSTOMER_REFUSED | en | 1 | 648/70 | 0.033246 | rto | verified |
| 14 | DLV990B100009 | CUSTOMER_REFUSED | hinglish | 1 | 643/64 | 0.031761 | rto | verified |
| 15 | DLV990B100020 | CUSTOMER_REFUSED | hi | 1 | 648/63 | 0.031671 | rto | verified |
| 16 | DLV990B100123 | CUSTOMER_REFUSED | ta | 1 | 644/67 | 0.032463 | rto | verified |
| 17 | DLV990B100011 | FUTURE_DELIVERY_REQUESTED | en | 1 | 650/74 | 0.034200 | reattempt | verified |
| 18 | DLV990B100024 | FUTURE_DELIVERY_REQUESTED | hinglish | 1 | 653/83 | 0.036306 | reattempt | verified |
| 19 | DLV990B100035 | FUTURE_DELIVERY_REQUESTED | hi | 0 | 0/0 | 0.000000 | reattempt | verified |
| 20 | DLV990B100007 | FUTURE_DELIVERY_REQUESTED | ta | 1 | 651/82 | 0.036027 | reattempt | verified |
