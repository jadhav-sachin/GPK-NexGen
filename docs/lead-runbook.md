# Sachin's implementation command centre — human lead runbook v1.2

Read this first. The coding-agent task prompts are in execution-playbook.md; task status/dependencies in implementation.md. This is the human operational checklist, not another product spec. No accounts, code or deployment have been created by the planning revision.

## 0. Stop/go before coding
- Sachin confirmed (2026-12-25) unrestricted AI tool usage and expects a complete website before the hackathon, with possible event add-ons. Start actual product now. Keep evidence of written/announced rules if available; check later changes and source redistribution rules separately. Do not misrepresent unverified features or official integration.
- Confirm team availability, ownership (S/M2/M3/M4), laptop/Node/Git access, actual API/hosting budget and account ownership. Create a team private repo or use existing approved repo. Ensure every member can clone, branch, create PR. No shared personal password.
- Freeze v1.2 specs after review. Apply only Markdown files to existing repository; preserve original sources, code and any task progress. The finalized product name is Nivaran OS. Copy original sources to canonical paths; compare hashes in source-audit.md. Keep source files private unless redistribution permitted. Do not push secrets or prohibited source material.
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
| G0/B00 | Finish short read-only audit of v1.2; no scaffold | preserve B00 prior evidence, repo access, source permission, review specs, assign team; create permitted accounts | B00 output and baseline SHA reviewed |
| G1/T01 | isolated spikes: AI, embeddings, DB/Auth, speech, tracing, host | prepare project/key/env privately; test target phone/browser, check quotas and paid options; collect evidence; choose exact stack/model/host once | actual smoke evidence, decisions approved |
| T02 | build shared foundation, configs/CI/contracts | verify existing integration branch or create only if absent; confirm feature scope, review contract DTOs/errors/events and naming; give agents commit SHA | baseline CI and clean setup |
| T02u | original brand/name, design system, route/state/control inventory and English/Hindi/Marathi locale architecture | approve screenshots, identity, components, colors/fonts and locale review plan; allocate actual language reviewer | one cohesive approved shell/design system before feature UI |
| G2/T03–T06 | data/import, auth, domain policy | create isolated DB and demo accounts, confirm policy note and source hash, review migration/test outputs and shared contract PR | import/auth/policy integrated |
| G3/T05a/b,T08a,T09a | text + durable assignment + actual queue | inspect actual end-to-end case ID, receipt and trace; record screenshot, verify role restrictions; prep staging URLs | first working vertical slice |
| G4/T05c,T07,T08b,T09b/c,T10–T12,T12u | voice, retrieval, safe resolution, dispute, incidents, SLA, full core admin and real trace view | approve quota-friendly embedding batches, check public trace redaction; test phone microphone, unseen multilingual cases and confirm-then-dispute; review parallel PRs and all core screens | all mandatory workflows working |
| G5/T13–T15u | core verification then differentiation | run requirement matrix + actual route/locale/control audit, content/visual review; review surprise change rehearsal; select high-value enhancements, not at expense of baseline | core quality gate + verified selected enhancements |
| G6/T16 | deploy and harden, tests, docs | verify hosted link, worker, env, auth, public trace incognito; full release screenshot/control/locale audit, demo rehearsal, video and checklist; confirm final GitHub visibility | tested pre-event candidate + judge evidence |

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

## 4. Pre-event completion and 36-hour finale readiness
The new objective is a complete working website BEFORE the competition, not bootstrapping during the event. Confirm actual available hours with team; the plan below is relative and gate-based (not a promise). Parallelize only after contract/design gates, with daily merge checkpoints.
| Pre-event milestone | Main work | Exit |
|---|---|---|
| P0 | Apply v1.2, finish B00, account/provider feasibility T01 | approved dependency decisions |
| P1 | T02/T02u foundation and visual/localization approval; data/auth/policy in parallel after T02 | passing foundation/design/data/auth |
| P2 | first real vertical slice, then voice/RAG/tool resolution/feedback/incidents/SLA/core admin and traces | G3 then G4 |
| P3 | T13 quality gates: complete official scope + full UI/locale/content/security/interaction review | verified T1 |
| P4 | approved T2 differentiators, T16 final regression, staging deployment, release evidence, demo and handoff | pre-event release SHA/URL + complete tested candidate |

If there is insufficient time, finish all T1 and core quality first, implement highest-impact T2 as feasible, report unimplemented features honestly. Do not defer mandatory admin/trace UI, localization or basic polish. Reserve pre-event time for release review; freeze stable baseline via tag/checkpoint only after evidence.

During the 36-hour event (adjust exact clock to organizer schedule):
| Elapsed | Objective |
|---|---|
| 0–3h | verify pre-built release/credentials and fresh judging input; read actual add-ons, classify scope, map to IDs/module owners, approve minimal contracts |
| 3–14h | parallel scoped add-on implementation; integrate early, test real paths; preserve stable baseline |
| 14–21h | complete add-ons and test end-to-end in isolated/staging environments; fix safety/deployment blockers |
| 21–26h | full regression, unseen languages, security/data/worker/trace checks, responsive/locale/control/content review |
| 26–30h | polish only approved verified features, judge rehearsal, technical evidence and failure fallback |
| 30–34h | freeze release, deploy verified SHA, verify public trace, README, video and submission checklist |
| 34–36h | contingency, final submission verification; no risky new features |

If no add-ons, invest available time in failure handling, measured reliability, user tests, mock judging and refinement. Rotate rest. Keep previous known-good release accessible; use scoped task/change prompt and regression before enabling any new feature. Never invent requirements, performance or results. Organizer's actual additional requirements override our optional feature priority (not privacy/safety constraints).
## 5. Win-oriented story and final submission
Core narrative: "One conversation turns a messy citizen grievance into a trackable, policy-governed action; officers see evidence, duplicates and early delays; citizens retain control." Not just a chatbot or dashboard.
- Routine: fresh Marathi/Hindi/English complaint, real voice/text, versioned citizen confirmation, retrieved precedent IDs, dynamic policy gate, model-selected tool, mock completion receipt, persisted RESOLVED, explicit resolution confirmation can subsequently close it; demonstrate later dispute reopening.
- Sensitive: a new synthetic complaint, sensitive/identity-hiding gate, human review, no automated closure; show redacted explanation.
- Duplicate/SLA: two separate references grouped by authorized officer after evidence, or pre-deadline escalation with historical factors; show independent status and mock escalation receipt. If time show both.
- Demonstrate one dispute reopening, actual trace and mock backend state. No fake data or private model reasoning. Use synthetic test accounts; no personally identifying data in public links.
- 2–5 minute demo video: problem/solution 20s; routine voice-to-tool 70s; sensitive gate 40s; duplicate/SLA 50s; trace, dispute and impact 40s. Adjust to fit actual organizer range.
- Check clean repo and README/architecture/API, actual deployed interface, public redacted Langfuse link opened signed-out, video access and official portal submission requirements. Confirm exact current rules before final submit. Keep a local demo with same real provider and seeded synthetic data as fallback; label any recorded fallback honestly.

## 6. Immediate command to coding agent (finish B00, then T01)
Use the launcher in execution-playbook.md with B00 and no allowed product-code paths. Tell agent to inspect root files, exact organizer CSVs, Git status and documentation consistency. Request unresolved items and human prerequisites only. No scaffolding, package install or deployment before gate approval. The user has already run an initial B00; final evidence is not in our conversation. Ask agent for final read-only report against v1.2, no redoing unnecessary checks. After B00 report, share results with mentor and lock T01 assignments. The approved actual product follows; disposable spikes may use safe synthetic inputs. No need to restart existing Git history.
