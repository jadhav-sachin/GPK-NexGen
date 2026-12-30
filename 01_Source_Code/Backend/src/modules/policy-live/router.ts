import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Router } from 'express'
import {
  activatePolicyInput,
  apiPrefix,
  evaluatePolicyRequest,
  policyBundleCsvInput,
  policyLiveResponses,
} from '@nivaran/contracts'
import { getPrincipal, requireAuth, requireRole, type AuthService } from '../auth/index.js'
import { DomainError, handleDomainError, requestIdOf, sendDomainError } from '../policy/index.js'
import type { SecurityEventStore } from '../security/index.js'
import { parseAndValidatePolicyBundle, readPolicyBundleFromDir } from './csv-bundle.js'
import type { LivePolicyStore } from './store.js'

const defaultPolicyUpdatesDir = fileURLToPath(new URL('../../../../Other_Files/data/policy-updates', import.meta.url))

export function createPolicyLiveRouter(
  auth: Pick<AuthService, 'authenticatePrincipal'>,
  store: LivePolicyStore,
  options: {
    policyUpdatesDir?: string
    securityStore?: SecurityEventStore | undefined
  } = {},
) {
  const router = Router()
  const baseDir = options.policyUpdatesDir ?? defaultPolicyUpdatesDir

  async function resolveBundle(body: {
    bundle?: unknown
    versionLabel?: 'V2' | 'V3' | 'V4' | undefined
  }) {
    if (body.bundle) {
      const parsedBundle = policyBundleCsvInput.safeParse(body.bundle)
      if (!parsedBundle.success) {
        throw new DomainError('VALIDATION', 'Invalid policy CSV bundle payload')
      }
      return parsedBundle.data
    }
    if (body.versionLabel) {
      return readPolicyBundleFromDir(body.versionLabel, resolve(baseDir, body.versionLabel))
    }
    throw new DomainError('VALIDATION', 'Provide either bundle or versionLabel')
  }

  // Authenticated read: active version, fields, categories
  router.get(`${apiPrefix}/policy-live/active`, requireAuth(auth), async (_req, res) => {
    try {
      const active = await store.getActiveSnapshot()
      if (!active) return sendDomainError(res, 'NOT_FOUND', 'No active live policy version')
      const versions = await store.listVersions()
      const version = versions.find(v => v.isActive) ?? versions[0]!
      res.json(policyLiveResponses.active.parse({
        data: {
          version,
          fields: [...active.fields],
          categories: [...active.categories],
        },
      }))
    } catch (error) {
      handleDomainError(res, error)
    }
  })

  // Authenticated read: dynamic follow-up questions for a category + optional answers JSON
  router.get(`${apiPrefix}/policy-live/questions`, requireAuth(auth), async (req, res) => {
    const categoryId = typeof req.query.categoryId === 'string' ? req.query.categoryId.trim() : ''
    if (!categoryId) return sendDomainError(res, 'VALIDATION', 'categoryId is required')
    const answersJson = typeof req.query.answers === 'string' ? req.query.answers : undefined
    try {
      const result = await store.getQuestions(categoryId, { answersJson })
      if (!result) return sendDomainError(res, 'NOT_FOUND', 'Category not found in active policy')
      res.json(policyLiveResponses.questions.parse({ data: result }))
    } catch (error) {
      handleDomainError(res, error)
    }
  })

  // Authenticated: typed policy evaluation for UI and agents
  router.post(`${apiPrefix}/policy-live/evaluate`, requireAuth(auth), async (req, res) => {
    const parsed = evaluatePolicyRequest.safeParse(req.body)
    if (!parsed.success) return sendDomainError(res, 'VALIDATION', 'Invalid policy evaluation request')
    try {
      const result = await store.evaluate(parsed.data)
      if (!result) return sendDomainError(res, 'NOT_FOUND', 'Requested policy version not found')
      res.json(policyLiveResponses.evaluate.parse({ data: result }))
    } catch (error) {
      handleDomainError(res, error)
    }
  })

  // Admin: list version history
  router.get(
    `${apiPrefix}/admin/policy-live/versions`,
    requireAuth(auth),
    requireRole(['admin']),
    async (_req, res) => {
      try {
        const items = await store.listVersions()
        res.json(policyLiveResponses.versions.parse({ data: items, meta: { nextCursor: null } }))
      } catch (error) {
        handleDomainError(res, error)
      }
    },
  )

  // Admin: validate a CSV bundle without changing active policy
  router.post(
    `${apiPrefix}/admin/policy-live/validate`,
    requireAuth(auth),
    requireRole(['admin']),
    async (req, res) => {
      const parsed = activatePolicyInput.safeParse(req.body)
      if (!parsed.success) return sendDomainError(res, 'VALIDATION', 'Invalid policy validation request')
      try {
        const bundle = await resolveBundle(parsed.data)
        const result = parseAndValidatePolicyBundle(bundle)
        if (!result.ok) {
          return res.json(policyLiveResponses.validate.parse({
            data: {
              valid: false,
              versionLabel: result.versionLabel,
              versionHash: null,
              counts: result.counts,
              errors: [...result.errors],
            },
          }))
        }
        res.json(policyLiveResponses.validate.parse({
          data: {
            valid: true,
            versionLabel: result.snapshot.versionLabel,
            versionHash: result.snapshot.versionHash,
            counts: {
              departments: result.snapshot.departments.length,
              categories: result.snapshot.categories.length,
              localRules: result.snapshot.localRules.length,
              fields: result.snapshot.fields.length,
            },
            errors: [],
          },
        }))
      } catch (error) {
        handleDomainError(res, error)
      }
    },
  )

  // Admin: dry-run preview diff + open-case impact count
  router.post(
    `${apiPrefix}/admin/policy-live/preview`,
    requireAuth(auth),
    requireRole(['admin']),
    async (req, res) => {
      const parsed = activatePolicyInput.safeParse(req.body)
      if (!parsed.success) return sendDomainError(res, 'VALIDATION', 'Invalid policy preview request')
      try {
        const bundle = await resolveBundle(parsed.data)
        const result = parseAndValidatePolicyBundle(bundle)
        if (!result.ok) {
          const active = await store.getActiveSnapshot()
          return res.json(policyLiveResponses.preview.parse({
            data: {
              valid: false,
              currentVersionLabel: active?.versionLabel ?? null,
              targetVersionLabel: result.versionLabel,
              targetVersionHash: null,
              errors: [...result.errors],
              counts: result.counts,
              changes: {
                addedCategories: [],
                modifiedCategories: [],
                addedDepartments: [],
                localRuleCountDelta: 0,
                addedFields: [],
                modifiedFields: [],
                impactedOpenCases: 0,
              },
            },
          }))
        }
        const diff = await store.preview(result.snapshot)
        res.json(policyLiveResponses.preview.parse({ data: diff }))
      } catch (error) {
        handleDomainError(res, error)
      }
    },
  )

  // Admin: atomic validation + activation + idempotent open-case re-evaluation
  router.post(
    `${apiPrefix}/admin/policy-live/activate`,
    requireAuth(auth),
    requireRole(['admin']),
    async (req, res) => {
      const parsed = activatePolicyInput.safeParse(req.body)
      if (!parsed.success) return sendDomainError(res, 'VALIDATION', 'Invalid policy activation request')
      try {
        const principal = getPrincipal(res)!
        const requestId = requestIdOf(res)
        const bundle = await resolveBundle(parsed.data)
        const validated = parseAndValidatePolicyBundle(bundle)
        if (!validated.ok) {
          if (options.securityStore) {
            await options.securityStore.record({
              requestId,
              actor: 'admin',
              action: 'policy_activation_rejected',
              tool: 'policy_live.activate',
              outcome: 'DENIED',
              severity: validated.errors.some(e => e.code === 'UNSAFE_CLOSURE') ? 'CRITICAL' : 'MEDIUM',
              signals: validated.errors.some(e => e.code === 'UNSAFE_CLOSURE')
                ? ['POLICY_BYPASS']
                : ['TOOL_DENIED'],
              sanitizedReason: `Rejected invalid policy ${validated.versionLabel}: ${validated.errors[0]?.file ?? ''} row ${validated.errors[0]?.row ?? 0} (${validated.errors[0]?.code ?? 'INVALID'})`,
              policyVersion: validated.versionLabel,
            }).catch(() => {})
          }
          return res.status(400).json({
            error: {
              code: 'VALIDATION',
              message: `Invalid policy ${validated.versionLabel}: ${validated.errors[0]?.message ?? 'validation failed'}`.slice(0, 160),
              requestId,
            },
            validationErrors: validated.errors,
          })
        }

        const activation = await store.activate({
          snapshot: validated.snapshot,
          activatedBy: principal.profile.userId,
          requestId,
          note: parsed.data.note,
        })
        res.json(policyLiveResponses.activate.parse({ data: activation }))
      } catch (error) {
        handleDomainError(res, error)
      }
    },
  )

  // Admin: explicit idempotent re-evaluation of open cases against active version
  router.post(
    `${apiPrefix}/admin/policy-live/reevaluate`,
    requireAuth(auth),
    requireRole(['admin']),
    async (_req, res) => {
      try {
        const active = await store.getActiveSnapshot()
        if (!active) return sendDomainError(res, 'NOT_FOUND', 'No active live policy version')
        const principal = getPrincipal(res)!
        const result = await store.reevaluateOpenCases({
          snapshot: active,
          actorId: principal.profile.userId,
          requestId: requestIdOf(res),
        })
        res.json({ data: { versionLabel: active.versionLabel, versionHash: active.versionHash, ...result } })
      } catch (error) {
        handleDomainError(res, error)
      }
    },
  )

  return router
}
