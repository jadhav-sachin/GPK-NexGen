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
  History,
  Info,
  Star,
  X,
} from 'lucide-react'
import { id as idSchema, priority as priorityEnum, status as statusEnum, type DissatisfactionReason, type FeedbackOutcome, type FieldVerificationRecord, type Grievance, type RouteResponse } from '@nivaran/contracts'
import { ActionButton } from '../components/ActionButton'
import { DepartmentTasksPanel } from '../components/DepartmentTasksPanel'
import { Field } from '../components/Field'
import { FieldEvidenceComparisonPanel } from '../components/FieldEvidenceComparisonPanel'
import { FieldEvidenceSubmissionPanel } from '../components/FieldEvidenceSubmissionPanel'
import { HistoricalPrecedentsPanel } from '../components/HistoricalPrecedentsPanel'
import { LoadingState } from '../components/LoadingState'
import { PriorityEscalationPanel } from '../components/PriorityEscalationPanel'
import { SimulatedClockControl } from '../components/SimulatedClockControl'
import { StatePanel } from '../components/StatePanel'
import { StatusLabel, toneForGrievanceStatus } from '../components/StatusLabel'
import { formatIstDateTime, resolveDetailTitle } from './citizen-format'
import { WorkOrderHistoryPanel } from '../components/WorkOrderHistoryPanel'
import { callApi, errorKeyForCode } from '../lib/api'
import { useAuth } from '../lib/auth'
import type { LocaleKey } from '../lib/locale'
import { AppLink, useLocationSearch } from '../lib/router'

function staffQueueBackPath(role: 'officer' | 'admin', locationSearch: string): string {
  const input = new URLSearchParams(locationSearch)
  const out = new URLSearchParams()
  const statusParam = input.get('status')
  if (statusParam && statusEnum.safeParse(statusParam).success) out.set('status', statusParam)
  const priorityParam = input.get('priority')
  if (priorityParam && priorityEnum.safeParse(priorityParam).success) out.set('priority', priorityParam)
  const deptParam = input.get('departmentId')?.trim().slice(0, 128)
  if (role === 'admin' && deptParam) out.set('departmentId', deptParam)
  const searchParam = input.get('search')?.trim().slice(0, 120)
  if (searchParam) out.set('search', searchParam)
  const qs = out.toString()
  const base = role === 'admin' ? '/admin/grievances' : '/officer'
  return qs ? `${base}?${qs}` : base
}

