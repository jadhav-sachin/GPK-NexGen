import AxeBuilder from '@axe-core/playwright'
import { expect, test } from '@playwright/test'
import { routes, type EmployeeRecord } from '@nivaran/contracts'

const ADMIN_ID = '10000000-0000-4000-8000-000000000001'
const DUTY_ID = '10000000-0000-4000-8000-000000000002'
const NEW_EMP_ID = '10000000-0000-4000-8000-000000000003'

const adminSession = routes.authSession.response.parse({
  data: {
    profile: { userId: ADMIN_ID, role: 'admin', departmentId: null, operationalLevel: 'SENIOR_OFFICER' },
    expiresAt: '2026-12-31T23:59:59.000Z',
  },
})

test('Admin Employees & Departments: drawer, deactivation dialog, no raw UUIDs, zero-workload dept, EN/HI/MR, responsive & axe', async ({ page }) => {
  const employees: EmployeeRecord[] = [
    {
      userId: DUTY_ID,
      displayName: 'Rajesh Patil',
      role: 'officer' as const,
      departmentId: 'D001',
      operationalLevel: 'DUTY_OFFICER' as const,
      canReviewUnassigned: false,
      canAccessProtectedIdentity: false,
      active: true,
      preferredLanguage: 'en' as const,
      provisionedBy: 'demo_employee_seed',
      assignedGrievanceCount: 4,
      escalatedCount: 1,
      createdAt: '2026-12-30T00:00:00.000Z',
      updatedAt: '2026-12-30T00:00:00.000Z',
    },
  ]

  await page.addInitScript(() => {
    localStorage.setItem('nivaran.accessToken', 'admin-tok')
  })

  await page.route('**/api/v1/**', async route => {
    const url = new URL(route.request().url())
    const path = url.pathname
    const method = route.request().method()

    if (path === '/api/v1/auth/session') return route.fulfill({ json: adminSession })
    if (path === '/api/v1/departments') {
      return route.fulfill({
        json: {
          data: [
            { departmentId: 'D001', departmentName: 'Public Works' },
            { departmentId: 'D009', departmentName: 'Special Cell' },
          ],
          meta: { nextCursor: null },
        },
      })
    }
    if (path === '/api/v1/admin/employees' && method === 'GET') {
      return route.fulfill({ json: { data: employees } })
    }
    if (path === '/api/v1/admin/employees' && method === 'POST') {
      const body = route.request().postDataJSON() as Record<string, unknown>
      const created = {
        userId: String(body.userId ?? NEW_EMP_ID),
        displayName: (body.displayName as string | null) ?? 'Amit Deshmukh',
        role: 'officer' as const,
        departmentId: String(body.departmentId ?? 'D001'),
        operationalLevel: (body.operationalLevel as 'SUPERVISOR') ?? 'SUPERVISOR',
        canReviewUnassigned: false,
        canAccessProtectedIdentity: false,
        active: true,
        preferredLanguage: 'en' as const,
        provisionedBy: ADMIN_ID,
        assignedGrievanceCount: 0,
        escalatedCount: 0,
        createdAt: '2026-12-30T01:00:00.000Z',
        updatedAt: '2026-12-30T01:00:00.000Z',
      }
      employees.push(created)
      return route.fulfill({ status: 201, json: { data: created } })
    }
    if (path === `/api/v1/admin/employees/${DUTY_ID}` && method === 'PATCH') {
      const body = route.request().postDataJSON() as Record<string, unknown>
      employees[0] = { ...employees[0]!, active: Boolean(body.active ?? employees[0]!.active) }
      return route.fulfill({ json: { data: employees[0]! } })
    }
    if (path === '/api/v1/admin/departments') {
      return route.fulfill({
        json: {
          data: [
            {
              departmentId: 'D001',
              departmentName: 'Public Works',
              serviceScope: 'Roads and bridges',
              activeGrievances: 4,
              pendingTasks: 2,
              slaRisks: 1,
              escalatedGrievances: 1,
              assignedEmployees: 1,
              dutyOfficer: { userId: DUTY_ID, displayName: 'Rajesh Patil', operationalLevel: 'DUTY_OFFICER', active: true },
              supervisor: null,
              seniorOfficer: null,
            },
            {
              departmentId: 'D009',
              departmentName: 'Special Cell',
              serviceScope: 'Unassigned oversight',
              activeGrievances: 0,
              pendingTasks: 0,
              slaRisks: 0,
              escalatedGrievances: 0,
              assignedEmployees: 0,
              dutyOfficer: null,
              supervisor: null,
              seniorOfficer: null,
            },
          ],
        },
      })
    }
    return route.fulfill({ status: 404, json: { error: { code: 'NOT_FOUND', message: 'Not mocked' } } })
  })

  // 1. Desktop /admin/employees
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/admin/employees')
  await expect(page.getByRole('heading', { level: 1, name: 'Employees' })).toBeVisible()
  await expect(page.getByText('Rajesh Patil')).toBeVisible()
  // Primary table must not display raw UUIDs or raw enum strings
  await expect(page.locator('table')).not.toContainText(DUTY_ID)
  await expect(page.locator('table')).not.toContainText('DUTY_OFFICER')
  await page.screenshot({ path: '.local/ui-review/admin-employees-desktop-en.png', fullPage: true })
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])

  // 2. Open Add Employee drawer, test Escape + focus restoration, then submit
  const addBtn = page.getByRole('button', { name: 'Add Employee' })
  await addBtn.click()
  await expect(page.getByRole('dialog', { name: 'Add Employee' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog', { name: 'Add Employee' })).toHaveCount(0)
  await expect(addBtn).toBeFocused()

  await addBtn.click()
  await page.getByLabel('Employee name').fill('Amit Deshmukh')
  await page.getByLabel('Responsibility').nth(1).selectOption('SUPERVISOR')
  await page.getByLabel('Account ID').fill(NEW_EMP_ID)
  await page.screenshot({ path: '.local/ui-review/admin-employees-drawer-en.png', fullPage: true })
  await page.getByRole('button', { name: 'Save Employee' }).click()
  await expect(page.locator('table').getByText('Amit Deshmukh')).toBeVisible()

  // 3. Deactivate confirmation dialog
  await page.getByRole('button', { name: 'Deactivate' }).first().click()
  await expect(page.getByRole('dialog', { name: 'Deactivate employee access' })).toBeVisible()
  await page.getByRole('dialog').getByRole('button', { name: 'Deactivate' }).click()
  await expect(page.getByText('Inactive').first()).toBeVisible()

  // 4. Mobile 360px + Marathi locale check
  await page.setViewportSize({ width: 360, height: 800 })
  await page.locator('.staff-mobile-header select').selectOption('mr')
  await expect(page.getByRole('heading', { level: 1, name: 'कर्मचारी' })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true)
  await page.screenshot({ path: '.local/ui-review/admin-employees-mobile-mr.png', fullPage: true })

  // 5. Desktop & Mobile /admin/departments
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.locator('.staff-topbar select').selectOption('en')
  await page.goto('/admin/departments')
  await expect(page.getByRole('heading', { level: 1, name: 'Departments' })).toBeVisible()
  await expect(page.getByText('Public Works')).toBeVisible()
  await expect(page.getByText('Special Cell')).toBeVisible()
  await page.screenshot({ path: '.local/ui-review/admin-departments-desktop-en.png', fullPage: true })
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])

  await page.setViewportSize({ width: 360, height: 800 })
  await page.locator('.staff-mobile-header select').selectOption('hi')
  await expect(page.getByRole('heading', { level: 1, name: 'विभाग' })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true)
  await page.screenshot({ path: '.local/ui-review/admin-departments-mobile-hi.png', fullPage: true })
})
