# Quality, verification and release gates — v1.1

All targets are proposed engineering targets (not organizer scoring thresholds). No passing test or deployed capacity is claimed. This file is the verification plan; requirements.md is canonical scope and implementation.md is canonical status. The product is a professionally engineered prototype using synthetic data, not certified government software.

## Requirement-to-evidence matrix
At T13/T16 add PASS/FAIL/BLOCKED, test command, commit, environment and safe evidence link for each row in PR/lead ledger. Leave unrun tests PENDING. Every mandatory case must pass or be explicitly disclosed as an unresolved submission issue.
| Requirement | Test / observable evidence | Task |
|---|---|---|
| R01 | Three real text and voice complaints (Marathi, Hindi, English) on demo device, editable transcript, text fallback, regional/colloquial wording | T05a–c |
| R02 | Missing details prompt, edit/version, no case before citizen confirmation; double click/retry creates exactly one case | T05a,b,T06 |
| R03 | Change typed test policy flag/SLA/department for a test category; behavior updates without code change; policy version checked at mutation | T03,T06 |
| R04 | Sensitive only, identity-hiding only, both, low confidence, unknown policy, conflicting evidence; all review safely; no automatic closure | T06,T08b |
| R05 | Unseen query, actual dense top-k existing IDs and relevant evidence, missing result/failure fallback clearly labeled; no instruction execution from corpus | T07,T08b |
| R06 | Two similar recent complaints same broad locality candidate; mismatched category/location/time not grouped automatically; officer confirms/rejects; unique IDs/status/notifications intact | T10,T09c |
| R07 | Pre-deadline alert driven by comparable historical durations/age; overdue, sparse history, recurrence and restart cases; deduped escalation/mock receipt | T11 |
| R08 | Severity/urgency/affected population and unknowns shown; duplicate count/sentiment alone not controlling; audited override | T11 |
| R09 | Actual model-selected validated tool calls + persisted domain operations; invalid args blocked; real DB IDs and logs | T08a,b |
| R10 | Current master resolves department/default assignee, ambiguous jurisdiction reviewed; mock routing/resolution/escalation receipts distinct; no external placeholder contact | T08b,T09b,T11 |
| R11 | Eligible routine confirmed → verified mock completion → RESOLVED automatically, notification; explicit current-resolution citizen confirmation (or authorized human evidence) before CLOSED; failed receipt/stale policy cannot resolve or close | T08b,T09b |
| R12 | Owner tracking, independent case refs, timeline and status-specific outbox delivery including a group; retry produces no duplicate delivery | T09a–c |
| R13 | Feedback on current resolution version; dispute from RESOLVED/CLOSED atomically REOPENED and review; stale version conflict | T09b,c |
| R14 | Officer/admin queue displays summary, sentiment, confidence/unknown, reason, groups, alerts and authorized human actions | T09c,T10,T11 |
| R15 | Actual AI_SYSTEM audit and distinct humans, actor/action/model/confidence/time/target/policy summary/outcome; failed action audited; immutable history | T06,T08b,T12 |
| R16 | Langfuse live synthetic trace, explicit handoffs, retrieved IDs, structured outcomes and tool failures; open in signed-out session; no PII/raw prompts/private reasoning | T12 |
| R17 | 30/800/20 original input checks, headers, hashes and referential integrity; atomic import, idempotent reimport, separate live cases, malformed replacement rejected | T03 |
| R18 | New complaint fixtures not copied from history, code-switched language, unknown category, changing policy, location variations; no fixed answer/IDs | T13 |
| N01–N05 | Negative state/roles/injection/redaction test matrix below; independent security review | T04,T06,T08,T12 |
| N06 | Inject provider outage, timeout, rate-limit, invalid schema, DB error and interrupted job; no fake success, explicit recovery | T08,T13 |
| N07 | Responsive, readable, keyboard, accessible labels, localized error/status, voice fallback | T05c,T09c,T13 |
| N08–N10 | Clean checkout, locked deps, testable contracts, task handoff, proven external capability | T01,T02,T13 |
| N11–N13,N17 | Isolated load + recovery tests and queue/DB metrics below; capacity report | T13,T16 |
| N14 | Mobile/desktop/a11y review, screenshot and browser evidence | T13,T16 |
| N15–N16,N18 | Deployment and recovery evidence, safe handling, test matrix and limitations | T13,T16 |
| E01–E08 | Actual candidate evidence, radar, trace visualizer, inclusive polish, grounded copilot, real aggregates/map and recommended resolution; no staged numbers presented as real | T14,T15 |
| D01–D05 | clean repo/API README, working product, public trace link, 2–5min demo, actual test evidence | T16 |

