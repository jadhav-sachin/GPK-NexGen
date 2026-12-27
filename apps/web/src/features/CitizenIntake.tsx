import { useEffect, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { language, priority, routes, type RouteResponse } from '@nivaran/contracts'
import { callApi, errorKeyForCode } from '../lib/api'
import { useAuth } from '../lib/auth'
import { AppLink } from '../lib/router'

type DraftReply = RouteResponse<'messages'>['data']
type Draft = DraftReply['draft']
type Category = RouteResponse<'categories'>['data'][number]
type Submission = RouteResponse<'confirm'>['data']

type ChatTurn = {
  id: string
  sender: 'citizen' | 'assistant'
  text: string
}

export function CitizenIntakeView({ navigate }: { navigate: (to: string, replace?: boolean) => void }) {
  const { t, i18n } = useTranslation()
  const { accessToken, clearAuth } = useAuth()

  const [conversationId, setConversationId] = useState<string | null>(null)
  const [starting, setStarting] = useState(false)
  const [turns, setTurns] = useState<ChatTurn[]>([])
  const [messageText, setMessageText] = useState('')
  const [sending, setSending] = useState(false)

  const [draftVersion, setDraftVersion] = useState<number>(1)
  const [draft, setDraft] = useState<Draft>({
    description: null,
    categoryId: null,
    location: null,
    urgency: null,
  })
  const [missingFields, setMissingFields] = useState<Array<keyof Draft>>([
    'description',
    'location',
    'urgency',
  ])
  const [categories, setCategories] = useState<Category[]>([])
  const [savingDraft, setSavingDraft] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [confirmKey, setConfirmKey] = useState<string>(() => crypto.randomUUID())
  const [submission, setSubmission] = useState<Submission | null>(null)
  const [error, setError] = useState<{ message: string; requestId?: string | undefined } | null>(null)

  useEffect(() => {
    if (!accessToken) return
    const controller = new AbortController()
    void callApi({
      route: 'categories',
      token: accessToken,
      input: { limit: 100 },
      signal: controller.signal,
    }).then(res => {
      if (!controller.signal.aborted && res.ok) {
        setCategories(res.data.data)
      }
    })
    return () => controller.abort()
  }, [accessToken])

  function handleAuthFailure(code: string) {
    if (code === 'UNAUTHENTICATED') {
      clearAuth(true)
      navigate('/sign-in', true)
      return true
    }
    return false
  }

  async function startConversation() {
    if (!accessToken || starting) return
    setStarting(true)
    setError(null)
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
    setConversationId(res.data.data.conversationId)
  }

  async function sendMessage(e: FormEvent) {
    e.preventDefault()
    if (!accessToken || !conversationId || sending) return
    const trimmed = messageText.trim()
    const parsed = routes.messages.input.safeParse({
      text: trimmed,
      source: 'text',
      expectedVersion: draftVersion,
      idempotencyKey: crypto.randomUUID(),
    })
    if (!parsed.success) {
      setError({ message: t('errValidation') })
      return
    }
    setSending(true)
    setError(null)
    const res = await callApi({
      route: 'messages',
      params: { id: conversationId },
      token: accessToken,
      input: parsed.data,
    })
    setSending(false)
    if (!res.ok) {
      if (handleAuthFailure(res.code)) return
      setError({ message: t(errorKeyForCode(res.code)), requestId: res.requestId })
      return
    }
    const reply = res.data.data
    setTurns(prev => [
      ...prev,
      { id: crypto.randomUUID(), sender: 'citizen', text: trimmed },
      { id: crypto.randomUUID(), sender: 'assistant', text: reply.reply },
    ])
    setMessageText('')
    setDraft(reply.draft)
    setDraftVersion(reply.draftVersion)
    setMissingFields(reply.missingFields)
    setConfirmKey(crypto.randomUUID())
  }

  async function saveDraftChanges(e: FormEvent) {
    e.preventDefault()
    if (!accessToken || !conversationId || savingDraft) return
    const normalized: Draft = {
      description: draft.description?.trim() ? draft.description.trim() : null,
      categoryId: draft.categoryId || null,
      location: draft.location?.trim() ? draft.location.trim() : null,
      urgency: draft.urgency || null,
    }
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
    const res = await callApi({
      route: 'editDraft',
      params: { id: conversationId },
      token: accessToken,
      input: parsed.data,
    })
    setSavingDraft(false)
    if (!res.ok) {
      if (handleAuthFailure(res.code)) return
      setError({ message: t(errorKeyForCode(res.code)), requestId: res.requestId })
      return
    }
    const reply = res.data.data
    setDraft(reply.draft)
    setDraftVersion(reply.draftVersion)
    setMissingFields(reply.missingFields)
    setConfirmKey(crypto.randomUUID())
  }

  async function confirmSubmission() {
    if (!accessToken || !conversationId || confirming) return
    const parsed = routes.confirm.input.safeParse({
      draftVersion,
      idempotencyKey: confirmKey,
    })
    if (!parsed.success) {
      setError({ message: t('errValidation') })
      return
    }
    setConfirming(true)
    setError(null)
    const res = await callApi({
      route: 'confirm',
      params: { id: conversationId },
      token: accessToken,
      input: parsed.data,
    })
    setConfirming(false)
    if (!res.ok) {
      if (handleAuthFailure(res.code)) return
      setError({ message: t(errorKeyForCode(res.code)), requestId: res.requestId })
      return
    }
    setSubmission(res.data.data)
  }

  if (submission) {
    return (
      <section className="intake-receipt" aria-labelledby="receipt-title">
        <h1 id="receipt-title">{t('receiptTitle')}</h1>
        <p>{t('receiptBody')}</p>
        <dl className="receipt-meta">
          <div>
            <dt>{t('receiptReference')}</dt>
            <dd>{submission.reference}</dd>
          </div>
          <div>
            <dt>{t('receiptRunId')}</dt>
            <dd>{submission.runId}</dd>
          </div>
        </dl>
        <div className="receipt-actions">
          <AppLink to="/citizen/grievances" navigate={navigate} className="btn-link">
            {t('viewMyCases')}
          </AppLink>
          <button
            type="button"
            className="secondary-btn"
            onClick={() => {
              setSubmission(null)
              setConversationId(null)
              setTurns([])
              setDraftVersion(1)
              setDraft({ description: null, categoryId: null, location: null, urgency: null })
              setMissingFields(['description', 'location', 'urgency'])
              setConfirmKey(crypto.randomUUID())
            }}
          >
            {t('submitAnother')}
          </button>
        </div>
      </section>
    )
  }

  return (
    <div className="intake-page">
      <div className="view-header">
        <div>
          <h1>{t('newTitle')}</h1>
          <p>{t('newSubtitle')}</p>
        </div>
      </div>

      {error && (
        <div role="alert" className="form-alert">
          <p>{error.message}</p>
          {error.requestId && <small>{t('reference')} · {error.requestId}</small>}
        </div>
      )}

      {!conversationId ? (
        <section className="intake-start">
          <p className="demo-banner">{t('privacy')}</p>
          <button type="button" onClick={() => void startConversation()} disabled={starting}>
            {starting ? t('startingIntake') : t('startIntake')}
          </button>
        </section>
      ) : (
        <div className="intake-grid">
          <section className="intake-panel" aria-labelledby="chat-heading">
            <h2 id="chat-heading">{t('conversationHeading')}</h2>
            {turns.length > 0 && (
              <ol className="chat-thread">
                {turns.map(turn => (
                  <li key={turn.id} className={`chat-turn ${turn.sender}`}>
                    <p>{turn.text}</p>
                  </li>
                ))}
              </ol>
            )}
            <form onSubmit={sendMessage} noValidate>
              <div className="field">
                <label htmlFor="intake-message">{t('messageLabel')}</label>
                <textarea
                  id="intake-message"
                  rows={3}
                  placeholder={t('messagePlaceholder')}
                  value={messageText}
                  onChange={e => setMessageText(e.target.value)}
                />
              </div>
              <button type="submit" disabled={sending}>
                {sending ? t('sendingMessage') : t('sendMessage')}
              </button>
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
          </section>

          <section className="intake-panel" aria-labelledby="draft-heading">
            <div className="draft-header">
              <h2 id="draft-heading">{t('draftHeading')}</h2>
              <span className="version-tag">{t('draftVersionLabel')} · {draftVersion}</span>
            </div>

            <form onSubmit={saveDraftChanges} noValidate>
              <div className="field">
                <label htmlFor="draft-description">{t('fieldDescription')}</label>
                <textarea
                  id="draft-description"
                  rows={3}
                  value={draft.description ?? ''}
                  onChange={e => setDraft(prev => ({ ...prev, description: e.target.value || null }))}
                />
              </div>
              <div className="field">
                <label htmlFor="draft-location">{t('fieldLocation')}</label>
                <input
                  id="draft-location"
                  type="text"
                  value={draft.location ?? ''}
                  onChange={e => setDraft(prev => ({ ...prev, location: e.target.value || null }))}
                />
              </div>
              <div className="field">
                <label htmlFor="draft-category">{t('fieldCategory')}</label>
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
              </div>
              <div className="field">
                <label htmlFor="draft-urgency">{t('fieldUrgency')}</label>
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
              </div>
              <button type="submit" className="secondary-btn" disabled={savingDraft || confirming}>
                {savingDraft ? t('savingDraft') : t('saveDraft')}
              </button>
            </form>

            <div className="confirm-box">
              <h3>{t('confirmHeading')}</h3>
              <p>{t('confirmWarning')}</p>
              <button
                type="button"
                onClick={() => void confirmSubmission()}
                disabled={confirming || savingDraft || !draft.description}
              >
                {confirming ? t('confirmingSubmit') : t('confirmSubmit')}
              </button>
            </div>
          </section>
        </div>
      )}
    </div>
  )
}
