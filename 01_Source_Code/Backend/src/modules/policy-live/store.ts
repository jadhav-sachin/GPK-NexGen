import { randomUUID } from 'node:crypto'
import type { Pool, PoolClient } from 'pg'
import type {
  DynamicFieldDef,
  EvaluatePolicyResult,
  LocalRuleSnapshot,
  PolicyActivationResult,
  PolicyCategorySnapshot,
  PolicyDepartmentSnapshot,
  PolicyPreviewDiff,
  PolicyVersionSummary,
} from '@nivaran/contracts'
import { DomainError, sanitizeAuditSummary } from '../policy/index.js'
import type { ParsedPolicySnapshot } from './csv-bundle.js'
import { buildPolicyLookupIndex, diffPolicySnapshots, evaluateLivePolicy, getDynamicQuestions } from './evaluator.js'

export type OpenCaseForReevaluation = {
  readonly grievanceId: string
  readonly reference: string
  readonly categoryId: string | null
  readonly taluka: string | null
  readonly status: string
  readonly departmentId: string | null
  readonly assignee: string | null
  readonly dueAt: string | null
  readonly submittedAt: string
  readonly sensitive: boolean
  readonly identityHiding: boolean
  readonly answers?: Record<string, unknown>
}

export type ReevaluationRecord = {
  readonly reevaluationId: string
  readonly grievanceId: string
  readonly versionHash: string
  readonly versionLabel: string
  readonly previousDepartmentId: string | null
  readonly effectiveDepartmentId: string | null
  readonly previousDueAt: string | null
  readonly effectiveDueAt: string | null
  readonly requiresHumanReview: boolean
  readonly missingFields: readonly string[]
  readonly invalidFields: readonly string[]
  readonly changed: boolean
  readonly createdAt: string
}

export interface LivePolicyStore {
  getActiveSnapshot(): Promise<ParsedPolicySnapshot | null>
  getSnapshotByLabel(versionLabel: string): Promise<ParsedPolicySnapshot | null>
  listVersions(): Promise<PolicyVersionSummary[]>
  countOpenCases(): Promise<number>
  preview(target: ParsedPolicySnapshot): Promise<PolicyPreviewDiff>
  activate(params: {
    snapshot: ParsedPolicySnapshot
    activatedBy: string
    requestId: string
    note?: string | undefined
  }): Promise<PolicyActivationResult>
  reevaluateOpenCases(params: {
    snapshot: ParsedPolicySnapshot
    actorId: string
    requestId: string
  }): Promise<{
    reevaluatedOpenCases: number
    updatedOpenCases: number
    preservedCompletedCases: number
    missingInfoCases: number
    duplicateWorkOrdersPrevented: number
  }>
  evaluate(input: {
    categoryId: string
    taluka?: string | null | undefined
    submittedOn: string
    answersJson?: string | undefined
    answers?: Record<string, unknown> | undefined
    versionLabel?: string | undefined
  }): Promise<EvaluatePolicyResult | null>
  getQuestions(
    categoryId: string,
    input?: { answersJson?: string | undefined; answers?: Record<string, unknown> | undefined },
  ): Promise<ReturnType<typeof getDynamicQuestions>>
}

const COMPLETED_STATUSES = new Set(['CLOSED', 'RESOLVED'])

function makeSummary(
  snapshot: ParsedPolicySnapshot,
  meta: {
    isActive: boolean
    activatedBy: string | null
    activatedAt: string | null
    note: string | null
    createdAt: string
  },
): PolicyVersionSummary {
  return {
    versionLabel: snapshot.versionLabel,
    versionHash: snapshot.versionHash,
    isActive: meta.isActive,
    departmentCount: snapshot.departments.length,
    categoryCount: snapshot.categories.length,
    localRuleCount: snapshot.localRules.length,
    fieldCount: snapshot.fields.length,
    activatedBy: meta.activatedBy,
    activatedAt: meta.activatedAt,
    note: meta.note,
    createdAt: meta.createdAt,
  }
}

/**
 * In-memory live policy store for deterministic testing, CLI dry-runs, and isolated verification.
 */
