# Nivaran OS | Environment configuration

**GPK-NexGen · HackFusion 4.0**  
Use separate development, test and production settings. Never copy a production credential file into a submission.

## Prepare the local configuration

From the repository root, run the following commands in Git Bash.

```bash
cd 01_Source_Code/Other_Files
git check-ignore -v .env
```

Confirm an ignore rule covers `.env` before adding credentials. If no rule appears, keep secrets outside the repository and supply them through the process environment. When the file is ignored, create a local copy without overwriting existing settings.

```bash
cp -n .env.example .env
```

Edit the local copy in a text editor. Use the supplied template for model identifiers and other defaults. Replace placeholders with values for the development project. If the API reports missing variables, check its environment loader and supply the same variables through the launching process. Restart the API after changes.

## Local defaults

```dotenv
NODE_ENV=development
PORT=3000
WEB_ORIGIN=http://localhost:5173
EMAIL_MODE=simulated
TRACE_EXPORT=false
EMBEDDING_DIMENSIONS=768
```

## Variable reference

| Variable | Purpose and value |
|---|---|
| `NODE_ENV` | Use `development` locally and `production` on the deployed API. |
| `PORT` | Local API port, normally 3000. On Render, use the port supplied by the service. |
| `WEB_ORIGIN` | Exact frontend origin, including the scheme and any nonstandard port. Use the deployed HTTPS origin in production. |
| `DATABASE_URL` | Server-side connection string for the selected PostgreSQL database. Verify the host and database name before starting workers. |
| `DATABASE_CA_FILE` | Path to the trusted database CA certificate when required by the provider. The API process must be able to read it. Keep TLS verification enabled. |
| `DATABASE_POOL_MAX` | Maximum database connections per API process. Start with the template value and respect the provider limit. |
| `SUPABASE_URL` | Project URL for the selected authentication environment. |
| `SUPABASE_ANON_KEY` | Anon key from that same project. Never substitute a service-role key. |
| `AUTH_RECOVERY_EMAIL` | Controlled test mailbox for authentication recovery settings. |
| `GEMINI_API_KEY` | Server-side key for live Gemini requests. Use only synthetic reports during evaluation. |
| `GEMINI_MODEL` | Model identifier supported by the configured Gemini account. |
| `EMBEDDING_MODEL` | Embedding model used for indexing and retrieval. Use the same model for both. |
| `EMBEDDING_DIMENSIONS` | Match the vector column and index. The reported configuration uses 768. |
| `TRACE_EXPORT` | Set to `false` unless exporting traces to an authorized project. |
| `LANGFUSE_BASE_URL` | Langfuse endpoint for the selected region or self-hosted instance. |
| `LANGFUSE_PUBLIC_KEY` | Public key for the configured tracing project. |
| `LANGFUSE_SECRET_KEY` | Server-side secret for the same tracing project. |
| `EMAIL_MODE` | Use `simulated` for demonstrations. Select `resend` only for authorized live delivery. |
| `EMAIL_FROM` | Sender address authorized by the delivery provider. |
| `RESEND_API_KEY` | Server-side key for live Resend delivery. |

## Database and test isolation

The import utility uses `T03_DATABASE_URL`. Database tests use `T03_TEST_DATABASE_URL`. Configure each separately and verify its destination. Leave the test variable unset when running only offline checks. A skipped test provides no evidence that a database workflow works.

## Hosting

On Render, set `NODE_VERSION=24.18.0` and `NODE_ENV=production`. Store backend credentials in the service environment. If a certificate is needed, use its deployed path instead of a Windows path.

On Vercel, select Node.js 24.x and verify the build log reports a compatible minor version and npm 11.x. Keep database credentials, Gemini keys, mail secrets and tracing secrets out of browser variables. Check that the deployed web origin matches the API configuration and Supabase redirect settings.
