import { test, expect } from '@playwright/test'
import { AxeBuilder } from '@axe-core/playwright'
import { randomUUID } from 'node:crypto'
import { errorEnvelope, routes } from '@nivaran/contracts'
import { dictionaries } from '../../../Frontend/src/lib/locale.js'

const CITIZEN_ID = '11111111-1111-4111-8111-111111111111'
const OFFICER_ID = '22222222-2222-4222-8222-222222222222'
const ADMIN_ID = '33333333-3333-4333-8333-333333333333'
const GRIEVANCE_ID = '44444444-4444-4444-8444-444444444444'
const SECOND_GRIEVANCE_ID = '55555555-5555-4555-8555-555555555555'
const REVIEW_ID = '66666666-6666-4666-8666-666666666666'
const INCIDENT_ID = '77777777-7777-4777-8777-777777777777'
const ALERT_ID = '88888888-8888-4888-8888-888888888888'
const NOTIF_ID = '99999999-9999-4999-8999-999999999999'
const EVENT_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const WORK_ORDER_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const RECEIPT_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
const DEPT_WATER = 'DEPT-WATER'
const POLICY_VER = 'a'.repeat(64)

const futureExpiresAt = () => new Date(Date.now() + 3_600_000).toISOString()

const departmentsResponse = routes.departments.response.parse({
  data: [{ departmentId: DEPT_WATER, departmentName: 'Water Supply Dept' }],
  meta: { nextCursor: null },
})

const categoriesResponse = routes.categories.response.parse({
  data: [{
    categoryId: 'CAT-PIPE',
    category: 'Water Supply',
    subcategory: 'Pipe Leak',
    responsibleDepartmentId: DEPT_WATER,
    defaultAssignee: 'Water Desk',
    slaDays: 3,
    defaultPriority: 'HIGH',
    sensitive: false,
    identityHiding: false,
    autoResolutionAllowed: true,
    policyNote: 'Routine policy',
    policyVersion: POLICY_VER,
  }],
  meta: { nextCursor: null },
})

