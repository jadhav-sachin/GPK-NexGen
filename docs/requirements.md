# Product Requirements — Agentic Civic Intelligence & Grievance Redressal

Status: v1.2 implementation baseline for **Nivaran OS**. Feasibility evidence (`docs/feasibility/README.md` on the `integration` branch) informs foundation decisions. Product acceptance remains pending.

## 1. Mission and scope
Transform a reactive grievance portal into an inclusive, proactive, policy-governed agentic redressal platform. Demonstrate real backend execution, not a chatbot with simulated responses. Use a district-level synthetic demonstration; never claim actual government integration or verified real-world resolution.

Two committed tiers: **T1** = mandatory requirements and essential engineering; **T2** = competitive excellence after the full T1 integration gate passes, with all approved enhancements targeted for the pre-event release when feasible. No experimental third tier. Build a fresh product, under the Nivaran OS name.

## 2. Sources and precedence
- S1: `docs/sources/P_S_Hackfusion.mht` — organizer problem statement, six capabilities, sections A–H, rubric and checklist.
- S2: `docs/sources/HackFusion_Dataset_Guide.pdf` — pp. 1–3, data, workflow, safety and demonstration guidance.
- S3: `docs/sources/README_dataset_notes.html` — synthetic data and policy notes.
- S4: `data/source/` — original three CSVs listed below.

Organizer requirements and safety constraints take precedence over proposed enhancements. The category master is authoritative for category policy; historical cases are evidence only. If sources conflict, use the safer behavior and record the conflict for review. Lead-reported organizer instruction (2026-12-25): AI tooling unrestricted; complete website should be built before the event; further add-ons may be announced. This is user-reported, not independently verified in S1–S4. Proceed with pre-event implementation; review and record any additional written organizer rules before submission. Public source redistribution permission remains separate.

## 3. Users and experiences
| Actor | Experience and permitted responsibilities |
|---|---|
| Citizen | Multilingual conversational intake, own grievance tracking, confirmation, feedback and dispute |
| Officer | Authorized case queue, evidence, review, work orders and resolution |
| Administrator | Civic command centre, department oversight, alerts, read-only policy reference and authorized central review; policy mutation only through lead-approved validated import/administration change |
| AI_SYSTEM | Reserved system actor executing validated, explicitly permitted tools; not a user login |
| Public observer | Redacted demonstration traces and anonymized statistics only |

Four integrated experiences: Citizen Portal, Officer Workspace, Civic Command Centre, AI Intelligence Studio. One coherent responsive application; basic admin and audit/run access are T1, advanced visualizations/copilot T2. Detailed route/state specifications belong in ui-ux.md.

## 4. T1 — Functional requirements
Each row defines an observable acceptance condition. IDs remain stable and map to implementation tasks and tests.

