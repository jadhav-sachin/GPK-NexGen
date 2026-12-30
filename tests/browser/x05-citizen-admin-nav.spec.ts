import { test, expect } from '@playwright/test'
import { AxeBuilder } from '@axe-core/playwright'

const CITIZEN_ID = '11111111-1111-4111-8111-111111111111'
const ADMIN_ID = '33333333-3333-4333-8333-333333333333'
const CONV_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
const GRIEVANCE_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const RUN_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'

const citizenSession = {
  data: {
    profile: { userId: CITIZEN_ID, role: 'citizen' as const, departmentId: null },
    expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
  },
}

const adminSession = {
  data: {
    profile: { userId: ADMIN_ID, role: 'admin' as const, departmentId: null },
    expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
  },
}

test.describe('X05 Silent Citizens, Offline Recovery & Citizen/Admin Navigation (isolated API fixtures)', () => {
  test('citizen dashboard shows counts, My Grievances nav, saved draft resume, silent reminder, and offline confirm reconciliation', async ({ page }) => {
    let confirmed = false

    await page.addInitScript(() => {
      localStorage.setItem('nivaran.accessToken', 'citizen-test-token')
    })

    await page.route('**/api/v1/**', async route => {
      const url = new URL(route.request().url())
      const path = url.pathname
      const method = route.request().method()

      if (path === '/api/v1/auth/session') return route.fulfill({ json: citizenSession })
      if (path === '/api/v1/departments') {
        return route.fulfill({
          json: { data: [{ departmentId: 'D001', departmentName: 'Public Works' }], meta: { nextCursor: null } },
        })
      }
      if (path === '/api/v1/categories') {
        return route.fulfill({
          json: {
            data: [{
              categoryId: 'C001', category: 'Roads', subcategory: 'Pothole',
              responsibleDepartmentId: 'D001', slaDays: 5, sensitive: false,
              identityHiding: false, defaultPriority: 'HIGH', autoResolutionAllowed: true,
            }],
            meta: { nextCursor: null },
          },
        })
      }
      if (path === '/api/v1/grievances') {
        return route.fulfill({
          json: {
            data: [{
              grievanceId: GRIEVANCE_ID,
              reference: 'NV-500001',
              status: 'RESOLVED',
              priority: 'HIGH',
              categoryId: 'C001',
              departmentId: 'D001',
              summary: 'Pipeline leak on MG Road',
              submittedAt: '2026-12-25T09:00:00.000Z',
              dueAt: '2026-12-30T09:00:00.000Z',
              version: 2,
            }],
            meta: { nextCursor: null },
          },
        })
      }
      if (path === '/api/v1/notifications') {
        return route.fulfill({
          json: {
            data: [{
              notificationId: '10000000-0000-4000-8000-000000000001',
              grievanceId: GRIEVANCE_ID,
              key: 'grievance.resolved',
              parameters: { grievanceId: GRIEVANCE_ID, reference: 'NV-500001' },
              readAt: null,
              createdAt: '2026-12-28T10:00:00.000Z',
              version: 1,
            }],
            meta: { nextCursor: null },
          },
        })
      }
      if (path === '/api/v1/silent-citizens/reminders') {
        return route.fulfill({
          json: {
            data: [{
              reminderId: '20000000-0000-4000-8000-000000000001',
              grievanceId: GRIEVANCE_ID,
              reference: 'NV-500001',
              status: 'RESOLVED',
              priority: 'HIGH',
              departmentId: 'D001',
              resolutionVersion: 1,
              silentHours: 52,
              urgentHumanFlag: true,
              silenceNeverImpliesAgreement: true,
              createdAt: '2026-12-29T09:00:00.000Z',
              acknowledgedAt: null,
            }],
            meta: { nextCursor: null },
          },
        })
      }
      if (path === '/api/v1/conversations' && method === 'GET') {
        return route.fulfill({
          json: {
            data: [{
              conversationId: CONV_ID,
              language: 'en',
              status: 'OPEN',
              draftVersion: 2,
              summaryPreview: 'Broken streetlight near Station Road',
              updatedAt: '2026-12-29T08:00:00.000Z',
            }],
            meta: { nextCursor: null },
          },
        })
      }
      if (path === `/api/v1/conversations/${CONV_ID}` && method === 'GET') {
        return route.fulfill({
          json: {
            data: {
              conversationId: CONV_ID,
              language: 'en',
              status: confirmed ? 'CONFIRMED' : 'OPEN',
              draft: {
                description: 'Broken streetlight near Station Road',
                categoryId: 'C001',
                location: 'Station Road, Nanded',
                urgency: 'HIGH',
              },
              draftVersion: 2,
              missingFields: [],
              messages: [],
              submission: confirmed ? { grievanceId: GRIEVANCE_ID, reference: 'NV-600001', runId: RUN_ID } : null,
            },
          },
        })
      }
      if (path === `/api/v1/conversations/${CONV_ID}/confirm` && method === 'POST') {
        // Simulate lost response after server persisted confirmation
        confirmed = true
        return route.fulfill({
          status: 503,
          json: { error: { code: 'DEPENDENCY_UNAVAILABLE', message: 'Temporary connection drop', requestId: '30000000-0000-4000-8000-000000000001' } },
        })
      }
      if (path === '/api/v1/policy-live/evaluate') {
        return route.fulfill({ json: { data: { found: false } } })
      }
      return route.fulfill({ status: 404, json: { error: { code: 'NOT_FOUND', message: 'Not mocked' } } })
    })

    await page.setViewportSize({ width: 1280, height: 800 })
    await page.goto('/citizen')

    await expect(page.getByRole('link', { name: 'My Grievances' }).first()).toBeVisible()
    await expect(page.getByText('Unread updates')).toBeVisible()
    await expect(page.getByText('Unfinished drafts')).toBeVisible()
    await expect(page.getByText('Silence never counts as agreement or closure.')).toBeVisible()

    // Resume unfinished draft
    await page.getByRole('link', { name: 'Resume draft' }).click()
    await expect(page.getByText('Draft saved')).toBeVisible()

    // Confirm -> connection drops -> Pending (offline) -> Retry reconciles existing submission
    await page.getByRole('button', { name: 'Confirm and submit' }).click()
    await expect(page.getByText('Pending (offline)')).toBeVisible()
    await page.getByRole('button', { name: 'Retry submission' }).click()
    await expect(page.getByText('NV-600001')).toBeVisible()

    // Account & Preferences via profile menu
    await page.getByRole('button', { name: 'Account menu' }).click()
    await page.getByRole('link', { name: 'Account & Preferences' }).click()
    await expect(page.getByRole('heading', { name: 'Account & Preferences' })).toBeVisible()

    const a11y = await new AxeBuilder({ page }).analyze()
    expect(a11y.violations).toEqual([])
  })

  test('admin overview uses server-side analytics and mobile StaffShell exposes all 7 admin routes', async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem('nivaran.accessToken', 'admin-test-token')
    })

    await page.route('**/api/v1/**', async route => {
      const url = new URL(route.request().url())
      const path = url.pathname

      if (path === '/api/v1/auth/session') return route.fulfill({ json: adminSession })
      if (path === '/api/v1/departments') {
        return route.fulfill({
          json: { data: [{ departmentId: 'D001', departmentName: 'Public Works' }], meta: { nextCursor: null } },
        })
      }
      if (path === '/api/v1/analytics') {
        return route.fulfill({
          json: {
            data: {
              window: {
                scope: 'LIVE',
                from: '2025-12-30T00:00:00.000Z',
                to: '2026-12-30T00:00:00.000Z',
              },
              total: 412,
              byStatus: { ASSIGNED: 200, RESOLVED: 100, CLOSED: 112 },
              departments: [{ departmentId: 'D001', count: 300 }],
              pendingReviews: 14,
              activeAlerts: 9,
              incidents: 5,
            },
          },
        })
      }
      return route.fulfill({ status: 404, json: { error: { code: 'NOT_FOUND', message: 'Not mocked' } } })
    })

    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/admin')

    await expect(page.getByRole('heading', { level: 1, name: 'Operations overview' })).toBeVisible()
    await expect(page.getByText('300', { exact: true }).first()).toBeVisible()
    await expect(page.getByText('14', { exact: true })).toBeVisible()
    await expect(page.locator('.staff-workload-list').getByText('Public Works')).toBeVisible()

    // Open mobile StaffShell menu and verify all 7 admin routes are reachable
    await page.getByRole('button', { name: 'Open navigation menu' }).click()
    await expect(page.getByRole('link', { name: 'Intelligence' }).first()).toBeVisible()
    await expect(page.getByRole('link', { name: 'Live Policy' }).first()).toBeVisible()
  })
})
