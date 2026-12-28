# Implementation and verified progress — v1.3

## 1.3 · Resume from the reviewed integration branch

| Owner | Start in parallel | Evidence to bring back |
|---|---|---|
| Sachin | Verify current SHA, CI, contract review and Gemini smoke. T08a after T05a and T06 are available. | One confirmed case, policy decision, durable simulated assignment, trace ID and retry safety |
| M2 | Resolve isolated Postgres 17, Supabase migration, staff provisioning and recovery evidence. T07 after T03 and T01a, check quotas before batching. | Four skipped DB checks accounted for, vector dimension and actual retrieved IDs or empty fallback |
| M3 | Review intake delegation, prepare fresh sensitive, stale policy and concurrent retry scenarios. Arrange an independent reviewer of M3's T06 work. | No unauthorized transition, duplicate write or exposed identity |
| M4 | Refresh T02u shell, sign-in and T05 intake with shared components. Check target mic, translations and post-merge browser run. | Mobile and desktop evidence, T09a fixture shell ready for live T08a |

G3 requires T09a live integration after T08a. T08b and T10 both depend on T08a and T07. T09b follows T08b. T11 follows T10 and T06. T09c and T12 can then progress independently when their individual dependencies pass. T12u follows both. T13 gates optional work. Prepare host configuration early and retain DEPLOY approval. The ledger below or in implementation.md owns actual status. A design milestone never upgrades an engineering state.


Status on 2026-12-27: B00 and T01a–d evidence is in [feasibility](feasibility/README.md) for lead review. The corrected database URI and test-user JWT passed. T02 foundation merged at `976b1ee`. Local post-merge checks passed on `13e6abf`. T02 remains in REVIEW pending shared-contract review evidence and CI confirmation. T02u, T03, T04, T06 (`0ab4489`), and T05 (`d8deb5b`) have since merged; T05 and T06 post-merge static/unit/build checks passed on `d8deb5b` and remain in REVIEW pending Postgres 17 CI, live Gemini/mic smoke, and independent review. Confirm quotas before sizing or indexing. DEPLOY awaits separate approval. Requirements IDs remain stable; quality-gates.md owns verification. Subtask IDs below are atomic work assignments, not additional scope. Single accountable owner per subtask. S=Sachin, M2=data/backend, M3=domain policy, M4=web. S backs up M2/M3/M4; M2 backs up S. Confirm allocations before beginning. Lead may reassign by recording owner/path change; never let two agents edit same files.

## Dependency graph and task register