| ID | Requirement | Acceptance criteria | Source |
|---|---|---|---|
| R01 | Multilingual conversational intake | Informal Marathi, Hindi and English complaints accepted in text and voice; preserve meaning and require editable transcripts, text fallback and explicit confirmation before submission | S1 capability 1 |
| R02 | Structured draft and clarification | Extract category suggestion, description, location, urgency and missing details; ask targeted follow-ups; no submission before explicit citizen confirmation | S1 capability 1; S2 p2 |
| R03 | Dynamic category policy | Load sensitive, identity_hiding, auto_resolution_allowed, SLA, priority and routing from master; changing a test policy changes behavior without code edits | S1 capability 2; S2 p2 |
| R04 | Safe decision gate | Sensitive or identity-hiding cases and uncertain/low-confidence cases enter human review; no sensitive auto-closure; unknown policy fails safely | S1 capability 2; S2 p2; S3 |
| R05 | Historical case memory | Embed complaints, retrieve top-k historical cases and display case IDs and relevant resolution evidence; retrieved text cannot override policy | S1 capability 3 |
| R06 | Duplicate and incident intelligence | Combine semantic similarity, broad location and time windows; propose incident groups for human confirmation; preserve every grievance ID, status and updates | S1 capability 4; S2 p2 |
| R07 | SLA and recurrence intelligence | Calculate configured due dates, use historical resolution durations and recurrence patterns to identify risks before breach; show bottlenecks and reviewable escalation alerts | S1 capability 5 |
| R08 | Holistic priority | Consider severity, urgency and affected population, not just complaint count; unknown inputs are explicit and reviewable | S1 F |
| R09 | Real agentic tool execution | Read categories/history and persist confirmed grievances, assignments and status changes through mock backend; tool results reflect actual state | S1 capability 6, B |
| R10 | Department routing and dispatch | Resolve department and assignee from master/directory; routing, resolution and escalation trigger persisted mock work-order/API/webhook actions; no real placeholder contacts | S1 capability 6, E |
| R11 | Routine auto-resolution | Demonstrate a genuinely permitted routine case using policy, confidence and verified mock action outcome; record resolution evidence; leave case RESOLVED after verified simulated completion; require explicit citizen resolution confirmation or authorized human closure with evidence and current policy approval; never equate dispatch alone with resolution | S1 capabilities 2/6, H |
| R12 | Citizen tracking and updates | Unique reference, authorized timeline and persisted simulated status notifications for submission, assignment, resolution, escalation and reopening for each case, including grouped cases | S1 capabilities 4/6, D |
| R13 | Dispute loop | Citizen can confirm or dispute resolution; dispute automatically reopens case and creates audit event | S1 E |
| R14 | Officer/admin view | Queue shows AI summary, sentiment, confidence, policy reason, duplicate groups, SLA and escalation alerts; authorized human review and resolution controls | S1 D; S2 p3 |
| R15 | Audit trail | Every AI action records AI_SYSTEM, model/agent, timestamp, confidence or explicit unavailable value, affected record, tool, policy, concise decision explanation and outcome; human actions distinguishable | S1 B/F; S2 p2 |
| R16 | Observability | Integrate Langfuse or equivalent; public redacted live trace link demonstrates handoffs, retrieved IDs, structured outputs, policy gates, tool calls/results and timing; no private reasoning or personal data | S1 C/H; S2 p3 |
| R17 | Mock backend and ingestion | Validated import of three datasets with unchanged IDs and referential integrity; API supports read/write workflows and documented contracts | S1 A/B; S2 pp1–3 |
| R18 | Generalization | Exercise fresh unseen complaints, varied wording/languages, unknown categories, ambiguous locations and policy changes; no hardcoded demo answers or dependence on exact supplied rows | S1 data notice |
| R19 | Account and access journeys | Citizen self-service sign-up/sign-in, sign-out, session expiry and verified account recovery via supported auth; officer/admin provisioned by authorized staff only; role-aware navigation and route denial; no public role elevation | Project completeness |
| R20 | Core operational dashboards | Officer queue, basic admin cross-department queue/overview, duplicate groups and SLA/recurrence/escalation lists, authorized reviewer actions and basic real audit/run view are complete before optional analytical enhancements | S1 D/C; S2 p3; project completeness |

## 5. T2 — Competitive excellence
These are project decisions, not additional mandatory organizer requirements. Implement after T1 integration; deepen existing capabilities rather than add unrelated systems.

| ID | Enhancement | Acceptance criteria |
|---|---|---|
| E01 | Incident Fusion | Officer sees candidate grouping evidence, recurrence, affected area and individual complaint links; can confirm or reject grouping |
| E02 | Civic Early Warning | Explainable SLA risk factors and emerging incident radar with actionable alerts; label heuristic scores as estimates, not validated probabilities |
| E03 | Transparent Agent Intelligence | Live execution visualizer driven by real workflow events; decision evidence cards show applicable policy, retrieved cases and tool outcomes |
| E04 | Inclusive experience | Enhanced adaptive questioning and accessible voice playback where feasible; three-language UI and text/voice intake are baseline, not optional |
| E05 | Officer Copilot | Permission-aware answers grounded in operational data with references; no unrestricted SQL or unapproved write actions |
| E06 | Civic Command Centre | Broad-location hotspot map, department workload, trends and SLA insights; no precise complainant locations |
| E07 | Resolution assistance | Historical resolution playbooks and reviewable recommendations; citizen feedback and reopening remain available |
| E08 | Product polish | Additional refined data visualization, workflow efficiency and meaningful motion; baseline responsive, accessible and complete UI is mandatory under N07/N14/N19–N22 |

