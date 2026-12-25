# Sachin's implementation command centre — human lead runbook v1.1

Read this first. The coding-agent task prompts are in execution-playbook.md; task status/dependencies in implementation.md. This is the human operational checklist, not another product spec. No accounts, code or deployment have been created by the planning revision.

## 0. Stop/go before coding
- Ask organizers to confirm AI tool conditions (Codex/Claude Code/Antigravity), whether pre-event implementation/templates/docs/spikes may be reused, teammate repo sharing and any final dataset/API restrictions. Keep competition-specific code separate until eligibility confirmed. If no permission, practice unrelated examples and set up permitted accounts/tools only. Do not misrepresent practice code as competition work.
- Confirm team availability, ownership (S/M2/M3/M4), laptop/Node/Git access, actual API/hosting budget and account ownership. Create a team private repo or use existing approved repo. Ensure every member can clone, branch, create PR. No shared personal password.
- Freeze v1.1 specs after review. Product name can remain placeholder during feasibility. Copy original sources to canonical paths; compare hashes in source-audit.md. Keep source files private unless redistribution permitted. Do not push secrets or prohibited source material.
- Keep a lead-only list of approved decisions and blocked gates in implementation.md. No unscheduled new technology.

## 1. Platform/setup checklist — recommended, not locked
Choose one service per capability. Accounts now, paid activation only by explicit approval; don't send keys to an agent chat or share a personal account password. Verify current region, terms, quotas, budget, model and provider use through T01. Service names below are preferred candidates, not claims of available capacity.
| Platform | Use | Human action before task | Evidence agent must return |
|---|---|---|---|
| GitHub (github.com) | repo, PRs, Issues, Actions | create/invite to private repo; branch protections if available; each member own authentication | clean clone, pushed baseline only if permitted, CI check |
| Local Node/npm, Git | development | verify Node LTS desired version and npm/Git on all laptops; use lockfile | actual versions; clean npm ci |
| Google AI Studio (aistudio.google.com) | Gemini text/tool + embedding | create/select approved project, create key, check model access/quotas/budget; privately add backend env | one real structured response, actual function call/tool result, embedding vector dimension and quota |
| Supabase (supabase.com/dashboard) | PostgreSQL, Auth, pgvector | create isolated dev project and approved staging/test environment (or separate schemas/local DB for tests); get project URL, public key and private connection/role credentials; verify region and pool | auth roles/JWT verified, vector SQL result, connection/pool/migration/import smoke |
| Langfuse Cloud (cloud.langfuse.com) | traces | create project, get public+secret key and base URL; use synthetic approved trace only | public redacted trace opened in signed-out browser, no raw user data |
| Vercel (vercel.com) | Vite frontend | connect approved GitHub repo, choose Vite build/output after T02, preview config; use only public web env | build URL, nested route reload, auth and API CORS smoke |
| Render (render.com) | persistent Express API + worker | evaluate permitted plan/budget; configure approved region, start commands and server env; test worker if persistent option approved | HTTPS health, restart recovery, scheduled scan, actual latency/limitations |
| Speech | voice intake | test target device/browser, mic permissions and Marathi/Hindi/English; if unsupported evaluate one verified STT provider and obtain consent/budget | actual transcript correction tests, no invented compatibility |
| Coding agents | implementation | each member select available tool; authorize only repo/worktree; enforce AGENTS.md and task scope | diff, tests, handoff, no extra modules |

Hosting note: Vite can deploy to Vercel. Render's documented free web service sleeps on idle, so it is not a reliable unattended worker/scheduler. If budget allows, persistent API/worker host is preferred; if zero budget, verify a supported scheduler/host alternative at T01 or explicitly restrict live hosted prototype and run the same worker locally during demo. Do not claim always-on monitoring on sleeping compute. This decision must be closed before T02. Langfuse supports sharing individual public traces; check actual judging link requirements and public redaction. No need to publish whole private project.
Official verification entrypoints: https://vercel.com/docs/frameworks/frontend/vite ; https://render.com/docs/free ; https://langfuse.com/docs/observability/features/url ; https://supabase.com/docs ; https://ai.google.dev/gemini-api/docs . Recheck availability and cost at setup. No purchases authorized.

