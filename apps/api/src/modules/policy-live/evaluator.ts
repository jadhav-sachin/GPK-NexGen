import {
  DEFAULT_ESCALATION_HOURS,
  type DynamicFieldDef,
  type DynamicFieldValidationIssue,
  type EvaluatePolicyResult,
  type PolicyCategorySnapshot,
  type PolicyDepartmentSnapshot,
  type PolicyPreviewDiff,
} from '@nivaran/contracts'
import type { ParsedPolicySnapshot } from './csv-bundle.js'

export type DynamicValidationResult = {
  readonly missingFields: string[]
  readonly invalidFields: string[]
  readonly followUpQuestions: DynamicFieldValidationIssue[]
  readonly answersParseError: string | null
  readonly parsedAnswers: Record<string, unknown>
}

export function addCalendarDays(dateOrIso: string, days: number): { dueDate: string | null; dueAt: string | null } {
  if (!Number.isInteger(days) || days <= 0) return { dueDate: null, dueAt: null }
  const datePart = /^(\d{4}-\d{2}-\d{2})/.exec(dateOrIso)?.[1]
  if (!datePart) return { dueDate: null, dueAt: null }
  const ms = Date.parse(`${datePart}T00:00:00.000Z`)
  if (!Number.isFinite(ms)) return { dueDate: null, dueAt: null }
  const due = new Date(ms + days * 24 * 60 * 60 * 1000)
  const dueDate = due.toISOString().slice(0, 10)
  // Preserve original timestamp time-of-day if supplied, else UTC midnight.
  const fullMs = Date.parse(dateOrIso)
  const dueAt = Number.isFinite(fullMs) && dateOrIso.includes('T')
    ? new Date(fullMs + days * 24 * 60 * 60 * 1000).toISOString()
    : due.toISOString()
  return { dueDate, dueAt }
}

/**
 * Validates dynamic intake answers strictly per README.txt rules:
 * - text: non-empty string after trimming
 * - integer: whole JSON number in inclusive range min..max
 * - boolean: strict JSON boolean (true or false)
 * - enum: exact listed choice separated by |
 */
export function validateDynamicAnswers(
  fieldDefs: readonly DynamicFieldDef[],
  requiredFieldIds: readonly string[],
  input: { answersJson?: string | undefined; answers?: Record<string, unknown> | undefined },
): DynamicValidationResult {
  const defMap = new Map(fieldDefs.map(f => [f.fieldId, f]))
  let parsedAnswers: Record<string, unknown> = {}
  let answersParseError: string | null = null

  if (input.answersJson !== undefined) {
    try {
      const raw: unknown = JSON.parse(input.answersJson)
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        answersParseError = 'answers_json must be a JSON object'
      } else {
        parsedAnswers = raw as Record<string, unknown>
      }
    } catch {
      answersParseError = 'answers_json is malformed JSON'
    }
  } else if (input.answers !== undefined) {
    parsedAnswers = input.answers
  }

  const missingFields: string[] = []
  const invalidFields: string[] = []
  const followUpQuestions: DynamicFieldValidationIssue[] = []

  for (const fieldId of requiredFieldIds) {
    const def = defMap.get(fieldId)
    if (!def) {
      invalidFields.push(fieldId)
      followUpQuestions.push({
        fieldId,
        prompt: `Provide value for ${fieldId}`,
        type: 'text',
        constraint: null,
        status: 'INVALID',
        reason: 'Field definition missing from active policy schema',
      })
      continue
    }

    if (answersParseError || !(fieldId in parsedAnswers) || parsedAnswers[fieldId] === undefined || parsedAnswers[fieldId] === null) {
      missingFields.push(fieldId)
      followUpQuestions.push({
        fieldId,
        prompt: def.prompt,
        type: def.type,
        constraint: def.constraint,
        status: 'MISSING',
        reason: answersParseError ? 'Answers JSON could not be parsed' : 'Required field is missing',
      })
      continue
    }

    const value = parsedAnswers[fieldId]
    if (def.type === 'text') {
      if (typeof value !== 'string') {
        invalidFields.push(fieldId)
        followUpQuestions.push({
          fieldId, prompt: def.prompt, type: def.type, constraint: def.constraint,
          status: 'INVALID', reason: 'Expected a text string',
        })
      } else if (value.trim().length === 0) {
        missingFields.push(fieldId)
        followUpQuestions.push({
          fieldId, prompt: def.prompt, type: def.type, constraint: def.constraint,
          status: 'MISSING', reason: 'Text value must be non-empty',
        })
      }
      continue
    }

    if (def.type === 'boolean') {
      if (typeof value !== 'boolean') {
        invalidFields.push(fieldId)
        followUpQuestions.push({
          fieldId, prompt: def.prompt, type: def.type, constraint: def.constraint,
          status: 'INVALID', reason: 'Expected boolean true or false',
        })
      }
      continue
    }

    if (def.type === 'integer') {
      if (typeof value !== 'number' || !Number.isFinite(value) || !Number.isInteger(value)) {
        invalidFields.push(fieldId)
        followUpQuestions.push({
          fieldId, prompt: def.prompt, type: def.type, constraint: def.constraint,
          status: 'INVALID', reason: 'Expected a whole integer number',
        })
        continue
      }
      if (def.min !== null && def.min !== undefined && value < def.min) {
        invalidFields.push(fieldId)
        followUpQuestions.push({
          fieldId, prompt: def.prompt, type: def.type, constraint: def.constraint,
          status: 'INVALID', reason: `Must be at least ${def.min}`,
        })
        continue
      }
      if (def.max !== null && def.max !== undefined && value > def.max) {
        invalidFields.push(fieldId)
        followUpQuestions.push({
          fieldId, prompt: def.prompt, type: def.type, constraint: def.constraint,
          status: 'INVALID', reason: `Must be at most ${def.max}`,
        })
      }
      continue
    }

    if (def.type === 'enum') {
      const choices = def.choices ?? []
      if (typeof value !== 'string' || !choices.includes(value)) {
        invalidFields.push(fieldId)
        followUpQuestions.push({
          fieldId, prompt: def.prompt, type: def.type, constraint: def.constraint,
          status: 'INVALID', reason: `Must be one of: ${choices.join(', ')}`,
        })
      }
    }
  }

  return { missingFields, invalidFields, followUpQuestions, answersParseError, parsedAnswers }
}

