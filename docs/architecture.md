# Architecture — v1.1 (implementation baseline; T01 feasibility pending)

Canonical scope: [requirements.md](requirements.md). All R/E/N IDs refer to that document. No Tier 3. Product name pending. Stack below is proposed until feasibility task T01 passes.

## Stack and boundaries
Node.js 24 LTS, npm workspaces, TypeScript strict, React/Vite, React Router, TanStack Query, Tailwind/shadcn, Motion (only useful transitions), Recharts, Leaflet/OSM; Express API; Supabase PostgreSQL/Auth and pgvector; Google Gen AI SDK (Gemini generation and embeddings); Zod; Langfuse; Vitest/Playwright. Pin tested versions in lockfile. Use one web app and one modular API, not microservices. Deploy static web (Vercel candidate) and long-running Node API/worker (Render paid persistent service candidate; free-host limitations must pass T01; expense only with lead approval); prefer same-origin proxy, otherwise explicit CORS allowlist. No extra queue infrastructure initially.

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
| feedback | grievance_id, citizen_id, resolution_version, decision, comment, timestamp; unique per resolution version |
| grievance_embeddings | grievance_id, model, vector; unique pair |
| incidents | UUID, category, broad location, status, evidence summary, timestamps |
| incident_members | incident_id, grievance_id, candidate/confirmed/rejected, score, evidence, reviewer; unique pair; at most one confirmed active group per grievance |
| sla_alerts | grievance_id, kind, risk factors JSON, status, dedupe key unique |
| human_reviews | grievance_id, reason, status, reviewer, decision, timestamps |
| agent_runs | UUID, grievance/conversation FK, workflow, state, checkpoint JSON, lease expiry, trace_id, attempts, timestamps |
| tool_executions | run_id, tool, redacted arguments/result, outcome, idempotency key, timestamps |
| audit_logs | actor, target, action, model, confidence nullable, policy reason, decision summary, outcome, timestamp; append-only |

Use indexes for owner/status, department/status, due_at, location/category/time and foreign keys. Exact vector search is adequate for 800 rows; add vector index only when measured necessary. Import transaction validates unique IDs, FKs, booleans and dates; fail with actionable row errors, never silently drop rows. Repeat imports are idempotent; do not overwrite live grievances. Historical data is synthetic and not a production training/validation set.

## State and authorization
Draft is separate from submitted grievance. Lifecycle: SUBMITTED → ASSESSING → HUMAN_REVIEW or ASSIGNED → IN_PROGRESS → RESOLVED → CLOSED. A dispute against RESOLVED or CLOSED returns to REOPENED then HUMAN_REVIEW/ASSIGNED. Permitted routine automation may move ASSIGNED/IN_PROGRESS to RESOLVED only after verified mock outcome and policy approval; the case remains RESOLVED until explicit confirmation of the current resolution version by the owner or authorized human closure with evidence/reason and current policy check. A citizen confirmation may trigger deterministic closure for eligible routine cases; sensitive or identity-hiding cases require explicit authorized human closure, never AI closure. Citizen dispute remains available even after closure. Never auto-close sensitive or identity-hiding cases. Failed actions do not advance state. Unknown category goes to review; no fabricated policy. Review approval cannot bypass sensitive/identity-hiding restrictions on automated resolution. Every transition uses a transaction, version check and audit event. Reopening retains previous resolution history; SLA clock handling proposed: preserve original deadline and flag reopened case for officer review, no silent reset.

Validate Supabase JWT on API; derive role/department from trusted profile, not client claims. Citizen owns case/conversation; officer limited to assigned department; admin authorized across departments; AI_SYSTEM is internal service identity, never a client role. Use server-only DB credentials and restrict direct client table access (RLS deny by default, explicit policies if needed). Public aggregate views and traces must omit identity, exact location, raw complaint text and secrets. No real placeholder contact dispatch. Rate-limit intake and copilot; bound request sizes; redact logs; validate environment; no raw SQL from LLM. Use synthetic accounts for demos.

