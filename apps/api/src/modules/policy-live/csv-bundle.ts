import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  DEFAULT_ESCALATION_HOURS,
  evidenceMode as evidenceModeSchema,
  priority as prioritySchema,
  type DynamicFieldDef,
  type EscalationHours,
  type EvidenceMode,
  type LocalRuleSnapshot,
  type PolicyBundleCsvInput,
  type PolicyCategorySnapshot,
  type PolicyDepartmentSnapshot,
  type PolicyValidationIssue,
} from '@nivaran/contracts'
import { csvRecords, ImportError } from '../data/csv.js'

export type ParsedPolicySnapshot = {
  readonly versionLabel: string
  readonly versionHash: string
  readonly departments: readonly PolicyDepartmentSnapshot[]
  readonly categories: readonly PolicyCategorySnapshot[]
  readonly localRules: readonly LocalRuleSnapshot[]
  readonly fields: readonly DynamicFieldDef[]
}

export type ParsePolicyBundleResult =
  | { readonly ok: true; readonly snapshot: ParsedPolicySnapshot }
  | {
      readonly ok: false
      readonly versionLabel: string
      readonly counts: { departments: number; categories: number; localRules: number; fields: number }
      readonly errors: readonly PolicyValidationIssue[]
    }

const DEPT_REQUIRED = [
  'department_id',
  'department_name',
  'service_scope',
  'jurisdiction_type',
  'jurisdiction_mapping',
  'contact_email_demo',
  'contact_channel',
  'mock_webhook_id',
  'is_real_contact',
  'notes',
] as const

const CAT_REQUIRED = [
  'category_id',
  'category',
  'subcategory',
  'responsible_department_id',
  'responsible_department',
  'default_assignee',
  'sla_days',
  'sensitive',
  'identity_hiding',
  'default_priority',
  'auto_resolution_allowed',
  'policy_note',
] as const

const LR_REQUIRED = ['category_id', 'taluka', 'department_id', 'sla_days', 'require_review'] as const
const FIELDS_REQUIRED = ['field_id', 'prompt', 'type', 'constraint'] as const

function stripBom(input: string): string {
  return input.charCodeAt(0) === 0xfeff ? input.slice(1) : input
}

function sha256Hex(content: string): string {
  return createHash('sha256').update(content, 'utf8').digest('hex')
}

function parseBoolStrict(raw: string | null | undefined): boolean | null {
  if (raw === null || raw === undefined) return null
  const trimmed = raw.trim()
  if (trimmed === 'True' || trimmed === 'true') return true
  if (trimmed === 'False' || trimmed === 'false') return false
  return null
}

function parsePosInt(raw: string | null | undefined): number | null {
  if (raw === null || raw === undefined) return null
  const trimmed = raw.trim()
  if (!/^\d+$/.test(trimmed)) return null
  const value = Number(trimmed)
  if (!Number.isSafeInteger(value) || value <= 0 || value > 2147483647) return null
  return value
}

function parseHeaderMap(
  header: (string | null)[],
  required: readonly string[],
  filename: string,
  errors: PolicyValidationIssue[],
): Map<string, number> | null {
  const map = new Map<string, number>()
  for (let i = 0; i < header.length; i++) {
    const col = (header[i] ?? '').trim()
    if (!col) {
      errors.push({ file: filename, row: 1, column: null, code: 'EMPTY_HEADER', message: 'Empty column header' })
      return null
    }
    if (map.has(col)) {
      errors.push({ file: filename, row: 1, column: col, code: 'DUPLICATE_HEADER', message: `Duplicate column "${col}"` })
      return null
    }
    map.set(col, i)
  }
  let missing = false
  for (const col of required) {
    if (!map.has(col)) {
      errors.push({ file: filename, row: 1, column: col, code: 'MISSING_COLUMN', message: `Missing required column "${col}"` })
      missing = true
    }
  }
  return missing ? null : map
}

function cell(record: (string | null)[], map: Map<string, number>, col: string): string | null {
  const idx = map.get(col)
  if (idx === undefined) return null
  return record[idx] ?? null
}

