import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowRight, ClipboardCheck } from 'lucide-react'
import type { RouteResponse } from '@nivaran/contracts'
import { ActionButton } from '../components/ActionButton'
import { EmptyState } from '../components/EmptyState'
import { LoadingState } from '../components/LoadingState'
import { StaffShell } from '../components/StaffShell'
import { StatePanel } from '../components/StatePanel'
import { StatusLabel, toneForGrievanceStatus } from '../components/StatusLabel'
import { callApi, errorKeyForCode } from '../lib/api'
import { useAuth } from '../lib/auth'
import type { LocaleKey } from '../lib/locale'
import { AppLink } from '../lib/router'
import { formatIstDate } from './citizen-format'
import { getStaffPortalStrings } from './staff-portal-locale'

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
  const staffStrings = getStaffPortalStrings(i18n.language)
  const [reviews, setReviews] = useState<ReviewItem[]>([])
  const [nextCursor, setNextCursor] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [departments, setDepartments] = useState<Map<string, string>>(() => new Map())
  const [error, setError] = useState<{ key: LocaleKey; requestId?: string | undefined; isAppend?: boolean } | null>(null)
  const abortRef = useRef<AbortController | null>(null)

  const basePath = role === 'admin' ? '/admin' : '/officer'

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
      input: { limit: 25, ...(cursor ? { cursor } : {}) },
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
      titleBadge={!loading ? <span className="staff-count-pill tabular">{reviews.length}{nextCursor ? '+' : ''}</span> : undefined}
      navigate={navigate}
      onSignOut={onSignOut}
    >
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
        <div className="ops-table-shell">
          <div className="ops-list-head ops-reviews-head" aria-hidden="true">
            <span>{staffStrings.caseColumn}</span>
            <span>{staffStrings.reasonColumn}</span>
            <span>{t('priorityFilterLabel')}</span>
            <span>{staffStrings.statusColumnLabel}</span>
            <span className="ops-col-right">{staffStrings.actionsLabel}</span>
          </div>

          <ul className="ops-row-list">
            {reviews.map(item => {
              const g = item.grievance
              const gDept =
                role === 'admin'
                  ? g.departmentId
                    ? (departments.get(g.departmentId) ?? t('departmentPending'))
                    : t('unassignedLabel')
                  : null
              return (
                <li key={item.reviewId} className="ops-list-row ops-reviews-row">
                  <div className="ops-row-main">
                    <div className="ops-row-id-line">
                      <span className="case-ref tabular">{g.reference}</span>
                      <span className="ops-row-date tabular">
                        {t('submittedOn')} {formatIstDate(g.submittedAt, i18n.language)}
                      </span>
                      {gDept && <span className="ops-row-dept">{gDept}</span>}
                    </div>
                    <strong className="ops-row-title">{g.summary ?? t('noSummaryYet')}</strong>
                  </div>

                  <div className="ops-row-reason">
                    <span className="review-reason-chip">{t(`reviewReason_${item.reason}`)}</span>
                  </div>

                  <div className="ops-row-priority">
                    <span className="ops-priority-pill" data-priority={g.priority}>
                      <span className="ops-priority-dot" aria-hidden="true" />
                      <span>{t(`priority_${g.priority}`)}</span>
                    </span>
                  </div>

                  <div className="ops-row-status">
                    <StatusLabel label={t(`status_${g.status}`)} tone={toneForGrievanceStatus(g.status)} />
                  </div>

                  <div className="ops-row-action">
                    <AppLink
                      to={`${basePath}/reviews/${item.reviewId}`}
                      navigate={navigate}
                      className="ops-view-btn"
                    >
                      <span>{staffStrings.reviewActionBtn}</span>
                      <ArrowRight size={14} aria-hidden />
                    </AppLink>
                  </div>
                </li>
              )
            })}
          </ul>

          {error && (
            <div className="load-more-error">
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
            </div>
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
