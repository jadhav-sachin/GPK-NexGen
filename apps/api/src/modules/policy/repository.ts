import type { Pool, PoolClient } from 'pg'
import { z } from 'zod'
import { categoryPolicy, department } from '@nivaran/contracts'
import { decodeTimeCursor, DomainError, encodeTimeCursor } from './errors.js'
import type { CategoryPolicy } from './evaluator.js'

export type Department = z.infer<typeof department>

export type DepartmentDetail = Department & {
  readonly serviceScope: string
  readonly jurisdictionType: string
  readonly jurisdictionMapping: string
  readonly contactChannel: string
  readonly mockWebhookId: string
  readonly isRealContact: boolean
}

export interface PolicyRepository {
  listCategories(input: { cursor?: string | undefined; limit: number }): Promise<{
    items: CategoryPolicy[]
    nextCursor: string | null
  }>
  getCategoryById(categoryId: string): Promise<CategoryPolicy | null>
  listDepartments(input: { cursor?: string | undefined; limit: number }): Promise<{
    items: Department[]
    nextCursor: string | null
  }>
  getDepartmentById(departmentId: string): Promise<DepartmentDetail | null>
}

type CategoryRow = {
  category_id: string
  category: string
  subcategory: string
  responsible_department_id: string
  default_assignee: string
  sla_days: number
  default_priority: string
  sensitive: boolean
  identity_hiding: boolean
  auto_resolution_allowed: boolean
  policy_note: string
  policy_version: string
}

type DepartmentRow = {
  department_id: string
  department_name: string
  service_scope: string
  jurisdiction_type: string
  jurisdiction_mapping: string
  contact_channel: string
  mock_webhook_id: string
  is_real_contact: boolean
}

function mapCategory(row: CategoryRow): CategoryPolicy | null {
  const parsed = categoryPolicy.safeParse({
    categoryId: row.category_id,
    category: row.category,
    subcategory: row.subcategory,
    responsibleDepartmentId: row.responsible_department_id,
    defaultAssignee: row.default_assignee,
    slaDays: row.sla_days,
    defaultPriority: row.default_priority,
    sensitive: row.sensitive,
    identityHiding: row.identity_hiding,
    autoResolutionAllowed: row.auto_resolution_allowed,
    policyNote: row.policy_note,
    policyVersion: row.policy_version,
  })
  return parsed.success ? parsed.data : null
}

function mapDepartmentDetail(row: DepartmentRow): DepartmentDetail | null {
  const base = department.safeParse({
    departmentId: row.department_id,
    departmentName: row.department_name,
  })
  if (!base.success) return null
  return {
    ...base.data,
    serviceScope: row.service_scope,
    jurisdictionType: row.jurisdiction_type,
    jurisdictionMapping: row.jurisdiction_mapping,
    contactChannel: row.contact_channel,
    mockWebhookId: row.mock_webhook_id,
    isRealContact: Boolean(row.is_real_contact),
  }
}

type Queryable = Pick<Pool | PoolClient, 'query'>

