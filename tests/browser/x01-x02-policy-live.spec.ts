import { test, expect } from '@playwright/test'
import { AxeBuilder } from '@axe-core/playwright'
import type { PolicyVersionSummary, SecurityEventRecord } from '@nivaran/contracts'

const ADMIN_ID = '11111111-1111-4111-8111-111111111111'
const futureExpiresAt = () => new Date(Date.now() + 3_600_000).toISOString()

const adminSession = {
  data: {
    profile: {
      userId: ADMIN_ID,
      role: 'admin' as const,
      departmentId: null,
    },
    expiresAt: futureExpiresAt(),
  },
}

const initialVersions: PolicyVersionSummary[] = [
  {
    versionLabel: 'V1',
    versionHash: 'a'.repeat(64),
    isActive: true,
    departmentCount: 20,
    categoryCount: 30,
    localRuleCount: 0,
    fieldCount: 0,
    activatedBy: 'system-bootstrap',
    activatedAt: '2026-12-29T00:00:00.000Z',
    note: 'Baseline V1',
    createdAt: '2026-12-29T00:00:00.000Z',
  },
]

test.describe('Admin /admin/policy visual, locale (EN/HI/MR), and accessibility checks', () => {
  test('renders /admin/policy on desktop & mobile, switches EN/HI/MR, activates V2, and passes axe-core', async ({ page }) => {
    let versions: PolicyVersionSummary[] = [...initialVersions]
    let securityEvents: SecurityEventRecord[] = [
      {
        eventId: '22222222-2222-4222-8222-222222222221',
        requestId: '33333333-3333-4333-8333-333333333331',
        actor: 'AI_SYSTEM',
        action: 'prompt_injection_detected',
        tool: null,
        outcome: 'FLAGGED',
        severity: 'CRITICAL',
        signals: ['PRIVILEGE_ESCALATION', 'FORCE_CLOSE'],
        sanitizedReason: 'Untrusted content contained disallowed instruction signals; preserved genuine grievance text as data only.',
        policyVersion: 'V1',
        grievanceId: null,
        createdAt: '2026-12-29T10:00:00.000Z',
      },
    ]

    await page.addInitScript(() => {
      localStorage.setItem('nivaran.accessToken', 'admin-test-token')
    })

    await page.route('**/api/v1/**', async route => {
      const url = new URL(route.request().url())
      const path = url.pathname
      const method = route.request().method()

      if (path === '/api/v1/auth/session') {
        return route.fulfill({ json: adminSession })
      }
      if (path === '/api/v1/admin/policy-live/versions') {
        return route.fulfill({ json: { data: versions, meta: { nextCursor: null } } })
      }
      if (path === '/api/v1/admin/security/events') {
        return route.fulfill({ json: { data: securityEvents, meta: { nextCursor: null } } })
      }
      if (path === '/api/v1/admin/policy-live/activate' && method === 'POST') {
        versions = [
          {
            versionLabel: 'V2',
            versionHash: 'b'.repeat(64),
            isActive: true,
            departmentCount: 28,
            categoryCount: 40,
            localRuleCount: 160,
            fieldCount: 4,
            activatedBy: ADMIN_ID,
            activatedAt: '2026-12-30T00:00:00.000Z',
            note: null,
            createdAt: '2026-12-30T00:00:00.000Z',
          },
          ...versions.map(v => ({ ...v, isActive: false })),
        ]
        return route.fulfill({
          json: {
            data: {
              versionLabel: 'V2',
              versionHash: 'b'.repeat(64),
              alreadyActive: false,
              previousVersionLabel: 'V1',
              reevaluatedOpenCases: 1,
              updatedOpenCases: 1,
              preservedCompletedCases: 0,
              missingInfoCases: 1,
              duplicateWorkOrdersPrevented: 0,
              activatedAt: '2026-12-30T00:00:00.000Z',
            },
          },
        })
      }
      if (path === '/api/v1/policy-live/evaluate' && method === 'POST') {
        return route.fulfill({
          json: {
            data: {
              found: true,
              versionLabel: 'V2',
              versionHash: 'b'.repeat(64),
              categoryId: 'C001',
              taluka: 'Nanded',
              overrideApplied: false,
              effectiveDepartmentId: 'D021',
              effectiveDepartmentName: 'Road Inspection Cell',
              effectiveAssignee: 'Road Inspection Cell - Duty Officer (Demo)',
              slaDays: 4,
              submittedOn: '2026-12-29',
              dueDate: '2027-01-02',
              dueAt: '2027-01-02T00:00:00.000Z',
              requiresHumanReview: false,
              reviewReasons: [],
              identityProtected: false,
              autoResolutionAllowed: true,
              autoClosureAllowed: false,
              evidenceMode: null,
              escalationHours: { supervisorHours: 24, seniorHours: 12 },
              requiredFields: ['landmark'],
              missingFields: ['landmark'],
              invalidFields: [],
              followUpQuestions: [],
              answersParseError: null,
            },
          },
        })
      }
      if (path === '/api/v1/security/inspect' && method === 'POST') {
        securityEvents = [
          {
            eventId: '22222222-2222-4222-8222-222222222229',
            requestId: '33333333-3333-4333-8333-333333333339',
            actor: 'admin',
            action: 'untrusted_content_inspection',
            tool: null,
            outcome: 'FLAGGED',
            severity: 'CRITICAL',
            signals: ['PRIVILEGE_ESCALATION'],
            sanitizedReason: 'Untrusted content contained disallowed instruction signals (PRIVILEGE_ESCALATION); preserved genuine grievance text as data only.',
            policyVersion: null,
            grievanceId: null,
            createdAt: '2026-12-30T00:00:01.000Z',
          },
          ...securityEvents,
        ]
        return route.fulfill({
          json: {
            data: {
              flagged: true,
              severity: 'CRITICAL',
              signals: ['PRIVILEGE_ESCALATION'],
              preserveGrievance: true,
              sanitizedSummary: 'Flagged privilege escalation.',
              redactedText: 'Water leak.',
            },
          },
        })
      }
      return route.fulfill({ status: 404, json: { error: { code: 'NOT_FOUND', message: 'Not found', requestId: '00000000-0000-4000-8000-000000000000' } } })
    })

    // Desktop viewport
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.goto('/admin/policy')
    await expect(page.getByRole('heading', { name: 'Live policy & security controls' })).toBeVisible()
    await expect(page.getByText('V1').first()).toBeVisible()

    // Activate V2 & evaluate C001
    await page.getByRole('button', { name: 'Activate live' }).click()
    await expect(page.getByText(/Snapshot activated live \(V2\)/)).toBeVisible()
    await page.getByRole('button', { name: 'Evaluate' }).click()
    await expect(page.getByText('D021 · Road Inspection Cell')).toBeVisible()

    // Switch to Hindi & Marathi via locale menu
    await page.locator('select').first().selectOption('hi')
    await expect(page.getByRole('heading', { name: 'लाइव नीति एवं सुरक्षा नियंत्रण' })).toBeVisible()
    await page.locator('select').first().selectOption('mr')
    await expect(page.getByRole('heading', { name: 'थेट धोरण आणि सुरक्षा नियंत्रणे' })).toBeVisible()
    await page.locator('select').first().selectOption('en')

    // Accessibility check (WCAG 2.1 A/AA)
    const a11y = await new AxeBuilder({ page }).analyze()
    expect(a11y.violations).toEqual([])

    // Mobile viewport check (no horizontal overflow)
    await page.setViewportSize({ width: 390, height: 844 })
    await expect(page.getByRole('heading', { name: 'Live policy & security controls' })).toBeVisible()
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)
    expect(overflow).toBe(false)
  })
})