function parseRangeConstraint(raw: string | null): { min: number; max: number } | null {
  if (!raw) return null
  const match = /^(-?\d+)\.\.(-?\d+)$/.exec(raw.trim())
  if (!match) return null
  const min = Number(match[1])
  const max = Number(match[2])
  if (!Number.isSafeInteger(min) || !Number.isSafeInteger(max) || min > max) return null
  return { min, max }
}

function parseEscalationHours(raw: string | null | undefined): EscalationHours | null {
  if (raw === null || raw === undefined || !raw.trim()) return { ...DEFAULT_ESCALATION_HOURS }
  const parts = raw.trim().split('|').map(p => p.trim())
  if (parts.length !== 2) return null
  const sup = parsePosInt(parts[0])
  const sen = parsePosInt(parts[1])
  if (sup === null || sen === null) return null
  return { supervisorHours: sup, seniorHours: sen }
}

function safeParseCsv(content: string, filename: string, errors: PolicyValidationIssue[]): (string | null)[][] | null {
  try {
    return csvRecords(stripBom(content), filename)
  } catch (error) {
    const message = error instanceof ImportError ? error.message : `${filename}: malformed CSV`
    errors.push({ file: filename, row: 0, column: null, code: 'MALFORMED_CSV', message: message.slice(0, 320) })
    return null
  }
}

