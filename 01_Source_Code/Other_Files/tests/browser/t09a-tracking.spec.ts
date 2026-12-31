import { test, expect } from '@playwright/test'
import { AxeBuilder } from '@axe-core/playwright'
import { randomUUID } from 'node:crypto'
import { errorEnvelope, routes } from '@nivaran/contracts'
import { dictionaries } from '../../../Frontend/src/lib/locale.js'
import { getStaffPortalStrings } from '../../../Frontend/src/features/staff-portal-locale.js'

const CITIZEN_ID = '11111111-1111-4111-8111-111111111111'
const OFFICER_ID = '22222222-2222-4222-8222-222222222222'
const GRIEVANCE_ID = '33333333-3333-4333-8333-333333333333'
const REVIEW_GRIEVANCE_ID = '66666666-6666-4666-8666-666666666666'
const OTHER_GRIEVANCE_ID = '44444444-4444-4444-8444-444444444444'
const SECOND_QUEUE_ID = '77777777-7777-4777-8777-777777777777'
const WORK_ORDER_ID = '88888888-8888-4888-8888-888888888888'
const ROUTING_RECEIPT_ID = '99999999-9999-4999-8999-999999999999'
const DEPT_WATER_ID = 'DEPT-WATER'
const CAT_PIPE_ID = 'CAT-PIPE'

const futureExpiresAt = () => new Date(Date.now() + 3_600_000).toISOString()

const departmentsPayload = routes.departments.response.parse({
  data: [{
    departmentId: DEPT_WATER_ID,
    departmentName: 'Water Supply Dept',
  }],
  meta: { nextCursor: null },
})

