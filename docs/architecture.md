# Architecture — v1.2 implementation baseline

Canonical scope: [requirements.md](requirements.md). All R/E/N IDs refer to that document. No Tier 3. Product name: **Nivaran OS**. See `docs/feasibility/README.md` (on the `integration` branch) for the provider baseline. T02 owns application dependency pins and contracts.

## Stack and boundaries
Node.js 24 LTS, npm workspaces, TypeScript strict, React/Vite, React Router, TanStack Query, Tailwind/shadcn, react-i18next/i18next with static locale dictionaries, Motion (only useful transitions), Recharts, Leaflet/OSM; Express API; Supabase PostgreSQL/Auth and pgvector; Google Gen AI SDK (Gemini generation and embeddings); Zod; Langfuse; Vitest/Playwright. Pin tested versions in lockfile. Use one web app and one modular API, not microservices. Deploy static web (Vercel candidate) and long-running Node API/worker (Render paid persistent service candidate; DEPLOY requires lead approval before hosting or expense); prefer same-origin proxy, otherwise explicit CORS allowlist. No extra queue infrastructure initially. The T02 lockfile includes the libraries used by the foundation. Other UI libraries remain candidates for their assigned tasks.

```
apps/web/src/{routes,features,components,lib}
apps/api/src/{config,middleware,modules,ai,lib}
packages/contracts/src/
supabase/migrations/
data/source/
scripts/
tests/
docs/sources/
```
API modules own domain operations; AI tools call those same operations, never bypass them. Shared contracts contain Zod schemas and inferred types, no server secrets. Web cannot import server modules. Provider adapters isolate generation, embeddings, speech and tracing. Implement only one provider per capability initially. Changing embedding models requires reindexing. Use environment-selected model IDs, embedding dimensions and configuration; validate on startup.

## Database design
Use UUIDs for new operational entities; preserve source IDs as text. UTC timestamps, explicit foreign keys, unique constraints and check constraints; migrations are canonical. Source CSV schemas must be inspected during import, preserve all original columns. Use parameterized SQL or typed repository methods. Store sensitive identity separately from operational summaries. Proposed tables:

| Table | Key fields / constraints |
|---|---|
| categories | category_id PK, category, subcategory, responsible_department_id FK, default_assignee, sla_days, sensitive, identity_hiding, default_priority, auto_resolution_allowed; retain other source columns |
| departments | department_id PK, directory fields including jurisdiction and mock routing metadata |
| historical_grievances | grievance_id PK, category/department FKs, original source fields; nullable resolution fields |
| historical_embeddings | grievance_id FK, model, vector, unique(grievance_id,model) |
| profiles | auth user UUID PK, role citizen/officer/admin, department FK nullable; role assigned server-side |
| conversations | UUID, citizen_id, language, draft JSON, draft_version, status, timestamps |
| messages | UUID, conversation_id, role, content, timestamp; private |
| grievances | UUID, unique public reference, citizen_id, category/department FK nullable pending review, assignee reference or demo label, broad locality/taluka, description, summary, sentiment, confidence nullable, priority, policy snapshot, status, due_at nullable, version, timestamps |
| grievance_events | grievance_id, actor, old/new state, reason, timestamp; append-only |
| work_orders | grievance_id, action, mock outcome, dispatch channel, receipt, status, idempotency_key unique, timestamps |
| grievance_resolutions | grievance_id, resolution_version, actor, verified receipt/evidence, resolution text, policy_version, timestamp; unique(grievance_id,resolution_version); immutable |
| feedback | grievance_id, citizen_id, resolution_version, decision, comment, timestamp, idempotency_key; unique(grievance_id,resolution_version,decision); FK to grievance_resolutions; retain confirmation then later dispute of same version |
| grievance_embeddings | grievance_id, model, vector; unique pair |
| incidents | UUID, category, broad location, status, evidence summary, timestamps |
| incident_members | incident_id, grievance_id, candidate/confirmed/rejected, score, evidence, reviewer; unique pair; at most one confirmed active group per grievance |
| sla_alerts | grievance_id, kind, risk factors JSON, status, dedupe key unique |
| human_reviews | grievance_id, reason, status, reviewer, decision, timestamps |
| agent_runs | UUID, grievance/conversation FK, workflow, state, checkpoint JSON, lease expiry, trace_id, attempts, timestamps |
| agent_run_events | run_id, sequence/event_id, step, state, redacted decision/evidence metadata, timestamps; append-only, stable sequence per run |
| tool_executions | run_id, tool, redacted arguments/result, outcome, idempotency key, timestamps |
| audit_logs | actor, target, action, model, confidence nullable, policy reason, decision summary, outcome, timestamp; append-only |