Excluded from committed scope: knowledge graphs, what-if simulators, advanced image comparisons, multimodal image analysis, automated report generation, automated workload balancing, additional model-provider implementations, custom model training, blockchain, Kubernetes and real government integrations. Basic simulated notifications remain mandatory; real email/WhatsApp delivery is not required. Revisit exclusions only with explicit approval.

## 6. Data requirements
| Original CSV | Rows | Role |
|---|---:|---|
| grievance_category_master.csv | 30 | Authoritative policy, category, SLA, department and assignee |
| mock_grievance_history.csv | 800 | Historical retrieval, duration and recurrence evidence |
| department_directory.csv | 20 | Illustrative department, jurisdiction and mock routing |

Required joins: history.category_id → master.category_id; history.department_id → directory.department_id; master.responsible_department_id → directory.department_id. Validate columns, types, unique IDs and foreign keys. Preserve original files and IDs. Separate historical and live operational records. Handle missing resolution dates/text without inventing outcomes. Keep import repeatable and testable. All source records, locations, SLAs and contacts are synthetic; never contact placeholder addresses or endpoints. Actual judging uses unseen scenarios according to S1; supplied data is for prototyping.

## 7. Safety and engineering requirements
| ID | Requirement / verification |
|---|---|
| N01 | Never automatically reject a grievance, determine legal liability or auto-close a sensitive case. Identity-hiding cases remain in human review per S3. Test policy bypass attempts. |
| N02 | Enforce authorization server-side; citizens access only their own cases; officer/admin access follows assigned permissions; public views are redacted. |
| N03 | AI outputs are recommendations, not verified facts. Confidence is not assumed calibrated; uncertainty routes to review. No fabricated evidence, resolution or metrics. |
| N04 | Validate structured AI outputs and tool inputs; use deterministic policy gates, bounded execution, idempotent writes and auditable state transitions. Test duplicate requests and invalid actions. |
| N05 | Protect personal data and secrets; redact public traces and logs; treat user/retrieved content as untrusted data; test prompt injection and unauthorized tool requests. |
| N06 | Handle provider/network failures with clear recoverable errors and safe human-review fallback; never claim success for failed actions. |
| N07 | Accessible responsive interface, keyboard support, readable contrast, language and text alternatives to voice. |
| N08 | Maintain modular TypeScript architecture, shared contracts, reproducible setup, migrations, lockfile and automated checks; no dependency on coding-agent conversation history. |
| N09 | Use repository specifications as source of truth; task acceptance criteria, tests, Git checkpoints and verified progress; agents ask before changing approved scope/architecture. |
| N10 | Validate structured generation, tools, embedding dimensions and quota, Auth, pgvector, multilingual speech and redacted public traces. Track account limits before capacity decisions. Hosted deployment and worker recovery require lead approval and evidence at DEPLOY before release. |

## 8. Proposed lifecycle and architecture boundaries
Conversation → structured draft → citizen confirmation → submitted → assessment/policy gate → permitted automated action or human review → verified simulated resolution → citizen confirmation or authorized human closure → CLOSED; citizen dispute at RESOLVED/CLOSED → REOPENED. Track assignment, work orders, incident membership and SLA monitoring throughout. Exact state transitions and auto-resolution semantics belong in architecture.md; they must satisfy R04, R11 and R13.

Current technical direction (provisional, not a locked dependency list): TypeScript modular monolith; React/Vite, Tailwind/shadcn, i18next/react-i18next candidate, Express, Supabase PostgreSQL/Auth, pgvector, Gemini/Google Gen AI SDK, Zod, Langfuse, typed explicit workflow engine, npm workspaces, Vitest/Playwright. UI candidates: Motion, TanStack Query, React Router, Recharts, Leaflet/OpenStreetMap. Keep provider interfaces small; implement Gemini only initially. No microservices or uncontrolled autonomous agents. Architecture details and feasibility results belong in architecture.md.