const categoriesPayload = routes.categories.response.parse({
  data: [{
    categoryId: CAT_PIPE_ID,
    category: 'Water Supply',
    subcategory: 'Pipe Leak',
    responsibleDepartmentId: DEPT_WATER_ID,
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
})

const sampleGrievance = {
  grievanceId: GRIEVANCE_ID,
  reference: 'NV-2026-1042',
  status: 'ASSIGNED' as const,
  priority: 'HIGH' as const,
  categoryId: CAT_PIPE_ID,
  departmentId: DEPT_WATER_ID,
  summary: 'Main pipeline leak near market square',
  submittedAt: '2026-12-28T09:10:00.000Z',
  dueAt: '2026-12-31T09:10:00.000Z',
  version: 2,
}

const secondGrievance = {
  grievanceId: SECOND_QUEUE_ID,
  reference: 'NV-2026-1043',
  status: 'IN_PROGRESS' as const,
  priority: 'MEDIUM' as const,
  categoryId: CAT_PIPE_ID,
  departmentId: DEPT_WATER_ID,
  summary: 'Low pressure in ward 4 water line',
  submittedAt: '2026-12-27T09:10:00.000Z',
  dueAt: '2026-12-30T09:10:00.000Z',
  version: 3,
}

const sampleDetail = {
  ...sampleGrievance,
  description: 'Water has been leaking continuously near the market square bus stop since morning.',
  location: 'Nanded',
  assignee: 'Water Desk',
  resolutionVersion: null,
  resolution: null,
  routingReceipt: {
    workOrderId: WORK_ORDER_ID,
    receiptId: ROUTING_RECEIPT_ID,
    outcome: 'Simulated routing dispatch recorded',
    at: '2026-12-28T09:11:30.000Z',
    simulated: true as const,
  },
}

const reviewDetail = {
  grievanceId: REVIEW_GRIEVANCE_ID,
  reference: 'NV-2026-1099',
  status: 'HUMAN_REVIEW' as const,
  priority: 'CRITICAL' as const,
  categoryId: null,
  departmentId: null,
  summary: 'Sensitive report awaiting authorized reviewer',
  submittedAt: '2026-12-28T10:00:00.000Z',
  dueAt: null,
  version: 1,
  description: 'Protected synthetic grievance routed directly to human review.',
  location: 'Nanded',
  assignee: null,
  resolutionVersion: null,
  resolution: null,
  routingReceipt: null,
}

// Newest-first timeline events matching API ORDER BY created_at DESC, event_id DESC
const latestEvent = {
  eventId: '55555555-5555-4555-8555-555555555552',
  grievanceId: GRIEVANCE_ID,
  previous: 'SUBMITTED' as const,
  status: 'ASSIGNED' as const,
  at: '2026-12-28T09:11:00.000Z',
}

const earliestEvent = {
  eventId: '55555555-5555-4555-8555-555555555551',
  grievanceId: GRIEVANCE_ID,
  previous: null,
  status: 'SUBMITTED' as const,
  at: '2026-12-28T09:10:00.000Z',
}

test('citizen tracker detail shows routing receipt separately, newest-first timeline with pagination/retry, copy feedback, HUMAN_REVIEW accuracy, locales, zoom, and 403', async ({ page }, testInfo) => {
  const session = { profile: { userId: CITIZEN_ID, role: 'citizen' as const, departmentId: null }, expiresAt: futureExpiresAt() }
  const errors: string[] = []
  page.on('pageerror', err => errors.push(err.message))
  page.on('console', msg => {
    if (msg.type() !== 'error') return
    const text = msg.text()
    if (text.includes('503') || text.includes('403') || text.includes('status of 503') || text.includes('status of 403')) return
    errors.push(text)
  })

  let detailFailures = 0
  let timelineFailures = 0

  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async () => {
          if ((window as unknown as { __failCopy?: boolean }).__failCopy) {
            throw new Error('Clipboard denied')
          }
        },
      },
    })
  })

  await page.route(routes.signIn.path, route =>
    route.fulfill({
      status: 200,
      json: routes.signIn.response.parse({ data: { session, accessToken: 'citizen-tok', refreshToken: 'r' } }),
    }),
  )
  await page.route(routes.authSession.path, route =>
    route.fulfill({ status: 200, json: routes.authSession.response.parse({ data: session }) }),
  )
  await page.route(routes.authProfile.path, route =>
    route.fulfill({
      status: 200,
      json: routes.authProfile.response.parse({
        data: {
          userId: CITIZEN_ID,
          role: 'citizen',
          displayName: null,
          email: null,
          emailVerified: false,
          phone: null,
          locality: null,
          city: null,
          preferredLanguage: 'en',
          createdAt: null,
        },
      }),
    }),
  )
  await page.route(`${routes.departments.path}*`, route => route.fulfill({ status: 200, json: departmentsPayload }))
  await page.route(`${routes.categories.path}*`, route => route.fulfill({ status: 200, json: categoriesPayload }))
  await page.route(`${routes.listConversations.path}*`, route =>
    route.fulfill({ status: 200, json: routes.listConversations.response.parse({ data: [], meta: { nextCursor: null } }) }),
  )
  await page.route(`${routes.notifications.path}*`, route =>
    route.fulfill({ status: 200, json: routes.notifications.response.parse({ data: [], meta: { nextCursor: null } }) }),
  )
  await page.route(`${routes.silentReminders.path}*`, route =>
    route.fulfill({ status: 200, json: routes.silentReminders.response.parse({ data: [], meta: { nextCursor: null } }) }),
  )
  await page.route(`${routes.reviews.path}*`, route =>
    route.fulfill({ status: 200, json: routes.reviews.response.parse({ data: [], meta: { nextCursor: null } }) }),
  )
  await page.route(`${routes.alerts.path}*`, route =>
    route.fulfill({ status: 200, json: routes.alerts.response.parse({ data: [], meta: { nextCursor: null } }) }),
  )
  await page.route('/api/v1/grievances/*/tasks*', route =>
    route.fulfill({ status: 200, json: { data: [] } }),
  )
  await page.route('/api/v1/grievances/*/work-orders*', route =>
    route.fulfill({ status: 200, json: { data: [] } }),
  )
  await page.route('/api/v1/grievances/*/field-evidence*', route =>
    route.fulfill({ status: 200, json: { data: [] } }),
  )
  await page.route('/api/v1/history/search*', route =>
    route.fulfill({ status: 200, json: { data: { items: [], fallbackNotice: null } } }),
  )
  await page.route('/api/v1/sla/clock*', route =>
    route.fulfill({ status: 200, json: { data: { simulatedNow: null, updatedAt: null } } }),
  )
  await page.route(`/api/v1/grievances/${GRIEVANCE_ID}`, route =>
    route.fulfill({ status: 200, json: routes.grievance.response.parse({ data: sampleDetail }) }),
  )
  await page.route(`/api/v1/grievances/${GRIEVANCE_ID}/events*`, route =>
    route.fulfill({ status: 200, json: routes.timeline.response.parse({ data: [], meta: { nextCursor: null } }) }),
  )
  await page.route('/api/v1/grievances/*/priority*', route =>
    route.fulfill({
      status: 200,
      json: {
        data: {
          priority: 'HIGH',
          severity: 'HIGH',
          urgency: 'NEAR_TERM',
          affectedPopulation: null,
          policyDefaultPriority: 'HIGH',
          floorApplied: false,
          unknowns: ['affectedPopulation'],
          requiresHumanReview: false,
          sentimentIgnoredAsDriver: true,
          duplicateCountIgnoredAsPopulation: true,
          explanation: 'Standard high-priority water leak.',
        },
      },
    }),
  )
  await page.route('/api/v1/grievances/*/escalation*', route =>
    route.fulfill({
      status: 200,
      json: {
        data: {
          grievanceId: GRIEVANCE_ID,
          currentLevel: 'DUTY_OFFICER',
          currentOwnerRole: 'DUTY_OFFICER',
          currentOwnerLabel: 'Water Desk',
          nextDeadlineAt: '2026-12-30T10:00:00.000Z',
          disputeReopenCount: 0,
          requiresHumanIntervention: false,
          humanInterventionReason: null,
          originalDueAt: '2026-12-30T10:00:00.000Z',
          originalSubmittedAt: '2026-12-29T10:00:00.000Z',
          escalationHistory: [],
          version: 1,
          updatedAt: '2026-12-29T10:00:00.000Z',
        },
      },
    }),
  )
  await page.route(`${routes.grievances.path}*`, route =>
    route.fulfill({ status: 200, json: routes.grievances.response.parse({ data: [sampleGrievance], meta: { nextCursor: null } }) }),
  )
  await page.route(`/api/v1/grievances/${GRIEVANCE_ID}`, async route => {
    detailFailures++
    if (detailFailures === 1) {
      await route.fulfill({
        status: 503,
        json: errorEnvelope.parse({ error: { code: 'DEPENDENCY_UNAVAILABLE', message: 'Temporary error', requestId: randomUUID() } }),
      })
      return
    }
    await route.fulfill({ status: 200, json: routes.grievance.response.parse({ data: sampleDetail }) })
  })
  await page.route(`/api/v1/grievances/${GRIEVANCE_ID}/events*`, async route => {
    const url = new URL(route.request().url())
    const cursor = url.searchParams.get('cursor')
    if (cursor === 'earlier-cursor') {
      await route.fulfill({
        status: 200,
        json: routes.timeline.response.parse({ data: [earliestEvent], meta: { nextCursor: null } }),
      })
      return
    }
    timelineFailures++
    if (timelineFailures === 1) {
      await route.fulfill({
        status: 503,
        json: errorEnvelope.parse({ error: { code: 'DEPENDENCY_UNAVAILABLE', message: 'Timeline down', requestId: randomUUID() } }),
      })
      return
    }
    await route.fulfill({
      status: 200,
      json: routes.timeline.response.parse({ data: [latestEvent], meta: { nextCursor: 'earlier-cursor' } }),
    })
  })
  await page.route(`/api/v1/grievances/${REVIEW_GRIEVANCE_ID}`, route =>
    route.fulfill({ status: 200, json: routes.grievance.response.parse({ data: reviewDetail }) }),
  )
  await page.route(`/api/v1/grievances/${REVIEW_GRIEVANCE_ID}/events*`, route =>
    route.fulfill({ status: 200, json: routes.timeline.response.parse({ data: [], meta: { nextCursor: null } }) }),
  )
  await page.route(`/api/v1/grievances/${OTHER_GRIEVANCE_ID}`, route =>
    route.fulfill({
      status: 403,
      json: errorEnvelope.parse({ error: { code: 'FORBIDDEN', message: 'Access denied', requestId: randomUUID() } }),
    }),
  )

  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/sign-in')
  await page.getByLabel(dictionaries.en.emailLabel).fill('citizen@example.org')
  await page.getByLabel(dictionaries.en.passwordLabel, { exact: true }).fill('SafePassword123!')
  await page.getByRole('button', { name: dictionaries.en.signIn }).click()
  await expect(page).toHaveURL(/\/citizen\/new$/)

  // Open detail from /citizen/grievances CaseRow link -> detail 503 retry succeeds -> timeline 503 retry succeeds
  await page.goto('/citizen/grievances')
  await page.getByRole('link', { name: dictionaries.en.citizenTrackAction }).first().click()
  await expect(page).toHaveURL(new RegExp(`/citizen/grievances/${GRIEVANCE_ID}$`))
  await expect(page.getByRole('alert')).toContainText(dictionaries.en.unavailable)
  await page.getByRole('button', { name: dictionaries.en.retry }).click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(sampleGrievance.summary)
  await expect(page.getByText('NV-2026-1042', { exact: true })).toBeVisible()
  await expect(page.getByText('Water Supply Dept')).toBeVisible()

  // Routing receipt is distinct from resolution receipt; resolution card MUST NOT appear
  await expect(page.getByText(dictionaries.en.routingReceiptTitle)).toBeVisible()
  await expect(page.getByText(ROUTING_RECEIPT_ID)).toBeVisible()
  await expect(page.getByText(dictionaries.en.routingReceiptNote)).toBeVisible()
  await expect(page.getByRole('heading', { name: dictionaries.en.resolutionTitle })).toHaveCount(0)

  // Activity history inline -> Timeline error -> retry -> newest event first -> load earlier updates appends older event
  const timelineSection = page.getByRole('region', { name: dictionaries.en.activityHistoryTitle })
  await expect(timelineSection.getByRole('alert')).toContainText(dictionaries.en.unavailable)
  await timelineSection.getByRole('button', { name: dictionaries.en.retry }).click()
  await expect(page.locator('.timeline-item')).toHaveCount(1)
  await page.getByRole('button', { name: dictionaries.en.loadMoreTimeline }).click()
  await expect(page.locator('.timeline-item')).toHaveCount(2)
  const firstTimelineText = await page.locator('.timeline-item').first().textContent()
  const secondTimelineText = await page.locator('.timeline-item').nth(1).textContent()
  expect(firstTimelineText).toContain(dictionaries.en.status_ASSIGNED)
  expect(secondTimelineText).toContain(dictionaries.en.timelineInitial)

  // Copy reference: success announces once; failure uses error styling
  await page.getByRole('button', { name: dictionaries.en.copyReference }).click()
  await expect(page.getByText(dictionaries.en.referenceCopied)).toHaveCount(1)
  await page.evaluate(() => { (window as unknown as { __failCopy?: boolean }).__failCopy = true })
  await page.getByRole('button', { name: dictionaries.en.copyReference }).click()
  await expect(page.locator('.detail-copy-status')).toHaveAttribute('data-state', 'failed')
  await expect(page.locator('.detail-copy-status')).toHaveText(dictionaries.en.copyFailed)

  // Preserved original grievance description is visible in details card.
  await expect(page.getByText(sampleDetail.description)).toBeVisible()

  // Reload preserves detail view cleanly and passes strict axe
  await page.reload()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(sampleGrievance.summary)
  const a11yDesktop = await new AxeBuilder({ page }).analyze()
  expect(a11yDesktop.violations.map(v => [v.id, v.impact])).toEqual([])
  await page.screenshot({ path: testInfo.outputPath('t09a-citizen-detail-desktop.png'), fullPage: true })

  // Tablet (768px) + Hindi locale check
  await page.setViewportSize({ width: 768, height: 900 })
  await page.getByRole('combobox', { name: dictionaries.en.language }).selectOption('hi')
  await expect(page.getByRole('heading', { name: dictionaries.hi.progressTitle })).toBeVisible()
  await expect(page.getByText(dictionaries.hi.routingReceiptTitle)).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true)
  expect((await new AxeBuilder({ page }).analyze()).violations.map(v => [v.id, v.impact])).toEqual([])

  // Mobile (360px) + Marathi locale + active bottom-nav Track tab
  await page.setViewportSize({ width: 360, height: 800 })
  await page.getByRole('combobox', { name: dictionaries.hi.language }).selectOption('mr')
  await expect(page.getByRole('heading', { name: dictionaries.mr.progressTitle })).toBeVisible()
  await expect(page.locator('.bottom-nav').getByRole('link', { name: dictionaries.mr.navMyGrievances })).toHaveAttribute('aria-current', 'page')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true)
  await page.screenshot({ path: testInfo.outputPath('t09a-citizen-detail-mobile-mr.png'), fullPage: true })

  // Narrow 320px + 200% zoom reflow check
  await page.setViewportSize({ width: 320, height: 700 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true)
  await page.setViewportSize({ width: 720, height: 600 })
  await page.addStyleTag({ content: 'html { font-size: 200% }' })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true)
  await page.addStyleTag({ content: 'html { font-size: 100% }' })

  // HUMAN_REVIEW case must display "Human review" stage title, never "Assigned"
  await page.getByRole('combobox', { name: dictionaries.mr.language }).selectOption('en')
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(`/citizen/grievances/${REVIEW_GRIEVANCE_ID}`)
  await expect(page.locator('.cz-stepper')).toContainText(dictionaries.en.stageHumanReview)
  await expect(page.locator('.cz-step.is-paused')).not.toContainText(dictionaries.en.stageAssigned)

  // Forbidden cross-account read renders safe denial without leaking record data.
  await page.goto(`/citizen/grievances/${OTHER_GRIEVANCE_ID}`)
  await expect(page.getByRole('alert')).toContainText(dictionaries.en.errForbidden)
  expect(errors).toEqual([])
})

