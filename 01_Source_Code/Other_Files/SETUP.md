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