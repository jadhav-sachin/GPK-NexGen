import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  ArrowRight,
  Building2,
  Inbox,
  ListChecks,
  LogOut,
  Search,
} from 'lucide-react'
import { priority as priorityEnum, status as statusEnum, type Grievance } from '@nivaran/contracts'
import { ActionButton } from '../components/ActionButton'
import { BrandMark } from '../components/BrandMark'
import { EmptyState } from '../components/EmptyState'
import { Field } from '../components/Field'
import { LoadingState } from '../components/LoadingState'
import { LocaleMenu } from '../components/LocaleMenu'
import { StatePanel } from '../components/StatePanel'
import { StatusLabel, toneForGrievanceStatus } from '../components/StatusLabel'
import { callApi, errorKeyForCode } from '../lib/api'
import { useAuth } from '../lib/auth'
import type { LocaleKey } from '../lib/locale'
import { AppLink, replaceQueryParam, useLocationSearch } from '../lib/router'

function parseStatusParam(locationSearch: string): string {
  const param = new URLSearchParams(locationSearch).get('status')
  return param && statusEnum.safeParse(param).success ? param : ''
}

function parsePriorityParam(locationSearch: string): string {
  const param = new URLSearchParams(locationSearch).get('priority')
  return param && priorityEnum.safeParse(param).success ? param : ''
}

function parseSearchParam(locationSearch: string): string {
  return (new URLSearchParams(locationSearch).get('search') ?? '').trim().slice(0, 120)
}

function buildQueueQuery(status: string, priority: string, search: string): string {
  const params = new URLSearchParams()
  if (status) params.set('status', status)
  if (priority) params.set('priority', priority)
  const trimmed = search.trim().slice(0, 120)
  if (trimmed) params.set('search', trimmed)
  return params.toString()
}

function useIsCompactQueue(): boolean {
  const query = '(max-width: 1024px)'
  const [compact, setCompact] = useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia(query).matches
      : false,
  )

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return
    const media = window.matchMedia(query)
    const sync = () => setCompact(media.matches)
    sync()
    media.addEventListener('change', sync)
    return () => media.removeEventListener('change', sync)
  }, [])

  return compact
}