test('officer queue filters persist on return, previews/paginates/retries, mobile card navigates, keeps brand/notice, blocks 403, and passes strict axe', async ({ page }, testInfo) => {
  const session = { profile: { userId: OFFICER_ID, role: 'officer' as const, departmentId: DEPT_WATER_ID }, expiresAt: futureExpiresAt() }
  const errors: string[] = []
  page.on('pageerror', err => errors.push(err.message))
  page.on('console', msg => {
    if (msg.type() !== 'error') return
    const text = msg.text()
    if (text.includes('503') || text.includes('403') || text.includes('status of 503') || text.includes('status of 403')) return
    errors.push(text)
  })

  const seenQueries: string[] = []
  let failQueueOnce = true

  await page.route(routes.signIn.path, route =>
    route.fulfill({
      status: 200,
      json: routes.signIn.response.parse({ data: { session, accessToken: 'officer-tok', refreshToken: 'r' } }),
    }),
  )
  await page.route(routes.authSession.path, route =>
    route.fulfill({ status: 200, json: routes.authSession.response.parse({ data: session }) }),
  )
  await page.route(routes.authProfile.path, route =>
    route.fulfill({
      status: 200,
      json: routes.authProfile.response.parse({
        data: {
          userId: CITIZEN_ID,
          role: 'citizen',
          displayName: null,
          email: null,
          emailVerified: false,
          phone: null,
          locality: null,
          city: null,
          preferredLanguage: 'en',
          createdAt: null,
        },
      }),
    }),
  )
  await page.route(`${routes.departments.path}*`, route => route.fulfill({ status: 200, json: departmentsPayload }))
  await page.route(`${routes.categories.path}*`, route => route.fulfill({ status: 200, json: categoriesPayload }))
  await page.route(`${routes.listConversations.path}*`, route =>
    route.fulfill({ status: 200, json: routes.listConversations.response.parse({ data: [], meta: { nextCursor: null } }) }),
  )
  await page.route(`${routes.notifications.path}*`, route =>
    route.fulfill({ status: 200, json: routes.notifications.response.parse({ data: [], meta: { nextCursor: null } }) }),
  )
  await page.route(`${routes.silentReminders.path}*`, route =>
    route.fulfill({ status: 200, json: routes.silentReminders.response.parse({ data: [], meta: { nextCursor: null } }) }),
  )
  await page.route(`${routes.reviews.path}*`, route =>
    route.fulfill({ status: 200, json: routes.reviews.response.parse({ data: [], meta: { nextCursor: null } }) }),
  )
  await page.route(`${routes.alerts.path}*`, route =>
    route.fulfill({ status: 200, json: routes.alerts.response.parse({ data: [], meta: { nextCursor: null } }) }),
  )
  await page.route('/api/v1/grievances/*/tasks*', route =>
    route.fulfill({ status: 200, json: { data: [] } }),
  )
  await page.route('/api/v1/grievances/*/work-orders*', route =>
    route.fulfill({ status: 200, json: { data: [] } }),
  )
  await page.route('/api/v1/grievances/*/field-evidence*', route =>
    route.fulfill({ status: 200, json: { data: [] } }),
  )
  await page.route('/api/v1/history/search*', route =>
    route.fulfill({ status: 200, json: { data: { items: [], fallbackNotice: null } } }),
  )
  await page.route('/api/v1/sla/clock*', route =>
    route.fulfill({ status: 200, json: { data: { simulatedNow: null, updatedAt: null } } }),
  )
  await page.route(`/api/v1/grievances/${GRIEVANCE_ID}`, route =>
    route.fulfill({ status: 200, json: routes.grievance.response.parse({ data: sampleDetail }) }),
  )
  await page.route(`/api/v1/grievances/${GRIEVANCE_ID}/events*`, route =>
    route.fulfill({ status: 200, json: routes.timeline.response.parse({ data: [], meta: { nextCursor: null } }) }),
  )
  await page.route('/api/v1/grievances/*/priority*', route =>
    route.fulfill({
      status: 200,
      json: {
        data: {
          priority: 'HIGH',
          severity: 'HIGH',
          urgency: 'NEAR_TERM',
          affectedPopulation: null,
          policyDefaultPriority: 'HIGH',
          floorApplied: false,
          unknowns: ['affectedPopulation'],
          requiresHumanReview: false,
          sentimentIgnoredAsDriver: true,
          duplicateCountIgnoredAsPopulation: true,
          explanation: 'Standard high-priority water leak.',
        },
      },
    }),
  )
  await page.route('/api/v1/grievances/*/escalation*', route =>
    route.fulfill({
      status: 200,
      json: {
        data: {
          grievanceId: GRIEVANCE_ID,
          currentLevel: 'DUTY_OFFICER',
          currentOwnerRole: 'DUTY_OFFICER',
          currentOwnerLabel: 'Water Desk',
          nextDeadlineAt: '2026-12-30T10:00:00.000Z',
          disputeReopenCount: 0,
          requiresHumanIntervention: false,
          humanInterventionReason: null,
          originalDueAt: '2026-12-30T10:00:00.000Z',
          originalSubmittedAt: '2026-12-29T10:00:00.000Z',
          escalationHistory: [],
          version: 1,
          updatedAt: '2026-12-29T10:00:00.000Z',
        },
      },
    }),
  )
  await page.route(`${routes.grievances.path}*`, route => {
    const url = new URL(route.request().url())
    seenQueries.push(url.search)
    if (failQueueOnce) {
      failQueueOnce = false
      return route.fulfill({
        status: 503,
        json: errorEnvelope.parse({ error: { code: 'DEPENDENCY_UNAVAILABLE', message: 'Queue error', requestId: randomUUID() } }),
      })
    }
    if (url.searchParams.get('status') === 'CLOSED') {
      return route.fulfill({ status: 200, json: routes.grievances.response.parse({ data: [], meta: { nextCursor: null } }) })
    }
    if (url.searchParams.get('cursor') === 'page-2') {
      return route.fulfill({ status: 200, json: routes.grievances.response.parse({ data: [secondGrievance], meta: { nextCursor: null } }) })
    }
    if (url.searchParams.get('priority') === 'HIGH' && url.searchParams.get('search') === 'pipeline') {
      return route.fulfill({ status: 200, json: routes.grievances.response.parse({ data: [sampleGrievance], meta: { nextCursor: null } }) })
    }
    return route.fulfill({ status: 200, json: routes.grievances.response.parse({ data: [sampleGrievance], meta: { nextCursor: 'page-2' } }) })
  })
  await page.route(`/api/v1/grievances/${GRIEVANCE_ID}`, route =>
    route.fulfill({ status: 200, json: routes.grievance.response.parse({ data: sampleDetail }) }),
  )
  await page.route(`/api/v1/grievances/${GRIEVANCE_ID}/events*`, route =>
    route.fulfill({ status: 200, json: routes.timeline.response.parse({ data: [latestEvent], meta: { nextCursor: null } }) }),
  )
  await page.route(`/api/v1/grievances/${OTHER_GRIEVANCE_ID}`, route =>
    route.fulfill({
      status: 403,
      json: errorEnvelope.parse({ error: { code: 'FORBIDDEN', message: 'Cross-department denied', requestId: randomUUID() } }),
    }),
  )

  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/sign-in')
  await page.getByLabel(dictionaries.en.emailLabel).fill('officer@example.org')
  await page.getByLabel(dictionaries.en.passwordLabel, { exact: true }).fill('SafePassword123!')
  await page.getByRole('button', { name: dictionaries.en.signIn }).click()
  await expect(page).toHaveURL(/\/officer$/)

  // Queue initial error -> retry succeeds
  await expect(page.getByRole('alert')).toContainText(dictionaries.en.unavailable)
  await page.getByRole('button', { name: dictionaries.en.retry }).click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(dictionaries.en.officerQueueTitle)
  await expect(page.getByText('NV-2026-1042').first()).toBeVisible()

  // Pagination loads second case
  await page.getByRole('button', { name: dictionaries.en.loadMoreCases }).click()
  await expect(page.getByText('NV-2026-1043').first()).toBeVisible()

  const a11yDesktop = await new AxeBuilder({ page }).analyze()
  expect(a11yDesktop.violations.map(v => [v.id, v.impact])).toEqual([])
  await page.screenshot({ path: testInfo.outputPath('t09a-officer-queue-desktop.png'), fullPage: true })

  // Empty filter state -> clear filters
  await page.getByLabel(dictionaries.en.statusFilterLabel).selectOption('CLOSED')
  await expect(page.getByText(dictionaries.en.emptyFilteredTitle)).toBeVisible()
  await page.getByRole('button', { name: dictionaries.en.clearFilters }).first().click()
  await expect(page.getByText('NV-2026-1042').first()).toBeVisible()

  // Combined filters persist across opening detail and clicking "Back to queue"
  await page.getByLabel(dictionaries.en.priorityFilterLabel).selectOption('HIGH')
  await page.getByLabel(dictionaries.en.searchLabel).fill('pipeline')
  await expect(page).toHaveURL(/priority=HIGH/)
  await expect(page).toHaveURL(/search=pipeline/)
  await page.locator('.ops-view-btn').first().click()
  await expect(page).toHaveURL(new RegExp(`/officer/grievances/${GRIEVANCE_ID}\\?.*priority=HIGH`))
  await expect(page.getByText(dictionaries.en.staffActionsSubtitle)).toBeVisible()
  await expect(page.getByText(dictionaries.en.routingReceiptTitle)).toBeVisible()
  await page.reload()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(sampleGrievance.summary)

  await page.getByRole('link', { name: dictionaries.en.backToQueue }).click()
  await expect(page).toHaveURL(/\/officer\?.*priority=HIGH/)
  await expect(page).toHaveURL(/search=pipeline/)
  await expect(page.getByLabel(dictionaries.en.priorityFilterLabel)).toHaveValue('HIGH')
  await expect(page.getByLabel(dictionaries.en.searchLabel)).toHaveValue('pipeline')
  expect(seenQueries.some(q => q.includes('priority=HIGH') && q.includes('search=pipeline'))).toBe(true)

  // Cross-department 403 denied
  await page.goto(`/officer/grievances/${OTHER_GRIEVANCE_ID}`)
  await expect(page.getByRole('alert')).toContainText(dictionaries.en.errForbidden)

  // Role guard: officer denied on /citizen
  await page.goto('/citizen')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(dictionaries.en.forbiddenTitle)

  // Tablet (768px) + Hindi locale check
  await page.setViewportSize({ width: 768, height: 900 })
  await page.goto('/officer')
  await page.locator('.staff-mobile-header select').selectOption('hi')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(dictionaries.hi.officerQueueTitle)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true)
  expect((await new AxeBuilder({ page }).analyze()).violations.map(v => [v.id, v.impact])).toEqual([])

  // Mobile (360px) + Marathi locale: brand mark and simulated notice stay visible, tapping card navigates directly
  await page.setViewportSize({ width: 360, height: 800 })
  await page.locator('.staff-mobile-header select').selectOption('mr')
  await expect(page.locator('.staff-mobile-header .staff-rail-brand')).toBeVisible()
  await expect(page.getByText(getStaffPortalStrings('mr').footerDisclaimer)).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true)
  await page.screenshot({ path: testInfo.outputPath('t09a-officer-queue-mobile.png'), fullPage: true })
  await page.locator('.ops-view-btn').first().click()
  await expect(page).toHaveURL(new RegExp(`/officer/grievances/${GRIEVANCE_ID}$`))
  expect(errors).toEqual([])
})