test('T09c citizen inbox retry idempotency and confirm-then-dispute reopen on same immutable resolution version', async ({ page }, info) => {
  const session = {
    profile: { userId: CITIZEN_ID, role: 'citizen' as const, departmentId: null },
    expiresAt: futureExpiresAt(),
  }
  const readKeys: string[] = []
  let readAttempts = 0
  let notifReadAt: string | null = null
  let notifVersion = 1

  let currentStatus: 'RESOLVED' | 'CLOSED' | 'REOPENED' = 'RESOLVED'
  let currentVersion = 3
  const feedbackRows: Array<{
    feedbackId: string
    resolutionVersion: number
    decision: 'CONFIRM' | 'DISPUTE'
    comment: string | null
    createdAt: string
  }> = []

  await page.addInitScript(t => { localStorage.setItem('nivaran.accessToken', t) }, 'citizen-tok')
  await page.route(routes.authSession.path, async route => {
    await route.fulfill({ status: 200, json: routes.authSession.response.parse({ data: session }) })
  })
  await page.route(`${routes.departments.path}*`, async route => {
    await route.fulfill({ status: 200, json: departmentsResponse })
  })
  await page.route(`${routes.categories.path}*`, async route => {
    await route.fulfill({ status: 200, json: categoriesResponse })
  })
  await page.route(`${routes.analytics.path}*`, async route => {
    await route.fulfill({
      status: 200,
      json: routes.analytics.response.parse({
        data: {
          window: {
            scope: 'LIVE',
            from: '2026-01-01T00:00:00.000Z',
            to: '2026-12-30T00:00:00.000Z',
          },
          total: 2,
          byStatus: { ASSIGNED: 1, HUMAN_REVIEW: 1 },
          departments: [
            { departmentId: DEPT_WATER, count: 1 },
            { departmentId: null, count: 1 },
          ],
          pendingReviews: 1,
          activeAlerts: 1,
          incidents: 1,
        },
      }),
    })
  })
  await page.route(`${routes.notifications.path}*`, async route => {
    await route.fulfill({
      status: 200,
      json: routes.notifications.response.parse({
        data: [{
          notificationId: NOTIF_ID,
          eventId: EVENT_ID,
          key: 'grievance.resolved',
          channel: 'IN_APP',
          parameters: { grievanceId: GRIEVANCE_ID, resolutionVersion: 1 },
          createdAt: '2026-12-29T10:00:00.000Z',
          readAt: notifReadAt,
          version: notifVersion,
        }],
        meta: { nextCursor: null },
      }),
    })
  })
  await page.route(`/api/v1/notifications/${NOTIF_ID}/read`, async route => {
    const body = route.request().postDataJSON() as { idempotencyKey: string }
    readKeys.push(body.idempotencyKey)
    readAttempts++
    if (readAttempts === 1) {
      await route.fulfill({
        status: 503,
        json: errorEnvelope.parse({
          error: { code: 'DEPENDENCY_UNAVAILABLE', message: 'temporary outage', requestId: randomUUID() },
        }),
      })
      return
    }
    notifReadAt = '2026-12-29T10:05:00.000Z'
    notifVersion = 2
    await route.fulfill({
      status: 200,
      json: routes.read.response.parse({
        data: {
          notificationId: NOTIF_ID,
          eventId: EVENT_ID,
          key: 'grievance.resolved',
          channel: 'IN_APP',
          parameters: { grievanceId: GRIEVANCE_ID, resolutionVersion: 1 },
          createdAt: '2026-12-29T10:00:00.000Z',
          readAt: notifReadAt,
          version: notifVersion,
        },
      }),
    })
  })
  await page.route(`/api/v1/grievances/${GRIEVANCE_ID}/events*`, async route => {
    await route.fulfill({ status: 200, json: routes.timeline.response.parse({ data: [], meta: { nextCursor: null } }) })
  })
  await page.route(`/api/v1/grievances/${GRIEVANCE_ID}`, async route => {
    await route.fulfill({
      status: 200,
      json: routes.grievance.response.parse({
        data: {
          grievanceId: GRIEVANCE_ID,
          reference: 'NV-2026-2001',
          status: currentStatus,
          priority: 'HIGH',
          categoryId: 'CAT-PIPE',
          departmentId: DEPT_WATER,
          summary: 'Main pipe joint leak near bus stand',
          submittedAt: '2026-12-28T08:00:00.000Z',
          dueAt: '2026-12-31T08:00:00.000Z',
          version: currentVersion,
          description: 'Water leaking steadily near bus stand.',
          location: 'Nanded',
          assignee: 'Water Desk',
          resolutionVersion: 1,
          resolution: 'Replaced leaking gasket and tested pressure.',
          resolutionEvidence: 'Simulated completion receipt verified',
          receiptId: RECEIPT_ID,
          resolutions: [{
            resolutionVersion: 1,
            actorKind: 'system',
            receiptId: RECEIPT_ID,
            evidence: 'Simulated completion receipt verified',
            resolution: 'Replaced leaking gasket and tested pressure.',
            policyVersion: POLICY_VER,
            createdAt: '2026-12-29T09:50:00.000Z',
          }],
          feedback: feedbackRows,
        },
      }),
    })
  })
  await page.route(`/api/v1/grievances/${GRIEVANCE_ID}/feedback`, async route => {
    const body = route.request().postDataJSON() as { decision: 'CONFIRM' | 'DISPUTE'; comment?: string; resolutionVersion: number }
    feedbackRows.push({
      feedbackId: randomUUID(),
      resolutionVersion: body.resolutionVersion,
      decision: body.decision,
      comment: body.comment ?? null,
      createdAt: new Date().toISOString(),
    })
    currentStatus = body.decision === 'CONFIRM' ? 'CLOSED' : 'REOPENED'
    currentVersion++
    await route.fulfill({
      status: 200,
      json: routes.feedback.response.parse({
        data: {
          grievanceId: GRIEVANCE_ID,
          reference: 'NV-2026-2001',
          status: currentStatus,
          priority: 'HIGH',
          categoryId: 'CAT-PIPE',
          departmentId: DEPT_WATER,
          summary: 'Main pipe joint leak near bus stand',
          submittedAt: '2026-12-28T08:00:00.000Z',
          dueAt: '2026-12-31T08:00:00.000Z',
          version: currentVersion,
        },
      }),
    })
  })

  // 1) Notification inbox: retry preserves idempotencyKey and navigates to individual case
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/citizen/notifications')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(dictionaries.en.navNotifications)
  await expect(page.getByText(dictionaries.en.notif_grievance_resolved)).toBeVisible()
  expect((await new AxeBuilder({ page }).analyze()).violations.map(v => v.id)).toEqual([])
  await page.screenshot({ path: info.outputPath('t09c-inbox-en-1440.png'), fullPage: true })

  await page.getByRole('button', { name: dictionaries.en.markAsRead }).click()
  await expect(page.getByRole('alert')).toContainText(dictionaries.en.unavailable)
  await page.getByRole('button', { name: dictionaries.en.markAsRead }).click()
  await expect(page.locator('.cz-feed-row').first()).not.toHaveClass(/is-unread/)
  await expect(page.getByRole('button', { name: dictionaries.en.markAsRead })).toHaveCount(0)
  expect(readKeys[0]).toBe(readKeys[1])

  // Open individual grievance by clicking notification and verify confirm -> CLOSED -> dispute -> REOPENED on same version 1
  await page.locator('.cz-feed-link').first().click()
  await expect(page).toHaveURL(`/citizen/grievances/${GRIEVANCE_ID}`)
  await expect(page.getByText(dictionaries.en.resolutionHistoryTitle)).toBeVisible()
  await page.getByRole('button', { name: dictionaries.en.feedbackConfirmCta }).click()
  await expect(page.getByText(dictionaries.en.feedbackConfirmedNotice)).toBeVisible()
  await expect(page.getByText(dictionaries.en.feedbackDecision_CONFIRM, { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: dictionaries.en.feedbackDisputeCta })).toBeVisible()

  // Dispute after confirmation/closure reopens same immutable version 1 and retains BOTH records
  await page.getByLabel(dictionaries.en.feedbackCommentLabel).fill('Leak returned this morning')
  await page.getByRole('button', { name: dictionaries.en.feedbackDisputeCta }).click()
  await expect(page.getByText(dictionaries.en.feedbackDisputedNotice)).toBeVisible()
  await expect(page.getByText(dictionaries.en.feedbackDecision_CONFIRM, { exact: true })).toBeVisible()
  await expect(page.getByText(dictionaries.en.feedbackDecision_DISPUTE, { exact: true })).toBeVisible()
  await expect(page.getByText('Leak returned this morning')).toBeVisible()
  expect((await new AxeBuilder({ page }).analyze()).violations.map(v => v.id)).toEqual([])
  await page.screenshot({ path: info.outputPath('t09c-dispute-en-1440.png'), fullPage: true })
})

