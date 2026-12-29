# Nivaran OS — Engineering execution playbook v1.3

## 1.3 · Copy this into the next coding session

> Inspect the synchronized integration SHA, AGENTS.md, current ledger, assigned task dependencies and allowed paths. Report differences from the December 27 snapshot before editing. Implement only the assigned slice. Use the existing workspace, typed contracts and authentic provider boundaries. Preserve all earlier functionality. Return the completion report below with exact evidence and blockers. Leave the shared ledger to integration finalization.

**M4 / UI implementation rule** — Before implementing or modifying any UI screen, read `docs/design-system.md` and `docs/design/screen-index.md`, and inspect the matching S-number image reference(s) when the privately supplied reference pack is present. Preserve existing `nivaran.webp`, shared tokens, and contract-backed controls. Never copy generated HTML directly or rely on retired `docs/visuals/` / UI02B mockups.

**M4 first assignment** — Refresh T02u and the existing sign-in presentation in the web workspace only. Read design-system.md, screen-specifications.md and user-flows.md. Preserve auth calls, routes and locale keys. Share a single brand mark, shell, language picker, accessible fields and action feedback. Treat all illustrations as decoration. Cover failed sign-in, recovery, keyboard, narrow screens and authorized redirect. Present screenshots before extending to intake. Keep API, migrations and lockfile outside this assignment.

**Next live slice** — Sachin uses the T08a prompt and M2 the T07 prompt below. M3 reviews the T05a to T06 boundary independently. M4 integrates T09a after T08a. Preserve all individual task dependencies.


Use implementation.md for progress. Bootstrap applies only to a new checkout. Canonical scope and architecture remain in requirements.md and architecture.md; this operational companion supplies task prompts. T01–T16 match docs/implementation.md. All prompts are agent-neutral. Sachin reports AI-tool use is unrestricted and complete pre-event website expected; proceed with actual competition product. Review later organizer add-ons separately.

## 1. Bootstrap (lead only)

Open the existing clone (or clone if new). Inspect Git status/branch and retain all user code/source/progress. Extract the v1.2 bundle into a temporary folder and compare/copy ONLY the ten Markdown specification files into their existing paths; reconcile any actual progress in implementation.md before overwriting, do not copy over unrelated files. Add permitted original organizer documents only if absent to docs/sources/ and three CSVs to data/source/ exactly as README specifies. Verify filenames and sharing permission before pushing; use a private repository if source redistribution is uncertain. Never add credentials. Inspect `git status` and `git diff --cached` before committing. Lead has confirmed pre-event development. If no baseline commit exists, create it on main; if integration already exists, update docs on a lead-owned docs branch from integration, review/merge and promote stable checkpoints without resetting or re-creating branches. Keep original sources private unless authorized; do not push restricted files. Invite teammates with appropriate access. Each member clones separately and uses their own Git identity and authentication.

```sh
git status
# For existing repo: git switch integration && git pull --ff-only origin integration
# then git switch -c docs/spec-v1.2 (review changes before staging)
git add AGENTS.md README.md docs/*.md
# Stage original source files only if permitted and needed; never secrets.
git diff --cached --stat
git commit -m "docs: refine engineering baseline to v1.2"
# Push current approved branch and create PR when on docs/spec-v1.2
git push -u origin HEAD
```
For a genuinely new repo, create integration from verified main only if it does not already exist. Do not rename/reset an existing branch or replay bootstrap blindly. Inspect staged contents and actual source-sharing permissions.

## 2. Operating model

Sachin is integration owner and final technical decision maker; M2 owns data/backend; M3 owns policy, incidents and testing; M2 owns SLA after T10; M4 owns UI. Confirm assignments with teammates. Sachin backs up critical modules; M2 backs up Sachin. One owner per task; others may review or own explicitly separated subtasks. Use GitHub PRs/issues for collaborative coordination, not a new planning system. Main stays demonstrable; integration is the shared development branch. For independent development, default to a reviewed local Git merge when repository rules permit it. Use a GitHub pull request for collaboration, significant shared-contract changes and production releases. Protect branches where available and enforce the same review manually otherwise. No direct feature pushes to main, force pushes or destructive commands. No agent commits, pushes, merges, branch deletions or progress-log edits without explicit authorization.

### Parallel waves (dependency gates)
Only docs/implementation.md owns the dependency graph and exact subtask IDs. Use that table rather than treating wave labels as authorization.
| Wave | Sachin | M2 | M3 | M4 |
|---|---|---|---|---|
| A | B00,T01a,T02 | T01b | T01d | T01c |
| B | contract freeze and review | T03,T04 then T07 | T06 after T04 | T02u design gate, then T05b shell within frozen contract |
| C | T05a then T08a | T07 | T06 integration/T10 after T07 and T08a | T05b/T09a live integration |
| D | T08b then T12 | T11 after T10 (only SLA module) | T10 then T09b | T05c then T09c after backend gates, T12u after T12 |
| E | T13, then T15 API | verification/deploy | T14a | T14b, T15u once copilot API ready |
| F | T16 release | T16 data/deploy evidence | T16 safety/load tests | T16 E2E/demo |