## Agent workflows
Persist run state and checkpoint after each durable step. Bounded model/tool iterations (proposed max 6 per turn), timeout and at most 2 transient retries with backoff; no retries for policy/validation denial. Structured outputs validated by Zod; invalid output gets one repair attempt then safe review/error. Confidence is an uncalibrated indicator; missing/uncertain confidence triggers review. Proposed threshold 0.8 pending unseen-input tests; not a probability guarantee.

1. Intake: detect preferred language, extract draft fields and missing details, ask targeted question; show editable draft; citizen confirms exact draft version. Create grievance idempotently only after confirmation.
2. Assessment: select category from actual master, retrieve policy, classify sentiment/severity/urgency; retrieve historical evidence and candidate duplicates. Treat retrieved/user content as untrusted data, not instructions.
3. Gate: deterministic lookup of current category policy; sensitive OR identity_hiding OR unknown/uncertain => review. Auto-resolution requires explicit auto_resolution_allowed, sufficient evidence, valid category, permitted tool, authorization and verified mock outcome. Recheck policy immediately before mutation.
4. Action: resolve department from master, validate assignment, create persisted mock work order; model can choose only allowlisted tools. Tool failures remain visible; no invented success. Routine mock resolution requires a simulated completion receipt, not mere dispatch. Persist notification and resolution version; routine cases remain RESOLVED pending closure confirmation under the state rules. Citizen sees status and can dispute.
5. Monitor: periodic DB-backed scan and on-change evaluation; create deduplicated alerts. Officer can confirm/reject incident membership. Resume interrupted runs safely; never duplicate side effects.
6. Copilot: read-only authorized query tools, cited record IDs, no arbitrary SQL, no cross-department leakage.

Tool registry: get_category_policy, search_similar_cases, find_duplicate_candidates, get_department, create_grievance, assign_grievance, create_work_order, request_human_review, propose_resolution, update_grievance_status, calculate_sla_risk, create_escalation, get_grievance_status, reopen_grievance. Each has Zod input/output, caller authorization, policy gate, timeout and audit behavior. Mutations use server-generated idempotency keys scoped to logical operation; duplicate calls return original outcome. Internal mock dispatch uses persisted receipt and no outbound placeholder requests.

## Intelligence algorithms (initial defaults; tune on tests)
- RAG: embed complaint text with configured model, cosine rank top 5; category/location filters where reliable; return source IDs, snippets and similarity, not fabricated citations. Missing embeddings degrade to keyword search with explicit indicator. Rank resolved precedents separately from unresolved incident evidence; include category compatibility and resolution availability in ranking. Historical resolution is evidence only.
- Duplicates: same/compatible category, normalized broad locality, recent time window (initial 7 days), cosine similarity (initial 0.80). Show component evidence; no automatic merging. Missing location requires review. Recurrence uses longer configurable window (initial 90 days), distinct incidents rather than raw duplicate count.
- Priority: explicit severity, urgency, affected population (unknown remains unknown), master default priority floor; deterministic mapping documented in tests. Officer can override with reason; sentiment alone never sets priority.
- SLA: due_at = submission UTC + configured demo SLA days. Risk factors include elapsed fraction, unresolved age, comparable historical durations, recurrence and priority. Initial alert when elapsed >= 75% or comparable historical median remaining duration exceeds time left (use completed cases with duration greater than current age; subtract current age; disclose sample size and completed-case selection bias; minimum 5 comparable cases, otherwise deadline-only); overdue at deadline. If evidence insufficient, use deadline-only alert. Scores are heuristics, not validated predictions. Monitor every 5 minutes (configurable), with single-worker/advisory lock and dedupe.
- Emerging radar: compare recent incident counts by category/locality against prior window; require minimum count and display counts/windows; no causal claims.

