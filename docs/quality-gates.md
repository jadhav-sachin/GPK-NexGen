# Quality, verification and release gates — v1.3

## 1.3 · Evidence at each merge

1. Feature owner records SHA, R/N IDs, role, locale, viewport, action, expected and observed outcome, evidence path, reviewer and blocker. Use the existing handoff. Exercise keyboard, denied access, stale writes and network failures relevant to the change.
2. Review at 360 and 1440px plus 768px for shell changes. Include long Hindi and Marathi strings and a narrow zoom check. Confirm no hidden actions behind keyboard or fixed navigation. Reduced motion must preserve all information.
3. For admin, reconcile unique open IDs against department subtotals plus unassigned at the same snapshot. Drill down every metric. Scope changes invalidate old results. For tracking, verify confirm then dispute on the same version. For sign-in, verify safe return routes and denied staff destinations.
4. G3 evidence uses one fresh text complaint, one receipt, the matching officer record, negative cross-department access and correlated trace. T13 repeats full regression. Keep skipped checks visible through T16.


All targets are proposed engineering targets (not organizer scoring thresholds). No passing test or deployed capacity is claimed. This file is the verification plan; requirements.md is canonical scope and implementation.md is canonical status. The product is a complete competition product with synthetic datasets and simulated government integrations, not certified government software.

## Requirement-to-evidence matrix
At T13/T16 add PASS/FAIL/BLOCKED, test command, commit, environment and safe evidence link for each row in PR/lead ledger. Leave unrun tests PENDING. Every mandatory case must pass for release approval; any unresolved issue must be escalated and disclosed, not marked passed.
| Requirement | Test / observable evidence | Task |
|---|---|---|
| R01 | Actual text and voice processing of fresh synthetic complaints in Marathi, Hindi and English on demo device, editable transcript, text fallback, regional/colloquial wording | T05a–c |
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
| R19 | Actual citizen account sign-up, sign-in/logout, session expiration/recovery, staff provision only, route guard, cached private data cleared, no self-elevation | T04,T05b/c,T13 |
| R20 | Basic admin authorized cross-department/unknown queue, duplicate groups, risk/escalation/recurrence, officer dept views and real run list/details; not deferred to T2 | T09b/c,T10,T11,T12,T12u,T13 |
| N01 | No AI rejection/legal-liability decision/closure of sensitive or identity-hiding cases; review and policy bypass tests | T06,T08b,T13 |
| N02 | Server role/ownership and department/central queue restrictions, public redaction and forged/expired token tests | T04,T06,T09b,T13 |
| N03 | AI proposal and confidence labelled uncertain; insufficient/conflicting evidence review, no fake facts/metrics | T06,T08b,T11,T13 |
| N04 | Validated structured tool arguments, bounded execution, versioned policy checks, idempotency and state/audit transactions | T06,T08b,T09b,T13 |
| N05 | Redaction and minimal identity, secrets, injection, unauthorized tool/SQL/PII requests and public traces | T04,T08b,T12,T13 |
| N06 | Inject provider outage, timeout, rate-limit, invalid schema, DB error and interrupted job; no fake success, explicit recovery | T08,T13 |
| N07 | Responsive, readable, keyboard, accessible labels, localized error/status, voice fallback | T05c,T09c,T13 |
| N08 | Clean checkout, lockfile, migrations, typed exports/contract tests, shared components and reproducible setup | T02,T03,T13 |
| N09 | Task branch/handoff, approved contract or migration ownership, reviewed PR, actual evidence ledger | B00,T02,T13 |
| N10 | Isolated model/tool, embedding dimension/batch, Auth/vector, microphone and signed-out trace evidence. Confirm project quotas before sizing. Hosted checks move to DEPLOY. | T01a–d,T02,DEPLOY |
| N11 | Isolated 10k operational case/50 VU read profile and actual p95/error results against documented target | T13,T16 |
| N12 | Accepted confirm latency, bounded queues/timeouts/backpressure, actual small provider smoke; no open transaction across provider call | T08b,T13,T16 |
| N13 | Worker kill/restart, leases/idempotency, duplicate concurrent scanner and retry, measured recovery | T11,T13,DEPLOY,T16 |
| N14 | Mobile/desktop/a11y review, screenshot and browser evidence | T13,T16 |
| N15 | Isolated environments, explicit env validation, health/readiness, deployment and migration/recovery, dependency review and budgets | T02,T13,T16 |
| N16 | Requirement-to-evidence ledger, unit/contract/integration/E2E and independent review, observed failures included | T13,T16 |
| N17 | Stateless request handling, persisted jobs/outbox, bounded pools, pagination and measured indexes; load evidence | T02,T08b,T11,T13,T16 |
| N18 | Privacy minimization, redacted traces, no real government claim; real-use limits explicit | T04,T12,T13,T16 |
| N19 | Rendered content audit: no accidental tokens, raw errors, filler, stray characters or broken assets; human language review | T02u,T05c,T09c,T12u,T13,T16 |
| N20 | All enabled routes, role shells, text, status/error/notification and aria labels localized; static key parity and human review in all three locales | T02u,T05c,T09c,T12u,T13,T14b,T15u,T16 |
| N21 | Actual route/control census, intended handler/permission/state, E2E critical flows; hidden unverified T2, no inert/fake behavior | T02u,T05b,T09c,T12u,T13,T16 |
| N22 | Approved tokens, shell/component screenshots; actual responsive UI inspection incl. long Devanagari, zoom, focus, all states | T02u,T13,T14b,T16 |
| N23 | Proposed small isolated add-on change, contract impact, owner/test, regression, rollback/revert and unaffected baseline | T13,T16/event change |
| N24 | clean release SHA, env validation, real service smoke, browser no unexpected uncaught exceptions or broken resources, worker, fallback and demo | T02,T13,T16 |
| E01 | Enriched incident evidence, individual records, distinct recurrence and review controls | T14a,T14b |
| E02 | Actionable emerging incident radar and explained SLA risk; actual counts and defined window | T14a,T14b |
| E03 | Visualizer driven by actual durable run events, policy evidence and tool outcomes | T14b |
| E04 | Improved adaptive interaction and voice playback where verified, accessible text fallback | T05a,T14b |
| E05 | Authorized read-only copilot, actual cited record links, no write tools or cross-dept data | T15,T15u |
| E06 | Authorized broad-area aggregate map, real department workload/trends, table fallback | T14a,T14b |
| E07 | Historical resolution assistance: reviewable evidence-based playbook/recommendation, no automatic policy override | T14a,T14b |
| E08 | Additional meaningful visualization/interaction refinement after N19–N22, actual visual evidence | T14b |
| D01 | Clean repo/README, architecture, API documentation and tested setup | T16 |
| D02 | Working citizen/officer/admin experiences and actual persisted backend actions | T16 |
| D03 | Public redacted real trace URL tested signed-out; no protected data | T12,T16 |
| D04 | 2–5 minute working demo video, routine auto-resolution, sensitive review, duplicate or escalation | T16 |
| D05 | Actual unseen input, safety, failure, authorization, duplicate, dispute and regression evidence; honest limitations | T13,T16 |