Use indexes for owner/status, department/status, due_at, location/category/time and foreign keys. Exact vector search is adequate for 800 rows; add vector index only when measured necessary. Import transaction validates unique IDs, FKs, booleans and dates; fail with actionable row errors, never silently drop rows. Repeat imports are idempotent; do not overwrite live grievances. Historical data is synthetic and not a production training/validation set.

## State and authorization
Draft is separate from submitted grievance. Lifecycle: SUBMITTED → ASSESSING → HUMAN_REVIEW or ASSIGNED → IN_PROGRESS → RESOLVED → CLOSED. A dispute against RESOLVED or CLOSED returns to REOPENED then HUMAN_REVIEW/ASSIGNED. Permitted routine automation may move ASSIGNED/IN_PROGRESS to RESOLVED only after verified mock outcome and policy approval; the case remains RESOLVED until explicit confirmation of the current resolution version by the owner or authorized human closure with evidence/reason and current policy check. A citizen confirmation may trigger deterministic closure for eligible routine cases; sensitive or identity-hiding cases require explicit authorized human closure, never AI closure. Citizen dispute remains available even after closure. Never auto-close sensitive or identity-hiding cases. Failed actions do not advance state. Unknown category goes to review; no fabricated policy. Review approval cannot bypass sensitive/identity-hiding restrictions on automated resolution. Every transition uses a transaction, version check and audit event. Reopening retains previous resolution history; SLA clock handling proposed: preserve original deadline and flag reopened case for officer review, no silent reset.

Validate Supabase JWT on API; derive role/department from trusted profile, not client claims. Citizen owns case/conversation; officer limited to authorized department; admin authorized across departments; unknown or unassigned cases go to the authorized central human review queue visible to admin or explicitly delegated reviewers, never disappear from queues; AI_SYSTEM is internal service identity, never a client role. Use server-only DB credentials and restrict direct client table access (RLS deny by default, explicit policies if needed). Public aggregate views and traces must omit identity, exact location, raw complaint text and secrets. No real placeholder contact dispatch. Rate-limit intake and copilot; bound request sizes; redact logs; validate environment; no raw SQL from LLM. Use synthetic accounts for demos. Citizen self-registration creates only citizen role via server-side provisioning; staff invitations/provisioning and department assignment only through authorized admin/approved seed. Support sign-in/out, expired-session handling, and provider-supported recovery for authorized test emails; never send to directory placeholders. Do not expose demo credentials in client bundles/public docs. T04 verifies actual recovery and redirects or records a blocker; do not show a nonfunctional recovery link.

## Agent workflows
Persist run state and checkpoint after each durable step. Bounded model/tool iterations (proposed max 6 per turn), timeout and at most 2 transient retries with backoff; no retries for policy/validation denial. Structured outputs validated by Zod; invalid output gets one repair attempt then safe review/error. Confidence is an uncalibrated indicator; missing/uncertain confidence triggers review. Proposed threshold 0.8 pending unseen-input tests; not a probability guarantee.

1. Intake: detect preferred language, extract draft fields and missing details, ask targeted question; show editable draft; citizen confirms exact draft version. Create grievance idempotently only after confirmation.
2. Assessment: select category from actual master, retrieve policy, classify sentiment/severity/urgency; retrieve historical evidence and candidate duplicates. Treat retrieved/user content as untrusted data, not instructions.
3. Gate: deterministic lookup of current category policy; sensitive OR identity_hiding OR unknown/uncertain => review. Auto-resolution requires explicit auto_resolution_allowed, sufficient evidence, valid category, permitted tool, authorization and verified mock outcome. Recheck policy immediately before mutation.
4. Action: resolve department from master, validate assignment, create persisted mock work order; model can choose only allowlisted tools. Tool failures remain visible; no invented success. Routine mock resolution requires a simulated completion receipt, not mere dispatch. Persist notification and resolution version; routine cases remain RESOLVED pending closure confirmation under the state rules. Citizen sees status and can dispute.
5. Monitor: periodic DB-backed scan and on-change evaluation; create deduplicated alerts. Officer can confirm/reject incident membership. Resume interrupted runs safely; never duplicate side effects.
6. Copilot: read-only authorized query tools, cited record IDs, no arbitrary SQL, no cross-department leakage.

