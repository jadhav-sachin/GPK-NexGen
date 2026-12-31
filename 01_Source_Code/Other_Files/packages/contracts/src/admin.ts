import { z } from 'zod'
import { id, language, sourceId, text, timestamp } from './common.js'
import { operationalLevel } from './auth.js'

export const employeeRecord = z.strictObject({
  userId: id,
  displayName: text.nullable(),
  role: z.enum(['officer', 'admin']),
  departmentId: sourceId.nullable(),
  operationalLevel,
  canReviewUnassigned: z.boolean(),
  canAccessProtectedIdentity: z.boolean(),
  active: z.boolean(),
  preferredLanguage: language,
  provisionedBy: text,
  assignedGrievanceCount: z.int().nonnegative(),
  escalatedCount: z.int().nonnegative(),
  createdAt: timestamp.nullable(),
  updatedAt: timestamp.nullable(),
})
export type EmployeeRecord = z.infer<typeof employeeRecord>

export const employeesQuery = z.strictObject({
  departmentId: sourceId.optional(),
  operationalLevel: operationalLevel.optional(),
  active: z.enum(['true', 'false']).optional(),
  search: z.string().trim().max(120).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(100),
})

export const provisionEmployeeInput = z.strictObject({
  userId: id.optional(),
  email: z.email().max(254).optional(),
  displayName: z.string().trim().min(1).max(120).nullable().optional(),
  role: z.enum(['officer', 'admin']),
  departmentId: sourceId.nullable().optional(),
  operationalLevel: operationalLevel.default('DUTY_OFFICER'),
  canReviewUnassigned: z.boolean().default(false),
  canAccessProtectedIdentity: z.boolean().default(false),
  preferredLanguage: language.default('en'),
})
export type ProvisionEmployeeInput = z.infer<typeof provisionEmployeeInput>

export const updateEmployeeInput = z.strictObject({
  displayName: z.string().trim().min(1).max(120).nullable().optional(),
  departmentId: sourceId.nullable().optional(),
  operationalLevel: operationalLevel.optional(),
  canReviewUnassigned: z.boolean().optional(),
  canAccessProtectedIdentity: z.boolean().optional(),
  active: z.boolean().optional(),
  preferredLanguage: language.optional(),
})
export type UpdateEmployeeInput = z.infer<typeof updateEmployeeInput>

export const departmentOfficerRef = z.strictObject({
  userId: id,
  displayName: text.nullable(),
  operationalLevel,
  active: z.boolean(),
})

export const departmentOverviewRecord = z.strictObject({
  departmentId: sourceId,
  departmentName: text,
  serviceScope: text,
  activeGrievances: z.int().nonnegative(),
  pendingTasks: z.int().nonnegative(),
  slaRisks: z.int().nonnegative(),
  escalatedGrievances: z.int().nonnegative(),
  assignedEmployees: z.int().nonnegative(),
  dutyOfficer: departmentOfficerRef.nullable(),
  supervisor: departmentOfficerRef.nullable(),
  seniorOfficer: departmentOfficerRef.nullable(),
})
export type DepartmentOverviewRecord = z.infer<typeof departmentOverviewRecord>