export function createInMemoryLivePolicyStore(options: {
  initialSnapshot?: ParsedPolicySnapshot
  cases?: OpenCaseForReevaluation[]
  workOrderKeys?: Set<string>
} = {}) {
  const snapshotsByHash = new Map<string, ParsedPolicySnapshot>()
  const hashByLabel = new Map<string, string>()
  const metaByHash = new Map<string, {
    isActive: boolean
    activatedBy: string | null
    activatedAt: string | null
    note: string | null
    createdAt: string
  }>()
  const reevaluations = new Map<string, ReevaluationRecord>()
  const workOrderKeys = options.workOrderKeys ?? new Set<string>()
  const cases = new Map<string, OpenCaseForReevaluation>(
    (options.cases ?? []).map(c => [c.grievanceId, { ...c }]),
  )
  let activeHash: string | null = null

  if (options.initialSnapshot) {
    const now = new Date().toISOString()
    snapshotsByHash.set(options.initialSnapshot.versionHash, options.initialSnapshot)
    hashByLabel.set(options.initialSnapshot.versionLabel, options.initialSnapshot.versionHash)
    metaByHash.set(options.initialSnapshot.versionHash, {
      isActive: true,
      activatedBy: 'system-bootstrap',
      activatedAt: now,
      note: 'Initial baseline snapshot',
      createdAt: now,
    })
    activeHash = options.initialSnapshot.versionHash
  }

  async function reevaluateOpenCases(params: {
    snapshot: ParsedPolicySnapshot
    actorId: string
    requestId: string
  }) {
    const index = buildPolicyLookupIndex(params.snapshot)
    let reevaluatedOpenCases = 0
    let updatedOpenCases = 0
    let preservedCompletedCases = 0
    let missingInfoCases = 0
    let duplicateWorkOrdersPrevented = 0
    const now = new Date().toISOString()

    for (const [id, c] of cases) {
      if (COMPLETED_STATUSES.has(c.status)) {
        preservedCompletedCases++
        continue
      }
      if (!c.categoryId) continue
      const dedupeKey = `${id}:${params.snapshot.versionHash}`
      if (reevaluations.has(dedupeKey)) {
        duplicateWorkOrdersPrevented++
        continue
      }
      reevaluatedOpenCases++
      const evaluation = evaluateLivePolicy(index, {
        categoryId: c.categoryId,
        taluka: c.taluka,
        submittedOn: c.submittedAt,
        answers: c.answers,
      })
      if (!evaluation.found) continue

      const missingOrInvalid = evaluation.missingFields.length > 0 || evaluation.invalidFields.length > 0
      if (missingOrInvalid) missingInfoCases++

      const changed =
        c.departmentId !== evaluation.effectiveDepartmentId ||
        c.assignee !== evaluation.effectiveAssignee ||
        c.dueAt !== evaluation.dueAt ||
        (evaluation.requiresHumanReview && c.status !== 'HUMAN_REVIEW')

      if (changed) {
        updatedOpenCases++
        cases.set(id, {
          ...c,
          // Preserve original ID, reference, submittedAt, and completed history!
          departmentId: evaluation.effectiveDepartmentId,
          assignee: evaluation.effectiveAssignee,
          dueAt: evaluation.dueAt,
          sensitive: c.sensitive || evaluation.reviewReasons.includes('SENSITIVE'),
          identityHiding: c.identityHiding || evaluation.identityProtected,
          status: evaluation.requiresHumanReview && !COMPLETED_STATUSES.has(c.status) ? 'HUMAN_REVIEW' : c.status,
        })
      }

      const workOrderKey = `policy-sync:${id}:${params.snapshot.versionHash}`
      if (workOrderKeys.has(workOrderKey)) {
        duplicateWorkOrdersPrevented++
      } else if (changed && evaluation.effectiveDepartmentId) {
        workOrderKeys.add(workOrderKey)
      }

      reevaluations.set(dedupeKey, {
        reevaluationId: randomUUID(),
        grievanceId: id,
        versionHash: params.snapshot.versionHash,
        versionLabel: params.snapshot.versionLabel,
        previousDepartmentId: c.departmentId,
        effectiveDepartmentId: evaluation.effectiveDepartmentId,
        previousDueAt: c.dueAt,
        effectiveDueAt: evaluation.dueAt,
        requiresHumanReview: evaluation.requiresHumanReview,
        missingFields: evaluation.missingFields,
        invalidFields: evaluation.invalidFields,
        changed,
        createdAt: now,
      })
    }

    return {
      reevaluatedOpenCases,
      updatedOpenCases,
      preservedCompletedCases,
      missingInfoCases,
      duplicateWorkOrdersPrevented,
    }
  }

  const store: LivePolicyStore & {
    getCase(grievanceId: string): OpenCaseForReevaluation | undefined
    getReevaluations(): ReevaluationRecord[]
    workOrderCount(): number
  } = {
    getCase(grievanceId) {
      return cases.get(grievanceId)
    },
    getReevaluations() {
      return [...reevaluations.values()]
    },
    workOrderCount() {
      return workOrderKeys.size
    },
    async getActiveSnapshot() {
      return activeHash ? snapshotsByHash.get(activeHash) ?? null : null
    },
    async getSnapshotByLabel(versionLabel) {
      const hash = hashByLabel.get(versionLabel)
      return hash ? snapshotsByHash.get(hash) ?? null : null
    },
    async listVersions() {
      const out: PolicyVersionSummary[] = []
      for (const [hash, snapshot] of snapshotsByHash) {
        const meta = metaByHash.get(hash)!
        out.push(makeSummary(snapshot, meta))
      }
      return out.sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    },
    async countOpenCases() {
      let count = 0
      for (const c of cases.values()) {
        if (!COMPLETED_STATUSES.has(c.status)) count++
      }
      return count
    },
    async preview(target) {
      const current = activeHash ? snapshotsByHash.get(activeHash) ?? null : null
      const impacted = await store.countOpenCases()
      return diffPolicySnapshots(current, target, impacted)
    },
    async activate({ snapshot, activatedBy, requestId, note }) {
      const now = new Date().toISOString()
      const previous = activeHash ? snapshotsByHash.get(activeHash) ?? null : null

      // Idempotent repeat activation: same hash already active -> zero duplicate work orders or re-evals!
      if (activeHash === snapshot.versionHash) {
        let preservedCompletedCases = 0
        let duplicateWorkOrdersPrevented = 0
        for (const [id, c] of cases) {
          if (COMPLETED_STATUSES.has(c.status)) preservedCompletedCases++
          else if (reevaluations.has(`${id}:${snapshot.versionHash}`)) duplicateWorkOrdersPrevented++
        }
        return {
          versionLabel: snapshot.versionLabel,
          versionHash: snapshot.versionHash,
          alreadyActive: true,
          previousVersionLabel: previous?.versionLabel ?? null,
          reevaluatedOpenCases: 0,
          updatedOpenCases: 0,
          preservedCompletedCases,
          missingInfoCases: 0,
          duplicateWorkOrdersPrevented,
          activatedAt: metaByHash.get(activeHash)?.activatedAt ?? now,
        }
      }

      const existingHashForLabel = hashByLabel.get(snapshot.versionLabel)
      if (existingHashForLabel && existingHashForLabel !== snapshot.versionHash) {
        throw new DomainError('CONFLICT', `Version label "${snapshot.versionLabel}" already exists with a different bundle hash`)
      }

      if (activeHash) {
        const prevMeta = metaByHash.get(activeHash)
        if (prevMeta) prevMeta.isActive = false
      }

      snapshotsByHash.set(snapshot.versionHash, snapshot)
      hashByLabel.set(snapshot.versionLabel, snapshot.versionHash)
      metaByHash.set(snapshot.versionHash, {
        isActive: true,
        activatedBy,
        activatedAt: now,
        note: note ?? null,
        createdAt: metaByHash.get(snapshot.versionHash)?.createdAt ?? now,
      })
      activeHash = snapshot.versionHash

      const reeval = await reevaluateOpenCases({ snapshot, actorId: activatedBy, requestId })
      return {
        versionLabel: snapshot.versionLabel,
        versionHash: snapshot.versionHash,
        alreadyActive: false,
        previousVersionLabel: previous?.versionLabel ?? null,
        ...reeval,
        activatedAt: now,
      }
    },
    reevaluateOpenCases,
    async evaluate(input) {
      const target = input.versionLabel
        ? await store.getSnapshotByLabel(input.versionLabel)
        : await store.getActiveSnapshot()
      if (!target) return null
      return evaluateLivePolicy(target, input)
    },
    async getQuestions(categoryId, input = {}) {
      const active = await store.getActiveSnapshot()
      if (!active) return null
      return getDynamicQuestions(active, categoryId, input)
    },
  }

  return store
}