### Environment inventory (names proposed; T02 owns exact .env.example)
Server only: DATABASE_URL, SUPABASE_URL, auth verification/public key configuration, restricted auth admin credential only when necessary, GEMINI_API_KEY, GEMINI_MODEL, EMBEDDING_MODEL, EMBEDDING_DIMENSIONS, LANGFUSE_PUBLIC_KEY, LANGFUSE_SECRET_KEY, LANGFUSE_BASE_URL, WEB_ORIGIN, PORT, concurrency/timeout limits, worker mode and demo flag. Browser public configuration: VITE_API_BASE_URL, VITE_SUPABASE_URL, VITE_SUPABASE_PUBLIC_KEY (choose actual Supabase public key type). Never expose DB URL, admin/service role key, Gemini key or Langfuse secret via VITE_. Keep dev/test/staging/release separate; do not paste values in docs, PRs, screenshots or prompts. Rotate exposed keys. Agent reads env availability only; do not print values. Set real provider IDs from smoke tests, not guessed model names.

## 2. What to do while agents work
The sequence uses task graph in implementation.md; wave labels do not override dependencies.
| Gate/phase | Agents implement | Sachin/human actions before/during | Exit condition |
|---|---|---|---|
| G0/B00 | Read-only audit; no scaffold | confirm event rules, repo access, source permission, review specs, assign team; create permitted accounts | eligible plan approved |
| G1/T01 | isolated spikes: AI, embeddings, DB/Auth, speech, tracing, host | prepare project/key/env privately; test target phone/browser, check quotas and paid options; collect evidence; choose exact stack/model/host once | actual smoke evidence, decisions approved |
| T02 | build shared foundation, configs/CI/contracts | create initial approved integration branch, confirm feature scope, review contract DTOs/errors/events and naming; give all agents commit SHA | baseline CI and clean setup |
| G2/T03–T06 | data/import, auth, domain policy | create isolated DB and demo accounts, confirm policy note and source hash, review migration/test outputs and shared contract PR | import/auth/policy integrated |
| G3/T05a/b,T08a,T09a | text + durable assignment + actual queue | inspect actual end-to-end case ID, receipt and trace; record screenshot, verify role restrictions; prep staging URLs | first working vertical slice |
| G4/T05c,T07,T08b,T09b/c,T10–T12 | voice, retrieval, safe resolution, dispute, incidents and SLA | approve quota-friendly embedding batches, check public trace redaction; test phone microphone and unseen multilingual cases; review parallel PRs | all mandatory workflows working |
| G5/T13–T15 | core verification then differentiation | run requirement matrix and reject unsupported claims; choose optional polish based on rubric and remaining time, review visuals | core quality gate + selected enhancements |
| G6/T16 | deploy and harden, tests, docs | verify staging/real hosted link, worker, env, auth, public trace incognito; demo rehearsal, video and submission checklist; confirm final GitHub visibility | tested candidate + judge evidence |

## 3. Four-person collaboration (confirm before start)
| Engineer | Primary accountable work | Backup | Tool choice |
|---|---|---|---|
| Sachin | integration, shared contracts, AI intake/orchestrator/tools, observability, release | M2 | Codex/Claude Code/other available |
| M2 | DB/migrations/import, auth, historical RAG, later isolated SLA module, deployment support | S | any approved coding agent |
| M3 | deterministic policy, lifecycle, dispatch, reviews, incidents, safety tests | S | any approved agent; TypeScript via repository interfaces, no independent Java backend |
| M4 | design system, responsive citizen/officer/admin UI, localization/voice and browser tests | S | any approved coding agent |

No one owns an entire competing full app; no one independently changes architecture/route names. Lead owns shared packages/contracts and root config/lockfile; M2 alone writes migrations; M3 owns grievance/policy/incident domain (T11 SLA transferred to M2); M4 owns web. Use the exact file boundaries finalized T02. If teammate unavailable, backup takes the existing branch/worktree/handoff, never restarts the feature. For the same laptop, separate clones/worktrees; configure individual commit identity and authenticate individually; no sharing a token/password.