test('intake confirmation receipt tracks directly to /citizen/grievances/:id', async ({ page }) => {
  const convId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
  const runId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
  const session = { profile: { userId: CITIZEN_ID, role: 'citizen' as const, departmentId: null }, expiresAt: futureExpiresAt() }

  await page.addInitScript(() => { sessionStorage.setItem('nivaran.accessToken', 'citizen-tok') })
  await page.route(routes.authSession.path, route =>
    route.fulfill({ status: 200, json: routes.authSession.response.parse({ data: session }) }),
  )
  await page.route(routes.authProfile.path, route =>
    route.fulfill({
      status: 200,
      json: routes.authProfile.response.parse({
        data: {
          userId: CITIZEN_ID,
          role: 'citizen',
          displayName: null,
          email: null,
          emailVerified: false,
          phone: null,
          locality: null,
          city: null,
          preferredLanguage: 'en',
          createdAt: null,
        },
      }),
    }),
  )
  await page.route(`${routes.departments.path}*`, route => route.fulfill({ status: 200, json: departmentsPayload }))
  await page.route(`${routes.categories.path}*`, route => route.fulfill({ status: 200, json: categoriesPayload }))
  await page.route(`${routes.listConversations.path}*`, route =>
    route.fulfill({ status: 200, json: routes.listConversations.response.parse({ data: [], meta: { nextCursor: null } }) }),
  )
  await page.route(`${routes.notifications.path}*`, route =>
    route.fulfill({ status: 200, json: routes.notifications.response.parse({ data: [], meta: { nextCursor: null } }) }),
  )
  await page.route(`${routes.silentReminders.path}*`, route =>
    route.fulfill({ status: 200, json: routes.silentReminders.response.parse({ data: [], meta: { nextCursor: null } }) }),
  )
  await page.route(`${routes.reviews.path}*`, route =>
    route.fulfill({ status: 200, json: routes.reviews.response.parse({ data: [], meta: { nextCursor: null } }) }),
  )
  await page.route(`${routes.alerts.path}*`, route =>
    route.fulfill({ status: 200, json: routes.alerts.response.parse({ data: [], meta: { nextCursor: null } }) }),
  )
  await page.route('/api/v1/grievances/*/tasks*', route =>
    route.fulfill({ status: 200, json: { data: [] } }),
  )
  await page.route('/api/v1/grievances/*/work-orders*', route =>
    route.fulfill({ status: 200, json: { data: [] } }),
  )
  await page.route('/api/v1/grievances/*/field-evidence*', route =>
    route.fulfill({ status: 200, json: { data: [] } }),
  )
  await page.route('/api/v1/history/search*', route =>
    route.fulfill({ status: 200, json: { data: { items: [], fallbackNotice: null } } }),
  )
  await page.route('/api/v1/sla/clock*', route =>
    route.fulfill({ status: 200, json: { data: { simulatedNow: null, updatedAt: null } } }),
  )
  await page.route(`/api/v1/grievances/${GRIEVANCE_ID}`, route =>
    route.fulfill({ status: 200, json: routes.grievance.response.parse({ data: sampleDetail }) }),
  )
  await page.route(`/api/v1/grievances/${GRIEVANCE_ID}/events*`, route =>
    route.fulfill({ status: 200, json: routes.timeline.response.parse({ data: [], meta: { nextCursor: null } }) }),
  )
  await page.route('/api/v1/grievances/*/priority*', route =>
    route.fulfill({
      status: 200,
      json: {
        data: {
          priority: 'HIGH',
          severity: 'HIGH',
          urgency: 'NEAR_TERM',
          affectedPopulation: null,
          policyDefaultPriority: 'HIGH',
          floorApplied: false,
          unknowns: ['affectedPopulation'],
          requiresHumanReview: false,
          sentimentIgnoredAsDriver: true,
          duplicateCountIgnoredAsPopulation: true,
          explanation: 'Standard high-priority water leak.',
        },
      },
    }),
  )
  await page.route('/api/v1/grievances/*/escalation*', route =>
    route.fulfill({
      status: 200,
      json: {
        data: {
          grievanceId: GRIEVANCE_ID,
          currentLevel: 'DUTY_OFFICER',
          currentOwnerRole: 'DUTY_OFFICER',
          currentOwnerLabel: 'Water Desk',
          nextDeadlineAt: '2026-12-30T10:00:00.000Z',
          disputeReopenCount: 0,
          requiresHumanIntervention: false,
          humanInterventionReason: null,
          originalDueAt: '2026-12-30T10:00:00.000Z',
          originalSubmittedAt: '2026-12-29T10:00:00.000Z',
          escalationHistory: [],
          version: 1,
          updatedAt: '2026-12-29T10:00:00.000Z',
        },
      },
    }),
  )
  await page.route(routes.conversations.path, route =>
    route.fulfill({ status: 200, json: routes.conversations.response.parse({ data: { conversationId: convId } }) }),
  )
  await page.route(`/api/v1/conversations/${convId}/messages`, route =>
    route.fulfill({
      status: 200,
      json: routes.messages.response.parse({
        data: {
          reply: 'Review your draft.',
          draft: { description: 'Pipeline leak', categoryId: CAT_PIPE_ID, location: 'Nanded', urgency: 'HIGH' },
          draftVersion: 2,
          missingFields: [],
        },
      }),
    }),
  )
  await page.route(`/api/v1/conversations/${convId}/confirm`, route =>
    route.fulfill({
      status: 202,
      json: routes.confirm.response.parse({ data: { grievanceId: GRIEVANCE_ID, reference: 'NV-2026-1042', runId } }),
    }),
  )
  await page.route(`/api/v1/grievances/${GRIEVANCE_ID}`, route =>
    route.fulfill({ status: 200, json: routes.grievance.response.parse({ data: sampleDetail }) }),
  )
  await page.route(`/api/v1/grievances/${GRIEVANCE_ID}/events*`, route =>
    route.fulfill({ status: 200, json: routes.timeline.response.parse({ data: [latestEvent], meta: { nextCursor: null } }) }),
  )

  await page.goto('/citizen/new')
  await page.getByLabel(dictionaries.en.messageLabel).fill('Pipeline leak in Nanded')
  await page.getByRole('button', { name: dictionaries.en.sendMessage }).click()
  await page.getByRole('button', { name: dictionaries.en.confirmBtnShort }).click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(dictionaries.en.receiptTitle)
  await page.getByRole('link', { name: dictionaries.en.trackCaseCta }).click()
  await expect(page).toHaveURL(new RegExp(`/citizen/grievances/${GRIEVANCE_ID}$`))
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(sampleGrievance.summary)
})