UI can work with contract fixtures before producers merge, but no task marked verified without live integration. T05a confirm delegates to T06; coordinate shared domain service. T08a deliberately precedes complete RAG/voice. T14/T15/T15u await T13. M4 may prepare scoped shell after T02u, but only verify once listed dependencies merge. If time constrained cut only optional Tier 2, never safety, core feature completeness, localization or baseline visual/content quality.

### Shared-file ownership and integration

Lead owns root package files, lockfile, CI, shared contracts, architecture changes and final progress-log merges. M2 owns migrations and import scripts; coordinate migration numbering and use isolated dev databases or approved separate environments. M3 owns policy/lifecycle and incident modules; M2 owns T11 SLA module after approved handoff; M4 owns web routes/layout/components. For cross-module changes agree request/response schemas, errors, auth, events and fixtures first; lead merges contract PR before dependent branches consume it. No parallel uncoordinated edits to shared files. Record task evidence in the handoff and any PR. The finalizing agent updates docs/implementation.md on integration. This is binding: do not edit the shared progress log on feature branches. UI fixtures must be explicitly marked test-only and removed from production paths.

### Branch workflow and integration methods (each task)

The command block below is a lead-controlled lifecycle. Agents may use the inspection commands during implementation. They stop before commit, push, merge, branch deletion or progress-log edits unless the user or lead explicitly authorizes that operation.

```sh
git switch integration
git pull --ff-only origin integration
git switch -c feat/t03-data-import
# implement and verify; inspect git status and git diff
# stage only reviewed task files, then commit
git push -u origin HEAD
```
Use a reviewed local Git merge for independent development when repository rules permit it. Use a GitHub pull request for collaborative development, significant shared-contract changes, migration or safety review, and production releases. A pull request is not mandatory for an independent task when the lead has approved a direct merge. Both paths require the same review, acceptance evidence, security checks and post-merge verification.

For a direct local merge, the lead runs the following from the repository root after the task branch is reviewed and committed.

~~~powershell
git fetch origin
git switch integration
git pull --ff-only origin integration
git merge --no-ff --no-edit feat/t03-data-import
~~~

For the pull-request path, the lead or agent pushes the reviewed branch with the following command.

~~~powershell
git push -u origin feat/t03-data-import
~~~

Open the pull request from feat/t03-data-import to integration in the repository at https://github.com/jadhav-sachin/hackfusion. Review the diff, acceptance evidence, safety implications and required checks before merging. Do not use a pull request to bypass the same local review. Before either integration path, fetch the current integration branch. If it advanced, reconcile on the task branch with the affected owner, rerun checks and review the resulting diff. Never blindly choose ours or theirs for shared contracts, migrations or safety logic.

### Mandatory completion report and lead handoff

Every task ends with the following report. The agent returns it in the final response and the lead uses it as the integration record.

~~~text
TASK COMPLETION REPORT
Task ID: [Txx or subtask]
Current branch: [actual branch]
Baseline commit: [actual integration SHA used to start]
Current HEAD or worktree state: [actual SHA or uncommitted]
State: IMPLEMENTED | READY_FOR_REVIEW | INTEGRATED | VERIFIED

Implementation summary:
- [actual changed behavior and files]

Acceptance criteria and actual verification:
- [ID] [PASS | FAIL | BLOCKED | SKIPPED] exact command — [observed result]
- [ID] [PASS | FAIL | BLOCKED | SKIPPED] runtime or browser evidence

Remaining blockers and limitations:
- [actual blocker or none]

Pending checks:
- [check] [owner and reason]

Review and integration status:
- Implemented: [yes/no and meaning]
- Ready for review: [yes/no and reviewer still needed]
- Integrated: [no, or integration SHA]
- Verified: [no, or lead evidence and ledger update]

Next-task guidance:
- Newly unblocked: [task IDs]
- Safe parallel work: [task IDs and owners]
- Dependency blockers: [task IDs and blocker]
- Suggested allocation: [owner and task]
- Branch commands: [exact commands]
- Prompt: [task heading in this playbook]
~~~

The four states are cumulative but are not interchangeable. IMPLEMENTED means the assigned work exists and local checks ran. READY_FOR_REVIEW means the handoff is complete and independent review is still required. INTEGRATED means the lead merged the branch into integration, with post-merge checks possibly outstanding. VERIFIED requires passing evidence for every applicable mandatory criterion, including required independent review and lead approvals.

The lead runs the applicable commands in this order. Replace only the values in the first block and replace the staging paths with the exact paths allowed by the task. The current T02 values are included as a concrete repository example.

~~~powershell
$TaskId = 'T02'
$TaskBranch = 'feat/T02-foundation'
$IntegrationBranch = 'integration'
$BaseSha = '6adb9a4'
$TaskCommitMessage = 'feat: implement T02 foundation and shared contracts'
$ProgressCommitMessage = 'docs: record T02 integration verification'
$AllowedPaths = @('README.md', 'docs/architecture.md', '.env.example', '.github', '.npmrc', '.nvmrc', 'apps', 'packages', 'tests', 'eslint.config.js', 'package.json', 'package-lock.json', 'playwright.config.ts', 'tsconfig.base.json', 'tsconfig.json', 'tsconfig.tests.json', 'vitest.config.ts')

