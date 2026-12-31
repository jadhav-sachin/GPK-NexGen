import { z } from 'zod'
import { id, pagination, page, priority, sourceId, success, text, timestamp } from './common.js'

export const policyVersionLabel = z.string().trim().min(1).max(32).regex(/^[A-Za-z0-9._-]+$/)
export const policyVersionHash = z.string().regex(/^[0-9a-f]{64}$/)

export const evidenceMode = z.enum(['before_after', 'officer_note'])
export type EvidenceMode = z.infer<typeof evidenceMode>

export const dynamicFieldType = z.enum(['text', 'integer', 'boolean', 'enum'])
export type DynamicFieldType = z.infer<typeof dynamicFieldType>

export const dynamicFieldDef = z.strictObject({
  fieldId: sourceId,
  prompt: text,
  type: dynamicFieldType,
  constraint: z.string().trim().max(500).nullable(),
  min: z.int().nullable().optional(),
  max: z.int().nullable().optional(),
  choices: z.array(z.string().min(1).max(128)).nullable().optional(),
})
export type DynamicFieldDef = z.infer<typeof dynamicFieldDef>

export const escalationHours = z.strictObject({
  supervisorHours: z.int().positive(),
  seniorHours: z.int().positive(),
})
export type EscalationHours = z.infer<typeof escalationHours>

export const DEFAULT_ESCALATION_HOURS: EscalationHours = {
  supervisorHours: 24,
  seniorHours: 12,
}

export const policyDepartmentSnapshot = z.strictObject({
  departmentId: sourceId,
  departmentName: text,
  serviceScope: text,
  jurisdictionType: text,
  jurisdictionMapping: text,
  contactEmailDemo: text,
  contactChannel: text,
  mockWebhookId: text,
  isRealContact: z.boolean(),
  notes: text,
})
export type PolicyDepartmentSnapshot = z.infer<typeof policyDepartmentSnapshot>

export const policyCategorySnapshot = z.strictObject({
  categoryId: sourceId,
  category: text,
  subcategory: text,
  responsibleDepartmentId: sourceId,
  responsibleDepartment: text,
  defaultAssignee: text,
  slaDays: z.int().positive(),
  sensitive: z.boolean(),
  identityHiding: z.boolean(),
  defaultPriority: priority,
  autoResolutionAllowed: z.boolean(),
  policyNote: text,
  requiredFields: z.array(sourceId),
  evidenceMode: evidenceMode.nullable(),
  escalationHours: escalationHours,
})
export type PolicyCategorySnapshot = z.infer<typeof policyCategorySnapshot>

export const localRuleSnapshot = z.strictObject({
  categoryId: sourceId,
  taluka: sourceId,
  departmentId: sourceId,
  slaDays: z.int().positive(),
  requireReview: z.boolean(),
})
export type LocalRuleSnapshot = z.infer<typeof localRuleSnapshot>

export const policyBundleCsvInput = z.strictObject({
  versionLabel: policyVersionLabel,
  departmentDirectoryCsv: z.string().min(1).max(2_000_000),
  categoryMasterCsv: z.string().min(1).max(2_000_000),
  localRulesCsv: z.string().min(1).max(2_000_000).optional(),
  fieldsCsv: z.string().min(1).max(500_000).optional(),
})
export type PolicyBundleCsvInput = z.infer<typeof policyBundleCsvInput>

export const namedSnapshotInput = z.strictObject({
  versionLabel: z.enum(['V2', 'V3', 'V4']),
  idempotencyKey: id.optional(),
})
export type NamedSnapshotInput = z.infer<typeof namedSnapshotInput>

export const activatePolicyInput = z.strictObject({
  bundle: policyBundleCsvInput.optional(),
  versionLabel: z.enum(['V2', 'V3', 'V4']).optional(),
  idempotencyKey: id.optional(),
  note: z.string().trim().max(500).optional(),
}).refine(v => Boolean(v.bundle) !== Boolean(v.versionLabel), {
  message: 'Provide either bundle or versionLabel',
})
export type ActivatePolicyInput = z.infer<typeof activatePolicyInput>

