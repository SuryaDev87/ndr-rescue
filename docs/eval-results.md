# Eval results

- Date (UTC): 2026-12-25T10:23:11.134Z
- Git commit: `bb3dff9` (plus uncommitted working-tree changes)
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
