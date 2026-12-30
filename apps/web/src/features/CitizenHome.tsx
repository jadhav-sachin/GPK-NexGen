import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  ArrowRight,
  Bell,
  CheckCircle2,
  Clock,
  FileEdit,
  FileText,
  FolderOpen,
  Inbox,
  Plus,
  Search,
} from 'lucide-react'
import { status as statusEnum, type Grievance, type Notification, type RouteResponse, type SilentReminder } from '@nivaran/contracts'
import { ActionButton } from '../components/ActionButton'
import { CitizenGrievanceCard } from '../components/CitizenGrievanceCard'
import { EmptyState } from '../components/EmptyState'
import { Field } from '../components/Field'
import { LoadingState } from '../components/LoadingState'
import { StatePanel } from '../components/StatePanel'
import { callApi, errorKeyForCode } from '../lib/api'
import { useAuth } from '../lib/auth'
import type { LocaleKey } from '../lib/locale'
import { AppLink, replaceQueryParam, useLocationSearch } from '../lib/router'
import { formatIstDateTime } from './citizen-format'

type SortKey = 'newest' | 'oldest' | 'urgency'

const PRIORITY_RANK: Record<Grievance['priority'], number> = {
  CRITICAL: 4,
  HIGH: 3,
  MEDIUM: 2,
  LOW: 1,
}

function parseStatusParam(locationSearch: string): string {
  const param = new URLSearchParams(locationSearch).get('status')
  return param && statusEnum.safeParse(param).success ? param : ''
}

function notifTextKey(key: Notification['key']): LocaleKey {
  return `notif_${key.replace('.', '_')}` as LocaleKey
}

function CivicSkylineSvg() {
  return (
    <svg
      className="cz-skyline-art"
      viewBox="0 0 360 150"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="czSkyGrad" x1="0" y1="0" x2="360" y2="150" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#A855F7" stopOpacity="0.24" />
          <stop offset="100%" stopColor="#42116F" stopOpacity="0.14" />
        </linearGradient>
      </defs>
      <ellipse cx="220" cy="128" rx="132" ry="18" fill="#F2EAFF" />
      <rect x="28" y="88" width="38" height="44" rx="4" fill="#EDE4FC" />
      <rect x="74" y="60" width="48" height="72" rx="5" fill="#E3D2FA" />
      <rect x="130" y="34" width="54" height="98" rx="6" fill="url(#czSkyGrad)" />
      <path d="M194 132V70C194 55 206 44 221 44C236 44 248 55 248 70V132H194Z" fill="#DFCCFA" />
      <rect x="218" y="28" width="6" height="18" rx="3" fill="#8438D1" fillOpacity="0.45" />
      <rect x="256" y="54" width="42" height="78" rx="5" fill="#E8DAFB" />
      <rect x="306" y="78" width="34" height="54" rx="4" fill="#F0E7FC" />
      <rect x="86" y="74" width="8" height="8" rx="2" fill="#FFFFFF" fillOpacity="0.8" />
      <rect x="102" y="74" width="8" height="8" rx="2" fill="#FFFFFF" fillOpacity="0.8" />
      <rect x="86" y="92" width="8" height="8" rx="2" fill="#FFFFFF" fillOpacity="0.8" />
      <rect x="102" y="92" width="8" height="8" rx="2" fill="#FFFFFF" fillOpacity="0.8" />
      <rect x="144" y="52" width="9" height="9" rx="2" fill="#FFFFFF" fillOpacity="0.72" />
      <rect x="161" y="52" width="9" height="9" rx="2" fill="#FFFFFF" fillOpacity="0.72" />
      <rect x="144" y="72" width="9" height="9" rx="2" fill="#FFFFFF" fillOpacity="0.72" />
      <rect x="161" y="72" width="9" height="9" rx="2" fill="#FFFFFF" fillOpacity="0.72" />
      <rect x="268" y="70" width="7" height="7" rx="2" fill="#FFFFFF" fillOpacity="0.75" />
      <rect x="281" y="70" width="7" height="7" rx="2" fill="#FFFFFF" fillOpacity="0.75" />
      <path d="M16 132H344" stroke="#CBB4F0" strokeWidth="2" strokeLinecap="round" />
    </svg>
  )
}