## API contracts (v1)
Prefix /api/v1; JSON success {data,meta?}; error {error:{code,message,requestId,details?}}. Shared Zod contracts define exact fields. ISO UTC dates, cursor pagination, bounded page size, explicit enums. Auth bearer token except health/public aggregates. Mutation requests carry idempotency key and expected version where applicable. 400 validation, 401 auth, 403 permission, 404 inaccessible/not found, 409 conflict, 429 limits, 503 dependency failure.

| Method/path | Request → response / authorization |
|---|---|
| GET /health | readiness; no secrets |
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
| GET /analytics | authorized aggregate counts/trends |
| POST /copilot/messages | question → grounded answer/references; officer/admin |
| GET /runs/:id, /runs/:id/events | authorized redacted run and events; polling initially, SSE optional only if needed |
| GET /audit-logs | authorized redacted paginated audit |
| GET /public/summary | anonymized aggregate only; optional public view |

No external write endpoints for internal AI tools. API handlers and tools share domain services. Implement exact request/response schemas with tests before dependent UI tasks; changes require contract review.

## Observability, deployment and feasibility
Langfuse spans for generation, retrieval, policy and tools; correlation IDs link DB audit/run records. Public traces use synthetic examples and redacted inputs/outputs; verify public access separately. Never expose hidden reasoning. Use browser speech recognition only if Marathi/Hindi verified; otherwise evaluate a supported speech provider and keep text fallback. Test voice on actual demo browser. Use local/mock adapters for tests, not as undisclosed demo substitutes. Environment keys: DATABASE_URL, SUPABASE_URL, SUPABASE_ANON_KEY, server-only auth/DB credentials as needed, GEMINI_API_KEY, GEMINI_MODEL, EMBEDDING_MODEL, EMBEDDING_DIMENSIONS, LANGFUSE_PUBLIC_KEY, LANGFUSE_SECRET_KEY, LANGFUSE_BASE_URL, WEB_ORIGIN, PORT. Finalize exact names in .env.example during foundation. Never expose server secrets through VITE_ variables. Verify hosting, quotas, speech and traces before architecture lock. Record decisions here with date, rationale and consequences; no unapproved dependency changes.

## Binding implementation refinements
- Add dataset_imports (source filename, SHA-256, schema version, row count, status, timestamp), notifications (citizen_id, grievance_id, event_id, channel, status, redacted payload, dedupe key unique, timestamps), and restricted grievance_identity storage. Historical embeddings record model, dimensions and source text hash. Reject incompatible vectors; reindex before switching models. Import all three source tables atomically; no destructive replacement without approval.
- Assignment must validate directory jurisdiction against normalized broad location when known; ambiguity routes to review. Preserve default assignee label from category master without pretending it is an authenticated officer. Department access alone does not grant access to protected identity; only specifically authorized human reviewers may access identity when necessary. AI and public views receive redacted content. Test access to raw messages, attachments if any, traces and exports as well as case endpoints.
- Mock dispatch is an internal adapter with persisted PENDING/SENT/COMPLETED/FAILED states and a completion receipt. Routing, resolution and escalation each create a distinct idempotent action. No real placeholder network calls. Persist notification outbox entries in the same transaction as lifecycle events; mock delivery updates status independently. Closure requires durable notification enqueue AND the resolution confirmation or human closure specified above, not a false claim of external delivery. Recovery scans pending actions; use leases and unique keys to prevent duplicate side effects. Policy check and state update occur in one transaction against current policy/version. On policy change, block stale automation and re-review.
- Add GET /notifications and POST /notifications/:id/read (owner only); POST /sla-alerts/:id/acknowledge (authorized officer/admin); POST /grievances/:id/close (authorized human, expected version, reason); GET /runs (authorized list). Assignment request includes validated assignee or default selection. Feedback accepts current resolution version for RESOLVED/CLOSED. Confirm on eligible routine RESOLVED may deterministically close; confirm on sensitive cases records feedback only until authorized human closure. Dispute atomically reopens and queues review. Human rejection of an AI recommendation is never grievance rejection.
- Confidence is not calibrated: high model confidence alone cannot authorize resolution or closure. Require complete confirmed draft, known policy, verified mock completion and no conflicting evidence or uncertainty. Unknowns fail closed for automation, not for citizen submission. Historical and live duplicate candidates remain distinct; historical cases are not silently converted to live grievances. Incident confirmation is human-controlled. Recurrence counts distinct incidents; no inferred affected population from duplicate count alone.
- Initial thresholds (0.80 similarity/confidence, 7/90 day windows, 75% elapsed, 5-minute scan, minimum 5 historical comparisons) are configurable hypotheses; evaluate on unseen synthetic fixtures and record changes. Use exact search initially. Do not claim calibrated probabilities or real-world performance.
- T01 must verify actual model IDs, dimensions, quotas, speech browser support, deployment worker behavior and public redacted traces. Exact dependency versions and hosts remain pending. If speech browser support fails, choose a verified provider before marking R01 complete. No silent replacement of real integration with fixtures.


