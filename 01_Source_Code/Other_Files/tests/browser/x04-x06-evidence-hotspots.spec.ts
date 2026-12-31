import { deflateSync } from 'node:zlib'
import { test, expect } from '@playwright/test'
import { AxeBuilder } from '@axe-core/playwright'

const OFFICER_ID = '22222222-2222-4222-8222-111111111111'
const GRIEVANCE_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const VERIFICATION_ID_1 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const VERIFICATION_ID_2 = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
const HOTSPOT_ID_1 = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'
const HOTSPOT_ID_2 = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'
const REC_ID_1 = 'ffffffff-ffff-4fff-8fff-ffffffffffff'

function makePngBuffer(seed: number): Buffer {
  const w = 32
  const h = 32
  const stride = w * 4 + 1
  const raw = Buffer.alloc(h * stride)
  for (let y = 0; y < h; y++) {
    raw[y * stride] = 0
    for (let x = 0; x < w; x++) {
      const px = y * stride + 1 + x * 4
      const v = (x * seed + y * 3) % 255
      raw[px] = v
      raw[px + 1] = v
      raw[px + 2] = v
      raw[px + 3] = 255
    }
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(w, 0)
  ihdr.writeUInt32BE(h, 4)
  ihdr[8] = 8
  ihdr[9] = 6
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4)
    len.writeUInt32BE(data.length, 0)
    const t = Buffer.from(type, 'ascii')
    const combined = Buffer.concat([t, data])
    let c = 0xffffffff
    for (let i = 0; i < combined.length; i++) {
      c ^= combined[i]!
      for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0)
    }
    const crc = Buffer.alloc(4)
    crc.writeUInt32BE((c ^ 0xffffffff) >>> 0, 0)
    return Buffer.concat([len, t, data, crc])
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

const officerSession = {
  data: {
    profile: {
      userId: OFFICER_ID,
      role: 'officer' as const,
      departmentId: 'D001',
    },
    expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
  },
}