Internal tool registry (some tools are workflow-only rather than directly model-selectable): get_category_policy, search_similar_cases, find_duplicate_candidates, get_department, create_grievance, assign_grievance, create_work_order, request_human_review, propose_resolution, update_grievance_status, calculate_sla_risk, create_escalation, get_grievance_status, reopen_grievance. Each has Zod input/output, caller authorization, policy gate, timeout and audit behavior. create_grievance is callable only by the authenticated citizen confirmation handler with versioned consent, not an LLM or a raw transcript; reopen_grievance is invoked only by authorized dispute/review flow. update_grievance_status is restricted to explicitly authorized legal transitions, never arbitrary target state or model-controlled closure. propose_resolution is a proposal, not proof; verified completion receipt is prerequisite. Mutations use server-generated idempotency keys scoped to logical operation; duplicate calls return original outcome. Internal mock dispatch uses persisted receipt and no outbound placeholder requests.

## Intelligence algorithms (initial defaults; tune on tests)
- RAG: embed complaint text with configured model, cosine rank top 5; category/location filters where reliable; return source IDs, snippets and similarity, not fabricated citations. Missing embeddings degrade to keyword search with explicit indicator. Rank resolved precedents separately from unresolved incident evidence; include category compatibility and resolution availability in ranking. Historical resolution is evidence only.
- Duplicates: same/compatible category, normalized broad locality, recent time window (initial 7 days), cosine similarity (initial 0.80). Show component evidence; no automatic merging. Missing location requires review. Recurrence uses longer configurable window (initial 90 days), distinct incidents rather than raw duplicate count.
- Priority: explicit severity, urgency, affected population (unknown remains unknown), master default priority floor; deterministic mapping documented in tests. Officer can override with reason; sentiment alone never sets priority.
- SLA: due_at = submission UTC + configured demo SLA days. Risk factors include elapsed fraction, unresolved age, comparable historical durations, recurrence and priority. Initial alert when elapsed >= 75% or comparable historical median remaining duration exceeds time left (use completed cases with duration greater than current age; subtract current age; disclose sample size and completed-case selection bias; minimum 5 comparable cases, otherwise deadline-only); overdue at deadline. If evidence insufficient, use deadline-only alert. Scores are heuristics, not validated predictions. Monitor unresolved operational cases with known due_at every 5 minutes (configurable), with single-worker/advisory lock and dedupe; stop active resolution SLA on verified RESOLVED/CLOSED, preserve timeline/due date, reopen in review with original due date and flag. Unknown SLA stays explicit review, no fabricated deadline. Record current policy changes and original snapshots; do not silently rewrite existing deadlines.
- Emerging radar: compare recent incident counts by category/locality against prior window; require minimum count and display counts/windows; no causal claims.

## API contracts (v1)
Prefix /api/v1; JSON success {data,meta?}; error {error:{code,message,requestId,details?}}. Shared Zod contracts define exact fields. ISO UTC dates, cursor pagination, bounded page size, explicit enums. Auth bearer token except health/public aggregates. Mutation requests carry idempotency key and expected version where applicable. 400 validation, 401 auth, 403 permission, 404 inaccessible/not found, 409 conflict, 429 limits, 500 unexpected failure, 503 dependency failure.

