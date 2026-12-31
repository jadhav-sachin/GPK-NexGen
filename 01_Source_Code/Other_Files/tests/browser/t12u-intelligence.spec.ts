import { test, expect } from '@playwright/test'
import { AxeBuilder } from '@axe-core/playwright'
import { randomUUID } from 'node:crypto'
import { errorEnvelope, routes } from '@nivaran/contracts'
import { dictionaries } from '../../../Frontend/src/lib/locale.js'

const CITIZEN_ID = '11111111-1111-4111-8111-111111111111'
const OFFICER_ID = '22222222-2222-4222-8222-222222222222'
const GRIEVANCE_ID = '33333333-3333-4333-8333-333333333333'
const CONV_ID = '44444444-4444-4444-8444-444444444444'
const RUN_OK_ID = '55555555-5555-4555-8555-555555555551'
const RUN_FAIL_ID = '55555555-5555-4555-8555-555555555552'
const RUN_RETRY_ID = '55555555-5555-4555-8555-555555555553'
const DEPT_ID = 'D002'
const POLICY_VERSION = 'a'.repeat(64)

const futureExpiresAt = () => new Date(Date.now() + 3_600_000).toISOString()

const departmentsPayload = routes.departments.response.parse({
  data: [{ departmentId: DEPT_ID, departmentName: 'Water Supply Department' }],
  meta: { nextCursor: null },
})

const sampleRuns = [
  {
    runId: RUN_OK_ID,
    grievanceId: GRIEVANCE_ID,
    conversationId: CONV_ID,
    state: 'SUCCEEDED' as const,
    startedAt: '2026-12-29T10:00:00.000Z',
    finishedAt: '2026-12-29T10:00:03.400Z',
  },
  {
    runId: RUN_RETRY_ID,
    grievanceId: GRIEVANCE_ID,
    conversationId: null,
    state: 'RETRY' as const,
    startedAt: '2026-12-29T09:50:00.000Z',
    finishedAt: null,
  },
  {
    runId: RUN_FAIL_ID,
    grievanceId: GRIEVANCE_ID,
    conversationId: null,
    state: 'FAILED' as const,
    startedAt: '2026-12-29T09:40:00.000Z',
    finishedAt: '2026-12-29T09:40:05.000Z',
  },
]

const okEvents = routes.runEvents.response.parse({
  data: {
    events: [
      {
        eventId: '66666666-6666-4666-8666-666666666601',
        runId: RUN_OK_ID,
        sequence: 1,
        step: 'INTAKE',
        state: 'SUCCEEDED',
        at: '2026-12-29T10:00:00.000Z',
        reason: null,
        evidenceIds: [],
      },
      {
        eventId: '66666666-6666-4666-8666-666666666602',
        runId: RUN_OK_ID,
        sequence: 2,
        step: 'RETRIEVAL',
        state: 'SUCCEEDED',
        at: '2026-12-29T10:00:01.000Z',
        reason: null,
        evidenceIds: ['GRV-00001', 'GRV-00002'],
      },
      {
        eventId: '66666666-6666-4666-8666-666666666603',
        runId: RUN_OK_ID,
        sequence: 3,
        step: 'POLICY',
        state: 'REVIEW',
        at: '2026-12-29T10:00:02.000Z',
        reason: 'SENSITIVE',
        evidenceIds: [],
      },
    ],
    pollAfterMs: 60_000,
  },
})

const failEvents = routes.runEvents.response.parse({
  data: {
    events: [
      {
        eventId: '66666666-6666-4666-8666-666666666611',
        runId: RUN_FAIL_ID,
        sequence: 1,
        step: 'EXECUTION',
        state: 'FAILED',
        at: '2026-12-29T09:40:05.000Z',
        reason: 'FAILED_ACTION',
        evidenceIds: [],
      },
    ],
    pollAfterMs: 60_000,
  },
})

const retryEvents = routes.runEvents.response.parse({
  data: {
    events: [
      {
        eventId: '66666666-6666-4666-8666-666666666621',
        runId: RUN_RETRY_ID,
        sequence: 1,
        step: 'EXECUTION',
        state: 'RETRY',
        at: '2026-12-29T09:50:01.000Z',
        reason: 'FAILED_ACTION',
        evidenceIds: [],
      },
    ],
    pollAfterMs: 2_000,
  },
})

