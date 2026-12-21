# Security
- Secrets only in .env; never commit keys.
- TMS keys stay in memory and are never returned by the console.
- ENABLE_EVAL routes are unauthenticated as the contest requires; use sandbox keys only.
- Gaps: name/address masking, webhook verification, rate limit on public routes.