git status --short --branch
git rev-parse HEAD
git diff --check
git diff --stat
git diff --name-only
git diff
git add -- $AllowedPaths
git diff --cached --check
git diff --cached --stat
git diff --cached
git commit -m $TaskCommitMessage
git rev-parse HEAD
git push -u origin $TaskBranch
~~~

The lead chooses one integration path after the review. For an independent local merge, run:

~~~powershell
git fetch origin
git switch $IntegrationBranch
git pull --ff-only origin $IntegrationBranch
git merge --no-ff --no-edit $TaskBranch
~~~

For a collaborative pull request, push the branch with git push -u origin $TaskBranch, open the pull request against integration, wait for the required review and checks, then merge through GitHub. This checkout has no gh executable, so the repository web interface is the available PR creation step.

After either merge, the lead can delegate the checks below with “Finalize” and the task ID. Synchronizing integration is a lead operation.

~~~powershell
git switch $IntegrationBranch
git pull --ff-only origin $IntegrationBranch
git status --short --branch
git rev-parse HEAD
git diff --check
npm.cmd ci
npm.cmd run lint
npm.cmd run typecheck
npm.cmd test
npm.cmd run build
npm.cmd run test:e2e
~~~

The finalizing agent directly updates docs/implementation.md on integration. Keep the existing ledger states PENDING, IN_PROGRESS, BLOCKED, REVIEW and VERIFIED. Use REVIEW after integration while required checks or independent review remain open. Use VERIFIED only after the post-merge commands and every task-specific gate pass. Record deferred or blocked checks in the evidence cell and never erase failed results. The proposed row format is:

~~~markdown
| YYYY-MM-DD | Txx | REVIEW | OWNER | INTEGRATION_SHA or PR | Implemented and integrated. Local evidence: [commands/results]. Post-merge: [commands/results]. Remaining blockers: [items]. Next: [task IDs]. |
~~~

Historical example only. Do not append this row or reuse this SHA.

~~~markdown
| 2026-12-27 | T02 | REVIEW | S | 976b1ee | Foundation merged into integration. Local evidence includes clean npm ci, lint, typecheck, 27 automated tests, build and 6 browser checks. The finalizing agent must record the post-merge command results, independent review and remaining provider, quota and deployment limitations before changing the state to VERIFIED. Next: T02u and T03. |
~~~

Use current evidence during finalization and update the actual ledger entry.

After reviewing the agent’s ledger diff, the lead commits and pushes the progress update.

~~~powershell
git diff -- docs/implementation.md
git add -- docs/implementation.md
git diff --cached --check
git diff --cached -- docs/implementation.md
git commit -m $ProgressCommitMessage
git push origin $IntegrationBranch
~~~

After the task is integrated, its remote branch may be deleted when no review, rollback or audit requires it. Verify the branch is merged first, then run:

~~~powershell
git branch --merged $IntegrationBranch
git push origin --delete $TaskBranch
git branch --delete $TaskBranch
~~~

Do not delete a branch that contains unmerged work or is the only recovery copy. These commands are lead operations. Agents return the report and wait.

### Post-integration finalization

A lead instruction such as **Finalize T03** delegates verification and the ledger edit for that task. Commits, pushes, merges, branch deletion and starting another task require separate authorization.

1. Inspect `git branch --show-current`, `git status --short --branch`, `git log --first-parent --oneline integration` and the task’s dependency row. Work from the integration checkout. If elsewhere, locate it with `git worktree list`. If it is unavailable or unrelated edits affect the checks, report the blocker.
2. Identify the integration commit and the task’s reviewed commit. Use `git show` and `git merge-base --is-ancestor` to confirm inclusion. For squash merges, match the merged PR and resulting diff. If inclusion is uncertain, stop before editing the ledger. Capture the tested HEAD separately from the integration commit.
3. Run the applicable workspace scripts above and the task-specific acceptance checks in quality-gates.md on that HEAD. Record command, environment, result and evidence for each criterion, including required human approvals. Record failed, skipped, blocked and deferred checks with reason and owner.
4. Recheck branch, HEAD and the current ledger diff before editing. Update the task’s status summary and ledger entry with both commit references, actual results and remaining blockers. Preserve unrelated entries, prior failures and concurrent edits. On repeat finalization, update only new evidence. Use REVIEW while evidence or approval is pending, BLOCKED when a prerequisite prevents completion, and VERIFIED only when all mandatory criteria pass.
5. Consult the dependency table and verified entries. Name newly satisfied dependencies, newly eligible tasks, safe parallel assignments and outstanding blockers, or state that none are eligible. Supply branch creation commands and prompt headings for the lead.
6. Run `git diff --check -- docs/implementation.md` and review the diff. In the final response provide the exact lead commands to inspect, stage, commit and push just this update, substituting the real task ID in the commit message. Keep the agent’s changes unstaged.

## 3. Universal prompt prefix and reporting contract

Use this prefix with every task prompt below (or instruct agent to read this section). Open agent in repository root.

