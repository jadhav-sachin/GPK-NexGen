import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DatabaseError } from 'pg'
import { ImportError } from '../../apps/api/src/modules/data/csv.js'
import { importPack } from '../../apps/api/src/modules/data/import.js'
import { migrateSources, sourceClient } from './database.js'

async function main() {
  const [action, directory, ...extra] = process.argv.slice(2)
  if (extra.length || (action !== 'seed' && (action !== 'migrate' || directory !== undefined))) {
    throw new ImportError('Usage: tsx scripts/import/run.ts migrate | seed [source-directory]')
  }
  const client = sourceClient(process.env.T03_DATABASE_URL)
  try {
    await client.connect()
    if (action === 'migrate') {
      await migrateSources(client)
      console.log('Applied organizer source schema v1.')
    } else {
      const path = directory === undefined
        ? fileURLToPath(new URL('../../data/source/', import.meta.url))
        : resolve(directory)
      console.log(JSON.stringify(await importPack(client, path), null, 2))
    }
  } finally {
    await client.end()
  }
}

main().catch((error: unknown) => {
  if (error instanceof ImportError) console.error(error.message)
  else if (error instanceof DatabaseError) console.error('Database operation failed (SQLSTATE %s).', error.code)
  else console.error('Import command failed. Check the isolated database URI, connectivity, CA and migration.')
  process.exitCode = 1
})
