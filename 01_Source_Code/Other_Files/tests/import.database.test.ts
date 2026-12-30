import { randomUUID } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Client } from 'pg'
import { describe, expect, it } from 'vitest'
import { importPack } from '../../Backend/src/modules/data/import.js'
import { csvRecords } from '../../Backend/src/modules/data/csv.js'
import { readPack } from '../../Backend/src/modules/data/pack.js'
import { migrateSources, sourceClient } from '../scripts/import/database.js'
import { filenames, suppliedDirectory, writeTestPack } from './import-fixtures.js'

const maintenanceUrl = process.env.T03_TEST_DATABASE_URL
const requireDbTests = process.env.CI === 'true' || process.env.T03_REQUIRE_DB_TESTS === 'true'
if (requireDbTests && !maintenanceUrl) {
  throw new Error('T03_TEST_DATABASE_URL is required in CI so T03 PostgreSQL regression tests cannot be skipped.')
}
const original = fileURLToPath(suppliedDirectory)

// Create and clean up only a database allocated by this test on the local test cluster.
async function disposableDatabase(run: (db: Client, url: string) => Promise<void>) {
  const admin = sourceClient(maintenanceUrl)
  const url = new URL(maintenanceUrl!)
  if (!['127.0.0.1', '[::1]'].includes(url.hostname)) throw new Error('Test cluster must be on loopback')
  const name = 't03_test_' + randomUUID().replaceAll('-', '')
  await admin.connect()
  try {
    await admin.query('CREATE DATABASE ' + name + ' TEMPLATE template0')
    try {
      url.pathname = '/' + name
      const db = sourceClient(url.href)
      await db.connect()
      try {
        await migrateSources(db)
        // Test-only stand-in for an already present operational record.
        await db.query("CREATE TABLE public.grievances (id text PRIMARY KEY, note text NOT NULL)")
        await db.query("INSERT INTO public.grievances VALUES ('live-sentinel', 'retain me')")
        await run(db, url.href)
        expect((await db.query('SELECT * FROM public.grievances')).rows).toEqual([{ id: 'live-sentinel', note: 'retain me' }])
      } finally {
        await db.end()
      }
    } finally {
      await admin.query('DROP DATABASE ' + name)
    }
  } finally {
    await admin.end()
  }
}