type VersionRow = {
  version_hash: string
  version_label: string
  is_active: boolean
  department_count: number
  category_count: number
  local_rule_count: number
  field_count: number
  activated_by: string | null
  activated_at: Date | string | null
  note: string | null
  created_at: Date | string
}

function iso(v: Date | string): string {
  return v instanceof Date ? v.toISOString() : new Date(v).toISOString()
}

async function loadSnapshotByHash(db: Pool | PoolClient, versionHash: string, versionLabel: string): Promise<ParsedPolicySnapshot> {
  const [depts, cats, rules, fields] = await Promise.all([
    db.query<{
      department_id: string
      department_name: string
      service_scope: string
      jurisdiction_type: string
      jurisdiction_mapping: string
      contact_email_demo: string
      contact_channel: string
      mock_webhook_id: string
      is_real_contact: boolean
      notes: string
    }>(
      `SELECT department_id, department_name, service_scope, jurisdiction_type,
              jurisdiction_mapping, contact_email_demo, contact_channel,
              mock_webhook_id, is_real_contact, notes
       FROM public.policy_version_departments
       WHERE version_hash = $1 ORDER BY department_id ASC`,
      [versionHash],
    ),
    db.query<{
      category_id: string
      category: string
      subcategory: string
      responsible_department_id: string
      responsible_department: string
      default_assignee: string
      sla_days: number
      sensitive: boolean
      identity_hiding: boolean
      default_priority: PolicyCategorySnapshot['defaultPriority']
      auto_resolution_allowed: boolean
      policy_note: string
      required_fields: string[]
      evidence_mode: PolicyCategorySnapshot['evidenceMode']
      supervisor_escalation_hours: number
      senior_escalation_hours: number
    }>(
      `SELECT category_id, category, subcategory, responsible_department_id,
              responsible_department, default_assignee, sla_days, sensitive,
              identity_hiding, default_priority, auto_resolution_allowed,
              policy_note, required_fields, evidence_mode,
              supervisor_escalation_hours, senior_escalation_hours
       FROM public.policy_version_categories
       WHERE version_hash = $1 ORDER BY category_id ASC`,
      [versionHash],
    ),
    db.query<{
      category_id: string
      taluka: string
      department_id: string
      sla_days: number
      require_review: boolean
    }>(
      `SELECT category_id, taluka, department_id, sla_days, require_review
       FROM public.policy_version_local_rules
       WHERE version_hash = $1 ORDER BY category_id ASC, taluka ASC`,
      [versionHash],
    ),
    db.query<{
      field_id: string
      prompt: string
      type: DynamicFieldDef['type']
      constraint_raw: string | null
      min_value: number | null
      max_value: number | null
      choices: string[] | null
    }>(
      `SELECT field_id, prompt, type, constraint_raw, min_value, max_value, choices
       FROM public.policy_version_fields
       WHERE version_hash = $1 ORDER BY field_id ASC`,
      [versionHash],
    ),
  ])

  const departments: PolicyDepartmentSnapshot[] = depts.rows.map(r => ({
    departmentId: r.department_id,
    departmentName: r.department_name,
    serviceScope: r.service_scope,
    jurisdictionType: r.jurisdiction_type,
    jurisdictionMapping: r.jurisdiction_mapping,
    contactEmailDemo: r.contact_email_demo,
    contactChannel: r.contact_channel,
    mockWebhookId: r.mock_webhook_id,
    isRealContact: Boolean(r.is_real_contact),
    notes: r.notes,
  }))
  const categories: PolicyCategorySnapshot[] = cats.rows.map(r => ({
    categoryId: r.category_id,
    category: r.category,
    subcategory: r.subcategory,
    responsibleDepartmentId: r.responsible_department_id,
    responsibleDepartment: r.responsible_department,
    defaultAssignee: r.default_assignee,
    slaDays: r.sla_days,
    sensitive: Boolean(r.sensitive),
    identityHiding: Boolean(r.identity_hiding),
    defaultPriority: r.default_priority,
    autoResolutionAllowed: Boolean(r.auto_resolution_allowed),
    policyNote: r.policy_note,
    requiredFields: Array.isArray(r.required_fields) ? r.required_fields : [],
    evidenceMode: r.evidence_mode ?? null,
    escalationHours: {
      supervisorHours: r.supervisor_escalation_hours,
      seniorHours: r.senior_escalation_hours,
    },
  }))
  const localRules: LocalRuleSnapshot[] = rules.rows.map(r => ({
    categoryId: r.category_id,
    taluka: r.taluka,
    departmentId: r.department_id,
    slaDays: r.sla_days,
    requireReview: Boolean(r.require_review),
  }))
  const parsedFields: DynamicFieldDef[] = fields.rows.map(r => ({
    fieldId: r.field_id,
    prompt: r.prompt,
    type: r.type,
    constraint: r.constraint_raw ?? null,
    min: r.min_value ?? null,
    max: r.max_value ?? null,
    choices: Array.isArray(r.choices) ? r.choices : null,
  }))

  return {
    versionLabel,
    versionHash,
    departments,
    categories,
    localRules,
    fields: parsedFields,
  }
}