export function OfficerQueueView({
  navigate,
  onSignOut,
}: {
  navigate: (to: string, replace?: boolean) => void
  onSignOut: () => Promise<void>
}) {
  const { t, i18n } = useTranslation()
  const { session, accessToken, clearAuth } = useAuth()
  const locationSearch = useLocationSearch()

  const [cases, setCases] = useState<Grievance[]>([])
  const [nextCursor, setNextCursor] = useState<string | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState<{ key: LocaleKey; requestId?: string | undefined; isAppend?: boolean } | null>(null)
  const [departments, setDepartments] = useState<Map<string, string>>(() => new Map())
  const [categories, setCategories] = useState<Map<string, string>>(() => new Map())

  const [search, setSearch] = useState(() => parseSearchParam(locationSearch))
  const [debouncedSearch, setDebouncedSearch] = useState(() => parseSearchParam(locationSearch))
  const [statusFilter, setStatusFilter] = useState(() => parseStatusParam(locationSearch))
  const [priorityFilter, setPriorityFilter] = useState(() => parsePriorityParam(locationSearch))
  const isCompactQueue = useIsCompactQueue()

  const activeRequest = useRef<AbortController | null>(null)

  useEffect(() => {
    setStatusFilter(parseStatusParam(locationSearch))
    setPriorityFilter(parsePriorityParam(locationSearch))
    const urlSearch = parseSearchParam(locationSearch)
    setSearch(prev => (prev.trim() === urlSearch ? prev : urlSearch))
    setDebouncedSearch(urlSearch)
  }, [locationSearch])

  useEffect(() => {
    const trimmed = search.trim().slice(0, 120)
    const timer = window.setTimeout(() => {
      setDebouncedSearch(trimmed)
      if (parseSearchParam(window.location.search) !== trimmed) {
        replaceQueryParam('search', trimmed)
      }
    }, 250)
    return () => window.clearTimeout(timer)
  }, [search])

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
        ...(statusFilter ? { status: statusEnum.parse(statusFilter) } : {}),
        ...(priorityFilter ? { priority: priorityEnum.parse(priorityFilter) } : {}),
        ...(debouncedSearch ? { search: debouncedSearch } : {}),
      },
    })
    if (controller.signal.aborted) return
    if (isAppend) setLoadingMore(false)
    else setLoading(false)

    if (!res.ok) {
      if (res.code === 'UNAUTHENTICATED') {
        clearAuth(true)
        navigate('/sign-in?returnTo=%2Fofficer', true)
        return
      }
      setError({ key: errorKeyForCode(res.code), requestId: res.requestId, isAppend })
      return
    }

    setCases(prev => {
      if (!isAppend) return res.data.data
      const seen = new Set(prev.map(item => item.grievanceId))
      return [...prev, ...res.data.data.filter(item => !seen.has(item.grievanceId))]
    })
    setNextCursor(res.data.meta.nextCursor)
  }, [accessToken, statusFilter, priorityFilter, debouncedSearch, clearAuth, navigate])

  useEffect(() => {
    void loadPage()
    return () => activeRequest.current?.abort()
  }, [loadPage])

  function updateStatus(next: string) {
    setStatusFilter(next)
    replaceQueryParam('status', next)
  }

  function updatePriority(next: string) {
    setPriorityFilter(next)
    replaceQueryParam('priority', next)
  }

  function clearFilters() {
    setSearch('')
    setDebouncedSearch('')
    setStatusFilter('')
    setPriorityFilter('')
    replaceQueryParam('search', '')
    replaceQueryParam('status', '')
    replaceQueryParam('priority', '')
  }

  const queueQuery = buildQueueQuery(statusFilter, priorityFilter, search)
  const detailPathFor = (grievanceId: string) =>
    queueQuery ? `/officer/grievances/${grievanceId}?${queueQuery}` : `/officer/grievances/${grievanceId}`

  const dateFormatter = useMemo(
    () => new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium' }),
    [i18n.language],
  )
  const hasFilters = Boolean(search.trim() || statusFilter || priorityFilter)
  const officerDeptName = session?.profile.departmentId
    ? (departments.get(session.profile.departmentId) ?? t('departmentPending'))
    : t('officerWorkspaceLabel')
  const effectiveSelectedId =
    selectedId && cases.some(item => item.grievanceId === selectedId)
      ? selectedId
      : (cases[0]?.grievanceId ?? null)
  const selectedCase = cases.find(item => item.grievanceId === effectiveSelectedId) ?? null

  return (
    <div className="officer-shell">
      <aside className="officer-rail" aria-label={t('officerNavLabel')}>
        <div className="officer-rail-brand">
          <AppLink to="/officer" navigate={navigate} className="brand">
            <BrandMark />
          </AppLink>
          <span className="officer-rail-role">{t('officerWorkspaceLabel')}</span>
        </div>

        <div className="officer-dept-badge">
          <Building2 size={15} aria-hidden />
          <span>{officerDeptName}</span>
        </div>

        <nav className="officer-rail-nav" aria-label={t('officerNavLabel')}>
          <AppLink to="/officer" navigate={navigate} current className="officer-nav-item">
            <ListChecks size={17} aria-hidden />
            <span>{t('officerQueueNav')}</span>
          </AppLink>
        </nav>

        <div className="officer-rail-footer">
          <LocaleMenu />
          <button
            type="button"
            className="secondary-btn officer-signout-btn"
            onClick={() => void onSignOut()}
          >
            <LogOut size={16} aria-hidden />
            <span>{t('signOut')}</span>
          </button>
        </div>
      </aside>

      <div className="officer-main">
        <header className="officer-mobile-header">
          <AppLink to="/officer" navigate={navigate} className="brand">
            <BrandMark />
          </AppLink>
          <div className="officer-mobile-actions">
            <LocaleMenu />
            <button
              type="button"
              className="secondary-btn signout-btn"
              aria-label={t('signOut')}
              onClick={() => void onSignOut()}
            >
              <LogOut size={16} aria-hidden />
            </button>
          </div>
        </header>

        <div className="officer-header-bar">
          <div>
            <h1>{t('officerQueueTitle')}</h1>
            <p className="officer-subtitle">{t('demoActionNotice')}</p>
          </div>
          <span className="officer-dept-pill">{officerDeptName}</span>
        </div>

        <div className="filter-bar officer-filters">
          <Field htmlFor="officer-search" label={t('searchLabel')} className="filter-field-search">
            <div className="input-with-icon">
              <Search size={16} aria-hidden />
              <input
                id="officer-search"
                type="search"
                placeholder={t('officerSearchPlaceholder')}
                value={search}
                onChange={e => setSearch(e.target.value)}
              />
            </div>
          </Field>
          <Field htmlFor="officer-status" label={t('statusFilterLabel')}>
            <select
              id="officer-status"
              value={statusFilter}
              onChange={e => updateStatus(e.target.value)}
            >
              <option value="">{t('allStatuses')}</option>
              {statusEnum.options.map(s => (
                <option key={s} value={s}>{t(`status_${s}`)}</option>
              ))}
            </select>
          </Field>
          <Field htmlFor="officer-priority" label={t('priorityFilterLabel')}>
            <select
              id="officer-priority"
              value={priorityFilter}
              onChange={e => updatePriority(e.target.value)}
            >
              <option value="">{t('allPriorities')}</option>
              {priorityEnum.options.map(p => (
                <option key={p} value={p}>{t(`priority_${p}`)}</option>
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
            title={hasFilters ? t('emptyFilteredTitle') : t('officerQueueEmptyTitle')}
            description={hasFilters ? t('emptyFiltered') : t('officerQueueEmpty')}
            headingLevel="h2"
            action={
              hasFilters ? (
                <ActionButton variant="secondary" onClick={clearFilters}>
                  {t('clearFilters')}
                </ActionButton>
              ) : undefined
            }
          />
        )}

        {!loading && cases.length > 0 && (
          <div className="officer-inbox-grid">
            <div className="officer-list-col">
              <ul className="officer-queue-list">
                {cases.map(item => {
                  const isSelected = !isCompactQueue && item.grievanceId === effectiveSelectedId
                  const itemHref = detailPathFor(item.grievanceId)
                  const deptLabel = item.departmentId
                    ? (departments.get(item.departmentId) ?? t('departmentPending'))
                    : t('unassignedLabel')
                  return (
                    <li key={item.grievanceId}>
                      <article
                        className={isSelected ? 'officer-card officer-card-selected' : 'officer-card'}
                      >
                        <button
                          type="button"
                          className="officer-card-select"
                          aria-pressed={isCompactQueue ? undefined : isSelected}
                          onClick={() => {
                            if (isCompactQueue) navigate(itemHref)
                            else setSelectedId(item.grievanceId)
                          }}
                        >
                          <div className="case-row-top">
                            <span className="case-ref tabular">{item.reference}</span>
                            <span className="detail-priority-chip">{t(`priority_${item.priority}`)}</span>
                          </div>
                          <strong className="officer-card-title">{item.summary ?? t('noSummaryYet')}</strong>
                          <span className="case-row-meta">{deptLabel}</span>
                          <div className="officer-card-footer">
                            <StatusLabel
                              label={t(`status_${item.status}`)}
                              tone={toneForGrievanceStatus(item.status)}
                            />
                            <span className="case-row-meta tabular">
                              {dateFormatter.format(new Date(item.submittedAt))}
                            </span>
                          </div>
                        </button>
                        <div className="officer-card-mobile-link">
                          <AppLink
                            to={itemHref}
                            navigate={navigate}
                            className="section-link"
                          >
                            <span>{t('openFullCase')}</span>
                            <ArrowRight size={15} aria-hidden />
                          </AppLink>
                        </div>
                      </article>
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
                    {loadingMore ? t('loadingMoreCases') : t('loadMoreCases')}
                  </ActionButton>
                </div>
              )}
            </div>

            <aside className="officer-preview-pane" aria-label={t('previewLabel')}>
              {selectedCase ? (
                <>
                  <div className="case-row-top">
                    <span className="case-ref tabular">{selectedCase.reference}</span>
                    <StatusLabel
                      label={t(`status_${selectedCase.status}`)}
                      tone={toneForGrievanceStatus(selectedCase.status)}
                    />
                  </div>
                  <h2 className="preview-title">{selectedCase.summary ?? t('noSummaryYet')}</h2>
                  <dl className="detail-meta-grid preview-meta">
                    <div>
                      <dt>{t('priorityFilterLabel')}</dt>
                      <dd>{t(`priority_${selectedCase.priority}`)}</dd>
                    </div>
                    <div>
                      <dt>{t('departmentLabel')}</dt>
                      <dd>
                        {selectedCase.departmentId
                          ? (departments.get(selectedCase.departmentId) ?? t('departmentPending'))
                          : t('unassignedLabel')}
                      </dd>
                    </div>
                    <div>
                      <dt>{t('categoryLabel')}</dt>
                      <dd>
                        {selectedCase.categoryId
                          ? (categories.get(selectedCase.categoryId) ?? t('categoryUnknown'))
                          : t('categoryUnknown')}
                      </dd>
                    </div>
                    <div>
                      <dt>{t('deadlineLabel')}</dt>
                      <dd className="tabular">
                        {selectedCase.dueAt
                          ? dateFormatter.format(new Date(selectedCase.dueAt))
                          : t('noDeadlineLabel')}
                      </dd>
                    </div>
                  </dl>
                  <AppLink
                    to={detailPathFor(selectedCase.grievanceId)}
                    navigate={navigate}
                    className="btn-link preview-open-btn"
                  >
                    <span>{t('openFullCase')}</span>
                    <ArrowRight size={16} aria-hidden />
                  </AppLink>
                </>
              ) : (
                <p className="detail-empty-timeline">{t('selectCaseHint')}</p>
              )}
            </aside>
          </div>
        )}
      </div>
    </div>
  )
}
