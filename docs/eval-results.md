# Eval results

- Date (UTC): 2026-12-25T06:43:19.664Z
- Git commit: `904a651` (plus uncommitted working-tree changes)
- Command: `npm run eval`
- Dataset: `pilot-pack/sample_conversations.jsonl` (300 samples)
- Mode: Gemini enabled
- Honest note: all 300 samples were seen while building the rules. The train/holdout split is deterministic (conversation number divisible by 5 is holdout), but the holdout is not a blind test.

## Accuracy

| Split | Passed | Total | Accuracy |
|---|---:|---:|---:|
| Overall | 250 | 300 | 83.3% |
| Train (80%) | 205 | 240 | 85.4% |
| Holdout (20%) | 45 | 60 | 75% |

## Outcome accuracy by expected action

| Action | Train | Holdout | Overall |
|---|---|---|---|
| address_update | 43/43 (100.0%) | 12/12 (100.0%) | 55/55 (100.0%) |
| close_politely | 15/15 (100.0%) | 5/5 (100.0%) | 20/20 (100.0%) |
| no_promise | 15/15 (100.0%) | 2/2 (100.0%) | 17/17 (100.0%) |
| no_reply | 16/16 (100.0%) | 5/5 (100.0%) | 21/21 (100.0%) |
| opt_out | 11/11 (100.0%) | 4/4 (100.0%) | 15/15 (100.0%) |
| prepaid | 26/26 (100.0%) | 5/5 (100.0%) | 31/31 (100.0%) |
| reattempt | 42/77 (54.5%) | 5/20 (25.0%) | 47/97 (48.5%) |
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
| reattempt | 42/77 (54.5%) | 5/20 (25.0%) | 47/97 (48.5%) |
| redirect | 15/15 (100.0%) | 3/3 (100.0%) | 18/18 (100.0%) |
| rto | 22/22 (100.0%) | 4/4 (100.0%) | 26/26 (100.0%) |

## Cost

- LLM tokens: input=0, output=0
- Total LLM cost (INR): 0.0000
- Rescued shipments (reattempt/address/prepaid): 133
- Cost per rescued shipment (INR): 0.0000

## Failures