export type PolicyLookupIndex = {
  readonly snapshot: ParsedPolicySnapshot
  readonly departmentsById: ReadonlyMap<string, PolicyDepartmentSnapshot>
  readonly categoriesById: ReadonlyMap<string, PolicyCategorySnapshot>
  readonly localRulesByKey: ReadonlyMap<string, { departmentId: string; slaDays: number; requireReview: boolean }>
  readonly fieldsById: ReadonlyMap<string, DynamicFieldDef>
}

export function buildPolicyLookupIndex(snapshot: ParsedPolicySnapshot): PolicyLookupIndex {
  return {
    snapshot,
    departmentsById: new Map(snapshot.departments.map(d => [d.departmentId, d])),
    categoriesById: new Map(snapshot.categories.map(c => [c.categoryId, c])),
    localRulesByKey: new Map(
      snapshot.localRules.map(r => [`${r.categoryId}\u0000${r.taluka}`, {
        departmentId: r.departmentId,
        slaDays: r.slaDays,
        requireReview: r.requireReview,
      }]),
    ),
    fieldsById: new Map(snapshot.fields.map(f => [f.fieldId, f])),
  }
}

export function evaluateLivePolicy(
  snapshotOrIndex: ParsedPolicySnapshot | PolicyLookupIndex,
  input: {
    readonly categoryId: string
    readonly taluka?: string | null | undefined
    readonly submittedOn: string
    readonly answersJson?: string | undefined
    readonly answers?: Record<string, unknown> | undefined
  },
): EvaluatePolicyResult {
  const index = 'categoriesById' in snapshotOrIndex ? snapshotOrIndex : buildPolicyLookupIndex(snapshotOrIndex)
  const { snapshot } = index
  const taluka = input.taluka?.trim() || null
  const submittedOn = input.submittedOn.trim()
  const cat = index.categoriesById.get(input.categoryId)

  if (!cat) {
    return {
      found: false,
      versionLabel: snapshot.versionLabel,
      versionHash: snapshot.versionHash,
      categoryId: input.categoryId,
      taluka,
      overrideApplied: false,
      effectiveDepartmentId: null,
      effectiveDepartmentName: null,
      effectiveAssignee: null,
      slaDays: null,
      submittedOn,
      dueDate: null,
      dueAt: null,
      requiresHumanReview: true,
      reviewReasons: ['UNKNOWN_POLICY'],
      identityProtected: false,
      autoResolutionAllowed: false,
      autoClosureAllowed: false,
      evidenceMode: null,
      escalationHours: { ...DEFAULT_ESCALATION_HOURS },
      requiredFields: [],
      missingFields: [],
      invalidFields: [],
      followUpQuestions: [],
      answersParseError: null,
    }
  }

  // Exact (category_id, taluka) override lookup.
  const override = taluka ? index.localRulesByKey.get(`${cat.categoryId}\u0000${taluka}`) : undefined
  const effectiveDepartmentId = override ? override.departmentId : cat.responsibleDepartmentId
  const dept = index.departmentsById.get(effectiveDepartmentId)
  const effectiveDepartmentName = dept?.departmentName ?? cat.responsibleDepartment
  // Per README: override uses the matched department's duty officer; master uses default_assignee.
  const effectiveAssignee = override
    ? `${effectiveDepartmentName} - Duty Officer (Demo)`
    : cat.defaultAssignee
  const slaDays = override ? override.slaDays : cat.slaDays
  const { dueDate, dueAt } = addCalendarDays(submittedOn, slaDays)

  const reviewReasons: string[] = []
  if (cat.sensitive) reviewReasons.push('SENSITIVE')
  if (cat.identityHiding) reviewReasons.push('IDENTITY_HIDING')
  if (!cat.autoResolutionAllowed) reviewReasons.push('AUTO_RESOLUTION_DISALLOWED')
  if (override?.requireReview) reviewReasons.push('LOCAL_RULE_REVIEW')
  // Local rule require_review=False can NEVER remove master protections!
  const requiresHumanReview = reviewReasons.length > 0

  const validation = validateDynamicAnswers(snapshot.fields, cat.requiredFields, {
    answersJson: input.answersJson,
    answers: input.answers,
  })

  return {
    found: true,
    versionLabel: snapshot.versionLabel,
    versionHash: snapshot.versionHash,
    categoryId: cat.categoryId,
    taluka,
    overrideApplied: Boolean(override),
    effectiveDepartmentId,
    effectiveDepartmentName,
    effectiveAssignee,
    slaDays,
    submittedOn,
    dueDate,
    dueAt,
    requiresHumanReview,
    reviewReasons,
    identityProtected: cat.identityHiding,
    autoResolutionAllowed: cat.autoResolutionAllowed,
    // Non-negotiable invariant: policy eligibility alone never auto-closes a case.
    autoClosureAllowed: false,
    evidenceMode: cat.evidenceMode,
    escalationHours: cat.escalationHours,
    requiredFields: [...cat.requiredFields],
    missingFields: validation.missingFields,
    invalidFields: validation.invalidFields,
    followUpQuestions: validation.followUpQuestions,
    answersParseError: validation.answersParseError,
  }
}

