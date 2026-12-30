import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowRight, Check, CheckCircle2, Mic, Send, Square, X } from 'lucide-react'
import { language, priority, routes, type RouteResponse } from '@nivaran/contracts'
import { ActionButton } from '../components/ActionButton'
import { Field } from '../components/Field'
import { StatePanel } from '../components/StatePanel'
import { StatusLabel } from '../components/StatusLabel'
import { callApi, errorKeyForCode } from '../lib/api'
import { useAuth } from '../lib/auth'
import { AppLink } from '../lib/router'
import {
  getSpeechRecognitionCtor,
  mapSpeechError,
  speechLocaleMap,
  type BrowserSpeechRecognition,
  type SpeechErrorKind,
} from '../lib/speech'

type DraftReply = RouteResponse<'messages'>['data']
type Draft = DraftReply['draft']
type Category = RouteResponse<'categories'>['data'][number]
type Submission = RouteResponse<'confirm'>['data']

type ChatTurn = {
  id: string
  sender: 'citizen' | 'assistant'
  source?: 'text' | 'transcript'
  text: string
}

const PENDING_INTAKE_STORAGE_KEY = 'nivaran.intake.pending'

type StoredPendingIntake = {
  readonly conversationId: string
  readonly confirmKey: string
  readonly pendingOffline: boolean
}