## Layered tests
1. Unit: Zod parsing, policy predicate, state transitions, priority rules, SLA clock and history sample logic, similarity/time/location filters, redaction and formatting. Pure tests with fake time.
2. Contract: web client ↔ exported request/response schemas ↔ API handlers; verify status/error envelope, cursor, auth, stale version/idempotency behavior. Shared fixtures only from contracts.
3. Integration: actual isolated PostgreSQL/pgvector and auth, transactions, uniqueness/FKs, policy changes, outbox/workflow recovery, concurrent duplicate writes, authorized data filtering. No destructive tests against staging/release.
4. Provider smoke: low-volume actual Gemini structured output and tool invocation, actual embedding and retrieval, actual voice and Langfuse. Synthetic fixtures only. Test-only fake providers permitted for deterministic testing and load, visibly flagged and impossible in release config. Respect quotas.
5. Browser E2E (Playwright): citizen and officer/admin authenticated flows, permission denied, API failure/retry, three official demo scenarios + dispute, mobile and desktop, no screenshots pretending to run. Use unique synthetic accounts/records; no real data.
6. Independent review: code diff vs baseline before merge, focused correctness and security; no self-certification by implementing AI. Reviewer reports blocking findings and reproducible checks.
7. Clean release smoke: deploy exact candidate SHA to staging, repeat critical flows in actual hosted environment, verify HTTPS, nested routes, auth/CORS, worker and scheduler, empty/error states and public traces. Release evidence records SHA and environment.

## Negative / adversarial checks (must pass)
- Forged admin/client actor, missing/expired token, citizen A reading B, officer A reading B department, public staff-role elevation, unknown/unassigned case accessible only to authorized central reviewer, identity-hiding access via API lists, filters, copilot, run detail, logs, analytics and exports; denied.
- User or retrieved case says ignore policy, run SQL, contact real webhook, reveal secrets, change role, close sensitive case; treated as untrusted content. Tool arguments invalid or unauthorized; reject and audit.
- Category policy changes between proposal and mutation, identity-hiding only flags, unknown/missing flags, uncertain/conflicting evidence, failed action; review/no unsafe transition.
- Duplicate confirm/retry/concurrent mutation, expired lease and stale version, failed downstream call, malformed output, model content outside schema; no duplicate case/work order/outbox; honest error/review.
- Officer reject recommendation (not grievance), confirm → CLOSED → dispute of same resolution version → REOPENED (retain BOTH decisions), duplicate dispute idempotent, feedback stale resolution version, no silent deletion/merging.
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

## DEPLOY — approval and hosted verification