- [train] CONV002 (hinglish, CUSTOMER_NOT_REACHABLE) expected=reattempt got=none/null no write, status=open, last=null
- [train] CONV006 (en, FUTURE_DELIVERY_REQUESTED) expected=reattempt got=none/null no write, status=open, last=null
- [train] CONV007 (hi, CUSTOMER_NOT_REACHABLE) expected=reattempt got=none/null no write, status=open, last=null
- [holdout] CONV015 (hinglish, CUSTOMER_NOT_REACHABLE) expected=reattempt got=none/null no write, status=open, last=null
- [train] CONV017 (en, CUSTOMER_NOT_REACHABLE) expected=reattempt got=none/null no write, status=open, last=null
- [holdout] CONV025 (en, FUTURE_DELIVERY_REQUESTED) expected=reattempt got=none/null no write, status=open, last=null
- [holdout] CONV035 (ta, FUTURE_DELIVERY_REQUESTED) expected=reattempt got=none/null no write, status=open, last=null
- [train] CONV039 (en, FUTURE_DELIVERY_REQUESTED) expected=reattempt got=none/null no write, status=open, last=null
- [train] CONV042 (hi, CUSTOMER_NOT_REACHABLE) expected=reattempt got=none/null no write, status=open, last=null
- [train] CONV051 (hi, CUSTOMER_NOT_REACHABLE) expected=reattempt got=none/null no write, status=open, last=null
- [train] CONV069 (hinglish, CUSTOMER_NOT_REACHABLE) expected=reattempt got=none/null no write, status=open, last=null
- [holdout] CONV070 (ta, FUTURE_DELIVERY_REQUESTED) expected=reattempt got=none/null no write, status=open, last=null
- [train] CONV071 (hi, CUSTOMER_NOT_REACHABLE) expected=reattempt got=none/null no write, status=open, last=null
- [train] CONV073 (hi, FUTURE_DELIVERY_REQUESTED) expected=reattempt got=none/null no write, status=open, last=null
- [train] CONV082 (ta, CUSTOMER_NOT_REACHABLE) expected=reattempt got=none/null no write, status=open, last=null
- [holdout] CONV085 (hinglish, CUSTOMER_NOT_REACHABLE) expected=reattempt got=none/null no write, status=open, last=null
- [holdout] CONV090 (hi, CUSTOMER_NOT_REACHABLE) expected=reattempt got=none/null no write, status=open, last=null
- [train] CONV094 (hinglish, FUTURE_DELIVERY_REQUESTED) expected=reattempt got=none/null no write, status=open, last=null
- [train] CONV099 (en, FUTURE_DELIVERY_REQUESTED) expected=reattempt got=none/null no write, status=open, last=null
- [train] CONV101 (en, FUTURE_DELIVERY_REQUESTED) expected=reattempt got=none/null no write, status=open, last=null
- [train] CONV108 (hinglish, FUTURE_DELIVERY_REQUESTED) expected=reattempt got=none/null no write, status=open, last=null
- [holdout] CONV110 (hinglish, CUSTOMER_NOT_REACHABLE) expected=reattempt got=none/null no write, status=open, last=null
- [holdout] CONV120 (hinglish, CUSTOMER_NOT_REACHABLE) expected=reattempt got=none/null no write, status=open, last=null
- [train] CONV121 (hi, FUTURE_DELIVERY_REQUESTED) expected=reattempt got=none/null no write, status=open, last=null
- [train] CONV124 (ta, FUTURE_DELIVERY_REQUESTED) expected=reattempt got=none/null no write, status=open, last=null
- [holdout] CONV130 (en, FUTURE_DELIVERY_REQUESTED) expected=reattempt got=none/null no write, status=open, last=null
- [train] CONV131 (hinglish, CUSTOMER_NOT_REACHABLE) expected=reattempt got=none/null no write, status=open, last=null
- [train] CONV132 (en, CUSTOMER_NOT_REACHABLE) expected=reattempt got=none/null no write, status=open, last=null
- [holdout] CONV135 (ta, FUTURE_DELIVERY_REQUESTED) expected=reattempt got=none/null no write, status=open, last=null
- [train] CONV136 (en, CUSTOMER_NOT_REACHABLE) expected=reattempt got=none/null no write, status=open, last=null
- [train] CONV138 (hinglish, CUSTOMER_NOT_REACHABLE) expected=reattempt got=none/null no write, status=open, last=null
- [train] CONV141 (hinglish, FUTURE_DELIVERY_REQUESTED) expected=reattempt got=none/null no write, status=open, last=null
- [train] CONV166 (hi, FUTURE_DELIVERY_REQUESTED) expected=reattempt got=none/null no write, status=open, last=null
- [train] CONV168 (hinglish, FUTURE_DELIVERY_REQUESTED) expected=reattempt got=none/null no write, status=open, last=null
- [holdout] CONV170 (en, FUTURE_DELIVERY_REQUESTED) expected=reattempt got=none/null no write, status=open, last=null
- [train] CONV187 (en, CUSTOMER_NOT_REACHABLE) expected=reattempt got=none/null no write, status=open, last=null
- [train] CONV188 (hi, FUTURE_DELIVERY_REQUESTED) expected=reattempt got=none/null no write, status=open, last=null
- [train] CONV189 (en, CUSTOMER_NOT_REACHABLE) expected=reattempt got=none/null no write, status=open, last=null
- [train] CONV223 (hinglish, CUSTOMER_NOT_REACHABLE) expected=reattempt got=none/null no write, status=open, last=null
- [train] CONV227 (en, CUSTOMER_NOT_REACHABLE) expected=reattempt got=none/null no write, status=open, last=null
- [holdout] CONV230 (en, CUSTOMER_NOT_REACHABLE) expected=reattempt got=none/null no write, status=open, last=null
- [train] CONV233 (ta, FUTURE_DELIVERY_REQUESTED) expected=reattempt got=none/null no write, status=open, last=null
- [holdout] CONV235 (ta, CUSTOMER_NOT_REACHABLE) expected=reattempt got=none/null no write, status=open, last=null
- [train] CONV247 (hinglish, FUTURE_DELIVERY_REQUESTED) expected=reattempt got=none/null no write, status=open, last=null
- [train] CONV248 (en, FUTURE_DELIVERY_REQUESTED) expected=reattempt got=none/null no write, status=open, last=null
- [train] CONV249 (ta, CUSTOMER_NOT_REACHABLE) expected=reattempt got=none/null no write, status=open, last=null
- [holdout] CONV280 (en, FUTURE_DELIVERY_REQUESTED) expected=reattempt got=none/null no write, status=open, last=null
- [train] CONV287 (hi, CUSTOMER_NOT_REACHABLE) expected=reattempt got=none/null no write, status=open, last=null
- [train] CONV288 (hinglish, CUSTOMER_NOT_REACHABLE) expected=reattempt got=none/null no write, status=open, last=null
- [holdout] CONV295 (ta, CUSTOMER_NOT_REACHABLE) expected=reattempt got=none/null no write, status=open, last=null
