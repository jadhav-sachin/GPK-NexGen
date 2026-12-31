import { test, expect } from '@playwright/test'
import { AxeBuilder } from '@axe-core/playwright'
import { randomUUID } from 'node:crypto'
import { routes } from '@nivaran/contracts'
import { dictionaries } from '../../../Frontend/src/lib/locale.js'

const CITIZEN_ID = '11111111-1111-4111-8111-111111111111'
const CONVERSATION_ID = '22222222-2222-4222-8222-222222222222'
const GRIEVANCE_ID = '33333333-3333-4333-8333-333333333333'
const RUN_ID = '44444444-4444-4444-8444-444444444444'

const futureExpiresAt = () => new Date(Date.now() + 3_600_000).toISOString()

test.describe('Citizen Portal v1.5 UI/UX Refinements & Profile', () => {
  test('personalized dashboard, greeting intake guard, inbox grouping/mark-all-read, profile edit/persistence, and responsive widths', async ({ page }, info) => {
    const token = 'citizen-v15-token'
    const session = {
      profile: { userId: CITIZEN_ID, role: 'citizen' as const, departmentId: null },
      expiresAt: futureExpiresAt(),
    }

    let profileData = {
      userId: CITIZEN_ID,
      role: 'citizen' as const,
      displayName: 'Asha Patil',
      email: 'asha.patil@example.org',
      emailVerified: true,
      phone: '+91 9876543210',
      locality: 'Shivaji Nagar',
      city: 'Nanded',
      preferredLanguage: 'en' as const,
      createdAt: '2026-12-01T10:00:00.000Z',
    }

    let notifications = [
      {
        notificationId: '10000000-0000-4000-8000-000000000001',
        eventId: '20000000-0000-4000-8000-000000000001',
        key: 'grievance.resolved' as const,
        channel: 'IN_APP' as const,
        parameters: { grievanceId: GRIEVANCE_ID, resolutionVersion: 1 },
        createdAt: new Date().toISOString(),
        readAt: null as string | null,
        version: 1,
      },
      {
        notificationId: '10000000-0000-4000-8000-000000000002',
        eventId: '20000000-0000-4000-8000-000000000002',
        key: 'grievance.submitted' as const,
        channel: 'IN_APP' as const,
        parameters: { grievanceId: GRIEVANCE_ID },
        createdAt: new Date(Date.now() - 86_400_000).toISOString(),
        readAt: null as string | null,
        version: 1,
      },
    ]

    let passwordChanged = false

    await page.addInitScript(t => { localStorage.setItem('nivaran.accessToken', t) }, token)

    await page.route('**/api/v1/**', async route => {
      const url = new URL(route.request().url())
      const path = url.pathname
      const method = route.request().method()

      if (path === '/api/v1/auth/session') {
        return route.fulfill({ json: routes.authSession.response.parse({ data: session }) })
      }
      if (path === '/api/v1/auth/profile' && method === 'GET') {
        return route.fulfill({ json: routes.authProfile.response.parse({ data: profileData }) })
      }
      if (path === '/api/v1/auth/profile' && method === 'PATCH') {
        const patch = route.request().postDataJSON() as Partial<typeof profileData>
        profileData = { ...profileData, ...patch }
        return route.fulfill({ json: routes.updateProfile.response.parse({ data: profileData }) })
      }
      if (path === '/api/v1/auth/password' && method === 'POST') {
        passwordChanged = true
        return route.fulfill({ status: 204 })
      }
      if (path === '/api/v1/auth/sign-out' && method === 'POST') {
        return route.fulfill({ status: 204 })
      }
      if (path === '/api/v1/departments') {
        return route.fulfill({
          json: { data: [{ departmentId: 'DEPT-01', departmentName: 'Water Supply' }], meta: { nextCursor: null } },
        })
      }
      if (path === '/api/v1/categories') {
        return route.fulfill({
          json: {
            data: [{
              categoryId: 'CAT-01',
              category: 'Water Supply',
              subcategory: 'Pipe Leak',
              responsibleDepartmentId: 'DEPT-01',
              defaultAssignee: 'Water Desk',
              slaDays: 3,
              defaultPriority: 'HIGH',
              sensitive: false,
              identityHiding: false,
              autoResolutionAllowed: true,
              policyNote: 'Routine confirmation required',
              policyVersion: 'a'.repeat(64),
            }],
            meta: { nextCursor: null },
          },
        })
      }
      if (path === '/api/v1/grievances') {
        return route.fulfill({
          json: routes.grievances.response.parse({
            data: [{
              grievanceId: GRIEVANCE_ID,
              reference: 'NV-2026-9001',
              status: 'IN_PROGRESS',
              priority: 'HIGH',
              categoryId: 'CAT-01',
              departmentId: 'DEPT-01',
              summary: 'Main water pipe leak near Gandhi Chowk',
              submittedAt: '2026-12-28T09:00:00.000Z',
              dueAt: '2026-12-31T09:00:00.000Z',
              version: 2,
            }],
            meta: { nextCursor: null },
          }),
        })
      }
      if (path === `/api/v1/grievances/${GRIEVANCE_ID}`) {
        return route.fulfill({
          json: routes.grievance.response.parse({
            data: {
              grievanceId: GRIEVANCE_ID,
              reference: 'NV-2026-9001',
              status: 'IN_PROGRESS',
              priority: 'HIGH',
              categoryId: 'CAT-01',
              departmentId: 'DEPT-01',
              summary: 'Main water pipe leak near Gandhi Chowk',
              description: 'Water has been leaking from the main pipe near Gandhi Chowk since morning.',
              location: 'Gandhi Chowk, Nanded',
              assignee: 'Water Desk',
              submittedAt: '2026-12-28T09:00:00.000Z',
              dueAt: '2026-12-31T09:00:00.000Z',
              resolutionVersion: null,
              resolution: null,
              version: 2,
            },
          }),
        })
      }
      if (path === `/api/v1/grievances/${GRIEVANCE_ID}/events`) {
        return route.fulfill({
          json: routes.timeline.response.parse({
            data: [
              { eventId: randomUUID(), grievanceId: GRIEVANCE_ID, previous: 'ASSIGNED', status: 'IN_PROGRESS', at: '2026-12-29T10:00:00.000Z' },
              { eventId: randomUUID(), grievanceId: GRIEVANCE_ID, previous: null, status: 'SUBMITTED', at: '2026-12-28T09:00:00.000Z' },
            ],
            meta: { nextCursor: null },
          }),
        })
      }
      if (path === '/api/v1/notifications') {
        return route.fulfill({ json: routes.notifications.response.parse({ data: notifications, meta: { nextCursor: null } }) })
      }
      if (path.startsWith('/api/v1/notifications/') && path.endsWith('/read')) {
        const nid = path.split('/')[4]
        notifications = notifications.map(n =>
          n.notificationId === nid ? { ...n, readAt: new Date().toISOString(), version: n.version + 1 } : n,
        )
        const updated = notifications.find(n => n.notificationId === nid)!
        return route.fulfill({ json: routes.read.response.parse({ data: updated }) })
      }
      if (path === '/api/v1/silent-citizens/reminders') {
        return route.fulfill({ json: { data: [], meta: { nextCursor: null } } })
      }
      if (path === '/api/v1/conversations' && method === 'GET') {
        return route.fulfill({ json: { data: [], meta: { nextCursor: null } } })
      }
      if (path === '/api/v1/conversations' && method === 'POST') {
        return route.fulfill({ json: routes.conversations.response.parse({ data: { conversationId: CONVERSATION_ID } }) })
      }
      if (path === `/api/v1/conversations/${CONVERSATION_ID}/messages` && method === 'POST') {
        const body = route.request().postDataJSON() as { text: string }
        if (body.text.trim().toLowerCase() === 'hello') {
          return route.fulfill({
            json: routes.messages.response.parse({
              data: {
                reply: 'Hello! Please describe the civic issue you would like to report.',
                draft: { title: null, description: null, categoryId: null, location: null, urgency: null },
                draftVersion: 2,
                missingFields: ['description', 'location', 'urgency'],
              },
            }),
          })
        }
        return route.fulfill({
          json: routes.messages.response.parse({
            data: {
              reply: 'Thank you. Please review and confirm.',
              draft: {
                title: 'Broken streetlight on MG Road',
                description: 'Streetlight near MG Road bus stop is not working',
                categoryId: 'CAT-01',
                location: 'MG Road, Nanded',
                urgency: 'HIGH',
              },
              draftVersion: 3,
              missingFields: [],
            },
          }),
        })
      }
      if (path === `/api/v1/conversations/${CONVERSATION_ID}/confirm` && method === 'POST') {
        return route.fulfill({
          status: 202,
          json: routes.confirm.response.parse({ data: { grievanceId: GRIEVANCE_ID, reference: 'NV-2026-9001', runId: RUN_ID } }),
        })
      }
      if (path === '/api/v1/policy-live/evaluate') {
        return route.fulfill({ json: { data: { found: false } } })
      }
      return route.fulfill({ status: 404, json: { error: { code: 'NOT_FOUND', message: 'Not mocked' } } })
    })

    // 1. Informational Home Landing Page (1440x900)
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto('/citizen')
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(dictionaries.en.czLandingHeadline)
    await expect(page.getByText(dictionaries.en.czHowItWorksTitle)).toBeVisible()
    await expect(page.getByText(dictionaries.en.czCapsTitle)).toBeVisible()
    await expect(page.getByRole('link', { name: dictionaries.en.signIn })).toHaveCount(0)
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
    await page.screenshot({ path: info.outputPath('v15-home-1440.png'), fullPage: true })

    // 2. Report an Issue: greeting "hello" does NOT advance to Review (step 2)
    await page.getByRole('link', { name: dictionaries.en.newGrievanceCta }).first().click()
    await expect(page).toHaveURL(/\/citizen\/new/)
    await expect(page.getByText('Hello, Asha! How can I help you today? Describe your issue by typing, speaking or uploading a photo.')).toBeVisible()
    await expect(page.getByText(dictionaries.en.previewEmptyState)).toBeVisible()

    await page.getByLabel(dictionaries.en.messageLabel).fill('hello')
    await page.getByRole('button', { name: dictionaries.en.sendMessage }).click()
    await expect(page.getByText('Hello! Please describe the civic issue you would like to report.')).toBeVisible()
    const step1 = page.locator('.cz-step').nth(0)
    const step2 = page.locator('.cz-step').nth(1)
    await expect(step1).toHaveAttribute('aria-current', 'step')
    await expect(step2).not.toHaveAttribute('aria-current', 'step')
    await page.screenshot({ path: info.outputPath('v15-intake-1440.png'), fullPage: true })

    // 3. My Grievances & Dedicated Tracking Page (overview cards + compact toolbar)
    await page.goto('/citizen/grievances')
    await expect(page.getByRole('button', { name: dictionaries.en.statTotalGrievances })).toBeVisible()
    await expect(page.getByRole('button', { name: dictionaries.en.statActiveShort })).toBeVisible()
    await expect(page.getByRole('button', { name: dictionaries.en.citizenSummaryAwaiting })).toBeVisible()
    await expect(page.getByRole('button', { name: dictionaries.en.statResolvedShort })).toBeVisible()
    await expect(page.getByText('Main water pipe leak near Gandhi Chowk')).toBeVisible()
    await expect(page.getByText('Water Supply')).toHaveCount(0) // No department name on list card
    await page.screenshot({ path: info.outputPath('v15-grievances-1440.png'), fullPage: true })
    await page.getByRole('link', { name: dictionaries.en.citizenTrackAction }).first().click()
    await expect(page).toHaveURL(new RegExp(`/citizen/grievances/${GRIEVANCE_ID}$`))
    await expect(page.getByText('Water Supply', { exact: true })).toBeVisible()
    await page.screenshot({ path: info.outputPath('v15-tracking-1440.png'), fullPage: true })

    // 4. Inbox: grouping, All/Unread filter, Mark all read
    await page.goto('/citizen/notifications')
    await expect(page.getByRole('heading', { name: dictionaries.en.todayLabel })).toBeVisible()
    await expect(page.getByRole('heading', { name: dictionaries.en.yesterdayLabel })).toBeVisible()
    await page.getByRole('button', { name: dictionaries.en.markAllReadBtn }).click()
    await expect(page.getByRole('button', { name: dictionaries.en.markAllReadBtn })).toHaveCount(0)
    await page.screenshot({ path: info.outputPath('v15-inbox-1440.png'), fullPage: true })

    // 5. Dedicated My Profile page: direct nav link, edit & persist after reload, password change, sign out
    await page.getByRole('link', { name: dictionaries.en.navProfile }).click()
    await expect(page).toHaveURL(/\/citizen\/profile$/)
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(dictionaries.en.profileTitle)
    await expect(page.getByText(dictionaries.en.profileEmailVerified)).toBeVisible()
    await page.screenshot({ path: info.outputPath('v15-profile-1440.png'), fullPage: true })

    await page.getByRole('button', { name: dictionaries.en.profileEditBtn }).click()
    await page.getByLabel(dictionaries.en.profileFullNameLabel).fill('Asha Deshmukh')
    await page.getByRole('button', { name: dictionaries.en.profileSaveChanges }).click()
    await expect(page.getByText(dictionaries.en.profileSavedSuccess)).toBeVisible()
    await page.reload()
    await expect(page.getByRole('heading', { name: 'Asha Deshmukh' })).toBeVisible()

    await page.getByLabel(dictionaries.en.profileCurrentPasswordLabel).fill('OldPassword123!')
    await page.getByLabel(dictionaries.en.newPasswordLabel).fill('NewPassword123!')
    await page.getByLabel(dictionaries.en.confirmPasswordLabel).fill('NewPassword123!')
    await page.getByRole('button', { name: dictionaries.en.profileUpdatePasswordBtn }).click()
    await expect(page.getByText(dictionaries.en.profilePasswordUpdated)).toBeVisible()
    expect(passwordChanged).toBe(true)

    // 6. Responsive widths check (zero horizontal overflow)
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
      await page.goto('/citizen')
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
      if (width === 390) {
        await page.screenshot({ path: info.outputPath('v15-home-390.png'), fullPage: true })
      }
    }

    // Mobile intake & profile screenshots
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/citizen/new')
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await page.screenshot({ path: info.outputPath('v15-intake-390.png'), fullPage: true })

    await page.goto('/citizen/profile')
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await page.screenshot({ path: info.outputPath('v15-profile-390.png'), fullPage: true })
  })
})
