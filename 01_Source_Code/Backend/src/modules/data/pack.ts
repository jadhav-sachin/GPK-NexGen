import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { priority } from '@nivaran/contracts'
import { csvRecords, ImportError } from './csv.js'

type Field = 'id' | 'text' | 'optional' | 'flag' | 'days' | 'date' | 'optionalDate' | 'priority'
type Value = string | number | boolean | null
type Source = {
  filename: string
  table: string
  key: string
  columns: Record<string, Field>
}

const departments: Source = {
  filename: 'department_directory.csv', table: 'departments', key: 'department_id',
  columns: {
    department_id: 'id', department_name: 'text', service_scope: 'text',
    jurisdiction_type: 'text', jurisdiction_mapping: 'text', contact_email_demo: 'text',
    contact_channel: 'text', mock_webhook_id: 'text', is_real_contact: 'flag', notes: 'text',
  },
}
const categories: Source = {
  filename: 'grievance_category_master.csv', table: 'categories', key: 'category_id',
  columns: {
    category_id: 'id', category: 'text', subcategory: 'text', responsible_department_id: 'id',
    responsible_department: 'text', default_assignee: 'text', sla_days: 'days', sensitive: 'flag',
    identity_hiding: 'flag', default_priority: 'priority', auto_resolution_allowed: 'flag',
    policy_note: 'text',
  },
}
const history: Source = {
  filename: 'mock_grievance_history.csv', table: 'historical_grievances', key: 'grievance_id',
  columns: {
    grievance_id: 'id', complaint_text: 'text', category_id: 'id', category: 'text',
    subcategory: 'text', department_id: 'id', broad_location_taluka: 'text',
    broad_location_locality: 'text', submission_date: 'date', resolution_date: 'optionalDate',
    status: 'text', resolution_text: 'optional', citizen_feedback: 'optional', priority: 'text',
    sla_days: 'days', sensitive: 'flag', identity_hiding: 'flag', resolution_actor: 'optional',
    ai_auto_closed: 'flag', data_origin: 'text',
  },
}

export const schemaVersion = 1
function digest(bytes: Buffer | string) {
  return createHash('sha256').update(bytes).digest('hex')
}

function decodeField(field: Field, raw: string | null, location: string): Value {
  if (field === 'optional') return raw
  if (field === 'optionalDate' && raw === null) return null
  if (raw === null || !raw.trim()) throw new ImportError(location + ': required value')
  switch (field) {
    case 'text': return raw
    case 'id':
      if (raw === raw.trim() && raw.length <= 128) return raw
      break
    case 'flag':
      if (/^(true|false)$/i.test(raw)) return raw.toLowerCase() === 'true'
      break
    case 'days':
      if (/^\d+$/.test(raw) && Number(raw) > 0 && Number(raw) <= 2147483647) return Number(raw)
      break
    case 'priority':
      if (priority.safeParse(raw).success) return raw
      break
    case 'date':
    case 'optionalDate': {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(raw) || raw.startsWith('0000')) break
      const date = new Date(raw + 'T00:00:00.000Z')
      if (Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === raw) return raw
      break
    }
  }
  throw new ImportError(location + ': invalid ' + field)
}

async function readSource(directory: string, source: Source) {
  let bytes: Buffer
  try { bytes = await readFile(join(directory, source.filename)) }
  catch { throw new ImportError(source.filename + ': cannot read source file') }
  let input: string
  try { input = new TextDecoder('utf-8', { fatal: true }).decode(bytes) }
  catch { throw new ImportError(source.filename + ': invalid UTF-8') }
  const [header = [], ...records] = csvRecords(input, source.filename)
  const columns = Object.keys(source.columns)
  if (header.length !== columns.length || !columns.every(column => header.includes(column))) {
    throw new ImportError(source.filename + ' record 1: missing, duplicate or unexpected column')
  }
  if (!records.length) throw new ImportError(source.filename + ': missing data records')
  const indices = columns.map(column => header.indexOf(column))
  const ids = new Set<Value>()
  const rows = records.map((record, index) => {
    const location = `${source.filename} record ${index + 2}`
    if (record.length !== header.length) throw new ImportError(location + ': incorrect field count')
    const row: Record<string, Value> = {}
    columns.forEach((column, i) => {
      row[column] = decodeField(source.columns[column]!, record[indices[i]!]!, location + ' ' + column)
    })
    const id = row[source.key]!
    if (ids.has(id)) throw new ImportError(location + ' ' + source.key + ': duplicate ID')
    ids.add(id)
    return row
  })
  return { ...source, columns, sha256: digest(bytes), rows, ids }
}

export async function readPack(directory: string) {
  const directoryData = await readSource(directory, departments)
  const policy = await readSource(directory, categories)
  const evidence = await readSource(directory, history)
  function checkJoin(source: typeof evidence, column: string, target: typeof evidence) {
    source.rows.forEach((row, i) => {
      if (!target.ids.has(row[column]!)) {
        throw new ImportError(`${source.filename} record ${i + 2} ${column}: missing referenced ID`)
      }
    })
  }
  checkJoin(policy, 'responsible_department_id', directoryData)
  checkJoin(evidence, 'category_id', policy)
  checkJoin(evidence, 'department_id', directoryData)
  evidence.rows.forEach((row, i) => {
    if (typeof row.resolution_date === 'string' && row.resolution_date < String(row.submission_date)) {
      throw new ImportError(`${history.filename} record ${i + 2} resolution_date: precedes submission`)
    }
  })
  const files = [directoryData, policy, evidence]
  const version = digest(JSON.stringify([schemaVersion, ...files.map(file => [file.filename, file.sha256])]))
  return { files, version }
}