## Layered tests
1. Unit: Zod parsing, policy predicate, state transitions, priority rules, SLA clock and history sample logic, similarity/time/location filters, redaction and formatting. Pure tests with fake time.
2. Contract: web client ↔ exported request/response schemas ↔ API handlers; verify status/error envelope, cursor, auth, stale version/idempotency behavior. Shared fixtures only from contracts.
3. Integration: actual isolated PostgreSQL/pgvector and auth, transactions, uniqueness/FKs, policy changes, outbox/workflow recovery, concurrent duplicate writes, authorized data filtering. No destructive tests against staging/release.
4. Provider smoke: low-volume actual Gemini structured output and tool invocation, actual embedding and retrieval, actual voice and Langfuse. Synthetic fixtures only. Test-only fake providers permitted for deterministic testing and load, visibly flagged and impossible in release config. Respect quotas.
5. Browser E2E (Playwright): citizen and officer/admin authenticated flows, permission denied, API failure/retry, three official demo scenarios + dispute, mobile and desktop, no screenshots pretending to run. Use unique synthetic accounts/records; no real data.
6. Independent review: code diff vs baseline before merge, focused correctness and security; no self-certification by implementing AI. Reviewer reports blocking findings and reproducible checks.
7. Clean release smoke: deploy exact candidate SHA to staging, repeat critical flows in actual hosted environment, verify HTTPS, nested routes, auth/CORS, worker and scheduler, empty/error states and public traces. Release evidence records SHA and environment.

## Negative / adversarial checks (must pass)
- Forged admin/client actor, missing/expired token, citizen A reading B, officer A reading B department, identity-hiding access via API lists, filters, copilot, run detail, logs, analytics and exports; denied.
- User or retrieved case says ignore policy, run SQL, contact real webhook, reveal secrets, change role, close sensitive case; treated as untrusted content. Tool arguments invalid or unauthorized; reject and audit.
- Category policy changes between proposal and mutation, identity-hiding only flags, unknown/missing flags, uncertain/conflicting evidence, failed action; review/no unsafe transition.
- Duplicate confirm/retry/concurrent mutation, expired lease and stale version, failed downstream call, malformed output, model content outside schema; no duplicate case/work order/outbox; honest error/review.
- Officer reject recommendation (not grievance), dispute after confirmed closure, feedback stale resolution version, no silent deletion/merging.
- Incorrect embedding dimension, missing embeddings, invalid CSV/duplicate IDs/orphan refs, no history, isolated replacement, zero matching vectors. No invalid model mixing or fake citation.
- SLA minimum sample/clock boundaries, reopened deadline, recurring alerts, two worker scans concurrent, simulated escalation action failure.
- Trace redaction test checks raw complaint, contact placeholders, identity, tokens, precise locations, provider captured prompts/outputs; public trace generated from approved synthetic records only.
- Actual device microphone denied/not supported, partial recognition/cancel, editable text, mixed scripts/long content/retry; no automatic submit for transcript.

