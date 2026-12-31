import { z } from 'zod'
import { id as uuidSchema, language, operationalLevel, sourceId } from '@nivaran/contracts'
import { createPgProfileRepository } from '../../../Backend/src/modules/auth/repository.js'
import { sourceClient } from '../import/database.js'

const staffEntry = z.discriminatedUnion('role', [
  z.strictObject({
    userId: uuidSchema,
    role: z.literal('officer'),
    departmentId: sourceId,
    operationalLevel: operationalLevel.default('DUTY_OFFICER'),
    displayName: z.string().trim().min(1).max(120).nullable().optional(),
    canReviewUnassigned: z.boolean().default(false),
    canAccessProtectedIdentity: z.boolean().default(false),
    preferredLanguage: language.default('en'),
  }),
  z.strictObject({
    userId: uuidSchema,
    role: z.literal('admin'),
    departmentId: sourceId.nullable().default(null),
    operationalLevel: operationalLevel.default('SENIOR_OFFICER'),
    displayName: z.string().trim().min(1).max(120).nullable().optional(),
    canReviewUnassigned: z.boolean().default(true),
    canAccessProtectedIdentity: z.boolean().default(false),
    preferredLanguage: language.default('en'),
  }),
])

const seedSchema = z.array(staffEntry).min(1).max(50)

async function main() {
  const raw = process.env.STAFF_SEED_JSON
  if (!raw) throw new Error('Supply STAFF_SEED_JSON with approved synthetic staff profiles.')
  const parsed = seedSchema.safeParse(JSON.parse(raw))
  if (!parsed.success) throw new Error('Invalid STAFF_SEED_JSON payload.')

  const db = sourceClient(process.env.T04_DATABASE_URL ?? process.env.DATABASE_URL)
  await db.connect()
  try {
    await db.query('BEGIN')
    const profiles = createPgProfileRepository(db)
    for (const entry of parsed.data) {
      await profiles.seedStaff(entry, 'approved_seed')
    }
    await db.query('COMMIT')
    console.info(`Seeded ${parsed.data.length} trusted staff profile(s).`)
  } catch (error) {
    await db.query('ROLLBACK')
    throw error
  } finally {
    await db.end()
  }
}

main().catch(error => {
  console.error(error instanceof Error ? error.message : 'Staff seed failed')
  process.exitCode = 1
})