test('T09c admin overview, reviews, incidents, SLA alerts, staff actions, and en/hi/mr mobile responsiveness', async ({ page }, info) => {
  const adminSession = {
    profile: { userId: ADMIN_ID, role: 'admin' as const, departmentId: null },
    expiresAt: futureExpiresAt(),
  }
  let reviewItems = [{
    reviewId: REVIEW_ID,
    reason: 'IDENTITY_HIDING' as const,
    version: 1,
    grievance: {
      grievanceId: SECOND_GRIEVANCE_ID,
      reference: 'NV-2026-3002',
      status: 'HUMAN_REVIEW' as const,
      priority: 'CRITICAL' as const,
      categoryId: null,
      departmentId: null,
      summary: 'Protected report awaiting central review',
      submittedAt: '2026-12-29T08:00:00.000Z',
      dueAt: null,
      version: 1,
    },
  }]
  let incidentVersion = 1
  let memberState: 'CANDIDATE' | 'CONFIRMED' | 'REJECTED' = 'CANDIDATE'
  let alertAckAt: string | null = null
  let alertVersion = 1

  await page.addInitScript(t => { localStorage.setItem('nivaran.accessToken', t) }, 'admin-tok')
  await page.route(routes.authSession.path, async route => {
    await route.fulfill({ status: 200, json: routes.authSession.response.parse({ data: adminSession }) })
  })
  await page.route(`${routes.departments.path}*`, async route => {
    await route.fulfill({ status: 200, json: departmentsResponse })
  })
  await page.route(`${routes.categories.path}*`, async route => {
    await route.fulfill({ status: 200, json: categoriesResponse })
  })
  await page.route(`${routes.analytics.path}*`, async route => {
    await route.fulfill({
      status: 200,
      json: routes.analytics.response.parse({
        data: {
          window: {
            scope: 'LIVE',
            from: '2026-01-01T00:00:00.000Z',
            to: '2026-12-30T00:00:00.000Z',
          },
          total: 2,
          byStatus: { ASSIGNED: 1, HUMAN_REVIEW: 1 },
          departments: [
            { departmentId: DEPT_WATER, count: 1 },
            { departmentId: null, count: 1 },
          ],
          pendingReviews: 1,
          activeAlerts: 1,
          incidents: 1,
        },
      }),
    })
  })
  await page.route(`${routes.grievances.path}*`, async route => {
    await route.fulfill({
      status: 200,
      json: routes.grievances.response.parse({
        data: [
          {
            grievanceId: GRIEVANCE_ID,
            reference: 'NV-2026-3001',
            status: 'ASSIGNED',
            priority: 'HIGH',
            categoryId: 'CAT-PIPE',
            departmentId: DEPT_WATER,
            summary: 'Pipeline leak at Market Square',
            submittedAt: '2026-12-28T09:00:00.000Z',
            dueAt: '2026-12-31T09:00:00.000Z',
            version: 2,
          },
          {
            grievanceId: SECOND_GRIEVANCE_ID,
            reference: 'NV-2026-3002',
            status: 'HUMAN_REVIEW',
            priority: 'CRITICAL',
            categoryId: null,
            departmentId: null,
            summary: 'Protected report awaiting central review',
            submittedAt: '2026-12-29T08:00:00.000Z',
            dueAt: null,
            version: 1,
          },
        ],
        meta: { nextCursor: null },
      }),
    })
  })
  await page.route(`${routes.reviews.path}*`, async route => {
    await route.fulfill({
      status: 200,
      json: routes.reviews.response.parse({ data: reviewItems, meta: { nextCursor: null } }),
    })
  })
  await page.route(`/api/v1/reviews/${REVIEW_ID}/decision`, async route => {
    const decided = reviewItems[0]!
    reviewItems = []
    await route.fulfill({
      status: 200,
      json: routes.decide.response.parse({ data: { ...decided, version: decided.version + 1 } }),
    })
  })
  await page.route(`${routes.incidents.path}*`, async route => {
    await route.fulfill({
      status: 200,
      json: routes.incidents.response.parse({
        data: [{
          incidentId: INCIDENT_ID,
          version: incidentVersion,
          kind: 'DUPLICATE_CLUSTER',
          status: memberState,
          categoryId: 'CAT-PIPE',
          departmentId: DEPT_WATER,
          broadLocation: 'Nanded, Market Square',
          evidenceSummary: 'Candidate duplicate reports preserved individually pending human review.',
          windowDays: 7,
          members: [{
            grievanceId: GRIEVANCE_ID,
            state: memberState,
            reference: 'NV-2026-3001',
            departmentId: DEPT_WATER,
            grievanceStatus: 'ASSIGNED',
            submittedAt: '2026-12-28T09:00:00.000Z',
            relation: 'DUPLICATE_CANDIDATE',
            score: 0.91,
            evidence: {
              retrievalMode: 'VECTOR',
              semanticSimilarity: 0.91,
              keywordOverlap: 0.67,
              locationMatch: true,
              missingLocation: false,
              categoryCompatible: true,
              temporalDeltaHours: 12,
              withinDuplicateWindow: true,
              withinRecurrenceWindow: true,
              priorCaseClosed: false,
              comparedToGrievanceId: SECOND_GRIEVANCE_ID,
              thresholds: {
                semanticSimilarity: 0.8,
                duplicateWindowDays: 7,
                recurrenceWindowDays: 90,
                minKeywordOverlap: 0.5,
              },
              explanation: 'High semantic similarity in same broad locality.',
            },
          }],
        }],
        meta: { nextCursor: null },
      }),
    })
  })
  await page.route(`/api/v1/incidents/${INCIDENT_ID}/members/${GRIEVANCE_ID}/decision`, async route => {
    incidentVersion++
    memberState = 'REJECTED'
    await route.fulfill({
      status: 200,
      json: routes.member.response.parse({
        data: {
          incidentId: INCIDENT_ID,
          version: incidentVersion,
          kind: 'DUPLICATE_CLUSTER',
          status: 'REJECTED',
          categoryId: 'CAT-PIPE',
          departmentId: DEPT_WATER,
          broadLocation: 'Nanded, Market Square',
          windowDays: 7,
          members: [{
            grievanceId: GRIEVANCE_ID,
            state: 'REJECTED',
            reference: 'NV-2026-3001',
            departmentId: DEPT_WATER,
            grievanceStatus: 'ASSIGNED',
            decisionReason: 'Separate feeder line',
          }],
        },
      }),
    })
  })
  await page.route(`${routes.alerts.path}*`, async route => {
    await route.fulfill({
      status: 200,
      json: routes.alerts.response.parse({
        data: [{
          alertId: ALERT_ID,
          grievanceId: GRIEVANCE_ID,
          kind: 'AT_RISK',
          createdAt: '2026-12-29T11:00:00.000Z',
          acknowledgedAt: alertAckAt,
          version: alertVersion,
          status: alertAckAt ? 'ACKNOWLEDGED' : 'OPEN',
          severity: 'HIGH',
          heuristicScore: 0.78,
          estimateLabel: 'HEURISTIC_ESTIMATE_NOT_CALIBRATED_PROBABILITY',
          escalationStatus: 'PENDING',
          reference: 'NV-2026-3001',
          departmentId: DEPT_WATER,
          riskFactors: {
            basis: 'DEADLINE_ONLY',
            estimateLabel: 'HEURISTIC_ESTIMATE_NOT_CALIBRATED_PROBABILITY',
            evaluatedAt: '2026-12-29T11:00:00.000Z',
            submittedAt: '2026-12-28T09:00:00.000Z',
            dueAt: '2026-12-31T09:00:00.000Z',
            derivedPolicyDueAt: '2026-12-31T09:00:00.000Z',
            originalSlaDays: 3,
            currentPolicySlaDays: 3,
            policyVersionSnapshot: POLICY_VER,
            currentPolicyVersion: POLICY_VER,
            policyChanged: false,
            policySlaTightened: false,
            unresolvedAgeHours: 26,
            remainingHours: 46,
            elapsedFraction: 0.36,
            elapsedThreshold: 0.75,
            isOverdue: false,
            reopened: false,
            reopenedAt: null,
            priority: 'HIGH',
            priorityUnknowns: ['affectedPopulation'],
            historical: {
              sampleSize: 2,
              eligibleLongerSampleSize: 2,
              minRequiredSamples: 5,
              insufficientData: true,
              medianDurationHours: null,
              p75DurationHours: null,
              medianRemainingHours: null,
              breachCount: 0,
              breachRateHeuristic: null,
              selectionBiasDisclosure: 'Closed samples only.',
            },
            distinctRecurringIncidents: 0,
            recurrenceWindowDays: 90,
            minRecurringIncidents: 2,
            escalationReceiptId: null,
            explanation: 'Insufficient comparable history; using deadline fallback.',
          },
        }],
        meta: { nextCursor: null },
      }),
    })
  })
  await page.route(`/api/v1/sla-alerts/${ALERT_ID}/acknowledge`, async route => {
    alertAckAt = '2026-12-29T11:10:00.000Z'
    alertVersion = 2
    await route.fulfill({
      status: 200,
      json: routes.acknowledge.response.parse({
        data: {
          alertId: ALERT_ID,
          grievanceId: GRIEVANCE_ID,
          kind: 'AT_RISK',
          createdAt: '2026-12-29T11:00:00.000Z',
          acknowledgedAt: alertAckAt,
          version: alertVersion,
          status: 'ACKNOWLEDGED',
        },
      }),
    })
  })
  await page.route(`/api/v1/grievances/${GRIEVANCE_ID}/work-orders`, async route => {
    await route.fulfill({
      status: 200,
      json: routes.order.response.parse({
        data: {
          workOrderId: WORK_ORDER_ID,
          grievanceId: GRIEVANCE_ID,
          action: 'RESOLUTION',
          simulated: true,
          status: 'COMPLETED',
          receipt: { receiptId: RECEIPT_ID, outcome: 'Simulated completion', at: '2026-12-29T12:00:00.000Z' },
        },
      }),
    })
  })
  await page.route(`/api/v1/grievances/${GRIEVANCE_ID}/events*`, async route => {
    await route.fulfill({ status: 200, json: routes.timeline.response.parse({ data: [], meta: { nextCursor: null } }) })
  })
  await page.route(`/api/v1/grievances/${GRIEVANCE_ID}`, async route => {
    await route.fulfill({
      status: 200,
      json: routes.grievance.response.parse({
        data: {
          grievanceId: GRIEVANCE_ID,
          reference: 'NV-2026-3001',
          status: 'ASSIGNED',
          priority: 'HIGH',
          categoryId: 'CAT-PIPE',
          departmentId: DEPT_WATER,
          summary: 'Pipeline leak at Market Square',
          submittedAt: '2026-12-28T09:00:00.000Z',
          dueAt: '2026-12-31T09:00:00.000Z',
          version: 2,
          description: 'Water leak at Market Square.',
          location: 'Nanded',
          assignee: 'Water Desk',
          resolutionVersion: null,
          resolution: null,
        },
      }),
    })
  })

  // Admin Overview (1440px)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/admin')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('District Overview')
  await expect(page.locator('.staff-panel .data-table').getByText('Water Supply Dept').first()).toBeVisible()
  await expect(page.locator('.staff-panel .data-table').getByText(dictionaries.en.unassignedLabel).first()).toBeVisible()
  expect((await new AxeBuilder({ page }).analyze()).violations.map(v => v.id)).toEqual([])
  await page.screenshot({ path: info.outputPath('t09c-admin-overview-1440.png'), fullPage: true })

  // Reviews center: compact row -> open individual review -> reason + approve decision + confirm
  await page.goto('/admin/reviews')
  await expect(page.getByText(dictionaries.en.reviewReason_IDENTITY_HIDING)).toBeVisible()
  await expect(page.getByRole('button', { name: dictionaries.en.reviewApproveCta })).toHaveCount(0)
  await page.locator('.ops-view-btn').first().click()
  await page.getByLabel(dictionaries.en.reviewDecisionReasonLabel).fill('Verified and assigned to central desk')
  await page.getByRole('button', { name: dictionaries.en.reviewApproveCta }).click()
  await page.getByRole('button', { name: 'Confirm decision' }).click()
  await expect(page.getByText(dictionaries.en.reviewDecisionSaved)).toBeVisible()

  // Incidents center: real evidence + reject link + individual link preserved (even on minimal response)
  await page.goto('/admin/incidents')
  await expect(page.getByText('0.910')).toBeVisible()
  await page.getByLabel(dictionaries.en.incidentDecisionReasonLabel).fill('Separate feeder line')
  await page.getByRole('button', { name: dictionaries.en.incidentRejectMember }).click()
  await expect(page.getByText(dictionaries.en.incidentDecisionSaved)).toBeVisible()
  await expect(page.getByText('0.910')).toBeVisible()
  await expect(page.getByText('Candidate duplicate reports preserved individually pending human review.')).toBeVisible()
  expect((await new AxeBuilder({ page }).analyze()).violations.map(v => v.id)).toEqual([])
  await page.screenshot({ path: info.outputPath('t09c-incidents-1440.png'), fullPage: true })

  // Alerts center: heuristic notice + insufficient data + acknowledge (rich fields retained on minimal ack DTO)
  await page.goto('/admin/alerts')
  await expect(page.getByText(dictionaries.en.alertHeuristicNotice)).toBeVisible()
  await expect(page.getByText(dictionaries.en.alertInsufficientData)).toBeVisible()
  await page.getByRole('button', { name: dictionaries.en.acknowledgeAlertCta }).click()
  await expect(page.getByText(dictionaries.en.alertAcknowledgedNotice)).toBeVisible()
  await expect(page.getByText('NV-2026-3001')).toBeVisible()
  await expect(page.getByText(dictionaries.en.alertRiskBasis_DEADLINE_ONLY)).toBeVisible()
  await expect(page.getByText(dictionaries.en.alertInsufficientData)).toBeVisible()
  expect((await new AxeBuilder({ page }).analyze()).violations.map(v => v.id)).toEqual([])

  // Mobile Marathi check on admin alerts (360px, no horizontal overflow, notice re-translates)
  await page.setViewportSize({ width: 360, height: 800 })
  await page.getByRole('combobox').selectOption('mr')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(dictionaries.mr.alertsTitle)
  await expect(page.getByText(dictionaries.mr.alertAcknowledgedNotice)).toBeVisible()
  await expect(page.getByText(dictionaries.mr.alertInsufficientData)).toBeVisible()
  await expect(page.getByText('Water Supply Dept')).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  expect((await new AxeBuilder({ page }).analyze()).violations.map(v => v.id)).toEqual([])
  await page.screenshot({ path: info.outputPath('t09c-alerts-mr-360.png'), fullPage: true })

  // Staff actions on grievance detail
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(`/admin/grievances/${GRIEVANCE_ID}`)
  await page.getByRole('combobox').first().selectOption('en')
  await page.getByRole('button', { name: dictionaries.en.actionWorkOrderCta }).click()
  await expect(page.getByText(dictionaries.en.actionWorkOrderCreated, { exact: false })).toBeVisible()
  await expect(page.locator('#staff-resolve-order')).toHaveValue(WORK_ORDER_ID)

  // Suppress unused import warning on OFFICER_ID (kept for future role matrix expansion)
  expect(OFFICER_ID).toBeTruthy()
})