### PR protocol
1. Lead assigns task ID, dependencies, base SHA, exact paths and test evidence. Open task-specific branch from latest verified integration; one coding agent at a time per worktree.
2. Paste reusable launcher + matching task prompt from execution-playbook.md. Agent reads docs and code first. Verify plan before large diff. Let agent implement within task; no unapproved dependency/migration/contracts.
3. Human inspects git status/diff and actual test results. Ask separate agent/human to review diff (read-only), not to regenerate. Agent reports blockers and next acceptance criterion. Human commits/pushes reviewed changes only.
4. Open PR to integration. Lead checks requirements, safety, contracts, evidence and conflicts. Green checks alone not sufficient for model/speech/trace features. Approve contract changes separately first.
5. Merge one at a time, rerun relevant integration checks, update canonical task ledger. Promote only demonstrable checkpoint to main. If merge breaks, minimal fix/revert reviewed PR; no force-push or destructive reset. No silent scope changes.
6. If agent usage limit reached, use handoff prompt, same repo/branch and current progress. Avoid huge repeated prompts; refer to exact docs/task IDs, request concise output and tests.

## 4. 36-hour finale timebox (adapt actual rules/start time)
| Elapsed | Objective | Gate |
|---|---|---|
| 0–3h | approved bootstrap, lock contracts, confirm service access; no unapproved reuse | G1 |
| 3–12h | actual data/auth/policy, confirmed text → case → assignment → officer view | G3 |
| 12–21h | all six capabilities, speech, RAG, safe resolution/review, dispute, duplicate/SLA, traces | G4 |
| 21–26h | T13 integrated regression, authorization, restart, unseen scenarios and deployment smoke | G5 core |
| 26–30h | highest-value Tier 2 evidence and UI polish, optional copilot only if core complete | G5 |
| 30–34h | freeze code; release checks, public trace, README, rehearse and record video | G6 |
| 34–36h | contingency, final submission verification, no risky new features | final |

Rotate rest and breaks. Short sync every gate and when dependency blocked. Stop optional work by hour 30. If time compressed, freeze scope, implement mandatory path end-to-end, then improve only demonstrable differentiators. No promise that all stretch features fit. If actual code cannot legally be prepared, do not move preparation artifacts into event repo without approval.

## 5. Win-oriented story and final submission
Core narrative: "One conversation turns a messy citizen grievance into a trackable, policy-governed action; officers see evidence, duplicates and early delays; citizens retain control." Not just a chatbot or dashboard.
- Routine: fresh Marathi/Hindi/English complaint, real voice/text, versioned citizen confirmation, retrieved precedent IDs, dynamic policy gate, model-selected tool, mock completion receipt, persisted RESOLVED, optional explicit resolution confirmation closes it.
- Sensitive: a new synthetic complaint, sensitive/identity-hiding gate, human review, no automated closure; show redacted explanation.
- Duplicate/SLA: two separate references grouped by authorized officer after evidence, or pre-deadline escalation with historical factors; show independent status and mock escalation receipt. If time show both.
- Demonstrate one dispute reopening, actual trace and mock backend state. No fake data or private model reasoning. Use synthetic test accounts; no personally identifying data in public links.
- 2–5 minute demo video: problem/solution 20s; routine voice-to-tool 70s; sensitive gate 40s; duplicate/SLA 50s; trace, dispute and impact 40s. Adjust to fit actual organizer range.
- Check clean repo and README/architecture/API, actual deployed interface, public redacted Langfuse link opened signed-out, video access and official portal submission requirements. Confirm exact current rules before final submit. Keep a local demo with same real provider and seeded synthetic data as fallback; label any recorded fallback honestly.

## 6. First command to coding agent (only B00)
Use the launcher in execution-playbook.md with B00 and no allowed product-code paths. Tell agent to inspect root files, exact organizer CSVs, Git status and documentation consistency. Request unresolved items and human prerequisites only. No scaffolding, package install or deployment before gate approval. If rules not yet confirmed, feasibility experiments use unrelated generic examples in separate practice repo. After B00 report, share results with mentor and lock T01 assignments.