test.describe('X04 Field Verification & X06 Recurring Hotspots (isolated API fixtures)', () => {
  test('renders staff AI evidence, precedents, manual before/after upload, and doubtful human review on /officer/grievances/:id', async ({ page }) => {
    let verifications: unknown[] = []
    let submitCount = 0

    await page.addInitScript(() => {
      localStorage.setItem('nivaran.accessToken', 'officer-test-token')
    })

    await page.route('**/api/v1/**', async route => {
      const url = new URL(route.request().url())
      const path = url.pathname
      const method = route.request().method()

      if (path === '/api/v1/auth/session') {
        return route.fulfill({ json: officerSession })
      }
      if (path === '/api/v1/departments') {
        return route.fulfill({
          json: {
            data: [{ departmentId: 'D001', departmentName: 'Public Works', serviceScope: 'Roads' }],
            meta: { nextCursor: null },
          },
        })
      }
      if (path === '/api/v1/categories') {
        return route.fulfill({
          json: {
            data: [
              {
                categoryId: 'C001',
                category: 'Roads',
                subcategory: 'Pothole',
                responsibleDepartmentId: 'D001',
                slaDays: 5,
                sensitive: false,
                identityHiding: false,
                defaultPriority: 'HIGH',
                autoResolutionAllowed: true,
              },
            ],
            meta: { nextCursor: null },
          },
        })
      }
      if (path === `/api/v1/grievances/${GRIEVANCE_ID}` && method === 'GET') {
        return route.fulfill({
          json: {
            data: {
              grievanceId: GRIEVANCE_ID,
              reference: 'NV-401201',
              status: submitCount >= 2 ? 'HUMAN_REVIEW' : 'ASSIGNED',
              priority: 'HIGH',
              categoryId: 'C001',
              departmentId: 'D001',
              summary: 'Pothole near Station Road bus stop',
              description: 'Deep pothole causing traffic hazard near Station Road bus stop.',
              location: 'Station Road, Nanded',
              assignee: 'Road Duty Officer (Demo)',
              submittedAt: '2026-12-28T09:00:00.000Z',
              dueAt: '2027-01-02T09:00:00.000Z',
              resolutionVersion: null,
              resolution: null,
              version: 2,
              staffEvidence: {
                sentiment: 'NEGATIVE',
                confidence: 0.42,
                policyVersion: 'V3',
                reviewReason: submitCount >= 2 ? 'CONFLICTING_EVIDENCE' : 'UNCERTAIN',
                sensitive: false,
                identityHiding: false,
                identityProtected: false,
              },
            },
          },
        })
      }
      if (path === `/api/v1/grievances/${GRIEVANCE_ID}/events`) {
        return route.fulfill({ json: { data: [], meta: { nextCursor: null } } })
      }
      if (path === `/api/v1/grievances/${GRIEVANCE_ID}/tasks`) {
        return route.fulfill({ json: { data: [] } })
      }
      if (path === `/api/v1/grievances/${GRIEVANCE_ID}/escalation`) {
        return route.fulfill({
          json: {
            data: {
              grievanceId: GRIEVANCE_ID,
              currentLevel: 'DUTY_OFFICER',
              supervisorHours: 24,
              seniorHours: 12,
              levelDeadlineAt: null,
              humanInterventionRequired: false,
              events: [],
            },
          },
        })
      }
      if (path === `/api/v1/grievances/${GRIEVANCE_ID}/priority`) {
        return route.fulfill({
          json: {
            data: {
              grievanceId: GRIEVANCE_ID,
              effectivePriority: 'HIGH',
              floorPriority: 'HIGH',
              overridePriority: null,
              overrideReason: null,
              overriddenBy: null,
              overriddenAt: null,
            },
          },
        })
      }
      if (path === `/api/v1/grievances/${GRIEVANCE_ID}/work-orders`) {
        return route.fulfill({ json: { data: [] } })
      }
      if (path === '/api/v1/history/search') {
        return route.fulfill({
          json: {
            data: [
              {
                sourceId: 'HIST-0012',
                snippet: 'Prior asphalt patching at Station Road bus bay completed with hot-mix compaction.',
                similarity: 0.87,
                retrieval: 'VECTOR',
              },
            ],
            meta: { nextCursor: null },
          },
        })
      }
      if (path === `/api/v1/grievances/${GRIEVANCE_ID}/field-evidence` && method === 'GET') {
        return route.fulfill({ json: { data: verifications } })
      }
      if (path === `/api/v1/grievances/${GRIEVANCE_ID}/field-evidence` && method === 'POST') {
        submitCount += 1
        const body = route.request().postDataJSON() as {
          officerNote: string
          photos: Array<{ role: 'BEFORE' | 'AFTER'; mimeType: 'image/png'; dataBase64: string }>
        }
        const isFirst = submitCount === 1
        const record = {
          verificationId: isFirst ? VERIFICATION_ID_1 : VERIFICATION_ID_2,
          grievanceId: GRIEVANCE_ID,
          policyVersion: 'V3',
          evidenceMode: 'before_after',
          verdict: isFirst ? 'PLAUSIBLE_REPAIR' : 'DOUBTFUL',
          confidence: isFirst ? 0.82 : 0.25,
          provider: 'DETERMINISTIC_IMAGE',
          aiCanCertifyCompletion: false,
          requiresHumanReview: !isFirst,
          reviewStatus: 'PENDING_REVIEW',
          reviewedBy: null,
          reviewReason: null,
          reviewedAt: null,
          matchedEvidence: isFirst ? ['Supplied locality "Station Road, Nanded" aligns with complaint location.'] : [],
          suspiciousObservations: isFirst ? [] : ['AFTER photo is visually similar or a cropped copy (similarity 94%) of an earlier photo.'],
          apparentChanges: isFirst ? ['Visual structure differs between BEFORE and AFTER photos (similarity 41%).'] : [],
          remainingUncertainty: ['AI visual assessment cannot certify repair completion on its own; human review applies.'],
          officerNote: body.officerNote,
          observedAt: '2026-12-29T10:30:00.000Z',
          localityHint: 'Station Road, Nanded',
          photos: body.photos.map((p, idx) => ({
            photoId: `10000000-0000-4000-8000-0000000000${submitCount}${idx}`,
            role: p.role,
            mimeType: p.mimeType,
            byteSize: 512,
            width: 32,
            height: 32,
            sha256: (isFirst ? 'a' : 'b').repeat(64),
            dhash: (isFirst ? '1' : '2').repeat(16),
            capturedAt: '2026-12-29T10:25:00.000Z',
            latitude: null,
            longitude: null,
            localityHint: 'Station Road',
            reuseDetected: !isFirst,
            cropOrSimilarityDetected: !isFirst,
            similarityScore: isFirst ? null : 0.94,
            matchedGrievanceId: isFirst ? null : GRIEVANCE_ID,
            previewDataUrl: `data:${p.mimeType};base64,${p.dataBase64}`,
          })),
          submittedBy: OFFICER_ID,
          submittedAt: '2026-12-29T10:31:00.000Z',
          version: 1,
        }
        verifications = [record, ...verifications]
        return route.fulfill({ status: 201, json: { data: record } })
      }
      if (path === `/api/v1/grievances/${GRIEVANCE_ID}/field-evidence/review` && method === 'POST') {
        const body = route.request().postDataJSON() as { verificationId: string; decision: string; reason: string }
        const target = verifications[0] as Record<string, unknown>
        const updated = {
          ...target,
          reviewStatus: body.decision === 'ACCEPT_EVIDENCE' ? 'ACCEPTED' : 'MORE_EVIDENCE_REQUESTED',
          reviewedBy: OFFICER_ID,
          reviewReason: body.reason,
          reviewedAt: '2026-12-29T10:35:00.000Z',
          version: 2,
        }
        verifications = [updated, ...verifications.slice(1)]
        return route.fulfill({ json: { data: updated } })
      }

      return route.fulfill({ status: 404, json: { error: { code: 'NOT_FOUND', message: 'Not mocked' } } })
    })

    await page.setViewportSize({ width: 1280, height: 800 })
    await page.goto(`/officer/grievances/${GRIEVANCE_ID}`)
    await expect(page.getByRole('heading', { name: 'AI & Policy Evidence (Staff Only)' })).toBeVisible()
    await expect(page.getByText('NEGATIVE')).toBeVisible()
    await expect(page.getByText('42%')).toBeVisible()
    await expect(page.getByText('HIST-0012')).toBeVisible()

    // Submit manual before/after PNGs (plausible repair)
    await page.getByLabel('Officer field note').fill('Patched pothole with hot-mix asphalt.')
    await page.getByLabel('Before photo (PNG/JPEG/WebP, max 2 MB)').setInputFiles({
      name: 'before.png',
      mimeType: 'image/png',
      buffer: makePngBuffer(5),
    })
    await page.getByLabel('After photo (PNG/JPEG/WebP, max 2 MB)').setInputFiles({
      name: 'after.png',
      mimeType: 'image/png',
      buffer: makePngBuffer(19),
    })
    await page.getByRole('button', { name: 'Submit field evidence' }).click()

    await expect(page.getByText('Plausible repair')).toBeVisible()
    await expect(page.getByText('AI assessment alone never certifies repair completion; human verification is required.')).toBeVisible()

    // Second submission triggers Doubtful — human review
    await page.getByLabel('Officer field note').fill('Second upload with cropped photo.')
    await page.getByLabel('Before photo (PNG/JPEG/WebP, max 2 MB)').setInputFiles({
      name: 'reuse.png',
      mimeType: 'image/png',
      buffer: makePngBuffer(5),
    })
    await page.getByRole('button', { name: 'Submit field evidence' }).click()
    await expect(page.getByText('Doubtful — human review')).toBeVisible()

    await page.getByLabel('Human review reason').first().fill('Requesting fresh timestamped photo.')
    await page.getByRole('button', { name: 'Request more evidence' }).first().click()
    await expect(page.getByText('More evidence requested')).toBeVisible()

    const a11y = await new AxeBuilder({ page }).analyze()
    expect(a11y.violations).toEqual([])

    // Verify responsive mobile layout (390x844) without horizontal overflow
    await page.setViewportSize({ width: 390, height: 844 })
    await expect(page.getByRole('heading', { name: 'Field Verification & Anti-Spoofing' })).toBeVisible()
    const hasOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    )
    expect(hasOverflow).toBe(false)
  })

  test('renders X06 simultaneous duplicate vs recurring post-repair hotspots and approves recommendation on /officer/incidents', async ({ page }) => {
    let hotspots: unknown[] = []

    await page.addInitScript(() => {
      localStorage.setItem('nivaran.accessToken', 'officer-test-token')
    })

    await page.route('**/api/v1/**', async route => {
      const url = new URL(route.request().url())
      const path = url.pathname
      const method = route.request().method()

      if (path === '/api/v1/auth/session') {
        return route.fulfill({ json: officerSession })
      }
      if (path === '/api/v1/departments') {
        return route.fulfill({
          json: {
            data: [{ departmentId: 'D001', departmentName: 'Public Works', serviceScope: 'Roads' }],
            meta: { nextCursor: null },
          },
        })
      }
      if (path === '/api/v1/incidents') {
        return route.fulfill({ json: { data: [], meta: { nextCursor: null } } })
      }
      if (path === '/api/v1/incidents/hotspots' && method === 'GET') {
        return route.fulfill({ json: { data: hotspots, meta: { nextCursor: null } } })
      }
      if (path === '/api/v1/incidents/hotspots/analyze' && method === 'POST') {
        hotspots = [
          {
            hotspotId: HOTSPOT_ID_1,
            categoryId: 'C001',
            departmentId: 'D001',
            broadLocation: 'MG Road',
            patternType: 'RECURRING_HOTSPOT',
            recurrenceCount: 2,
            duplicateClusterCount: 0,
            distinctIncidentCount: 3,
            spanDays: 163,
            citations: [
              {
                grievanceId: '10000000-0000-4000-8000-000000000001',
                reference: 'NV-200001',
                broadLocation: 'MG Road',
                submittedAt: '2026-07-10T10:00:00.000Z',
                status: 'CLOSED',
                resolvedAt: '2026-07-14T10:00:00.000Z',
              },
              {
                grievanceId: '10000000-0000-4000-8000-000000000002',
                reference: 'NV-200002',
                broadLocation: 'MG Road',
                submittedAt: '2026-12-20T10:00:00.000Z',
                status: 'ASSIGNED',
                resolvedAt: null,
              },
            ],
            distinctionExplanation: 'Detected 3 separate incidents in MG Road spanning 163 days after prior repairs.',
            rootCauseHypotheses: [
              {
                title: 'Possible underlying utility or drainage degradation',
                rationale: 'Three separate incidents occurred after prior closures.',
                uncertaintyNote: 'Suspected cause is not proven; subsurface inspection is required.',
                confidence: 'MEDIUM',
              },
            ],
            uncertaintySummary: 'Root cause hypotheses are preliminary and unverified.',
            provider: 'DETERMINISTIC',
            recommendations: [
              {
                recommendationId: REC_ID_1,
                hotspotId: HOTSPOT_ID_1,
                title: 'Preventive corridor inspection in MG Road',
                inspectionScope: 'Inspect subsurface utility line and drainage joints.',
                rationale: 'Three separate incidents over 163 days suggest a recurring defect.',
                status: 'PROPOSED',
                reviewedBy: null,
                reviewReason: null,
                reviewedAt: null,
                version: 1,
              },
            ],
            analyzedAt: '2026-12-29T10:00:00.000Z',
          },
          {
            hotspotId: HOTSPOT_ID_2,
            categoryId: 'C001',
            departmentId: 'D001',
            broadLocation: 'Station Road',
            patternType: 'SIMULTANEOUS_DUPLICATE_CLUSTER',
            recurrenceCount: 0,
            duplicateClusterCount: 1,
            distinctIncidentCount: 1,
            spanDays: 0.2,
            citations: [
              {
                grievanceId: '10000000-0000-4000-8000-000000000003',
                reference: 'NV-100001',
                broadLocation: 'Station Road',
                submittedAt: '2026-12-28T09:00:00.000Z',
                status: 'ASSIGNED',
                resolvedAt: null,
              },
            ],
            distinctionExplanation: 'All reports occurred within one 7-day window, indicating simultaneous reporting of 1 incident.',
            rootCauseHypotheses: [
              {
                title: 'Single active incident with multiple citizen reports',
                rationale: 'Simultaneous reports within 0.2 days.',
                uncertaintyNote: 'Does not establish a chronic defect.',
                confidence: 'LOW',
              },
            ],
            uncertaintySummary: 'Pattern reflects simultaneous duplicate reporting.',
            provider: 'DETERMINISTIC',
            recommendations: [],
            analyzedAt: '2026-12-29T10:00:00.000Z',
          },
        ]
        return route.fulfill({ json: { data: hotspots } })
      }
      if (path === `/api/v1/incidents/hotspots/recommendations/${REC_ID_1}/decision` && method === 'POST') {
        const body = route.request().postDataJSON() as { reason: string }
        const first = hotspots[0] as Record<string, unknown> & { recommendations: Array<Record<string, unknown>> }
        const updatedRec = {
          ...first.recommendations[0]!,
          status: 'APPROVED',
          reviewedBy: OFFICER_ID,
          reviewReason: body.reason,
          reviewedAt: '2026-12-29T10:05:00.000Z',
          version: 2,
        }
        first.recommendations = [updatedRec]
        return route.fulfill({ json: { data: updatedRec } })
      }
      return route.fulfill({ status: 404, json: { error: { code: 'NOT_FOUND', message: 'Not mocked' } } })
    })

    await page.setViewportSize({ width: 1280, height: 800 })
    await page.goto('/officer/incidents')
    await expect(page.getByRole('heading', { name: 'Recurring Hotspots & Possible Root Causes' })).toBeVisible()
    await page.getByRole('button', { name: 'Analyze hotspots' }).click()

    await expect(page.getByText('Recurring post-repair hotspot')).toBeVisible()
    await expect(page.getByText('Simultaneous duplicate cluster (1 incident)')).toBeVisible()
    await expect(page.getByText('NV-200001')).toBeVisible()
    await expect(page.getByText('NV-100001')).toBeVisible()
    await expect(page.getByText('Suspected cause is not proven; subsurface inspection is required.')).toBeVisible()

    await page.getByLabel('Officer review reason').fill('Approved for subsurface drainage check.')
    await page.getByRole('button', { name: 'Approve inspection' }).click()
    await expect(page.getByText('Approved', { exact: true })).toBeVisible()

    const a11y = await new AxeBuilder({ page }).analyze()
    expect(a11y.violations).toEqual([])

    // Verify responsive mobile layout (390x844) without horizontal overflow
    await page.setViewportSize({ width: 390, height: 844 })
    await expect(page.getByRole('heading', { name: 'Recurring Hotspots & Possible Root Causes' })).toBeVisible()
    const hasOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    )
    expect(hasOverflow).toBe(false)
  })
})