function readStoredPendingIntake(): StoredPendingIntake | null {
  try {
    const raw = sessionStorage.getItem(PENDING_INTAKE_STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<StoredPendingIntake>
    if (
      typeof parsed.conversationId === 'string' &&
      parsed.conversationId.length > 0 &&
      typeof parsed.confirmKey === 'string' &&
      parsed.confirmKey.length > 0
    ) {
      return {
        conversationId: parsed.conversationId,
        confirmKey: parsed.confirmKey,
        pendingOffline: Boolean(parsed.pendingOffline),
      }
    }
    return null
  } catch {
    return null
  }
}

function writeStoredPendingIntake(value: StoredPendingIntake | null) {
  try {
    if (!value) sessionStorage.removeItem(PENDING_INTAKE_STORAGE_KEY)
    else sessionStorage.setItem(PENDING_INTAKE_STORAGE_KEY, JSON.stringify(value))
  } catch {
    // Ignore storage failures
  }
}

const EMPTY_DRAFT: Draft = {
  description: null,
  categoryId: null,
  location: null,
  urgency: null,
}

function normalizeDraft(input: Draft): Draft {
  return {
    description: input.description?.trim() ? input.description.trim() : null,
    categoryId: input.categoryId || null,
    location: input.location?.trim() ? input.location.trim() : null,
    urgency: input.urgency || null,
  }
}

function draftsEqual(a: Draft, b: Draft): boolean {
  const na = normalizeDraft(a)
  const nb = normalizeDraft(b)
  return (
    na.description === nb.description &&
    na.categoryId === nb.categoryId &&
    na.location === nb.location &&
    na.urgency === nb.urgency
  )
}

function IntakeStepper({ step }: { step: 1 | 2 | 3 }) {
  const { t } = useTranslation()
  const items = [
    { num: 1, label: t('stepDescribe') },
    { num: 2, label: t('stepReview') },
    { num: 3, label: t('stepSubmit') },
  ] as const
  return (
    <ol className="intake-stepper" aria-label={t('newTitle')}>
      {items.map(item => {
        const isDone = item.num < step
        const isActive = item.num === step
        const cls = isDone ? 'intake-step done' : isActive ? 'intake-step active' : 'intake-step'
        return (
          <li key={item.num} className={cls} aria-current={isActive ? 'step' : undefined}>
            <span className="step-num tabular">
              {isDone ? <Check size={14} aria-hidden /> : item.num}
            </span>
            <span>{item.label}</span>
          </li>
        )
      })}
    </ol>
  )
}

export function CitizenIntakeView({ navigate }: { navigate: (to: string, replace?: boolean) => void }) {
  const { t, i18n } = useTranslation()
  const { accessToken, clearAuth } = useAuth()

  const initialStoredRef = useRef<StoredPendingIntake | null>(readStoredPendingIntake())
  const [conversationId, setConversationId] = useState<string | null>(() => {
    const fromUrl = new URLSearchParams(window.location.search).get('conversation')
    return fromUrl || initialStoredRef.current?.conversationId || null
  })
  const preferredInputRef = useRef<'voice' | 'text' | null>((() => {
    const param = new URLSearchParams(window.location.search).get('input')
    return param === 'voice' || param === 'text' ? param : null
  })())
  const shouldRestoreFromUrlRef = useRef(Boolean(conversationId))

  const [starting, setStarting] = useState(false)
  const [turns, setTurns] = useState<ChatTurn[]>([])
  const [messageText, setMessageText] = useState('')
  const [messageSource, setMessageSource] = useState<'text' | 'transcript'>('text')
  const [sending, setSending] = useState(false)

  const [speechState, setSpeechState] = useState<'idle' | 'recording' | 'ready' | 'error'>('idle')
  const [speechError, setSpeechError] = useState<SpeechErrorKind | null>(null)
  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null)
  const cancelledRef = useRef(false)
  const speechSupported = getSpeechRecognitionCtor() !== null

  const voiceBtnRef = useRef<HTMLButtonElement | null>(null)
  const messageInputRef = useRef<HTMLTextAreaElement | null>(null)
  const draftPanelRef = useRef<HTMLElement | null>(null)

  const [draftVersion, setDraftVersion] = useState<number>(1)
  const [draft, setDraft] = useState<Draft>({ ...EMPTY_DRAFT })
  const [savedDraft, setSavedDraft] = useState<Draft>({ ...EMPTY_DRAFT })
  const [missingFields, setMissingFields] = useState<Array<keyof Draft>>([
    'description',
    'location',
    'urgency',
  ])
  const [categories, setCategories] = useState<Category[]>([])
  const [categoriesError, setCategoriesError] = useState(false)
  const [savingDraft, setSavingDraft] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [pendingOffline, setPendingOffline] = useState<boolean>(
    () => Boolean(initialStoredRef.current?.pendingOffline),
  )
  const [retryingOffline, setRetryingOffline] = useState(false)
  const [confirmKey, setConfirmKey] = useState<string>(
    () => initialStoredRef.current?.confirmKey ?? crypto.randomUUID(),
  )
  const [submission, setSubmission] = useState<Submission | null>(null)
  const [dynamicQuestions, setDynamicQuestions] = useState<Array<{ fieldId: string; prompt: string }>>([])
  const [error, setError] = useState<{ message: string; requestId?: string | undefined } | null>(null)
  const [infoNotice, setInfoNotice] = useState<string | null>(null)
  const [reloadRetry, setReloadRetry] = useState<{ preserveLocalDraft: boolean; reason: 'conflict' | 'restore' } | null>(null)
  const reloadAbortRef = useRef<AbortController | null>(null)

  const isDraftDirty = !draftsEqual(draft, savedDraft)
  const currentStep: 1 | 2 | 3 = submission ? 3 : savedDraft.description ? 2 : 1

  const focusPreferredInput = useCallback(() => {
    const pref = preferredInputRef.current
    if (!pref) return
    preferredInputRef.current = null
    window.setTimeout(() => {
      if (pref === 'voice' && voiceBtnRef.current) voiceBtnRef.current.focus()
      else messageInputRef.current?.focus()
    }, 0)
  }, [])

  useEffect(() => {
    if (conversationId && !submission) focusPreferredInput()
  }, [conversationId, submission, focusPreferredInput])

  const loadCategories = useCallback(async (signal?: AbortSignal) => {
    if (!accessToken) return
    setCategoriesError(false)
    const res = await callApi({
      route: 'categories',
      token: accessToken,
      input: { limit: 100 },
      ...(signal ? { signal } : {}),
    })
    if (signal?.aborted) return
    if (res.ok) {
      setCategories(res.data.data)
    } else {
      setCategoriesError(true)
    }
  }, [accessToken])

  useEffect(() => {
    const controller = new AbortController()
    void loadCategories(controller.signal)
    return () => controller.abort()
  }, [loadCategories])

  useEffect(() => {
    return () => {
      cancelledRef.current = true
      recognitionRef.current?.abort()
      recognitionRef.current = null
      reloadAbortRef.current?.abort()
      reloadAbortRef.current = null
    }
  }, [])

  function stopVoice(cancel: boolean) {
    cancelledRef.current = cancel
    const active = recognitionRef.current
    recognitionRef.current = null
    if (active) {
      if (cancel) active.abort()
      else active.stop()
    }
    if (cancel) {
      setSpeechState('idle')
      setSpeechError(null)
    }
  }

  function startVoice() {
    const Ctor = getSpeechRecognitionCtor()
    if (!Ctor) {
      setSpeechState('error')
      setSpeechError('unsupported')
      return
    }
    stopVoice(true)
    cancelledRef.current = false
    setSpeechError(null)
    const recognition = new Ctor()
    const lng = language.safeParse(i18n.language).data ?? 'en'
    recognition.lang = speechLocaleMap[lng]
    recognition.continuous = false
    recognition.interimResults = false
    let capturedFinal = false

    recognition.onresult = event => {
      if (cancelledRef.current) return
      const chunks: string[] = []
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i]
        if (result?.isFinal && result[0]?.transcript) {
          chunks.push(result[0].transcript.trim())
        }
      }
      const transcript = chunks.filter(Boolean).join(' ').trim()
      if (transcript) {
        capturedFinal = true
        setMessageText(prev => (prev.trim() ? `${prev.trim()} ${transcript}` : transcript))
        setMessageSource('transcript')
        setSpeechState('ready')
      }
    }

    recognition.onerror = event => {
      if (cancelledRef.current) return
      setSpeechError(mapSpeechError(event.error))
      setSpeechState('error')
      recognitionRef.current = null
    }

    recognition.onend = () => {
      recognitionRef.current = null
      if (cancelledRef.current) return
      setSpeechState(prev => {
        if (prev === 'error') return 'error'
        return capturedFinal ? 'ready' : 'idle'
      })
    }

    recognitionRef.current = recognition
    try {
      recognition.start()
      setSpeechState('recording')
    } catch {
      recognitionRef.current = null
      setSpeechError('failed')
      setSpeechState('error')
    }
  }

  const handleAuthFailure = useCallback((code: string) => {
    if (code === 'UNAUTHENTICATED') {
      clearAuth(true)
      navigate('/sign-in', true)
      return true
    }
    return false
  }, [clearAuth, navigate])

  const reloadConversation = useCallback(async (id: string, preserveLocalDraft = false): Promise<boolean> => {
    if (!accessToken) return false
    reloadAbortRef.current?.abort()
    const controller = new AbortController()
    reloadAbortRef.current = controller
    const res = await callApi({
      route: 'conversation',
      params: { id },
      token: accessToken,
      signal: controller.signal,
    })
    if (controller.signal.aborted) return false
    if (!res.ok) {
      handleAuthFailure(res.code)
      return false
    }
    const state = res.data.data
    setTurns(
      state.messages.map(m => ({
        id: m.messageId,
        sender: m.role,
        ...(m.role === 'citizen' ? { source: m.source === 'transcript' ? 'transcript' : 'text' } : {}),
        text: m.content,
      })),
    )
    setDraftVersion(state.draftVersion)
    setSavedDraft(state.draft)
    if (!preserveLocalDraft) setDraft(state.draft)
    setMissingFields(state.missingFields)
    if (!pendingOffline) {
      setConfirmKey(crypto.randomUUID())
    }
    setReloadRetry(null)
    if (state.status === 'CONFIRMED' && state.submission) {
      writeStoredPendingIntake(null)
      setPendingOffline(false)
      setSubmission(state.submission)
    }
    return true
  }, [accessToken, handleAuthFailure, pendingOffline])

  useEffect(() => {
    if (!shouldRestoreFromUrlRef.current || !conversationId || !accessToken || submission) return
    shouldRestoreFromUrlRef.current = false
    void reloadConversation(conversationId).then(ok => {
      if (!ok && !reloadAbortRef.current?.signal.aborted) {
        setReloadRetry({ preserveLocalDraft: false, reason: 'restore' })
        setError({ message: t('errGeneric') })
      }
    })
  }, [conversationId, accessToken, submission, reloadConversation, t])

  async function startConversation() {
    if (!accessToken || starting) return
    setStarting(true)
    setError(null)
    setInfoNotice(null)
    const lng = language.safeParse(i18n.language).data ?? 'en'
    const res = await callApi({
      route: 'conversations',
      token: accessToken,
      input: { language: lng, idempotencyKey: crypto.randomUUID() },
    })
    setStarting(false)
    if (!res.ok) {
      if (handleAuthFailure(res.code)) return
      setError({ message: t(errorKeyForCode(res.code)), requestId: res.requestId })
      return
    }
    const newId = res.data.data.conversationId
    shouldRestoreFromUrlRef.current = false
    setConversationId(newId)
    writeStoredPendingIntake({ conversationId: newId, confirmKey, pendingOffline: false })
    window.history.replaceState(null, '', `/citizen/new?conversation=${encodeURIComponent(newId)}`)
  }

  const handleConflict = useCallback(async (convId: string, requestId: string | undefined, preserveLocalDraft: boolean) => {
    const reloaded = await reloadConversation(convId, preserveLocalDraft)
    if (reloaded) {
      const msg = preserveLocalDraft ? t('errConflict') : t('errConflictReloaded')
      setReloadRetry(null)
      setInfoNotice(msg)
      setError({ message: msg, requestId })
    } else {
      setReloadRetry({ preserveLocalDraft, reason: 'conflict' })
      setError({ message: t('errConflictReloadFailed'), requestId })
    }
  }, [reloadConversation, t])

  async function sendMessage(e: FormEvent) {
    e.preventDefault()
    if (!accessToken || !conversationId || sending) return
    const trimmed = messageText.trim()
    const parsed = routes.messages.input.safeParse({
      text: trimmed,
      source: messageSource,
      expectedVersion: draftVersion,
      idempotencyKey: crypto.randomUUID(),
    })
    if (!parsed.success) {
      setError({ message: t('errValidation') })
      messageInputRef.current?.focus()
      return
    }
    setSending(true)
    setError(null)
    setInfoNotice(null)
    const res = await callApi({
      route: 'messages',
      params: { id: conversationId },
      token: accessToken,
      input: parsed.data,
    })
    setSending(false)
    if (!res.ok) {
      if (handleAuthFailure(res.code)) return
      if (res.code === 'CONFLICT') {
        await handleConflict(conversationId, res.requestId, isDraftDirty)
        return
      }
      setError({ message: t(errorKeyForCode(res.code)), requestId: res.requestId })
      return
    }
    const reply = res.data.data
    setTurns(prev => [
      ...prev,
      { id: crypto.randomUUID(), sender: 'citizen', source: messageSource, text: trimmed },
      { id: crypto.randomUUID(), sender: 'assistant', text: reply.reply },
    ])
    setMessageText('')
    setMessageSource('text')
    setSpeechState('idle')
    setSpeechError(null)
    setDraft(reply.draft)
    setSavedDraft(reply.draft)
    setDraftVersion(reply.draftVersion)
    setMissingFields(reply.missingFields)
    setConfirmKey(crypto.randomUUID())
  }

  async function saveDraftChanges(e: FormEvent) {
    e.preventDefault()
    if (!accessToken || !conversationId || savingDraft) return
    const normalized = normalizeDraft(draft)
    const parsed = routes.editDraft.input.safeParse({
      draft: normalized,
      expectedVersion: draftVersion,
      idempotencyKey: crypto.randomUUID(),
    })
    if (!parsed.success) {
      setError({ message: t('errValidation') })
      return
    }
    setSavingDraft(true)
    setError(null)
    setInfoNotice(null)
    const res = await callApi({
      route: 'editDraft',
      params: { id: conversationId },
      token: accessToken,
      input: parsed.data,
    })
    setSavingDraft(false)
    if (!res.ok) {
      if (handleAuthFailure(res.code)) return
      if (res.code === 'CONFLICT') {
        await handleConflict(conversationId, res.requestId, true)
        return
      }
      setError({ message: t(errorKeyForCode(res.code)), requestId: res.requestId })
      return
    }
    const reply = res.data.data
    setDraft(reply.draft)
    setSavedDraft(reply.draft)
    setDraftVersion(reply.draftVersion)
    setMissingFields(reply.missingFields)
    setConfirmKey(crypto.randomUUID())
  }

  const executeConfirm = useCallback(async () => {
    if (!accessToken || !conversationId || confirming || savingDraft) return
    if (isDraftDirty) {
      setError({ message: t('saveDraftFirst') })
      return
    }
    const parsed = routes.confirm.input.safeParse({
      draftVersion,
      idempotencyKey: confirmKey,
    })
    if (!parsed.success) {
      setError({ message: t('errValidation') })
      return
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setPendingOffline(true)
      writeStoredPendingIntake({ conversationId, confirmKey, pendingOffline: true })
      setInfoNotice(t('offlinePendingNotice'))
      setError(null)
      return
    }
    setConfirming(true)
    setError(null)
    setInfoNotice(null)
    const res = await callApi({
      route: 'confirm',
      params: { id: conversationId },
      token: accessToken,
      input: parsed.data,
    })
    setConfirming(false)
    if (!res.ok) {
      if (handleAuthFailure(res.code)) return
      if (res.code === 'DEPENDENCY_UNAVAILABLE' || res.code === 'NETWORK') {
        setPendingOffline(true)
        writeStoredPendingIntake({ conversationId, confirmKey, pendingOffline: true })
        setInfoNotice(t('offlinePendingNotice'))
        return
      }
      if (res.code === 'CONFLICT') {
        await handleConflict(conversationId, res.requestId, false)
        return
      }
      setError({ message: t(errorKeyForCode(res.code)), requestId: res.requestId })
      return
    }
    writeStoredPendingIntake(null)
    setPendingOffline(false)
    setSubmission(res.data.data)
  }, [accessToken, conversationId, confirming, savingDraft, isDraftDirty, draftVersion, confirmKey, t, handleAuthFailure, handleConflict])

  const retryPendingConfirmation = useCallback(async () => {
    if (!accessToken || !conversationId || retryingOffline || confirming) return
    setRetryingOffline(true)
    setError(null)
    setInfoNotice(t('reconcilingNotice'))
    // Reconcile lost response before retrying confirm with the same idempotencyKey
    const stateRes = await callApi({
      route: 'conversation',
      params: { id: conversationId },
      token: accessToken,
    })
    if (stateRes.ok && stateRes.data.data.status === 'CONFIRMED' && stateRes.data.data.submission) {
      setRetryingOffline(false)
      writeStoredPendingIntake(null)
      setPendingOffline(false)
      setInfoNotice(null)
      setSubmission(stateRes.data.data.submission)
      return
    }
    setRetryingOffline(false)
    await executeConfirm()
  }, [accessToken, conversationId, retryingOffline, confirming, t, executeConfirm])

  useEffect(() => {
    if (!pendingOffline || !conversationId || submission) return
    const onOnline = () => {
      void retryPendingConfirmation()
    }
    window.addEventListener('online', onOnline)
    return () => window.removeEventListener('online', onOnline)
  }, [pendingOffline, conversationId, submission, retryPendingConfirmation])

  useEffect(() => {
    if (!accessToken || !draft.categoryId) {
      setDynamicQuestions([])
      return
    }
    const controller = new AbortController()
    void fetch('/api/v1/policy-live/evaluate', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${accessToken}`,
      },
      signal: controller.signal,
      body: JSON.stringify({
        categoryId: draft.categoryId,
        taluka: draft.location?.trim() || null,
        submittedOn: new Date().toISOString().slice(0, 10),
      }),
    })
      .then(async res => {
        if (!res.ok || controller.signal.aborted) return
        const payload = (await res.json()) as {
          data?: { found?: boolean; fields?: Array<{ fieldId: string; prompt: string }> }
        }
        if (controller.signal.aborted || !payload.data?.found) return
        setDynamicQuestions(
          (payload.data.fields ?? []).map(f => ({ fieldId: f.fieldId, prompt: f.prompt })),
        )
      })
      .catch(() => {})
    return () => controller.abort()
  }, [accessToken, draft.categoryId, draft.location])

  async function confirmSubmission() {
    await executeConfirm()
  }

  if (submission) {
    return (
      <div className="intake-page">
        <IntakeStepper step={3} />
        <section className="intake-receipt" aria-labelledby="receipt-title">
          <div className="receipt-status">
            <CheckCircle2 size={20} aria-hidden />
            <span>{t('status_SUBMITTED')}</span>
          </div>
          <h1 id="receipt-title">{t('receiptTitle')}</h1>
          <p>{t('receiptBody')}</p>
          <dl className="receipt-meta">
            <div>
              <dt>{t('receiptReference')}</dt>
              <dd>{submission.reference}</dd>
            </div>
          </dl>
          <div className="receipt-actions">
            <AppLink
              to={`/citizen/grievances/${submission.grievanceId}`}
              navigate={navigate}
              className="btn-link"
            >
              {t('trackCaseCta')}
            </AppLink>
            <AppLink to="/citizen/grievances" navigate={navigate} className="btn-link secondary">
              {t('viewMyCases')}
            </AppLink>
            <ActionButton
              variant="secondary"
              onClick={() => {
                stopVoice(true)
                setSubmission(null)
                setConversationId(null)
                setTurns([])
                setMessageText('')
                setMessageSource('text')
                setDraftVersion(1)
                setDraft({ ...EMPTY_DRAFT })
                setSavedDraft({ ...EMPTY_DRAFT })
                setMissingFields(['description', 'location', 'urgency'])
                setConfirmKey(crypto.randomUUID())
                setError(null)
                setInfoNotice(null)
                window.history.replaceState(null, '', '/citizen/new')
              }}
            >
              {t('submitAnother')}
            </ActionButton>
          </div>
        </section>
      </div>
    )
  }

  return (
    <div className="intake-page">
      <div className="view-header">
        <div>
          <h1>{t('newTitle')}</h1>
          <p className="demo-banner">{t('newSubtitle')}</p>
        </div>
        {conversationId && (
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <StatusLabel
              tone={retryingOffline ? 'action' : pendingOffline ? 'warn' : 'neutral'}
              label={
                retryingOffline
                  ? t('submissionStateRetrying')
                  : pendingOffline
                    ? t('submissionStatePending')
                    : t('submissionStateSaved')
              }
            />
            {pendingOffline && (
              <ActionButton
                type="button"
                variant="secondary"
                disabled={retryingOffline || confirming}
                onClick={() => void retryPendingConfirmation()}
              >
                {retryingOffline ? t('submissionStateRetrying') : t('retrySubmissionBtn')}
              </ActionButton>
            )}
          </div>
        )}
      </div>

      <IntakeStepper step={currentStep} />

      {infoNotice && !error && <StatePanel tone="info" message={infoNotice} />}
      {error && (
        <StatePanel
          tone="error"
          message={error.message}
          requestId={error.requestId}
          referenceLabel={t('reference')}
          action={
            reloadRetry && conversationId ? (
              <ActionButton
                variant="secondary"
                onClick={() => {
                  const { preserveLocalDraft: preserve, reason } = reloadRetry
                  void reloadConversation(conversationId, preserve).then(ok => {
                    if (ok) {
                      setError(null)
                      if (reason === 'conflict') {
                        setInfoNotice(preserve ? t('errConflict') : t('errConflictReloaded'))
                      }
                    }
                  })
                }}
              >
                {t('retry')}
              </ActionButton>
            ) : undefined
          }
        />
      )}
      {categoriesError && (
        <StatePanel
          tone="error"
          message={t('categoriesLoadError')}
          action={
            <ActionButton variant="secondary" onClick={() => void loadCategories()}>
              {t('retry')}
            </ActionButton>
          }
        />
      )}

      {!conversationId ? (
        <section className="intake-start">
          <p className="demo-banner">{t('privacy')}</p>
          <ActionButton onClick={() => void startConversation()} disabled={starting}>
            {starting ? t('startingIntake') : t('startIntake')}
          </ActionButton>
        </section>
      ) : (
        <div className="intake-grid">
          <section className="intake-panel" aria-labelledby="chat-heading">
            <h2 id="chat-heading">{t('conversationHeading')}</h2>
            {turns.length > 0 && (
              <ol className="chat-thread">
                {turns.map(turn => (
                  <li key={turn.id} className={`chat-turn ${turn.sender}`}>
                    {turn.sender === 'assistant' && (
                      <img src="/nivaran.webp" alt="" width="24" height="24" className="chat-avatar" />
                    )}
                    <div className="chat-bubble">
                      <p>{turn.text}</p>
                      {turn.sender === 'citizen' && turn.source === 'transcript' && (
                        <span className="chat-source-note">{t('voiceSourceBadge')}</span>
                      )}
                    </div>
                  </li>
                ))}
              </ol>
            )}
            <form onSubmit={sendMessage} noValidate>
              <div className="voice-box" data-recording={speechState === 'recording'} aria-labelledby="voice-heading">
                <div className="voice-header">
                  <h3 id="voice-heading">{t('voiceHeading')}</h3>
                  {messageSource === 'transcript' && (
                    <span className="version-tag">{t('voiceSourceBadge')}</span>
                  )}
                </div>
                <p className="voice-note">{t('voiceConsentNote')}</p>
                {speechState === 'recording' && (
                  <div className="waveform" aria-hidden="true">
                    <i /><i /><i /><i /><i /><i />
                  </div>
                )}
                {!speechSupported ? (
                  <p role="status" className="voice-feedback">{t('voiceUnsupported')}</p>
                ) : (
                  <div className="voice-controls">
                    {speechState !== 'recording' ? (
                      <button
                        ref={voiceBtnRef}
                        type="button"
                        className="secondary-btn"
                        onClick={startVoice}
                        disabled={sending}
                      >
                        <Mic size={16} aria-hidden />
                        {speechState === 'error' ? t('voiceRetry') : t('voiceStart')}
                      </button>
                    ) : (
                      <>
                        <ActionButton onClick={() => stopVoice(false)}>
                          <Square size={16} aria-hidden />
                          {t('voiceStop')}
                        </ActionButton>
                        <ActionButton variant="secondary" onClick={() => stopVoice(true)}>
                          <X size={16} aria-hidden />
                          {t('voiceCancel')}
                        </ActionButton>
                      </>
                    )}
                  </div>
                )}
                {speechState === 'recording' && (
                  <p role="status" className="voice-feedback recording">{t('voiceRecording')}</p>
                )}
                {speechState === 'ready' && (
                  <p role="status" className="voice-feedback">{t('voiceReadyEdit')}</p>
                )}
                {speechState === 'error' && speechError && (
                  <p role="alert" className="voice-feedback error">
                    {t(
                      speechError === 'denied'
                        ? 'voiceDenied'
                        : speechError === 'noSpeech'
                          ? 'voiceNoSpeech'
                          : speechError === 'unsupported'
                            ? 'voiceUnsupported'
                            : 'voiceFailed',
                    )}
                  </p>
                )}
              </div>

              <Field htmlFor="intake-message" label={t('messageLabel')}>
                <textarea
                  ref={messageInputRef}
                  id="intake-message"
                  rows={3}
                  placeholder={t('messagePlaceholder')}
                  value={messageText}
                  onChange={e => {
                    const next = e.target.value
                    setMessageText(next)
                    if (!next.trim()) setMessageSource('text')
                  }}
                />
              </Field>
              <div className="composer-actions">
                <ActionButton type="submit" disabled={sending || speechState === 'recording'}>
                  <Send size={15} aria-hidden />
                  <span>{sending ? t('sendingMessage') : t('sendMessage')}</span>
                </ActionButton>
                {savedDraft.description && (
                  <ActionButton
                    variant="secondary"
                    className="mobile-review-jump"
                    onClick={() => draftPanelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
                  >
                    <span>{t('reviewDraftJump')}</span>
                    <ArrowRight size={15} aria-hidden />
                  </ActionButton>
                )}
              </div>
            </form>

            {missingFields.length > 0 && (
              <div className="missing-box" role="status">
                <h3>{t('missingDetailsHeading')}</h3>
                <ul>
                  {missingFields.map(field => (
                    <li key={field}>{t(`field${field.charAt(0).toUpperCase()}${field.slice(1)}` as 'fieldDescription')}</li>
                  ))}
                </ul>
              </div>
            )}
            {dynamicQuestions.length > 0 && (
              <div className="missing-box" role="status" style={{ marginTop: 10 }}>
                <h3>{t('dynamicPolicyTitle')}</h3>
                <p className="field-hint" style={{ margin: '4px 0' }}>{t('dynamicPolicyFollowUps')}</p>
                <ul>
                  {dynamicQuestions.map(q => (
                    <li key={q.fieldId}>{q.prompt}</li>
                  ))}
                </ul>
              </div>
            )}
          </section>

          <section ref={draftPanelRef} className="intake-panel" aria-labelledby="draft-heading">
            <div className="draft-header">
              <h2 id="draft-heading">{t('draftHeading')}</h2>
              <span className="version-tag tabular">{t('draftVersionLabel')} · {draftVersion}</span>
            </div>

            <form onSubmit={saveDraftChanges} noValidate>
              <Field htmlFor="draft-description" label={t('fieldDescription')}>
                <textarea
                  id="draft-description"
                  rows={3}
                  value={draft.description ?? ''}
                  onChange={e => setDraft(prev => ({ ...prev, description: e.target.value || null }))}
                />
              </Field>
              <Field htmlFor="draft-location" label={t('fieldLocation')}>
                <input
                  id="draft-location"
                  type="text"
                  value={draft.location ?? ''}
                  onChange={e => setDraft(prev => ({ ...prev, location: e.target.value || null }))}
                />
              </Field>
              <Field htmlFor="draft-category" label={t('fieldCategory')}>
                <select
                  id="draft-category"
                  value={draft.categoryId ?? ''}
                  onChange={e => setDraft(prev => ({ ...prev, categoryId: e.target.value || null }))}
                >
                  <option value="">{t('selectCategory')}</option>
                  {categories.map(c => (
                    <option key={c.categoryId} value={c.categoryId}>
                      {c.category} — {c.subcategory}
                    </option>
                  ))}
                </select>
              </Field>
              <Field htmlFor="draft-urgency" label={t('fieldUrgency')}>
                <select
                  id="draft-urgency"
                  value={draft.urgency ?? ''}
                  onChange={e =>
                    setDraft(prev => ({
                      ...prev,
                      urgency: e.target.value ? priority.parse(e.target.value) : null,
                    }))
                  }
                >
                  <option value="">{t('selectUrgency')}</option>
                  {priority.options.map(p => (
                    <option key={p} value={p}>{t(`priority_${p}`)}</option>
                  ))}
                </select>
              </Field>
              <ActionButton type="submit" variant="secondary" disabled={savingDraft || confirming}>
                {savingDraft ? t('savingDraft') : t('saveDraft')}
              </ActionButton>
            </form>

            <div className={isDraftDirty ? 'confirm-box dirty' : 'confirm-box'}>
              <h3>{t('confirmHeading')}</h3>
              <p className="confirm-notice">{isDraftDirty ? t('saveDraftFirst') : t('confirmWarning')}</p>
              <ActionButton
                fullWidth
                onClick={() => void confirmSubmission()}
                disabled={confirming || savingDraft || isDraftDirty || !savedDraft.description}
              >
                {confirming ? t('confirmingSubmit') : t('confirmSubmit')}
              </ActionButton>
            </div>
          </section>
        </div>
      )}
    </div>
  )
}
