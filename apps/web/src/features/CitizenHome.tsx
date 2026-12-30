import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  ArrowRight,
  Bell,
  Clock,
  FileText,
  Inbox,
  Plus,
  Search,
} from 'lucide-react'
import { status as statusEnum, type Grievance, type RouteResponse, type SilentReminder } from '@nivaran/contracts'
import { ActionButton } from '../components/ActionButton'
import { CaseRow } from '../components/CaseRow'
import { EmptyState } from '../components/EmptyState'
import { Field } from '../components/Field'
import { LoadingState } from '../components/LoadingState'
import { SectionHeader } from '../components/SectionHeader'
import { StatePanel } from '../components/StatePanel'
import { toneForGrievanceStatus } from '../components/StatusLabel'
import { callApi, errorKeyForCode } from '../lib/api'
import { useAuth } from '../lib/auth'
import type { LocaleKey } from '../lib/locale'
import { AppLink, replaceQueryParam, useLocationSearch } from '../lib/router'

function parseStatusParam(locationSearch: string): string {
  const param = new URLSearchParams(locationSearch).get('status')
  return param && statusEnum.safeParse(param).success ? param : ''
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
  const [drafts, setDrafts] = useState<RouteResponse<'listConversations'>['data']>([])
  const [unreadNotifications, setUnreadNotifications] = useState(0)
  const [reminders, setReminders] = useState<SilentReminder[]>([])

  const [search, setSearch] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState(() => (mode === 'list' ? parseStatusParam(locationSearch) : ''))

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

  useEffect(() => {
    if (mode !== 'home' || !accessToken) return
    const controller = new AbortController()
    void Promise.all([
      callApi({ route: 'listConversations', token: accessToken, input: { limit: 5 }, signal: controller.signal }),
      callApi({ route: 'notifications', token: accessToken, input: { limit: 20 }, signal: controller.signal }),
      callApi({ route: 'silentReminders', token: accessToken, input: { limit: 10 }, signal: controller.signal }),
    ]).then(([cRes, nRes, rRes]) => {
      if (controller.signal.aborted) return
      if (cRes.ok) setDrafts(cRes.data.data)
      if (nRes.ok) setUnreadNotifications(nRes.data.data.filter(n => n.readAt === null).length)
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
        limit: mode === 'home' ? 5 : 20,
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
    updateStatusFilter('')
  }

  const dateFormatter = useMemo(() => new Intl.DateTimeFormat(i18n.language), [i18n.language])
  const hasFilters = mode === 'list' && Boolean(search.trim() || statusFilter)
  const hasAwaitingConfirmation = mode === 'home' && cases.some(item => item.status === 'RESOLVED')

  function formatMeta(item: Grievance): string {
    const parts: string[] = []
    const deptName = item.departmentId ? departments.get(item.departmentId) : undefined
    if (deptName) parts.push(deptName)
    parts.push(`${t('submittedOn')} ${dateFormatter.format(new Date(item.submittedAt))}`)
    if (item.dueAt && item.status !== 'CLOSED') {
      parts.push(`${t('dueOn')} ${dateFormatter.format(new Date(item.dueAt))}`)
    }
    return parts.join(' · ')
  }

  return (
    <div className="citizen-view">
      <div className="view-header">
        <h1>{mode === 'home' ? t('citizenHomeTitle') : t('trackTitle')}</h1>
        {mode === 'list' && (
          <AppLink to="/citizen/new" navigate={navigate} className="btn-link">
            <Plus size={16} aria-hidden />
            <span>{t('newGrievanceCta')}</span>
          </AppLink>
        )}
      </div>

      {mode === 'home' && (
        <>
          <section className="quick-report-card" aria-labelledby="quick-report-heading">
            <div>
              <h2 id="quick-report-heading">{t('quickReportTitle')}</h2>
              <p>{t('quickReportHint')}</p>
            </div>
            <div className="quick-report-actions">
              <AppLink to="/citizen/new" navigate={navigate} className="btn-link">
                <Plus size={16} aria-hidden />
                <span>{t('newGrievanceCta')}</span>
              </AppLink>
            </div>
          </section>

          <div className="admin-kpi-grid" style={{ marginBottom: 16 }}>
            <article className="admin-kpi-card">
              <span className="admin-kpi-label">{t('citizenSummaryActive')}</span>
              <strong className="admin-kpi-value tabular">
                {cases.filter(c => c.status !== 'CLOSED' && c.status !== 'RESOLVED').length}
              </strong>
            </article>
            <article className="admin-kpi-card">
              <span className="admin-kpi-label">{t('citizenSummaryAwaiting')}</span>
              <strong className="admin-kpi-value tabular">
                {cases.filter(c => c.status === 'RESOLVED').length}
              </strong>
            </article>
            <article className="admin-kpi-card">
              <span className="admin-kpi-label">{t('citizenSummaryClosed')}</span>
              <strong className="admin-kpi-value tabular">
                {cases.filter(c => c.status === 'CLOSED').length}
              </strong>
            </article>
            <article className="admin-kpi-card">
              <span className="admin-kpi-label">{t('citizenSummaryUnread')}</span>
              <strong className="admin-kpi-value tabular">{unreadNotifications}</strong>
              <AppLink to="/citizen/notifications" navigate={navigate} className="section-link">
                <Bell size={14} aria-hidden />
                <span>{t('citizenOpenNotifications')}</span>
              </AppLink>
            </article>
          </div>

          {drafts.length > 0 && (
            <section className="detail-card" aria-labelledby="saved-drafts-heading" style={{ marginBottom: 16 }}>
              <h2 id="saved-drafts-heading">{t('savedDraftsTitle')}</h2>
              <ul style={{ listStyle: 'none', padding: 0, margin: '8px 0 0', display: 'grid', gap: 8 }}>
                {drafts.map(d => (
                  <li
                    key={d.conversationId}
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: 10,
                      flexWrap: 'wrap',
                      padding: '8px 10px',
                      borderRadius: 8,
                      border: '1px solid var(--border-subtle, #e4dff0)',
                    }}
                  >
                    <span style={{ fontSize: 13 }}>
                      {d.summaryPreview ?? t('noSummaryYet')} · v{d.draftVersion}
                    </span>
                    <AppLink
                      to={`/citizen/new?conversation=${encodeURIComponent(d.conversationId)}`}
                      navigate={navigate}
                      className="btn-link secondary"
                    >
                      <span>{t('resumeDraftBtn')}</span>
                      <ArrowRight size={14} aria-hidden />
                    </AppLink>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {reminders.length > 0 && (
            <section className="pending-action-card" aria-labelledby="silent-reminders-heading" style={{ marginBottom: 16 }}>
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
        </>
      )}

      {!loading && !error && hasAwaitingConfirmation && (
        <section className="pending-action-card" aria-labelledby="pending-action-heading">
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

      {mode === 'list' && (
        <div className="filter-bar">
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
          <div className="filter-clear-wrap">
            <ActionButton
              variant="secondary"
              disabled={!hasFilters}
              onClick={clearFilters}
            >
              {t('clearFilters')}
            </ActionButton>
          </div>
        </div>
      )}

      {mode === 'home' && (
        <SectionHeader
          title={t('recentCases')}
          action={
            cases.length > 0 ? (
              <AppLink to="/citizen/grievances" navigate={navigate} className="section-link">
                <span>{t('viewAllCases')}</span>
                <ArrowRight size={15} aria-hidden />
              </AppLink>
            ) : undefined
          }
        />
      )}

      {loading && <LoadingState label={t('loadingCases')} rows={mode === 'home' ? 2 : 3} />}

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
          headingLevel={mode === 'list' ? 'h2' : 'h3'}
          action={
            hasFilters ? (
              <ActionButton
                variant="secondary"
                onClick={clearFilters}
              >
                {t('clearFilters')}
              </ActionButton>
            ) : (
              <AppLink to="/citizen/new" navigate={navigate} className="btn-link">
                <FileText size={16} aria-hidden />
                <span>{t('firstReportCta')}</span>
              </AppLink>
            )
          }
        />
      )}

      {!loading && cases.length > 0 && (
        <>
          <div className="case-list">
            {cases.map(item => (
              <CaseRow
                key={item.grievanceId}
                reference={item.reference}
                title={item.summary ?? t('noSummaryYet')}
                statusLabel={t(`status_${item.status}`)}
                statusTone={toneForGrievanceStatus(item.status)}
                meta={formatMeta(item)}
                highlight={item.status === 'RESOLVED'}
                headingLevel={mode === 'list' ? 'h2' : 'h3'}
                detailsLabel={t('caseDetailsLabel')}
                detailsContent={`${item.summary ?? t('noSummaryYet')} · ${t(`priority_${item.priority}`)}`}
                action={
                  <AppLink
                    to={`/citizen/grievances/${item.grievanceId}`}
                    navigate={navigate}
                    className="section-link"
                  >
                    <span>{t('citizenTrackAction')}</span>
                    <ArrowRight size={15} aria-hidden />
                  </AppLink>
                }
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

          {mode === 'list' && nextCursor && (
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