const sampleAudit = routes.audit.response.parse({
  data: [
    {
      eventId: '77777777-7777-4777-8777-777777777701',
      requestId: '88888888-8888-4888-8888-888888888801',
      runId: RUN_OK_ID,
      targetId: GRIEVANCE_ID,
      at: '2026-12-29T10:00:02.000Z',
      actor: 'AI_SYSTEM',
      action: 'grievance.assess_gate',
      model: 'gemini-3.5-flash-lite',
      tool: 'assess_and_gate',
      confidence: null,
      policyVersion: POLICY_VERSION,
      reason: 'SENSITIVE',
      outcome: 'REVIEW',
      decisionSummary: 'Routed sensitive case to human review (redacted summary).',
    },
  ],
  meta: { nextCursor: null },
})

test('T12u redirects unauthenticated users and denies citizen role on /intelligence', async ({ page }) => {
  await page.goto('/intelligence')
  await expect(page).toHaveURL(/\/sign-in\?returnTo=%2Fintelligence/)

  const citizenSession = {
    profile: { userId: CITIZEN_ID, role: 'citizen' as const, departmentId: null },
    expiresAt: futureExpiresAt(),
  }
  await page.route(routes.signIn.path, route =>
    route.fulfill({
      status: 200,
      json: routes.signIn.response.parse({
        data: { session: citizenSession, accessToken: 'cit-tok', refreshToken: 'r' },
      }),
    }),
  )
  await page.route(routes.authSession.path, route =>
    route.fulfill({ status: 200, json: routes.authSession.response.parse({ data: citizenSession }) }),
  )

  await page.getByLabel(dictionaries.en.emailLabel).fill('citizen@example.com')
  await page.getByLabel(dictionaries.en.passwordLabel, { exact: true }).fill('password123')
  await page.getByRole('button', { name: dictionaries.en.signIn }).click()
  // Safe returnTo keeps citizen on /citizen/new after sign-in, never redirecting to staff route.
  await expect(page).toHaveURL(/\/citizen\/new$/)
  // Direct navigation to /intelligence while signed in as citizen is explicitly denied.
  await page.goto('/intelligence')
  await expect(page.getByRole('heading', { name: dictionaries.en.forbiddenTitle })).toBeVisible()
})

