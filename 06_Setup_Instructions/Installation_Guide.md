# Nivaran OS | Installation guide

**GPK-NexGen · HackFusion 4.0**  
Reference revision `dcff5c8` · Windows Git Bash or Linux Bash

The application runs directly from `01_Source_Code/Other_Files`. Keep the four source directories together. This revision needs no separate reconstructed workspace.

## 1. Open the project

For a fresh checkout, run the following commands from a directory where you want to keep the project. A private repository requires GitHub access.

```bash
git clone --branch main https://github.com/jadhav-sachin/GPK-NexGen.git
cd GPK-NexGen
```

For an existing checkout, open a terminal at the repository root. On the original Windows workstation, use `cd /c/GPK-NexGen`. Check the revision and move to the directory that contains the installation scripts.

```bash
git log -1 --oneline
cd 01_Source_Code/Other_Files
node --version
npm --version
```

Use Node.js 24.18.0 or a later 24.x release and npm 11.x. See [Requirements.txt](Requirements.txt) for the full list.

## 2. Install and build

```bash
npm ci --include=dev
npm run build
```

The installation script installs the shared contracts, API and web dependencies. The build compiles TypeScript and copies the web application to `Other_Files/dist`. Check for the entry page with `test -f dist/index.html && echo "Frontend build found"`.

## 3. Configure a development environment

Follow [Environment_Configuration.md](Environment_Configuration.md) before starting the API. Use an isolated database and development accounts. The backend runs workers that can update grievances and send notifications.

For an existing, compatible development database, skip initialization. For a new database, use an isolated PostgreSQL 17 instance with pgvector and the project's required Supabase Auth integration. Review the SQL files under `../Database/migrations` in filename order. Apply the migrations using the database administrator's approved process and load only the synthetic demonstration data. The production start command does not migrate or seed the database. Confirm the schema is ready before continuing.

## 4. Start the application

From `01_Source_Code/Other_Files`, run the following command and keep the terminal open.

```bash
npm run dev
```

Open [the citizen portal](http://localhost:5173). In a second terminal, check the API.

```bash
curl -i http://localhost:3000/api/v1/health
```

Look for HTTP 200. A 503 indicates the service is not ready. Check the API logs, database connectivity and CA certificate before testing sign-in. Stop the development servers with Ctrl+C.

## 5. Verify a complete user journey

1. Sign in with a test citizen account and complete the profile if prompted.
2. Report a pothole on Station Road in Nanded. Review the draft and confirm it once.
3. Open **My Grievances** and record the reference number.
4. Check the authorized officer queue or human review queue, depending on policy.
5. Confirm that the citizen timeline shows the same reference after an authorized update.

Department dispatch uses simulated actions. The demonstration does not contact government offices.

## 6. Run the checks

Run each command separately from `Other_Files` and keep the output with the tested commit ID.

```bash
npm run typecheck
npm run lint
npm test
```

Use a disposable test database for database tests. To run browser tests, first review the Playwright configuration and confirm that its API and account settings point to test services.

```bash
npx --no-install playwright install chromium
npm run test:e2e
```

A successful build alone does not establish that the browser, database or provider tests passed.

## 7. Optional deployment

Deploy only a reviewed commit. Check the database schema and recovery plan first. Updating a connected service can trigger a build immediately.

| Setting | Render API | Vercel web app |
|---|---|---|
| Branch | main | main |
| Root directory | 01_Source_Code | 01_Source_Code/Other_Files |
| Runtime or preset | Node | Other |
| Installation | Included in build | `npm ci --include=dev` |
| Build | `cd Other_Files && npm ci --include=dev && npm run build` | `npm run build` |
| Start | `cd Other_Files && npm start` | Static output |
| Health path or output | `/api/v1/health` | `dist` |

Enable **Include files outside the root directory in the Build Step** in Vercel so the build can read the sibling applications. Confirm that the API rewrite in `vercel.json` targets the intended Render service and that the SPA fallback serves `index.html`. Verify the API health endpoint first, then verify the same path through the web domain.

## Troubleshooting

| Symptom | Check |
|---|---|
| Missing package.json or workspace | Run `pwd`. The path should end in `01_Source_Code/Other_Files`. Confirm `packages/contracts/package.json` exists there. |
| Engine version error | Check both Node and npm versions in the current terminal. |
| Build cannot find TypeScript or Vite | Install development dependencies during the build and inspect the nested install logs. |
| Login fails | Check the Supabase project, allowed redirect URLs, web origin and API health. |
| A direct page refresh returns 404 | Check the Vercel SPA rewrite and the published output directory. |