## Observed organizer CSV schema (source pack)

- `department_directory.csv`: 20 rows; columns: `department_id`, `department_name`, `service_scope`, `jurisdiction_type`, `jurisdiction_mapping`, `contact_email_demo`, `contact_channel`, `mock_webhook_id`, `is_real_contact`, `notes`.

- `grievance_category_master.csv`: 30 rows; columns: `category_id`, `category`, `subcategory`, `responsible_department_id`, `responsible_department`, `default_assignee`, `sla_days`, `sensitive`, `identity_hiding`, `default_priority`, `auto_resolution_allowed`, `policy_note`.

- `mock_grievance_history.csv`: 800 rows; columns: `grievance_id`, `complaint_text`, `category_id`, `category`, `subcategory`, `department_id`, `broad_location_taluka`, `broad_location_locality`, `submission_date`, `resolution_date`, `status`, `resolution_text`, `citizen_feedback`, `priority`, `sla_days`, `sensitive`, `identity_hiding`, `resolution_actor`, `ai_auto_closed`, `data_origin`.

## v1.1 contract freeze and module boundaries
T02 publishes versioned executable Zod schemas in packages/contracts/src/{common,auth,intake,grievances,policy,evidence,dispatch,incidents,sla,notifications,runs,analytics}.ts (or equivalent approved names), test fixtures generated from contracts, explicit route→schema maps and exports. Freeze relevant contract before any producer/consumer parallel work. No independent duplicated DTOs, enums or URL definitions. Use one typed browser API client. Contract PR owns changes; compatibility tests cover consumers and expected errors. Domain service interfaces may be internal to API; only lead-approved cross-module exports may be used. T03 owns SQL migrations and schema version, T04 role model; process adapters wrap provider SDKs. Data/auth/policy cannot depend on UI or model outputs for authority.

Dedicated module ownership:
- Sachin: apps/api/src/ai/{intake,workflow,providers,tracing}, orchestrator, tool adapter layer; root config and packages/contracts.
- M2: apps/api/src/modules/{data,auth,history,sla}, supabase/migrations and scripts/import/index; DB repository adapters and deployment configuration assigned by lead.
- M3: apps/api/src/modules/{grievances,policy,dispatch,reviews,incidents,notifications}, domain state/transactions and tests; no provider SDK in policy domain.
- M4: apps/web, localized strings, component library, typed client integration, browser tests. API handlers live with their module owner.
These paths are proposed canonical boundaries; T02 records exact paths and exports before parallel implementation. No duplicate grievance mutation service; orchestration calls the domain service.