type DetailData = RouteResponse<'grievance'>['data']
type TimelineEvent = RouteResponse<'timeline'>['data'][number]
type WorkOrder = RouteResponse<'order'>['data']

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
  role: 'citizen' | 'officer' | 'admin'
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
  const [timelineOpen, setTimelineOpen] = useState(false)
  const timelineTriggerRef = useRef<HTMLButtonElement | null>(null)

  useEffect(() => {
    if (!timelineOpen) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setTimelineOpen(false)
        timelineTriggerRef.current?.focus()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [timelineOpen])

  // Citizen feedback state
  const [feedbackComment, setFeedbackComment] = useState('')
  const [feedbackOutcome, setFeedbackOutcome] = useState<FeedbackOutcome | null>(null)
  const [feedbackRating, setFeedbackRating] = useState<number | null>(null)
  const [dissatisfactionReason, setDissatisfactionReason] = useState<DissatisfactionReason | ''>('')
  const [dissatisfactionNote, setDissatisfactionNote] = useState('')
  const [feedbackBusy, setFeedbackBusy] = useState(false)
  const [feedbackNotice, setFeedbackNotice] = useState<{ tone: 'info' | 'error'; key: LocaleKey; requestId?: string | undefined } | null>(null)

  // Staff lifecycle actions state
  const [assignDeptId, setAssignDeptId] = useState('')
  const [assignDesk, setAssignDesk] = useState('')
  const [assignReason, setAssignReason] = useState('')
  const [workOrderKind, setWorkOrderKind] = useState<WorkOrder['action']>('RESOLUTION')
  const [lastWorkOrder, setLastWorkOrder] = useState<WorkOrder | null>(null)
  const [resolveText, setResolveText] = useState('')
  const [resolveEvidence, setResolveEvidence] = useState('')
  const [resolveWorkOrderId, setResolveWorkOrderId] = useState('')
  const [closeReason, setCloseReason] = useState('')
  const [staffBusy, setStaffBusy] = useState<string | null>(null)
  const [staffNotice, setStaffNotice] = useState<{ tone: 'info' | 'error'; key: LocaleKey; suffix?: string | undefined; requestId?: string | undefined } | null>(null)
  const [fieldVerifications, setFieldVerifications] = useState<FieldVerificationRecord[]>([])

  const retryKeysRef = useRef<Map<string, string>>(new Map())
  const detailAbort = useRef<AbortController | null>(null)
  const timelineAbort = useRef<AbortController | null>(null)
  const backPath = role === 'citizen' ? '/citizen/grievances' : staffQueueBackPath(role, locationSearch)
  const backLabel = role === 'citizen' ? t('backToMyCases') : t('backToQueue')
  const validId = idSchema.safeParse(grievanceId).success
  const isStaff = role === 'officer' || role === 'admin'

  const dateTimeFormatter = useMemo(
    () => ({ format: (d: Date) => formatIstDateTime(d.toISOString(), i18n.language) }),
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

  useEffect(() => {
    if (!isStaff || !accessToken || !validId) {
      setFieldVerifications([])
      return
    }
    const controller = new AbortController()
    void callApi({
      route: 'fieldEvidenceList',
      params: { id: grievanceId },
      token: accessToken,
      signal: controller.signal,
    }).then(res => {
      if (controller.signal.aborted || !res.ok) return
      setFieldVerifications(res.data.data)
    })
    return () => controller.abort()
  }, [isStaff, accessToken, validId, grievanceId])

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
        navigate(`/sign-in?returnTo=${encodeURIComponent(window.location.pathname + window.location.search)}`, true)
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
        navigate(`/sign-in?returnTo=${encodeURIComponent(window.location.pathname + window.location.search)}`, true)
        return
      }
      setDetail(null)
      setError({ key: errorKeyForCode(res.code), requestId: res.requestId })
      return
    }

    setDetail(res.data.data)
    setAssignDeptId(prev => prev || res.data.data.departmentId || '')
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

  function stableKey(cacheKey: string): string {
    const existing = retryKeysRef.current.get(cacheKey)
    if (existing) return existing
    const created = crypto.randomUUID()
    retryKeysRef.current.set(cacheKey, created)
    return created
  }

  async function submitFeedback(decision: 'CONFIRM' | 'DISPUTE') {
    if (!accessToken || !detail || detail.resolutionVersion === null || feedbackBusy) return
    const comment = feedbackComment.trim()
    const effectiveOutcome: FeedbackOutcome =
      feedbackOutcome ?? (decision === 'CONFIRM' ? 'COMPLETELY_RESOLVED' : 'NOT_RESOLVED')
    if (decision === 'DISPUTE' && feedbackOutcome !== null && !dissatisfactionReason) {
      setFeedbackNotice({ tone: 'error', key: 'fbReasonRequired' })
      return
    }
    if (decision === 'DISPUTE' && dissatisfactionReason === 'OTHER' && !dissatisfactionNote.trim() && !comment) {
      setFeedbackNotice({ tone: 'error', key: 'fbOtherNoteRequired' })
      return
    }
    const cacheKey = `fb:${detail.grievanceId}:${detail.resolutionVersion}:${decision}:${effectiveOutcome}:${feedbackRating ?? ''}:${dissatisfactionReason}:${dissatisfactionNote.trim()}:${comment}`
    const idempotencyKey = stableKey(cacheKey)
    setFeedbackBusy(true)
    setFeedbackNotice(null)

    const res = await callApi({
      route: 'feedback',
      params: { id: detail.grievanceId },
      token: accessToken,
      input: {
        resolutionVersion: detail.resolutionVersion,
        decision,
        ...(feedbackOutcome ? { outcome: effectiveOutcome } : {}),
        ...(feedbackRating !== null ? { rating: feedbackRating } : {}),
        ...(decision === 'DISPUTE' && dissatisfactionReason ? { dissatisfactionReason } : {}),
        ...(decision === 'DISPUTE' && dissatisfactionNote.trim() ? { dissatisfactionNote: dissatisfactionNote.trim() } : {}),
        ...(comment ? { comment } : {}),
        idempotencyKey,
      },
    })
    setFeedbackBusy(false)

    if (!res.ok) {
      if (res.code === 'UNAUTHENTICATED') {
        clearAuth(true)
        navigate(`/sign-in?returnTo=${encodeURIComponent(window.location.pathname + window.location.search)}`, true)
        return
      }
      if (res.code === 'CONFLICT') {
        retryKeysRef.current.delete(cacheKey)
        setFeedbackNotice({ tone: 'error', key: 'actionConflictReloaded', requestId: res.requestId })
        void loadDetail()
        return
      }
      setFeedbackNotice({ tone: 'error', key: errorKeyForCode(res.code), requestId: res.requestId })
      return
    }
    retryKeysRef.current.delete(cacheKey)
    setFeedbackComment('')
    setFeedbackOutcome(null)
    setFeedbackRating(null)
    setDissatisfactionReason('')
    setDissatisfactionNote('')
    setFeedbackNotice({
      tone: 'info',
      key: decision === 'CONFIRM' ? 'feedbackConfirmedNotice' : 'feedbackDisputedNotice',
    })
    void loadDetail()
  }

  async function handleAssign() {
    if (!accessToken || !detail || staffBusy) return
    const dept = assignDeptId.trim()
    const reason = assignReason.trim()
    if (!dept || !reason) {
      setStaffNotice({ tone: 'error', key: 'actionValidationError' })
      return
    }
    const assignee = assignDesk.trim()
    const cacheKey = `assign:${detail.grievanceId}:${detail.version}:${dept}:${assignee}:${reason}`
    const idempotencyKey = stableKey(cacheKey)
    setStaffBusy('assign')
    setStaffNotice(null)

    const res = await callApi({
      route: 'assign',
      params: { id: detail.grievanceId },
      token: accessToken,
      input: {
        departmentId: dept,
        ...(assignee ? { assignee } : {}),
        reason,
        expectedVersion: detail.version,
        idempotencyKey,
      },
    })
    setStaffBusy(null)
    if (!res.ok) {
      if (res.code === 'CONFLICT') {
        retryKeysRef.current.delete(cacheKey)
        setStaffNotice({ tone: 'error', key: 'actionConflictReloaded', requestId: res.requestId })
        void loadDetail()
        return
      }
      setStaffNotice({ tone: 'error', key: errorKeyForCode(res.code), requestId: res.requestId })
      return
    }
    retryKeysRef.current.delete(cacheKey)
    setAssignReason('')
    setStaffNotice({ tone: 'info', key: 'actionAssignSaved' })
    void loadDetail()
  }

  async function handleWorkOrder() {
    if (!accessToken || !detail || staffBusy) return
    const cacheKey = `order:${detail.grievanceId}:${detail.version}:${workOrderKind}`
    const idempotencyKey = stableKey(cacheKey)
    setStaffBusy('order')
    setStaffNotice(null)

    const res = await callApi({
      route: 'order',
      params: { id: detail.grievanceId },
      token: accessToken,
      input: { action: workOrderKind, expectedVersion: detail.version, idempotencyKey },
    })
    setStaffBusy(null)
    if (!res.ok) {
      if (res.code === 'CONFLICT') {
        retryKeysRef.current.delete(cacheKey)
        setStaffNotice({ tone: 'error', key: 'actionConflictReloaded', requestId: res.requestId })
        void loadDetail()
        return
      }
      setStaffNotice({ tone: 'error', key: errorKeyForCode(res.code), requestId: res.requestId })
      return
    }
    retryKeysRef.current.delete(cacheKey)
    setLastWorkOrder(res.data.data)
    if (res.data.data.action === 'RESOLUTION') {
      setResolveWorkOrderId(res.data.data.workOrderId)
    }
    setStaffNotice({ tone: 'info', key: 'actionWorkOrderCreated', suffix: res.data.data.workOrderId })
    void loadDetail()
  }

  async function handleResolve() {
    if (!accessToken || !detail || staffBusy) return
    const resolutionText = resolveText.trim()
    const evidenceText = resolveEvidence.trim()
    const orderId = resolveWorkOrderId.trim()
    if (!resolutionText || !evidenceText) {
      setStaffNotice({ tone: 'error', key: 'actionValidationError' })
      return
    }
    const cacheKey = `resolve:${detail.grievanceId}:${detail.version}:${resolutionText}:${evidenceText}:${orderId}`
    const idempotencyKey = stableKey(cacheKey)
    setStaffBusy('resolve')
    setStaffNotice(null)

    const res = await callApi({
      route: 'resolve',
      params: { id: detail.grievanceId },
      token: accessToken,
      input: {
        resolution: resolutionText,
        evidence: evidenceText,
        ...(orderId ? { workOrderId: orderId } : {}),
        expectedVersion: detail.version,
        idempotencyKey,
      },
    })
    setStaffBusy(null)
    if (!res.ok) {
      if (res.code === 'CONFLICT') {
        retryKeysRef.current.delete(cacheKey)
        setStaffNotice({ tone: 'error', key: 'actionConflictReloaded', requestId: res.requestId })
        void loadDetail()
        return
      }
      setStaffNotice({ tone: 'error', key: errorKeyForCode(res.code), requestId: res.requestId })
      return
    }
    retryKeysRef.current.delete(cacheKey)
    setResolveText('')
    setResolveEvidence('')
    setDetail(prev => (prev ? { ...prev, ...res.data.data } : res.data.data))
    setStaffNotice({ tone: 'info', key: 'actionResolveSaved' })
    void loadDetail()
  }

  async function handleClose() {
    if (!accessToken || !detail || staffBusy) return
    const reason = closeReason.trim()
    if (!reason) {
      setStaffNotice({ tone: 'error', key: 'actionValidationError' })
      return
    }
    const cacheKey = `close:${detail.grievanceId}:${detail.version}:${reason}`
    const idempotencyKey = stableKey(cacheKey)
    setStaffBusy('close')
    setStaffNotice(null)

    const res = await callApi({
      route: 'close',
      params: { id: detail.grievanceId },
      token: accessToken,
      input: { reason, expectedVersion: detail.version, idempotencyKey },
    })
    setStaffBusy(null)
    if (!res.ok) {
      if (res.code === 'CONFLICT') {
        retryKeysRef.current.delete(cacheKey)
        setStaffNotice({ tone: 'error', key: 'actionConflictReloaded', requestId: res.requestId })
        void loadDetail()
        return
      }
      setStaffNotice({ tone: 'error', key: errorKeyForCode(res.code), requestId: res.requestId })
      return
    }
    retryKeysRef.current.delete(cacheKey)
    setCloseReason('')
    setStaffNotice({ tone: 'info', key: 'actionCloseSaved' })
    void loadDetail()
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
  const latestEventsFirst = [...events].sort((a, b) => Date.parse(b.at) - Date.parse(a.at))

  if (role === 'citizen') {
    const currentVersion = detail.resolutionVersion
    const confirmedCurrent = Boolean(
      currentVersion !== null &&
        detail.feedback?.some(fb => fb.resolutionVersion === currentVersion && fb.decision === 'CONFIRM'),
    )
    const disputedCurrent = Boolean(
      currentVersion !== null &&
        detail.feedback?.some(fb => fb.resolutionVersion === currentVersion && fb.decision === 'DISPUTE'),
    )

    return (
      <div className="detail-page">
        {backLink}

        <header className="cz-card cz-detail-header">
          <div className="detail-title-row">
            <h1>{detail.summary ?? detail.description.slice(0, 100)}</h1>
            <StatusLabel label={t(`status_${detail.status}`)} tone={toneForGrievanceStatus(detail.status)} />
          </div>
          <div className="detail-ref-row">
            <span className="case-ref tabular">{detail.reference}</span>
            <button
              type="button"
              className="cz-copy-mini"
              aria-label={t('copyReference')}
              title={copyState === 'copied' ? t('referenceCopied') : t('copyReference')}
              onClick={() => void handleCopyReference(detail.reference)}
            >
              {copyState === 'copied' ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />}
            </button>
            <span className="cz-case-meta-item tabular">
              <Clock size={14} aria-hidden />
              <span>{t('submittedOn')} {dateTimeFormatter.format(new Date(detail.submittedAt))}</span>
            </span>
            {detail.dueAt && detail.status !== 'CLOSED' && (
              <span className="cz-case-meta-item tabular">
                <Clock size={14} aria-hidden />
                <span>{t('deadlineLabel')}: {dateTimeFormatter.format(new Date(detail.dueAt))}</span>
              </span>
            )}
            {copyState !== 'idle' && (
              <span className="detail-copy-status" data-state={copyState} role="status">
                {copyState === 'copied' ? t('referenceCopied') : t('copyFailed')}
              </span>
            )}
          </div>
        </header>

        {/* Visual Progress Tracker */}
        <section aria-labelledby="progress-heading">
          <h2 id="progress-heading" className="sr-only">{t('progressTitle')}</h2>
          <ol className="cz-stepper">
            {stages.map((stage, index) => {
              const stepCls =
                stage.state === 'completed'
                  ? 'cz-step is-done'
                  : stage.state === 'current'
                    ? 'cz-step is-active'
                    : stage.state === 'paused'
                      ? 'cz-step is-paused'
                      : stage.state === 'reopened'
                        ? 'cz-step is-reopened'
                        : 'cz-step'
              return (
                <li key={stage.key} className={stepCls} aria-current={stage.state === 'current' ? 'step' : undefined}>
                  <span className="cz-step-circle tabular" aria-hidden="true">
                    {stage.state === 'completed' ? (
                      <Check size={16} />
                    ) : stage.state === 'paused' || stage.state === 'reopened' ? (
                      <CircleAlert size={16} />
                    ) : (
                      index + 1
                    )}
                  </span>
                  <span className="cz-step-label">{t(stage.key)}</span>
                </li>
              )
            })}
          </ol>
        </section>

        {/* 65% Left / 35% Right Main Content */}
        <div className="cz-detail-grid">
          <div className="cz-detail-main">
            {feedbackNotice && (
              <StatePanel
                tone={feedbackNotice.tone}
                message={t(feedbackNotice.key)}
                requestId={feedbackNotice.requestId}
                referenceLabel={t('reference')}
              />
            )}

            {currentVersion !== null && (detail.status === 'RESOLVED' || detail.status === 'CLOSED') && (
              <section className="cz-card fb-card" aria-labelledby="feedback-heading">
                <h2 id="feedback-heading">{t('fbQuestionTitle')}</h2>
                <p className="detail-sim-note" style={{ margin: 0 }}>
                  {t('feedbackCurrentVersionNote', { version: currentVersion })}
                </p>
                {confirmedCurrent && !disputedCurrent && (
                  <StatePanel tone="info" message={t('feedbackAlreadyConfirmed')} />
                )}
                {disputedCurrent && (
                  <StatePanel tone="info" message={t('feedbackAlreadyDisputed')} />
                )}

                <div className="fb-outcomes" role="radiogroup" aria-label={t('fbQuestionTitle')}>
                  {([
                    { value: 'COMPLETELY_RESOLVED' as const, label: t('fbOutcomeResolved'), tone: 'ok' },
                    { value: 'PARTIALLY_RESOLVED' as const, label: t('fbOutcomePartial'), tone: 'warn' },
                    { value: 'NOT_RESOLVED' as const, label: t('fbOutcomeUnresolved'), tone: 'danger' },
                  ] as const).map(opt => (
                    <button
                      key={opt.value}
                      type="button"
                      role="radio"
                      aria-checked={feedbackOutcome === opt.value}
                      className={`fb-outcome-btn is-${opt.tone} ${feedbackOutcome === opt.value ? 'is-selected' : ''}`}
                      onClick={() => setFeedbackOutcome(opt.value)}
                    >
                      <span>{opt.label}</span>
                    </button>
                  ))}
                </div>

                <div className="fb-rating-wrap">
                  <span className="fb-rating-label">{t('fbRateTitle')}</span>
                  <div className="fb-stars" role="group" aria-label={t('fbRateTitle')}>
                    {[1, 2, 3, 4, 5].map(star => (
                      <button
                        key={star}
                        type="button"
                        className={`fb-star-btn ${feedbackRating !== null && star <= feedbackRating ? 'is-filled' : ''}`}
                        aria-label={`${star} - ${t(`fbStar_${star}` as LocaleKey)}`}
                        aria-pressed={feedbackRating === star}
                        onClick={() => setFeedbackRating(prev => (prev === star ? null : star))}
                      >
                        <Star size={20} fill={feedbackRating !== null && star <= feedbackRating ? 'currentColor' : 'none'} aria-hidden />
                      </button>
                    ))}
                    {feedbackRating !== null && (
                      <span className="fb-star-caption">{t(`fbStar_${feedbackRating}` as LocaleKey)}</span>
                    )}
                  </div>
                </div>

                {(feedbackOutcome === 'PARTIALLY_RESOLVED' || feedbackOutcome === 'NOT_RESOLVED') && (
                  <div className="fb-reason-wrap">
                    <Field htmlFor="fb-dissatisfaction-reason" label={`${t('fbReasonLabel')} *`}>
                      <select
                        id="fb-dissatisfaction-reason"
                        value={dissatisfactionReason}
                        onChange={e => setDissatisfactionReason(e.target.value as DissatisfactionReason | '')}
                      >
                        <option value="">{t('fbReasonSelect')}</option>
                        {([
                          'PROBLEM_STILL_EXISTS',
                          'WORK_INCOMPLETE',
                          'RECURRED',
                          'WRONG_LOCATION',
                          'INCORRECT_INFO',
                          'EVIDENCE_MISMATCH',
                          'OTHER',
                        ] as const).map(code => (
                          <option key={code} value={code}>{t(`fbReason_${code}` as LocaleKey)}</option>
                        ))}
                      </select>
                    </Field>
                    {dissatisfactionReason === 'OTHER' && (
                      <Field htmlFor="fb-dissatisfaction-note" label={`${t('fbOtherNoteLabel')} *`}>
                        <input
                          id="fb-dissatisfaction-note"
                          type="text"
                          maxLength={500}
                          value={dissatisfactionNote}
                          onChange={e => setDissatisfactionNote(e.target.value)}
                        />
                      </Field>
                    )}
                  </div>
                )}

                <Field htmlFor="citizen-feedback-comment" label={t('feedbackCommentLabel')}>
                  <textarea
                    id="citizen-feedback-comment"
                    rows={2}
                    placeholder={t('feedbackCommentPlaceholder')}
                    value={feedbackComment}
                    onChange={e => setFeedbackComment(e.target.value)}
                  />
                </Field>
                <div className="ops-actions-row">
                  {feedbackOutcome !== null ? (
                    <ActionButton
                      disabled={
                        feedbackBusy ||
                        (feedbackOutcome === 'COMPLETELY_RESOLVED'
                          ? detail.status !== 'RESOLVED' || confirmedCurrent
                          : disputedCurrent)
                      }
                      onClick={() =>
                        void submitFeedback(feedbackOutcome === 'COMPLETELY_RESOLVED' ? 'CONFIRM' : 'DISPUTE')
                      }
                    >
                      <span>{feedbackBusy ? t('feedbackSubmitting') : t('fbSubmitBtn')}</span>
                    </ActionButton>
                  ) : (
                    <>
                      {detail.status === 'RESOLVED' && !confirmedCurrent && (
                        <ActionButton disabled={feedbackBusy} onClick={() => void submitFeedback('CONFIRM')}>
                          <CheckCircle2 size={15} aria-hidden />
                          <span>{feedbackBusy ? t('feedbackSubmitting') : t('feedbackConfirmCta')}</span>
                        </ActionButton>
                      )}
                      {!disputedCurrent && (
                        <ActionButton
                          variant="secondary"
                          disabled={feedbackBusy}
                          onClick={() => void submitFeedback('DISPUTE')}
                        >
                          <CircleAlert size={15} aria-hidden />
                          <span>{feedbackBusy ? t('feedbackSubmitting') : t('feedbackDisputeCta')}</span>
                        </ActionButton>
                      )}
                    </>
                  )}
                </div>
              </section>
            )}

            {currentVersion !== null && (
              <section className="cz-card" aria-labelledby="resolution-heading">
                <div className="cz-card-head">
                  <h2 id="resolution-heading">{t('resolutionTitle')}</h2>
                  <span className="cz-count-pill tabular">v{currentVersion}</span>
                </div>
                {detail.resolution && <p className="detail-prose">{detail.resolution}</p>}
                {detail.resolutionEvidence && (
                  <div className="detail-evidence-block">
                    <strong>{t('resolutionEvidenceLabel')}</strong>
                    <p>{detail.resolutionEvidence}</p>
                  </div>
                )}
                {detail.resolutions && detail.resolutions.length > 0 && (
                  <div className="version-history-block">
                    <h3>{t('resolutionHistoryTitle')}</h3>
                    <ul className="version-history-list">
                      {detail.resolutions.map(resItem => (
                        <li key={resItem.resolutionVersion} className="version-history-item">
                          <div className="ops-card-refs">
                            <strong className="tabular">v{resItem.resolutionVersion}</strong>
                            <span className="detail-priority-chip">{t(`resolutionActor_${resItem.actorKind}`)}</span>
                            <time className="case-row-meta tabular" dateTime={resItem.createdAt}>
                              {dateTimeFormatter.format(new Date(resItem.createdAt))}
                            </time>
                          </div>
                          <p>{resItem.resolution}</p>
                          <p className="detail-sim-note">{t('resolutionEvidenceLabel')}: {resItem.evidence}</p>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {detail.feedback && detail.feedback.length > 0 && (
                  <div className="version-history-block">
                    <h3>{t('feedbackHistoryTitle')}</h3>
                    <ul className="version-history-list">
                      {detail.feedback.map(fb => (
                        <li key={fb.feedbackId} className="version-history-item">
                          <div className="ops-card-refs">
                            <StatusLabel
                              label={t(`feedbackDecision_${fb.decision}`)}
                              tone={fb.decision === 'CONFIRM' ? 'success' : 'danger'}
                            />
                            {typeof fb.rating === 'number' && (
                              <span className="case-row-meta tabular">{fb.rating}/5 ★</span>
                            )}
                            {fb.dissatisfactionReason && (
                              <span className="detail-priority-chip">
                                {t(`fbReason_${fb.dissatisfactionReason}` as LocaleKey)}
                              </span>
                            )}
                            <span className="case-row-meta tabular">v{fb.resolutionVersion}</span>
                            <time className="case-row-meta tabular" dateTime={fb.createdAt}>
                              {dateTimeFormatter.format(new Date(fb.createdAt))}
                            </time>
                          </div>
                          {fb.dissatisfactionNote && <p>{fb.dissatisfactionNote}</p>}
                          {fb.comment && <p>{fb.comment}</p>}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </section>
            )}

            {/* Activity Timeline (Latest updates first) */}
            <section className="cz-card" aria-labelledby="timeline-heading">
              <div className="cz-card-head">
                <h2 id="timeline-heading">{t('activityHistoryTitle')}</h2>
                {events.length > 0 && (
                  <span className="cz-count-pill tabular">{events.length}</span>
                )}
              </div>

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

              {!loadingEvents && latestEventsFirst.length > 0 && (
                <ol className="timeline-list">
                  {latestEventsFirst.map(ev => (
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
            </section>
          </div>

          <aside className="cz-detail-aside">
            <section className="cz-card" aria-labelledby="grievance-details-heading">
              <h2 id="grievance-details-heading">{t('caseDetailsLabel')}</h2>
              <p className="detail-prose" style={{ margin: 0 }}>{detail.description}</p>

              <dl className="cz-detail-dl">
                <div>
                  <dt>{t('departmentLabel')}</dt>
                  <dd>{deptLabel}</dd>
                </div>
                <div>
                  <dt>{t('categoryLabel')}</dt>
                  <dd>{categoryLabel}</dd>
                </div>
                <div>
                  <dt>{t('fieldUrgency')}</dt>
                  <dd>{t(`priority_${detail.priority}`)}</dd>
                </div>
                <div>
                  <dt>{t('locationLabel')}</dt>
                  <dd>{detail.location ?? t('locationUnknown')}</dd>
                </div>
                <div>
                  <dt>{t('deadlineLabel')}</dt>
                  <dd className="tabular">
                    {detail.dueAt ? dateTimeFormatter.format(new Date(detail.dueAt)) : t('noDeadlineLabel')}
                  </dd>
                </div>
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
                  </dl>
                  <p className="detail-sim-note">{t('routingReceiptNote')}</p>
                </div>
              )}
            </section>
          </aside>
        </div>
      </div>
    )
  }

  return (
    <div className="detail-page">
      {backLink}

      <header className="detail-header">
        <div className="detail-title-row">
          <h1>{resolveDetailTitle(detail.summary, detail.description)}</h1>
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
          <button
            ref={timelineTriggerRef}
            type="button"
            className={`timeline-trigger-btn ${timelineError ? 'has-error' : ''}`}
            aria-haspopup="dialog"
            aria-expanded={timelineOpen}
            onClick={() => setTimelineOpen(true)}
          >
            <History size={16} aria-hidden />
            <span>{t('activityHistoryTitle')}</span>
            {events.length > 0 && (
              <span className="timeline-count-badge tabular">{events.length}</span>
            )}
            {timelineError && events.length === 0 && (
              <span className="timeline-alert-dot" aria-hidden="true" />
            )}
          </button>
          {copyState !== 'idle' && (
            <span className="detail-copy-status" data-state={copyState} role="status">
              {copyState === 'copied' ? t('referenceCopied') : t('copyFailed')}
            </span>
          )}
        </div>
      </header>

      {isStaff && (
        <div className="detail-readonly-banner" role="note">
          <Info size={16} aria-hidden />
          <span>{t('staffActionsSubtitle')}</span>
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
              {isStaff && detail.assignee && (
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

              {detail.resolutions && detail.resolutions.length > 0 && (
                <div className="version-history-block">
                  <h3>{t('resolutionHistoryTitle')}</h3>
                  <ul className="version-history-list">
                    {detail.resolutions.map(resItem => (
                      <li key={resItem.resolutionVersion} className="version-history-item">
                        <div className="ops-card-refs">
                          <strong className="tabular">v{resItem.resolutionVersion}</strong>
                          <span className="detail-priority-chip">{t(`resolutionActor_${resItem.actorKind}`)}</span>
                          <time className="case-row-meta tabular" dateTime={resItem.createdAt}>
                            {dateTimeFormatter.format(new Date(resItem.createdAt))}
                          </time>
                        </div>
                        <p>{resItem.resolution}</p>
                        <p className="detail-sim-note">{t('resolutionEvidenceLabel')}: {resItem.evidence}</p>
                        <p className="detail-sim-note tabular">
                          {t('policyVersionLabel')}: {resItem.policyVersion.slice(0, 12)}
                          {resItem.receiptId ? ` · ${t('simulatedReceiptLabel')}: ${resItem.receiptId}` : ''}
                        </p>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {detail.feedback && detail.feedback.length > 0 && (
                <div className="version-history-block">
                  <h3>{t('feedbackHistoryTitle')}</h3>
                  <ul className="version-history-list">
                    {detail.feedback.map(fb => (
                      <li key={fb.feedbackId} className="version-history-item">
                        <div className="ops-card-refs">
                          <StatusLabel
                            label={t(`feedbackDecision_${fb.decision}`)}
                            tone={fb.decision === 'CONFIRM' ? 'success' : 'danger'}
                          />
                          <span className="case-row-meta tabular">v{fb.resolutionVersion}</span>
                          <time className="case-row-meta tabular" dateTime={fb.createdAt}>
                            {dateTimeFormatter.format(new Date(fb.createdAt))}
                          </time>
                        </div>
                        {fb.comment && <p>{fb.comment}</p>}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </section>
          )}

          {isStaff && (
            <section className="detail-card" aria-labelledby="staff-actions-heading">
              <h2 id="staff-actions-heading">{t('staffActionsTitle')}</h2>
              <p className="detail-sim-note">{t('actionCloseNotice')}</p>
              {staffNotice && (
                <StatePanel
                  tone={staffNotice.tone}
                  message={staffNotice.suffix ? `${t(staffNotice.key)} · ${staffNotice.suffix}` : t(staffNotice.key)}
                  requestId={staffNotice.requestId}
                  referenceLabel={t('reference')}
                />
              )}

              <div className="staff-action-grid">
                <div className="staff-action-box">
                  <h3>{t('actionAssignTitle')}</h3>
                  <Field htmlFor="staff-assign-dept" label={t('departmentFilterLabel')}>
                    <select
                      id="staff-assign-dept"
                      value={assignDeptId}
                      onChange={e => setAssignDeptId(e.target.value)}
                    >
                      <option value="">{t('selectCategory')}</option>
                      {[...departments.entries()].map(([id, name]) => (
                        <option key={id} value={id}>{name}</option>
                      ))}
                    </select>
                  </Field>
                  <Field htmlFor="staff-assign-desk" label={t('actionAssigneeLabel')}>
                    <input
                      id="staff-assign-desk"
                      type="text"
                      value={assignDesk}
                      onChange={e => setAssignDesk(e.target.value)}
                    />
                  </Field>
                  <Field htmlFor="staff-assign-reason" label={t('actionReasonLabel')}>
                    <input
                      id="staff-assign-reason"
                      type="text"
                      value={assignReason}
                      onChange={e => setAssignReason(e.target.value)}
                    />
                  </Field>
                  <ActionButton variant="secondary" disabled={Boolean(staffBusy)} onClick={() => void handleAssign()}>
                    {staffBusy === 'assign' ? t('actionSubmitting') : t('actionAssignCta')}
                  </ActionButton>
                </div>

                <div className="staff-action-box">
                  <h3>{t('actionWorkOrderTitle')}</h3>
                  <Field htmlFor="staff-order-kind" label={t('actionWorkOrderKindLabel')}>
                    <select
                      id="staff-order-kind"
                      value={workOrderKind}
                      onChange={e => setWorkOrderKind(e.target.value as WorkOrder['action'])}
                    >
                      <option value="ROUTING">{t('workOrder_ROUTING')}</option>
                      <option value="RESOLUTION">{t('workOrder_RESOLUTION')}</option>
                      <option value="ESCALATION">{t('workOrder_ESCALATION')}</option>
                    </select>
                  </Field>
                  {lastWorkOrder && (
                    <p className="detail-sim-note tabular">
                      {lastWorkOrder.workOrderId} · {lastWorkOrder.status}
                    </p>
                  )}
                  <ActionButton variant="secondary" disabled={Boolean(staffBusy)} onClick={() => void handleWorkOrder()}>
                    {staffBusy === 'order' ? t('actionSubmitting') : t('actionWorkOrderCta')}
                  </ActionButton>
                </div>

                <div className="staff-action-box">
                  <h3>{t('actionResolveTitle')}</h3>
                  <Field htmlFor="staff-resolve-text" label={t('actionResolutionTextLabel')}>
                    <textarea
                      id="staff-resolve-text"
                      rows={2}
                      value={resolveText}
                      onChange={e => setResolveText(e.target.value)}
                    />
                  </Field>
                  <Field htmlFor="staff-resolve-evidence" label={t('actionResolutionEvidenceLabel')}>
                    <input
                      id="staff-resolve-evidence"
                      type="text"
                      value={resolveEvidence}
                      onChange={e => setResolveEvidence(e.target.value)}
                    />
                  </Field>
                  <Field htmlFor="staff-resolve-order" label={t('actionWorkOrderIdLabel')}>
                    <input
                      id="staff-resolve-order"
                      type="text"
                      value={resolveWorkOrderId}
                      onChange={e => setResolveWorkOrderId(e.target.value)}
                    />
                  </Field>
                  <ActionButton disabled={Boolean(staffBusy) || detail.status === 'CLOSED'} onClick={() => void handleResolve()}>
                    {staffBusy === 'resolve' ? t('actionSubmitting') : t('actionResolveCta')}
                  </ActionButton>
                </div>

                <div className="staff-action-box">
                  <h3>{t('actionCloseTitle')}</h3>
                  {detail.status === 'CLOSED' ? (
                    <p className="detail-sim-note">{t('actionAlreadyClosedNote')}</p>
                  ) : (
                    <>
                      <Field htmlFor="staff-close-reason" label={t('actionCloseReasonLabel')}>
                        <textarea
                          id="staff-close-reason"
                          rows={2}
                          value={closeReason}
                          onChange={e => setCloseReason(e.target.value)}
                        />
                      </Field>
                      <ActionButton variant="secondary" disabled={Boolean(staffBusy)} onClick={() => void handleClose()}>
                        {staffBusy === 'close' ? t('actionSubmitting') : t('actionCloseCta')}
                      </ActionButton>
                    </>
                  )}
                </div>
              </div>
            </section>
          )}

          {isStaff && (
            <SimulatedClockControl accessToken={accessToken} onClockChanged={() => void loadDetail()} />
          )}

          <DepartmentTasksPanel
            grievanceId={detail.grievanceId}
            accessToken={accessToken}
            canManage={isStaff}
            departments={[...departments.entries()].map(([departmentId, departmentName]) => ({
              departmentId,
              departmentName,
            }))}
            onTaskChanged={() => {
              void loadDetail()
              void loadTimeline()
            }}
          />

          <PriorityEscalationPanel
            grievanceId={detail.grievanceId}
            grievanceVersion={detail.version}
            accessToken={accessToken}
            canManage={isStaff}
            onUpdated={() => {
              void loadDetail()
              void loadTimeline()
            }}
          />

          <WorkOrderHistoryPanel
            grievanceId={detail.grievanceId}
            accessToken={accessToken}
            refreshKey={detail.version}
          />

          {isStaff && detail.staffEvidence && (
            <section className="detail-card" aria-labelledby="staff-ai-evidence-heading">
              <div className="detail-card-head">
                <h2 id="staff-ai-evidence-heading">{t('staffAiEvidenceTitle')}</h2>
                <AppLink
                  to={`/intelligence?grievanceId=${encodeURIComponent(detail.grievanceId)}`}
                  navigate={navigate}
                  className="section-link"
                >
                  <span>{t('viewAiRunLink')}</span>
                  <ArrowRight size={14} aria-hidden />
                </AppLink>
              </div>
              <dl className="detail-meta-grid">
                <div>
                  <dt>{t('staffSentiment')}</dt>
                  <dd>{detail.staffEvidence.sentiment ?? '—'}</dd>
                </div>
                <div>
                  <dt>{t('staffConfidence')}</dt>
                  <dd>
                    {detail.staffEvidence.confidence !== null
                      ? `${Math.round(detail.staffEvidence.confidence * 100)}%`
                      : '—'}
                  </dd>
                </div>
                <div>
                  <dt>{t('staffPolicyVersion')}</dt>
                  <dd className="mono">{detail.staffEvidence.policyVersion ?? '—'}</dd>
                </div>
                <div>
                  <dt>{t('staffReviewReason')}</dt>
                  <dd>{detail.staffEvidence.reviewReason ?? '—'}</dd>
                </div>
                <div>
                  <dt>{t('staffSensitivity')}</dt>
                  <dd>
                    <StatusLabel
                      tone={detail.staffEvidence.sensitive ? 'warn' : 'neutral'}
                      label={detail.staffEvidence.sensitive ? t('staffSensitivity') : t('staffNotSensitive')}
                    />
                  </dd>
                </div>
                <div>
                  <dt>{t('staffIdentityProtection')}</dt>
                  <dd>
                    <StatusLabel
                      tone={detail.staffEvidence.identityProtected ? 'warn' : 'neutral'}
                      label={detail.staffEvidence.identityProtected ? t('staffIdentityMasked') : t('staffIdentityVisible')}
                    />
                  </dd>
                </div>
              </dl>
            </section>
          )}

          {isStaff && (
            <HistoricalPrecedentsPanel
              defaultQuery={detail.summary ?? detail.description.slice(0, 120)}
              categoryId={detail.categoryId}
            />
          )}

          {isStaff && (
            <section className="detail-card" aria-labelledby="field-verification-heading" style={{ display: 'grid', gap: 12 }}>
              <div className="detail-card-head">
                <h2 id="field-verification-heading">{t('fieldEvidenceTitle')}</h2>
              </div>
              <FieldEvidenceSubmissionPanel
                grievanceId={detail.grievanceId}
                grievanceVersion={detail.version}
                defaultLocality={detail.location}
                onSubmitted={rec => setFieldVerifications(prev => [rec, ...prev.filter(x => x.verificationId !== rec.verificationId)])}
              />
              <FieldEvidenceComparisonPanel
                grievanceId={detail.grievanceId}
                records={fieldVerifications}
                onUpdated={updated =>
                  setFieldVerifications(prev =>
                    prev.map(x => (x.verificationId === updated.verificationId ? updated : x)),
                  )
                }
              />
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
      </div>

      {timelineOpen && (
        <div
          className="detail-timeline-backdrop"
          role="presentation"
          onClick={() => {
            setTimelineOpen(false)
            timelineTriggerRef.current?.focus()
          }}
        >
          <aside
            className="detail-timeline-drawer detail-timeline-card"
            role="dialog"
            aria-modal="true"
            aria-labelledby="timeline-heading"
            onClick={e => e.stopPropagation()}
          >
            <div className="detail-timeline-drawer-head">
              <div className="detail-timeline-drawer-title">
                <span className="timeline-drawer-icon" aria-hidden="true">
                  <History size={17} />
                </span>
                <div>
                  <h2 id="timeline-heading">{t('activityHistoryTitle')}</h2>
                  <span className="case-ref tabular">{detail.reference}</span>
                </div>
              </div>
              <button
                type="button"
                className="secondary-btn timeline-close-btn"
                aria-label={t('closeDrawer')}
                onClick={() => {
                  setTimelineOpen(false)
                  timelineTriggerRef.current?.focus()
                }}
              >
                <X size={18} aria-hidden />
              </button>
            </div>

            <div className="detail-timeline-drawer-body">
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
            </div>
          </aside>
        </div>
      )}
    </div>
  )
}
