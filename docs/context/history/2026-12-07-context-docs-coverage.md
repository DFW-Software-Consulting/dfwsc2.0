# Context docs coverage pass
Date: 2026-12-07
Scope: audited the five existing topic docs against the code and added ten docs so every area of the repo has one (auth and security, API contract, Nextcloud automations, cerebo module, backend testing, frontend structure, prerender and SEO, styles and motion, frontend testing, backup and observability).
Findings:
- The pre-push hook refuses any push to `main`, not only a force-push, and also runs the agent-doc mirror check.
- No code loads `backend/.env.test`; tests take `DATABASE_URL` from the environment.
- Redis is used for rate limiting only; circuit breakers hold state in memory.
- The route list was missing `config`, `webhooks-billing` and `nextcloud-webhooks`.
- Two code comments disagree with the code they sit above: the Swagger block in `backend/src/app.ts` (Swagger is off unless `ENABLE_SWAGGER` is `true`) and the `requireAdminJwt` note in `backend/src/__tests__/helpers/auth.ts` (no database lookup is made).
Lessons: check a context doc claim against the file that backs it before relying on it; when a route module or worker is added, add it to `app-architecture.md` and the matching area doc in the same change.