## 9. Official rubric (S1 G)
| Dimension | Weight |
|---|---:|
| Real-world problem understanding | 20% |
| Technical quality and working agentic implementation | 20% |
| Innovation and appropriate AI use | 15% |
| Feasibility and integration potential | 15% |
| Security, privacy and responsible AI | 10% |
| Accessibility and inclusion | 10% |
| Observability, traceability and demo quality | 10% |

## 10. Release and demonstration acceptance
- D01: Clean GitHub repository and comprehensive README describing mock APIs, architecture and setup.
- D02: Working citizen and officer/admin experiences; actual backend state changes and traceable decisions.
- D03: Public redacted live observability link, verified accessible without exposing personal data.
- D04: 2–5 minute video demonstrating one auto-resolved routine case, one sensitive case retained in human review, and one duplicate grouping or escalation scenario.
- D05: Test evidence for unseen multilingual inputs, policy bypass, duplicate preservation, dispute reopening, provider failures and authorization. Report actual results, not invented accuracy or judging scores.

## 11. Open decisions
Approved visual design; hosting/worker plan and budget; account quotas and SDK pins; confidence thresholds, risk scoring and similarity/time windows; target-device speech acceptance; exact schema/contract fields during foundation; any newly published event add-ons. Lead-reported pre-event/AI permission is accepted for planning. Resolve in the relevant specification or implementation task, not by silent coding-agent assumptions.

## 12. Documentation map
requirements.md (this file): scope and acceptance; architecture.md: technical design, schema, contracts, workflows and decisions; ui-ux.md: experience design; implementation.md: tasks and verified progress; root AGENTS.md: portable agent instructions; root README.md: setup and project overview. Original sources remain unchanged. Do not duplicate canonical requirements across documents.

## 13. Dataset acceptance and source traceability
Use all three organizer CSVs as development/prototype runtime reference inputs; the organizer explicitly excludes this pack from actual evaluation and live judging. Support a validated replacement pack if supplied and permitted; never hardcode these records or assume a replacement will be provided. Import every valid supplied row, preserve source fields and IDs, and use the category master for policy, history for evidence and the directory for routing. The supplied counts are acceptance checks for this specific pack, not application limits. Fresh judging inputs must work without hardcoded answers. Record source checksums and import counts. A replacement dataset must pass the same schema and integrity checks before activation. Never treat historical AI closure as authorization.
Official optional bonuses (GIS, automated email/WhatsApp, image verification) are not mandatory; broad-area GIS is selected for T2, simulated notifications for T1, image verification and real delivery excluded. The public trace must expose concise decision evidence and handoffs, not private model reasoning. R11 requires automatic resolution of a permitted routine case, not automatic closure. All 25 ordinary source policy notes require human/customer confirmation for closure. Initial submission confirmation is not resolution confirmation.