> Read AGENTS.md, docs/implementation.md, docs/quality-gates.md and relevant requirements/architecture/UI sections. Inspect Git status, branch, existing code and dependencies. Execute only the assigned task/subtask. Preserve existing changes. Ask before consequential contract, schema, scope or architecture changes. Do not add Tier 3, fake integrations, expose secrets, commit or push without approval. Follow current policy and authorization rules. Run applicable checks and report actual results, including skipped/failed checks. Stop at the task boundary. Prepare a compact progress entry and PR summary; coordinate shared log edits with lead.

Report the mandatory completion report above. Include task ID, current branch, baseline commit, implementation summary, requirement IDs, changed files, exact commands and actual results, runtime evidence, blockers, pending checks and next-task guidance. Distinguish IMPLEMENTED, READY_FOR_REVIEW, INTEGRATED and VERIFIED. Record VERIFIED only after mandatory review and post-merge acceptance checks pass. If credentials or a browser are unavailable, state BLOCKED and provide the exact human action needed. Never paste secrets into prompts or traces.

## 4. Copy-paste implementation prompts

### B00 — Baseline audit (lead; before T01)
> Audit repository layout against README and all canonical v1.2 specs. Confirm three original CSV files and organizer sources exist; inspect headers, counts and joins without altering them. Check Git status, Node/npm availability and secret exclusion. Identify contradictory specifications and missing prerequisites. Do not scaffold application or install packages yet. Report readiness and exact next actions.

### T01 — Feasibility (parallel read-only/disposable spikes)
> Verify assigned external capability from architecture.md: Gemini structured generation and real function call; embedding model/dimension and usable quota; Supabase connectivity/Auth/pgvector; Marathi/Hindi speech on target browser with editable transcript; Langfuse redacted public trace; local polling and host eligibility. Defer hosted frontend/API smoke and worker recovery to the lead-approved DEPLOY gate before release. Use disposable synthetic inputs and isolated resources, never real contact endpoints. Record exact tested versions/model IDs, observed outputs, limitations, required env variable names and recommended choices. Do not claim success for unavailable services. Lead consolidates decisions and resolves blockers before T02. Avoid committing disposable spike code unless approved. Pre-event product implementation is allowed per lead; protect all credentials and use test-only resources.

### T02 — Foundation (lead)
> Initialize approved npm workspace, React/Vite web, Express TypeScript API and shared Zod contracts. Pin tested dependencies, strict TS, env validation, .gitignore/.env.example, health endpoint, basic responsive shell, lint/typecheck/test/build scripts and CI. Establish error envelope, auth interface and event contracts; instrument tracing adapter boundary. Use T01 decisions; no invented provider configuration. Verify clean npm ci and all scripts, health and browser shell. Publish foundation and contract PR before dependent work.

### T02u — Design system and locale gate (M4; lead approves)
> After T02, read ui-ux.md. Propose one original name/identity and design direction, complete route/state/control inventory for T1/T2, shared tokens and component examples, locale dictionary architecture with key parity checks and dev-only citizen/office layout. No fake production data or unfinished route links. Demonstrate actual shell screenshots at mobile/desktop, check contrast, long Marathi/Hindi strings, navigation and accessibility. Lead approves proposed name, components, routes and visuals before feature UI implementation. Do not add another framework or change contracts unapproved.

### T03 — Database and organizer ingestion (M2)
> Implement migrations and repeatable validated import for all three original CSVs. Preserve all columns, source IDs, foreign keys, nulls and flags; separate history from live records. Record checksums/import versions; reject malformed rows atomically; do not overwrite live cases. Test actual supplied row counts (30/800/20), joins, repeat import and invalid data. Provide reproducible seed commands and migration instructions; use isolated DB. Coordinate schema changes with lead.

### T04 — Authentication and authorization (M2)
> Implement Supabase Auth integration, actual citizen sign-up/sign-in/sign-out/recovery and expired sessions, staff provisioning only via authorized admin/approved seed, trusted profile roles, server JWT validation, ownership and department restrictions including authorized unassigned central review, AI_SYSTEM internal identity, restricted identity fields and public redaction. Coordinate frontend auth contract with M4. Test citizen cross-account denial, officer cross-department denial, forged roles, expired tokens and identity-hiding access; verify recovery using approved test email only, safe redirects and no role self-elevation. No client service keys. Verify real login with synthetic accounts and protected API.

### T05 — Citizen intake (Sachin API / M4 UI)
> Implement multilingual conversational intake, validated structured drafts, targeted clarification, editable transcript/draft and explicit versioned confirmation. Build text vertical slice first; then Marathi/Hindi/English voice, static localized auth and citizen UI using verified T01 approach and text fallback. Reuse approved T02u component/locale patterns. API owner publishes schemas; UI owner consumes them without duplicating backend logic. Test missing details, stale confirmation, malformed model output, unseen paraphrases and no persistence before confirmation. Demonstrate browser flow. Keep task pending until voice acceptance passes.

