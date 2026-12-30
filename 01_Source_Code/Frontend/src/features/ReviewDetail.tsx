import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  CircleAlert,
  Clock,
  ShieldAlert,
} from 'lucide-react'
import { id as idSchema, type RouteResponse } from '@nivaran/contracts'
import { ActionButton } from '../components/ActionButton'
import { Field } from '../components/Field'
import { LoadingState } from '../components/LoadingState'
import { StaffShell } from '../components/StaffShell'
import { StatePanel } from '../components/StatePanel'
import { StatusLabel, toneForGrievanceStatus } from '../components/StatusLabel'
import { callApi, errorKeyForCode } from '../lib/api'
import { useAuth } from '../lib/auth'
import type { LocaleKey } from '../lib/locale'
import { AppLink } from '../lib/router'
import { formatIstDateTime } from './citizen-format'
import { getStaffPortalStrings } from './staff-portal-locale'

type ReviewItem = RouteResponse<'reviews'>['data'][number]
type GrievanceDetail = RouteResponse<'grievance'>['data']
type TimelineEvent = RouteResponse<'timeline'>['data'][number]

export function ReviewDetailView({
  reviewId,
  role,
  navigate,
  onSignOut,
}: {
  reviewId: string
  role: 'officer' | 'admin'
  navigate: (to: string, replace?: boolean) => void
  onSignOut: () => Promise<void>
}) {
  const { t, i18n } = useTranslation()
  const { session, accessToken, clearAuth } = useAuth()
  const staffStrings = getStaffPortalStrings(i18n.language)

  const [review, setReview] = useState<ReviewItem | null>(null)
  const [detail, setDetail] = useState<GrievanceDetail | null>(null)
  const [events, setEvents] = useState<TimelineEvent[]>([])
  const [departments, setDepartments] = useState<Map<string, string>>(() => new Map())
  const [categories, setCategories] = useState<Map<string, string>>(() => new Map())
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<{ key: LocaleKey; requestId?: string | undefined } | null>(null)

  const [reason, setReason] = useState('')
  const [pendingDecision, setPendingDecision] = useState<'APPROVE' | 'REJECT_RECOMMENDATION' | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [decisionNotice, setDecisionNotice] = useState<{ tone: 'info' | 'error'; key: LocaleKey; requestId?: string | undefined } | null>(null)
  const [completed, setCompleted] = useState(false)

  const retryKeysRef = useRef<Map<string, string>>(new Map())
  const basePath = role === 'admin' ? '/admin' : '/officer'
  const reviewsPath = `${basePath}/reviews`
  const validId = idSchema.safeParse(reviewId).success

  // Reset isolated decision input whenever reviewId changes.
  useEffect(() => {
    setReason('')
    setPendingDecision(null)
    setDecisionNotice(null)
    setCompleted(false)
  }, [reviewId])

  useEffect(() => {
    if (!accessToken) return
    const controller = new AbortController()
    void Promise.all([
      callApi({ route: 'departments', token: accessToken, input: { limit: 100 }, signal: controller.signal }),
      callApi({ route: 'categories', token: accessToken, input: { limit: 100 }, signal: controller.signal }),
    ]).then(([dRes, cRes]) => {
      if (controller.signal.aborted) return
      if (dRes.ok) {
        const map = new Map<string, string>()
        for (const d of dRes.data.data) map.set(d.departmentId, d.departmentName)
        setDepartments(map)
      }
      if (cRes.ok) {
        const map = new Map<string, string>()
        for (const c of cRes.data.data) map.set(c.categoryId, `${c.category} · ${c.subcategory}`)
        setCategories(map)
      }
    })
    return () => controller.abort()
  }, [accessToken])

  const loadReview = useCallback(async () => {
    if (!accessToken || !validId) {
      setLoading(false)
      return
    }
    setLoading(true)
    setError(null)
    const reviewsRes = await callApi({
      route: 'reviews',
      token: accessToken,
      input: { limit: 100 },
    })
    if (!reviewsRes.ok) {
      setLoading(false)
      if (reviewsRes.code === 'UNAUTHENTICATED') {
        clearAuth(true)
        navigate(`/sign-in?returnTo=${encodeURIComponent(window.location.pathname)}`, true)
        return
      }
      setError({ key: errorKeyForCode(reviewsRes.code), requestId: reviewsRes.requestId })
      return
    }

    const found = reviewsRes.data.data.find(r => r.reviewId === reviewId) ?? null
    if (!found) {
      setLoading(false)
      setReview(null)
      setError({ key: 'errNotFound' })
      return
    }
    setReview(found)

    const [detailRes, timelineRes] = await Promise.all([
      callApi({ route: 'grievance', params: { id: found.grievance.grievanceId }, token: accessToken }),
      callApi({ route: 'timeline', params: { id: found.grievance.grievanceId }, input: { limit: 20 }, token: accessToken }),
    ])
    setLoading(false)
    if (detailRes.ok) setDetail(detailRes.data.data)
    if (timelineRes.ok) setEvents(timelineRes.data.data)
  }, [accessToken, validId, reviewId, clearAuth, navigate])

  useEffect(() => {
    void loadReview()
  }, [loadReview])

  function requestDecision(decision: 'APPROVE' | 'REJECT_RECOMMENDATION') {
    if (!reason.trim()) {
      setDecisionNotice({ tone: 'error', key: 'reviewDecisionReasonRequired' })
      return
    }
    setDecisionNotice(null)
    setPendingDecision(decision)
  }

  async function confirmDecision() {
    if (!accessToken || !review || !pendingDecision || submitting) return
    const reasonText = reason.trim()
    if (!reasonText) {
      setDecisionNotice({ tone: 'error', key: 'reviewDecisionReasonRequired' })
      setPendingDecision(null)
      return
    }

    const cacheKey = `${review.reviewId}:${review.version}:${pendingDecision}:${reasonText}`
    let idempotencyKey = retryKeysRef.current.get(cacheKey)
    if (!idempotencyKey) {
      idempotencyKey = crypto.randomUUID()
      retryKeysRef.current.set(cacheKey, idempotencyKey)
    }

    setSubmitting(true)
    setDecisionNotice(null)
    const res = await callApi({
      route: 'decide',
      params: { id: review.reviewId },
      token: accessToken,
      input: {
        decision: pendingDecision,
        reason: reasonText,
        expectedVersion: review.version,
        idempotencyKey,
      },
    })
    setSubmitting(false)
    setPendingDecision(null)

    if (!res.ok) {
      if (res.code === 'UNAUTHENTICATED') {
        clearAuth(true)
        navigate(`/sign-in?returnTo=${encodeURIComponent(window.location.pathname)}`, true)
        return
      }
      if (res.code === 'CONFLICT') {
        retryKeysRef.current.delete(cacheKey)
        setDecisionNotice({ tone: 'error', key: 'actionConflictReloaded', requestId: res.requestId })
        void loadReview()
        return
      }
      setDecisionNotice({ tone: 'error', key: errorKeyForCode(res.code), requestId: res.requestId })
      return
    }

    retryKeysRef.current.delete(cacheKey)
    setCompleted(true)
    setDecisionNotice({ tone: 'info', key: 'reviewDecisionSaved' })
  }

  const deptName =
    role === 'admin'
      ? t('allDepartments')
      : session?.profile.departmentId
        ? (departments.get(session.profile.departmentId) ?? t('departmentPending'))
        : t('unassignedLabel')

  const g = review?.grievance
  const caseDeptLabel = g?.departmentId
    ? (departments.get(g.departmentId) ?? t('departmentPending'))
    : t('unassignedLabel')
  const categoryLabel = g?.categoryId
    ? (categories.get(g.categoryId) ?? t('categoryUnknown'))
    : t('categoryUnknown')

  return (
    <StaffShell
      role={role}
      active="reviews"
      deptName={deptName}
      title={g ? (g.summary ?? t('noSummaryYet')) : t('reviewsTitle')}
      kicker={g ? g.reference : undefined}
      navigate={navigate}
      onSignOut={onSignOut}
      headerActions={
        <AppLink to={reviewsPath} navigate={navigate} className="btn-link secondary">
          <ArrowLeft size={15} aria-hidden />
          <span>{staffStrings.backToReviews}</span>
        </AppLink>
      }
    >
      {!validId && <StatePanel tone="error" message={t('invalidCaseId')} />}
      {validId && loading && <LoadingState label={t('loadingReviews')} rows={3} />}
      {validId && !loading && error && (
        <StatePanel
          tone="error"
          message={t(error.key)}
          requestId={error.requestId}
          referenceLabel={t('reference')}
          action={<ActionButton onClick={() => void loadReview()}>{t('retry')}</ActionButton>}
        />
      )}

      {validId && !loading && !error && review && g && (
        <div className="ops-review-workspace">
          {/* Header summary bar */}
          <div className="ops-review-meta-bar">
            <StatusLabel label={t(`status_${g.status}`)} tone={toneForGrievanceStatus(g.status)} />
            <span className="review-reason-chip">{t(`reviewReason_${review.reason}`)}</span>
            <span className="detail-priority-chip">{t(`priority_${g.priority}`)}</span>
            <span className="case-row-meta tabular">
              {t('submittedOn')} {formatIstDateTime(g.submittedAt, i18n.language)}
            </span>
          </div>

          <div className="ops-review-grid">
            {/* LEFT: Case & AI Information */}
            <div className="ops-review-main">
              <section className="detail-card" aria-labelledby="review-case-info-heading">
                <h2 id="review-case-info-heading">{staffStrings.caseInfoHeading}</h2>
                <p className="detail-prose">{detail?.description ?? g.summary ?? t('noSummaryYet')}</p>
                <dl className="detail-meta-grid">
                  <div>
                    <dt>{t('departmentLabel')}</dt>
                    <dd>{caseDeptLabel}</dd>
                  </div>
                  <div>
                    <dt>{t('categoryLabel')}</dt>
                    <dd>{categoryLabel}</dd>
                  </div>
                  <div>
                    <dt>{t('locationLabel')}</dt>
                    <dd>{detail?.location ?? t('locationUnknown')}</dd>
                  </div>
                  <div>
                    <dt>{t('deadlineLabel')}</dt>
                    <dd className="tabular">
                      {g.dueAt ? formatIstDateTime(g.dueAt, i18n.language) : t('noDeadlineLabel')}
                    </dd>
                  </div>
                </dl>
              </section>

              {detail?.staffEvidence && (
                <section className="detail-card" aria-labelledby="review-ai-info-heading">
                  <div className="detail-card-head">
                    <h2 id="review-ai-info-heading">{staffStrings.aiSummaryLabel}</h2>
                    <span className="review-reason-chip">{t(`reviewReason_${review.reason}`)}</span>
                  </div>
                  <dl className="detail-meta-grid">
                    <div>
                      <dt>{staffStrings.sentimentLabel}</dt>
                      <dd>{detail.staffEvidence.sentiment ?? '—'}</dd>
                    </div>
                    <div>
                      <dt>{staffStrings.confidenceLabel}</dt>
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

              <section className="detail-card" aria-labelledby="review-timeline-heading">
                <h2 id="review-timeline-heading">{t('activityHistoryTitle')}</h2>
                {events.length === 0 ? (
                  <p className="detail-empty-timeline">{t('activityEmpty')}</p>
                ) : (
                  <ol className="timeline-list">
                    {events.map(ev => (
                      <li key={ev.eventId} className="timeline-item" data-tone={toneForGrievanceStatus(ev.status)}>
                        <span className="timeline-dot" aria-hidden>
                          {ev.status === 'CLOSED' ? <CheckCircle2 size={14} /> : <Clock size={14} />}
                        </span>
                        <div className="timeline-content">
                          <time className="timeline-time tabular" dateTime={ev.at}>
                            {formatIstDateTime(ev.at, i18n.language)}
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
              </section>
            </div>

            {/* RIGHT: Decision Panel */}
            <aside className="ops-review-aside">
              <section className="detail-card" aria-labelledby="review-decision-heading">
                <h2 id="review-decision-heading">{staffStrings.decisionPanelHeading}</h2>
                {decisionNotice && (
                  <StatePanel
                    tone={decisionNotice.tone}
                    message={t(decisionNotice.key)}
                    requestId={decisionNotice.requestId}
                    referenceLabel={t('reference')}
                  />
                )}

                {completed ? (
                  <div style={{ display: 'grid', gap: 12 }}>
                    <AppLink to={reviewsPath} navigate={navigate} className="btn-link">
                      <ArrowLeft size={15} aria-hidden />
                      <span>{staffStrings.backToReviews}</span>
                    </AppLink>
                    <AppLink to={`${basePath}/grievances/${g.grievanceId}`} navigate={navigate} className="btn-link secondary">
                      <span>{t('viewFullCaseLink')}</span>
                      <ArrowRight size={15} aria-hidden />
                    </AppLink>
                  </div>
                ) : (
                  <>
                    <Field
                      htmlFor={`review-reason-${review.reviewId}`}
                      label={t('reviewDecisionReasonLabel')}
                      hint={staffStrings.reasonRequiredHint}
                    >
                      <textarea
                        id={`review-reason-${review.reviewId}`}
                        rows={3}
                        placeholder={t('reviewDecisionReasonPlaceholder')}
                        value={reason}
                        disabled={submitting}
                        onChange={e => setReason(e.target.value)}
                      />
                    </Field>

                    {pendingDecision ? (
                      <div className="ops-confirm-box" role="alertdialog" aria-labelledby="confirm-decision-title">
                        <strong id="confirm-decision-title" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                          <ShieldAlert size={16} aria-hidden />
                          <span>
                            {pendingDecision === 'APPROVE' ? t('reviewApproveCta') : t('reviewRejectCta')}
                          </span>
                        </strong>
                        <p className="detail-sim-note" style={{ margin: 0 }}>
                          {pendingDecision === 'APPROVE'
                            ? staffStrings.approveConsequenceNote
                            : staffStrings.rejectConsequenceNote}
                        </p>
                        <div className="ops-actions-row">
                          <ActionButton disabled={submitting} onClick={() => void confirmDecision()}>
                            <CheckCircle2 size={15} aria-hidden />
                            <span>{submitting ? t('reviewSubmitting') : staffStrings.confirmDecisionBtn}</span>
                          </ActionButton>
                          <ActionButton
                            variant="secondary"
                            disabled={submitting}
                            onClick={() => setPendingDecision(null)}
                          >
                            {staffStrings.cancel}
                          </ActionButton>
                        </div>
                      </div>
                    ) : (
                      <div className="ops-actions-col">
                        <ActionButton
                          disabled={submitting}
                          onClick={() => requestDecision('APPROVE')}
                        >
                          <CheckCircle2 size={15} aria-hidden />
                          <span>{t('reviewApproveCta')}</span>
                        </ActionButton>
                        <ActionButton
                          variant="secondary"
                          disabled={submitting}
                          onClick={() => requestDecision('REJECT_RECOMMENDATION')}
                        >
                          <CircleAlert size={15} aria-hidden />
                          <span>{t('reviewRejectCta')}</span>
                        </ActionButton>
                      </div>
                    )}

                    <div style={{ paddingTop: 8, borderTop: '1px solid var(--adm-border)' }}>
                      <AppLink
                        to={`${basePath}/grievances/${g.grievanceId}`}
                        navigate={navigate}
                        className="section-link"
                      >
                        <span>{t('viewFullCaseLink')}</span>
                        <ArrowRight size={15} aria-hidden />
                      </AppLink>
                    </div>
                  </>
                )}
              </section>
            </aside>
          </div>
        </div>
      )}
    </StaffShell>
  )
}