export const policyValidationIssue = z.strictObject({
  file: z.string().min(1).max(128),
  row: z.int().nonnegative(),
  column: z.string().min(1).max(128).nullable(),
  code: z.string().min(1).max(64),
  message: z.string().min(1).max(320),
})
export type PolicyValidationIssue = z.infer<typeof policyValidationIssue>

export const policyValidationResult = z.strictObject({
  valid: z.boolean(),
  versionLabel: policyVersionLabel,
  versionHash: policyVersionHash.nullable(),
  counts: z.strictObject({
    departments: z.int().nonnegative(),
    categories: z.int().nonnegative(),
    localRules: z.int().nonnegative(),
    fields: z.int().nonnegative(),
  }),
  errors: z.array(policyValidationIssue),
})
export type PolicyValidationResult = z.infer<typeof policyValidationResult>

export const policyVersionSummary = z.strictObject({
  versionLabel: policyVersionLabel,
  versionHash: policyVersionHash,
  isActive: z.boolean(),
  departmentCount: z.int().nonnegative(),
  categoryCount: z.int().nonnegative(),
  localRuleCount: z.int().nonnegative(),
  fieldCount: z.int().nonnegative(),
  activatedBy: z.string().min(1).max(128).nullable(),
  activatedAt: timestamp.nullable(),
  note: z.string().max(500).nullable(),
  createdAt: timestamp,
})
export type PolicyVersionSummary = z.infer<typeof policyVersionSummary>

export const dynamicFieldValidationIssue = z.strictObject({
  fieldId: sourceId,
  prompt: text,
  type: dynamicFieldType,
  constraint: z.string().max(500).nullable(),
  status: z.enum(['MISSING', 'INVALID']),
  reason: z.string().min(1).max(200),
})
export type DynamicFieldValidationIssue = z.infer<typeof dynamicFieldValidationIssue>

export const evaluatePolicyRequest = z.strictObject({
  categoryId: sourceId,
  taluka: z.string().trim().max(128).nullable().optional(),
  submittedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}/),
  answersJson: z.string().max(16_384).optional(),
  answers: z.record(z.string(), z.unknown()).optional(),
  versionLabel: policyVersionLabel.optional(),
})
export type EvaluatePolicyRequest = z.infer<typeof evaluatePolicyRequest>

export const evaluatePolicyResult = z.strictObject({
  found: z.boolean(),
  versionLabel: policyVersionLabel,
  versionHash: policyVersionHash,
  categoryId: sourceId,
  taluka: z.string().nullable(),
  overrideApplied: z.boolean(),
  effectiveDepartmentId: sourceId.nullable(),
  effectiveDepartmentName: text.nullable(),
  effectiveAssignee: text.nullable(),
  slaDays: z.int().positive().nullable(),
  submittedOn: z.string(),
  dueDate: z.string().nullable(),
  dueAt: timestamp.nullable(),
  requiresHumanReview: z.boolean(),
  reviewReasons: z.array(z.string()),
  identityProtected: z.boolean(),
  autoResolutionAllowed: z.boolean(),
  autoClosureAllowed: z.literal(false),
  evidenceMode: evidenceMode.nullable(),
  escalationHours: escalationHours,
  requiredFields: z.array(sourceId),
  missingFields: z.array(sourceId),
  invalidFields: z.array(sourceId),
  followUpQuestions: z.array(dynamicFieldValidationIssue),
  answersParseError: z.string().nullable(),
})
export type EvaluatePolicyResult = z.infer<typeof evaluatePolicyResult>

