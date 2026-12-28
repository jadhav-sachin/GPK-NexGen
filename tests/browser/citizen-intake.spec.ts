import { test, expect } from '@playwright/test'
import { AxeBuilder } from '@axe-core/playwright'
import { randomUUID } from 'node:crypto'
import { errorEnvelope, language, routes } from '@nivaran/contracts'
import { dictionaries } from '../../apps/web/src/lib/locale.js'

const CITIZEN_ID = '11111111-1111-4111-8111-111111111111'
const CONVERSATION_ID = '22222222-2222-4222-8222-222222222222'
const GRIEVANCE_ID = '33333333-3333-4333-8333-333333333333'
const RUN_ID = '44444444-4444-4444-8444-444444444444'

const futureExpiresAt = () => new Date(Date.now() + 3_600_000).toISOString()

test('unauthenticated protected routes redirect to sign-in with returnTo and recover password works', async ({ page }) => {
  await page.goto('/citizen/new')
  await expect(page).toHaveURL(/\/sign-in\?returnTo=%2Fcitizen%2Fnew$/)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(dictionaries.en.signInTitle)

  await page.route(routes.recover.path, async route => {
    await route.fulfill({
      status: 200,
      json: routes.recover.response.parse({ data: { accepted: true } }),
    })
  })
  await page.getByRole('link', { name: dictionaries.en.forgotLink }).click()
  await expect(page).toHaveURL(/\/forgot-password$/)
  await page.getByLabel(dictionaries.en.emailLabel).fill('citizen@example.org')
  await page.getByRole('button', { name: dictionaries.en.forgotTitle }).click()
  await expect(page.getByRole('status')).toHaveText(dictionaries.en.recoverSent)
})

