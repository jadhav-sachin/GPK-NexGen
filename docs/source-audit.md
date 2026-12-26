# Organizer source audit and revision notes — v1.2 (2026-12-25)

Prior v1.1 audit (2026-12-24): verified the seven supplied v1.0 Markdown documents against the supplied problem statement MHT, 3-page dataset guide, dataset notes, and all three CSVs. Parsed MHT MIME HTML text and PDF text; inspected actual CSV headers, counts, joins, policy notes and dates. This is a static document/data audit, not application validation. No live organizer change verification or final eligibility confirmation performed. The supplied problem statement snapshot is the source of truth unless organizer announces a change.

## Source manifest (byte-preserving input copies)
Downloaded Library copies had suffixes (2)/(3); keep canonical repo filenames below, preserving exact bytes. Verify redistribution permission before committing public sources. The delivery archive contains revised specs only; put original source files from the user's pack in these paths. Hashes identify this specific pack, not acceptance constraints for replacement datasets.

| ID | Canonical path | SHA-256 |
|---|---|---|
| S1 | docs/sources/P_S_Hackfusion.mht | b283058692f29338935900c3427dd341316cb3b7494c9f4c6f42e59469e607b4 |
| S2 | docs/sources/HackFusion_Dataset_Guide.pdf | 42c28fb48c7316243c36707fd35a30c40501a559baeb8f63a5d374a2c0fa990d |
| S3 | docs/sources/README_dataset_notes.html | 315deeca8d5d5ae0a3aa6516feb4b3ae33b1ce733108e2aa73ab348eac0b4764 |
| S4a | data/source/grievance_category_master.csv | ac74d7cf079cba9f1d4d668151be216285b42eac82a6e021c1fd0c6404e74c94 |
| S4b | data/source/mock_grievance_history.csv | 75c0dc27811ea86db86975f81e061a1940b7dbb8a1eeadf1c02e0b1754d3418e |
| S4c | data/source/department_directory.csv | b4d2be047f36ad622db6fdedd98284b4c3b20996321df671a4a9e21b162938b1 |

## Actual file checks (observed static results)
| Check | Result |
|---|---|
| Category master count and unique category_id | 30/30 |
| History count and unique grievance_id | 800/800 |
| Directory count and unique department_id | 20/20 |
| Master responsible_department_id → directory | 0 orphan rows |
| History category_id → master and department_id → directory | 0 orphan rows across required joins |
| History department_id vs category responsible_department_id | 0 mismatches in this pack |
| Category policy combinations | 25 false/false/true; 5 true/true/false (sensitive/identity_hiding/auto_resolution_allowed) |
| History sensitive flag vs master | 0 mismatches in this pack |
| Historical sensitive cases marked ai_auto_closed=true | 0 among 127 sensitive cases |
| Missing resolution_date | 304 rows; expected for unresolved statuses; retain nullable fields |
| Resolution date before submission date | 0 in supplied data |
| History status | Closed 294; In Progress 220; Resolved 202; Submitted 84 |
| Geography | 16 sample talukas; 51 distinct localities |
| Historical AI auto-closed examples | 93 rows; evidence only, never current policy authority |

Static checks do not prove a runtime importer or model. All three tables' complete source fields listed in architecture.md; T03 enforces types, FKs, dates, required headers, checksums, versioning and atomic imports. No app limits based on these counts.

## Important reconciliation: auto-resolution ≠ closure
S1 requires a routine auto-resolved case, but S4a's 25 routine policy_note values require closure to follow configured policy and human/customer confirmation. The other five notes require mandatory human review and no auto-close. v1.0 allowed routine closure after a mock receipt + notification alone; that did not explicitly require separate resolution confirmation. v1.1 safely resolves routine automatically only after permitted verified mock outcome, leaves RESOLVED pending separate citizen confirmation or authorized human closure, records notification, and allows dispute/reopening. Never let initial intake confirmation count as resolution acceptance. Sensitive or identity-hiding cases always stay in human-controlled review/closure. Current typed master flags are the source of truth; never use historic ai_auto_closed as permission or hardcode the five IDs.