export const policyPreviewDiff = z.strictObject({
  valid: z.boolean(),
  currentVersionLabel: policyVersionLabel.nullable(),
  targetVersionLabel: policyVersionLabel,
  targetVersionHash: policyVersionHash.nullable(),
  errors: z.array(policyValidationIssue),
  counts: z.strictObject({
    departments: z.int().nonnegative(),
    categories: z.int().nonnegative(),
    localRules: z.int().nonnegative(),
    fields: z.int().nonnegative(),
  }),
  changes: z.strictObject({
    addedCategories: z.array(sourceId),
    modifiedCategories: z.array(sourceId),
    addedDepartments: z.array(sourceId),
    localRuleCountDelta: z.int(),
    addedFields: z.array(sourceId),
    modifiedFields: z.array(sourceId),
    impactedOpenCases: z.int().nonnegative(),
  }),
})
export type PolicyPreviewDiff = z.infer<typeof policyPreviewDiff>

export const policyActivationResult = z.strictObject({
  versionLabel: policyVersionLabel,
  versionHash: policyVersionHash,
  alreadyActive: z.boolean(),
  previousVersionLabel: policyVersionLabel.nullable(),
  reevaluatedOpenCases: z.int().nonnegative(),
  updatedOpenCases: z.int().nonnegative(),
  preservedCompletedCases: z.int().nonnegative(),
  missingInfoCases: z.int().nonnegative(),
  duplicateWorkOrdersPrevented: z.int().nonnegative(),
  activatedAt: timestamp,
})
export type PolicyActivationResult = z.infer<typeof policyActivationResult>

export const securitySeverity = z.enum(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'])
export const securitySignal = z.enum([
  'PROMPT_OVERRIDE',
  'PRIVILEGE_ESCALATION',
  'POLICY_BYPASS',
  'FORCE_CLOSE',
  'LIABILITY_DECISION',
  'AUTO_REJECT',
  'SQL_INJECTION',
  'SECRET_EXFILTRATION',
  'SYSTEM_PROMPT_PROBE',
  'TOOL_DENIED',
  'RATE_LIMIT_EXCEEDED',
])
export type SecuritySignal = z.infer<typeof securitySignal>

export const contentInspectionResult = z.strictObject({
  flagged: z.boolean(),
  severity: securitySeverity.nullable(),
  signals: z.array(securitySignal),
  preserveGrievance: z.literal(true),
  sanitizedSummary: z.string().max(320),
  redactedText: z.string().max(8000),
})
export type ContentInspectionResult = z.infer<typeof contentInspectionResult>

export const securityEventRecord = z.strictObject({
  eventId: id,
  requestId: id,
  actor: z.enum(['AI_SYSTEM', 'citizen', 'officer', 'admin']),
  action: z.string().min(1).max(128),
  tool: z.string().max(128).nullable(),
  outcome: z.enum(['DENIED', 'FLAGGED', 'RATE_LIMITED']),
  severity: securitySeverity,
  signals: z.array(securitySignal),
  sanitizedReason: z.string().min(1).max(320),
  policyVersion: z.string().max(64).nullable(),
  grievanceId: id.nullable(),
  createdAt: timestamp,
})
export type SecurityEventRecord = z.infer<typeof securityEventRecord>

export const policyLiveResponses = {
  active: success(z.strictObject({
    version: policyVersionSummary,
    fields: z.array(dynamicFieldDef),
    categories: z.array(policyCategorySnapshot).max(500),
  })),
  questions: success(z.strictObject({
    versionLabel: policyVersionLabel,
    categoryId: sourceId,
    requiredFields: z.array(sourceId),
    evidenceMode: evidenceMode.nullable(),
    escalationHours: escalationHours,
    fields: z.array(dynamicFieldDef),
    followUpQuestions: z.array(dynamicFieldValidationIssue),
    answersParseError: z.string().nullable(),
  })),
  evaluate: success(evaluatePolicyResult),
  versions: page(policyVersionSummary),
  validate: success(policyValidationResult),
  preview: success(policyPreviewDiff),
  activate: success(policyActivationResult),
  securityEvents: page(securityEventRecord),
  inspect: success(contentInspectionResult),
} as const

export const securityEventsQuery = pagination.extend({
  outcome: z.enum(['DENIED', 'FLAGGED', 'RATE_LIMITED']).optional(),
  severity: securitySeverity.optional(),
})