export function parseAndValidatePolicyBundle(input: PolicyBundleCsvInput): ParsePolicyBundleResult {
  const errors: PolicyValidationIssue[] = []
  const departments: PolicyDepartmentSnapshot[] = []
  const categories: PolicyCategorySnapshot[] = []
  const localRules: LocalRuleSnapshot[] = []
  const fields: DynamicFieldDef[] = []

  const deptIds = new Set<string>()
  const deptNames = new Map<string, string>()
  const catIds = new Set<string>()
  const fieldIds = new Set<string>()
  const localRuleKeys = new Set<string>()

  // 1. department_directory.csv
  const deptRows = safeParseCsv(input.departmentDirectoryCsv, 'department_directory.csv', errors)
  if (deptRows) {
    const [header = [], ...records] = deptRows
    const map = parseHeaderMap(header, DEPT_REQUIRED, 'department_directory.csv', errors)
    if (map) {
      if (records.length === 0) {
        errors.push({ file: 'department_directory.csv', row: 0, column: null, code: 'EMPTY_FILE', message: 'No department rows provided' })
      }
      records.forEach((rec, i) => {
        const rowNum = i + 2
        if (rec.length !== header.length) {
          errors.push({ file: 'department_directory.csv', row: rowNum, column: null, code: 'COLUMN_COUNT', message: 'Incorrect column count' })
          return
        }
        const departmentId = (cell(rec, map, 'department_id') ?? '').trim()
        const departmentName = (cell(rec, map, 'department_name') ?? '').trim()
        const serviceScope = (cell(rec, map, 'service_scope') ?? '').trim()
        const jurisdictionType = (cell(rec, map, 'jurisdiction_type') ?? '').trim()
        const jurisdictionMapping = (cell(rec, map, 'jurisdiction_mapping') ?? '').trim()
        const contactEmailDemo = (cell(rec, map, 'contact_email_demo') ?? '').trim()
        const contactChannel = (cell(rec, map, 'contact_channel') ?? '').trim()
        const mockWebhookId = (cell(rec, map, 'mock_webhook_id') ?? '').trim()
        const isRealContact = parseBoolStrict(cell(rec, map, 'is_real_contact'))
        const notes = (cell(rec, map, 'notes') ?? '').trim()

        if (!departmentId) {
          errors.push({ file: 'department_directory.csv', row: rowNum, column: 'department_id', code: 'REQUIRED', message: 'department_id is required' })
          return
        }
        if (deptIds.has(departmentId)) {
          errors.push({ file: 'department_directory.csv', row: rowNum, column: 'department_id', code: 'DUPLICATE_ID', message: `Duplicate department_id "${departmentId}"` })
          return
        }
        if (!departmentName || !serviceScope || !jurisdictionType || !jurisdictionMapping || !contactEmailDemo || !contactChannel || !mockWebhookId || !notes) {
          errors.push({ file: 'department_directory.csv', row: rowNum, column: null, code: 'REQUIRED', message: `Missing required department field for "${departmentId}"` })
          return
        }
        if (isRealContact === null) {
          errors.push({ file: 'department_directory.csv', row: rowNum, column: 'is_real_contact', code: 'INVALID_BOOLEAN', message: 'is_real_contact must be True or False' })
          return
        }
        if (isRealContact) {
          errors.push({ file: 'department_directory.csv', row: rowNum, column: 'is_real_contact', code: 'REAL_CONTACT_FORBIDDEN', message: 'Live real contacts are prohibited in Option B demo mode' })
          return
        }
        deptIds.add(departmentId)
        deptNames.set(departmentId, departmentName)
        departments.push({
          departmentId,
          departmentName,
          serviceScope,
          jurisdictionType,
          jurisdictionMapping,
          contactEmailDemo,
          contactChannel,
          mockWebhookId,
          isRealContact,
          notes,
        })
      })
    }
  }

  // 2. fields.csv (optional for V1, required/expected for V2+)
  if (input.fieldsCsv !== undefined && input.fieldsCsv.trim() !== '') {
    const fieldRows = safeParseCsv(input.fieldsCsv, 'fields.csv', errors)
    if (fieldRows) {
      const [header = [], ...records] = fieldRows
      const map = parseHeaderMap(header, FIELDS_REQUIRED, 'fields.csv', errors)
      if (map) {
        records.forEach((rec, i) => {
          const rowNum = i + 2
          if (rec.length !== header.length) {
            errors.push({ file: 'fields.csv', row: rowNum, column: null, code: 'COLUMN_COUNT', message: 'Incorrect column count' })
            return
          }
          const fieldId = (cell(rec, map, 'field_id') ?? '').trim()
          const prompt = (cell(rec, map, 'prompt') ?? '').trim()
          const rawType = (cell(rec, map, 'type') ?? '').trim()
          const constraintRaw = (cell(rec, map, 'constraint') ?? '').trim()

          if (!fieldId) {
            errors.push({ file: 'fields.csv', row: rowNum, column: 'field_id', code: 'REQUIRED', message: 'field_id is required' })
            return
          }
          if (fieldIds.has(fieldId)) {
            errors.push({ file: 'fields.csv', row: rowNum, column: 'field_id', code: 'DUPLICATE_ID', message: `Duplicate field_id "${fieldId}"` })
            return
          }
          if (!prompt) {
            errors.push({ file: 'fields.csv', row: rowNum, column: 'prompt', code: 'REQUIRED', message: `prompt is required for "${fieldId}"` })
            return
          }
          if (!['text', 'integer', 'boolean', 'enum'].includes(rawType)) {
            errors.push({ file: 'fields.csv', row: rowNum, column: 'type', code: 'INVALID_TYPE', message: `Invalid field type "${rawType}" for "${fieldId}"` })
            return
          }
          const type = rawType as DynamicFieldDef['type']
          let min: number | null = null
          let max: number | null = null
          let choices: string[] | null = null

          if (type === 'integer' && constraintRaw) {
            const parsedRange = parseRangeConstraint(constraintRaw)
            if (!parsedRange) {
              errors.push({ file: 'fields.csv', row: rowNum, column: 'constraint', code: 'INVALID_CONSTRAINT', message: `Invalid integer range "${constraintRaw}" for "${fieldId}"` })
              return
            }
            min = parsedRange.min
            max = parsedRange.max
          } else if (type === 'enum') {
            const list = constraintRaw.split('|').map(c => c.trim()).filter(Boolean)
            if (list.length === 0 || new Set(list).size !== list.length) {
              errors.push({ file: 'fields.csv', row: rowNum, column: 'constraint', code: 'INVALID_CONSTRAINT', message: `Enum field "${fieldId}" requires unique pipe-separated choices` })
              return
            }
            choices = list
          }

          fieldIds.add(fieldId)
          fields.push({
            fieldId,
            prompt,
            type,
            constraint: constraintRaw || null,
            min,
            max,
            choices,
          })
        })
      }
    }
  }

  // 3. grievance_category_master.csv
  const catRows = safeParseCsv(input.categoryMasterCsv, 'grievance_category_master.csv', errors)
  if (catRows) {
    const [header = [], ...records] = catRows
    const map = parseHeaderMap(header, CAT_REQUIRED, 'grievance_category_master.csv', errors)
    if (map) {
      if (records.length === 0) {
        errors.push({ file: 'grievance_category_master.csv', row: 0, column: null, code: 'EMPTY_FILE', message: 'No category rows provided' })
      }
      const hasRequiredFieldsCol = map.has('required_fields')
      const hasEvidenceModeCol = map.has('evidence_mode')
      const hasEscalationCol = map.has('escalation_hours')

      records.forEach((rec, i) => {
        const rowNum = i + 2
        if (rec.length !== header.length) {
          errors.push({ file: 'grievance_category_master.csv', row: rowNum, column: null, code: 'COLUMN_COUNT', message: 'Incorrect column count' })
          return
        }
        const categoryId = (cell(rec, map, 'category_id') ?? '').trim()
        const category = (cell(rec, map, 'category') ?? '').trim()
        const subcategory = (cell(rec, map, 'subcategory') ?? '').trim()
        const responsibleDepartmentId = (cell(rec, map, 'responsible_department_id') ?? '').trim()
        const responsibleDepartment = (cell(rec, map, 'responsible_department') ?? '').trim()
        const defaultAssignee = (cell(rec, map, 'default_assignee') ?? '').trim()
        const slaDays = parsePosInt(cell(rec, map, 'sla_days'))
        const sensitive = parseBoolStrict(cell(rec, map, 'sensitive'))
        const identityHiding = parseBoolStrict(cell(rec, map, 'identity_hiding'))
        const rawPriority = (cell(rec, map, 'default_priority') ?? '').trim()
        const autoResolutionAllowed = parseBoolStrict(cell(rec, map, 'auto_resolution_allowed'))
        const policyNote = (cell(rec, map, 'policy_note') ?? '').trim()

        if (!categoryId) {
          errors.push({ file: 'grievance_category_master.csv', row: rowNum, column: 'category_id', code: 'REQUIRED', message: 'category_id is required' })
          return
        }
        if (catIds.has(categoryId)) {
          errors.push({
            file: 'grievance_category_master.csv',
            row: rowNum,
            column: 'category_id',
            code: 'DUPLICATE_ID',
            message: `Duplicate category_id "${categoryId}"`,
          })
          return
        }
        if (!category || !subcategory || !responsibleDepartmentId || !responsibleDepartment || !defaultAssignee || !policyNote) {
          errors.push({ file: 'grievance_category_master.csv', row: rowNum, column: null, code: 'REQUIRED', message: `Missing required field for category "${categoryId}"` })
          return
        }
        if (!deptIds.has(responsibleDepartmentId)) {
          errors.push({
            file: 'grievance_category_master.csv',
            row: rowNum,
            column: 'responsible_department_id',
            code: 'UNKNOWN_DEPARTMENT',
            message: `Unknown responsible_department_id "${responsibleDepartmentId}" for category "${categoryId}"`,
          })
        }
        if (slaDays === null) {
          errors.push({
            file: 'grievance_category_master.csv',
            row: rowNum,
            column: 'sla_days',
            code: 'INVALID_DEADLINE',
            message: `sla_days must be a positive integer for category "${categoryId}"`,
          })
        }
        if (sensitive === null) {
          errors.push({ file: 'grievance_category_master.csv', row: rowNum, column: 'sensitive', code: 'INVALID_BOOLEAN', message: 'sensitive must be True or False' })
        }
        if (identityHiding === null) {
          errors.push({ file: 'grievance_category_master.csv', row: rowNum, column: 'identity_hiding', code: 'INVALID_BOOLEAN', message: 'identity_hiding must be True or False' })
        }
        if (autoResolutionAllowed === null) {
          errors.push({ file: 'grievance_category_master.csv', row: rowNum, column: 'auto_resolution_allowed', code: 'INVALID_BOOLEAN', message: 'auto_resolution_allowed must be True or False' })
        }
        const parsedPriority = prioritySchema.safeParse(rawPriority)
        if (!parsedPriority.success) {
          errors.push({ file: 'grievance_category_master.csv', row: rowNum, column: 'default_priority', code: 'INVALID_PRIORITY', message: `Invalid priority "${rawPriority}" for category "${categoryId}"` })
        }

        // Unsafe closure / auto-resolution safeguard: protected categories CANNOT allow auto-resolution/closure.
        if ((sensitive === true || identityHiding === true) && autoResolutionAllowed === true) {
          errors.push({
            file: 'grievance_category_master.csv',
            row: rowNum,
            column: 'auto_resolution_allowed',
            code: 'UNSAFE_CLOSURE',
            message: `Protected category "${categoryId}" (sensitive or identity_hiding) cannot set auto_resolution_allowed=True`,
          })
        }

        // Required fields validation against fields.csv
        const requiredFieldsRaw = hasRequiredFieldsCol ? (cell(rec, map, 'required_fields') ?? '').trim() : ''
        const requiredFields = requiredFieldsRaw
          ? requiredFieldsRaw.split('|').map(f => f.trim()).filter(Boolean)
          : []
        const seenReq = new Set<string>()
        for (const f of requiredFields) {
          if (seenReq.has(f)) {
            errors.push({
              file: 'grievance_category_master.csv',
              row: rowNum,
              column: 'required_fields',
              code: 'DUPLICATE_FIELD_REF',
              message: `Duplicate required field "${f}" for category "${categoryId}"`,
            })
            continue
          }
          seenReq.add(f)
          if (!fieldIds.has(f)) {
            errors.push({
              file: 'grievance_category_master.csv',
              row: rowNum,
              column: 'required_fields',
              code: 'UNKNOWN_FIELD',
              message: `Unknown required field "${f}" referenced by category "${categoryId}"`,
            })
          }
        }

        // Evidence mode (V3+)
        let evidenceMode: EvidenceMode | null = null
        if (hasEvidenceModeCol) {
          const rawEvidence = (cell(rec, map, 'evidence_mode') ?? '').trim()
          if (rawEvidence) {
            const parsedEvidence = evidenceModeSchema.safeParse(rawEvidence)
            if (!parsedEvidence.success) {
              errors.push({
                file: 'grievance_category_master.csv',
                row: rowNum,
                column: 'evidence_mode',
                code: 'INVALID_EVIDENCE_MODE',
                message: `Invalid evidence_mode "${rawEvidence}" for category "${categoryId}"`,
              })
            } else {
              evidenceMode = parsedEvidence.data
            }
          }
        }

        // Escalation hours (V4+)
        const rawEscalation = hasEscalationCol ? cell(rec, map, 'escalation_hours') : null
        const parsedEscalation = parseEscalationHours(rawEscalation)
        if (!parsedEscalation) {
          errors.push({
            file: 'grievance_category_master.csv',
            row: rowNum,
            column: 'escalation_hours',
            code: 'INVALID_ESCALATION_HOURS',
            message: `Invalid escalation_hours "${rawEscalation ?? ''}" for category "${categoryId}"`,
          })
        }

        catIds.add(categoryId)
        if (
          slaDays !== null &&
          sensitive !== null &&
          identityHiding !== null &&
          autoResolutionAllowed !== null &&
          parsedPriority.success &&
          parsedEscalation !== null
        ) {
          categories.push({
            categoryId,
            category,
            subcategory,
            responsibleDepartmentId,
            responsibleDepartment: deptNames.get(responsibleDepartmentId) ?? responsibleDepartment,
            defaultAssignee,
            slaDays,
            sensitive,
            identityHiding,
            defaultPriority: parsedPriority.data,
            autoResolutionAllowed,
            policyNote,
            requiredFields,
            evidenceMode,
            escalationHours: parsedEscalation,
          })
        }
      })
    }
  }

  // 4. local_rules.csv (optional for V1, present in V2+)
  if (input.localRulesCsv !== undefined && input.localRulesCsv.trim() !== '') {
    const lrRows = safeParseCsv(input.localRulesCsv, 'local_rules.csv', errors)
    if (lrRows) {
      const [header = [], ...records] = lrRows
      const map = parseHeaderMap(header, LR_REQUIRED, 'local_rules.csv', errors)
      if (map) {
        records.forEach((rec, i) => {
          const rowNum = i + 2
          if (rec.length !== header.length) {
            errors.push({ file: 'local_rules.csv', row: rowNum, column: null, code: 'COLUMN_COUNT', message: 'Incorrect column count' })
            return
          }
          const categoryId = (cell(rec, map, 'category_id') ?? '').trim()
          const taluka = (cell(rec, map, 'taluka') ?? '').trim()
          const departmentId = (cell(rec, map, 'department_id') ?? '').trim()
          const slaDays = parsePosInt(cell(rec, map, 'sla_days'))
          const requireReview = parseBoolStrict(cell(rec, map, 'require_review'))

          if (!categoryId || !taluka || !departmentId) {
            errors.push({ file: 'local_rules.csv', row: rowNum, column: null, code: 'REQUIRED', message: 'category_id, taluka, and department_id are required' })
            return
          }
          const ruleKey = `${categoryId}\u0000${taluka}`
          if (localRuleKeys.has(ruleKey)) {
            errors.push({
              file: 'local_rules.csv',
              row: rowNum,
              column: 'category_id',
              code: 'DUPLICATE_RULE',
              message: `Duplicate local rule for (${categoryId}, ${taluka})`,
            })
            return
          }
          if (!catIds.has(categoryId)) {
            errors.push({
              file: 'local_rules.csv',
              row: rowNum,
              column: 'category_id',
              code: 'UNKNOWN_CATEGORY',
              message: `Local rule references unknown category_id "${categoryId}"`,
            })
          }
          if (!deptIds.has(departmentId)) {
            errors.push({
              file: 'local_rules.csv',
              row: rowNum,
              column: 'department_id',
              code: 'UNKNOWN_DEPARTMENT',
              message: `Local rule references unknown department_id "${departmentId}"`,
            })
          }
          if (slaDays === null) {
            errors.push({
              file: 'local_rules.csv',
              row: rowNum,
              column: 'sla_days',
              code: 'INVALID_DEADLINE',
              message: `Local rule sla_days must be a positive integer for (${categoryId}, ${taluka})`,
            })
          }
          if (requireReview === null) {
            errors.push({
              file: 'local_rules.csv',
              row: rowNum,
              column: 'require_review',
              code: 'INVALID_BOOLEAN',
              message: 'require_review must be True or False',
            })
          }

          localRuleKeys.add(ruleKey)
          if (slaDays !== null && requireReview !== null) {
            localRules.push({ categoryId, taluka, departmentId, slaDays, requireReview })
          }
        })
      }
    }
  }

  const counts = {
    departments: departments.length,
    categories: categories.length,
    localRules: localRules.length,
    fields: fields.length,
  }

  if (errors.length > 0) {
    return {
      ok: false,
      versionLabel: input.versionLabel,
      counts,
      errors,
    }
  }

  // Deterministic content hash over normalized bundle content (satisfies 64-char hex CHECK).
  const versionHash = sha256Hex(
    JSON.stringify({
      dept: stripBom(input.departmentDirectoryCsv),
      cat: stripBom(input.categoryMasterCsv),
      lr: input.localRulesCsv ? stripBom(input.localRulesCsv) : '',
      fields: input.fieldsCsv ? stripBom(input.fieldsCsv) : '',
    }),
  )

  return {
    ok: true,
    snapshot: {
      versionLabel: input.versionLabel,
      versionHash,
      departments,
      categories,
      localRules,
      fields,
    },
  }
}

export async function readPolicyBundleFromDir(versionLabel: string, directory: string): Promise<PolicyBundleCsvInput> {
  const departmentDirectoryCsv = await readFile(join(directory, 'department_directory.csv'), 'utf8')
  const categoryMasterCsv = await readFile(join(directory, 'grievance_category_master.csv'), 'utf8')
  let localRulesCsv: string | undefined
  let fieldsCsv: string | undefined
  try {
    localRulesCsv = await readFile(join(directory, 'local_rules.csv'), 'utf8')
  } catch {
    localRulesCsv = undefined
  }
  try {
    fieldsCsv = await readFile(join(directory, 'fields.csv'), 'utf8')
  } catch {
    fieldsCsv = undefined
  }
  return {
    versionLabel,
    departmentDirectoryCsv,
    categoryMasterCsv,
    ...(localRulesCsv !== undefined ? { localRulesCsv } : {}),
    ...(fieldsCsv !== undefined ? { fieldsCsv } : {}),
  }
}