### T06 — Policy and lifecycle (M3)
> Implement deterministic policy and grievance state transitions from current category master, including sensitivity, identity hiding, uncertainty, unknown policy, SLA and routing flags. Use transactions, version checks, audit events and idempotency. Expose domain services shared by API and agent tools. Test policy changes without code edits, stale policy before mutation, invalid transitions, duplicate submission, sensitive closure denial and human review. Coordinate minimal officer queue and assignment contracts with T08/T09.

### T07 — Historical RAG (M2)
> Embed organizer historical records using verified model and dimension, persist model/version metadata, support repeatable indexing and safe regeneration. Retrieve relevant top-k cases using semantic and category/metadata compatibility; prefer relevant resolved evidence for recommendations, handle missing resolution and insufficient evidence. Return actual source IDs and evidence, never treat history as policy. Test dimension mismatch, repeat indexing, unseen query, irrelevant results and provider failure. Report real retrieval evidence and quota limitations.

### T08a — Assignment only (Sachin)

> Confirm T05a and T06 exist on the assigned base. Reuse the confirmed grievance and durable primitives. Persist one authorized simulated assignment with policy version, idempotent receipt and correlated events. Exercise duplicate confirmation, failed dispatch, sensitive and unknown routes. Return scoped queue read evidence for M4. Stop before retrieval integration, auto-resolution or frontend changes.

### T09a — First tracking view (M4)

> Use the approved T02u components and existing authorized reads. Show one real confirmed case on the owner's tracker and permitted department queue. Verify reload, forbidden cross-account and cross-department reads, empty and retry states. Coordinate trace evidence with Sachin. Defer full operations to T09b/c.

### T08 — Combined reference for T08a and T08b (full scope after T07 and T08a)
> Implement persisted typed workflow, validated tool registry, bounded retries/checkpoints, current-policy authorization before mutations and audit/tracing events. First integrate confirmed text complaint → assignment → officer view; then integrate T07 retrieval, department/assignee/jurisdiction lookup, mock dispatch, work-order receipts and permitted routine auto-resolution with durable notification; closure only via versioned resolution confirmation or authorized human action. No dispatch to real placeholder endpoints. Sensitive/identity-hiding/uncertain cases route to review. Failed dispatch cannot resolve; duplicate retries cannot duplicate orders. Demonstrate actual DB changes, receipts, recovery and trace. Never fabricate successful actions.

### T09 — Combined reference for T09a/b/c (follow individual register dependencies)
> Implement authorized tracking timeline, individual persisted simulated notifications, officer and basic admin queue/review/incident/alert screens (using owned modules), resolution evidence and citizen feedback/dispute including reopening after previous confirmation/closure of same version. Fully localize core citizen/officer/admin surfaces; unknown/unassigned centrally reviewable. Use shared lifecycle services; do not duplicate state logic. UI includes loading/error/empty states and clear review reasons. Test notification retry, ownership, review restrictions, immutable resolution version, confirmation followed by later dispute/reopen and individual tracking even for grouped cases. Verify complete browser workflow with real API.

### T10 — Incident fusion (M3)
> Implement semantic, broad-location and temporal duplicate candidates with configurable thresholds and evidence; allow authorized human confirmation/rejection of incident grouping. Preserve individual IDs, timelines and notifications. Distinguish duplicate reports from distinct recurring incidents. Test same issue/different location, different issue/same location, missing location, repeated incident and candidate rejection. Return real evidence to UI; never silently merge records.

### T11 — Priority, SLA and recurrence (M2; SLA module only)
> Implement holistic priority using severity, urgency and affected population with explicit unknowns; derive deadlines from current policy. Use historical comparable resolution durations and breach rates for explainable heuristic SLA risk, with insufficient-data fallback. Persist deduplicated escalation alerts and chronic recurrence signals; use approved scheduler and avoid overlapping jobs. Test boundary times, missing history, overdue/reopened cases, repeat alerts and policy changes. Label estimates honestly, not calibrated probabilities.

### T12 — Observability (Sachin)
> Verify Langfuse integration across actual intake, retrieval, policy gates, tools, errors and recovery. Link correlation IDs to persisted runs/audit events. Public redacted trace must omit identity, exact location, raw private complaint and secrets; show concise decision summaries, not hidden reasoning. Test redaction and trace failures; verify public link in unauthenticated browser using synthetic data. Audit records remain durable even if tracing provider fails.

### T12u — Core intelligence view (M4)
> Consume T12 real authorized run-list/events and approved trace links through shared typed client; implement basic run detail, actual step/outcome, decision evidence and failure/retry indicators in all three locales. Never reveal private reasoning/identity or invent animation/progress. Verify role denial, no-data/loading/error, actual link access and screenshot/locale/control evidence. Advanced visualizer remains T14b.

### T13 — Core integration gate (all; lead owns)
> Audit every R01–R20 and N01–N24 requirement against actual implementation. Run clean install, migrations/seed in isolated DB, typecheck/lint/test/build and Playwright end-to-end tests. Exercise routine eligible auto-resolution, sensitive human review, duplicate grouping with individual tracking, unseen multilingual inputs, disputes, provider failure, prompt injection, stale policy, unauthorized access and SLA risk. Produce requirement-to-evidence matrix with pass/fail/blocked, complete auth/core admin/trace UI and route/state/locale/control census, content scan, screenshot review, and isolated small add-on rehearsal. Fix failures in scoped PRs; do not start Tier 2 until lead approves core gate.