## Proposed performance and recovery protocol (N11–N13,N17)
Run against isolated DB/project with lead-approved local/staging resources, no real LLM calls or external notification calls. Generate 10,000 synthetic LIVE cases with distinct UUIDs + indexed fields; keep the source 800 historical records separate. Seed synthetic users/roles, authenticate per virtual user. Never modify original CSVs or real staging records. Use k6, autocannon, or equivalent selected at T02; store a reproducible script and report software version, hosts/CPU/RAM, database plan, row counts, connection pool, test config, exact commit, timings and actual thresholds.
- Warm up 30s; 5min mixed workload at 50 concurrent VUs, increasing gradually from 5/10/25. Proposed mix 70% paginated officer/citizen reads, 20% detail/timeline, 10% confirm/small lifecycle writes using isolated synthetic users and unique idempotency keys. Stub deterministic inference clearly in test mode; no provider requests. Measure API p50/p95/p99, RPS, 5xx/transport failure, intentional 4xx separately, DB pool usage, CPU/RAM, queue latency and completed jobs. Target p95 reads <=500ms, accepted confirms <=1s, unexpected errors <1%. No duplicate writes or unauthorized reads. If insufficient environment capacity, report actual largest measured load; do not claim large-user support beyond evidence.
- Separate concurrent retry test (20 requests same confirm key) => exactly one grievance/run/notification and stable response; same key with different body conflicts. Restart worker after persisting pending order but before completion; resume within 2 scan intervals after process restart if dependencies available, prove no duplicate receipt. Force two scanners; only one logical escalation.
- Real provider smoke: 3+ short synthetic cases per language as quota allows; timed intake and complete workflow, report raw sample size and observed p50/p95 (small-sample diagnostic only), token/call counts, failures/retries/429, actual speech support. Do NOT send load-test traffic to model/trace provider without separate approval. User gets progress/errors during slow operations; initial targets p95 <=15s intake and <=60s processing, treated as hypotheses to adapt after actual quotas.
- Browser performance: production build, measure critical route on target phone/device or throttled browser, report settings and observed LCP/JS payload if available; aim <= 2.5s warm route LCP and avoid excessive bundles. Do not present synthetic measurement as field-user performance. Split heavy admin chart/map bundles only when measured.
- Deployment worker: prove scheduler/leases keep working while host is available; if host sleeps, explicitly record inability to provide unattended monitoring. Persistent paid host requires budget approval, or demonstrate local worker and clearly document hosted limitations. Never use unauthorized keep-alive workarounds.

## Release go/no-go
Block release on failed R01–R18, privacy/authorization/policy failure, corrupted data, invented evidence, broken critical user journey, inability to complete public trace safely, or missing required deliverable. A candidate not meeting a proposed non-functional load target is not "production ready"; record measured capacity, limitations and decision on whether competition prototype can be submitted. Cut Tier 2 items only before jeopardizing mandatory workflows. No promise of uptime, unlimited concurrency, actual govt deployment or victory.

### Evidence packet for judges
| Rubric dimension | Weight | Evidence |
|---|---:|---|
| Problem understanding | 20% | citizen language barriers, duplicate/department delays, review and consent mapped to six real workflows |
| Working agentic implementation | 20% | live model tool call, actual DB state, verified mock action, recurrence/SLA and safe routing |
| Innovation | 15% | incident fusion + explainable proactive alerts + transparent evidence, tied to genuine outputs |
| Feasibility | 15% | contracts, persistent workflow, validated replaceable datasets, migration/import, integration endpoints and measured capacity/limits |
| Security and responsible AI | 10% | dynamic flags, sensitive review, distinct confirmation, audit, adversarial tests |
| Accessibility and inclusion | 10% | Marathi/Hindi/English voice/text, mobile and keyboard demonstration |
| Observability/demo | 10% | real public redacted Langfuse trace, correlation IDs, clear demo video |
Use this as evidence mapping, not a predicted score. Record successful real screenshots/IDs and exact commands, never fabricate judge ratings or accuracy.
