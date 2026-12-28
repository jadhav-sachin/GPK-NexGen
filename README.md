# Agentic Civic Intelligence & Grievance Redressal

Nivaran OS complete competition product — engineering baseline; product name is finalized as Nivaran OS. Inclusive multilingual grievance intake, policy-governed agentic actions, historical evidence, incident fusion, SLA early warning and officer operations. All supplied records and department actions are synthetic; no real government integration.

## Status
Implemented through T06 plus post-T06 hardening (`d790e0d`) and the T02u v1.4 UI refresh (`e7ea781`, covering S01–S05, unified auth, and S24/S25 shared tokens/components) on the `integration` branch. Remaining screens (S06–S23), independent reviews, CI PostgreSQL 17 evidence, live Gemini/Supabase/microphone checks, and fluent Hindi/Marathi review remain pending; see [implementation](docs/implementation.md) for canonical progress and the separate `DEPLOY` gate. The [feasibility reports](docs/feasibility/README.md) cover isolated provider checks. Sachin reports pre-event development and AI tools are permitted. Verify later organizer changes and redistribution permission separately.

## Repository guide
- [Requirements](docs/requirements.md): official scope, two tiers, acceptance criteria.
- [Architecture](docs/architecture.md): technical design, data, APIs, AI and safety.
- [UI/UX](docs/ui-ux.md): screens and interactions.
- [Implementation](docs/implementation.md): task dependencies, tests and verified progress.
- [AGENTS.md](AGENTS.md): portable contributor/coding-agent instructions.
- [Execution playbook](docs/execution-playbook.md): exact agent prompts and branching/merge procedure.
- [Lead runbook](docs/lead-runbook.md): human action checklist, accounts, checkpoints and time plan.
- [Quality gates](docs/quality-gates.md): requirement-to-evidence matrix, test and release protocol.
- [Source audit](docs/source-audit.md): verified headers/checksums, requirement crosswalk, policy correction and gaps.

Preserve Git history and the six original inputs under docs/sources/ and data/source/. The [source manifest](docs/source-audit.md) identifies the supplied pack. Check permission before public redistribution.

## Run locally
Use Node.js 24.18.0 and npm 11.16.0 from the repository root. The lockfile covers all three workspaces. No credentials, migrations or seed data are needed for the shell.

```sh
npm ci
npm run dev
```

