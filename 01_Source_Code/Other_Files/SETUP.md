# Nivaran OS local setup

Run these commands from `01_Source_Code/Other_Files` with Node.js 24.18.x and npm 11.x. On Windows PowerShell use `npm.cmd`; in Command Prompt, `npm` works directly.

```powershell
npm.cmd ci
npm.cmd run dev
```

`npm ci` installs the contracts, backend, frontend, and shared development tools using the package-local lockfiles. The packages stay in their required sibling folders, and contracts are resolved through the local `packages/contracts` package in this directory.

`npm run dev` builds contracts, then starts the API on `127.0.0.1:3000` and Vite on `http://localhost:5173`. Development starts without a database or production credentials; database-backed routes remain unavailable until a valid local `.env` is configured in this directory.

Additional checks from this directory:

```powershell
npm.cmd run build
npm.cmd run typecheck
npm.cmd run lint
```

To verify development startup with isolated ports and no production database or credentials, use:

```powershell
$env:NODE_ENV = 'development'
$env:PORT = '3317'
$env:WEB_ORIGIN = 'http://127.0.0.1:5174'
$env:DATABASE_URL = ''
$env:DATABASE_CA_FILE = ''
$env:SUPABASE_URL = ''
$env:SUPABASE_ANON_KEY = ''
$env:GEMINI_API_KEY = ''
$env:LANGFUSE_PUBLIC_KEY = ''
$env:LANGFUSE_SECRET_KEY = ''
$env:AUTH_RECOVERY_EMAIL = ''
$env:VITE_PUBLIC_TRACE_URL = ''
npm.cmd run dev
```

Open `http://localhost:5174`. The API health endpoint is `http://127.0.0.1:3317/api/v1/health` and reports `live` when running without a database.
## Production deployment

Use Node.js 24.18.0 or newer within 24.x and npm 11.x. Both services build from the four source folders directly. No reconstruction step is required.

| Setting | Vercel | Render web service |
| --- | --- | --- |
| Root directory | `01_Source_Code/Other_Files` | `01_Source_Code` |
| Install command | `npm ci` | Included in build |
| Build command | `npm run build` | `cd Other_Files && npm ci && npm run build` |
| Output directory | `dist` | N/A |
| Start command | N/A | `cd Other_Files && npm start` |

In Vercel, select Node.js 24.x and enable **Include source files outside of the Root Directory in the Build Step** so npm can access Backend and Frontend. The build replaces `Other_Files/dist` with the contents of `Frontend/dist`. The API rewrite targets `https://nivaran-os-api.onrender.com`. Client routes fall back to `/index.html`.

In Render, set `NODE_VERSION=24.18.0`, `NODE_ENV=production` and `WEB_ORIGIN` to the HTTPS site origin without a trailing slash. Use Render's assigned `PORT`. Configure `DATABASE_URL`, `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `GEMINI_API_KEY`, `LANGFUSE_PUBLIC_KEY` and `LANGFUSE_SECRET_KEY` as service environment variables. Set `DATABASE_CA_FILE` if the database needs a custom CA. The API reads production configuration from the environment.

Install, build and startup do not migrate or seed the database. Provision the schema separately. Startup runs the workflow and SLA workers. The health endpoint `/api/v1/health` checks database connectivity in production.