## 14. Measurable release quality (project targets, NOT organizer thresholds)
These are proposed engineering acceptance targets, not existing measurements or promises of production capacity. See quality-gates.md for the test protocol. If the chosen plan cannot meet a target, report the observed result and obtain a recorded scope/capacity decision; never silently lower it.
| ID | Requirement | Candidate acceptance target |
|---|---|---|
| N11 | Throughput & responsive reads | Seed 10,000 separate generated operational cases in an isolated test DB; warmed API p95 <= 500 ms for paginated reads at 50 concurrent virtual users; transport/5xx failure rate < 1% over 5 min. No real provider calls in this load test. |
| N12 | Asynchronous AI & bounded resources | Confirm persists one case and accepts a run within p95 <= 1 s in the same test profile; bounded per-user and global AI concurrency, timeouts, retry budget, backpressure/429 or review, no blocked DB transactions during provider I/O. Separate small real-provider latency smoke; report observed p50/p95, availability and quota. |
| N13 | Recovery & integrity | Kill/restart worker during a synthetic pending action; recover within two configured scan intervals after restart, no duplicate work order, case or notification; all enabled scheduling works after deploying/restarting. No promise of uptime while hosting is idle. |
| N14 | Accessibility & frontend quality | Critical citizen and officer flows at 360, 768, 1440 px; no horizontal overflow except intentionally scrollable tables; keyboard/visible focus, accessible labels and errors, AA contrast targets; no unresolved critical automated accessibility findings; verify Marathi/Hindi glyphs, long text and mobile microphone permissions manually. |
| N15 | Operational readiness | Separate dev/test/staging identities and DBs or isolated schemas, explicit environment validation, bounded logs/redaction, liveness/readiness, repeatable deployment and recovery runbook, migration/rollback plan (prefer forward repair), dependency/security review, budget/quotas recorded. |
| N16 | Testability & traceability | Requirement-to-test/evidence matrix, negative and unseen multilingual cases, contract tests, idempotency/retry/authorization integration tests, browser flows, independent review for high-risk mutations. No invented test results. |
| N17 | Scalability architecture | Stateless API, persistent workflow state and outbox, bounded pool and keyset pagination, measured indexes, no in-memory source of truth; scale worker/API independently if needed. No claim of thousands of actual simultaneous citizens without measured evidence. |
| N18 | Privacy & real-use readiness | Minimize sensitive content; allowlisted redacted trace fields, no raw transcript/identity in public logs; label synthetic data/actions honestly and clearly, without putting unnecessary disclaimer copy on every surface. Live government adoption requires separate authorized datasets, agency integration, policy/legal/privacy assessment, accessibility/security review and operational support. |

## 15. Production-quality competition experience (project acceptance, not additional organizer scoring rules)
| ID | Requirement | Acceptance criterion |
|---|---|---|
| N19 | Content integrity | Zero unintended visible placeholder/debug text, stray characters, raw translation keys/JSON/stack traces, broken icons/images, duplicate labels or unexplained status. Purposeful text only; facts, labels, data and units accurate. Audit rendered pages and states, not only source grep. |
| N20 | Complete interface localization | All shipped user-facing routes (citizen, officer, admin, authentication and studio), forms, navigation, statuses, dialogs, errors, empty/loading states, accessible names and notifications support English, Marathi and Hindi. Static locale resource keys have parity and human review of actual strings; persist explicit choice; preserve original complaint/evidence text; do not imply arbitrary source text is translated. |
| N21 | Interaction completeness | Every enabled navigation/control has a defined working action, permission, disabled/pending/success/error handling where applicable; no links to unfinished features, fake controls, test fixtures in release or accidental dead ends; all declared T1 routes implemented and T2 routes shown only when verified. |
| N22 | Unified visual quality | T02u approves a unique visual identity, shared tokens/components, type, layout, iconography, responsive and localization patterns. Screenshot review of actual integrated screens at T13/T16 detects clipping, alignment, overflow, poor readability and inconsistent components; no unnecessary decorations, copy or animation. |
| N23 | Adaptability/change control | A new organizer requirement can be mapped to an existing domain/module or an approved extension, with owner, versioned contracts/migrations if needed, tests, safe compatibility and rollback/forward repair. No redesign by default, no arbitrary plugin system. Rehearse one small synthetic change in isolation and restore baseline. |
| N24 | Release operational completeness | Versioned clean-build release, private configuration, actual seeded synthetic demo, documented setup, deterministic fallback only for tests, deployment smoke and reset/recovery checklist; no unverified integration marketed as live. Clean release browser console (no unexpected uncaught app errors) and no unintended failed resource requests; expected errors handled/reviewed. |

N19–N24 are core quality requirements; the premium optional enhancements must not delay or lower them. All actual results remain pending until verified.

## 16. Closure policy reconciliation (v1.2)
The actual source master contains 25 ordinary rows whose policy_note says closure follows configured policy and human/customer confirmation; the five sensitive rows require mandatory human review and no automatic closure. Consume typed flags dynamically; do not use a hardcoded sensitive category list. Default all closures to requiring separate resolution confirmation or authorized human evidence/reason. Routine successful automation can set RESOLVED before feedback; this satisfies the official routine auto-resolution demo. Never use initial draft confirmation as evidence of resolution acceptance. If a replacement pack adds policy semantics not modeled, fail safely to human review until lead approves a typed policy mapping.