## Official requirement coverage crosswalk (not implementation status)
| Organizer source section | Correct coverage in revised specs | Task/evidence |
|---|---|---|
| Six powers 1, S2 p2 | R01–R02 voice/text Marathi/Hindi/English, structured draft/confirmation | T05, T06 |
| Power 2, section F, S2 p2, S3 | R03–R04,R08,R11,N01–N05 dynamic flags, human review, no rejection/liability, priority | T06,T08,T11 |
| Power 3 | R05 dense RAG, retrieved history as evidence | T07,T08 |
| Power 4 | R06,R12 semantic + location + time, distinct grievance IDs and updates | T10,T09 |
| Power 5 | R07 proactive deadline and recurrence, history, supervisors | T11 |
| Power 6/section B | R09–R10,R15,R17 real backend read/write, work-order/notifications and AI_SYSTEM logs | T03,T08,T11,T12 |
| Section C, S2 p3 | R16 public live Langfuse trace, handoffs and concise evidence; no private chain of thought or PII | T12 |
| Sections D/E | R12–R14 citizen tracking, officer/admin queue, dispute loop, actions/notification | T09,T10,T11 |
| Section F | N01–N06 privacy, oversight, no fabricated facts, explicit risk/uncertainty | T06,T08,T13 |
| Section G | rubric 20/20/15/15/10/10/10; mapped in quality-gates.md | T13,T16 |
| Section H, S2 p3 | D01–D05 clean GitHub/README, public trace, 2–5 minute video + routine/sensitive/duplicate or escalation | T16 |
| Data notice | R17–R18 development pack excluded from actual judging, fresh unseen scenarios | T03,T13 |

GIS hotspot map, real automated email/WhatsApp and image verification are optional bonuses per S1. Keep broad-area map as selected Tier 2; simulated notifications are core; actual third-party email/WhatsApp and image verification excluded unless approved after core. The supplied pack is synthetic, not official government records; no real contact channels.

## v1.0 → v1.1 audit of documents
| Existing file | Strength | Correction/refinement |
|---|---|---|
| requirements.md | complete major official feature coverage, easy IDs | separate closure consent, source-pack role, N11–N18 measurable targets and privacy/release readiness |
| architecture.md | domain model, provider adapters, safe mutations | explicit typed handoffs, worker queue, contract freeze, role/module ownership and host gate |
| ui-ux.md | all main screen routes and feedback states | one design system, responsive state/locale gate and confirmation copy |
| implementation.md | T01–T16 and core priority | atomic ownership/subtasks, remove cyclic/incomplete wave assumptions, single verified progress ledger |
| execution-playbook.md | portable prompts and PR strategy | atomic launch/task scopes, worktree separation, no parallel shared log edits, load/recovery gates |
| AGENTS.md | portable instructions and safety | concrete preflight/stop/verify/handoff protocol, lead-only shared file ownership |
| README.md | overview and intended setup | explicitly pending feasibility, archive layout/links, safe mock resolution/closure semantics |
| New: lead-runbook.md | — | human actions/accounts, task coordination, timebox and submission |
| New: quality-gates.md | — | complete requirement/test traceability, real provider checks, isolated capacity/recovery and release evidence |
| New: source-audit.md | — | original-source integrity and decisions |

Original v1.1 unresolved list (superseded where addressed by v1.2 below): exact AI/pre-event/redistribution rules, hosting budget/quotas and persistent worker deployment, speech support on actual browser, versions/model IDs, auth/project configuration, approved team allocation, exact contract definitions and actual quality measurements. The product name is finalized as Nivaran OS. Resolve remaining items through B00/T01/T02; do not mark them complete now. No implementation code or credentials supplied; user originals left unchanged.

## v1.2 re-audit — 2026-12-25
Re-read all ten v1.1 specifications and the supplied six original files, including actual MHT problem description, PDF guide and dataset notes; matched all six SHA-256 values to manifest and repeated CSV counts, unique IDs, joins, sensitive policy consistency, and date checks. No source changed. The user reports directly that AI tools are unrestricted and complete website is expected before the event, with possible add-ons; this instruction is accepted for planning (not independently stated in supplied S1–S4). Public source redistribution and any subsequent written add-ons remain to verify.