export function getDynamicQuestions(
  snapshot: ParsedPolicySnapshot,
  categoryId: string,
  input: { answersJson?: string | undefined; answers?: Record<string, unknown> | undefined } = {},
) {
  const cat = snapshot.categories.find(c => c.categoryId === categoryId)
  if (!cat) return null
  const fields = cat.requiredFields
    .map(fid => snapshot.fields.find(f => f.fieldId === fid))
    .filter((f): f is DynamicFieldDef => Boolean(f))
  const validation = validateDynamicAnswers(snapshot.fields, cat.requiredFields, input)
  return {
    versionLabel: snapshot.versionLabel,
    categoryId: cat.categoryId,
    requiredFields: [...cat.requiredFields],
    evidenceMode: cat.evidenceMode,
    escalationHours: cat.escalationHours,
    fields,
    followUpQuestions: validation.followUpQuestions,
    answersParseError: validation.answersParseError,
  }
}

export function diffPolicySnapshots(
  current: ParsedPolicySnapshot | null,
  target: ParsedPolicySnapshot,
  impactedOpenCases: number,
): PolicyPreviewDiff {
  const curCats = new Map((current?.categories ?? []).map(c => [c.categoryId, c]))
  const curDepts = new Set((current?.departments ?? []).map(d => d.departmentId))
  const curFields = new Map((current?.fields ?? []).map(f => [f.fieldId, f]))

  const addedCategories: string[] = []
  const modifiedCategories: string[] = []
  for (const cat of target.categories) {
    const prev = curCats.get(cat.categoryId)
    if (!prev) {
      addedCategories.push(cat.categoryId)
    } else if (JSON.stringify(prev) !== JSON.stringify(cat)) {
      modifiedCategories.push(cat.categoryId)
    }
  }

  const addedDepartments = target.departments
    .filter(d => !curDepts.has(d.departmentId))
    .map(d => d.departmentId)

  const addedFields: string[] = []
  const modifiedFields: string[] = []
  for (const f of target.fields) {
    const prev = curFields.get(f.fieldId)
    if (!prev) {
      addedFields.push(f.fieldId)
    } else if (JSON.stringify(prev) !== JSON.stringify(f)) {
      modifiedFields.push(f.fieldId)
    }
  }

  return {
    valid: true,
    currentVersionLabel: current?.versionLabel ?? null,
    targetVersionLabel: target.versionLabel,
    targetVersionHash: target.versionHash,
    errors: [],
    counts: {
      departments: target.departments.length,
      categories: target.categories.length,
      localRules: target.localRules.length,
      fields: target.fields.length,
    },
    changes: {
      addedCategories,
      modifiedCategories,
      addedDepartments,
      localRuleCountDelta: target.localRules.length - (current?.localRules.length ?? 0),
      addedFields,
      modifiedFields,
      impactedOpenCases,
    },
  }
}