export function CitizenCasesView({
  mode,
  navigate,
}: {
  mode: 'home' | 'list'
  navigate: (to: string, replace?: boolean) => void
}) {
  const { t, i18n } = useTranslation()
  const { accessToken, clearAuth } = useAuth()
  const locationSearch = useLocationSearch()
  const [cases, setCases] = useState<Grievance[]>([])
  const [nextCursor, setNextCursor] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState<{ key: LocaleKey; requestId?: string | undefined; isAppend?: boolean } | null>(null)
  const [departments, setDepartments] = useState<Map<string, string>>(() => new Map())
  const [categories, setCategories] = useState<Map<string, string>>(() => new Map())
  const [drafts, setDrafts] = useState<RouteResponse<'listConversations'>['data']>([])
  const [showAllDrafts, setShowAllDrafts] = useState(false)
  const [notifications, setNotifications] = useState<Notification[]>([])
  const [reminders, setReminders] = useState<SilentReminder[]>([])

  const [search, setSearch] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState(() => (mode === 'list' ? parseStatusParam(locationSearch) : ''))
  const [sortBy, setSortBy] = useState<SortKey>('newest')

  const activeRequest = useRef<AbortController | null>(null)

  useEffect(() => {
    if (mode !== 'list') {
      setSearch('')
      setDebouncedSearch('')
      setStatusFilter('')
    } else {
      setStatusFilter(parseStatusParam(locationSearch))
    }
  }, [mode, locationSearch])

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(search.trim()), 250)
    return () => window.clearTimeout(timer)
  }, [search])

  useEffect(() => {
    setDepartments(new Map())
    setCategories(new Map())
    if (!accessToken) return
    const controller = new AbortController()
    void Promise.all([
      callApi({ route: 'departments', token: accessToken, input: { limit: 100 }, signal: controller.signal }),
      callApi({ route: 'categories', token: accessToken, input: { limit: 100 }, signal: controller.signal }),
    ]).then(([dRes, cRes]) => {
      if (controller.signal.aborted) return
      if (dRes.ok) {
        const dMap = new Map<string, string>()
        for (const d of dRes.data.data) dMap.set(d.departmentId, d.departmentName)
        setDepartments(dMap)
      }
      if (cRes.ok) {
        const cMap = new Map<string, string>()
        for (const c of cRes.data.data) cMap.set(c.categoryId, `${c.category} ${c.subcategory}`)
        setCategories(cMap)
      }
    })
    return () => controller.abort()
  }, [accessToken])

  useEffect(() => {
    if (mode !== 'home' || !accessToken) return
    const controller = new AbortController()
    void Promise.all([
      callApi({ route: 'listConversations', token: accessToken, input: { limit: 20 }, signal: controller.signal }),
      callApi({ route: 'notifications', token: accessToken, input: { limit: 20 }, signal: controller.signal }),
      callApi({ route: 'silentReminders', token: accessToken, input: { limit: 10 }, signal: controller.signal }),
    ]).then(([cRes, nRes, rRes]) => {
      if (controller.signal.aborted) return
      if (cRes.ok) setDrafts(cRes.data.data)
      if (nRes.ok) setNotifications(nRes.data.data)
      if (rRes.ok) setReminders(rRes.data.data)
    })
    return () => controller.abort()
  }, [mode, accessToken])

  const loadPage = useCallback(async (cursor?: string) => {
    if (!accessToken) return
    const isAppend = Boolean(cursor)
    if (!isAppend) {
      activeRequest.current?.abort()
      setLoadingMore(false)
      setCases([])
      setNextCursor(null)
    }
    const controller = new AbortController()
    activeRequest.current = controller
    if (isAppend) setLoadingMore(true)
    else setLoading(true)
    setError(null)

    const res = await callApi({
      route: 'grievances',
      token: accessToken,
      signal: controller.signal,
      input: {
        limit: 20,
        ...(cursor ? { cursor } : {}),
        ...(mode === 'list' && statusFilter ? { status: statusEnum.parse(statusFilter) } : {}),
        ...(mode === 'list' && debouncedSearch ? { search: debouncedSearch } : {}),
      },
    })
    if (controller.signal.aborted) return
    if (isAppend) setLoadingMore(false)
    else setLoading(false)

    if (!res.ok) {
      if (res.code === 'UNAUTHENTICATED') {
        clearAuth(true)
        navigate('/sign-in', true)
        return
      }
      setError({ key: errorKeyForCode(res.code), requestId: res.requestId, isAppend })
      return
    }
    setCases(prev => {
      if (!isAppend) return res.data.data
      const seen = new Set(prev.map(item => item.grievanceId))
      const uniqueNew = res.data.data.filter(item => !seen.has(item.grievanceId))
      return [...prev, ...uniqueNew]
    })
    setNextCursor(res.data.meta.nextCursor)
  }, [accessToken, mode, statusFilter, debouncedSearch, clearAuth, navigate])

  useEffect(() => {
    void loadPage()
    return () => activeRequest.current?.abort()
  }, [loadPage])

  function updateStatusFilter(nextStatus: string) {
    setStatusFilter(nextStatus)
    if (mode !== 'list') return
    replaceQueryParam('status', nextStatus)
  }

  function clearFilters() {
    setSearch('')
    setDebouncedSearch('')
    setSortBy('newest')
    updateStatusFilter('')
  }

  const hasFilters = mode === 'list' && Boolean(search.trim() || statusFilter)
  const unreadNotifications = useMemo(
    () => notifications.filter(n => n.readAt === null).length,
    [notifications],
  )

  const meaningfulDrafts = useMemo(
    () =>
      drafts
        .filter(d => Boolean(d.summaryPreview && d.summaryPreview.trim().length > 0))
        .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt)),
    [drafts],
  )
  const visibleDrafts = showAllDrafts ? meaningfulDrafts : meaningfulDrafts.slice(0, 3)

  const homeCases = useMemo(() => {
    return [...cases]
      .sort((a, b) => {
        const aAction = a.status === 'RESOLVED' ? 1 : 0
        const bAction = b.status === 'RESOLVED' ? 1 : 0
        if (aAction !== bAction) return bAction - aAction
        return Date.parse(b.submittedAt) - Date.parse(a.submittedAt)
      })
      .slice(0, 5)
  }, [cases])

  const sortedListCases = useMemo(() => {
    const copy = [...cases]
    if (sortBy === 'oldest') {
      return copy.sort((a, b) => Date.parse(a.submittedAt) - Date.parse(b.submittedAt))
    }
    if (sortBy === 'urgency') {
      return copy.sort((a, b) => {
        const diff = PRIORITY_RANK[b.priority] - PRIORITY_RANK[a.priority]
        return diff !== 0 ? diff : Date.parse(b.submittedAt) - Date.parse(a.submittedAt)
      })
    }
    return copy.sort((a, b) => Date.parse(b.submittedAt) - Date.parse(a.submittedAt))
  }, [cases, sortBy])

  const activeCount = cases.filter(c => c.status !== 'CLOSED' && c.status !== 'RESOLVED').length
  const awaitingCount = cases.filter(c => c.status === 'RESOLVED').length
  const closedCount = cases.filter(c => c.status === 'CLOSED').length

  if (mode === 'home') {
    return (
      <div className="citizen-view">
        <section className="cz-welcome-banner" aria-labelledby="citizen-welcome-title">
          <div className="cz-welcome-copy">
            <span className="cz-welcome-eyebrow">{t('citizenWelcomeEyebrow')}</span>
            <h1 id="citizen-welcome-title">{t('citizenWelcomeTitle')}</h1>
            <p>{t('citizenWelcomeSubtitle')}</p>
            <div className="cz-welcome-actions">
              <AppLink to="/citizen/new" navigate={navigate} className="cz-btn-primary">
                <Plus size={18} aria-hidden />
                <span>{t('newGrievanceCta')}</span>
              </AppLink>
            </div>
          </div>
          <CivicSkylineSvg />
        </section>

        <div className="cz-stats-grid" role="region" aria-label={t('citizenHomeTitle')}>
          <AppLink to="/citizen/grievances" navigate={navigate} className="cz-stat-card">
            <span className="cz-stat-icon" aria-hidden="true">
              <FolderOpen size={20} />
            </span>
            <div className="cz-stat-body">
              <span className="cz-stat-value">{activeCount}</span>
              <span className="cz-stat-label">{t('citizenSummaryActiveFull')}</span>
            </div>
          </AppLink>

          <AppLink to="/citizen/grievances?status=RESOLVED" navigate={navigate} className="cz-stat-card">
            <span className="cz-stat-icon" data-tone="warn" aria-hidden="true">
              <Clock size={20} />
            </span>
            <div className="cz-stat-body">
              <span className="cz-stat-value">{awaitingCount}</span>
              <span className="cz-stat-label">{t('citizenSummaryAwaiting')}</span>
            </div>
          </AppLink>

          <AppLink to="/citizen/grievances?status=CLOSED" navigate={navigate} className="cz-stat-card">
            <span className="cz-stat-icon" data-tone="success" aria-hidden="true">
              <CheckCircle2 size={20} />
            </span>
            <div className="cz-stat-body">
              <span className="cz-stat-value">{closedCount}</span>
              <span className="cz-stat-label">{t('citizenSummaryClosedFull')}</span>
            </div>
          </AppLink>

          <AppLink to="/citizen/notifications" navigate={navigate} className="cz-stat-card">
            <span className="cz-stat-icon" data-tone="info" aria-hidden="true">
              <Bell size={20} />
            </span>
            <div className="cz-stat-body">
              <span className="cz-stat-value">{unreadNotifications}</span>
              <span className="cz-stat-label">{t('citizenSummaryUnread')}</span>
            </div>
          </AppLink>
        </div>

        {!loading && !error && awaitingCount > 0 && (
          <section className="pending-action-card" aria-labelledby="pending-action-heading" style={{ marginBottom: 18 }}>
            <div className="pending-action-copy">
              <Clock size={18} aria-hidden />
              <div>
                <h2 id="pending-action-heading">{t('pendingActionHeading')}</h2>
                <p>{t('pendingActionBody')}</p>
              </div>
            </div>
            <AppLink
              to="/citizen/grievances?status=RESOLVED"
              navigate={navigate}
              className="btn-link secondary"
            >
              <span>{t('viewPendingCta')}</span>
              <ArrowRight size={16} aria-hidden />
            </AppLink>
          </section>
        )}

        {reminders.length > 0 && (
          <section className="pending-action-card" aria-labelledby="silent-reminders-heading" style={{ marginBottom: 18 }}>
            <div className="pending-action-copy">
              <Clock size={18} aria-hidden />
              <div>
                <h2 id="silent-reminders-heading">{t('silentRemindersTitle')}</h2>
                <p>{t('silentNeverClosesNote')}</p>
              </div>
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {reminders.slice(0, 3).map(r => (
                <AppLink
                  key={r.reminderId}
                  to={`/citizen/grievances/${r.grievanceId}`}
                  navigate={navigate}
                  className="btn-link secondary"
                >
                  <span>{r.reference}</span>
                  <ArrowRight size={14} aria-hidden />
                </AppLink>
              ))}
            </div>
          </section>
        )}

        <div className="cz-home-grid">
          <div className="cz-home-col">
            <div className="cz-card-head">
              <h2>{t('recentCases')}</h2>
              {cases.length > 0 && (
                <AppLink to="/citizen/grievances" navigate={navigate} className="cz-link-inline">
                  <span>{t('viewAllCases')}</span>
                  <ArrowRight size={14} aria-hidden />
                </AppLink>
              )}
            </div>

            {loading && <LoadingState label={t('loadingCases')} rows={2} />}

            {!loading && error && cases.length === 0 && (
              <StatePanel
                tone="error"
                message={t(error.key)}
                requestId={error.requestId}
                referenceLabel={t('reference')}
                action={<ActionButton onClick={() => void loadPage()}>{t('retry')}</ActionButton>}
              />
            )}

            {!loading && !error && cases.length === 0 && (
              <EmptyState
                icon={<Inbox size={26} />}
                title={t('emptyCasesTitle')}
                description={t('emptyCases')}
                headingLevel="h3"
                action={
                  <AppLink to="/citizen/new" navigate={navigate} className="cz-btn-primary">
                    <FileText size={16} aria-hidden />
                    <span>{t('firstReportCta')}</span>
                  </AppLink>
                }
              />
            )}

            {!loading && homeCases.length > 0 && (
              <div className="cz-case-list">
                {homeCases.map(item => (
                  <CitizenGrievanceCard
                    key={item.grievanceId}
                    item={item}
                    departmentName={item.departmentId ? departments.get(item.departmentId) : undefined}
                    categoryLabel={item.categoryId ? (categories.get(item.categoryId) ?? '') : ''}
                    navigate={navigate}
                  />
                ))}
              </div>
            )}
          </div>

          <aside className="cz-home-col">
            <section className="cz-card" aria-labelledby="continue-draft-heading">
              <div className="cz-card-head">
                <h2 id="continue-draft-heading">{t('continueDraftTitle')}</h2>
                {meaningfulDrafts.length > 3 && (
                  <button
                    type="button"
                    className="cz-link-inline"
                    onClick={() => setShowAllDrafts(prev => !prev)}
                  >
                    {showAllDrafts
                      ? t('showFewerDrafts')
                      : t('viewAllDrafts', { count: meaningfulDrafts.length })}
                  </button>
                )}
              </div>

              {meaningfulDrafts.length === 0 ? (
                <p className="detail-empty-timeline">{t('savedDraftsEmpty')}</p>
              ) : (
                <ul className="cz-draft-list">
                  {visibleDrafts.map(d => (
                    <li key={d.conversationId}>
                      <AppLink
                        to={`/citizen/new?conversation=${encodeURIComponent(d.conversationId)}`}
                        navigate={navigate}
                        className="cz-draft-item"
                      >
                        <div className="cz-draft-text">
                          <span className="cz-draft-title">{d.summaryPreview}</span>
                          <span className="cz-draft-meta">
                            {t('citizenDraftSavedLabel')} · {formatIstDateTime(d.updatedAt, i18n.language)}
                          </span>
                        </div>
                        <FileEdit size={16} aria-hidden />
                      </AppLink>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className="cz-card" aria-labelledby="recent-updates-heading">
              <div className="cz-card-head">
                <h2 id="recent-updates-heading">{t('recentUpdatesTitle')}</h2>
                <AppLink to="/citizen/notifications" navigate={navigate} className="cz-link-inline">
                  <span>{t('viewAllCases')}</span>
                  <ArrowRight size={14} aria-hidden />
                </AppLink>
              </div>

              {notifications.length === 0 ? (
                <p className="detail-empty-timeline">{t('noRecentUpdates')}</p>
              ) : (
                <ul className="cz-mini-feed">
                  {notifications.slice(0, 3).map(n => (
                    <li key={n.notificationId}>
                      <AppLink
                        to={`/citizen/grievances/${n.parameters.grievanceId}`}
                        navigate={navigate}
                        className={`cz-mini-feed-item ${n.readAt === null ? 'is-unread' : ''}`}
                      >
                        <span className="cz-mini-dot" aria-hidden="true" />
                        <span className="cz-mini-text">
                          {t(notifTextKey(n.key))}
                          <span className="cz-mini-time tabular">
                            {formatIstDateTime(n.createdAt, i18n.language)}
                          </span>
                        </span>
                      </AppLink>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </aside>
        </div>
      </div>
    )
  }

  return (
    <div className="citizen-view">
      <div className="view-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <h1>{t('trackTitle')}</h1>
          {!loading && <span className="cz-count-pill">{cases.length}</span>}
        </div>
        <AppLink to="/citizen/new" navigate={navigate} className="cz-btn-primary">
          <Plus size={16} aria-hidden />
          <span>{t('newGrievanceCta')}</span>
        </AppLink>
      </div>

      <div className="cz-filter-bar">
        <Field htmlFor="case-search" label={t('searchLabel')} className="filter-field-search">
          <div className="input-with-icon">
            <Search size={16} aria-hidden />
            <input
              id="case-search"
              type="search"
              placeholder={t('searchPlaceholder')}
              value={search}
              onChange={e => setSearch(e.target.value)}
            />
          </div>
        </Field>
        <Field htmlFor="case-status" label={t('statusFilterLabel')}>
          <select
            id="case-status"
            value={statusFilter}
            onChange={e => updateStatusFilter(e.target.value)}
          >
            <option value="">{t('allStatuses')}</option>
            {statusEnum.options.map(s => (
              <option key={s} value={s}>{t(`status_${s}`)}</option>
            ))}
          </select>
        </Field>
        <Field htmlFor="case-sort" label={t('sortLabel')}>
          <select
            id="case-sort"
            value={sortBy}
            onChange={e => setSortBy(e.target.value as SortKey)}
          >
            <option value="newest">{t('sortNewest')}</option>
            <option value="oldest">{t('sortOldest')}</option>
            <option value="urgency">{t('sortUrgency')}</option>
          </select>
        </Field>
        <div className="filter-clear-wrap">
          <ActionButton
            variant="secondary"
            disabled={!hasFilters && sortBy === 'newest'}
            onClick={clearFilters}
          >
            {t('clearFilters')}
          </ActionButton>
        </div>
      </div>

      {loading && <LoadingState label={t('loadingCases')} rows={3} />}

      {!loading && error && cases.length === 0 && (
        <StatePanel
          tone="error"
          message={t(error.key)}
          requestId={error.requestId}
          referenceLabel={t('reference')}
          action={<ActionButton onClick={() => void loadPage()}>{t('retry')}</ActionButton>}
        />
      )}

      {!loading && !error && cases.length === 0 && (
        <EmptyState
          icon={hasFilters ? <Search size={24} /> : <Inbox size={24} />}
          title={hasFilters ? t('emptyFilteredTitle') : t('emptyCasesTitle')}
          description={hasFilters ? t('emptyFiltered') : t('emptyCases')}
          headingLevel="h2"
          action={
            hasFilters ? (
              <ActionButton variant="secondary" onClick={clearFilters}>
                {t('clearFilters')}
              </ActionButton>
            ) : (
              <AppLink to="/citizen/new" navigate={navigate} className="cz-btn-primary">
                <FileText size={16} aria-hidden />
                <span>{t('firstReportCta')}</span>
              </AppLink>
            )
          }
        />
      )}

      {!loading && sortedListCases.length > 0 && (
        <>
          <div className="cz-case-list">
            {sortedListCases.map(item => (
              <CitizenGrievanceCard
                key={item.grievanceId}
                item={item}
                departmentName={item.departmentId ? departments.get(item.departmentId) : undefined}
                categoryLabel={item.categoryId ? (categories.get(item.categoryId) ?? '') : ''}
                headingLevel="h2"
                navigate={navigate}
              />
            ))}
          </div>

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
                {loadingMore ? t('loadingMoreCases') : t('loadMoreCases')}
              </ActionButton>
            </div>
          )}
        </>
      )}
    </div>
  )
}