### Required vs project decisions
- All six official powers, sections A–H, 3 CSV ingestion, exact flags, mock actions, individual IDs, uncertainty/human review, auditable AI_SYSTEM, public redacted trace, core citizen + officer/admin views, dispute reopening and 2–5 minute video remain mandatory. R01–R18 unchanged in scope, expanded R19–R20 cover project account journeys and explicit basic staff/admin/trace screens.
- S1 D and S2 p3 specifically require duplicate groups and escalation alerts visible in admin. v1.1 listed admin features mainly in Tier 2; v1.2 moves the functional core admin/alerts/incidents and run view to T1, keeps advanced map/radar/visualizer/copilot T2.
- Original source category policy remains authoritative: routine auto-resolution can reach RESOLVED after verified persisted mock completion; no closure merely from dispatch/notification; current version resolution confirmation or authorized human closure required. Sensitive/identity-hiding closure human-only. v1.1 feedback uniqueness per resolution version would prevent later dispute after confirming that version. v1.2 immutable resolution version + separate confirm and dispute decisions preserves both histories.
- Original requirements say multilingual complaint handling; full static interface localization (all enabled roles/routes), visual identity, sign-up/recovery, content audit, interaction completeness, capacity targets and extension rehearsal are our product requirements, not invented organizer scoring rules. Chosen scope: full English/Hindi/Marathi across shipped screens, rather than citizen-only; human review and actual text/voice tests required.
- Official optional bonuses remain optional. No unapproved real government integration, real contact dispatch, image verification or extra architecture. Broad-area map remains T2. Existing T2 additions retained; implement only after mandatory core and baseline quality passes.
- Actual development data excluded from evaluation/live judging per S1; support unseen inputs, validated replacement data when provided/authorized, do not train/claim verified accuracy from synthetic records. Never infer actual government outcomes or precise complainant coordinates.
- Official references to reasoning are implemented as concise auditable decision explanations, handoffs, policy and evidence, not private model reasoning.

### v1.1 → v1.2 document synchronization
| File | Reviewed / correction |
|---|---|
| README | product status and clarified permission scope, setup still pending, original sources unchanged |
| AGENTS | consistent gate/owner handoff, strict UI/content/locale rules, add-on change protocol |
| requirements | retain six powers, R01–R18/E01–E08/N01–N18/D01–D05, explicit R19–R20, N19–N24; mandatory vs optional quality |
| architecture | role/unknown review routing, versioned resolutions & feedback, safe auth, real run events, shared locale semantics and extensible typed modules |
| ui-ux | approved visual system, complete route/scope/control/state inventory, three locales, zero-unintended-content and browser review |
| implementation | T02u design gate, T12u core run UI, T15u copilot UI; dependencies, single accountable owners, pre-event schedule, B00 partial status accurately recorded |
| execution-playbook | matching agent tasks, independent UI review, scoped add-on prompt, safe existing-repo update |
| lead-runbook | human prerequisites, verified design and quality gates, pre-event completion then 36-hour add-on/regression plan |
| quality-gates | test traceability of all R/N/E/D IDs and real UI/locale/content/safety/auth/recovery evidence |
| source-audit | verified source hashes, original requirement coverage, revision rationale and remaining verification gaps |

At the time of the v1.2 archive, the following items remained open. See [B00 and T01 evidence](feasibility/README.md) and the [current ledger](implementation.md) for subsequent results.

Remaining feasibility/approval: B00 final repository report and baseline SHA; actual account/model/API quotas, embedding/STT behavior across three languages, hosting/worker continuity, cost consent, exact dependencies/contracts and approved design name/tokens; actual app, integrations, load, browser/device, accessibility, translations and release results. No application implementation or validation claimed. All original attachments, v1.1 archive and existing Git repository preserved by this separate v1.2 archive.

### Static bundle verification (observed)
Validated exact Markdown file inventory (10; all revised), Markdown links/fenced-block and table structure checks, no replacement glyphs, all 57 acceptance IDs (R01–R20, N01–N24, E01–E08, D01–D05) each mapped to exactly one explicit evidence row; all prior IDs retained. Parsed 29 unique task rows and verified all dependency IDs exist, directed graph has no cycle (optional T16 branches considered conditional), single accountable owners and execution-playbook task references. All six original SHA-256 hashes matched. These automated static checks complement manual requirement review; they do NOT prove code, browser functionality, provider services, translations, security certification, performance or organizer eligibility beyond the user's report.