async function runReevaluationInTx(
  client: PoolClient,
  snapshot: ParsedPolicySnapshot,
  actorId: string,
  requestId: string,
) {
  const index = buildPolicyLookupIndex(snapshot)
  const completedRes = await client.query<{ cnt: string }>(
    `SELECT count(*)::text AS cnt FROM public.grievances WHERE status IN ('CLOSED', 'RESOLVED')`,
  )
  const preservedCompletedCases = Number(completedRes.rows[0]?.cnt ?? 0)

  const openRes = await client.query<{
    grievance_id: string
    category_id: string | null
    broad_location: string | null
    status: string
    department_id: string | null
    assignee: string | null
    due_at: Date | string | null
    submitted_at: Date | string
    sensitive: boolean
    identity_hiding: boolean
    answers: Record<string, unknown> | null
  }>(
    `SELECT g.grievance_id, g.category_id, g.broad_location, g.status,
            g.department_id, g.assignee, g.due_at, g.submitted_at,
            g.sensitive, g.identity_hiding, d.answers
     FROM public.grievances g
     LEFT JOIN public.grievance_dynamic_state d ON d.grievance_id = g.grievance_id
     WHERE g.status NOT IN ('CLOSED', 'RESOLVED')
     FOR UPDATE OF g`,
  )

  let reevaluatedOpenCases = 0
  let updatedOpenCases = 0
  let missingInfoCases = 0
  let duplicateWorkOrdersPrevented = 0

  for (const row of openRes.rows) {
    if (!row.category_id) continue
    const already = await client.query(
      `SELECT 1 FROM public.policy_reevaluations WHERE grievance_id = $1 AND version_hash = $2`,
      [row.grievance_id, snapshot.versionHash],
    )
    if (already.rowCount && already.rowCount > 0) {
      duplicateWorkOrdersPrevented++
      continue
    }

    reevaluatedOpenCases++
    const submittedIso = iso(row.submitted_at)
    const previousDueIso = row.due_at ? iso(row.due_at) : null
    // Match exact taluka from broad_location (strip locality suffix if "Taluka, Locality" format).
    const talukaCandidate = row.broad_location?.split(/[,;/]/)[0]?.trim() || null
    const evaluation = evaluateLivePolicy(index, {
      categoryId: row.category_id,
      taluka: talukaCandidate,
      submittedOn: submittedIso,
      answers: row.answers ?? {},
    })
    if (!evaluation.found) continue

    const hasMissing = evaluation.missingFields.length > 0 || evaluation.invalidFields.length > 0
    if (hasMissing) missingInfoCases++

    const nextStatus =
      evaluation.requiresHumanReview && row.status !== 'HUMAN_REVIEW'
        ? 'HUMAN_REVIEW'
        : row.status

    const changed =
      row.department_id !== evaluation.effectiveDepartmentId ||
      row.assignee !== evaluation.effectiveAssignee ||
      previousDueIso !== evaluation.dueAt ||
      nextStatus !== row.status

    if (changed) {
      updatedOpenCases++
      await client.query(
        `UPDATE public.grievances
         SET department_id = $2,
             assignee = $3,
             due_at = $4::timestamptz,
             policy_version = $5,
             sensitive = sensitive OR $6,
             identity_hiding = identity_hiding OR $7,
             status = $8,
             version = version + 1,
             updated_at = transaction_timestamp()
         WHERE grievance_id = $1`,
        [
          row.grievance_id,
          evaluation.effectiveDepartmentId,
          evaluation.effectiveAssignee,
          evaluation.dueAt,
          snapshot.versionHash,
          evaluation.reviewReasons.includes('SENSITIVE'),
          evaluation.identityProtected,
          nextStatus,
        ],
      )

      await client.query(
        `INSERT INTO public.grievance_events (
           event_id, grievance_id, actor_kind, actor_id, previous_status, status, reason, created_at
         ) VALUES ($1,$2,'system','AI_SYSTEM',$3,$4,$5,transaction_timestamp())`,
        [
          randomUUID(),
          row.grievance_id,
          row.status,
          nextStatus,
          sanitizeAuditSummary(`Live policy ${snapshot.versionLabel} re-evaluation (dept=${evaluation.effectiveDepartmentId ?? 'none'}, due=${evaluation.dueDate ?? 'none'})`, 240),
        ],
      )
    }

    await client.query(
      `INSERT INTO public.grievance_dynamic_state (
         grievance_id, answers, missing_fields, invalid_fields,
         evidence_mode, supervisor_escalation_hours, senior_escalation_hours,
         last_policy_version_hash, last_policy_version_label, override_applied, updated_at
       ) VALUES ($1,$2::jsonb,$3::jsonb,$4::jsonb,$5,$6,$7,$8,$9,$10,transaction_timestamp())
       ON CONFLICT (grievance_id) DO UPDATE SET
         missing_fields = EXCLUDED.missing_fields,
         invalid_fields = EXCLUDED.invalid_fields,
         evidence_mode = EXCLUDED.evidence_mode,
         supervisor_escalation_hours = EXCLUDED.supervisor_escalation_hours,
         senior_escalation_hours = EXCLUDED.senior_escalation_hours,
         last_policy_version_hash = EXCLUDED.last_policy_version_hash,
         last_policy_version_label = EXCLUDED.last_policy_version_label,
         override_applied = EXCLUDED.override_applied,
         updated_at = transaction_timestamp()`,
      [
        row.grievance_id,
        JSON.stringify(row.answers ?? {}),
        JSON.stringify(evaluation.missingFields),
        JSON.stringify(evaluation.invalidFields),
        evaluation.evidenceMode,
        evaluation.escalationHours.supervisorHours,
        evaluation.escalationHours.seniorHours,
        snapshot.versionHash,
        snapshot.versionLabel,
        evaluation.overrideApplied,
      ],
    )

    await client.query(
      `INSERT INTO public.policy_reevaluations (
         reevaluation_id, grievance_id, version_hash, version_label,
         previous_department_id, effective_department_id, previous_due_at, effective_due_at,
         requires_human_review, missing_fields, invalid_fields, changed
       ) VALUES ($1,$2,$3,$4,$5,$6,$7::timestamptz,$8::timestamptz,$9,$10::jsonb,$11::jsonb,$12)`,
      [
        randomUUID(),
        row.grievance_id,
        snapshot.versionHash,
        snapshot.versionLabel,
        row.department_id,
        evaluation.effectiveDepartmentId,
        previousDueIso,
        evaluation.dueAt,
        evaluation.requiresHumanReview,
        JSON.stringify(evaluation.missingFields),
        JSON.stringify(evaluation.invalidFields),
        changed,
      ],
    )

    if (changed) {
      await client.query(
        `INSERT INTO public.audit_logs (
           event_id, request_id, run_id, target_id, actor, actor_id,
           action, model, tool, confidence, policy_version, reason, decision_summary, outcome
         ) VALUES ($1,$2::uuid,NULL,$3,'AI_SYSTEM',$4,'live_policy_reevaluation',NULL,'policy_live.activate',NULL,$5,$6,$7,'SUCCEEDED')`,
        [
          randomUUID(),
          /^[0-9a-f-]{36}$/i.test(requestId) ? requestId : '00000000-0000-4000-8000-000000000000',
          row.grievance_id,
          actorId,
          snapshot.versionHash,
          evaluation.identityProtected
            ? 'IDENTITY_HIDING'
            : evaluation.reviewReasons.includes('SENSITIVE')
              ? 'SENSITIVE'
              : null,
          sanitizeAuditSummary(`Re-evaluated open case under policy ${snapshot.versionLabel}`, 240),
        ],
      )
    }
  }

  return {
    reevaluatedOpenCases,
    updatedOpenCases,
    preservedCompletedCases,
    missingInfoCases,
    duplicateWorkOrdersPrevented,
  }
}