test('T12u officer intelligence view covers error/retry, empty, runs/events, audit, 3 locales, mobile/desktop, and a11y', async ({ page }) => {
  const officerSession = {
    profile: { userId: OFFICER_ID, role: 'officer' as const, departmentId: DEPT_ID },
    expiresAt: futureExpiresAt(),
  }
  const errors: string[] = []
  page.on('pageerror', err => errors.push(err.message))
  page.on('console', msg => {
    if (msg.type() !== 'error') return
    const text = msg.text()
    if (text.includes('503') || text.includes('status of 503')) return
    errors.push(text)
  })

  let runsCalls = 0
  await page.route(routes.signIn.path, route =>
    route.fulfill({
      status: 200,
      json: routes.signIn.response.parse({
        data: { session: officerSession, accessToken: 'off-tok', refreshToken: 'r' },
      }),
    }),
  )
  await page.route(routes.authSession.path, route =>
    route.fulfill({ status: 200, json: routes.authSession.response.parse({ data: officerSession }) }),
  )
  await page.route(`${routes.departments.path}*`, route =>
    route.fulfill({ status: 200, json: departmentsPayload }),
  )
  await page.route(`${routes.runs.path}?*`, async route => {
    runsCalls++
    if (runsCalls === 1) {
      await route.fulfill({
        status: 503,
        json: errorEnvelope.parse({
          error: { code: 'DEPENDENCY_UNAVAILABLE', message: 'Temporary outage', requestId: randomUUID() },
        }),
      })
      return
    }
    if (runsCalls === 2) {
      await route.fulfill({
        status: 200,
        json: routes.runs.response.parse({ data: [], meta: { nextCursor: null } }),
      })
      return
    }
    await route.fulfill({
      status: 200,
      json: routes.runs.response.parse({ data: sampleRuns, meta: { nextCursor: null } }),
    })
  })
  for (const run of sampleRuns) {
    await page.route(`/api/v1/runs/${run.runId}`, route =>
      route.fulfill({ status: 200, json: routes.run.response.parse({ data: run }) }),
    )
  }
  await page.route(`/api/v1/runs/${RUN_OK_ID}/events*`, route =>
    route.fulfill({ status: 200, json: okEvents }),
  )
  await page.route(`/api/v1/runs/${RUN_RETRY_ID}/events*`, route =>
    route.fulfill({ status: 200, json: retryEvents }),
  )
  await page.route(`/api/v1/runs/${RUN_FAIL_ID}/events*`, route =>
    route.fulfill({ status: 200, json: failEvents }),
  )
  await page.route(`${routes.audit.path}*`, route =>
    route.fulfill({ status: 200, json: sampleAudit }),
  )

  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/sign-in?returnTo=%2Fintelligence')
  await page.getByLabel(dictionaries.en.emailLabel).fill('officer@example.com')
  await page.getByLabel(dictionaries.en.passwordLabel, { exact: true }).fill('password123')
  await page.getByRole('button', { name: dictionaries.en.signIn }).click()

  // First load -> honest error state with retry button
  await expect(page.getByText(dictionaries.en.unavailable)).toBeVisible()
  await page.getByRole('button', { name: dictionaries.en.retry }).click()

  // Second load -> honest empty state
  await expect(page.getByRole('heading', { name: dictionaries.en.intelRunsEmptyTitle })).toBeVisible()
  await page.getByRole('button', { name: dictionaries.en.intelRefreshCta }).click()

  // Third load -> populated runs with real steps, evidence IDs, and explicit trace unavailable notice
  await expect(page.getByText('GRV-00001')).toBeVisible()
  await expect(page.getByText('GRV-00002')).toBeVisible()
  await expect(page.getByText(dictionaries.en.intelTraceUnavailable)).toBeVisible()
  await expect(page.getByText(dictionaries.en.intelStateNote_SUCCEEDED)).toBeVisible()
  await expect(page.getByText(dictionaries.en.reviewReason_SENSITIVE)).toBeVisible()

  await page.screenshot({ path: 'test-results/t12u-desktop-en.png', fullPage: true })
  const axe = await new AxeBuilder({ page }).analyze()
  expect(axe.violations.filter(v => v.impact === 'critical' || v.impact === 'serious')).toEqual([])

  // Retry and Failed indicators
  await page.locator('.intel-run-row').nth(1).click()
  await expect(page.getByText(dictionaries.en.intelStateNote_RETRY)).toBeVisible()
  await expect(page.getByText('Next recommended refresh: 2s')).toBeVisible()

  await page.locator('.intel-run-row').nth(2).click()
  await expect(page.getByText(dictionaries.en.intelStateNote_FAILED)).toBeVisible()

  // Audit history tab (HI locale check + confidence unavailable)
  await page.getByRole('tab', { name: dictionaries.en.intelTabAudit }).click()
  await expect(page.getByText('Routed sensitive case to human review (redacted summary).')).toBeVisible()
  await expect(page.getByText(dictionaries.en.intelAuditConfidenceUnavailable)).toBeVisible()

  const localeSelect = page.getByRole('combobox', { name: dictionaries.en.language }).first()
  await localeSelect.selectOption('hi')
  await expect(page.getByRole('heading', { name: dictionaries.hi.intelTitle })).toBeVisible()
  await expect(page.getByText(dictionaries.hi.intelAuditConfidenceUnavailable)).toBeVisible()
  await page.screenshot({ path: 'test-results/t12u-audit-hi.png', fullPage: true })

  // Mobile 360px MR locale check (no overflow, no danda)
  await page.setViewportSize({ width: 360, height: 800 })
  await page.getByRole('combobox', { name: dictionaries.hi.language }).first().selectOption('mr')
  await page.getByRole('tab', { name: dictionaries.mr.intelTabRuns }).click()
  await expect(page.getByRole('heading', { name: dictionaries.mr.intelTitle })).toBeVisible()
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)
  expect(overflow).toBe(false)
  const mrText = await page.locator('main').innerText()
  expect(mrText).not.toContain('।')
  expect(mrText).not.toContain('undefined')
  expect(mrText).not.toContain('NaN')
  await page.screenshot({ path: 'test-results/t12u-mobile-mr.png', fullPage: true })

  expect(errors).toEqual([])
})
