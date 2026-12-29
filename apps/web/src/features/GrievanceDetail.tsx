import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronDown,
  CircleAlert,
  Clock,
  Copy,
  Info,
} from 'lucide-react'
import { id as idSchema, priority as priorityEnum, status as statusEnum, type Grievance, type RouteResponse } from '@nivaran/contracts'
import { ActionButton } from '../components/ActionButton'
import { LoadingState } from '../components/LoadingState'
import { StatePanel } from '../components/StatePanel'
import { StatusLabel, toneForGrievanceStatus } from '../components/StatusLabel'
import { callApi, errorKeyForCode } from '../lib/api'
import { useAuth } from '../lib/auth'
import type { LocaleKey } from '../lib/locale'
import { AppLink, useLocationSearch } from '../lib/router'

function officerQueueBackPath(locationSearch: string): string {
  const input = new URLSearchParams(locationSearch)
  const out = new URLSearchParams()
  const statusParam = input.get('status')
  if (statusParam && statusEnum.safeParse(statusParam).success) out.set('status', statusParam)
  const priorityParam = input.get('priority')
  if (priorityParam && priorityEnum.safeParse(priorityParam).success) out.set('priority', priorityParam)
  const searchParam = input.get('search')?.trim().slice(0, 120)
  if (searchParam) out.set('search', searchParam)
  const qs = out.toString()
  return qs ? `/officer?${qs}` : '/officer'
}

type DetailData = RouteResponse<'grievance'>['data']
type TimelineEvent = RouteResponse<'timeline'>['data'][number]

function nextKeyForStatus(status: Grievance['status']): LocaleKey {
  switch (status) {
    case 'SUBMITTED': return 'nextSubmitted'
    case 'ASSESSING': return 'nextAssessing'
    case 'HUMAN_REVIEW': return 'nextHumanReview'
    case 'ASSIGNED': return 'nextAssigned'
    case 'IN_PROGRESS': return 'nextInProgress'
    case 'RESOLVED': return 'nextResolved'
    case 'CLOSED': return 'nextClosed'
    case 'REOPENED': return 'nextReopened'
  }
}

type StageItem = {
  readonly key: LocaleKey
  readonly state: 'completed' | 'current' | 'upcoming' | 'paused' | 'reopened'
}

function progressStages(status: Grievance['status']): StageItem[] {
  const rank: Record<Grievance['status'], number> = {
    SUBMITTED: 0,
    ASSESSING: 0,
    HUMAN_REVIEW: 1,
    ASSIGNED: 1,
    IN_PROGRESS: 2,
    RESOLVED: 3,
    CLOSED: 4,
    REOPENED: 1,
  }
  const activeIdx = rank[status]
  const labels: readonly LocaleKey[] = [
    'stageSubmitted',
    'stageAssigned',
    'stageInProgress',
    'stageResolved',
    'stageClosed',
  ]
  return labels.map((key, idx) => {
    if (status === 'HUMAN_REVIEW' && idx === 1) return { key: 'stageHumanReview', state: 'paused' }
    if (status === 'REOPENED' && idx === 1) return { key: 'stageReopened', state: 'reopened' }
    if (idx < activeIdx || (status === 'CLOSED' && idx === 4)) return { key, state: 'completed' }
    if (idx === activeIdx) return { key, state: 'current' }
    return { key, state: 'upcoming' }
  })
}