### T14 — Competitive product experience (M4/M3)
> Enrich existing mandatory views with approved Tier 2 evidence cards/resolution assistance, live workflow visualizer from real events, incident radar, command centre and broad-location map/analytics, adaptive questions/voice playback where feasible. Do not rebuild core components or hide required admin functionality. Reuse existing contracts and real aggregates; no fake chart numbers, fabricated traces or precise complainant locations. Show execution/failure/recovery/review states. Verify responsive desktop/mobile, keyboard accessibility, empty/loading/error states and screenshot review. Prioritize evidence cards and live visualizer if time constrained.

### T15 — Officer copilot (Sachin/M2)
> Implement read-only permission-aware operational copilot with bounded validated query tools and grounded references to authorized cases/aggregates. No unrestricted SQL or write tools. Handle insufficient evidence and prompt injection safely. Test cross-department access, fabricated references, unsupported questions and provider failure. Demonstrate real database-grounded answers.

### T15u — Copilot interface (M4)
> Integrate only approved read-only T15 endpoint using shared UI components, authorized citation links, fully localized controls, uncertainty/empty/error/retry, role restrictions and actual server responses. Test with real authorized and unauthorized scenarios; no write actions or fake citations. Enable navigation only when verified.

### T16 — Hardening, deployment and demo (all)
> Run full regression, quality-gates.md performance/recovery/security checks, lead-approved DEPLOY checks and requirement evidence review; fix release blockers first. Verify deployment, env configuration, auth/CORS, migration/seed procedure, scheduler, public redacted trace, actual complete route/control/locale audit, content integrity, responsive UI, clean browser console and clean checkout setup. Update README with actual commands and known limitations. Prepare reproducible synthetic demo scenarios and 2–5 minute video plan; distinguish mock actions from real government integration. Prepare pre-event release candidate and evidence; apply any actual event add-ons and re-run gates before official submission. Do not claim untested features or submit/publish without lead approval.

## 5. Reusable coordination prompts

### Contract review
> Compare proposed shared contract/migration with architecture and existing consumers. Identify breaking changes, authorization implications, versioning and affected tasks. Propose smallest compatible change; do not edit until lead approves. Provide sample request/response and error cases.

### PR review (independent agent or human)
> Review branch diff against origin/integration for assigned task. Check requirement coverage, correctness, safety, data integrity, contract compatibility, regressions, unnecessary dependencies and actual test evidence. Report findings by severity with file/line and reproduction. Do not modify code. Recommend merge only if no blocking findings.

### Integration repair
> Inspect current merge conflicts or failing integration checks. Identify root cause and affected owners. Preserve both intended behaviors; do not blindly choose one branch. Propose minimal fix, ask for contract/safety decisions, run affected and regression tests, report evidence. Do not force-push or reset.

### Agent handoff
> Read AGENTS.md, implementation progress, assigned task prompt and relevant specs. Inspect branch, status, diff and last commits. Verify dependencies and existing checks. Continue only unfinished acceptance criteria and preserve uncommitted work. Return the mandatory completion report with actual results, blockers, pending checks, integration state and next-task guidance. Do not repeat completed work without reason. Do not start the next task.

### UI review
> Run actual web app and inspect citizen/officer/admin screens at desktop and mobile widths. Compare ui-ux.md; identify layout, accessibility, interaction, consistency and real-data issues. Capture screenshots if available. Fix only assigned UI scope, preserve contracts, and verify browser behavior. Do not claim visual inspection if browser unavailable.

### Release review
> From clean checkout, follow README using isolated synthetic environment. Verify all mandatory requirement evidence, security, real integrations, public trace redaction, demo and submission checklist. Report release blockers separately from polish. No fabricated results or unapproved deployment/submission.

## 6. Lead checklist and time control

Before each wave: confirm dependencies merged, owners/backup, branch names, contracts, environment and acceptance evidence. During wave: short sync on blockers and shared-file changes; integrate small PRs frequently. After wave: run integration checks, demonstrate working slice, update canonical progress and tag/checkpoint only verified milestones. Keep a contingency buffer; avoid simultaneous large agent edits. If an agent hits limits, switch with handoff prompt; if service fails, record blocker and approve a tested alternative rather than silently changing stack. If mandatory feature fails, fix before adding polish. Lead reports prebuilt work permitted/expected; preserve verified pre-event release and capture later organizer changes before acting.

## 7. Task prompt launcher (recommended for every agent and handoff)
Paste this only after branch/owner/dependencies are assigned. The task-specific prompts above are grouped by parent T-ID; the scoped subtask register in implementation.md is binding.