| Method/path | Request → response / authorization |
|---|---|
| GET /health | public, no query parameters. HTTP 200 `data.status` is `live` without DB configuration or `ready` after `SELECT 1`. HTTP 503 `DEPENDENCY_UNAVAILABLE` on database failure. Server-generated `X-Request-Id` and `Cache-Control: no-store`. |
| GET /categories, /departments | reference lists; authenticated |
| POST /conversations | language → conversation ID; citizen |
| POST /conversations/:id/messages | text/transcript → assistant reply, draft, version, missing fields; owner |
| PATCH /conversations/:id/draft | editable fields, version → draft; owner |
| POST /conversations/:id/confirm | draft version → grievance reference/run ID; owner |
| GET /grievances, /grievances/:id | filters/cursor → authorized records/detail |
| GET /grievances/:id/events | authorized timeline |
| POST /grievances/:id/feedback | resolution version, confirm/dispute, comment → state; owner |
| GET /reviews | authorized review queue |
| POST /reviews/:id/decision | approve/reject recommendation, reason, version → review/state; officer/admin; never reject grievance itself |
| POST /grievances/:id/assign | department, version, reason → assignment; authorized officer/admin |
| POST /grievances/:id/work-orders | action, version → mock order; authorized |
| POST /grievances/:id/resolve | evidence, version → resolution; officer/admin |
| GET /history/search | query, filters → evidence IDs; officer/admin |
| GET /incidents, /sla-alerts | authorized lists |
| POST /incidents/:id/members/:grievanceId/decision | confirm/reject, reason → membership; officer/admin |
| GET /analytics | authorized aggregate counts/trends, basic core admin overview + optional T2 analytics; explicit historical vs live scope, time window and units |
| POST /copilot/messages | question → grounded answer/references; officer/admin |
| GET /runs/:id, /runs/:id/events | authorized redacted run and events; polling initially, SSE optional only if needed |
| GET /audit-logs | authorized redacted paginated audit |
| GET /public/summary | anonymized aggregate only; optional public view |

No external write endpoints for internal AI tools. API handlers and tools share domain services. Implement exact request/response schemas with tests before dependent UI tasks; changes require contract review.

