# Rules for coding agents
- Keep the /api/eval routes and response shapes exactly.
- Every TMS call goes through src/tms.js. Every write has an Idempotency-Key.
- The LLM never writes to the TMS and never promises refunds or discounts.
- Mask PII in prompts and logs. Run npm test before committing.
