import type { Client } from 'pg'
import { ImportError } from './csv.js'
import { readPack, schemaVersion } from './pack.js'

// Caller owns this dedicated connection. The importer never queries live tables.
export async function importPack(client: Client, directory: string) {
  const { files, version } = await readPack(directory)
  const sources = files.map(file => ({
    filename: file.filename, sha256: file.sha256, rows: file.rows.length,
  }))
  await client.query('BEGIN ISOLATION LEVEL READ COMMITTED')
  try {
    await client.query(`LOCK TABLE nivaran_source.dataset_imports, nivaran_source.departments,
      nivaran_source.categories, nivaran_source.historical_grievances IN SHARE ROW EXCLUSIVE MODE`)
    const manifest = await client.query<{
      source_filename: string, sha256: string, import_version: string, schema_version: number, row_count: number,
    }>('SELECT source_filename, sha256, import_version, schema_version, row_count FROM nivaran_source.dataset_imports')
    const existing = manifest.rows.length > 0
    if (existing && (manifest.rows.length !== files.length || !sources.every(source =>
      manifest.rows.some(row => row.source_filename === source.filename && row.import_version === version &&
        row.sha256 === source.sha256 && row.row_count === source.rows && row.schema_version === schemaVersion)))) {
      throw new ImportError('A different or incomplete pack is present. Use a fresh isolated database.')
    }
    for (const file of files) {
      // The identifiers are from the static source definitions. Only values come from the CSV.
      const table = 'nivaran_source.' + file.table
      const count = await client.query<{ count: string }>(`SELECT count(*) AS count FROM ${table}`)
      if (Number(count.rows[0]!.count) !== (existing ? file.rows.length : 0)) {
        throw new ImportError('Stored row count disagrees with manifest for ' + file.filename)
      }
      if (existing) continue
      const columns = file.columns.join(', ')
      const policy = file.table === 'categories'
      await client.query(`INSERT INTO ${table} (${columns}${policy ? ', policy_version' : ''})
        SELECT ${columns}${policy ? ', $2::text' : ''}
        FROM jsonb_populate_recordset(NULL::${table}, $1::jsonb)`,
      policy ? [JSON.stringify(file.rows), file.sha256] : [JSON.stringify(file.rows)])
      await client.query(`INSERT INTO nivaran_source.dataset_imports
        (source_filename, sha256, import_version, schema_version, row_count, status)
        VALUES ($1, $2, $3, $4, $5, 'IMPORTED')`,
      [file.filename, file.sha256, version, schemaVersion, file.rows.length])
    }
    await client.query('COMMIT')
    return { status: existing ? 'already-imported' : 'imported', version, sources }
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  }
}