```text
You are the implementation engineer for Nivaran OS, not the product architect.
Read root AGENTS.md, docs/implementation.md, docs/quality-gates.md, and
the relevant sections of docs/requirements.md, docs/architecture.md,
docs/ui-ux.md and docs/execution-playbook.md. For official ambiguity read
docs/sources/ and the actual data/source CSVs. Do not re-read unrelated
artifacts or regenerate completed modules.

ASSIGNED TASK: [e.g. T05b]
OWNER: [team member]
BRANCH/BASE SHA: [branch + verified integration commit]
ALLOWED PATHS: [exact module files/directories]
MERGED DEPENDENCIES: [actual PRs/SHAs]
ACCEPTANCE IDs: [from implementation.md and quality-gates.md]
HUMAN PREREQUISITES: [from lead-runbook, credentials supplied via env only]

First inspect current code/status and give a concise preflight: plan,
files, shared contracts, tests and blockers. If no consequential blocker,
implement only the assigned task, reuse existing code, keep contracts and
schema unchanged unless a lead-approved contract PR exists. Do not commit,
push, deploy, activate paid services, mutate shared DB, or access credentials
outside the assigned environment unless explicitly authorized. Never
invent functionality, fake data/traces, weaken safety, or disable tests.

At task boundary run applicable tests/lint/typecheck/build, browser or
provider smoke when required. Return:
- changed files and implementation summary
- actual commands and pass/fail/blocked results
- acceptance IDs and evidence, including uncovered tests
- risks, required human action, next unfinished acceptance criterion
- branch/base/HEAD or diff status for handoff
Stop. Do not start the next task.
```

### Atomic subtask specialization (use with parent prompt)
| Task | Scope refinement |
|---|---|
| T01a | Real Gemini structured call and model-selected allowlisted test tool; embedding dimension/batch + quotas; actual Langfuse redacted public trace smoke. |
| T01b | DB/Auth/pgvector/pooling, host eligibility, local polling, region, quota and budget. Verify hosted recovery at DEPLOY only with lead approval. |
| T01c | Real mic tests in Marathi/Hindi/English; editable transcript and fallback; report actual browser/device compatibility. |
| T01d | Source policy and fixtures only, three languages/negative cases; no feature code until assigned task/gate. |
| T02u | Original visual identity, reusable tokens/components, locale/route/state/control inventory; lead approval before feature UI. |
| T05a | API only; T06 sole source of case writes; no UI or duplicated persistence. |
| T05b | Citizen text UI only, shared client/schemas, live draft/confirm flow when producers ready. |
| T05c | Voice and localization in web only, no new speech provider without T01 decision. |
| T08a | First minimal real orchestration and assignment; intentionally no full resolution yet. |
| T08b | Genuine retrieval/tool action, mock completion, safe RESOLVED and separate closure confirmation; no silent auto-close. |
| T09a | Minimal officer queue and citizen tracker; consume existing endpoints, request missing contract rather than create duplicate service. |
| T09b | Domain operations and read/query API, review/resolve/close, notifications/outbox/feedback; M3 backend scope. |
| T09c | Tracking, inbox, confirm-then-dispute, officer/admin queue, review, incidents and alerts; M4 only, locale coverage. |
| T12u | Core authorized real run/trace view, three locales; M4 only. |
| T14a | Real authorized aggregates/incident evidence backend; no duplicate database logic. |
| T14b | Enhanced UI/visualizer/dashboard, evidence cards, broad geography using T14a data; no fake charts. |
| T15u | Authorized read-only copilot UI using T15; no unverified nav link. |

### Multiple coding agents on one laptop
Use separate clones or worktrees. Lead confirms clean checkout and branch first. Example: from an existing clone, after fetching origin, create a fresh, uniquely named worktree and branch from origin/integration:
```sh
git fetch origin
git worktree add -b feat/t05b-citizen ../hf-t05b origin/integration
```
Open only that directory in that agent. Another agent uses another worktree/branch and isolated dev config/ports. Never share mutable uncommitted files or run two agents in the same branch. Do not remove worktrees if unsaved work remains. On a single laptop, sequentially using agents in one checkout is safe only after task checkpoint, diff inspection and explicit handoff. A reviewer can inspect a read-only diff without editing. GitHub issue/PR status and canonical docs, not vendor memories, coordinate work.

## 8. Independent UI/content/localization review (copy-paste)
> Review the real integrated app against docs/ui-ux.md and N19–N22/N24. Do not implement or redesign during review. Enumerate ALL shipped routes for citizen/officer/admin/auth/studio, enabled controls, roles, required states and three locale dictionaries. Open actual browser at 360/768/1440 with long Marathi/Hindi, test key controls, auth, errors and state feedback; inspect rendered screen, keyboard/focus, links, typography/spacing/overflow, developer/debug labels, accidental characters, placeholders, untranslated keys, raw errors, redundant filler and fake data. Preserve genuine source text and necessary notices. Report actual screenshots/test commands, specific reproducible findings by severity, route/locale/state/viewport, missing evidence and fix owner. Do not pass unavailable browser/device or translation review. Lead assigns fixes scoped to existing components then reruns checks.

## 9. Event add-on/change prompt (only after organizer provides actual requirement)
> Read new exact requirement provided by lead, current docs and verified release SHA. Map it to mandatory/optional, related requirement IDs, affected module, route, policy and contract; propose smallest compatible extension with owner, acceptance tests, migration/rollback considerations, risk, dependencies and schedule. Do not change code/contracts before lead approves. Preserve current release and all safety requirements, then implement in assigned isolated branch using existing APIs/services/design and locale patterns. Run targeted and full regression, report evidence. Hide unverified additions; never claim source requirement not provided.

