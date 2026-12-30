import { test, expect } from '@playwright/test'
import { AxeBuilder } from '@axe-core/playwright'
import { randomUUID } from 'node:crypto'
import { routes } from '@nivaran/contracts'
import { dictionaries } from '../../../Frontend/src/lib/locale.js'

const OFFICER_ID = '22222222-2222-4222-8222-222222222222'
const DEPT_ID = 'DEPT-WATER'
const CAT_ID = 'CAT-PIPE'
const REVIEW_ID_1 = '66666666-6666-4666-8666-666666666666'
const GRIEVANCE_ID_1 = '33333333-3333-4333-8333-333333333333'

const futureExpiresAt = () => new Date(Date.now() + 3_600_000).toISOString()

test.describe('Officer Portal v1.5 High-Density Workspace', () => {
  test('officer topbar, sidebar counts, full-width grievances list, SLA indicators, compact reviews + dedicated review workflow, and 7-width responsiveness', async ({ page }, info) => {
    const session = {
      profile: {
        userId: OFFICER_ID,
        role: 'officer' as const,
        departmentId: DEPT_ID,
        operationalLevel: 'DUTY_OFFICER' as const,
        displayName: 'Sachin Jadhav',
      },
      expiresAt: futureExpiresAt(),
    }

    const nowMs = Date.now()
    const syntheticCases = Array.from({ length: 12 }, (_, idx) => {
      const id = `33333333-3333-4333-8333-3333333333${String(idx + 10).padStart(2, '0')}`
      const dueAt =
        idx === 0
          ? new Date(nowMs - 2 * 86_400_000).toISOString() // Overdue by 2d
          : idx === 1
            ? new Date(nowMs).toISOString() // Due today
            : new Date(nowMs + (idx + 1) * 86_400_000).toISOString()
      return {
        grievanceId: idx === 0 ? GRIEVANCE_ID_1 : id,
        reference: `NV-2026-40${String(idx + 1).padStart(2, '0')}`,
        status: idx === 0 ? ('HUMAN_REVIEW' as const) : ('IN_PROGRESS' as const),
        priority: idx % 3 === 0 ? ('HIGH' as const) : ('MEDIUM' as const),
        categoryId: CAT_ID,
        departmentId: DEPT_ID,
        summary: `Synthetic water supply case #${idx + 1}`,
        submittedAt: new Date(nowMs - (idx + 1) * 86_400_000).toISOString(),
        dueAt,
        version: 1,
      }
    })

    let pendingReviews = [
      {
        reviewId: REVIEW_ID_1,
        grievance: syntheticCases[0]!,
        reason: 'UNCERTAIN' as const,
        version: 1,
      },
    ]

    await page.addInitScript(() => {
      localStorage.setItem('nivaran.accessToken', 'officer-v15-tok')
    })

    await page.route('**/api/v1/**', async route => {
      const url = new URL(route.request().url())
      const path = url.pathname
      const method = route.request().method()

      if (path === '/api/v1/auth/session') {
        return route.fulfill({ json: routes.authSession.response.parse({ data: session }) })
      }
      if (path === '/api/v1/departments') {
        return route.fulfill({
          json: routes.departments.response.parse({
            data: [{ departmentId: DEPT_ID, departmentName: 'Water Supply Dept' }],
            meta: { nextCursor: null },
          }),
        })
      }
      if (path === '/api/v1/categories') {
        return route.fulfill({
          json: routes.categories.response.parse({
            data: [{
              categoryId: CAT_ID,
              category: 'Water Supply',
              subcategory: 'Pipe Leak',
              responsibleDepartmentId: DEPT_ID,
              defaultAssignee: 'Water Desk',
              slaDays: 3,
              defaultPriority: 'HIGH',
              sensitive: false,
              identityHiding: false,
              autoResolutionAllowed: true,
              policyNote: 'Routine policy',
              policyVersion: 'a'.repeat(64),
            }],
            meta: { nextCursor: null },
          }),
        })
      }
      if (path === '/api/v1/grievances') {
        return route.fulfill({
          json: routes.grievances.response.parse({ data: syntheticCases, meta: { nextCursor: null } }),
        })
      }
      if (path === `/api/v1/grievances/${GRIEVANCE_ID_1}`) {
        return route.fulfill({
          json: routes.grievance.response.parse({
            data: {
              ...syntheticCases[0]!,
              description: 'Main pipeline pressure drop and leakage near market.',
              location: 'Market Square, Nanded',
              assignee: 'Water Desk',
              resolutionVersion: null,
              resolution: null,
              staffEvidence: {
                sentiment: 'NEGATIVE',
                confidence: 0.42,
                policyVersion: 'a'.repeat(64),
                reviewReason: 'UNCERTAIN',
                sensitive: false,
                identityHiding: false,
                identityProtected: false,
              },
            },
          }),
        })
      }
      if (path === `/api/v1/grievances/${GRIEVANCE_ID_1}/events`) {
        return route.fulfill({
          json: routes.timeline.response.parse({
            data: [{ eventId: randomUUID(), grievanceId: GRIEVANCE_ID_1, previous: null, status: 'SUBMITTED', at: syntheticCases[0]!.submittedAt }],
            meta: { nextCursor: null },
          }),
        })
      }
      if (path === '/api/v1/reviews') {
        return route.fulfill({
          json: routes.reviews.response.parse({ data: pendingReviews, meta: { nextCursor: null } }),
        })
      }
      if (path === `/api/v1/reviews/${REVIEW_ID_1}/decision` && method === 'POST') {
        pendingReviews = []
        return route.fulfill({
          json: routes.decide.response.parse({
            data: {
              reviewId: REVIEW_ID_1,
              grievance: { ...syntheticCases[0]!, status: 'ASSIGNED' },
              reason: 'UNCERTAIN',
              version: 2,
            },
          }),
        })
      }
      if (path === '/api/v1/sla-alerts') {
        return route.fulfill({
          json: {
            data: [{
              alertId: '77777777-7777-4777-8777-777777777771',
              grievanceId: GRIEVANCE_ID_1,
              reference: 'NV-2026-4001',
              departmentId: DEPT_ID,
              kind: 'PRE_DEADLINE',
              riskBasis: 'DEADLINE_ONLY',
              sampleSize: 0,
              historicalP50Hours: null,
              historicalP80Hours: null,
              remainingHours: 4,
              recurrenceCount: 1,
              createdAt: new Date().toISOString(),
              acknowledgedAt: null,
              version: 1,
            }],
            meta: { nextCursor: null },
          },
        })
      }
      return route.fulfill({ status: 404, json: { error: { code: 'NOT_FOUND', message: 'Not mocked' } } })
    })

    // 1. Desktop Grievances (1440x900)
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto('/officer')
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Grievances')
    await expect(page.getByText('Sachin Jadhav')).toBeVisible()
    await expect(page.getByText('Duty Officer', { exact: true })).toBeVisible()
    await expect(page.getByText('Duty Officer · Officer workspace')).toHaveCount(0)
    await expect(page.locator('.officer-preview-pane')).toHaveCount(0)
    await expect(page.getByText('Overdue by 2d')).toBeVisible()
    await expect(page.getByText('Due today').first()).toBeVisible()
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
    await page.screenshot({ path: info.outputPath('officer-v15-grievances-1440.png'), fullPage: true })

    // 2. Quick filter: Overdue
    await page.getByRole('tab', { name: 'Overdue' }).click()
    await expect(page.locator('.ops-list-row')).toHaveCount(1)
    await page.getByRole('tab', { name: 'All' }).click()
    await expect(page.locator('.ops-list-row')).toHaveCount(12)

    // 3. Reviews List -> compact rows only (no inline approve/reject) -> open dedicated Review workspace
    await page.getByRole('link', { name: /Reviews/ }).click()
    await expect(page).toHaveURL(/\/officer\/reviews$/)
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Reviews')
    await expect(page.getByRole('button', { name: dictionaries.en.reviewApproveCta })).toHaveCount(0)
    await page.screenshot({ path: info.outputPath('officer-v15-reviews-1440.png'), fullPage: true })

    await page.locator('.ops-view-btn').first().click()
    await expect(page).toHaveURL(new RegExp(`/officer/reviews/${REVIEW_ID_1}$`))
    await expect(page.getByText('42%')).toBeVisible()
    await page.screenshot({ path: info.outputPath('officer-v15-review-detail-1440.png'), fullPage: true })

    await page.getByLabel(dictionaries.en.reviewDecisionReasonLabel).fill('Confirmed pipeline leak category')
    await page.getByRole('button', { name: dictionaries.en.reviewApproveCta }).click()
    await page.getByRole('button', { name: 'Confirm decision' }).click()
    await expect(page.getByText(dictionaries.en.reviewDecisionSaved)).toBeVisible()

    // 4. Responsive checks across all 7 widths
    for (const [width, height] of [
      [1920, 1080],
      [1536, 864],
      [1366, 768],
      [1280, 720],
      [768, 1024],
      [390, 844],
      [360, 800],
    ] as const) {
      await page.setViewportSize({ width, height })
      await page.goto('/officer')
      await expect(page.locator('.ops-list-row').first()).toBeVisible()
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
      if (width === 390) {
        await page.screenshot({ path: info.outputPath('officer-v15-grievances-390.png'), fullPage: true })
      }
    }
  })
})
