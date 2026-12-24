# Contributing

## Before you commit

1. Read `AGENTS.md` and `SECURITY.md`.
2. Do not commit `.env`, API keys, MongoDB URIs, tokens or passwords. Commit only
   `.env.example` with placeholders.
3. Run `npm test` before committing.
4. Keep the `/api/eval/*` routes and their response shapes exactly as specified.
5. All TMS calls must go through `src/tms.js`. Every TMS write needs an `Idempotency-Key`.
6. The LLM never writes to the TMS and never promises refunds, discounts or free delivery.
7. Mask PII (name, phone, address) in prompts, logs, timelines and API responses.

## Local setup

    npm install
    cp .env.example .env
    # fill .env locally; never commit it
    npm test
    npm run eval      # local fake TMS, in-memory store
    npm run stress    # needs Gemini config for live calls; works rules-only otherwise
    npm run check     # tests Gemini and MongoDB; never prints secrets

## Project rules

- Keep changes small and add or update tests for behaviour changes.
- Update docs when routes, metrics, safety rules or config change.
- `/api/eval/*` is disabled unless `ENABLE_EVAL=true`. Do not make the console call or link
  to eval routes.
- Brand rules live in `config/brands.json`; unknown brands must keep safe defaults.
- Do not add external CDNs or inline scripts/styles to `public/` (the CSP blocks them).
- Do not write your name or agent branding in project files, except the AI usage log in
  `README.md`.