| Task | Accountable owner | Dependencies | Deliverable / acceptance evidence |
|---|---|---|---|
| B00 | S | none | audit current repo against v1.2, source manifest, final B00 evidence and missing prerequisites; no code |
| T01a | S | B00 | disposable Gemini tool/structured outputs, embeddings, model quotas and Langfuse redacted public trace smoke |
| T01b | M2 | B00 | isolated Supabase Auth/Postgres/pgvector, pool, host eligibility, local polling and budget options. Hosted recovery belongs to DEPLOY. |
| T01c | M4 | B00 | actual Marathi/Hindi/English speech browser/device smoke and fallback |
| T01d | M3 | B00 | read source policy notes; fixtures for dynamic flags, confirmation, unsafe bypass and mock receipts |
| T02 | S | all T01 | lock stack decisions, workspace, CI, env, typed contracts, fixtures and shell; clean install/build/test |
| T02u | M4 | T02 | lead-approved original identity, shared design tokens/component examples, route/state/control inventory, locale dictionaries and actual browser shell screenshots; N19–N22; no fixture routes in release |
| T03 | M2 | T02 | migrations and atomic repeatable ingestion; hashes/counts/joins, replacement validation; R17 |
| T04 | M2 | T03 | real citizen sign-up/sign-in/logout/recovery, staff provisioning, JWT/roles/protected identity, central review access and session tests; R19,N02 |
| T05a | S | T02,T04,T06 | intake text API, draft/version/clarification (confirm via T06 domain); R01–R02 partial |
| T05b | M4 | T02u,T04,T05a (shell can start after T02u; verify after all) | auth/citizen shell and draft/text UI; contract fixtures test-only until live API; no duplicate submit; R19 |
| T05c | M4 | T05a,T05b,T01c | voice + fully localized auth/citizen UI; real device evidence, locale key/quality checks; R01–R02,N20 |
| T06 | M3 | T03,T04 | domain lifecycle, confirmation persistence, deterministic policy, minimal authorized queue/tracking reads, dispatch/outbox primitives and audit; R03–R04,R15,N04 |
| T07 | M2 | T03,T01a | actual embedding corpus, retrieval and fallback; R05 |
| T08a | S | T05a,T06 | minimal orchestration, confirmed case → policy → persisted mock assignment; trace instrumentation |
| T09a | M4 | T02u,T08a (shell can start after T02u; verify after both) | minimal authorized officer queue and citizen tracking browser proof; R12,R14 partial |
| T08b | S | T08a,T07 | full RAG and typed tool execution, verified mock completion → RESOLVED, safe review, notifications; R09–R11 |
| T09b | M3 | T06,T08b | review/resolve/close, notification recovery, immutable resolution versions and confirm-then-dispute, authorized queue/timeline/basic admin overview services; R12–R14 |
| T09c | M4 | T05c,T09a,T09b,T10,T11 | all core citizen/inbox, officer and admin queue/review/incident/alert screens, locale parity, controls, keyboard/mobile states; R12–R14,R20,N19–N22 |
| T10 | M3 | T07,T08a | incident inference/group confirmation and preserved individual IDs; R06 |
| T11 | M2 | T06,T10 | owned sla module only (lead-approved transfer from M3); priority, historical heuristic risk, recurring alerts, escalation dispatch; R07–R08; scheduler tested |
| T12 | S | T08b,T09b,T10,T11 | fully instrumented real traces, public redacted link, audit/trace correlation; R15–R16 |
| T12u | M4 | T09c,T12 | core authorized run list/detail and redacted real trace evidence in all three locales; R16,R20,N19–N22 |
| T13 | S (all verify) | T05c,T08b,T09c,T10,T11,T12,T12u | T1 integration gate; R01–R20, N01–N24 evidence, route/state/control and locale audit, three scenarios and regression; no Tier 2 before lead passes core |
| T14a | M3 | T13 | Tier 2 evidence/analytics enrichments, historical resolution assistance and radar; reuse basic admin aggregates and core incident/SLA data; no duplicate core intelligence |
| T14b | M4 | T13,T14a | enhanced evidence cards, trace visualizer, command centre analytics, broad-area map, adaptive questions/playback if feasible and incremental UI polish; full localization; E01–E04,E06–E08 |
| T15 | S | T13 | read-only grounded officer copilot API/behavior; M2 reviews data queries, M4 implements UI in separate owned subtask T15u; E05 |
| T15u | M4 | T15 | fully localized authorized copilot UI, evidence links and failure states; E05,N19–N22 |
| T16 | S (all verify) | T13; T14a/T14b/T15/T15u when selected and verified | final regression, load/recovery checks, deploy, demo video, clean README, submission evidence; D01–D05 |

### Integration gates
- G0: user-reported pre-event permission, v1.2 repo/source audit; verify no unauthorized sharing. Work now on actual competition product.
- G1: Lead accepts T01 evidence. T02 verifies a clean local foundation, provider configuration, pinned versions and shared contracts. Record outstanding account quotas before final sizing. T02u design and locale approval precedes UI feature work. Hosted smoke follows DEPLOY.
- G2: T03/T04/T06 domain + data/auth passing. UI may use contracts in isolated test fixtures meanwhile. T06 owns case creation; T05a calls it after T06 merges.
- G3: T05a/b, T08a, T09a: real confirmed text → one DB grievance → policy → assignment receipt → officer view → trace. Demonstrate on main or release checkpoint. Not full T05/T08/T09 yet.
- G4: T05c,T07,T08b,T09b/c,T10,T11,T12,T12u: complete all six powers and safety. T13 verifies all mandatory cases. Integrate continuously, not only at gate.
- G5: T14a/T14b/T15/T15u prioritize actual evidence UI, incident fusion, proactive intelligence, inclusive interactions; optional extras only if core stable.
- G6: T16 pre-event release candidate, regression, approved DEPLOY evidence, demo readiness and evidence. During event, apply new requirements using change process and re-run affected/full release gates before official submission; do not publish or submit without lead approval.
- [DEPLOY](quality-gates.md) (S with M2): PENDING. Approve target and budget first. Verify hosted frontend/API, scheduler continuity, interrupted durable job recovery and deduplication before T16 sign-off. No paid activation authorized.

## Time and parallelism
Complete T01–T16 before the event as the working target; actual time available is lead-confirmed, not assumed. Prioritize mandatory end-to-end flows, baseline professional quality, then approved T2 enhancements. During the 36h finale use stable release, analyze add-ons early, implement in small scoped branches then reserve regression/deployment/demo/submission and contingency. See lead-runbook.md for relative schedule, owners and cut lines. No mandatory feature replaced by screenshots or canned demo. Integration/main checkpoints are not proof until checks are observed.

