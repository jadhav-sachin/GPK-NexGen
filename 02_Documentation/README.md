# Nivaran OS

**GPK-NexGen · HackFusion 4.0 · Agentic AI for grievance redressal**

A burst pipe damages a road and a streetlight. Who repairs what, and in what order? With Nivaran OS, the citizen files one report and tracks it under one reference number. The electricity team can inspect the light while the water department fixes the pipe. The road crew waits until the leak is fixed. If the problem persists, the citizen can dispute the resolution and reopen the same case.

[Source](../01_Source_Code/) · [Test cases](../04_Test_Cases/Test_Cases.pdf) · [Synthetic inputs](../04_Test_Cases/Sample_Test_Data/scenarios.csv) · [Repository](https://github.com/jadhav-sachin/GPK-NexGen)

**Demonstration scope.** The project uses synthetic Nanded district records. A simulated department adapter records work orders and receipts. No live government system receives those orders. Email defaults to simulation.

## Follow a grievance

1. **Citizen intake.** Enter a report in English, Hindi or Marathi. Browser speech input and a photo are optional. Review the draft, supply missing details and confirm before submission.
2. **Assessment.** The intake service extracts structured fields. Historical search retrieves similar cases using vector or keyword search. The API checks jurisdiction, sensitivity and the active policy before it permits an action. A missing confidence score can send a valid submission to human review.
3. **Department work.** An officer reviews the queue, assigns tasks and records evidence. Related reports can share an incident while each citizen retains a reference and individual updates.
4. **Resolution.** The citizen can accept or dispute a proposed resolution. A dispute reopens the same case. The workflow distinguishes resolution from closure. AI cannot certify a repair or close a case on its own.
5. **Oversight.** Administrators manage staff access, review security events and preview changes to routing rules before activation.

## Architecture and code map

| Layer | Responsibility | Source |
|---|---|---|
| React 19, Vite 8, Tailwind CSS 4 | Citizen, officer and administrator views, localization and browser speech | [Frontend](../01_Source_Code/Frontend/src/) |
| Express 5 and TypeScript | Authentication, access checks, grievance state and department services | [API modules](../01_Source_Code/Backend/src/modules/) |
| AI and workflow | Gemini intake, tool selection, policy checks and workflow execution | [AI modules](../01_Source_Code/Backend/src/ai/) |
| PostgreSQL 17 and pgvector | Case history, task ownership, policies, evidence and similarity search | [Migrations](../01_Source_Code/Database/migrations/) |
| Shared TypeScript contracts | Data shapes shared by the API and browser | [Contracts](../01_Source_Code/Other_Files/packages/contracts/) |
| Test and import utilities | Vitest, Playwright, data loaders and synthetic fixtures | [Other files](../01_Source_Code/Other_Files/) |

The browser sends requests to the API. The server checks identity and department scope, applies policy and records authorized changes. Background workers handle dispatch, reminders and deadlines. Retrieved complaint text supplies context and carries no authority to grant permissions.

## Seven extension demonstrations

Each demonstration below maps to a numbered scenario in the test plan. Record the observed outcome for each scenario during the evaluation run.

| ID | Demonstration | Test cases |
|---|---|---|
| X01 | Change the owner, deadline and required fields on an open case. Reject an invalid bundle and replay a valid one. | TC-05 to TC-06 |
| X02 | Preserve a water complaint while blocking unauthorized instructions in the report or retrieved history. | TC-07 to TC-08 |
| X03 | Show parallel work, a blocked repair and an unchanged transfer loop. | TC-09 to TC-10 |
| X04 | Compare plausible repair evidence with reused or unclear evidence. | TC-11 to TC-12 |
| X05 | Resume a draft, retry after disconnection and handle a citizen who never replies. Offline recovery still needs browser verification. | TC-13 to TC-15 |
| X06 | Distinguish one incident reported several times from repeated failures after repairs. | TC-16 |
| X07 | Dispute a resolution and advance the simulated clock through missed deadlines. | TC-17 to TC-18 |

## Local setup with the reconstruction script

Use Node.js 24.18.0 or later in the 24.x series and npm 11.x. Work from a checkout containing the four source folders. These instructions cover the version that includes [setup.mjs](../01_Source_Code/Other_Files/setup.mjs). They keep generated files outside the submission. If the checkout uses a different launcher, check its [setup guide](../01_Source_Code/Other_Files/SETUP.md) before proceeding.

From the repository root in Git Bash, choose a new sibling directory for the runtime.

```bash
node 01_Source_Code/Other_Files/setup.mjs ../nivaran-runtime --dry-run
node 01_Source_Code/Other_Files/setup.mjs ../nivaran-runtime
cd ../nivaran-runtime/Other_Files
npm ci
npm run build
npm run typecheck
npm run lint
npm test
```

Edit the submitted source under `01_Source_Code`. Repeat reconstruction after edits. Keep local configuration and credentials separate from the source files. Run npm commands in Other_Files in either the original or reconstructed workspace.

### Environment

For a local demo, run `cp -n .env.example .env` inside the runtime. Use the [template](../01_Source_Code/Other_Files/.env.example) for defaults. Keep credentials out of Git, screenshots and logs.

| Purpose | Configuration |
|---|---|
| Local server | Set `NODE_ENV=development`, `PORT=3000` and `WEB_ORIGIN=http://localhost:5173`. |
| Persistence | Point `DATABASE_URL` at an isolated PostgreSQL 17 database with pgvector. Set `DATABASE_CA_FILE` if needed and tune `DATABASE_POOL_MAX` for the sandbox. |
| Accounts | Use a development Supabase project for `SUPABASE_URL` and `SUPABASE_ANON_KEY`. Set `AUTH_RECOVERY_EMAIL` to a test mailbox. |
| AI | Live extraction needs `GEMINI_API_KEY` and `GEMINI_MODEL`. Configure `EMBEDDING_MODEL` and `EMBEDDING_DIMENSIONS` to match the index, reported as 768 dimensions. |
| Email | Keep `EMAIL_MODE=simulated`. Resend delivery requires `RESEND_API_KEY` and an authorized `EMAIL_FROM`. |
| Traces | Keep `TRACE_EXPORT=false` for offline work. Optional Langfuse export uses `LANGFUSE_BASE_URL`, `LANGFUSE_PUBLIC_KEY` and `LANGFUSE_SECRET_KEY`. |

For a **fresh disposable database only**, set the import process variable `T03_DATABASE_URL` to the same isolated target as the application. Verify the host and database name before running the following commands from the runtime. They change that database.

```bash
npx --no-install tsx scripts/import/run.ts migrate
npx --no-install tsx scripts/import/run.ts seed
```

Start with `npm run dev`. Open [the web app](http://localhost:5173). The API listens on port 3000. Use separate test accounts for citizen, officer and administrator journeys. Keep all workers disconnected from production.

## Verification and open issues

In the last reported run, dependency installation, the production build, type checking and linting succeeded in the reconstructed workspace. The test suite recorded **221 passed, 10 skipped and 3 failed**. Two failures in `t08b.workflow.test.ts` and one in `t12.observability.test.ts` returned `ASSIGNED` where the tests expected `RESOLVED`. The cause is still under investigation. Recheck these assertions on the commit used for the demonstration.

- Set `T03_TEST_DATABASE_URL` to the connection string for a separate disposable test database. Run browser checks with `npm run test:e2e` against an isolated environment.
- Live authentication, AI responses, email delivery and recovery after a lost connection still require end-to-end testing.
- Browser voice support depends on installed language resources. The simulated clock resets on API restart. Rate limits are local to each API process.
- Record fresh outcomes against the exact commit using the [execution log](../04_Test_Cases/Execution_Log.csv).