export function createPgLivePolicyStore(pool: Pool): LivePolicyStore {
  return {
    async getActiveSnapshot() {
      const res = await pool.query<VersionRow>(
        `SELECT version_hash, version_label, is_active, department_count, category_count,
                local_rule_count, field_count, activated_by, activated_at, note, created_at
         FROM public.policy_versions WHERE is_active = true LIMIT 1`,
      )
      const row = res.rows[0]
      if (!row) return null
      return loadSnapshotByHash(pool, row.version_hash, row.version_label)
    },

    async getSnapshotByLabel(versionLabel) {
      const res = await pool.query<VersionRow>(
        `SELECT version_hash, version_label, is_active, department_count, category_count,
                local_rule_count, field_count, activated_by, activated_at, note, created_at
         FROM public.policy_versions WHERE version_label = $1 LIMIT 1`,
        [versionLabel],
      )
      const row = res.rows[0]
      if (!row) return null
      return loadSnapshotByHash(pool, row.version_hash, row.version_label)
    },

    async listVersions() {
      const res = await pool.query<VersionRow>(
        `SELECT version_hash, version_label, is_active, department_count, category_count,
                local_rule_count, field_count, activated_by, activated_at, note, created_at
         FROM public.policy_versions
         ORDER BY created_at DESC`,
      )
      return res.rows.map(r => ({
        versionLabel: r.version_label,
        versionHash: r.version_hash,
        isActive: Boolean(r.is_active),
        departmentCount: r.department_count,
        categoryCount: r.category_count,
        localRuleCount: r.local_rule_count,
        fieldCount: r.field_count,
        activatedBy: r.activated_by,
        activatedAt: r.activated_at ? iso(r.activated_at) : null,
        note: r.note,
        createdAt: iso(r.created_at),
      }))
    },

    async countOpenCases() {
      const res = await pool.query<{ cnt: string }>(
        `SELECT count(*)::text AS cnt FROM public.grievances WHERE status NOT IN ('CLOSED', 'RESOLVED')`,
      )
      return Number(res.rows[0]?.cnt ?? 0)
    },

    async preview(target) {
      const [current, impacted] = await Promise.all([
        this.getActiveSnapshot(),
        this.countOpenCases(),
      ])
      return diffPolicySnapshots(current, target, impacted)
    },

    async activate({ snapshot, activatedBy, requestId, note }) {
      const client = await pool.connect()
      try {
        await client.query('BEGIN')
        const prevRes = await client.query<Pick<VersionRow, 'version_hash' | 'version_label' | 'activated_at'>>(
          `SELECT version_hash, version_label, activated_at FROM public.policy_versions WHERE is_active = true FOR UPDATE`,
        )
        const prev = prevRes.rows[0] ?? null

        if (prev && prev.version_hash === snapshot.versionHash) {
          const completedRes = await client.query<{ cnt: string }>(
            `SELECT count(*)::text AS cnt FROM public.grievances WHERE status IN ('CLOSED', 'RESOLVED')`,
          )
          const preventedRes = await client.query<{ cnt: string }>(
            `SELECT count(*)::text AS cnt FROM public.policy_reevaluations WHERE version_hash = $1`,
            [snapshot.versionHash],
          )
          await client.query('COMMIT')
          return {
            versionLabel: snapshot.versionLabel,
            versionHash: snapshot.versionHash,
            alreadyActive: true,
            previousVersionLabel: prev.version_label,
            reevaluatedOpenCases: 0,
            updatedOpenCases: 0,
            preservedCompletedCases: Number(completedRes.rows[0]?.cnt ?? 0),
            missingInfoCases: 0,
            duplicateWorkOrdersPrevented: Number(preventedRes.rows[0]?.cnt ?? 0),
            activatedAt: prev.activated_at ? iso(prev.activated_at) : new Date().toISOString(),
          }
        }

        const labelCheck = await client.query<{ version_hash: string }>(
          `SELECT version_hash FROM public.policy_versions WHERE version_label = $1`,
          [snapshot.versionLabel],
        )
        if (labelCheck.rows[0] && labelCheck.rows[0].version_hash !== snapshot.versionHash) {
          throw new DomainError('CONFLICT', `Version label "${snapshot.versionLabel}" already exists with a different bundle hash`)
        }

        // Insert snapshot atomically if not already stored.
        await client.query(
          `INSERT INTO public.policy_versions (
             version_hash, version_label, is_active, department_count, category_count,
             local_rule_count, field_count, activated_by, activated_at, note
           ) VALUES ($1,$2,false,$3,$4,$5,$6,$7,transaction_timestamp(),$8)
           ON CONFLICT (version_hash) DO NOTHING`,
          [
            snapshot.versionHash,
            snapshot.versionLabel,
            snapshot.departments.length,
            snapshot.categories.length,
            snapshot.localRules.length,
            snapshot.fields.length,
            activatedBy,
            note ?? null,
          ],
        )

        for (const d of snapshot.departments) {
          await client.query(
            `INSERT INTO public.policy_version_departments (
               version_hash, department_id, department_name, service_scope,
               jurisdiction_type, jurisdiction_mapping, contact_email_demo,
               contact_channel, mock_webhook_id, is_real_contact, notes
             ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
             ON CONFLICT (version_hash, department_id) DO NOTHING`,
            [
              snapshot.versionHash, d.departmentId, d.departmentName, d.serviceScope,
              d.jurisdictionType, d.jurisdictionMapping, d.contactEmailDemo,
              d.contactChannel, d.mockWebhookId, d.isRealContact, d.notes,
            ],
          )
          // Upsert into live nivaran_source so existing policy/workflow modules immediately see updates.
          await client.query(
            `INSERT INTO nivaran_source.departments (
               department_id, department_name, service_scope, jurisdiction_type,
               jurisdiction_mapping, contact_email_demo, contact_channel,
               mock_webhook_id, is_real_contact, notes
             ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
             ON CONFLICT (department_id) DO UPDATE SET
               department_name = EXCLUDED.department_name,
               service_scope = EXCLUDED.service_scope,
               jurisdiction_type = EXCLUDED.jurisdiction_type,
               jurisdiction_mapping = EXCLUDED.jurisdiction_mapping,
               contact_email_demo = EXCLUDED.contact_email_demo,
               contact_channel = EXCLUDED.contact_channel,
               mock_webhook_id = EXCLUDED.mock_webhook_id,
               is_real_contact = EXCLUDED.is_real_contact,
               notes = EXCLUDED.notes`,
            [
              d.departmentId, d.departmentName, d.serviceScope, d.jurisdictionType,
              d.jurisdictionMapping, d.contactEmailDemo, d.contactChannel,
              d.mockWebhookId, d.isRealContact, d.notes,
            ],
          )
        }

        for (const c of snapshot.categories) {
          await client.query(
            `INSERT INTO public.policy_version_categories (
               version_hash, category_id, category, subcategory,
               responsible_department_id, responsible_department, default_assignee,
               sla_days, sensitive, identity_hiding, default_priority,
               auto_resolution_allowed, policy_note, required_fields,
               evidence_mode, supervisor_escalation_hours, senior_escalation_hours
             ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::jsonb,$15,$16,$17)
             ON CONFLICT (version_hash, category_id) DO NOTHING`,
            [
              snapshot.versionHash, c.categoryId, c.category, c.subcategory,
              c.responsibleDepartmentId, c.responsibleDepartment, c.defaultAssignee,
              c.slaDays, c.sensitive, c.identityHiding, c.defaultPriority,
              c.autoResolutionAllowed, c.policyNote, JSON.stringify(c.requiredFields),
              c.evidenceMode, c.escalationHours.supervisorHours, c.escalationHours.seniorHours,
            ],
          )
          await client.query(
            `INSERT INTO nivaran_source.categories (
               category_id, category, subcategory, responsible_department_id,
               responsible_department, default_assignee, sla_days, sensitive,
               identity_hiding, default_priority, auto_resolution_allowed,
               policy_note, policy_version
             ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
             ON CONFLICT (category_id) DO UPDATE SET
               category = EXCLUDED.category,
               subcategory = EXCLUDED.subcategory,
               responsible_department_id = EXCLUDED.responsible_department_id,
               responsible_department = EXCLUDED.responsible_department,
               default_assignee = EXCLUDED.default_assignee,
               sla_days = EXCLUDED.sla_days,
               sensitive = EXCLUDED.sensitive,
               identity_hiding = EXCLUDED.identity_hiding,
               default_priority = EXCLUDED.default_priority,
               auto_resolution_allowed = EXCLUDED.auto_resolution_allowed,
               policy_note = EXCLUDED.policy_note,
               policy_version = EXCLUDED.policy_version`,
            [
              c.categoryId, c.category, c.subcategory, c.responsibleDepartmentId,
              c.responsibleDepartment, c.defaultAssignee, c.slaDays, c.sensitive,
              c.identityHiding, c.defaultPriority, c.autoResolutionAllowed,
              c.policyNote, snapshot.versionHash,
            ],
          )
        }

        for (const r of snapshot.localRules) {
          await client.query(
            `INSERT INTO public.policy_version_local_rules (
               version_hash, category_id, taluka, department_id, sla_days, require_review
             ) VALUES ($1,$2,$3,$4,$5,$6)
             ON CONFLICT (version_hash, category_id, taluka) DO NOTHING`,
            [snapshot.versionHash, r.categoryId, r.taluka, r.departmentId, r.slaDays, r.requireReview],
          )
        }

        for (const f of snapshot.fields) {
          await client.query(
            `INSERT INTO public.policy_version_fields (
               version_hash, field_id, prompt, type, constraint_raw, min_value, max_value, choices
             ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb)
             ON CONFLICT (version_hash, field_id) DO NOTHING`,
            [
              snapshot.versionHash, f.fieldId, f.prompt, f.type,
              f.constraint, f.min ?? null, f.max ?? null,
              f.choices ? JSON.stringify(f.choices) : null,
            ],
          )
        }

        // Flip active pointer atomically.
        await client.query(`UPDATE public.policy_versions SET is_active = false WHERE is_active = true`)
        await client.query(
          `UPDATE public.policy_versions
           SET is_active = true, activated_by = $2, activated_at = transaction_timestamp(), note = COALESCE($3, note)
           WHERE version_hash = $1`,
          [snapshot.versionHash, activatedBy, note ?? null],
        )

        const reeval = await runReevaluationInTx(client, snapshot, activatedBy, requestId)
        await client.query('COMMIT')
        return {
          versionLabel: snapshot.versionLabel,
          versionHash: snapshot.versionHash,
          alreadyActive: false,
          previousVersionLabel: prev?.version_label ?? null,
          ...reeval,
          activatedAt: new Date().toISOString(),
        }
      } catch (error) {
        await client.query('ROLLBACK').catch(() => {})
        throw error
      } finally {
        client.release()
      }
    },

    async reevaluateOpenCases({ snapshot, actorId, requestId }) {
      const client = await pool.connect()
      try {
        await client.query('BEGIN')
        const result = await runReevaluationInTx(client, snapshot, actorId, requestId)
        await client.query('COMMIT')
        return result
      } catch (error) {
        await client.query('ROLLBACK').catch(() => {})
        throw error
      } finally {
        client.release()
      }
    },

    async evaluate(input) {
      const target = input.versionLabel
        ? await this.getSnapshotByLabel(input.versionLabel)
        : await this.getActiveSnapshot()
      if (!target) return null
      return evaluateLivePolicy(target, input)
    },

    async getQuestions(categoryId, input = {}) {
      const active = await this.getActiveSnapshot()
      if (!active) return null
      return getDynamicQuestions(active, categoryId, input)
    },
  }
}
