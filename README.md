# Nivaran OS — Agentic Civic Intelligence & Grievance Redressal

Nivaran OS is a multilingual civic grievance intake, triage, and redressal platform built for synthetic district administration demonstrations (Nanded district baseline). All supplied datasets, department directories, and downstream dispatch/work-order actions are simulated; no real government system or external contact is triggered.

## Architecture

Monorepo managed with npm workspaces (`Node.js 24.18.0`, `npm 11.16.0`):

- **`packages/contracts`** (`@nivaran/contracts`): Shared Zod schemas, route contracts, error envelopes, and policy/extension types.
- **`apps/api`** (`@nivaran/api`): Express HTTP API, deterministic policy engine, Gemini extraction/embedding/tool adapters, Langfuse trace boundary, PostgreSQL/pgvector repositories, and background SLA/escalation/silent-citizen workers.
- **`apps/web`** (`@nivaran/web`): React + Vite SPA with English (`en`), Hindi (`hi`), and Marathi (`mr`) localization, citizen portal, officer workspace, and district administrator oversight views.
- **`supabase/migrations`**: 14 ordered PostgreSQL + pgvector migrations (`20261227000100` through `20261230000700`).

## Six Core Agentic Capabilities

1. **Multilingual Conversational Intake**: Text and browser speech-to-text intake in English, Hindi, and Marathi with editable transcripts, adaptive missing-field clarification, and explicit citizen confirmation before creating a grievance.
2. **Dynamic Policy & Safety Enforcement**: Deterministic policy gates for `sensitive`, `identity_hiding`, `auto_resolution_allowed`, and `require_review` flags; protected or uncertain cases route to `HUMAN_REVIEW` and never auto-close or auto-reject.
3. **Vector RAG with Historical Evidence**: Dense retrieval (`GET /api/v1/history/search`) over the separate 800-row historical corpus (`nivaran_source.historical_grievances`), returning past case IDs and available resolution evidence without inventing resolutions for unresolved rows.
4. **Incident Grouping**: Semantic, broad-location, and temporal candidate grouping (`/api/v1/incidents/*`) preserving individual grievance IDs, timelines, and citizen notifications.
5. **Predictive SLA & Holistic Priority**: Pre-breach SLA alerts (`/api/v1/sla/*`) combining historical durations, active policy deadlines, severity, urgency, affected population, and explicit unknowns.
6. **Authorized Autonomous Actions & Closure**: Validated tool execution with persisted mock dispatch/work-order receipts, routine `RESOLVED` transition only after simulated completion, separate citizen resolution confirmation or authorized human closure, and immutable dispute reopening.

## Seven Mandatory Extensions (X01–X07)

- **X01 — Live Policy & Schema Changes**: Atomic V1–V4 snapshot activation (`policy_live`), dynamic intake `fields.csv` validation, `local_rules.csv` overrides, invalid snapshot rejection, and open-case re-evaluation without restart.
- **X02 — Adversarial & Prompt Injection Protection**: Untrusted-input isolation, privilege-escalation and unauthorized-close denial, security event logging, and trace/output redaction.
- **X03 — Department Dependencies & Transfer Loops**: Parallel and dependent cross-department tasks (`Water`, `Electricity`, `Road`), A → B → A transfer loop detection with senior notification, and parent resolution blocking until required tasks finish.
- **X04 — Field Verification & Anti-Spoofing**: `before_after` and `officer_note` verification modes comparing report text, timestamps, and location/image metadata while separating observations from uncertainty.
- **X05 — Offline Recovery & Silent Citizens**: Durable draft resumption, idempotent offline confirmation reconciliation (`GET /api/v1/conversations/:id`), silent-citizen reminders without implied consent, and server-side admin analytics.
- **X06 — Recurring Hotspots & Root Causes**: Distinguishing simultaneous duplicate reports from recurring post-repair incidents with cited case IDs and officer-approved inspection recommendations.
- **X07 — Automatic Reopening & Escalating Deadlines**: Isolated simulated clock, dispute reopening preserving the original grievance ID and age, and multi-level escalation (`DUTY_OFFICER` → `SUPERVISOR` → `SENIOR_OFFICER` → human intervention).

