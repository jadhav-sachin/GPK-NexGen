# Nivaran OS feasibility evidence

Collected on 26–27 December 2026 using disposable probes against the documentation baseline. Branch `feat/TO1`, HEAD and local `integration` at `64e0924417f5999f1604b62cd264d7552c26ee74`. [Implementation](../implementation.md) owns status and [architecture](../architecture.md) owns decisions. No application was built or deployed.

- [T01a — Gemini and Langfuse](T01a.md)
- [T01b — Supabase, pooling and hosting](T01b.md)
- [T01c — browser speech](T01c.md)
- [T01d — policy fixtures and negative scenarios](T01d-fixtures.md)

## B00 baseline audit

The checkout contains AGENTS.md, README.md, the eight baseline specifications and operational guides in docs, three organizer reference files and three CSVs. No application modules, root package manifest, lockfile or migration history existed at this SHA. Node v24.18.0 and npm 11.16.0 were available. The initial tree was clean. `git check-ignore .env` matched and `git ls-files -- .env .env.*` returned no entries. Keep credentials local and review redistribution permission separately.

All six HEAD blobs matched the SHA-256 [source manifest](../source-audit.md). Windows checked out the CSVs and HTML with CRLF. Raw disk hashes differed for those four files, and LF normalization in memory reproduced the manifest. The MHT and PDF matched byte-for-byte. Do not rewrite inputs or silently normalize incoming replacement packs.

| Source | Rows | Unique primary IDs | Header matches architecture |
|---|---:|---:|---|
| Category master | 30 | 30 | Yes |
| History | 800 | 800 | Yes |
| Directory | 20 | 20 | Yes |

Zero orphaned category or department references and zero department mismatches between history and master. All 20 directory contacts are marked synthetic. No contact requests were sent. The checks cover this source pack only.

## Verification record

- Ran `git status --short --branch`, `git rev-parse HEAD integration`, `git ls-files --eol data/source docs/sources` and `Get-FileHash data/source/*.csv -Algorithm SHA256`. Compared Git blobs with Node SHA-256. PowerShell `Import-Csv -Encoding UTF8` checked headers, IDs, joins and policy groups.
- T01a used PowerShell REST requests and Node fetch. T01b used inline Node probes with the existing test configuration. T01c used an isolated loopback page in Chrome. Only sanitized outcomes and hand-authored fixtures are retained here.
- Root npm lint, typecheck, test and build were unavailable. No load test, application security acceptance, paid activation or hosted deployment was performed. T02 must pin and test actual application dependencies.

The previous instructions conflicted on whether hosting was required before foundation. The requested deployment deferral is tracked as DEPLOY in [quality gates](../quality-gates.md). Independent review, project quota confirmation and host approval remain visible in the ledger.