## 10. Release branch procedure (`integration` -> `main`)
`main` holds only application code, essential documentation (`README.md`, `docs/architecture.md`, `docs/requirements.md`, `docs/source-audit.md`), datasets (`data/source/`), tests, migrations, tooling, and deployment configuration (`vercel.json`). Internal documents, lead runbook, agent prompts, design references, feasibility logs, and raw organizer archives (`docs/sources/`) stay on `integration` and are listed in `.github/main-excluded-paths.txt`.

### Automated enforcement
- `.github/workflows/ci.yml` runs the `release-policy` job on every PR targeting `main` and every push to `main` (skipped on `integration`).
- `scripts/release/check-policy.mjs` fails if any path listed in `.github/main-excluded-paths.txt` is tracked, if `vercel.json` is missing or invalid, or if any kept doc contains a broken local relative markdown link.
- Keep GitHub branch protection enabled on `main` requiring `release-policy` and `verify` status checks, pull requests, and no force-pushes.

### How `npm run release` works
Never merge `integration` directly into `main` manually, and never merge `main` back into `integration` (that would delete internal docs from `integration`). Cherry-pick any `main`-only config or hotfix commits back to `integration`.

`npm run release` (`scripts/release/release.mjs`) handles the release safely without manually creating or merging `release/*` branches:
- Runs the merge inside an isolated temporary Git worktree so your active checkout stays untouched on failure.
- Merges `integration` into `main` with `--no-ff --no-commit`, preserving real Git merge history (no force pushes, no `-s ours`).
- Automatically resolves modify/delete conflicts and strips newly added files matching `.github/main-excluded-paths.txt` (reading the union of both branches' manifests).
- Aborts cleanly without modifying `main` if any non-excluded file has a merge conflict or if `scripts/release/check-policy.mjs` fails (invalid `vercel.json`, leftover excluded file, or broken relative link in kept docs).
- Commits the verified release locally on `main` and **never pushes automatically**.

Optional flags: `--dry-run`, `--from <ref>` (default `integration`), `--to <branch>` (default `main`), `--message <msg>`.

> **Shell compatibility:** Run the commands below one line at a time (no `&&`), so they work identically in **Windows PowerShell**, **Git Bash**, and **Linux**. If Windows PowerShell blocks `npm.ps1` with a script execution error, replace `npm` with `npm.cmd` (for example, `npm.cmd run release -- --dry-run`).

### 1. Preparing a release
Sync local branches with `origin` and confirm your working tree is clean:

```sh
git fetch origin
git status
git switch main
git pull --ff-only origin main
git switch integration
git pull --ff-only origin integration
```

### 2. Previewing a release (dry-run)
Preview commits, automatically excluded files, and the resulting `main` diff stat without modifying any branch:

```sh
npm run release -- --dry-run
```

*(PowerShell fallback: `npm.cmd run release -- --dry-run`)*

### 3. Validating and pushing `main`
Create the local release commit on `main`, inspect it, run verification checks on `main`, and push only after checks pass:

```sh
npm run release
git switch main
git show --stat HEAD
node scripts/release/check-policy.mjs
npm run lint
npm run typecheck
npm test
npm run build
npm run test:e2e
```

*(PowerShell fallback: use `npm.cmd` instead of `npm`.)*

Push `main` (Vercel and Render automatically deploy from `main`):
- **Direct push (if allowed):**
  ```sh
  git push origin main
  ```
- **PR-protected `main` (recommended):**
  ```sh
  git push origin main:release/<version>
  ```
  Open a PR from `release/<version>` into `main` on GitHub and merge after `release-policy` and `verify` pass.

### 4. Returning to `integration`
Return to `integration` for continued development:

```sh
git switch integration
git status -sb
```

### 5. Recovering from a failed release
`npm run release` runs in a temporary worktree, so a conflict or policy failure leaves `main` and `integration` unchanged.

- **Working tree not clean:** Inspect changes (`git status`), then commit or stash them before re-running:
  ```sh
  git status
  git stash push -m "wip before release"
  ```
- **Non-excluded merge conflict (e.g. `README.md`, `vercel.json`, source code):** Resolve the conflict on a branch off `integration`, merge into `integration`, then re-run `npm run release -- --dry-run` and `npm run release`.
- **Policy check failure (excluded file leaked, invalid `vercel.json`, or broken doc link):** Fix the issue reported by `scripts/release/check-policy.mjs` on `integration`, commit, and re-run `npm run release -- --dry-run`.
- **Interrupted run / stale temp worktree:** Clean up stale Git worktree metadata:
  ```sh
  git worktree list
  git worktree prune
  ```
- **Undo a local, UNPUSHED release commit on `main`:** Check that `main` has not been pushed to `origin/main` first, then reset `main` back to `origin/main`:
  ```sh
  git log --oneline origin/main..main
  git switch main
  git reset --hard origin/main
  git switch integration
  ```
  *(Never run `git reset --hard` on commits that have already been pushed to `origin/main`.)*