test('citizen sign-up, sign-in, text intake, stale conflict, confirm receipt, role guard and sign-out', async ({ page }) => {
  const token = 'test-citizen-token'
  const expiresAt = futureExpiresAt()
  const session = { profile: { userId: CITIZEN_ID, role: 'citizen' as const, departmentId: null }, expiresAt }

  let confirmCalls = 0
  let currentDraftVersion = 1

  await page.route(routes.signUp.path, async route => {
    await route.fulfill({
      status: 202,
      json: routes.signUp.response.parse({
        data: { confirmationRequired: true, session: null, accessToken: null, refreshToken: null },
      }),
    })
  })

  await page.route(routes.signIn.path, async route => {
    await route.fulfill({
      status: 200,
      json: routes.signIn.response.parse({
        data: { session, accessToken: token, refreshToken: 'refresh-1' },
      }),
    })
  })

  await page.route(routes.authSession.path, async route => {
    await route.fulfill({
      status: 200,
      json: routes.authSession.response.parse({ data: session }),
    })
  })

  await page.route(routes.signOut.path, async route => {
    await route.fulfill({ status: 204 })
  })

  await page.route(`${routes.grievances.path}*`, async route => {
    await route.fulfill({
      status: 200,
      json: routes.grievances.response.parse({ data: [], meta: { nextCursor: null } }),
    })
  })

  await page.route(`${routes.categories.path}*`, async route => {
    await route.fulfill({
      status: 200,
      json: routes.categories.response.parse({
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
      }),
    })
  })

  await page.route(routes.conversations.path, async route => {
    await route.fulfill({
      status: 200,
      json: routes.conversations.response.parse({ data: { conversationId: CONVERSATION_ID } }),
    })
  })

  await page.route(`/api/v1/conversations/${CONVERSATION_ID}/messages`, async route => {
    currentDraftVersion = 2
    await route.fulfill({
      status: 200,
      json: routes.messages.response.parse({
        data: {
          reply: 'Please confirm the broad locality and urgency.',
          draft: {
            description: 'Water pipe leaking near the park',
            categoryId: 'CAT-01',
            location: null,
            urgency: null,
          },
          draftVersion: 2,
          missingFields: ['location', 'urgency'],
        },
      }),
    })
  })

  await page.route(`/api/v1/conversations/${CONVERSATION_ID}`, async route => {
    await route.fulfill({
      status: 200,
      json: routes.conversation.response.parse({
        data: {
          conversationId: CONVERSATION_ID,
          language: 'en',
          status: 'OPEN',
          draft: {
            description: 'Water pipe leaking near the park',
            categoryId: 'CAT-01',
            location: 'Shivaji Nagar',
            urgency: 'HIGH',
          },
          draftVersion: currentDraftVersion,
          missingFields: [],
          messages: [
            {
              messageId: randomUUID(),
              role: 'citizen',
              source: 'text',
              content: 'Water pipe leaking near the park',
              createdAt: new Date().toISOString(),
            },
            {
              messageId: randomUUID(),
              role: 'assistant',
              source: 'assistant',
              content: 'Please confirm the broad locality and urgency.',
              createdAt: new Date().toISOString(),
            },
          ],
          submission: null,
        },
      }),
    })
  })

  await page.route(`/api/v1/conversations/${CONVERSATION_ID}/draft`, async route => {
    currentDraftVersion = 3
    await route.fulfill({
      status: 200,
      json: routes.editDraft.response.parse({
        data: {
          reply: 'Draft updated.',
          draft: {
            description: 'Water pipe leaking near the park',
            categoryId: 'CAT-01',
            location: 'Shivaji Nagar',
            urgency: 'HIGH',
          },
          draftVersion: 3,
          missingFields: [],
        },
      }),
    })
  })

  await page.route(`/api/v1/conversations/${CONVERSATION_ID}/confirm`, async route => {
    confirmCalls++
    if (confirmCalls === 1) {
      await route.fulfill({
        status: 409,
        json: errorEnvelope.parse({
          error: { code: 'CONFLICT', message: 'Stale draft version', requestId: randomUUID() },
        }),
      })
      return
    }
    await route.fulfill({
      status: 202,
      json: routes.confirm.response.parse({
        data: { grievanceId: GRIEVANCE_ID, reference: 'GRV-2026-0042', runId: RUN_ID },
      }),
    })
  })

  // Sign up
  await page.goto('/sign-up')
  await page.getByLabel(dictionaries.en.emailLabel).fill('citizen@example.org')
  await page.getByLabel(dictionaries.en.passwordLabel).fill('SafePassword123!')
  await page.getByRole('button', { name: dictionaries.en.signUp }).click()
  await expect(page.getByRole('status')).toHaveText(dictionaries.en.signUpConfirmRequired)

  // Sign in -> /citizen
  await page.getByRole('link', { name: dictionaries.en.hasAccountLink }).click()
  await page.getByLabel(dictionaries.en.emailLabel).fill('citizen@example.org')
  await page.getByLabel(dictionaries.en.passwordLabel).fill('SafePassword123!')
  await page.getByRole('button', { name: dictionaries.en.signIn }).click()
  await expect(page).toHaveURL(/\/citizen$/)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(dictionaries.en.citizenHomeTitle)

  // Navigate to new grievance intake
  await page.getByRole('link', { name: dictionaries.en.newGrievanceCta }).first().click()
  await expect(page).toHaveURL(/\/citizen\/new$/)
  await page.getByRole('button', { name: dictionaries.en.startIntake }).click()

  // Send text message -> missing details highlighted
  await page.getByLabel(dictionaries.en.messageLabel).fill('Water pipe leaking near the park')
  await page.getByRole('button', { name: dictionaries.en.sendMessage }).click()
  await expect(page.getByText('Please confirm the broad locality and urgency.')).toBeVisible()
  await expect(page.getByText(`${dictionaries.en.draftVersionLabel} · 2`)).toBeVisible()

  // Edit draft -> Confirm disabled while dirty until saved (version 3)
  await page.getByLabel(dictionaries.en.fieldLocation).fill('Shivaji Nagar')
  await page.getByLabel(dictionaries.en.fieldUrgency).selectOption('HIGH')
  await expect(page.getByRole('button', { name: dictionaries.en.confirmSubmit })).toBeDisabled()
  await expect(page.getByText(dictionaries.en.saveDraftFirst)).toBeVisible()
  await page.getByRole('button', { name: dictionaries.en.saveDraft }).click()
  await expect(page.getByText(`${dictionaries.en.draftVersionLabel} · 3`)).toBeVisible()
  expect(currentDraftVersion).toBe(3)
  await expect(page.getByRole('button', { name: dictionaries.en.confirmSubmit })).toBeEnabled()

  // First confirm -> 409 stale conflict triggers GET reload and honest message
  await page.getByRole('button', { name: dictionaries.en.confirmSubmit }).click()
  await expect(page.getByRole('alert')).toContainText(dictionaries.en.errConflictReloaded)

  // Second confirm -> 202 receipt displayed
  await page.getByRole('button', { name: dictionaries.en.confirmSubmit }).click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(dictionaries.en.receiptTitle)
  await expect(page.getByText('GRV-2026-0042')).toBeVisible()
  await expect(page.getByText(RUN_ID)).toBeVisible()

  // Role guard: citizen visiting /officer sees forbidden
  await page.goto('/officer')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(dictionaries.en.forbiddenTitle)

  // Sign out clears session
  await page.getByRole('button', { name: dictionaries.en.signOut }).click()
  await expect(page).toHaveURL(/\/sign-in$/)
})

