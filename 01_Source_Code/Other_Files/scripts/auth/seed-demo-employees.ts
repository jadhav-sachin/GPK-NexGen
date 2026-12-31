import { randomBytes } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { createClient } from '@supabase/supabase-js'
import type { OperationalLevel } from '@nivaran/contracts'
import { loadSettings } from '../../../Backend/src/config/env.js'
import { createPgProfileRepository } from '../../../Backend/src/modules/auth/repository.js'
import { sourceClient } from '../import/database.js'

type DemoEmployeeSpec = {
  readonly displayName: string
  readonly email: string
  readonly departmentId: string
  readonly operationalLevel: OperationalLevel
}

type StoredCredentialEntry = {
  readonly userId: string
  readonly displayName: string
  readonly email: string
  readonly password: string
  readonly departmentId: string
  readonly operationalLevel: OperationalLevel
  readonly createdAt: string
}

const DEMO_ROSTER: readonly DemoEmployeeSpec[] = [
  { displayName: 'Rajesh Patil', email: 'pwd.officer@example.com', departmentId: 'D001', operationalLevel: 'DUTY_OFFICER' },
  { displayName: 'Amit Deshmukh', email: 'pwd.supervisor@example.com', departmentId: 'D001', operationalLevel: 'SUPERVISOR' },
  { displayName: 'Sanjay Kulkarni', email: 'pwd.senior@example.com', departmentId: 'D001', operationalLevel: 'SENIOR_OFFICER' },
  { displayName: 'Priya Jadhav', email: 'water.officer@example.com', departmentId: 'D002', operationalLevel: 'DUTY_OFFICER' },
  { displayName: 'Neha Shinde', email: 'sanitation.officer@example.com', departmentId: 'D003', operationalLevel: 'DUTY_OFFICER' },
  { displayName: 'Rahul Pawar', email: 'electricity.officer@example.com', departmentId: 'D005', operationalLevel: 'DUTY_OFFICER' },
]

const CREDENTIALS_PATH = resolve(process.cwd(), '.local/demo-employees.credentials.json')
const SEED_SOURCE = 'demo_employee_seed'

function generateStrongPassword(): string {
  return `Nv!${randomBytes(18).toString('base64url')}9aZ`
}

async function loadExistingCredentials(path: string): Promise<Map<string, StoredCredentialEntry>> {
  try {
    const raw = await readFile(path, 'utf8')
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return new Map()
    const map = new Map<string, StoredCredentialEntry>()
    for (const item of parsed) {
      if (item && typeof item === 'object' && typeof (item as { email?: unknown }).email === 'string') {
        const entry = item as StoredCredentialEntry
        map.set(entry.email.toLowerCase(), entry)
      }
    }
    return map
  } catch {
    return new Map()
  }
}

async function saveCredentials(path: string, entries: readonly StoredCredentialEntry[]): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, JSON.stringify(entries, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 })
}

async function listAuthUsersByEmail(
  adminClient: ReturnType<typeof createClient>,
  targetEmails: ReadonlySet<string>,
): Promise<Map<string, { id: string; email: string; userMetadata: Record<string, unknown> }>> {
  const found = new Map<string, { id: string; email: string; userMetadata: Record<string, unknown> }>()
  let page = 1
  const perPage = 200

  while (true) {
    const { data, error } = await adminClient.auth.admin.listUsers({ page, perPage })
    if (error) {
      throw new Error(`Supabase Auth listUsers failed (${error.status ?? 'unknown'})`)
    }
    const users = data?.users ?? []
    for (const user of users) {
      const email = user.email?.toLowerCase()
      if (email && targetEmails.has(email)) {
        found.set(email, {
          id: user.id,
          email,
          userMetadata: (user.user_metadata ?? {}) as Record<string, unknown>,
        })
      }
    }
    if (users.length < perPage || found.size === targetEmails.size) break
    page += 1
  }
  return found
}

