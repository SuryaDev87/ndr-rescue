# Rules for coding agents
- Keep the /api/eval routes and response shapes exactly.
- Every TMS call goes through src/tms.js. Every write has an Idempotency-Key.
- The LLM never writes to the TMS and never promises refunds or discounts.
- Mask PII in prompts and logs. Run npm test before committing.
- Never commit .env or secrets; commit only .env.example placeholders.
- Brand rules come from config/brands.json and must stay enforced in code.
- After STOP, send nothing. Keep the promise guard in all four languages.