## Simulation-First Strategy

- All department webhooks, work orders, field dispatches, and escalation notifications execute against internal mock adapters and persist auditable receipts without contacting external endpoints.
- Historical records (`nivaran_source.historical_grievances`) remain isolated from live operational grievances and dashboard KPIs.

## Local Setup & Environment

1. Install dependencies and build shared contracts:
   ```sh
   npm ci
   npm run build -w @nivaran/contracts
   ```
2. Copy `.env.example` to `.env` and supply your isolated credentials (never commit `.env` or place secrets in `VITE_*`):
   - `DATABASE_URL` and `DATABASE_CA_FILE` (e.g. `.local/supabase.crt`) for PostgreSQL TLS.
   - `SUPABASE_URL` and `SUPABASE_ANON_KEY` for authentication.
   - `GEMINI_API_KEY` for extraction/embeddings.
   - `LANGFUSE_PUBLIC_KEY`, `LANGFUSE_SECRET_KEY`, `LANGFUSE_BASE_URL`, and `TRACE_EXPORT` for observability.
3. Start local development (contracts watch + API on `127.0.0.1:3000` + Vite on `http://localhost:5173`):
   ```sh
   npm run dev
   ```
   On Windows with restricted PowerShell execution policy, use `npm.cmd` and `npx.cmd`.

## Database & Staff Provisioning

Apply ordered migrations and import the organizer CSV pack into an isolated PostgreSQL 17 + pgvector database using `T03_DATABASE_URL`:

```sh
npx --no-install tsx scripts/import/run.ts migrate
npx --no-install tsx scripts/import/run.ts seed
```

Provision synthetic staff profiles (duty officers, supervisors, senior officers, and district administrators) via `STAFF_SEED_JSON`—never derive credentials from mock directory CSV emails and never enable public staff signup:

```sh
npx --no-install tsx scripts/auth/seed-staff.ts
```

Staff sign in exclusively at `/staff/sign-in`; citizens register and sign in at `/sign-up` and `/sign-in`.

## API Surface

- `GET /api/v1/health` — Liveness (`live`) or database-probed readiness (`ready`).
- `/api/v1/auth/*` — Session, citizen sign-up/sign-in/sign-out, password recovery.
- `/api/v1/categories`, `/api/v1/departments` — Active policy and department directory reads.
- `/api/v1/conversations/*` — Draft intake, message turns, and idempotent confirmation.
- `/api/v1/grievances/*` — Queue, detail, timeline, tasks, work orders, field evidence, priority, escalation, resolution, closure, and citizen feedback/dispute.
- `/api/v1/reviews/*`, `/api/v1/incidents/*`, `/api/v1/sla/*`, `/api/v1/sla-alerts/*`, `/api/v1/hotspots/*` — Staff triage, grouping, SLA, and hotspot operations.
- `/api/v1/admin/policy-live/*`, `/api/v1/analytics`, `/api/v1/runs/*`, `/api/v1/audit-logs`, `/api/v1/silent-citizens/*` — Live policy snapshots, server-side analytics, and redacted run/audit observability.

## Verification Commands

```sh
npm run lint
npm run typecheck
npm run build
npm test
npm run test:e2e
```

For full PostgreSQL integration tests, set `T03_TEST_DATABASE_URL` to a dedicated loopback PostgreSQL 17 + pgvector maintenance database and set `T03_REQUIRE_DB_TESTS=true` (configured automatically in `.github/workflows/ci.yml`).

## Verified Limitations

- Running `npm test` without `T03_TEST_DATABASE_URL` skips the 9 `*.database.test.ts` integration suites (10 tests).
- Shared database connectivity via `DATABASE_URL` + TLS CA verifies 9 of 14 migrations applied (`20261230000200` latest); migrations `20261230000300`–`20261230000700` require authorized application before running X01–X07 against the shared database.
- Hosted deployment URL, signed-out live Langfuse public trace URL, live microphone device check, and recorded 2–5 minute demo video remain external to local automated checks.