describe.skipIf(!maintenanceUrl)('T03 real PostgreSQL', () => {
  it('imports every original value and FK once across concurrent and repeat runs', async () => {
    await disposableDatabase(async (db, url) => {
      const second = sourceClient(url)
      await second.connect()
      try {
        const results = await Promise.all([importPack(db, original), importPack(second, original)])
        expect(results.map(result => result.status).sort()).toEqual(['already-imported', 'imported'])
        expect(results[0]!.version).toEqual(results[1]!.version)
      } finally {
        await second.end()
      }

      const { files, version } = await readPack(original)
      for (const file of files) {
        // Derive expected columns and values directly from the CSV, independently of the import mapping.
        const csv = await readFile(new URL(file.filename, suppliedDirectory), 'utf8')
        const [header = [], ...rows] = csvRecords(csv.replace(/^\uFEFF/, ''), file.filename)
        const expected = new Map(rows.map(row => [row[header.indexOf(file.key)], row]))
        const stored = await db.query(`SELECT to_jsonb(s) AS data FROM nivaran_source.${file.table} s`)
        expect(stored.rowCount).toBe(rows.length)
        for (const { data } of stored.rows) {
          const { policy_version: policyVersion, ...source } = data
          if (file.table === 'categories') expect(policyVersion).toBe(file.sha256)
          expect(Object.keys(source).sort()).toEqual([...header].sort())
          const record = expected.get(source[file.key])
          expect(record).toBeDefined()
          header.forEach((column, i) => {
            const raw = record![i]
            const value = source[column!]
            const expectedValue = typeof value === 'boolean' ? raw?.toLowerCase() : raw
            const storedValue = value === null ? null : String(value)
            expect(storedValue === expectedValue, `${file.filename} field ${column}`).toBe(true)
          })
        }
      }

      const count = await db.query(`SELECT count(*)::int AS history,
        count(*) FILTER (WHERE h.resolution_date IS NULL AND h.resolution_text IS NULL)::int AS unresolved
        FROM nivaran_source.historical_grievances h
        JOIN nivaran_source.categories c USING (category_id)
        JOIN nivaran_source.departments d ON d.department_id = h.department_id
        JOIN nivaran_source.departments owner ON owner.department_id = c.responsible_department_id`)
      expect(count.rows).toEqual([{ history: 800, unresolved: 304 }])
      const snapshot = () => db.query('SELECT * FROM nivaran_source.dataset_imports ORDER BY source_filename')
      const before = (await snapshot()).rows
      expect(before.map(row => [row.source_filename, row.sha256, row.import_version, row.schema_version, row.row_count, row.status]))
        .toEqual(files.map(file => [file.filename, file.sha256, version, 1, file.rows.length, 'IMPORTED']))
      expect((await db.query('SELECT DISTINCT policy_version FROM nivaran_source.categories')).rows)
        .toEqual([{ policy_version: files[1]!.sha256 }])
      expect((await importPack(db, original)).status).toBe('already-imported')
      expect((await snapshot()).rows).toEqual(before)

      await expect(db.query("UPDATE nivaran_source.historical_grievances SET category_id = 'missing-test-id'"))
        .rejects.toMatchObject({ code: '23503' })
      await expect(db.query("UPDATE nivaran_source.historical_grievances SET department_id = 'missing-test-id'"))
        .rejects.toMatchObject({ code: '23503' })
      await expect(db.query("UPDATE nivaran_source.categories SET responsible_department_id = 'missing-test-id'"))
        .rejects.toMatchObject({ code: '23503' })
    })
  }, 60000)

  it('rolls back a late DB failure and protects the active pack from invalid and valid replacements', async () => {
    await disposableDatabase(async db => {
      const dir = await mkdtemp(join(tmpdir(), 'nivaran-t03-'))
      try {
        await writeTestPack(dir)
        await db.query('ALTER TABLE nivaran_source.historical_grievances ADD CONSTRAINT test_failure CHECK (false)')
        await expect(importPack(db, dir)).rejects.toMatchObject({ code: '23514' })
        const counts = await db.query(`SELECT
          (SELECT count(*) FROM nivaran_source.dataset_imports)::int AS imports,
          (SELECT count(*) FROM nivaran_source.departments)::int AS departments,
          (SELECT count(*) FROM nivaran_source.categories)::int AS categories,
          (SELECT count(*) FROM nivaran_source.historical_grievances)::int AS history`)
        expect(counts.rows).toEqual([{ imports: 0, departments: 0, categories: 0, history: 0 }])
        await db.query('ALTER TABLE nivaran_source.historical_grievances DROP CONSTRAINT test_failure')

        const result = await importPack(db, dir)
        expect(result.sources.map(file => file.rows)).toEqual([1, 1, 1])
        const sample = () => db.query(`SELECT h.complaint_text, h.resolution_date, h.resolution_text,
          h.citizen_feedback, h.sensitive, c.identity_hiding, c.policy_note
          FROM nivaran_source.historical_grievances h JOIN nivaran_source.categories c USING (category_id)`)
        const before = (await sample()).rows
        expect(before).toEqual([{ complaint_text: ' पाणी, "चाचणी"\r\nदुसरी ओळ ', resolution_date: null,
          resolution_text: null, citizen_feedback: '', sensitive: true, identity_hiding: true, policy_note: 'Test policy note' }])
        const path = join(dir, filenames[2])
        const valid = await readFile(path, 'utf8')
        await writeFile(path, valid.replace('"test-cat"', '"missing"'))
        await expect(importPack(db, dir)).rejects.toThrow('record 2 category_id: missing referenced ID')
        await expect(importPack(db, original)).rejects.toThrow('different or incomplete pack')
        expect((await sample()).rows).toEqual(before)
        await writeFile(path, valid)
        expect((await importPack(db, dir)).status).toEqual('already-imported')
      } finally {
        await rm(dir, { recursive: true })
      }
    })
  }, 60000)
})
