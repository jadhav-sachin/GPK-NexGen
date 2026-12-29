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
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(dictionaries.en.authTitle)
  await expect(page.getByRole('navigation', { name: dictionaries.en.authModeLabel }).getByRole('link', { name: dictionaries.en.signIn })).toHaveAttribute('aria-current', 'page')

  await page.route(routes.recover.path, async route => {
    await route.fulfill({
      status: 200,
      json: routes.recover.response.parse({
        data: { accepted: true, expiresInSeconds: 300, resendAfterSeconds: 60 },
      }),
    })
  })
  await page.getByRole('link', { name: dictionaries.en.forgotLink }).click()
  await expect(page).toHaveURL(/\/forgot-password$/)
  await page.getByLabel(dictionaries.en.emailLabel).fill('citizen@example.org')
  await page.getByRole('button', { name: dictionaries.en.sendRecoveryOtp }).click()
  await expect(page.getByText(dictionaries.en.recoverSent)).toBeVisible()
})

test('citizen sign-up, sign-in, text intake, stale conflict, confirm receipt, role guard and sign-out', async ({ page }) => {
  const token = 'test-citizen-token'
  const expiresAt = futureExpiresAt()
  const session = { profile: { userId: CITIZEN_ID, role: 'citizen' as const, departmentId: null }, expiresAt }

  let confirmCalls = 0
  let currentDraftVersion = 1

  await page.route(routes.signUpSendOtp.path, async route => {
    await route.fulfill({
      status: 200,
      json: routes.signUpSendOtp.response.parse({
        data: { accepted: true, expiresInSeconds: 300, resendAfterSeconds: 60 },
      }),
    })
  })
  await page.route(routes.signUpVerifyOtp.path, async route => {
    await route.fulfill({
      status: 200,
      json: routes.signUpVerifyOtp.response.parse({
        data: { verificationToken: 'v'.repeat(32), expiresInSeconds: 600 },
      }),
    })
  })
  await page.route(routes.signUpComplete.path, async route => {
    await route.fulfill({
      status: 201,
      json: routes.signUpComplete.response.parse({
        data: { session, accessToken: token, refreshToken: 'refresh-1' },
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

  // Sign up via Email OTP (no Preferred language field)
  await page.goto('/sign-up')
  await expect(page.locator('#signup-lang')).toHaveCount(0)
  await page.getByLabel(dictionaries.en.emailLabel).fill('citizen@example.org')
  await page.getByRole('button', { name: dictionaries.en.sendOtp }).click()
  await expect(page.locator('#signup-otp-0')).toBeFocused()
  for (let i = 0; i < 6; i++) {
    await page.locator(`#signup-otp-${i}`).fill(String(i + 1))
  }
  await page.getByRole('button', { name: dictionaries.en.verifyOtp }).click()
  await expect(page.getByText(dictionaries.en.emailVerifiedLabel, { exact: false })).toBeVisible()
  await page.locator('#signup-password').fill('SafePassword123!')
  await page.locator('#signup-confirm-password').fill('SafePassword123!')
  await page.getByRole('button', { name: dictionaries.en.createAccountSubmit }).click()
  await expect(page).toHaveURL(/\/citizen$/)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(dictionaries.en.citizenHomeTitle)

  // Sign out and sign in via unified mode switcher
  await page.getByRole('button', { name: dictionaries.en.signOut }).click()
  await expect(page).toHaveURL(/\/sign-in$/)
  await page.getByLabel(dictionaries.en.emailLabel).fill('citizen@example.org')
  await page.getByLabel(dictionaries.en.passwordLabel, { exact: true }).fill('SafePassword123!')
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

  // Second confirm -> 202 honest receipt displayed (no internal correlation runId exposed as live run)
  await page.getByRole('button', { name: dictionaries.en.confirmSubmit }).click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(dictionaries.en.receiptTitle)
  await expect(page.getByText('GRV-2026-0042')).toBeVisible()
  await expect(page.getByText(RUN_ID)).toHaveCount(0)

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
    await page.getByLabel(dictionaries.en.passwordLabel, { exact: true }).fill('SafePassword123!')
    await page.getByRole('button', { name: dictionaries.en.signIn }).click()
    await expect(page).toHaveURL(/\/citizen$/)
    await page.evaluate(() => sessionStorage.clear())
  }

  await page.goto(`/sign-in?returnTo=${encodeURIComponent('/citizen/./new?step=1#draft')}`)
  await page.getByLabel(dictionaries.en.emailLabel).fill('citizen@example.org')
  await page.getByLabel(dictionaries.en.passwordLabel, { exact: true }).fill('SafePassword123!')
  await page.getByRole('button', { name: dictionaries.en.signIn }).click()
  await expect(page).toHaveURL(/\/citizen\/new\?step=1#draft$/)
})

test('S02: unified auth panel handles deep links, mode switch, Back, password reset, zero side art, locales, zoom, and axe', async ({ page }, info) => {
  const streetRequests: string[] = []
  page.on('request', req => {
    if (req.url().includes('street')) streetRequests.push(req.url())
  })

  // Direct /sign-in deep link with returnTo at 360px
  await page.setViewportSize({ width: 360, height: 800 })
  await page.goto('/sign-in?returnTo=%2Fcitizen%2Fnew')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(dictionaries.en.authTitle)
  await expect(page.locator('.auth-scene')).toHaveCount(0)
  await expect(page.locator('footer.site-footer')).toHaveCount(0)
  await expect(page.locator('#signup-lang')).toHaveCount(0)
  await expect(page.getByRole('alert')).toHaveCount(0)
  expect(streetRequests).toEqual([])
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  expect((await new AxeBuilder({ page }).analyze()).violations.map(v => v.id)).toEqual([])
  await page.screenshot({ path: info.outputPath('signin-en-360.png'), fullPage: true })

  // Invalid submit focuses email field & shows alert
  await page.locator('form button[type="submit"]').click()
  await expect(page.getByRole('alert')).toContainText(dictionaries.en.errValidation)
  await expect(page.getByLabel(dictionaries.en.emailLabel)).toBeFocused()
  await page.screenshot({ path: info.outputPath('signin-error-en-360.png'), fullPage: true })

  // Password visibility toggle & mode switch clears password and error, preserves ?returnTo=
  const signInPwd = page.locator('#signin-password')
  await signInPwd.fill('TemporaryPass1')
  await expect(signInPwd).toHaveAttribute('type', 'password')
  await page.getByRole('button', { name: dictionaries.en.showPassword }).click()
  await expect(signInPwd).toHaveAttribute('type', 'text')
  await page.getByRole('button', { name: dictionaries.en.hidePassword }).click()
  await expect(signInPwd).toHaveAttribute('type', 'password')

  const modeNav = page.getByRole('navigation', { name: dictionaries.en.authModeLabel })
  await modeNav.getByRole('link', { name: dictionaries.en.signUp }).click()
  await expect(page).toHaveURL(/\/sign-up\?returnTo=%2Fcitizen%2Fnew$/)
  await expect(modeNav.getByRole('link', { name: dictionaries.en.signUp })).toHaveAttribute('aria-current', 'page')
  await expect(page.locator('#signin-password')).toHaveCount(0)
  await expect(page.locator('#signup-email')).toBeVisible()
  await expect(page.locator('#signup-lang')).toHaveCount(0)
  await expect(page.getByRole('alert')).toHaveCount(0)
  await expect(page.getByRole('link', { name: dictionaries.en.staffLoginLink })).toBeVisible()

  // Browser Back returns to /sign-in with returnTo preserved
  await page.goBack()
  await expect(page).toHaveURL(/\/sign-in\?returnTo=%2Fcitizen%2Fnew$/)
  await expect(modeNav.getByRole('link', { name: dictionaries.en.signIn })).toHaveAttribute('aria-current', 'page')
  await expect(page.locator('#signin-password')).toHaveValue('')

  // Direct /sign-up desktop (1440px) — zero street downloads, passes axe, no unnecessary scroll
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/sign-up')
  await expect(page.locator('.auth-scene')).toHaveCount(0)
  await expect(page.locator('footer.site-footer')).toHaveCount(0)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(dictionaries.en.authTitle)
  expect(streetRequests).toEqual([])
  expect(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight)).toBe(true)
  expect((await new AxeBuilder({ page }).analyze()).violations.map(v => v.id)).toEqual([])
  await page.screenshot({ path: info.outputPath('signup-en-1440.png'), fullPage: true })

  // Responsive sweep across all required widths: 320, 375, 390, 768, 1024, 1366, 1440
  await page.goto('/sign-in')
  for (const width of [320, 375, 390, 768, 1024, 1366, 1440]) {
    const height = width === 1366 ? 768 : 900
    await page.setViewportSize({ width, height })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    if (width >= 1366) {
      expect(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight)).toBe(true)
    }
  }
  expect(streetRequests).toEqual([])
  await page.setViewportSize({ width: 1440, height: 900 })
  expect((await new AxeBuilder({ page }).analyze()).violations.map(v => v.id)).toEqual([])
  await page.screenshot({ path: info.outputPath('signin-en-1440.png'), fullPage: true })

  await page.setViewportSize({ width: 768, height: 900 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  expect((await new AxeBuilder({ page }).analyze()).violations.map(v => v.id)).toEqual([])
  await page.screenshot({ path: info.outputPath('signin-en-768.png'), fullPage: true })

  // Hindi at 360px
  await page.setViewportSize({ width: 360, height: 800 })
  await page.getByRole('combobox').selectOption('hi')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(dictionaries.hi.authTitle)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  expect((await new AxeBuilder({ page }).analyze()).violations.map(v => v.id)).toEqual([])
  await page.screenshot({ path: info.outputPath('signin-hi-360.png'), fullPage: true })

  // Marathi at 320px
  await page.setViewportSize({ width: 320, height: 800 })
  await page.getByRole('combobox').selectOption('mr')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(dictionaries.mr.authTitle)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  expect((await new AxeBuilder({ page }).analyze()).violations.map(v => v.id)).toEqual([])
  await page.screenshot({ path: info.outputPath('signin-mr-320.png'), fullPage: true })

  // Marathi 200% zoom reflow
  await page.setViewportSize({ width: 720, height: 600 })
  await page.addStyleTag({ content: 'html { font-size: 200% }' })
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(dictionaries.mr.authTitle)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await page.screenshot({ path: info.outputPath('signin-mr-200pct.png'), fullPage: true })

  // Forgot-password shares centered panel with no footer or street image
  await page.setViewportSize({ width: 360, height: 800 })
  await page.goto('/forgot-password')
  await expect(page.locator('.auth-scene')).toHaveCount(0)
  await expect(page.locator('footer.site-footer')).toHaveCount(0)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(dictionaries.mr.forgotTitle)
  expect(streetRequests).toEqual([])
  expect((await new AxeBuilder({ page }).analyze()).violations.map(v => v.id)).toEqual([])
  await page.screenshot({ path: info.outputPath('forgot-mr-360.png'), fullPage: true })
})

test('S03–S05: citizen dashboard, empty state, pagination, department labels, and intake pass axe across viewports and locales', async ({ page }, info) => {
  const token = 'test-citizen-token'
  const session = {
    profile: { userId: CITIZEN_ID, role: 'citizen' as const, departmentId: null },
    expiresAt: futureExpiresAt(),
  }
  const secondGrievanceId = randomUUID()
  const thirdGrievanceId = randomUUID()
  let returnEmpty = true

  await page.addInitScript(t => { sessionStorage.setItem('nivaran.accessToken', t) }, token)
  await page.route(routes.authSession.path, async route => {
    await route.fulfill({ status: 200, json: routes.authSession.response.parse({ data: session }) })
  })
  await page.route(`${routes.departments.path}*`, async route => {
    await route.fulfill({
      status: 200,
      json: routes.departments.response.parse({
        data: [
          { departmentId: 'DEPT-01', departmentName: 'Electrical Department' },
          { departmentId: 'DEPT-02', departmentName: 'Public Works Department' },
        ],
        meta: { nextCursor: null },
      }),
    })
  })
  await page.route(`${routes.grievances.path}*`, async route => {
    const url = new URL(route.request().url())
    const cursor = url.searchParams.get('cursor')
    const statusParam = url.searchParams.get('status')
    if (returnEmpty) {
      await route.fulfill({
        status: 200,
        json: routes.grievances.response.parse({ data: [], meta: { nextCursor: null } }),
      })
      return
    }
    if (cursor === 'page-2') {
      await route.fulfill({
        status: 200,
        json: routes.grievances.response.parse({
          data: [
            {
              grievanceId: thirdGrievanceId,
              reference: 'GRV-EXAMPLE-3',
              status: 'CLOSED',
              priority: 'LOW',
              categoryId: 'CAT-02',
              departmentId: 'DEPT-02',
              summary: 'Footpath tiles replaced near bus stop',
              submittedAt: new Date(Date.now() - 345_600_000).toISOString(),
              dueAt: null,
              version: 3,
            },
          ],
          meta: { nextCursor: null },
        }),
      })
      return
    }
    const items = [
      {
        grievanceId: GRIEVANCE_ID,
        reference: 'GRV-EXAMPLE-1',
        status: 'RESOLVED' as const,
        priority: 'HIGH' as const,
        categoryId: 'CAT-01',
        departmentId: 'DEPT-01',
        summary: 'Streetlight outage outside school gate',
        submittedAt: new Date(Date.now() - 86_400_000).toISOString(),
        dueAt: new Date(Date.now() + 86_400_000).toISOString(),
        version: 2,
      },
      {
        grievanceId: secondGrievanceId,
        reference: 'GRV-EXAMPLE-2',
        status: 'HUMAN_REVIEW' as const,
        priority: 'MEDIUM' as const,
        categoryId: null,
        departmentId: null,
        summary: 'Drain cover uneven near crossing',
        submittedAt: new Date(Date.now() - 172_800_000).toISOString(),
        dueAt: null,
        version: 1,
      },
    ]
    const filtered = statusParam ? items.filter(i => i.status === statusParam) : items
    await route.fulfill({
      status: 200,
      json: routes.grievances.response.parse({
        data: filtered,
        meta: { nextCursor: statusParam ? null : 'page-2' },
      }),
    })
  })
  await page.route(`${routes.categories.path}*`, async route => {
    await route.fulfill({
      status: 200,
      json: routes.categories.response.parse({ data: [], meta: { nextCursor: null } }),
    })
  })
  await page.route(routes.conversations.path, async route => {
    await route.fulfill({
      status: 200,
      json: routes.conversations.response.parse({ data: { conversationId: CONVERSATION_ID } }),
    })
  })
  await page.route(`/api/v1/conversations/${CONVERSATION_ID}/messages`, async route => {
    await route.fulfill({
      status: 200,
      json: routes.messages.response.parse({
        data: {
          reply: 'Please share the broad locality.',
          draft: { description: 'Streetlight out near school gate', categoryId: null, location: null, urgency: 'HIGH' },
          draftVersion: 2,
          missingFields: ['location'],
        },
      }),
    })
  })

  // S03 empty state (no fake totals, no unbuilt notifications link)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/citizen')
  await expect(page.getByRole('heading', { name: dictionaries.en.emptyCasesTitle })).toBeVisible()
  await expect(page.getByRole('link', { name: /notifications/i })).toHaveCount(0)
  expect((await new AxeBuilder({ page }).analyze()).violations.map(v => v.id)).toEqual([])
  await page.screenshot({ path: info.outputPath('citizen-s03-empty-1440.png'), fullPage: true })

  // S03 populated across locales and viewports
  returnEmpty = false
  for (const [width, locale] of [[1440, 'en'], [360, 'en'], [1440, 'hi'], [360, 'mr'], [320, 'mr']] as const) {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/citizen')
    await page.getByRole('combobox').selectOption(locale)
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(dictionaries[locale].citizenHomeTitle)
    await expect(page.getByRole('heading', { name: dictionaries[locale].pendingActionHeading })).toBeVisible()
    await expect(page.getByText('Electrical Department')).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    expect((await new AxeBuilder({ page }).analyze()).violations.map(v => v.id)).toEqual([])
    await page.screenshot({ path: info.outputPath(`citizen-s03-${locale}-${width}.png`), fullPage: true })
  }

  // S03 Hindi 200% zoom reflow
  await page.setViewportSize({ width: 720, height: 600 })
  await page.addStyleTag({ content: 'html { font-size: 200% }' })
  await page.getByRole('combobox').selectOption('hi')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await page.screenshot({ path: info.outputPath('citizen-s03-hi-200pct.png'), fullPage: true })

  // S05 My grievances list: real Load more pagination, no inactive View details button, no fake Sort dropdown
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/citizen/grievances')
  await page.getByRole('combobox').first().selectOption('en')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(dictionaries.en.trackTitle)
  await expect(page.getByText('GRV-EXAMPLE-1')).toBeVisible()
  await expect(page.getByRole('button', { name: /view details/i })).toHaveCount(0)
  expect((await new AxeBuilder({ page }).analyze()).violations.map(v => v.id)).toEqual([])
  await page.screenshot({ path: info.outputPath('citizen-s05-en-1440.png'), fullPage: true })

  await page.getByRole('button', { name: dictionaries.en.loadMoreCases }).click()
  await expect(page.getByText('GRV-EXAMPLE-3')).toBeVisible()
  await expect(page.getByText('Public Works Department')).toBeVisible()

  // S05 deep-linked ?status=RESOLVED pre-filters
  await page.setViewportSize({ width: 360, height: 900 })
  await page.goto('/citizen/grievances?status=RESOLVED')
  await page.getByRole('combobox').first().selectOption('mr')
  await expect(page.getByText('GRV-EXAMPLE-1')).toBeVisible()
  await expect(page.getByText('GRV-EXAMPLE-2')).toHaveCount(0)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  expect((await new AxeBuilder({ page }).analyze()).violations.map(v => v.id)).toEqual([])
  await page.screenshot({ path: info.outputPath('citizen-s05-mr-360.png'), fullPage: true })

  // S04 Active intake with dirty draft & stepper
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/citizen/new?input=text')
  await page.getByRole('combobox').first().selectOption('en')
  await page.getByRole('button', { name: dictionaries.en.startIntake }).click()
  await expect(page.getByLabel(dictionaries.en.messageLabel)).toBeFocused()
  await page.getByLabel(dictionaries.en.messageLabel).fill('Streetlight out near school gate')
  await page.getByRole('button', { name: dictionaries.en.sendMessage }).click()
  await expect(page.getByText('Please share the broad locality.')).toBeVisible()
  expect((await new AxeBuilder({ page }).analyze()).violations.map(v => v.id)).toEqual([])
  await page.screenshot({ path: info.outputPath('citizen-s04-en-1440.png'), fullPage: true })

  await page.setViewportSize({ width: 360, height: 900 })
  await page.getByLabel(dictionaries.en.fieldLocation).fill('Station Road')
  await expect(page.getByRole('button', { name: dictionaries.en.confirmSubmit })).toBeDisabled()
  await expect(page.getByRole('button', { name: dictionaries.en.reviewDraftJump })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await page.screenshot({ path: info.outputPath('citizen-s04-dirty-en-360.png'), fullPage: true })

  await page.getByRole('combobox').first().selectOption('mr')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  expect((await new AxeBuilder({ page }).analyze()).violations.map(v => v.id)).toEqual([])
  await page.screenshot({ path: info.outputPath('citizen-s04-mr-360.png'), fullPage: true })
})

test('C1 regressions: S05 abort/stale/URL filter sync, long-page sticky nav scroll, S04 409 reload retry & idempotency, S02 reset token cleanup', async ({ page }, info) => {
  const token = 'test-citizen-token'
  const session = {
    profile: { userId: CITIZEN_ID, role: 'citizen' as const, departmentId: null },
    expiresAt: futureExpiresAt(),
  }

  // 1) S02: ResetPassword strips token_hash from URL and focuses missing tokenHash
  await page.goto('/reset-password?email=citizen%40example.org&token_hash=secret-token-value')
  await expect(page).toHaveURL(/\/reset-password\?email=citizen%40example\.org$/)
  await expect(page.locator('#reset-token')).toHaveValue('secret-token-value')
  await page.locator('#reset-token').fill('')
  await page.locator('#reset-password').fill('SafePassword123!')
  await page.locator('form button[type="submit"]').click()
  await expect(page.locator('#reset-token')).toHaveAttribute('aria-invalid', 'true')
  await expect(page.locator('#reset-token')).toBeFocused()

  // 2) S05: Long list sticky bottom nav top/middle/bottom normal-viewport screenshots + abort & filter sync
  const longItems = Array.from({ length: 12 }, (_, idx) => ({
    grievanceId: randomUUID(),
    reference: `GRV-LONG-${String(idx + 1).padStart(2, '0')}`,
    status: (idx % 3 === 0 ? 'RESOLVED' : idx % 3 === 1 ? 'IN_PROGRESS' : 'SUBMITTED') as 'RESOLVED' | 'IN_PROGRESS' | 'SUBMITTED',
    priority: 'MEDIUM' as const,
    categoryId: 'CAT-01',
    departmentId: 'DEPT-01',
    summary: `Civic maintenance report ${idx + 1} near public crossing`,
    submittedAt: new Date(Date.now() - (idx + 1) * 86_400_000).toISOString(),
    dueAt: new Date(Date.now() + 86_400_000).toISOString(),
    version: 1,
  }))

  let failNextFiltered = false
  let delayCursor = true
  let releaseCursor!: () => void
  const cursorGate = new Promise<void>(resolve => { releaseCursor = resolve })
  const seenRequests: string[] = []

  await page.addInitScript(t => {
    sessionStorage.setItem('nivaran.accessToken', t)
  }, token)
  await page.route(routes.authSession.path, async route => {
    await route.fulfill({ status: 200, json: routes.authSession.response.parse({ data: session }) })
  })
  await page.route(`${routes.departments.path}*`, async route => {
    await route.fulfill({
      status: 200,
      json: routes.departments.response.parse({
        data: [{ departmentId: 'DEPT-01', departmentName: 'Public Works Department' }],
        meta: { nextCursor: null },
      }),
    })
  })
  await page.route(`${routes.grievances.path}*`, async route => {
    const url = new URL(route.request().url())
    const cursor = url.searchParams.get('cursor')
    const statusParam = url.searchParams.get('status')
    const searchParam = url.searchParams.get('search')
    seenRequests.push(url.search)

    if (searchParam === 'broken' && failNextFiltered) {
      failNextFiltered = false
      await route.fulfill({
        status: 503,
        json: errorEnvelope.parse({
          error: { code: 'DEPENDENCY_UNAVAILABLE', message: 'db unavailable', requestId: randomUUID() },
        }),
      })
      return
    }
    if (cursor === 'page-2' && delayCursor) {
      await cursorGate
      await route.fulfill({
        status: 200,
        json: routes.grievances.response.parse({ data: [], meta: { nextCursor: null } }),
      })
      return
    }
    const filtered = longItems.filter(item =>
      (!statusParam || item.status === statusParam) &&
      (!searchParam || item.reference.includes(searchParam) || item.summary.includes(searchParam)),
    )
    await route.fulfill({
      status: 200,
      json: routes.grievances.response.parse({
        data: cursor === 'page-2' ? [longItems[0]!] : filtered,
        meta: { nextCursor: statusParam || searchParam || cursor === 'page-2' ? null : 'page-2' },
      }),
    })
  })

  await page.setViewportSize({ width: 360, height: 740 })
  await page.goto('/citizen/grievances')
  await expect(page.getByText('GRV-LONG-01')).toBeVisible()
  await page.screenshot({ path: info.outputPath('s05-scroll-top-360.png') })

  const docHeight = await page.evaluate(() => document.documentElement.scrollHeight)
  await page.evaluate(y => window.scrollTo(0, y), Math.round(docHeight / 2))
  await page.waitForTimeout(100)
  await page.screenshot({ path: info.outputPath('s05-scroll-mid-360.png') })

  await page.evaluate(y => window.scrollTo(0, y), docHeight)
  await page.waitForTimeout(100)
  await page.screenshot({ path: info.outputPath('s05-scroll-bottom-360.png') })

  const bottomNavBox = await page.locator('.bottom-nav').boundingBox()
  expect(bottomNavBox).not.toBeNull()
  expect(Math.round((bottomNavBox?.y ?? 0) + (bottomNavBox?.height ?? 0))).toBeLessThanOrEqual(741)

  // Start Load more (delayed), then immediately change status filter -> URL syncs, loadMore button never stuck
  await page.getByRole('button', { name: dictionaries.en.loadMoreCases }).click()
  await expect(page.getByRole('button', { name: dictionaries.en.loadingMoreCases })).toBeVisible()
  await page.locator('#case-status').selectOption('RESOLVED')
  await expect(page).toHaveURL(/\/citizen\/grievances\?status=RESOLVED$/)
  releaseCursor()
  delayCursor = false
  await expect(page.getByText('GRV-LONG-01')).toBeVisible()
  await expect(page.getByText('GRV-LONG-02')).toHaveCount(0)

  // Clicking Track link resets ?status= filter even on same pathname
  await page.locator('.bottom-nav').getByRole('link', { name: dictionaries.en.navTrack }).click()
  await expect(page).toHaveURL(/\/citizen\/grievances$/)
  await expect(page.locator('#case-status')).toHaveValue('')
  await expect(page.getByText('GRV-LONG-02')).toBeVisible()
  await expect(page.getByRole('button', { name: dictionaries.en.loadMoreCases })).toBeEnabled()

  // Append deduplicates duplicate grievanceId
  await page.getByRole('button', { name: dictionaries.en.loadMoreCases }).click()
  await expect(page.getByRole('button', { name: dictionaries.en.loadMoreCases })).toHaveCount(0)
  await expect(page.getByText('GRV-LONG-01')).toHaveCount(1)

  // Failed filtered query clears stale rows and retries without stale cursor
  failNextFiltered = true
  await page.locator('#case-search').fill('broken')
  await expect(page.getByRole('alert')).toContainText(dictionaries.en.unavailable)
  await expect(page.getByText('GRV-LONG-01')).toHaveCount(0)
  await page.getByRole('button', { name: dictionaries.en.retry }).click()
  await expect(page.getByRole('heading', { name: dictionaries.en.emptyFilteredTitle })).toBeVisible()
  expect(seenRequests.at(-1)).not.toContain('cursor=page-2')

  // 3) S04: 409 conflict with failed reload exposes retry button, network failure keeps same idempotencyKey
  let getConvCalls = 0
  let confirmAttempts = 0
  const confirmKeys: string[] = []

  await page.route(`${routes.categories.path}*`, async route => {
    await route.fulfill({ status: 200, json: routes.categories.response.parse({ data: [], meta: { nextCursor: null } }) })
  })
  await page.route(routes.conversations.path, async route => {
    await route.fulfill({ status: 200, json: routes.conversations.response.parse({ data: { conversationId: CONVERSATION_ID } }) })
  })
  await page.route(`/api/v1/conversations/${CONVERSATION_ID}`, async route => {
    getConvCalls++
    if (getConvCalls === 1) {
      await route.fulfill({
        status: 503,
        json: errorEnvelope.parse({ error: { code: 'DEPENDENCY_UNAVAILABLE', message: 'down', requestId: randomUUID() } }),
      })
      return
    }
    await route.fulfill({
      status: 200,
      json: routes.conversation.response.parse({
        data: {
          conversationId: CONVERSATION_ID,
          language: 'en',
          status: 'OPEN',
          draft: { description: 'Water leak on main road', categoryId: null, location: 'Station Road', urgency: 'HIGH' },
          draftVersion: 2,
          missingFields: [],
          messages: [],
          submission: null,
        },
      }),
    })
  })
  await page.route(`/api/v1/conversations/${CONVERSATION_ID}/messages`, async route => {
    await route.fulfill({
      status: 200,
      json: routes.messages.response.parse({
        data: {
          reply: 'Review draft.',
          draft: { description: 'Water leak on main road', categoryId: null, location: 'Station Road', urgency: 'HIGH' },
          draftVersion: 2,
          missingFields: [],
        },
      }),
    })
  })
  await page.route(`/api/v1/conversations/${CONVERSATION_ID}/confirm`, async route => {
    confirmAttempts++
    const body = route.request().postDataJSON() as { idempotencyKey: string }
    confirmKeys.push(body.idempotencyKey)
    if (confirmAttempts === 1) {
      await route.fulfill({
        status: 409,
        json: errorEnvelope.parse({ error: { code: 'CONFLICT', message: 'stale', requestId: randomUUID() } }),
      })
      return
    }
    if (confirmAttempts === 2) {
      await route.abort('timedout')
      return
    }
    await route.fulfill({
      status: 202,
      json: routes.confirm.response.parse({ data: { grievanceId: GRIEVANCE_ID, reference: 'GRV-RETRY-1', runId: RUN_ID } }),
    })
  })

  // Voice entry link focuses voice button after start without auto-starting mic
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.addInitScript(() => {
    let started = false
    ;(window as unknown as Record<string, unknown>).__micStarted = () => started
    class FakeSR {
      lang = ''
      continuous = false
      interimResults = false
      onresult: ((e: unknown) => void) | null = null
      onerror: ((e: unknown) => void) | null = null
      onend: (() => void) | null = null
      start() { started = true }
      stop() { this.onend?.() }
      abort() { this.onend?.() }
    }
    ;(window as unknown as Record<string, unknown>).SpeechRecognition = FakeSR
  })
  await page.goto('/citizen/new?input=voice')
  await page.getByRole('button', { name: dictionaries.en.startIntake }).click()
  await expect(page.getByRole('button', { name: dictionaries.en.voiceStart })).toBeFocused()
  expect(await page.evaluate(() => (window as unknown as { __micStarted: () => boolean }).__micStarted())).toBe(false)

  // Cancel voice clears recording cleanly without inserting text
  await page.getByRole('button', { name: dictionaries.en.voiceStart }).click()
  await expect(page.getByText(dictionaries.en.voiceRecording)).toBeVisible()
  await page.getByRole('button', { name: dictionaries.en.voiceCancel }).click()
  await expect(page.getByText(dictionaries.en.voiceRecording)).toHaveCount(0)
  await expect(page.getByLabel(dictionaries.en.messageLabel)).toHaveValue('')

  // First confirm -> 409 + failed reload shows Retry button; click Retry reloads latest draft
  await page.getByLabel(dictionaries.en.messageLabel).fill('Water leak on main road')
  await page.getByRole('button', { name: dictionaries.en.sendMessage }).click()
  await page.getByRole('button', { name: dictionaries.en.confirmSubmit }).click()
  await expect(page.getByRole('alert')).toContainText(dictionaries.en.errConflictReloadFailed)
  await page.getByRole('button', { name: dictionaries.en.retry }).click()
  await expect(page.getByRole('status')).toContainText(dictionaries.en.errConflictReloaded)

  // Second confirm -> network timeout preserves idempotencyKey; third confirm succeeds with same key
  await page.getByRole('button', { name: dictionaries.en.confirmSubmit }).click()
  await expect(page.getByRole('alert')).toContainText(dictionaries.en.unavailable)
  await page.getByRole('button', { name: dictionaries.en.confirmSubmit }).click()
  await expect(page.getByText('GRV-RETRY-1')).toBeVisible()
  expect(confirmKeys[1]).toBe(confirmKeys[2])
})

test('Auth upgrade: Email OTP paste/change-email/cooldown/mismatch, staff login-only portal, OTP recovery, and 7-width responsiveness', async ({ page }, info) => {
  const officerId = '55555555-5555-4555-8555-555555555555'
  const citizenSession = {
    profile: { userId: CITIZEN_ID, role: 'citizen' as const, departmentId: null },
    expiresAt: futureExpiresAt(),
  }
  const officerSession = {
    profile: { userId: officerId, role: 'officer' as const, departmentId: 'DEPT-01' },
    expiresAt: futureExpiresAt(),
  }

  let verifyAttempts = 0
  let sentPortal: string | undefined

  await page.route(routes.signUpSendOtp.path, async route => {
    await route.fulfill({
      status: 200,
      json: routes.signUpSendOtp.response.parse({
        data: { accepted: true, expiresInSeconds: 300, resendAfterSeconds: 60 },
      }),
    })
  })
  await page.route(routes.signUpVerifyOtp.path, async route => {
    verifyAttempts++
    if (verifyAttempts === 1) {
      await route.fulfill({
        status: 401,
        json: errorEnvelope.parse({
          error: { code: 'UNAUTHENTICATED', message: 'Invalid code', requestId: randomUUID() },
        }),
      })
      return
    }
    await route.fulfill({
      status: 200,
      json: routes.signUpVerifyOtp.response.parse({
        data: { verificationToken: 's'.repeat(32), expiresInSeconds: 600 },
      }),
    })
  })
  await page.route(routes.signUpComplete.path, async route => {
    await route.fulfill({
      status: 201,
      json: routes.signUpComplete.response.parse({
        data: { session: citizenSession, accessToken: 'citizen-tok', refreshToken: 'r-1' },
      }),
    })
  })
  await page.route(routes.recover.path, async route => {
    await route.fulfill({
      status: 200,
      json: routes.recover.response.parse({
        data: { accepted: true, expiresInSeconds: 300, resendAfterSeconds: 60 },
      }),
    })
  })
  await page.route(routes.recoverVerifyOtp.path, async route => {
    await route.fulfill({
      status: 200,
      json: routes.recoverVerifyOtp.response.parse({
        data: { verificationToken: 'r'.repeat(32), expiresInSeconds: 600 },
      }),
    })
  })
  await page.route(routes.resetPassword.path, async route => {
    await route.fulfill({ status: 204 })
  })
  await page.route(routes.signIn.path, async route => {
    const body = route.request().postDataJSON() as { email: string; portal?: string }
    sentPortal = body.portal
    if (body.portal === 'staff' && body.email === 'citizen@example.org') {
      await route.fulfill({
        status: 403,
        json: errorEnvelope.parse({
          error: { code: 'FORBIDDEN', message: 'Staff only', requestId: randomUUID() },
        }),
      })
      return
    }
    await route.fulfill({
      status: 200,
      json: routes.signIn.response.parse({
        data: { session: officerSession, accessToken: 'officer-tok', refreshToken: 'r-2' },
      }),
    })
  })
  await page.route(`${routes.grievances.path}*`, async route => {
    await route.fulfill({ status: 200, json: routes.grievances.response.parse({ data: [], meta: { nextCursor: null } }) })
  })
  await page.route(`${routes.departments.path}*`, async route => {
    await route.fulfill({ status: 200, json: routes.departments.response.parse({ data: [], meta: { nextCursor: null } }) })
  })
  await page.route(`${routes.categories.path}*`, async route => {
    await route.fulfill({ status: 200, json: routes.categories.response.parse({ data: [], meta: { nextCursor: null } }) })
  })

  // 1) Citizen OTP registration: change email, paste, invalid code error, resend disabled, mismatch error
  await page.goto('/sign-up')
  await expect(page.locator('#signup-lang')).toHaveCount(0)
  await page.locator('#signup-email').fill('first@example.org')
  await page.getByRole('button', { name: dictionaries.en.sendOtp }).click()
  await expect(page.getByRole('button', { name: /Resend in/ })).toBeDisabled()
  await page.getByRole('button', { name: dictionaries.en.changeEmail }).click()
  await expect(page.locator('#signup-email')).toBeFocused()
  await page.locator('#signup-email').fill('citizen@example.org')
  await page.getByRole('button', { name: dictionaries.en.sendOtp }).click()

  // Responsive check across all 7 widths on the 6-digit OTP step
  for (const width of [320, 375, 390, 768, 1024, 1366, 1440]) {
    await page.setViewportSize({ width, height: width === 1366 ? 768 : 900 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    if (width >= 1366) {
      expect(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight)).toBe(true)
    }
  }
  await page.screenshot({ path: info.outputPath('signup-otp-1366.png'), fullPage: true })
  await page.setViewportSize({ width: 320, height: 800 })
  await page.screenshot({ path: info.outputPath('signup-otp-320.png'), fullPage: true })
  expect((await new AxeBuilder({ page }).analyze()).violations.map(v => v.id)).toEqual([])

  // Paste 6-digit code
  await page.locator('#signup-otp-0').evaluate(el => {
    const dt = new DataTransfer()
    dt.setData('text', '654321')
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
  })
  await expect(page.locator('#signup-otp-5')).toHaveValue('1')
  await page.getByRole('button', { name: dictionaries.en.verifyOtp }).click()
  await expect(page.getByRole('alert')).toContainText(dictionaries.en.errOtpInvalid)
  await page.getByRole('button', { name: dictionaries.en.verifyOtp }).click()

  // Password confirm mismatch inline error, then create account
  await page.locator('#signup-password').fill('SafePassword123!')
  await page.locator('#signup-confirm-password').fill('Different123!')
  await page.getByRole('button', { name: dictionaries.en.createAccountSubmit }).click()
  await expect(page.getByRole('alert')).toContainText(dictionaries.en.passwordMismatch)
  await page.locator('#signup-confirm-password').fill('SafePassword123!')
  await page.getByRole('button', { name: dictionaries.en.createAccountSubmit }).click()
  await expect(page).toHaveURL(/\/citizen$/)

  // 2) Staff & Administrator login-only screen (no registration option, citizen denied, officer succeeds)
  await page.evaluate(() => { localStorage.clear(); sessionStorage.clear() })
  await page.setViewportSize({ width: 1366, height: 768 })
  await page.goto('/sign-in')
  await page.getByRole('link', { name: dictionaries.en.staffLoginLink }).click()
  await expect(page).toHaveURL(/\/staff\/sign-in$/)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(dictionaries.en.staffLoginTitle)
  await expect(page.getByRole('link', { name: dictionaries.en.signUp })).toHaveCount(0)
  await expect(page.getByRole('navigation', { name: dictionaries.en.authModeLabel })).toHaveCount(0)
  await expect(page.getByRole('link', { name: dictionaries.en.backToCitizenLogin })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight)).toBe(true)
  expect((await new AxeBuilder({ page }).analyze()).violations.map(v => v.id)).toEqual([])
  await page.screenshot({ path: info.outputPath('staff-signin-1366.png'), fullPage: true })

  // Citizen rejected on staff portal
  await page.locator('#staff-email').fill('citizen@example.org')
  await page.locator('#staff-password').fill('SafePassword123!')
  await page.getByRole('button', { name: dictionaries.en.signIn }).click()
  expect(sentPortal).toBe('staff')
  await expect(page.getByRole('alert')).toContainText(dictionaries.en.errStaffOnly)

  // Staff forgot password OTP flow returns to /staff/sign-in
  await page.getByRole('link', { name: dictionaries.en.forgotLink }).click()
  await expect(page).toHaveURL(/\/forgot-password\?mode=staff$/)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(dictionaries.en.staffRecoverTitle)
  await page.locator('#forgot-email').fill('officer@example.org')
  await page.getByRole('button', { name: dictionaries.en.sendRecoveryOtp }).click()
  for (let i = 0; i < 6; i++) {
    await page.locator(`#recover-otp-${i}`).fill(String(i + 1))
  }
  await page.getByRole('button', { name: dictionaries.en.verifyOtp }).click()
  await page.locator('#forgot-new-password').fill('NewStaffPass123!')
  await page.locator('#forgot-confirm-password').fill('NewStaffPass123!')
  await page.getByRole('button', { name: dictionaries.en.updatePassword }).click()
  await expect(page.getByText(dictionaries.en.resetSuccess)).toBeVisible()
  await page.getByRole('link', { name: dictionaries.en.returnToLogin }).click()
  await expect(page).toHaveURL(/\/staff\/sign-in$/)

  // Officer sign-in succeeds and redirects to /officer
  await page.locator('#staff-email').fill('officer@example.org')
  await page.locator('#staff-password').fill('NewStaffPass123!')
  await page.getByRole('button', { name: dictionaries.en.signIn }).click()
  await expect(page).toHaveURL(/\/officer$/)
})