export function GrievanceDetailView({
  grievanceId,
  role,
  navigate,
}: {
  grievanceId: string
  role: 'citizen' | 'officer'
  navigate: (to: string, replace?: boolean) => void
}) {
  const { t, i18n } = useTranslation()
  const { accessToken, clearAuth } = useAuth()
  const locationSearch = useLocationSearch()
  const [detail, setDetail] = useState<DetailData | null>(null)
  const [events, setEvents] = useState<TimelineEvent[]>([])
  const [nextCursor, setNextCursor] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadingEvents, setLoadingEvents] = useState(false)
  const [loadingMoreEvents, setLoadingMoreEvents] = useState(false)
  const [error, setError] = useState<{ key: LocaleKey; requestId?: string | undefined } | null>(null)
  const [timelineError, setTimelineError] = useState<{ key: LocaleKey; requestId?: string | undefined } | null>(null)
  const [departments, setDepartments] = useState<Map<string, string>>(() => new Map())
  const [categories, setCategories] = useState<Map<string, string>>(() => new Map())
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle')

  const detailAbort = useRef<AbortController | null>(null)
  const timelineAbort = useRef<AbortController | null>(null)
  const backPath = role === 'officer' ? officerQueueBackPath(locationSearch) : '/citizen/grievances'
  const backLabel = role === 'officer' ? t('backToQueue') : t('backToMyCases')
  const validId = idSchema.safeParse(grievanceId).success

  const dateTimeFormatter = useMemo(
    () => new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium', timeStyle: 'short' }),
    [i18n.language],
  )

  useEffect(() => {
    setDepartments(new Map())
    setCategories(new Map())
    if (!accessToken) return
    const controller = new AbortController()
    void callApi({
      route: 'departments',
      token: accessToken,
      input: { limit: 100 },
      signal: controller.signal,
    }).then(res => {
      if (controller.signal.aborted || !res.ok) return
      const map = new Map<string, string>()
      for (const d of res.data.data) map.set(d.departmentId, d.departmentName)
      setDepartments(map)
    })
    void callApi({
      route: 'categories',
      token: accessToken,
      input: { limit: 100 },
      signal: controller.signal,
    }).then(res => {
      if (controller.signal.aborted || !res.ok) return
      const map = new Map<string, string>()
      for (const c of res.data.data) map.set(c.categoryId, `${c.category} · ${c.subcategory}`)
      setCategories(map)
    })
    return () => controller.abort()
  }, [accessToken])

  const loadTimeline = useCallback(async (cursor?: string) => {
    if (!accessToken || !validId) return
    const isAppend = Boolean(cursor)
    if (!isAppend) timelineAbort.current?.abort()
    const controller = new AbortController()
    timelineAbort.current = controller
    if (isAppend) setLoadingMoreEvents(true)
    else setLoadingEvents(true)
    setTimelineError(null)

    const res = await callApi({
      route: 'timeline',
      params: { id: grievanceId },
      input: { limit: 20, ...(cursor ? { cursor } : {}) },
      token: accessToken,
      signal: controller.signal,
    })
    if (controller.signal.aborted) return
    if (isAppend) setLoadingMoreEvents(false)
    else setLoadingEvents(false)

    if (!res.ok) {
      if (res.code === 'UNAUTHENTICATED') {
        clearAuth(true)
        navigate(`/sign-in?returnTo=${encodeURIComponent(window.location.pathname)}`, true)
        return
      }
      setTimelineError({ key: errorKeyForCode(res.code), requestId: res.requestId })
      return
    }

    setEvents(prev => {
      if (!isAppend) return res.data.data
      const seen = new Set(prev.map(ev => ev.eventId))
      return [...prev, ...res.data.data.filter(ev => !seen.has(ev.eventId))]
    })
    setNextCursor(res.data.meta.nextCursor)
  }, [accessToken, validId, grievanceId, clearAuth, navigate])

  const loadDetail = useCallback(async () => {
    if (!accessToken || !validId) {
      setLoading(false)
      return
    }
    detailAbort.current?.abort()
    const controller = new AbortController()
    detailAbort.current = controller
    setLoading(true)
    setError(null)

    const res = await callApi({
      route: 'grievance',
      params: { id: grievanceId },
      token: accessToken,
      signal: controller.signal,
    })
    if (controller.signal.aborted) return
    setLoading(false)

    if (!res.ok) {
      if (res.code === 'UNAUTHENTICATED') {
        clearAuth(true)
        navigate(`/sign-in?returnTo=${encodeURIComponent(window.location.pathname)}`, true)
        return
      }
      setDetail(null)
      setError({ key: errorKeyForCode(res.code), requestId: res.requestId })
      return
    }

    setDetail(res.data.data)
    void loadTimeline()
  }, [accessToken, validId, grievanceId, clearAuth, navigate, loadTimeline])

  useEffect(() => {
    setEvents([])
    setNextCursor(null)
    setCopyState('idle')
    void loadDetail()
    return () => {
      detailAbort.current?.abort()
      timelineAbort.current?.abort()
    }
  }, [loadDetail])

  async function handleCopyReference(reference: string) {
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard unavailable')
      await navigator.clipboard.writeText(reference)
      setCopyState('copied')
    } catch {
      setCopyState('failed')
    }
  }

  const backLink = (
    <AppLink to={backPath} navigate={navigate} className="detail-back-link">
      <ArrowLeft size={16} aria-hidden />
      <span>{backLabel}</span>
    </AppLink>
  )

  if (!validId) {
    return (
      <div className="detail-page">
        {backLink}
        <StatePanel
          tone="error"
          message={t('invalidCaseId')}
          action={
            <AppLink to={backPath} navigate={navigate} className="btn-link">
              {backLabel}
            </AppLink>
          }
        />
      </div>
    )
  }

  if (loading) {
    return (
      <div className="detail-page">
        {backLink}
        <LoadingState label={t('loadingDetail')} rows={3} />
      </div>
    )
  }

  if (error || !detail) {
    return (
      <div className="detail-page">
        {backLink}
        <StatePanel
          tone="error"
          message={t(error?.key ?? 'errNotFound')}
          requestId={error?.requestId}
          referenceLabel={t('reference')}
          action={
            error?.key === 'errForbidden' || error?.key === 'errNotFound' ? (
              <AppLink to={backPath} navigate={navigate} className="btn-link">
                {backLabel}
              </AppLink>
            ) : (
              <ActionButton onClick={() => void loadDetail()}>{t('retry')}</ActionButton>
            )
          }
        />
      </div>
    )
  }

  const deptLabel = detail.departmentId
    ? (departments.get(detail.departmentId) ?? t('departmentPending'))
    : t('unassignedLabel')
  const categoryLabel = detail.categoryId
    ? (categories.get(detail.categoryId) ?? t('categoryUnknown'))
    : t('categoryUnknown')
  const stages = progressStages(detail.status)

  return (
    <div className="detail-page">
      {backLink}

      <header className="detail-header">
        <div className="detail-title-row">
          <h1>{detail.summary ?? detail.description.slice(0, 100)}</h1>
          <StatusLabel label={t(`status_${detail.status}`)} tone={toneForGrievanceStatus(detail.status)} />
        </div>
        <div className="detail-ref-row">
          <span className="case-ref tabular">{detail.reference}</span>
          <span className="detail-priority-chip">{t(`priority_${detail.priority}`)}</span>
          <ActionButton
            variant="secondary"
            onClick={() => void handleCopyReference(detail.reference)}
          >
            {copyState === 'copied' ? <Check size={15} aria-hidden /> : <Copy size={15} aria-hidden />}
            <span>{t('copyReference')}</span>
          </ActionButton>
          {copyState !== 'idle' && (
            <span className="detail-copy-status" data-state={copyState} role="status">
              {copyState === 'copied' ? t('referenceCopied') : t('copyFailed')}
            </span>
          )}
        </div>
      </header>

      {role === 'officer' && (
        <div className="detail-readonly-banner" role="note">
          <Info size={16} aria-hidden />
          <span>{t('readOnlyOfficerNotice')}</span>
        </div>
      )}

      <div className="detail-grid">
        <div className="detail-primary">
          <section className="detail-card" aria-labelledby="detail-status-heading">
            <span className="detail-kicker">{t('currentStatusLabel')}</span>
            <h2 id="detail-status-heading">{t(`status_${detail.status}`)}</h2>

            <dl className="detail-meta-grid">
              <div>
                <dt>{t('departmentLabel')}</dt>
                <dd>{deptLabel}</dd>
              </div>
              <div>
                <dt>{t('categoryLabel')}</dt>
                <dd>{categoryLabel}</dd>
              </div>
              <div>
                <dt>{t('locationLabel')}</dt>
                <dd>{detail.location ?? t('locationUnknown')}</dd>
              </div>
              <div>
                <dt>{t('submittedOn')}</dt>
                <dd className="tabular">{dateTimeFormatter.format(new Date(detail.submittedAt))}</dd>
              </div>
              <div>
                <dt>{t('deadlineLabel')}</dt>
                <dd className="tabular">
                  {detail.dueAt ? dateTimeFormatter.format(new Date(detail.dueAt)) : t('noDeadlineLabel')}
                </dd>
              </div>
              {role === 'officer' && detail.assignee && (
                <div>
                  <dt>{t('assigneeLabel')}</dt>
                  <dd>{detail.assignee}</dd>
                </div>
              )}
            </dl>

            <div className="detail-next-box">
              <Info size={16} aria-hidden />
              <div>
                <strong>{t('whatHappensNext')}</strong>
                <p>{t(nextKeyForStatus(detail.status))}</p>
                <p className="detail-sim-note">{t('demoActionNotice')}</p>
              </div>
            </div>

            {detail.routingReceipt && (
              <div className="detail-routing-box" aria-labelledby="routing-receipt-heading">
                <strong id="routing-receipt-heading">{t('routingReceiptTitle')}</strong>
                <dl className="detail-meta-grid">
                  <div>
                    <dt>{t('routingReceiptIdLabel')}</dt>
                    <dd className="tabular">{detail.routingReceipt.receiptId}</dd>
                  </div>
                  <div>
                    <dt>{t('routingReceiptOutcomeLabel')}</dt>
                    <dd>{detail.routingReceipt.outcome}</dd>
                  </div>
                  <div>
                    <dt>{t('routingReceiptAtLabel')}</dt>
                    <dd className="tabular">{dateTimeFormatter.format(new Date(detail.routingReceipt.at))}</dd>
                  </div>
                </dl>
                <p className="detail-sim-note">{t('routingReceiptNote')}</p>
              </div>
            )}
          </section>

          <section className="detail-card" aria-labelledby="progress-heading">
            <h2 id="progress-heading">{t('progressTitle')}</h2>
            <ol className="progress-steps">
              {stages.map((stage, index) => {
                const stateLabel =
                  stage.state === 'completed'
                    ? t('stageCompleted')
                    : stage.state === 'current'
                      ? t('stageCurrent')
                      : stage.state === 'paused'
                        ? t('stageReviewPaused')
                        : stage.state === 'reopened'
                          ? t('stageReopened')
                          : t('stageUpcoming')
                return (
                  <li key={stage.key} className="progress-step" data-state={stage.state}>
                    <span className="progress-step-badge" aria-hidden>
                      {stage.state === 'completed' ? (
                        <CheckCircle2 size={16} />
                      ) : stage.state === 'paused' || stage.state === 'reopened' ? (
                        <CircleAlert size={16} />
                      ) : (
                        index + 1
                      )}
                    </span>
                    <span className="progress-step-title">{t(stage.key)}</span>
                    <span className="progress-step-state">{stateLabel}</span>
                  </li>
                )
              })}
            </ol>
          </section>

          {detail.resolutionVersion !== null && (
            <section className="detail-card" aria-labelledby="resolution-heading">
              <h2 id="resolution-heading">{t('resolutionTitle')}</h2>
              <dl className="detail-meta-grid">
                <div>
                  <dt>{t('resolutionVersionLabel')}</dt>
                  <dd className="tabular">{detail.resolutionVersion}</dd>
                </div>
                {detail.receiptId && (
                  <div>
                    <dt>{t('simulatedReceiptLabel')}</dt>
                    <dd className="tabular">{detail.receiptId}</dd>
                  </div>
                )}
              </dl>
              {detail.resolution && <p className="detail-prose">{detail.resolution}</p>}
              {detail.resolutionEvidence && (
                <div className="detail-evidence-block">
                  <strong>{t('resolutionEvidenceLabel')}</strong>
                  <p>{detail.resolutionEvidence}</p>
                </div>
              )}
            </section>
          )}

          <details className="detail-card detail-disclosure">
            <summary>
              <div>
                <strong>{t('originalGrievanceTitle')}</strong>
                <span>{t('originalGrievanceHint')} · {detail.reference}</span>
              </div>
              <ChevronDown size={18} aria-hidden />
            </summary>
            <p className="detail-prose">{detail.description}</p>
          </details>
        </div>

        <aside className="detail-card detail-timeline-card" aria-labelledby="timeline-heading">
          <h2 id="timeline-heading">{t('activityHistoryTitle')}</h2>

          {loadingEvents && <LoadingState label={t('loadingTimeline')} rows={2} />}

          {!loadingEvents && timelineError && events.length === 0 && (
            <StatePanel
              tone="error"
              message={t(timelineError.key)}
              requestId={timelineError.requestId}
              referenceLabel={t('reference')}
              action={<ActionButton onClick={() => void loadTimeline()}>{t('retry')}</ActionButton>}
            />
          )}

          {!loadingEvents && !timelineError && events.length === 0 && (
            <p className="detail-empty-timeline">{t('activityEmpty')}</p>
          )}

          {!loadingEvents && events.length > 0 && (
            <ol className="timeline-list">
              {events.map(ev => (
                <li key={ev.eventId} className="timeline-item" data-tone={toneForGrievanceStatus(ev.status)}>
                  <span className="timeline-dot" aria-hidden>
                    {ev.status === 'CLOSED' ? <CheckCircle2 size={14} /> : <Clock size={14} />}
                  </span>
                  <div className="timeline-content">
                    <time className="timeline-time tabular" dateTime={ev.at}>
                      {dateTimeFormatter.format(new Date(ev.at))}
                    </time>
                    <p className="timeline-status">
                      {ev.previous ? (
                        <>
                          <span>{t(`status_${ev.previous}`)}</span>
                          <ArrowRight size={13} aria-hidden />
                          <strong>{t(`status_${ev.status}`)}</strong>
                        </>
                      ) : (
                        <strong>{t('timelineInitial')} · {t(`status_${ev.status}`)}</strong>
                      )}
                    </p>
                  </div>
                </li>
              ))}
            </ol>
          )}

          {timelineError && events.length > 0 && (
            <StatePanel
              tone="error"
              message={t(timelineError.key)}
              requestId={timelineError.requestId}
              referenceLabel={t('reference')}
              action={
                <ActionButton onClick={() => void loadTimeline(nextCursor ?? undefined)}>
                  {t('retry')}
                </ActionButton>
              }
            />
          )}

          {nextCursor && (
            <ActionButton
              variant="secondary"
              disabled={loadingMoreEvents}
              fullWidth
              onClick={() => void loadTimeline(nextCursor)}
            >
              {loadingMoreEvents ? t('loadingMoreCases') : t('loadMoreTimeline')}
            </ActionButton>
          )}
        </aside>
      </div>
    </div>
  )
}