### Asynchronous processing and multi-agent roles
Intake, evidence/retrieval, decision proposal, policy gate, execution and monitoring are explicit bounded workflow roles with typed handoffs and separate spans; an independent LLM call is only used where it improves reasoning over deterministic code. Actual model-selected allowlisted tool calls must go through the same domain services. Policy and authorization are never delegated to a model. The POST confirm transaction creates a submitted case + unique run job + audit/notification event and returns 202 with case and run references. GET run/events exposes state and polling cadence. The worker claims pending jobs using short DB lease/row-lock transactions, heartbeats/expiry and safe reclaim; never keep DB transaction open during LLM/embedding/network calls. Use transactional outbox for dispatch/notifications, durable receipts and unique operation key; retry only transient errors. Enforce per-user, provider and global concurrency limits; return 429/Retry-After or safe review when capacity is constrained. Report actual queue age and error status. Do not call every LLM role an autonomous agent if implemented deterministically; trace genuine handoffs.
Worker and scheduler entrypoints share API module code. For hackathon, run API + single worker in one persistent process if T01 verifies restart recovery and polling; use a separate process or externally scheduled authenticated bounded scan only if verified. Stateless API and DB-backed leases allow future multi-instance scaling. No cron in a request-scoped function and no background timer assumed to run on sleeping free service. Local demonstration runs same code and uses actual AI/provider in the required scenarios. Use a fake provider ONLY in explicitly labeled tests.

### Reliability, security, capacity
Add DB pool cap per instance (calculate from actual DB plan and reserved admin capacity); cursor-based list queries, bounded query/page limits, indexes based on EXPLAIN, batch/checkpoint embeddings and avoid N+1. Stream only if warranted; polling backs off while backgrounded and stops when terminal. Use stable request IDs, structured error codes/localized UI mapping, abort/timeout provider requests, bounded audio/file size if server uploads, origin allowlist, explicit rate limits per identity/IP plus global model quota, and no cross-env credentials. Health endpoints distinguish process liveness, DB readiness and dependency degradation without leaking secrets. Public observability only for explicitly reviewed synthetic traces; allowlist span metadata, disable raw auto-capture of prompts/transcripts when needed. Role/ownership predicates on all requests, including lists, audit, analytics, run traces and identities. No production admin role self-registration. Verify role assignment with seeded private dev accounts. Store only minimum identity; protect protected identity by specific reviewer permission. Return sanitized errors to users; keep redacted diagnostics with correlation ID.
See quality-gates.md for N11–N18 targets. Hosted quota, cost and regional availability stay unverified until T01; measure load isolated from real provider. No promises of resilience or capacity beyond actual tests.

### Decision log
| Decision | State | Rationale / gate |
|---|---|---|
| D-ARCH-01 TypeScript modular monolith + PostgreSQL/pgvector | Proposed | Existing team skills, consistent schema and deployment; T01/T02 lock versions |
| D-ARCH-02 Explicit typed workflow + bounded tools; Gemini candidate | Proposed | Strong observability and predictable mutations; T01 verifies real structured outputs/tools |
| D-ARCH-03 Routine automatic resolution distinct from closure | Binding | Source category policy_note requires human/customer confirmation; preserve safety |
| D-ARCH-04 Vercel frontend + persistent Node host (Render paid candidate) + Supabase + Langfuse | Proposed | Deployment/worker recovery, public traces, quota and price must be proven; lead approves budget |
| D-ARCH-05 Exact vector search, then measure | Proposed | 800 source rows; avoid premature optimization |
| D-ARCH-06 Shared contracts and owner-controlled migrations | Binding | Parallel coding agents must use single truth |
| D-ARCH-07 Separate dev/staging/test and private source handling | Binding | Prevent destructive testing and accidental source/secret publication |
| D-ARCH-08 Pre-event work eligibility | BLOCKED | Organizer confirmation required before competition-specific coding/reuse; practice isolated |

Record any new accepted decision with date, owner, alternatives, evidence, affected contract/tests and rollback plan. Never silently change stack or planned scope.
