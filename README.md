# Agentic Civic Intelligence & Grievance Redressal

Nivaran OS complete competition product — engineering baseline; product name is finalized as Nivaran OS. Inclusive multilingual grievance intake, policy-governed agentic actions, historical evidence, incident fusion, SLA early warning and officer operations. All supplied records and department actions are synthetic; no real government integration.

## Status
Specification v1.2 implementation baseline (feasibility pending); application not implemented yet. Stack and external dependencies pending T01 feasibility checks. Sachin reports AI tools are unrestricted and the complete website is expected before the event; proceed with pre-event development. Verify any later organizer add-ons and public source redistribution rules separately. No implementation or test result is claimed.

## Repository guide
- [Requirements](docs/requirements.md): official scope, two tiers, acceptance criteria.
- [Architecture](docs/architecture.md): technical design, data, APIs, AI and safety.
- [UI/UX](docs/ui-ux.md): screens and interactions.
- [Implementation](docs/implementation.md): task dependencies, tests and verified progress.
- [AGENTS.md](AGENTS.md): portable contributor/coding-agent instructions.
- [Execution playbook](docs/execution-playbook.md): exact agent prompts and branching/merge procedure.
- [Lead runbook](docs/lead-runbook.md): human action checklist, accounts, checkpoints and time plan.
- [Quality gates](docs/quality-gates.md): requirement-to-evidence matrix, test and release protocol.
- [Source audit](docs/source-audit.md): verified headers/checksums, requirement crosswalk, policy correction and gaps.

For an existing repository, compare and copy only the ten Markdown specs from this archive; keep source files, code, Git history and any verified progress. Use docs branch/PR if integration exists. Place original organizer MHT, PDF and HTML in docs/sources/ and three original CSVs in data/source/. Use the canonical names in docs/source-audit.md, even if downloaded copies have suffixes; preserve bytes. This archive contains specifications only, not the original organizer files. Verify redistribution permissions before public repository publication.

## Planned setup (commands not yet implemented)
Node.js 24 LTS candidate and npm; Supabase project, Gemini API access, Langfuse project, Vercel frontend and persistent API host candidate. See lead-runbook; exact versions/hosts pending feasibility. After T02, copy .env.example to local .env, fill credentials privately, run npm ci, apply migrations and seed synthetic data using documented scripts. Planned root commands: npm run dev, npm run lint, npm run typecheck, npm test, npm run build. Exact commands and deployment instructions must be verified and updated by implementing tasks. Never commit .env or service credentials.

## API and demo
Proposed API contracts in architecture.md; update README with working examples after implementation. Demo: routine permitted mock resolution followed by explicit resolution confirmation or authorized human closure, sensitive human review, duplicate or SLA alert, citizen tracking/dispute and public redacted trace. Record 2–5 minute video. No invented results. Deployment URL, trace URL and video link pending.

## Dataset integration
Use all three original CSVs as development reference data; actual judging uses unseen scenarios, and any authorized replacement pack is validated before activation. Import with preserved IDs, schema validation, checksums and referential integrity; historical text is the embedding corpus, category master is policy authority, directory is mock routing authority. Supplied pack is synthetic and not judging ground truth. No real department/directory notifications or government actions; verified authentication emails may use approved synthetic test accounts only. See requirements and architecture for acceptance conditions. The specification archive does not contain credentials or application code; setup commands above remain planned until verified.