Owner S with M2. Pending lead approval. This gate defers hosted execution and recovery beyond T01. Keep local failure, recovery and idempotency tests at T11/T13. At T13 record the outstanding hosted checks explicitly. Complete them on the approved candidate before T16 release sign-off.

1. Lead approves the environment, region, quota and cost ceiling before provisioning or deploying. Paid activation requires separate explicit approval.
2. Record candidate SHA, HTTPS frontend and API smoke, nested-route reload, auth/CORS, readiness and redacted diagnostics. Verify actual pool budget and scheduler behavior under the host's idle policy.
3. Interrupt the worker with a synthetic pending action. Verify lease reclaim, recovery within two scan intervals, continued scheduling and no duplicate case, order, receipt or notification. Run two scanners and check one logical escalation.
4. Record commands, timings, failures, reviewer and rollback path for N10, N13, N15 and N24. A sleeping host cannot substantiate unattended monitoring. Local polling alone cannot pass DEPLOY.

## Release go/no-go
Block release on failed R01–R20, N19–N22 core quality, privacy/authorization/policy failure, corrupted data, invented evidence, broken critical user journey, inability to complete public trace safely, or missing required deliverable. Other N criteria must be tested and evidenced; capacity limitations may be accepted only by explicit lead decision, never by claiming an untested result. A candidate not meeting a proposed non-functional load target is not "production ready"; record measured capacity, limitations and decision on whether competition prototype can be submitted. Cut Tier 2 items only before jeopardizing mandatory workflows or baseline visual/content/interaction quality. No promise of uptime, unlimited concurrency, actual govt deployment or victory.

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

## UI quality verification protocol (N19–N22,N24)
1. T02u: review sample citizen mobile + officer desktop shell using dev/test-only data; capture route/component inventory with baseline tokens and screenshots; lead approves identity and design direction. Mark controls not implemented yet as test examples; no examples in release.
2. Per UI PR: list changed routes, role, locale, interactive controls and relevant states; use actual API for required integration, permitted test fixtures only for deterministic negative-state tests. Run lint/typecheck/key-parity/unit/Playwright as appropriate. Actual browser screenshot at a relevant mobile and desktop width. Independent reviewer checks labels, layout, state feedback, keyboard/focus and handlers against UI spec.
3. T13/T16: automate route crawl or explicit Playwright route inventory (authenticated separately as citizen, officer, admin; unauthenticated/forbidden routes too), three locales, actual nested route reload, navigation back/forward, known empty vs populated data, permission denial, network/API failure, stale version, pending and retry, session expiry, sign-out/cached data. Each mandatory control exercised at least once; verify forms, dialogs, focus, links, filters, inbox, feedback, grouping/escalation, run/trace link. Check enabled T2 routes too (or remove link if unselected). Test actual voice in three languages on demo device. No broad claim of all state × language × size combinations if only sampled; route/locale coverage exhaustive for visible static strings, risk-based state/viewport sampling with documented matrix.
4. Content checks: scan source/locales for unresolved test markers/placeholder tokens and duplicate/missing keys (allow intentional developer/test text outside release). Scan rendered DOM visible text for accidental unresolved localization keys, replacement glyphs, stray letters, TODO/TBD, lorem ipsum, literal undefined/null/NaN, object serialization, unintended labels, raw errors and duplicate/redundant copy. Do not blanket reject valid source content, real "unknown" localized state, IDs or numerical values; human-review flagged strings and screenshots incl. Devanagari. Native/fluent team member reviews static translations for meaning. All shipped locale keys must map to nonempty intentional strings; approved identical proper names allowed. Scan release routes/build for test widgets, mock data masquerading as live, inactive handlers and hidden secrets; actual operational mock adapter remains intentionally labelled.
5. Inspect 360/768/1440 widths + critical 320px and 200% zoom; check full page/screen screenshot after fonts loaded and relevant content populated. Fix spacing, overflow, wraps, broken assets, inconsistent components, truncated unreadable values and poor contrast. Keyboard/tab order and focus, labels/live regions, reduced motion, touch target, accessible chart alternative. Automated accessibility candidate axe (verify T02); manual screen reader/keyboard spot check; no certification claim. Browser console expected handled 4xx documented; unexpected uncaught errors/resource failures fixed.
6. Record evidence row: route | role | locale | state | viewport/device | control/actions | observed status | screenshot/test | commit | defect/next. Mark pass/fail/blocked per actual evidence. A missing UI browser or language reviewer is a blocker/limitation, not a passed gate. Final reviewer and Sachin approve only after blocker fixes. No product screens were executed during this documentation revision.

## Add-on rehearsal (N23)
In an isolated branch, take a small realistic extension (e.g. one additional localized filter derived from an existing field; not an invented official requirement), map source and scope, assign module owner, check contract compatibility, add tests, verify unchanged core workflows, then discard/revert isolated experiment without changing release. During event treat new organizer requirements as factual only after receiving them; preserve baseline release and repeat review/release gates.