export function createPgPolicyRepository(db: Queryable): PolicyRepository {
  return {
    async listCategories({ cursor, limit }) {
      const decoded = cursor ? decodeTimeCursor(cursor) : null
      if (cursor && !decoded) throw new DomainError('VALIDATION', 'Invalid pagination cursor')
      const rows = await db.query<CategoryRow>(
        `SELECT category_id, category, subcategory, responsible_department_id,
                default_assignee, sla_days, default_priority, sensitive,
                identity_hiding, auto_resolution_allowed, policy_note, policy_version
         FROM nivaran_source.categories
         WHERE ($1::text IS NULL OR category_id > $1)
         ORDER BY category_id ASC
         LIMIT $2`,
        [decoded?.id ?? null, limit + 1],
      )
      const hasMore = rows.rows.length > limit
      const slice = hasMore ? rows.rows.slice(0, limit) : rows.rows
      const items = slice.map(mapCategory).filter((c): c is CategoryPolicy => c !== null)
      const last = items[items.length - 1]
      return {
        items,
        nextCursor: hasMore && last ? encodeTimeCursor('', last.categoryId) : null,
      }
    },

    async getCategoryById(categoryId: string) {
      const rows = await db.query<CategoryRow>(
        `SELECT category_id, category, subcategory, responsible_department_id,
                default_assignee, sla_days, default_priority, sensitive,
                identity_hiding, auto_resolution_allowed, policy_note, policy_version
         FROM nivaran_source.categories
         WHERE category_id = $1`,
        [categoryId],
      )
      const row = rows.rows[0]
      return row ? mapCategory(row) : null
    },

    async listDepartments({ cursor, limit }) {
      const decoded = cursor ? decodeTimeCursor(cursor) : null
      if (cursor && !decoded) throw new DomainError('VALIDATION', 'Invalid pagination cursor')
      const rows = await db.query<Pick<DepartmentRow, 'department_id' | 'department_name'>>(
        `SELECT department_id, department_name
         FROM nivaran_source.departments
         WHERE ($1::text IS NULL OR department_id > $1)
         ORDER BY department_id ASC
         LIMIT $2`,
        [decoded?.id ?? null, limit + 1],
      )
      const hasMore = rows.rows.length > limit
      const slice = hasMore ? rows.rows.slice(0, limit) : rows.rows
      const items = slice.map(r => department.parse({
        departmentId: r.department_id,
        departmentName: r.department_name,
      }))
      const last = items[items.length - 1]
      return {
        items,
        nextCursor: hasMore && last ? encodeTimeCursor('', last.departmentId) : null,
      }
    },

    async getDepartmentById(departmentId: string) {
      const rows = await db.query<DepartmentRow>(
        `SELECT department_id, department_name, service_scope, jurisdiction_type,
                jurisdiction_mapping, contact_channel, mock_webhook_id, is_real_contact
         FROM nivaran_source.departments
         WHERE department_id = $1`,
        [departmentId],
      )
      const row = rows.rows[0]
      return row ? mapDepartmentDetail(row) : null
    },
  }
}

export function createInMemoryPolicyRepository(seed: {
  categories?: CategoryPolicy[]
  departments?: DepartmentDetail[]
} = {}): PolicyRepository & {
  upsertCategory(policy: CategoryPolicy): void
  upsertDepartment(dept: DepartmentDetail): void
} {
  const categories = new Map((seed.categories ?? []).map(c => [c.categoryId, c]))
  const departments = new Map((seed.departments ?? []).map(d => [d.departmentId, d]))

  return {
    upsertCategory(policy) {
      categories.set(policy.categoryId, policy)
    },
    upsertDepartment(dept) {
      departments.set(dept.departmentId, dept)
    },
    async listCategories({ cursor, limit }) {
      const decoded = cursor ? decodeTimeCursor(cursor) : null
      if (cursor && !decoded) throw new DomainError('VALIDATION', 'Invalid pagination cursor')
      const sorted = [...categories.values()]
        .sort((a, b) => a.categoryId.localeCompare(b.categoryId))
        .filter(c => !decoded || c.categoryId > decoded.id)
      const hasMore = sorted.length > limit
      const items = sorted.slice(0, limit)
      const last = items[items.length - 1]
      return { items, nextCursor: hasMore && last ? encodeTimeCursor('', last.categoryId) : null }
    },
    async getCategoryById(categoryId) {
      return categories.get(categoryId) ?? null
    },
    async listDepartments({ cursor, limit }) {
      const decoded = cursor ? decodeTimeCursor(cursor) : null
      if (cursor && !decoded) throw new DomainError('VALIDATION', 'Invalid pagination cursor')
      const sorted = [...departments.values()]
        .sort((a, b) => a.departmentId.localeCompare(b.departmentId))
        .filter(d => !decoded || d.departmentId > decoded.id)
      const hasMore = sorted.length > limit
      const items = sorted.slice(0, limit).map(d => ({
        departmentId: d.departmentId,
        departmentName: d.departmentName,
      }))
      const last = items[items.length - 1]
      return { items, nextCursor: hasMore && last ? encodeTimeCursor('', last.departmentId) : null }
    },
    async getDepartmentById(departmentId) {
      return departments.get(departmentId) ?? null
    },
  }
}

export function isJurisdictionCompatible(dept: DepartmentDetail, broadLocation: string | null): boolean {
  if (!broadLocation || !broadLocation.trim()) return false
  const mapping = dept.jurisdictionMapping.trim().toLowerCase()
  if (!mapping) return false
  if (mapping.includes('all') || mapping.includes('district')) return true
  const tokens = mapping.split(/[,;|/]+/).map(t => t.trim()).filter(Boolean)
  const normalizedLocation = broadLocation.trim().toLowerCase()
  return tokens.some(token => normalizedLocation.includes(token) || token.includes(normalizedLocation))
}
