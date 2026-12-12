# TripSplit — Group Travel Expense Splitter

[![CI](https://github.com/ayanroy525/TripSplit/actions/workflows/ci.yml/badge.svg)](https://github.com/ayanroy525/TripSplit/actions/workflows/ci.yml)

TripSplit is a production-style **React 19 + Vite + TypeScript PWA** for splitting trip expenses with friends. It pairs an offline-first client with a hardened REST API (Vercel serverless functions) over **Supabase PostgreSQL**, and includes multi-currency expenses, itemized splits, role-based permissions, live settlement plans, and a Telegram bot for group notifications.

## Why it is interesting

- **Offline-first writes** — mutations are queued in `localStorage`, replayed when the connection returns, and reconciled against the server.
- **Server-authoritative money logic** — balances and settlement plans are recalculated from the ledger; the client never decides who owes whom.
- **Security hardening as a feature** — HttpOnly session cookies, scrypt password hashing with legacy-hash migration, CSRF protection, per-IP/per-account rate limiting, Zod validation, and Postgres RLS policies.
- **Real integrations** — Supabase Postgres, Vercel cron health checks, Sentry, Telegram Bot API, Web Share/PWA install.

## Screenshots

| Dashboard | Settlement plan |
| --- | --- |
| <img src="public/assets/client-snapshots/03-dashboard-dark.png" width="320" alt="Dashboard" /> | <img src="public/assets/client-snapshots/05-settlements-plan.png" width="320" alt="Settlement plan" /> |

| Analytics | Mobile |
| --- | --- |
| <img src="public/assets/client-snapshots/06-analytics-insights.png" width="320" alt="Analytics" /> | <img src="public/assets/client-snapshots/07-mobile-dashboard.png" width="180" alt="Mobile dashboard" /> |

## Tech stack

| Layer | Choice |
| --- | --- |
| UI | React 19, TypeScript, Tailwind CSS 4, Motion, Recharts, Lucide |
| App shell | Vite 6, PWA (service worker, install prompt), offline mutation queue |
| API | Vercel serverless functions (`/api/*`) with a thin Express adapter for local dev |
| Data | Supabase PostgreSQL via `pg`, SQL migrations, RLS policies and atomic RPCs |
| Auth | Custom sessions (HS256 JWT in an HttpOnly cookie), scrypt hashes, CSRF + rate limits |
| Observability | Sentry (browser + server), cron-driven DB/health checks |
| Integrations | Telegram Bot API, WhatsApp share links, PDF/CSV export |

## How it fits together

```text
src/                     React PWA (screens, context, offline sync)
api/                     Route handlers (auth, trips, sync, health, telegram)
api/_shared.ts           Auth, sessions, validation, rate limiting, DB helpers
supabase/migrations/     Ordered SQL schema, RLS, and atomic transaction RPCs
tests/ + src/**/*.test   Unit and acceptance tests
server.ts                Local Express server that mounts the same handlers
```

The browser talks to `/api`, and authenticated requests carry a `tripsplit_session` cookie. The API connects to Postgres server-side; all ownership and role checks are enforced there, with RLS as a second layer.

## Local development

Requirements: **Node.js 22+**, npm, and a PostgreSQL database (Supabase recommended).

```bash
git clone https://github.com/ayanroy525/TripSplit.git
cd TripSplit
npm ci
cp .env.example .env   # fill in the values below
npm run dev
```

Minimum environment values:

| Variable | Purpose |
| --- | --- |
| `POSTGRES_URL` | Postgres connection string used by the API |
| `SESSION_SECRET` | 32+ character secret used to sign session cookies |
| `PASSWORD_SALT` | 32+ character salt for legacy password verification |
| `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` | Supabase project used by the browser |
| `ALLOW_LOCAL_STORE` | Set to `true` only for offline local development without a DB |

Migrations run on the direct connection (`POSTGRES_URL_NON_POOLING`, port 5432), while the API uses the pooled connection (`POSTGRES_URL`, port 6543).

### Provision the database

The base tables are created by `scripts/init-supabase-schema.ts`; the numbered migrations then add RLS, constraints, RPCs, triggers, and grants.

```bash
# Set the direct connection string (port 5432), then run from the repo root.
export POSTGRES_URL_NON_POOLING="postgresql://postgres:...@db.<project-ref>.supabase.co:5432/postgres"

# 1. Base tables
npx tsx scripts/init-supabase-schema.ts

# 2. Migrations, in order
for f in supabase/migrations/*.sql; do
  psql "$POSTGRES_URL_NON_POOLING" -v ON_ERROR_STOP=1 -f "$f"
done
```

Migration `010_app_functions_and_grants.sql` is idempotent and safe to re-run against an existing project. It defines the login/profile RPCs that previously existed only in the hosted database and restores least-privilege API grants.

The app fails closed in production if the required secrets are missing.

## Testing

```bash
npm test               # hermetic unit tests (no server or database needed)
npm run test:integration   # HTTP + database tests; requires `npm run dev` and a seeded DB
```

`npm test` covers session/token integrity, password hashing, validation, CSRF rules, rate-limit logic, and Supabase client safeguards. The integration suite exercises authentication, IDOR protection, invite flows, and CSRF end to end against a running server. Integration tests are skipped unless `TRIPSPLIT_INTEGRATION=1` is set, so CI stays fast and deterministic.

Other useful commands:

```bash
npm run lint    # TypeScript type check
npm run build   # type check + production bundle
```

## Deployment

The app is designed for Vercel:

1. Import the repository and set the environment variables above.
2. Provision the database on the direct connection: run `scripts/init-supabase-schema.ts`, then apply `supabase/migrations/*.sql` in order (see [Provision the database](#provision-the-database)).
3. Deploy. The included `vercel.json` handles API rewrites, security headers, CSP, and the daily health-check cron.

### Health monitoring and Telegram alerts

`vercel.json` schedules `GET /api/cron/daily-check` at `30 20 * * *` (20:30 UTC = **02:00 IST**). The cron runs a diagnostic sweep (database latency, table counts, auth/RPC checks), stores the result in `public.health_checks`, and posts a formatted report to Telegram.

| Variable | Scope | Description |
| --- | --- | --- |
| `TELEGRAM_BOT_TOKEN` | Production | Bot token from [@BotFather](https://t.me/BotFather). |
| `TELEGRAM_CHAT_ID` | Production | Target chat/user id that receives reports. |
| `CRON_SECRET` | Production, Preview | Random secret; Vercel sends it as `Authorization: Bearer <CRON_SECRET>` so only the scheduler (or an admin session) can run the sweep. |

Trigger a check manually (same path the scheduler uses):

```bash
curl -fsS https://<your-app>/api/cron/daily-check \
  -H "Authorization: Bearer $CRON_SECRET"
```

The response includes the diagnostic result and `telegram_sent`. Requests without a valid cron secret or admin session are rejected, so the endpoint can never be used as an open email/SMS-style relay.

---

## Sentry Error Monitoring Setup

TripSplit uses `@sentry/react` on the frontend, `@sentry/node` on Vercel `/api` serverless functions, and `@sentry/vite-plugin` at build time for hidden source maps.

### 1. Environment Variables

Configure these environment variables in your Vercel project settings (and locally if testing production builds):

| Variable | Scope | Secret? | Description |
| --- | --- | --- | --- |
| `VITE_SENTRY_DSN` | Frontend (Build / Browser) | No | Public Sentry DSN for browser error reporting. Only activates when `import.meta.env.MODE === "production"`. |
| `VITE_APP_VERSION` | Frontend & Build | No | Release tag (for example `tripsplit@1.0.0` or commit SHA) attached to Sentry events and uploaded source maps. |
| `SENTRY_DSN` | Backend (`/api` Runtime) | Server-only | Sentry DSN used by Vercel serverless functions via `api/_shared.ts`. |
| `SENTRY_AUTH_TOKEN` | **Build-only** | **Yes (Secret)** | Sentry auth token with `project:releases` and `org:read` scopes for uploading hidden source maps during `vite build`. **Never prefix with `VITE_` and never expose to browser code.** |
| `SENTRY_ORG` | Build-only | No | Your Sentry organization slug. |
| `SENTRY_PROJECT` | Build-only | No | Your Sentry project slug. |

### 2. Source Maps & Deployment Hygiene

- `vite.config.ts` sets `build.sourcemap = "hidden"` so browsers never receive `//# sourceMappingURL` references.
- When `SENTRY_AUTH_TOKEN`, `SENTRY_ORG`, and `SENTRY_PROJECT` are present during `npm run build`, `@sentry/vite-plugin` uploads source maps to Sentry and deletes `./dist/**/*.map` automatically via `filesToDeleteAfterUpload`.
- If `SENTRY_AUTH_TOKEN` is absent during a build, a cleanup plugin still removes all `.map` files from `dist/` so source maps are never published.

### 3. Content Security Policy (CSP)

`vercel.json` includes the Sentry SaaS ingest domains in `connect-src`:

```
https://*.ingest.sentry.io https://*.ingest.us.sentry.io https://*.ingest.de.sentry.io
```

If you use a self-hosted Sentry instance or a custom ingest domain, add that origin to `connect-src` in `vercel.json`.

### 4. What Data Is and Is Not Sent

**Sent to Sentry:**
- Unhandled JavaScript exceptions, React render crashes (captured by `Sentry.ErrorBoundary`), and unexpected `5xx` server errors/responses from `/api/*`.
- Release version (`VITE_APP_VERSION`), environment (`production`), and sampled performance traces (`tracesSampleRate: 0.1`).
- Error-triggered Session Replays (`replaysSessionSampleRate: 0`, `replaysOnErrorSampleRate: 0.1`) with **`maskAllText: true`** and **`blockAllMedia: true`** so no user text or uploaded receipt images are recorded.
- Anonymous user identifier only (`Sentry.setUser({ id })`) while signed in, cleared immediately on logout.
- Non-PII operational tags: `trip_id` (current active trip ID or `"none"`), `network_state` (`"online"` or `"offline"`), `http.method`, `http.status_code`, and sanitized `api.route`.

**Never Sent to Sentry (Scrubbed / Ignored):**
- Default PII collection is explicitly disabled on both frontend and backend via Sentry v11 `dataCollection` (`userInfo: false`, `cookies: false`, `httpHeaders: false`, `httpBodies: []`, `urlQueryParams: false`, `databaseQueryData: false`, `stackFrameVariables: false`).
- User emails, phone numbers, names, and IP addresses are never attached to `Sentry.setUser` and are scrubbed by `beforeSend`.
- Passwords, session tokens, JWTs, `Authorization` headers, cookies, API keys, and request bodies are stripped by `beforeSend`.
- Raw PostgreSQL / SQL database error text and connection strings are redacted on the server before reaching Sentry.
- Expected `4xx` HTTP responses (`400`, `401`, `403`, `404`, `429`) are **not** reported by `withSentry`.
- Noisy client errors (`ResizeObserver loop`, network errors while offline, and aborted/cancelled requests) are dropped in `beforeSend`.

### 5. Triggering a Test Error & Removing the Test Button

To verify Sentry in production:

1. Deploy with `VITE_SENTRY_DSN` and `SENTRY_DSN` set in Vercel.
2. Sign in as the administrator and open **System Diagnostics & Database Health** (`SystemHealthModal`).
3. Click the **Test Sentry** button in the modal toolbar. This calls `reportError(new Error("TripSplit Sentry test error (manual verification)"))`.
4. Confirm the event appears in your Sentry project with `trip_id`, `network_state`, and `{ id }` user context (and no email, phone, or cookies).

**To remove the test button after verification:**
- Open `src/components/SystemHealthModal.tsx` and delete the two blocks wrapped in `// SENTRY-TEST-BUTTON-START` ... `// SENTRY-TEST-BUTTON-END` (the `reportError` import at the top and the `<button>` block in the toolbar).
