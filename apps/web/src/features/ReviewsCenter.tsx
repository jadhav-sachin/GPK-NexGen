import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowRight, CheckCircle2, ClipboardCheck } from 'lucide-react'
import type { RouteResponse } from '@nivaran/contracts'
import { ActionButton } from '../components/ActionButton'
import { EmptyState } from '../components/EmptyState'
import { Field } from '../components/Field'
import { LoadingState } from '../components/LoadingState'
import { StaffShell } from '../components/StaffShell'
import { StatePanel } from '../components/StatePanel'
import { StatusLabel, toneForGrievanceStatus } from '../components/StatusLabel'
import { callApi, errorKeyForCode } from '../lib/api'
import { useAuth } from '../lib/auth'
import type { LocaleKey } from '../lib/locale'
import { AppLink } from '../lib/router'

type ReviewItem = RouteResponse<'reviews'>['data'][number]

export function ReviewsCenterView({
  role,
  navigate,
  onSignOut,
}: {
  role: 'officer' | 'admin'
  navigate: (to: string, replace?: boolean) => void
  onSignOut: () => Promise<void>
}) {
  const { t, i18n } = useTranslation()
  const { session, accessToken, clearAuth } = useAuth()
  const [reviews, setReviews] = useState<ReviewItem[]>([])
  const [nextCursor, setNextCursor] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [departments, setDepartments] = useState<Map<string, string>>(() => new Map())
  const [reasons, setReasons] = useState<Record<string, string>>({})
  const [submittingId, setSubmittingId] = useState<string | null>(null)
  const [error, setError] = useState<{ key: LocaleKey; requestId?: string | undefined; isAppend?: boolean } | null>(null)
  const [actionNotice, setActionNotice] = useState<{ tone: 'info' | 'error'; key: LocaleKey; requestId?: string | undefined } | null>(null)
  const retryKeysRef = useRef<Map<string, string>>(new Map())
  const abortRef = useRef<AbortController | null>(null)

  const basePath = role === 'admin' ? '/admin' : '/officer'
  const dateFormatter = useMemo(
    () => new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium' }),
    [i18n.language],
  )

  useEffect(() => {
    setDepartments(new Map())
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
    return () => controller.abort()
  }, [accessToken])

  const loadPage = useCallback(async (cursor?: string) => {
    if (!accessToken) return
    const isAppend = Boolean(cursor)
    if (!isAppend) {
      abortRef.current?.abort()
      setLoadingMore(false)
    }
    const controller = new AbortController()
    abortRef.current = controller
    if (isAppend) setLoadingMore(true)
    else setLoading(true)
    setError(null)

    const res = await callApi({
      route: 'reviews',
      token: accessToken,
      signal: controller.signal,
      input: { limit: 20, ...(cursor ? { cursor } : {}) },
    })
    if (controller.signal.aborted) return
    if (isAppend) setLoadingMore(false)
    else setLoading(false)

    if (!res.ok) {
      if (res.code === 'UNAUTHENTICATED') {
        clearAuth(true)
        navigate(`/sign-in?returnTo=${encodeURIComponent(window.location.pathname)}`, true)
        return
      }
      setError({ key: errorKeyForCode(res.code), requestId: res.requestId, isAppend })
      return
    }
    setReviews(prev => {
      if (!isAppend) return res.data.data
      const seen = new Set(prev.map(r => r.reviewId))
      return [...prev, ...res.data.data.filter(r => !seen.has(r.reviewId))]
    })
    setNextCursor(res.data.meta.nextCursor)
  }, [accessToken, clearAuth, navigate])

  useEffect(() => {
    void loadPage()
    return () => abortRef.current?.abort()
  }, [loadPage])

  async function submitDecision(item: ReviewItem, decision: 'APPROVE' | 'REJECT_RECOMMENDATION') {
    if (!accessToken || submittingId) return
    const reasonText = (reasons[item.reviewId] ?? '').trim()
    if (!reasonText) {
      setActionNotice({ tone: 'error', key: 'reviewDecisionReasonRequired' })
      return
    }
    const cacheKey = `${item.reviewId}:${item.version}:${decision}:${reasonText}`
    let idempotencyKey = retryKeysRef.current.get(cacheKey)
    if (!idempotencyKey) {
      idempotencyKey = crypto.randomUUID()
      retryKeysRef.current.set(cacheKey, idempotencyKey)
    }
    setSubmittingId(item.reviewId)
    setActionNotice(null)

    const res = await callApi({
      route: 'decide',
      params: { id: item.reviewId },
      token: accessToken,
      input: {
        decision,
        reason: reasonText,
        expectedVersion: item.version,
        idempotencyKey,
      },
    })
    setSubmittingId(null)

    if (!res.ok) {
      if (res.code === 'UNAUTHENTICATED') {
        clearAuth(true)
        navigate(`/sign-in?returnTo=${encodeURIComponent(window.location.pathname)}`, true)
        return
      }
      if (res.code === 'CONFLICT') {
        retryKeysRef.current.delete(cacheKey)
        setActionNotice({ tone: 'error', key: 'actionConflictReloaded', requestId: res.requestId })
        void loadPage()
        return
      }
      setActionNotice({ tone: 'error', key: errorKeyForCode(res.code), requestId: res.requestId })
      return
    }
    retryKeysRef.current.delete(cacheKey)
    setReviews(prev => prev.filter(r => r.reviewId !== item.reviewId))
    setActionNotice({ tone: 'info', key: 'reviewDecisionSaved' })
  }

  const deptName =
    role === 'admin'
      ? t('allDepartments')
      : session?.profile.departmentId
        ? (departments.get(session.profile.departmentId) ?? t('departmentPending'))
        : t('unassignedLabel')

  return (
    <StaffShell
      role={role}
      active="reviews"
      deptName={deptName}
      title={t('reviewsTitle')}
      subtitle={t('reviewsSubtitle')}
      navigate={navigate}
      onSignOut={onSignOut}
    >
      {actionNotice && (
        <StatePanel
          tone={actionNotice.tone}
          message={t(actionNotice.key)}
          requestId={actionNotice.requestId}
          referenceLabel={t('reference')}
        />
      )}

      {loading && <LoadingState label={t('loadingReviews')} rows={3} />}

      {!loading && error && reviews.length === 0 && (
        <StatePanel
          tone="error"
          message={t(error.key)}
          requestId={error.requestId}
          referenceLabel={t('reference')}
          action={<ActionButton onClick={() => void loadPage()}>{t('retry')}</ActionButton>}
        />
      )}

      {!loading && !error && reviews.length === 0 && (
        <EmptyState
          icon={<ClipboardCheck size={24} />}
          title={t('reviewsEmptyTitle')}
          description={t('reviewsEmpty')}
          headingLevel="h2"
        />
      )}

      {!loading && reviews.length > 0 && (
        <div className="ops-card-list">
          {reviews.map(item => {
            const g = item.grievance
            const gDept = g.departmentId
              ? (departments.get(g.departmentId) ?? t('departmentPending'))
              : t('unassignedLabel')
            const isBusy = submittingId === item.reviewId
            return (
              <article key={item.reviewId} className="ops-card">
                <div className="ops-card-header">
                  <div className="ops-card-refs">
                    <span className="case-ref tabular">{g.reference}</span>
                    <span className="review-reason-chip">{t(`reviewReason_${item.reason}`)}</span>
                    <span className="detail-priority-chip">{t(`priority_${g.priority}`)}</span>
                  </div>
                  <StatusLabel label={t(`status_${g.status}`)} tone={toneForGrievanceStatus(g.status)} />
                </div>

                <h2>{g.summary ?? t('noSummaryYet')}</h2>
                <div className="ops-meta-row">
                  <span>{t('departmentLabel')}: <strong>{gDept}</strong></span>
                  <span className="tabular">{t('submittedOn')}: {dateFormatter.format(new Date(g.submittedAt))}</span>
                </div>

                <Field htmlFor={`review-reason-${item.reviewId}`} label={t('reviewDecisionReasonLabel')}>
                  <textarea
                    id={`review-reason-${item.reviewId}`}
                    rows={2}
                    placeholder={t('reviewDecisionReasonPlaceholder')}
                    value={reasons[item.reviewId] ?? ''}
                    onChange={e => setReasons(prev => ({ ...prev, [item.reviewId]: e.target.value }))}
                  />
                </Field>

                <div className="ops-actions-row">
                  <ActionButton disabled={isBusy} onClick={() => void submitDecision(item, 'APPROVE')}>
                    <CheckCircle2 size={15} aria-hidden />
                    <span>{isBusy ? t('reviewSubmitting') : t('reviewApproveCta')}</span>
                  </ActionButton>
                  <ActionButton
                    variant="secondary"
                    disabled={isBusy}
                    onClick={() => void submitDecision(item, 'REJECT_RECOMMENDATION')}
                  >
                    {t('reviewRejectCta')}
                  </ActionButton>
                  <AppLink
                    to={`${basePath}/grievances/${g.grievanceId}`}
                    navigate={navigate}
                    className="section-link"
                  >
                    <span>{t('viewFullCaseLink')}</span>
                    <ArrowRight size={15} aria-hidden />
                  </AppLink>
                </div>
              </article>
            )
          })}

          {error && (
            <StatePanel
              tone="error"
              message={t(error.key)}
              requestId={error.requestId}
              referenceLabel={t('reference')}
              action={
                <ActionButton onClick={() => void loadPage(error.isAppend ? (nextCursor ?? undefined) : undefined)}>
                  {t('retry')}
                </ActionButton>
              }
            />
          )}

          {nextCursor && (
            <div className="load-more-wrap">
              <ActionButton
                variant="secondary"
                disabled={loadingMore}
                onClick={() => void loadPage(nextCursor)}
              >
                {loadingMore ? t('loadingMoreCases') : t('loadMoreReviews')}
              </ActionButton>
            </div>
          )}
        </div>
      )}
    </StaffShell>
  )
}
