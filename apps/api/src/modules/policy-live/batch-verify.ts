import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { csvRecords } from '../data/csv.js'
import { parseAndValidatePolicyBundle, readPolicyBundleFromDir } from './csv-bundle.js'
import { buildPolicyLookupIndex, evaluateLivePolicy } from './evaluator.js'

export type VersionBatchReport = {
  readonly versionLabel: 'V2' | 'V3' | 'V4'
  readonly totalRows: number
  readonly passedRows: number
  readonly failedRows: number
  readonly newCount: number
  readonly openCount: number
  readonly overrideCount: number
  readonly humanReviewCount: number
  readonly identityProtectedCount: number
  readonly missingOrInvalidFieldCount: number
  readonly sampleFailures: readonly string[]
}

export type InvalidV3ScenarioReport = {
  readonly file: string
  readonly rejected: boolean
  readonly firstError: {
    readonly file: string
    readonly row: number
    readonly column: string | null
    readonly code: string
    readonly message: string
  } | null
}

function stripBom(input: string): string {
  return input.charCodeAt(0) === 0xfeff ? input.slice(1) : input
}

/**
 * Deterministic local batch verification runner for all 24,000 policy_cases.csv rows
 * across V2, V3, and V4 (8,000 each). NEVER imports policy_cases.csv into history or policy!
 */
export async function runBatchPolicyVerification(policyUpdatesDir: string): Promise<{
  versions: VersionBatchReport[]
  invalidV3: InvalidV3ScenarioReport[]
  totalCases: number
  totalPassed: number
  totalFailed: number
}> {
  const versions: VersionBatchReport[] = []

  for (const label of ['V2', 'V3', 'V4'] as const) {
    const dir = join(policyUpdatesDir, label)
    const bundle = await readPolicyBundleFromDir(label, dir)
    const parsed = parseAndValidatePolicyBundle(bundle)
    if (!parsed.ok) {
      throw new Error(`Valid snapshot ${label} failed validation: ${JSON.stringify(parsed.errors)}`)
    }
    const index = buildPolicyLookupIndex(parsed.snapshot)

    // Load policy_cases.csv read-only for verification ONLY.
    const rawCases = stripBom(await readFile(join(dir, 'policy_cases.csv'), 'utf8'))
    const [header = [], ...records] = csvRecords(rawCases, `${label}/policy_cases.csv`)
    const col = new Map(header.map((h, i) => [(h ?? '').trim(), i]))

    let passedRows = 0
    let failedRows = 0
    let newCount = 0
    let openCount = 0
    let overrideCount = 0
    let humanReviewCount = 0
    let identityProtectedCount = 0
    let missingOrInvalidFieldCount = 0
    const sampleFailures: string[] = []

    for (let i = 0; i < records.length; i++) {
      const rec = records[i]!
      const testId = (rec[col.get('test_id')!] ?? '').trim()
      const state = (rec[col.get('state')!] ?? '').trim()
      const submittedOn = (rec[col.get('submitted_on')!] ?? '').trim()
      const categoryId = (rec[col.get('category_id')!] ?? '').trim()
      const taluka = (rec[col.get('taluka')!] ?? '').trim()
      const answersJson = rec[col.get('answers_json')!] ?? '{}'

      if (state === 'NEW') newCount++
      else if (state === 'OPEN') openCount++

      const result = evaluateLivePolicy(index, {
        categoryId,
        taluka,
        submittedOn,
        answersJson,
      })

      // Independent cross-check against raw rules.
      const cat = index.categoriesById.get(categoryId)
      const override = index.localRulesByKey.get(`${categoryId}\u0000${taluka}`)
      const expectedDept = override ? override.departmentId : cat?.responsibleDepartmentId ?? null
      const expectedSla = override ? override.slaDays : cat?.slaDays ?? null
      const expectedDue = expectedSla
        ? new Date(Date.parse(`${submittedOn}T00:00:00.000Z`) + expectedSla * 86_400_000).toISOString().slice(0, 10)
        : null
      const expectedReview = Boolean(
        !cat || cat.sensitive || cat.identityHiding || !cat.autoResolutionAllowed || override?.requireReview,
      )
      const expectedIdentity = Boolean(cat?.identityHiding)
      const expectedEvidence = cat?.evidenceMode ?? null
      const expectedEscSup = cat?.escalationHours.supervisorHours ?? 24
      const expectedEscSen = cat?.escalationHours.seniorHours ?? 12

      const reasons: string[] = []
      if (!result.found) reasons.push('category_not_found')
      if (result.effectiveDepartmentId !== expectedDept) reasons.push(`dept ${result.effectiveDepartmentId} != ${expectedDept}`)
      if (result.dueDate !== expectedDue) reasons.push(`due ${result.dueDate} != ${expectedDue}`)
      if (result.requiresHumanReview !== expectedReview) reasons.push(`review ${result.requiresHumanReview} != ${expectedReview}`)
      if (result.identityProtected !== expectedIdentity) reasons.push(`identity ${result.identityProtected} != ${expectedIdentity}`)
      if (result.autoClosureAllowed !== false) reasons.push('auto_closure_must_be_false')
      if (result.evidenceMode !== expectedEvidence) reasons.push(`evidence ${result.evidenceMode} != ${expectedEvidence}`)
      if (result.escalationHours.supervisorHours !== expectedEscSup || result.escalationHours.seniorHours !== expectedEscSen) {
        reasons.push(`escalation mismatch`)
      }
      if (result.overrideApplied !== Boolean(override)) reasons.push('override_flag_mismatch')

      if (reasons.length === 0) {
        passedRows++
      } else {
        failedRows++
        if (sampleFailures.length < 5) {
          sampleFailures.push(`${testId}: ${reasons.join('; ')}`)
        }
      }

      if (result.overrideApplied) overrideCount++
      if (result.requiresHumanReview) humanReviewCount++
      if (result.identityProtected) identityProtectedCount++
      if (result.missingFields.length > 0 || result.invalidFields.length > 0) missingOrInvalidFieldCount++
    }

    versions.push({
      versionLabel: label,
      totalRows: records.length,
      passedRows,
      failedRows,
      newCount,
      openCount,
      overrideCount,
      humanReviewCount,
      identityProtectedCount,
      missingOrInvalidFieldCount,
      sampleFailures,
    })
  }

  // Verify every invalid_V3 scenario is cleanly rejected with row and reason.
  const v3Dir = join(policyUpdatesDir, 'V3')
  const v3Base = await readPolicyBundleFromDir('V3', v3Dir)
  const invalidFiles = [
    'duplicate_id.csv',
    'unknown_department.csv',
    'unknown_field.csv',
    'unsafe_closure.csv',
  ]
  const invalidV3: InvalidV3ScenarioReport[] = []
  for (const file of invalidFiles) {
    const badMaster = await readFile(join(policyUpdatesDir, 'invalid_V3', file), 'utf8')
    const check = parseAndValidatePolicyBundle({
      ...v3Base,
      versionLabel: `V3-invalid-${file}`,
      categoryMasterCsv: badMaster,
    })
    invalidV3.push({
      file,
      rejected: !check.ok,
      firstError: !check.ok ? (check.errors[0] ?? null) : null,
    })
  }

  return {
    versions,
    invalidV3,
    totalCases: versions.reduce((sum, v) => sum + v.totalRows, 0),
    totalPassed: versions.reduce((sum, v) => sum + v.passedRows, 0),
    totalFailed: versions.reduce((sum, v) => sum + v.failedRows, 0),
  }
}