## Definition of done
- Dependencies merged; task branch scope and actual changes verified; shared contracts unchanged except approved PR.
- Acceptance IDs and actual commands/results include passing tests, failed/skipped/blocked tests with reason, live evidence where required, typecheck/lint/build and appropriate security checks.
- No raw secrets/PII, fake results or fixture-only production endpoints. Browser task tested on working UI against route/control/state and locale inventory, screenshots when changed, no stray/debug/filler content or broken controls; actual model integration verified with real calls.
- Independent reviewer for policy, auth, data migrations and tool mutations. Lead integrates through a reviewed local merge or GitHub pull request. The finalizing agent runs combined checks and records VERIFIED only on complete mandatory evidence.
- Task handoff includes branch, base/HEAD SHA, owner, paths, requirement IDs, test logs or safe screenshots, open risks and next task. The agent maintains this log on the lead’s behalf during authorized finalization on integration.

## Progress ledger
| Date | Task | State | Owner | Commit/PR | Evidence / blocker / next |
|---|---|---|---|---|---|
| 2026-12-24 | planning | REVIEW | S | none | v1.1 specification and source audit prepared; no service feasibility |
| 2026-12-25 | B00 | IN_PROGRESS (user-reported) | S | not supplied | partial agent audit shows moved source files; final B00 output/checks and commit not supplied |
| 2026-12-25 | v1.2 docs | REVIEW | S | not supplied | complete baseline refinement and static cross-check; apply to repo, finish B00, then T01; no application/hosting test claim |
| 2026-12-27 | B00 | REVIEW | S | base 64e0924 | [Baseline](feasibility/README.md) checked layout, tools, ignored env, six Git hashes, headers, IDs and joins. Local CRLF differences documented. Redistribution still requires permission. |
| 2026-12-27 | T01a | REVIEW | S | base 64e0924 | [Gemini and Langfuse](feasibility/T01a.md) structured JSON, AUTO tool round trip, 768-dimensional single/batch, redacted trace read signed out. Confirm actual project quotas. |
| 2026-12-27 | T01b | REVIEW | M2 | base 64e0924 | [Supabase](feasibility/T01b.md) initial invalid credentials resolved with updated test user. JWT, user, local logout, encoded URI, TLS, pool and rollback-only vector passed. Local polling only. |
| 2026-12-27 | T01c | REVIEW | M4 | base 64e0924 | [Speech](feasibility/T01c.md) real Chrome microphone in three locales, edited results and denied-mic fallback. Recheck product and demo device in T05c. |
| 2026-12-27 | T01d | REVIEW | M3 | base 64e0924 | [Fixtures](feasibility/T01d-fixtures.md) 10 fresh utterances and 12 scenarios checked statically. Independent review and later runtime tests pending. |
| 2026-12-27 | T02 | REVIEW | S | `3db9347` merged at `976b1ee`, tested `13e6abf` | `npm ci`, lint, typecheck and build passed. `npm test`: 56 passed (contracts, auth interface, env, health and trace boundary included), 2 T03 isolated DB tests skipped. `npm run test:e2e`: 11 passed, including three locales and offline/retry. Test DB health returned HTTP 200 ready with request ID. N09 shared-contract review and CI run evidence pending. T02u and T03 already consumed the merged foundation. No new assignment. |
| 2026-12-27 | T04 | REVIEW | M2 | feat/T04 (13e6abf) | Auth migration (`public.profiles`, `public.grievance_identity` + deny-by-default RLS), JWKS ES256/RS256 verifier, `AI_SYSTEM` internal identity, ownership/department/central-review/identity-hiding guards, redaction, auth router (`/api/v1/auth/*`), staff seed script and tests. `lint`, `typecheck`, `build` and `vitest` (56 passed, 2 DB tests skipped) passed. Live Supabase probe cancelled in sandbox; remote migration, staff seed, recovery email check and contract promotion pending lead review. |
| 2026-12-27 | DEPLOY | PENDING | S | none | Deferred per lead request. Approval, host selection, quota, cost and hosted N10/N13/N15/N24 evidence outstanding. |
| 2026-12-27 | T03 | REVIEW | M2 | a962b09 (feat/T03 fb69437, cb8684e) | Integrated into integration. Post-merge on a962b09: git diff --check, lint, typecheck, build, and 56/58 Vitest tests passed (19/19 CSV tests). 2 PostgreSQL tests in tests/import.database.test.ts skipped (T03_TEST_DATABASE_URL unset). Remaining: run DB tests against isolated PostgreSQL 17 and independent review before VERIFIED. Next: T04, T06, T07 (T02u/T04 already have merges on integration). |
| 2026-12-27 | T06 | REVIEW | M3 | 0ab4489 (feat/T06 c91ead2), tested d8deb5b | Integrated into integration. Post-merge on d8deb5b: git diff --check, lint, typecheck, build, and 67/71 Vitest tests passed (`tests/t06.policy-lifecycle.test.ts`: 8/8 covering P02–P11, dynamic policy changes, stale policy blocking, mock receipts, confirm→close→dispute→reopen, and HTTP auth). Skipped locally: `tests/t06.database.test.ts` (1), `tests/import.database.test.ts` (2), `tests/t05a.database.test.ts` (1) (T03_TEST_DATABASE_URL unset). Remaining: CI Postgres 17 confirmation and independent review before VERIFIED. Next: T08a, T07. |
| 2026-12-27 | T05 | REVIEW | S/M4 | d8deb5b (feat/T05 24fa7fe, d691814) | T05a intake API/migration (`20261227000400`, Gemini extractor with repair retry and category allowlist, versioned drafts delegating confirm exclusively to T06), T05b auth/citizen text UI, and T05c Web Speech (`en-IN`/`hi-IN`/`mr-IN`) UI/locales integrated. Post-merge on d8deb5b: git diff --check, lint, typecheck, build, and 67/71 Vitest tests passed (`tests/t05a.intake.test.ts`: 3/3). Pre-merge Playwright on feat/T05 printed 15/15 `ok` (4 citizen-intake, 5 design, 6 shell; Windows webServer teardown required manual cancel). Skipped locally: 4 DB tests (`T03_TEST_DATABASE_URL` unset). Pending before VERIFIED: live Chrome mic acceptance on target demo device, live Gemini intake smoke, fluent hi/mr string review, post-merge Playwright run, and CI Postgres 17 evidence. Next: T08a (parallel: T07). |
| 2026-12-29 | post-T06 hardening | REVIEW | S | `a9e2cc5` (`fix/post-T06-hardening` `d790e0d`), pushed in `e7ea781` | Preserved and published to `origin/integration` with database, policy, grievance, intake, contract, migration runner, and browser test harness hardening (`d790e0d`). Combined post-merge checks on `e7ea781`: `git diff --check` (0), `lint` (0), `typecheck` (0), `npm test` (79 passed, 4 skipped: `import.database` 2, `t05a.database` 1, `t06.database` 1 — `T03_TEST_DATABASE_URL` unset), `build` (0), `test:e2e` (19 passed). Pending: CI Postgres 17 execution evidence for all 4 DB tests (GitHub Actions API returned 404 unauthenticated; `gh` unavailable) and independent review. |
| 2026-12-29 | T02u v1.4 refresh | REVIEW | M4/S | `e7ea781` (`feat/ui-refresh` `11db147`, `c5d48ae`, `c1aa99f`) | Integrated non-fast-forward into `integration` and pushed (`485e8f8..e7ea781`). Implemented v1.4 Restrained Civic Modern design system (`#FAF9FC`, `#6426B5`, `#1B1232`, `nivaran.webp`, `favicon.svg`), S24/S25 shared tokens and components (`ActionButton`, `BrandMark`, `CaseRow`, `EmptyState`, `Field`, `LoadingState`, `LocaleMenu`, `SectionHeader`, `StatePanel`, `StatusLabel`), refreshed S01 landing, S02 unified auth (`<=440px`, no side photography, token cleanup), S03 citizen home, S04 intake, and S05 own list with URL filter sync, abort-safe pagination, and 409/restore retry. Reconciled docs (`AGENTS.md`, `design-system.md`, `execution-playbook.md`, `screen-specifications.md`, `ui-ux.md`, `user-flows.md`, portable `docs/design/screen-index.md` and `docs/design/INDEX.md`); retired `docs/visuals/`. Excluded 50 unapproved design reference binaries (`49` PNG, `1` JPG) via `.gitignore` (`docs/design/references/`) and preserved locally under `.local/stitch-v14/references/`. Independent C1 review: PASS (minor non-blocking observations on generic restore error text, unmount signal check, and `UnifiedAuthPage` query read). Pre-commit (`feat/ui-refresh`), isolated clean worktree at `c1aa99f` (no `.local/`, `.env`, or `docs/design/references/`; `npm ci` 0 vulns), and post-merge (`e7ea781`) all passed `lint`, `typecheck`, `test` (79 passed / 4 skipped), `build`, and `test:e2e` (19 passed). Deferred: S06–S23 (`T09a/b/c`, `T10`, `T11`, `T12/T12u`, `T14a/b`, `T15/T15u`). Pending before VERIFIED: CI Postgres 17 + Actions evidence, live Gemini product intake, live Supabase sign-up/recovery, target-device mic tests (`en-IN`/`hi-IN`/`mr-IN`), fluent Hindi/Marathi review, and lead/independent sign-offs. Next: `T08a`, `T07`, and `T09a` (shell/contracts check). |

Use states PENDING / IN_PROGRESS / BLOCKED / REVIEW / VERIFIED. Never delete failed results. Keep task results in the mandatory completion report and, when used, the PR body. The finalizing agent records actual post-integration results, preserving prior evidence. If no PR is used, keep the handoff in the agent response or a local ignored note. Do not create competing progress logs.
