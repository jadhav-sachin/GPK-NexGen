# Nivaran OS — Workspace Reconstruction & Execution Guide

This submission keeps the repository root clean with strictly four directories inside `01_Source_Code/`:

- `Frontend/` — React + Vite SPA (`@nivaran/web`, restored to `apps/web/`)
- `Backend/` — Express API, policy engine, AI orchestration, and workers (`@nivaran/api`, restored to `apps/api/`)
- `Database/` — Ordered PostgreSQL + `pgvector` SQL migrations (restored to `supabase/`)
- `Other_Files/` — Shared contracts, scripts, tests, datasets, root configs, and `setup.mjs`

## Prerequisites

- **Node.js**: `>=24.18.0 <25`
- **npm**: `>=11 <12`

## Reconstruct the Runnable Workspace

Run `setup.mjs` using only Node.js built-in modules (no external dependencies required, works on Windows and Linux):

```bash
cd 01_Source_Code
node Other_Files/setup.mjs ../nivaran-workspace
```

Options:
- `target-dir` — Destination directory for the reconstructed workspace (defaults to `../nivaran-workspace`).
- `--dry-run` — Validate inputs and preview file count without writing files.
- `--help` — Print usage instructions.

Safety behavior:
- Submitted source files inside `01_Source_Code/` are never modified.
- Existing non-empty unrelated directories are never overwritten (the script writes a `.nivaran-workspace.json` marker and refuses to overwrite directories without it).
- Re-running against an existing reconstructed workspace safely updates source/config files without touching your `.env` or `node_modules/`.
- Secrets (`.env`, `*.pem`, `*.crt`, `*.key`, credentials) and generated artifacts (`node_modules/`, `dist/`, `*.tsbuildinfo`) are excluded.

## Install, Build, Verify, and Run

Run these commands inside the reconstructed workspace:

```bash
cd ../nivaran-workspace
npm ci
npm run build
npm run typecheck
npm run lint
npm test
```

On Windows with restricted PowerShell execution policy, replace `npm` with `npm.cmd` and `npx` with `npx.cmd`.

### Development Server

1. Copy `.env.example` to `.env` and configure isolated credentials (never commit `.env`).
2. Start contracts watcher, API (`127.0.0.1:3000`), and web UI (`http://localhost:5173`):

```bash
npm run dev
```

### Database Setup (Optional, Isolated PostgreSQL 17 + pgvector)

Set `T03_DATABASE_URL` to your isolated database, then run:

```bash
npx --no-install tsx scripts/import/run.ts migrate
npx --no-install tsx scripts/import/run.ts seed
```

### Offline vs. Database Tests

- `npm test` runs all offline unit and API tests (database integration suites `*.database.test.ts` are automatically skipped when `T03_TEST_DATABASE_URL` is unset).
- `npm run test:e2e` runs Playwright browser tests (`tests/browser/`).