async function main() {
  const dryRun = process.argv.includes('--dry-run')
  const settings = loadSettings()

  if (settings.NODE_ENV === 'production') {
    throw new Error('Refusing to run demo employee provisioning in production.')
  }

  const dbUrl = process.env.T04_DATABASE_URL ?? settings.DATABASE_URL
  if (!dbUrl) {
    throw new Error('DATABASE_URL (or T04_DATABASE_URL) is required.')
  }
  if (!settings.SUPABASE_URL) {
    throw new Error('SUPABASE_URL is required.')
  }

  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim()
  if (!dryRun && !serviceRoleKey) {
    throw new Error('SUPABASE_SERVICE_ROLE_KEY is required in Other_Files/.env to create demo Auth users.')
  }

  const db = sourceClient(dbUrl)
  await db.connect()

  try {
    // 1. Validate department existence against active policy or source directory
    const requiredDepts = [...new Set(DEMO_ROSTER.map(r => r.departmentId))]
    const deptCheck = await db.query<{ department_id: string }>(
      `SELECT department_id FROM nivaran_source.departments WHERE department_id = ANY($1)
       UNION
       SELECT d.department_id
       FROM public.policy_version_departments d
       JOIN public.policy_versions v ON v.version_hash = d.version_hash
       WHERE v.is_active = true AND d.department_id = ANY($1)`,
      [requiredDepts],
    )
    const validDepts = new Set(deptCheck.rows.map(r => r.department_id))
    const missingDepts = requiredDepts.filter(d => !validDepts.has(d))
    if (missingDepts.length > 0) {
      throw new Error(`Missing required departments in active directory: ${missingDepts.join(', ')}`)
    }

    const adminClient = serviceRoleKey
      ? createClient(settings.SUPABASE_URL, serviceRoleKey, {
          auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
        })
      : null

    const rosterEmails = new Set(DEMO_ROSTER.map(r => r.email.toLowerCase()))
    const existingAuthUsers = adminClient
      ? await listAuthUsersByEmail(adminClient, rosterEmails)
      : new Map<string, { id: string; email: string; userMetadata: Record<string, unknown> }>()

    const existingCreds = await loadExistingCredentials(CREDENTIALS_PATH)
    const profiles = createPgProfileRepository(db)

    const results: Array<{
      email: string
      departmentId: string
      operationalLevel: OperationalLevel
      action: string
      userId: string | null
    }> = []
    const credentialOutput: StoredCredentialEntry[] = []

    for (const spec of DEMO_ROSTER) {
      const emailKey = spec.email.toLowerCase()
      const existingAuth = existingAuthUsers.get(emailKey)

      if (existingAuth) {
        // Verify existing profile role before reusing: never overwrite citizens or admins.
        const profRow = await db.query<{ role: string; active: boolean }>(
          'SELECT role, active FROM public.profiles WHERE user_id = $1',
          [existingAuth.id],
        )
        const existingRole = profRow.rows[0]?.role
        if (existingRole === 'citizen' || existingRole === 'admin') {
          throw new Error(`Refusing to overwrite existing ${existingRole} profile for ${spec.email}`)
        }
        if (
          existingRole === undefined &&
          existingAuth.userMetadata.synthetic_demo !== true
        ) {
          throw new Error(`Existing Auth user ${spec.email} is not marked as approved synthetic demo account`)
        }

        if (dryRun) {
          results.push({
            email: spec.email,
            departmentId: spec.departmentId,
            operationalLevel: spec.operationalLevel,
            action: existingRole === 'officer' ? 'would-reuse-and-sync-profile' : 'would-seed-profile-for-existing-auth',
            userId: existingAuth.id,
          })
          continue
        }

        await profiles.seedStaff(
          {
            userId: existingAuth.id,
            role: 'officer',
            departmentId: spec.departmentId,
            operationalLevel: spec.operationalLevel,
            displayName: spec.displayName,
            canReviewUnassigned: false,
            canAccessProtectedIdentity: false,
            preferredLanguage: 'en',
          },
          SEED_SOURCE,
        )

        const prevCred = existingCreds.get(emailKey)
        if (prevCred) {
          credentialOutput.push({
            ...prevCred,
            userId: existingAuth.id,
            displayName: spec.displayName,
            departmentId: spec.departmentId,
            operationalLevel: spec.operationalLevel,
          })
        }
        results.push({
          email: spec.email,
          departmentId: spec.departmentId,
          operationalLevel: spec.operationalLevel,
          action: 'reused-existing-and-synced-profile',
          userId: existingAuth.id,
        })
        continue
      }

      if (dryRun) {
        results.push({
          email: spec.email,
          departmentId: spec.departmentId,
          operationalLevel: spec.operationalLevel,
          action: 'would-create-auth-and-profile',
          userId: null,
        })
        continue
      }

      const password = generateStrongPassword()
      const { data, error } = await adminClient!.auth.admin.createUser({
        email: spec.email,
        password,
        email_confirm: true,
        user_metadata: {
          display_name: spec.displayName,
          synthetic_demo: true,
        },
      })
      if (error || !data.user) {
        throw new Error(`Failed to create Auth user for ${spec.email} (${error?.status ?? 'unknown'})`)
      }

      await profiles.seedStaff(
        {
          userId: data.user.id,
          role: 'officer',
          departmentId: spec.departmentId,
          operationalLevel: spec.operationalLevel,
          displayName: spec.displayName,
          canReviewUnassigned: false,
          canAccessProtectedIdentity: false,
          preferredLanguage: 'en',
        },
        SEED_SOURCE,
      )

      credentialOutput.push({
        userId: data.user.id,
        displayName: spec.displayName,
        email: spec.email,
        password,
        departmentId: spec.departmentId,
        operationalLevel: spec.operationalLevel,
        createdAt: new Date().toISOString(),
      })

      results.push({
        email: spec.email,
        departmentId: spec.departmentId,
        operationalLevel: spec.operationalLevel,
        action: 'created-auth-and-profile',
        userId: data.user.id,
      })
    }

    if (!dryRun && credentialOutput.length > 0) {
      await saveCredentials(CREDENTIALS_PATH, credentialOutput)
    }

    const summaryCounts = await db.query<{ role: string; count: number }>(
      `SELECT role, count(*)::int AS count FROM public.profiles GROUP BY role ORDER BY role`,
    )

    console.info(
      JSON.stringify(
        {
          dryRun,
          serviceRoleConfigured: Boolean(serviceRoleKey),
          credentialsFile: '.local/demo-employees.credentials.json',
          roster: results,
          profileCountsByRole: summaryCounts.rows,
        },
        null,
        2,
      ),
    )
  } finally {
    await db.end()
  }
}

main().catch(error => {
  console.error(error instanceof Error ? error.message : 'Demo employee provisioning failed')
  process.exitCode = 1
})