test('citizen intake is localized in en, hi, mr and passes axe accessibility at mobile and desktop', async ({ page }) => {
  const token = 'test-citizen-token'
  const session = {
    profile: { userId: CITIZEN_ID, role: 'citizen' as const, departmentId: null },
    expiresAt: futureExpiresAt(),
  }

  await page.route(routes.authSession.path, async route => {
    await route.fulfill({ status: 200, json: routes.authSession.response.parse({ data: session }) })
  })
  await page.route(`${routes.categories.path}*`, async route => {
    await route.fulfill({ status: 200, json: routes.categories.response.parse({ data: [], meta: { nextCursor: null } }) })
  })

  await page.addInitScript(t => {
    sessionStorage.setItem('nivaran.accessToken', t)
  }, token)

  for (const width of [360, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/citizen/new')
    for (const locale of language.options) {
      await page.getByLabel(dictionaries[locale === 'en' ? 'en' : locale].language).or(page.locator('.picker select')).selectOption(locale)
      await expect(page.locator('html')).toHaveAttribute('lang', locale)
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(dictionaries[locale].newTitle)
      await expect(page.locator('body')).not.toContainText(/undefined|NaN|TODO|\[object Object\]|\uFFFD/)
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
      const axe = await new AxeBuilder({ page }).analyze()
      expect(axe.violations.map(v => v.id)).toEqual([])
    }
  }
})

test('voice input edits transcript before send, never auto-submits, and preserves typed text on permission denial', async ({ page }) => {
  const token = 'test-citizen-token'
  const session = {
    profile: { userId: CITIZEN_ID, role: 'citizen' as const, departmentId: null },
    expiresAt: futureExpiresAt(),
  }
  let capturedSource: string | null = null
  let capturedText: string | null = null

  await page.addInitScript(t => {
    sessionStorage.setItem('nivaran.accessToken', t)
    class FakeSpeechRecognition {
      lang = ''
      continuous = false
      interimResults = false
      onresult: ((e: unknown) => void) | null = null
      onerror: ((e: unknown) => void) | null = null
      onend: (() => void) | null = null
      private static calls = 0
      start() {
        FakeSpeechRecognition.calls++
        if (FakeSpeechRecognition.calls === 1) {
          setTimeout(() => {
            this.onerror?.({ error: 'not-allowed' })
            this.onend?.()
          }, 10)
        } else {
          setTimeout(() => {
            this.onresult?.({
              resultIndex: 0,
              results: [{ isFinal: true, 0: { transcript: 'पाइप फुटला आहे' } }],
            })
            this.onend?.()
          }, 10)
        }
      }
      stop() { this.onend?.() }
      abort() { this.onend?.() }
    }
    ;(window as unknown as Record<string, unknown>).SpeechRecognition = FakeSpeechRecognition
  }, token)

  await page.route(routes.authSession.path, async route => {
    await route.fulfill({ status: 200, json: routes.authSession.response.parse({ data: session }) })
  })
  await page.route(`${routes.categories.path}*`, async route => {
    await route.fulfill({ status: 200, json: routes.categories.response.parse({ data: [], meta: { nextCursor: null } }) })
  })
  await page.route(routes.conversations.path, async route => {
    await route.fulfill({ status: 200, json: routes.conversations.response.parse({ data: { conversationId: CONVERSATION_ID } }) })
  })
  await page.route(`/api/v1/conversations/${CONVERSATION_ID}/messages`, async route => {
    const body = route.request().postDataJSON() as { source: string; text: string }
    capturedSource = body.source
    capturedText = body.text
    await route.fulfill({
      status: 200,
      json: routes.messages.response.parse({
        data: {
          reply: 'Please add location.',
          draft: { description: body.text, categoryId: null, location: null, urgency: null },
          draftVersion: 2,
          missingFields: ['location', 'urgency'],
        },
      }),
    })
  })

  await page.goto('/citizen/new')
  await page.getByRole('button', { name: dictionaries.en.startIntake }).click()
  const textarea = page.getByLabel(dictionaries.en.messageLabel)
  await textarea.fill('Existing note')

  // First voice attempt denied -> preserves existing typed text and enables retry
  await page.getByRole('button', { name: dictionaries.en.voiceStart }).click()
  await expect(page.getByRole('alert')).toHaveText(dictionaries.en.voiceDenied)
  await expect(textarea).toHaveValue('Existing note')

  // Retry succeeds -> appends transcript, marks source as transcript, does NOT auto-submit
  await page.getByRole('button', { name: dictionaries.en.voiceRetry }).click()
  await expect(page.getByText(dictionaries.en.voiceReadyEdit)).toBeVisible()
  expect(capturedSource).toBeNull()
  await expect(textarea).toHaveValue('Existing note पाइप फुटला आहे')

  // User edits transcript, then explicitly sends
  await textarea.fill('Existing note पाइप फुटला आहे (Shivaji Nagar)')
  await page.getByRole('button', { name: dictionaries.en.sendMessage }).click()
  await expect(page.getByText('Please add location.')).toBeVisible()
  expect(capturedSource).toBe('transcript')
  expect(capturedText).toBe('Existing note पाइप फुटला आहे (Shivaji Nagar)')
})

test('D2: returnTo normalizes paths, blocks traversal/cross-origin/wrong-role targets, and preserves query & fragment', async ({ page }) => {
  const session = {
    profile: { userId: CITIZEN_ID, role: 'citizen' as const, departmentId: null },
    expiresAt: futureExpiresAt(),
  }
  await page.route(routes.signIn.path, async route => {
    await route.fulfill({
      status: 200,
      json: routes.signIn.response.parse({
        data: { session, accessToken: 'test-token', refreshToken: 'refresh-1' },
      }),
    })
  })
  await page.route(`${routes.grievances.path}*`, async route => {
    await route.fulfill({ status: 200, json: routes.grievances.response.parse({ data: [], meta: { nextCursor: null } }) })
  })
  await page.route(`${routes.categories.path}*`, async route => {
    await route.fulfill({ status: 200, json: routes.categories.response.parse({ data: [], meta: { nextCursor: null } }) })
  })

  for (const unsafe of ['/citizen/../admin', '//evil.example/citizen', 'https://evil.example/citizen', '/officer', '/citizen\\@evil.example']) {
    await page.goto(`/sign-in?returnTo=${encodeURIComponent(unsafe)}`)
    await page.getByLabel(dictionaries.en.emailLabel).fill('citizen@example.org')
    await page.getByLabel(dictionaries.en.passwordLabel).fill('SafePassword123!')
    await page.getByRole('button', { name: dictionaries.en.signIn }).click()
    await expect(page).toHaveURL(/\/citizen$/)
    await page.evaluate(() => sessionStorage.clear())
  }

  await page.goto(`/sign-in?returnTo=${encodeURIComponent('/citizen/./new?step=1#draft')}`)
  await page.getByLabel(dictionaries.en.emailLabel).fill('citizen@example.org')
  await page.getByLabel(dictionaries.en.passwordLabel).fill('SafePassword123!')
  await page.getByRole('button', { name: dictionaries.en.signIn }).click()
  await expect(page).toHaveURL(/\/citizen\/new\?step=1#draft$/)
})