Open [the web app](http://localhost:5173) in Chrome. The dev command builds and watches the contracts, starts Express on loopback port 3000 and proxies `/api` through Vite. Use Ctrl+C to stop. If PowerShell restricts script wrappers, use `npm.cmd` and `npx.cmd`.

### Local configuration

- Keep your existing private `.env`. If needed, copy [.env.example](.env.example) to a new root `.env`. The development API gives process variables precedence. Test and production API processes read only their environment. Restart after changing configuration.
- Use only the isolated test database. Supply the T01 session pooler `DATABASE_URL` with a percent-encoded password and no query or fragment. Optionally set `DATABASE_POOL_MAX` (integer `1`–`20`, default `5`) to stay within your provider connection budget. Download the trusted project CA from Supabase into ignored `.local/supabase.crt` or set `DATABASE_CA_FILE` to its path. Keep TLS verification enabled.
- Provider credentials stay server-side. Supply Supabase and Langfuse keys in the groups shown in the example. `AUTH_RECOVERY_EMAIL` restricts recovery email dispatch to a single approved synthetic address (empty disables dispatch). Keep `TRACE_EXPORT=false` unless an isolated trace export is approved. Production validation requires the database, all three provider groups and an HTTPS web origin. See [architecture](docs/architecture.md) for model pins and limits. Never put secrets in `VITE_*`, screenshots, Git or logs.

### Verify

```sh
npm run lint
npm run typecheck
npm test
npm run build
npm run test:e2e
```

Playwright uses installed Chrome on local Windows. On other systems install Chromium before the browser check with `npx --no-install playwright install chromium`. CI installs Chromium with Linux dependencies. The test starts the built API and Vite preview on loopback ports 3173 and 4173 with database and trace export disabled. Screenshots land in ignored `test-results/`. After building, `npm start` runs just the compiled API.

## API and demo
[GET /api/v1/health](http://127.0.0.1:3000/api/v1/health) is always mounted. Expect HTTP 200 with `{"data":{"status":"live"}}` without a database, or `{"data":{"status":"ready"}}` after a successful database probe. A configured database outage returns a sanitized 503 with a request ID. Neither status verifies other providers.

When Supabase Auth and PostgreSQL are configured, the API also mounts `/api/v1/auth/*`, `/api/v1/categories`, `/api/v1/departments`, `/api/v1/conversations/*`, `/api/v1/grievances/*`, `/api/v1/reviews/*`, `/api/v1/notifications/*`, and `/api/v1/audit-logs`. The remaining [v1 contracts](packages/contracts/src/routes.ts) (historical RAG, incidents, SLA alerts, analytics, runs, copilot) are reserved for later tasks. Note: `POST /api/v1/conversations/:id/confirm` currently returns a correlation `runId` pending durable `agent_runs` persistence in T08a. The planned demonstration covers routine mock resolution, explicit confirmation or authorized human closure, sensitive review, duplicate or SLA alert, tracking, dispute and a public redacted trace. Hosted URL, product trace and 2–5 minute video are pending.

## Dataset integration
Use all three original CSVs as development reference data; actual judging uses unseen scenarios, and any authorized replacement pack is validated before activation. Import with preserved IDs, schema validation, checksums and referential integrity; historical text is the embedding corpus, category master is policy authority, directory is mock routing authority. Supplied pack is synthetic and not judging ground truth. No real department/directory notifications or government actions; verified authentication emails may use approved synthetic test accounts only. See requirements and architecture for acceptance conditions.

### Migrate and seed an isolated PostgreSQL database

Use PostgreSQL 17 and a fresh database assigned to this pack. Set `T03_DATABASE_URL` privately in the command environment to its PostgreSQL URI, including a username and percent-encoded password. The migration role needs permission to create a schema and should own the imported tables. A numeric loopback address supports a local cluster. Remote connections require verified TLS and support the same `DATABASE_CA_FILE` as the API.

From the repository root, apply the migration once and run the seed. The second seed checks the recorded manifest and row counts and returns `already-imported` for the same pack.

```sh
npm ci
npm run build -w @nivaran/contracts
npx --no-install tsx scripts/import/run.ts migrate
npx --no-install tsx scripts/import/run.ts seed
npx --no-install tsx scripts/import/run.ts seed
```

The migration command applies every ordered SQL file under `supabase/migrations/` (`20261227000100` through `20261227000400` and future timestamped migrations) using a PostgreSQL advisory lock, atomic per-file transactions, and SHA-256 checksum tracking in private schema `nivaran_meta.schema_migrations`. Re-running skips already-applied files and rejects checksum mismatches (use forward migrations rather than editing applied files). Do not mix this runner and Supabase CLI `supabase db push` on the same database without reconciling applied migration versions first. To apply only the organizer source schema in isolation, run `npx --no-install tsx scripts/import/run.ts migrate-sources`. To seed approved synthetic staff profiles after migrations, supply `STAFF_SEED_JSON` privately and run `npx --no-install tsx scripts/auth/seed-staff.ts`.

The [source SQL migration](supabase/migrations/20261227000100_organizer_sources.sql) creates the private `nivaran_source` schema. The importer reads the three named files under `data/source` into `departments`, `categories` and `historical_grievances`. Each successful transaction records the filenames, exact byte hashes, row counts, schema version, pack version and timestamp in `dataset_imports`. Category `policy_version` is the SHA-256 of the imported master file. Line-ending changes produce a different pack version.

For an authorized replacement, set `T03_DATABASE_URL` to a **fresh isolated database**, run the migration, then run `npx --no-install tsx scripts/import/run.ts seed <source-directory>`. Preserve the original filenames and columns. CSV diagnostics identify the file, logical record (header is record 1) and offending field where applicable. Correct a rejected pack in its own directory and retry. A database error rolls back the entire import. Switching an active environment to a new pack requires lead review of IDs, policy snapshots and embeddings.

For the PostgreSQL regression suite, set `T03_TEST_DATABASE_URL` to a dedicated **loopback** PostgreSQL maintenance database with a role that can create databases. Run `npm test`. The suite creates uniquely named disposable databases and removes those it created after the checks. Without that variable, Vitest skips the four database tests (`tests/import.database.test.ts` (2), `tests/t05a.database.test.ts` (1), and `tests/t06.database.test.ts` (1)) and still runs the remaining unit/CSV/API tests.