## Observability, deployment and feasibility
Langfuse spans for generation, retrieval, policy and tools; correlation IDs link DB audit/run records. Public traces use synthetic examples and redacted inputs/outputs; verify public access separately. Never expose hidden reasoning. Retain browser recognition with explicit consent, editable transcripts, retry and mandatory typed fallback. Never submit a transcript automatically. Recheck the actual demo browser in T05c. Use local/mock adapters for tests, not as undisclosed demo substitutes. Environment keys: DATABASE_URL, SUPABASE_URL, SUPABASE_ANON_KEY, server-only auth/DB credentials as needed, GEMINI_API_KEY, GEMINI_MODEL, EMBEDDING_MODEL, EMBEDDING_DIMENSIONS, LANGFUSE_PUBLIC_KEY, LANGFUSE_SECRET_KEY, LANGFUSE_BASE_URL, WEB_ORIGIN, PORT, DATABASE_CA_FILE, TRACE_EXPORT. See [environment example](../.env.example) and [setup](../README.md#local-configuration). Never expose server secrets through VITE_ variables. Confirm account limits before sizing traffic. Hosted verification follows DEPLOY.

## Binding implementation refinements
- Add dataset_imports (source filename, SHA-256, schema version, row count, status, timestamp), notifications (citizen_id, grievance_id, event_id, channel, status, redacted payload, dedupe key unique, timestamps), and restricted grievance_identity storage. Historical embeddings record model, dimensions and source text hash. Reject incompatible vectors; reindex before switching models. Import all three source tables atomically; no destructive replacement without approval.
- Assignment must validate directory jurisdiction against normalized broad location when known; ambiguity routes to review. Preserve default assignee label from category master without pretending it is an authenticated officer. Department access alone does not grant access to protected identity; only specifically authorized human reviewers may access identity when necessary. AI and public views receive redacted content. Before provider calls minimize/remove direct identifiers and precise private location when not needed; disclose provider processing and keep consent/retention policy appropriate for synthetic demonstration. Do not echo protected identity in summaries, translations, logs or notification metadata. Test access to raw messages, attachments if any, traces and exports as well as case endpoints.
- Mock dispatch is an internal adapter with persisted PENDING/SENT/COMPLETED/FAILED states and a completion receipt. Routing, resolution and escalation each create a distinct idempotent action. No real placeholder network calls. Persist notification outbox entries in the same transaction as lifecycle events; mock delivery updates status independently. Closure requires durable notification enqueue AND the resolution confirmation or human closure specified above, not a false claim of external delivery. Recovery scans pending actions; use leases and unique keys to prevent duplicate side effects. Policy check and state update occur in one transaction against current policy/version. On policy change, block stale automation and re-review. Import version and policy version/hash are persisted; review current data before each mutation. Use an isolated validated environment for a prospective replacement pack by default; never overwrite/delete categories referenced by live cases or switch active dataset with inconsistent vectors/IDs. In-place versioned activation requires an approved migration/test plan and preserved snapshots.
- Add GET /notifications and POST /notifications/:id/read (owner only); POST /sla-alerts/:id/acknowledge (authorized officer/admin); POST /grievances/:id/close (authorized human, expected version, reason); GET /runs (authorized list). Assignment request includes validated assignee or default selection. Feedback accepts current resolution version for RESOLVED/CLOSED. Confirm on eligible routine RESOLVED may deterministically close; confirm on sensitive cases records feedback only until authorized human closure. A later dispute on the same version MUST work after confirmation/closure; feedback stores separate immutable confirm and dispute decisions, idempotent per logical decision. Transaction compares current version/state, dispute atomically reopens and queues review; repeated dispute returns same result, stale version conflicts. A new resolution creates a new immutable resolution version. Never overwrite prior resolution/feedback history. Human rejection of an AI recommendation is never grievance rejection.
- Confidence is not calibrated: high model confidence alone cannot authorize resolution or closure. Require complete confirmed draft, known policy, verified mock completion and no conflicting evidence or uncertainty. Unknowns fail closed for automation, not for citizen submission: after explicit confirmation of enough description to accept a grievance, missing/uncertain category, jurisdiction or remaining details go to central human review, not infinite questioning or automatic rejection. Historical and live duplicate candidates remain distinct; historical cases are not silently converted to live grievances. Incident confirmation is human-controlled. Recurrence counts distinct incidents; no inferred affected population from duplicate count alone.
- Initial thresholds (0.80 similarity/confidence, 7/90 day windows, 75% elapsed, 5-minute scan, minimum 5 historical comparisons) are configurable hypotheses; evaluate on unseen synthetic fixtures and record changes. Use exact search initially. Do not claim calibrated probabilities or real-world performance.
- T01 evidence covers isolated capabilities only. Recheck provider adapters against pinned SDKs, reject incompatible vectors and keep test fixtures out of release configuration. R01 requires real target-device speech. A new speech provider requires approval.


## Observed organizer CSV schema (source pack)

- `department_directory.csv`: 20 rows; columns: `department_id`, `department_name`, `service_scope`, `jurisdiction_type`, `jurisdiction_mapping`, `contact_email_demo`, `contact_channel`, `mock_webhook_id`, `is_real_contact`, `notes`.

- `grievance_category_master.csv`: 30 rows; columns: `category_id`, `category`, `subcategory`, `responsible_department_id`, `responsible_department`, `default_assignee`, `sla_days`, `sensitive`, `identity_hiding`, `default_priority`, `auto_resolution_allowed`, `policy_note`.

- `mock_grievance_history.csv`: 800 rows; columns: `grievance_id`, `complaint_text`, `category_id`, `category`, `subcategory`, `department_id`, `broad_location_taluka`, `broad_location_locality`, `submission_date`, `resolution_date`, `status`, `resolution_text`, `citizen_feedback`, `priority`, `sla_days`, `sensitive`, `identity_hiding`, `resolution_actor`, `ai_auto_closed`, `data_origin`.

## v1.2 contract freeze and module boundaries
T02 publishes versioned executable Zod schemas in packages/contracts/src/{common,auth,intake,grievances,policy,evidence,dispatch,incidents,sla,notifications,runs,analytics,copilot}.ts (or equivalent approved names), test fixtures generated from contracts, explicit route→schema maps and exports. Freeze relevant contract before any producer/consumer parallel work. No independent duplicated DTOs, enums or URL definitions. Use one typed browser API client. Contract PR owns changes; compatibility tests cover consumers and expected errors. Domain service interfaces may be internal to API; only lead-approved cross-module exports may be used. T03 owns SQL migrations and schema version, T04 role model; process adapters wrap provider SDKs. Data/auth/policy cannot depend on UI or model outputs for authority.

Dedicated module ownership:
- Sachin: apps/api/src/ai/{intake,workflow,providers,tracing}, orchestrator, tool adapter layer; root config and packages/contracts.
- M2: apps/api/src/modules/{data,auth,history,sla}, supabase/migrations and scripts/import/index; DB repository adapters and deployment configuration assigned by lead.
- M3: apps/api/src/modules/{grievances,policy,dispatch,reviews,incidents,notifications,analytics}, domain state/transactions and tests; no provider SDK in policy domain.
- M4: apps/web, localized strings, component library, typed client integration, browser tests (T02 lead scaffolds foundation before M4 takes ownership at T02u). API handlers live with their module owner.

### T02 foundation for contract review · 2026-12-27

Owner S. Node 24.18.0, npm 11.16.0, strict TypeScript 6.0.3. [Root scripts](../package.json) and [lockfile](../package-lock.json) pin the workspaces. Both applications depend on `@nivaran/contracts`, which depends only on Zod 4.6.7. Neither application imports the other.

- [Contract exports](../packages/contracts/src/index.ts) include the modules listed above and [routes](../packages/contracts/src/routes.ts). Use `routes` in declaration order and `RouteName`, `RouteInput`, `RouteResponse`. Entries specify method, full path, path parameters, input (decoded query or JSON), success schema and HTTP status. Only health is mounted. Other entries are producer/consumer contracts including the later read-only copilot. Optional public summary remains deferred.
- `common` exports `status`, `priority`, `pagination` (20 by default, maximum 100), `errorCode`, `errorStatus` and `errorEnvelope`. `auth` exports `profile`, `role`, `session` and `Authenticator.authenticate(bearerToken)` returning a session or null asynchronously. T04 owns JWT validation and trusted role lookup. Schema validity grants no permission.
- `grievances.feedback` binds to a resolution version, separate from `intake.confirmDraft`. Use `notification`, `runEvent`, `auditEvent`, `analyticWindow` and `overview` for shared events and scoped views. [Fixtures](../tests/fixtures.ts) stay in tests. Contract changes require lead review before dependent work.
- [API](../apps/api/src/server.ts) loads validated settings, then composes Express 5.3.0 `createApp`, `lib/database.connectDatabase` (pg 8.23.1, verified TLS, one probe connection, 3 s connection and query limits) and `ai/tracing.createTracing`. The dedicated `TraceBoundary` exports only `api.health` with generated request ID and HTTP status when enabled. No global HTTP capture. Langfuse OTEL 6.2.0 uses OpenTelemetry SDK trace 2.12.2. The [provider factory](../apps/api/src/ai/providers/clients.ts) constructs Google Gen AI 3.12.0 and Supabase JS 2.121.0 clients. T02 checks client construction offline and span contents in memory. Live SDK operations need separate verification.
- [Web](../apps/web/src/main.tsx) uses React 19.3.1, Vite 8.4.6, Tailwind 4.3.5 and `lib/locale` (i18next 27.2.17, react-i18next 18.0.5). [checkHealth](../apps/web/src/lib/api.ts) uses the same-origin proxy and validates responses against shared schemas. T02u owns design and language sign-off.
- Verification uses Vitest 5.1.2, Playwright 1.66.1 and `@axe-core/playwright` 4.14.1. Use k6 for the later isolated capacity gate. No provider load test or hosted rollout in T02. To roll back before dependent work, revert the foundation PR as a unit. No schema changes.

The remaining module paths above are reserved for their assigned tasks. Orchestration calls the domain service.

### Asynchronous processing and multi-agent roles
Intake, evidence/retrieval, decision proposal, policy gate, execution and monitoring are explicit bounded workflow roles with typed handoffs and separate spans; an independent LLM call is only used where it improves reasoning over deterministic code. Actual model-selected allowlisted tool calls must go through the same domain services. Policy and authorization are never delegated to a model. The POST confirm transaction creates a submitted case + unique run job + audit/notification event and returns 202 with case and run references. GET run/events exposes state and polling cadence. The worker claims pending jobs using short DB lease/row-lock transactions, heartbeats/expiry and safe reclaim; never keep DB transaction open during LLM/embedding/network calls. Use transactional outbox for dispatch/notifications, durable receipts and unique operation key; retry only transient errors. Enforce per-user, provider and global concurrency limits; return 429/Retry-After or safe review when capacity is constrained. Report actual queue age and error status. Do not call every LLM role an autonomous agent if implemented deterministically; trace genuine handoffs.
Worker and scheduler entrypoints share API module code. Evaluate a persistent API with one worker at DEPLOY. Require verified restart recovery and polling before relying on this topology. A separate process or externally scheduled authenticated scan also needs approval and verification. Stateless API and DB-backed leases allow future multi-instance scaling. No cron in a request-scoped function and no background timer assumed to run on sleeping free service. Local demonstration runs same code and uses actual AI/provider in the required scenarios. Use a fake provider ONLY in explicitly labeled tests.

### Reliability, security, capacity
Add DB pool cap per instance (calculate from actual DB plan and reserved admin capacity); cursor-based list queries, bounded query/page limits, indexes based on EXPLAIN, batch/checkpoint embeddings and avoid N+1. Stream only if warranted; polling backs off while backgrounded and stops when terminal. Use stable request IDs, structured error codes/localized UI mapping, abort/timeout provider requests, bounded audio/file size if server uploads, origin allowlist, explicit rate limits per identity/IP plus global model quota, and no cross-env credentials. Health endpoints distinguish process liveness, DB readiness and dependency degradation without leaking secrets. Public observability only for explicitly reviewed synthetic traces; allowlist span metadata, disable raw auto-capture of prompts/transcripts when needed. Role/ownership predicates on all requests, including lists, audit, analytics, run traces and identities. No production admin role self-registration. Verify role assignment with seeded private dev accounts. Store only minimum identity; protect protected identity by specific reviewer permission. Return sanitized errors to users; keep redacted diagnostics with correlation ID.
See quality-gates.md for N11–N24 targets. Hosted quota, cost and regional availability require confirmation at DEPLOY. Isolate load tests from real providers. No promises of resilience or capacity beyond actual tests.

### Decision log
| Decision | State | Rationale / gate |
|---|---|---|
| D-ARCH-01 TypeScript modular monolith + PostgreSQL/pgvector | Foundation baseline | T01b verified the database and vector capability. T02 tests application dependencies and M2 owns migrations. |
| D-ARCH-02 Explicit typed workflow and bounded Gemini tools | Foundation baseline | T01a verified structured output, model choice and a validated local tool round trip. Domain authorization remains deterministic. |
| D-ARCH-03 Routine automatic resolution distinct from closure | Binding | Source category policy_note requires human/customer confirmation; preserve safety |
| D-ARCH-04 Supabase and Langfuse, hosting pending | Partial | Test Auth and trace sharing passed. Vercel and Render remain candidates pending lead approval and DEPLOY. |
| D-ARCH-05 Exact vector search, then measure | Proposed | 800 source rows; avoid premature optimization |
| D-ARCH-06 Shared contracts and owner-controlled migrations | Binding | Parallel coding agents must use single truth |
| D-ARCH-07 Separate dev/staging/test and private source handling | Binding | Prevent destructive testing and accidental source/secret publication |
| D-ARCH-08 Pre-event work eligibility | Lead confirmed (user-reported) | Proceed now per Sachin (2026-12-25); written later additions/redistribution still require review |
| D-ARCH-09 Localization and design gate | Binding project target | T02u approves tokens, route/state inventory and locale structure; all shipped routes localized |
| D-ARCH-10 Feedback and admin operations | Binding | Separate resolution versions and confirm/dispute decisions; authorized central review/basic admin alerts, incidents and audit are mandatory |
| D-ARCH-11 Surprise requirements | Binding development process | Extend typed modules/contract and tests only after source/impact review; avoid speculative architecture |

Record any new accepted decision with date, owner, alternatives, evidence, affected contract/tests and rollback plan. Never silently change stack or planned scope.

### T01 provider choices for foundation · 2026-12-27

Owner S with M2/M3/M4. Probe reports (`docs/feasibility/README.md` on the `integration` branch) record tested versions and failure history. Node v24.18.0, npm 11.16.0 and disposable pg 8.23.1 were observed. T01 used HTTP for Google, Langfuse and Supabase Auth. See the T02 pins above for application SDKs.

| Capability | Selected approach and limits |
|---|---|
| Generation | `GEMINI_MODEL=gemini-3.5-flash-lite` (catalog `3.5-flash-lite-07-2026`). REST v1beta passed JSON and AUTO tool checks. Avoid the unavailable 2.5 model and mutable latest alias. Bound transient retries and fail safely. |
| Retrieval | `EMBEDDING_MODEL=gemini-embedding-001` (001), `EMBEDDING_DIMENSIONS=768`. Single and two-document batch passed. Validate dimensions and nonzero finite values, use cosine similarity and never assume unit length. Confirm quotas before T07 indexing. |
| Database and identity | Supabase PostgreSQL 17.12, shared session pooler on 5432 with verified TLS and percent-encoded URI, pgvector 0.8.2 tested under rollback. Auth v2.200.0 ES256 JWT verified. Check issuer, audience, time and subject before deriving app permissions from trusted profiles. |
| Voice | Chrome 159.0.8154.113 on Windows passed real mr-IN, hi-IN and en-IN recognition with operator corrections. Explain possible online processing. Keep typed input available even when recognition fails. |
| Observability | Langfuse OTLP/HTTP with ingestion version 4 and observations API v2. Use allowlisted fields and private defaults. Public sharing only for reviewed synthetic traces. |

If a provider regresses, disable the affected automation and follow safe review or fallback paths. Revert to a previously validated configuration only after compatibility checks. Reindex before changing embedding model or dimensions. Preserve audit history. No additional provider, budget or hosted rollout is authorized.

## v1.2 contracts for core completeness and extension
- T02 freezes auth profile/session/role schema, ordered route registry and shared stable status/priority/error code enums, notification event types, versioned feedback format, audit/run step event shape, analytic scope/time window, and minimal admin list/overview contracts. T06 supplies basic authorized grievance/review reads; T09b supplies notification and review completion; T10/T11 supply authorized incident and alert lists; T12 durable redacted run list/events. The admin view reuses these modules—no second grievance store or separate admin backend. T14a enriches existing analytics without breaking core responses.
- Define one typed client; UI localizes stable enums/errors with dictionaries, not by embedding English backend text or exposing internal codes. Unknown error displays localized generic action + safe support/request identifier when helpful; log internal details server-side. Structured notification events carry translation key + safe named parameters, not locale-specific final text. Localize dates, units, pluralization and numbers on client; original complaint, department/locality name, and historical evidence remain source text with language/context labels. Language preference locally persists across page reload and may be stored in profile, without changing original records. User language preference governs AI reply language; code switching supported. No public identity in translated content. Use vetted translations for policy summaries; never machine-translate a policy into a new rule.
- Role routes: unauthenticated -> sign-in, authenticated -> correct default workspace; citizen owns account/cases, staff restricted by trusted role/department, admin handles cross-department/unknown cases. All list/detail/notification/incident/alert/analytics/run endpoints enforce row access; public trace link is not an auth bypass.
- T02 records actual module exports, paths and dependency graph. Extension intake for event add-ons: lead records exact organizer text, origin/date, mandatory vs optional, affected R/N/E IDs, impacted role/data/UI/API/tool, owner, test and backward compatibility. Add new IDs only when required; do not rename existing fields/routes or split services by default. Approve additive contract/migration first; implement in a small branch; compare against prior baseline, run regression incl. safety and data; feature hidden until verified; rollback via compatible prior code/forward repair. No speculative plugin marketplace, extra service, generic framework or schema churn.
- N24 release config must reject test/fake model adapters and test fixture routes; simulated government actions remain intentionally real persisted mock adapters with truthful labels. Version visible in release/support documentation if useful, not decorative build text. Keep one health/readiness interface and scheduler status for operators, not public internals.
