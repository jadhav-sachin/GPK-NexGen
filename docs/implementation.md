# Implementation and verified progress — v1.1

Status: planning baseline only. All tasks PENDING; no build, service connection, test or deployment claimed. B00/T01 next, subject to pre-event code eligibility. Requirements IDs remain stable; quality-gates.md owns verification. Subtask IDs below are atomic work assignments, not additional scope. Single accountable owner per subtask. S=Sachin, M2=data/backend, M3=domain policy, M4=web. S backs up M2/M3/M4; M2 backs up S. Confirm allocations before beginning. Lead may reassign by recording owner/path change; never let two agents edit same files.

## Dependency graph and task register

| Task | Accountable owner | Dependencies | Deliverable / acceptance evidence |
|---|---|---|---|
| B00 | S | none | audit existing repo, original source manifest, eligibility and missing prerequisites; no code |
| T01a | S | B00 | disposable Gemini tool/structured outputs, embeddings, model quotas and Langfuse redacted public trace smoke |
| T01b | M2 | B00 | isolated Supabase Auth/Postgres/pgvector, pool, host and worker restart feasibility, cost ceiling |
| T01c | M4 | B00 | actual Marathi/Hindi/English speech browser/device smoke and fallback |
| T01d | M3 | B00 | read source policy notes; fixtures for dynamic flags, confirmation, unsafe bypass and mock receipts |
| T02 | S | all T01 | lock stack decisions, workspace, CI, env, typed contracts, fixtures and shell; clean install/build/test |
| T03 | M2 | T02 | migrations and atomic repeatable ingestion; hashes/counts/joins, replacement validation; R17 |
| T04 | M2 | T03 | server JWT/auth, role and protected identity tests; N02 |
| T05a | S | T02,T04,T06 | intake text API, draft/version/clarification (confirm via T06 domain); R01–R02 partial |
| T05b | M4 | T02; T05a for real integration | citizen shell and draft/text UI; contract fixtures test-only until live API; no duplicate submit |
| T05c | M4 | T05a,T05b,T01c | voice + localized citizen UI; real device evidence; R01–R02 |
| T06 | M3 | T03,T04 | domain lifecycle, confirmation persistence, deterministic policy, minimal authorized queue/tracking reads, dispatch/outbox primitives and audit; R03–R04,R15,N04 |
| T07 | M2 | T03,T01a | actual embedding corpus, retrieval and fallback; R05 |
| T08a | S | T05a,T06 | minimal orchestration, confirmed case → policy → persisted mock assignment; trace instrumentation |
| T09a | M4 | T02; T08a for real integration | minimal authorized officer queue and citizen tracking browser proof; R12,R14 partial |
| T08b | S | T08a,T07 | full RAG and typed tool execution, verified mock completion → RESOLVED, safe review, notifications; R09–R11 |
| T09b | M3 | T06,T08b | review/resolve/close, notification recovery, versioned confirm/dispute, authorized queue/timeline services; R12–R14 |
| T09c | M4 | T09a,T09b | full citizen/notification and officer/review flows; keyboard/mobile states; R12–R14 |
| T10 | M3 | T07,T08a | incident inference/group confirmation and preserved individual IDs; R06 |
| T11 | M2 | T06,T10 | owned sla module only (lead-approved transfer from M3); priority, historical heuristic risk, recurring alerts, escalation dispatch; R07–R08; scheduler tested |
| T12 | S | T08b,T09b,T10,T11 | fully instrumented real traces, public redacted link, audit/trace correlation; R15–R16 |
| T13 | S (all verify) | T05c,T08b,T09c,T10,T11,T12 | T1 integration gate; R01–R18, N01–N18 evidence, three scenarios and regression; no Tier 2 before lead passes core |
| T14a | M3 | T13 | Tier 2 evidence/analytics backend, radar and authorized aggregate data; no duplicate core intelligence |
| T14b | M4 | T13,T14a for live UI | evidence cards, trace visualizer, command centre, broad-area map, UI polish; E01–E04,E06–E08 |
| T15 | S | T13 | read-only grounded officer copilot; M2 reviews data queries; E05 |
| T16 | S (all verify) | T13; T14/T15 when time allows | final regression, load/recovery checks, deploy, demo video, clean README, submission evidence; D01–D05 |

### Integration gates
- G0: eligibility and source audit; no unauthorized event-specific build or reuse. Practice repo separate.
- G1: T01/T02 actual capabilities proven, versions and API/event contracts merged. Foundation smoke on dev/staging. No invented dependency behavior.
- G2: T03/T04/T06 domain + data/auth passing. UI may use contracts in isolated test fixtures meanwhile. T06 owns case creation; T05a calls it after T06 merges.
- G3: T05a/b, T08a, T09a: real confirmed text → one DB grievance → policy → assignment receipt → officer view → trace. Demonstrate on main or release checkpoint. Not full T05/T08/T09 yet.
- G4: T05c,T07,T08b,T09b/c,T10,T11,T12: complete all six powers and safety. T13 verifies all mandatory cases. Integrate continuously, not only at gate.
- G5: T14/T15 prioritize actual evidence UI, incident fusion, proactive intelligence, inclusive interactions; optional extras only if core stable.
- G6: T16 release candidate, regression, deployment and official submission. Reserve submission time; do not publish or submit without lead approval.

## Time and parallelism
36h planning budget: 3h foundation, 9h vertical slice, 9h parallel core, 5h integration/qualification, 4h differentiation, 4h release/demo, 2h contingency; actual clock adjusted against evidence. This assumes approved pre-event preparation of accounts/skill, not prebuilt unauthorized code. See lead-runbook.md for wave sequencing, owners and cut lines. No mandatory feature replaced by screenshots or canned demo. Integration/main checkpoints are not proof until checks are observed.

## Definition of done
- Dependencies merged; task branch scope and actual changes verified; shared contracts unchanged except approved PR.
- Acceptance IDs and actual commands/results include passing tests, failed/skipped/blocked tests with reason, live evidence where required, typecheck/lint/build and appropriate security checks.
- No raw secrets/PII, fake results or fixture-only production endpoints. Browser task tested on working UI; actual model integration verified with real calls.
- Independent reviewer for policy, auth, data migrations and tool mutations. Lead merges PR, runs combined checks, marks verified only on evidence.
- Task handoff includes branch, base/HEAD SHA, owner, paths, requirement IDs, test logs or safe screenshots, open risks and next task. Only lead updates this log.

## Progress ledger
| Date | Task | State | Owner | Commit/PR | Evidence / blocker / next |
|---|---|---|---|---|---|
| 2026-12-24 | planning | pending approval | S | none | v1.1 specification proposed; source pack audit verified (docs/source-audit.md); implementation and external service feasibility not verified |

Use states PENDING / IN_PROGRESS / BLOCKED / REVIEW / VERIFIED. Never delete failed results. Keep task results in PR bodies; lead appends concise entries on merge. If no PR yet, use a local handoff note outside repository; do not create competing progress logs. 
