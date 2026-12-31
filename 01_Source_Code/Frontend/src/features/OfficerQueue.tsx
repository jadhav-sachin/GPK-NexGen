import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  AlertTriangle,
  ArrowRight,
  Calendar,
  Check,
  Clock,
  Copy,
  Inbox,
  Search,
} from 'lucide-react'
import { priority as priorityEnum, status as statusEnum, type Grievance } from '@nivaran/contracts'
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
import { AppLink, replaceQueryParam, useLocationSearch } from '../lib/router'
import { formatIstDate, istDayKey } from './citizen-format'
import { getStaffPortalStrings } from './staff-portal-locale'

type SortKey = 'newest' | 'oldest' | 'priority' | 'deadline'
type QuickFilter = 'all' | 'pending' | 'highPriority' | 'dueToday' | 'overdue'
type PageSize = 25 | 50 | 100

const PRIORITY_RANK: Record<Grievance['priority'], number> = {
  CRITICAL: 4,
  HIGH: 3,
  MEDIUM: 2,
  LOW: 1,
}

const SCROLL_STORAGE_KEY = 'nivaran.officer.queueScrollY'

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

function parseDeptParam(locationSearch: string): string {
  return (new URLSearchParams(locationSearch).get('departmentId') ?? '').trim().slice(0, 128)
}

function parseSortParam(locationSearch: string): SortKey {
  const param = new URLSearchParams(locationSearch).get('sort')
  if (param === 'oldest' || param === 'priority' || param === 'deadline') return param
  return 'newest'
}

function parseQuickParam(locationSearch: string): QuickFilter {
  const param = new URLSearchParams(locationSearch).get('quick')
  if (param === 'pending' || param === 'highPriority' || param === 'dueToday' || param === 'overdue') {
    return param
  }
  return 'all'
}

function parsePageSizeParam(locationSearch: string): PageSize {
  const param = Number(new URLSearchParams(locationSearch).get('limit'))
  if (param === 50 || param === 100) return param
  return 25
}

function buildQueueQuery(paramsObj: {
  status: string
  priority: string
  search: string
  departmentId: string
  sort: SortKey
  quick: QuickFilter
  limit: PageSize
}): string {
  const params = new URLSearchParams()
  if (paramsObj.status) params.set('status', paramsObj.status)
  if (paramsObj.priority) params.set('priority', paramsObj.priority)
  if (paramsObj.departmentId) params.set('departmentId', paramsObj.departmentId)
  const trimmed = paramsObj.search.trim().slice(0, 120)
  if (trimmed) params.set('search', trimmed)
  if (paramsObj.sort !== 'newest') params.set('sort', paramsObj.sort)
  if (paramsObj.quick !== 'all') params.set('quick', paramsObj.quick)
  if (paramsObj.limit !== 25) params.set('limit', String(paramsObj.limit))
  return params.toString()
}

type SlaState =
  | { kind: 'done' }
  | { kind: 'none' }
  | { kind: 'overdue'; days: number }
  | { kind: 'dueToday' }
  | { kind: 'upcoming'; formattedDate: string }

function computeSlaState(item: Grievance, lang: string): SlaState {
  if (item.status === 'CLOSED' || item.status === 'RESOLVED') {
    return { kind: 'done' }
  }
  if (!item.dueAt) {
    return { kind: 'none' }
  }
  const dueMs = Date.parse(item.dueAt)
  if (!Number.isFinite(dueMs)) return { kind: 'none' }
  const todayKey = istDayKey(new Date().toISOString())
  const dueKey = istDayKey(item.dueAt)
  if (dueKey === todayKey) {
    return { kind: 'dueToday' }
  }
  if (dueKey < todayKey) {
    const todayMidnight = Date.parse(`${todayKey}T00:00:00+05:30`)
    const dueMidnight = Date.parse(`${dueKey}T00:00:00+05:30`)
    const days = Math.max(1, Math.round((todayMidnight - dueMidnight) / 86_400_000))
    return { kind: 'overdue', days }
  }
  return { kind: 'upcoming', formattedDate: formatIstDate(item.dueAt, lang) }
}

export function OfficerQueueView({
  role = 'officer',
  navigate,
  onSignOut,
}: {
  role?: 'officer' | 'admin'
  navigate: (to: string, replace?: boolean) => void
  onSignOut: () => Promise<void>
}) {
  const { t, i18n } = useTranslation()
  const { session, accessToken, clearAuth } = useAuth()
  const locationSearch = useLocationSearch()
  const staffStrings = getStaffPortalStrings(i18n.language)
  const basePath = role === 'admin' ? '/admin' : '/officer'

  const [cases, setCases] = useState<Grievance[]>([])
  const [nextCursor, setNextCursor] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState<{ key: LocaleKey; requestId?: string | undefined; isAppend?: boolean } | null>(null)
  const [departments, setDepartments] = useState<Map<string, string>>(() => new Map())
  const [copiedId, setCopiedId] = useState<string | null>(null)

  const [search, setSearch] = useState(() => parseSearchParam(locationSearch))
  const [debouncedSearch, setDebouncedSearch] = useState(() => parseSearchParam(locationSearch))
  const [statusFilter, setStatusFilter] = useState(() => parseStatusParam(locationSearch))
  const [priorityFilter, setPriorityFilter] = useState(() => parsePriorityParam(locationSearch))
  const [deptFilter, setDeptFilter] = useState(() => (role === 'admin' ? parseDeptParam(locationSearch) : ''))
  const [sortBy, setSortBy] = useState<SortKey>(() => parseSortParam(locationSearch))
  const [quickFilter, setQuickFilter] = useState<QuickFilter>(() => parseQuickParam(locationSearch))
  const [pageSize, setPageSize] = useState<PageSize>(() => parsePageSizeParam(locationSearch))

  const activeRequest = useRef<AbortController | null>(null)
  const restoredScrollRef = useRef(false)

  useEffect(() => {
    setStatusFilter(parseStatusParam(locationSearch))
    setPriorityFilter(parsePriorityParam(locationSearch))
    setSortBy(parseSortParam(locationSearch))
    setQuickFilter(parseQuickParam(locationSearch))
    setPageSize(parsePageSizeParam(locationSearch))
    if (role === 'admin') setDeptFilter(parseDeptParam(locationSearch))
    const urlSearch = parseSearchParam(locationSearch)
    setSearch(prev => (prev.trim() === urlSearch ? prev : urlSearch))
    setDebouncedSearch(urlSearch)
  }, [locationSearch, role])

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

    const effectivePriority =
      priorityFilter || (quickFilter === 'highPriority' ? 'HIGH' : '')

    const res = await callApi({
      route: 'grievances',
      token: accessToken,
      signal: controller.signal,
      input: {
        limit: pageSize,
        ...(cursor ? { cursor } : {}),
        ...(statusFilter ? { status: statusEnum.parse(statusFilter) } : {}),
        ...(effectivePriority ? { priority: priorityEnum.parse(effectivePriority) } : {}),
        ...(role === 'admin' && deptFilter ? { departmentId: deptFilter } : {}),
        ...(debouncedSearch ? { search: debouncedSearch } : {}),
      },
    })
    if (controller.signal.aborted) return
    if (isAppend) setLoadingMore(false)
    else setLoading(false)

    if (!res.ok) {
      if (res.code === 'UNAUTHENTICATED') {
        clearAuth(true)
        navigate(`/sign-in?returnTo=${encodeURIComponent(window.location.pathname + window.location.search)}`, true)
        return
      }
      setError({ key: errorKeyForCode(res.code), requestId: res.requestId, isAppend })
      return
    }

    setCases(prev => {
      const incoming = res.data.data
      const merged = isAppend ? [...prev, ...incoming] : incoming
      const seen = new Set<string>()
      return merged.filter(item => {
        if (seen.has(item.grievanceId)) return false
        seen.add(item.grievanceId)
        return true
      })
    })
    setNextCursor(res.data.meta.nextCursor)
  }, [accessToken, pageSize, statusFilter, priorityFilter, quickFilter, role, deptFilter, debouncedSearch, clearAuth, navigate])

  useEffect(() => {
    void loadPage()
    return () => activeRequest.current?.abort()
  }, [loadPage])

  useEffect(() => {
    if (loading || restoredScrollRef.current || cases.length === 0) return
    restoredScrollRef.current = true
    try {
      const saved = sessionStorage.getItem(SCROLL_STORAGE_KEY)
      if (saved) {
        sessionStorage.removeItem(SCROLL_STORAGE_KEY)
        const y = Number(saved)
        if (Number.isFinite(y) && y > 0) {
          window.requestAnimationFrame(() => window.scrollTo(0, y))
        }
      }
    } catch {
      // Ignore storage errors
    }
  }, [loading, cases.length])

  function updateStatus(next: string) {
    setStatusFilter(next)
    replaceQueryParam('status', next)
  }

  function updatePriority(next: string) {
    setPriorityFilter(next)
    replaceQueryParam('priority', next)
  }

  function updateDepartment(next: string) {
    setDeptFilter(next)
    replaceQueryParam('departmentId', next)
  }

  function updateSort(next: SortKey) {
    setSortBy(next)
    replaceQueryParam('sort', next === 'newest' ? '' : next)
  }

  function updateQuick(next: QuickFilter) {
    setQuickFilter(next)
    replaceQueryParam('quick', next === 'all' ? '' : next)
  }

  function updatePageSize(next: PageSize) {
    setPageSize(next)
    replaceQueryParam('limit', next === 25 ? '' : String(next))
  }

  function clearFilters() {
    setSearch('')
    setDebouncedSearch('')
    setStatusFilter('')
    setPriorityFilter('')
    setDeptFilter('')
    setSortBy('newest')
    setQuickFilter('all')
    replaceQueryParam('search', '')
    replaceQueryParam('status', '')
    replaceQueryParam('priority', '')
    replaceQueryParam('sort', '')
    replaceQueryParam('quick', '')
    if (role === 'admin') replaceQueryParam('departmentId', '')
  }

  async function handleCopyReference(grievanceId: string, reference: string) {
    try {
      await navigator.clipboard.writeText(reference)
      setCopiedId(grievanceId)
      window.setTimeout(() => setCopiedId(prev => (prev === grievanceId ? null : prev)), 1800)
    } catch {
      setCopiedId(null)
    }
  }

  const queueQuery = buildQueueQuery({
    status: statusFilter,
    priority: priorityFilter,
    search,
    departmentId: role === 'admin' ? deptFilter : '',
    sort: sortBy,
    quick: quickFilter,
    limit: pageSize,
  })
  const detailPathFor = (grievanceId: string) =>
    queueQuery ? `${basePath}/grievances/${grievanceId}?${queueQuery}` : `${basePath}/grievances/${grievanceId}`

  const hasFilters = Boolean(
    search.trim() || statusFilter || priorityFilter || deptFilter || quickFilter !== 'all' || sortBy !== 'newest',
  )
  const officerDeptName =
    role === 'admin'
      ? t('allDepartments')
      : session?.profile.departmentId
        ? (departments.get(session.profile.departmentId) ?? t('departmentPending'))
        : t('officerWorkspaceLabel')

  const displayCases = useMemo(() => {
    const filtered = cases.filter(item => {
      if (quickFilter === 'pending') {
        return item.status !== 'CLOSED' && item.status !== 'RESOLVED'
      }
      if (quickFilter === 'highPriority') {
        return item.priority === 'HIGH' || item.priority === 'CRITICAL'
      }
      if (quickFilter === 'dueToday') {
        return computeSlaState(item, i18n.language).kind === 'dueToday'
      }
      if (quickFilter === 'overdue') {
        return computeSlaState(item, i18n.language).kind === 'overdue'
      }
      return true
    })

    const copy = [...filtered]
    if (sortBy === 'oldest') {
      copy.sort((a, b) => Date.parse(a.submittedAt) - Date.parse(b.submittedAt))
    } else if (sortBy === 'priority') {
      copy.sort((a, b) => {
        const diff = PRIORITY_RANK[b.priority] - PRIORITY_RANK[a.priority]
        return diff !== 0 ? diff : Date.parse(b.submittedAt) - Date.parse(a.submittedAt)
      })
    } else if (sortBy === 'deadline') {
      copy.sort((a, b) => {
        const aDue = a.dueAt ? Date.parse(a.dueAt) : Number.POSITIVE_INFINITY
        const bDue = b.dueAt ? Date.parse(b.dueAt) : Number.POSITIVE_INFINITY
        return aDue - bDue
      })
    } else {
      copy.sort((a, b) => Date.parse(b.submittedAt) - Date.parse(a.submittedAt))
    }
    return copy
  }, [cases, quickFilter, sortBy, i18n.language])

  const quickTabs: Array<{ id: QuickFilter; label: string }> = [
    { id: 'all', label: t('filterAll') },
    { id: 'pending', label: staffStrings.quickPending },
    { id: 'highPriority', label: staffStrings.quickHighPriority },
    { id: 'dueToday', label: staffStrings.quickDueToday },
    { id: 'overdue', label: staffStrings.quickOverdue },
  ]

  return (
    <StaffShell
      role={role}
      active="queue"
      deptName={officerDeptName}
      title={role === 'admin' ? t('adminQueueTitle') : t('officerQueueTitle')}
      titleBadge={!loading ? <span className="staff-count-pill tabular">{displayCases.length}{nextCursor ? '+' : ''}</span> : undefined}
      navigate={navigate}
      onSignOut={onSignOut}
    >
      <div className="ops-toolbar-stack">
        <div className="ops-quick-row" role="tablist" aria-label={staffStrings.quickFiltersLabel}>
          {quickTabs.map(tab => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={quickFilter === tab.id}
              className={quickFilter === tab.id ? 'ops-quick-pill is-active' : 'ops-quick-pill'}
              onClick={() => updateQuick(tab.id)}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="filter-bar officer-filters-dense">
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
          {role === 'admin' && (
            <Field htmlFor="admin-dept-filter" label={t('departmentFilterLabel')}>
              <select
                id="admin-dept-filter"
                value={deptFilter}
                onChange={e => updateDepartment(e.target.value)}
              >
                <option value="">{t('allDepartments')}</option>
                {[...departments.entries()].map(([id, name]) => (
                  <option key={id} value={id}>{name}</option>
                ))}
              </select>
            </Field>
          )}
          <Field htmlFor="officer-sort" label={t('sortLabel')}>
            <select
              id="officer-sort"
              value={sortBy}
              onChange={e => updateSort(e.target.value as SortKey)}
            >
              <option value="newest">{t('sortNewest')}</option>
              <option value="oldest">{t('sortOldest')}</option>
              <option value="priority">{staffStrings.sortPriority}</option>
              <option value="deadline">{staffStrings.sortDeadline}</option>
            </select>
          </Field>
          <Field htmlFor="officer-page-size" label={staffStrings.pageSizeLabel}>
            <select
              id="officer-page-size"
              value={pageSize}
              onChange={e => updatePageSize(Number(e.target.value) as PageSize)}
            >
              <option value={25}>25</option>
              <option value={50}>50</option>
              <option value={100}>100</option>
            </select>
          </Field>
          {hasFilters && (
            <div className="filter-clear-wrap">
              <ActionButton variant="secondary" onClick={clearFilters}>
                {t('clearFilters')}
              </ActionButton>
            </div>
          )}
        </div>
      </div>

      {loading && <LoadingState label={t('loadingCases')} rows={4} />}

      {!loading && error && cases.length === 0 && (
        <StatePanel
          tone="error"
          message={t(error.key)}
          requestId={error.requestId}
          referenceLabel={t('reference')}
          action={<ActionButton onClick={() => void loadPage()}>{t('retry')}</ActionButton>}
        />
      )}

      {!loading && !error && displayCases.length === 0 && (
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

      {!loading && displayCases.length > 0 && (
        <div className="ops-table-shell">
          <div className="ops-list-head" aria-hidden="true">
            <span>{staffStrings.caseColumn}</span>
            <span>{t('priorityFilterLabel')}</span>
            <span>{staffStrings.statusColumnLabel}</span>
            <span>{staffStrings.deadlineColumn}</span>
            <span className="ops-col-right">{staffStrings.actionsLabel}</span>
          </div>

          <ul className="ops-row-list">
            {displayCases.map(item => {
              const itemHref = detailPathFor(item.grievanceId)
              const deptLabel =
                role === 'admin'
                  ? item.departmentId
                    ? (departments.get(item.departmentId) ?? t('departmentPending'))
                    : t('unassignedLabel')
                  : null
              const sla = computeSlaState(item, i18n.language)
              const isCopied = copiedId === item.grievanceId

              return (
                <li key={item.grievanceId} className="ops-list-row">
                  <div className="ops-row-main">
                    <div className="ops-row-id-line">
                      <span className="case-ref tabular">{item.reference}</span>
                      <button
                        type="button"
                        className="ops-copy-mini"
                        aria-label={isCopied ? t('referenceCopied') : t('copyReference')}
                        title={isCopied ? t('referenceCopied') : t('copyReference')}
                        onClick={() => void handleCopyReference(item.grievanceId, item.reference)}
                      >
                        {isCopied ? <Check size={12} aria-hidden /> : <Copy size={12} aria-hidden />}
                      </button>
                      <span className="ops-row-date tabular">
                        {t('submittedOn')} {formatIstDate(item.submittedAt, i18n.language)}
                      </span>
                      {deptLabel && <span className="ops-row-dept">{deptLabel}</span>}
                    </div>
                    <strong className="ops-row-title">{item.summary ?? t('noSummaryYet')}</strong>
                  </div>

                  <div className="ops-row-priority">
                    <span className="ops-priority-pill" data-priority={item.priority}>
                      <span className="ops-priority-dot" aria-hidden="true" />
                      <span>{t(`priority_${item.priority}`)}</span>
                    </span>
                  </div>

                  <div className="ops-row-status">
                    <StatusLabel
                      label={t(`status_${item.status}`)}
                      tone={toneForGrievanceStatus(item.status)}
                    />
                  </div>

                  <div className="ops-row-sla">
                    {sla.kind === 'overdue' && (
                      <span className="ops-sla-pill is-overdue tabular">
                        <AlertTriangle size={13} aria-hidden />
                        <span>{staffStrings.slaOverdueBy.replace('{{count}}', String(sla.days))}</span>
                      </span>
                    )}
                    {sla.kind === 'dueToday' && (
                      <span className="ops-sla-pill is-due-today">
                        <Clock size={13} aria-hidden />
                        <span>{staffStrings.slaDueToday}</span>
                      </span>
                    )}
                    {sla.kind === 'upcoming' && (
                      <span className="ops-sla-pill is-upcoming tabular">
                        <Calendar size={13} aria-hidden />
                        <span>{staffStrings.slaDueOn.replace('{{date}}', sla.formattedDate)}</span>
                      </span>
                    )}
                    {sla.kind === 'none' && (
                      <span className="ops-sla-muted">{t('noDeadlineLabel')}</span>
                    )}
                    {sla.kind === 'done' && (
                      <span className="ops-sla-muted">—</span>
                    )}
                  </div>

                  <div className="ops-row-action">
                    <AppLink
                      to={itemHref}
                      navigate={to => {
                        try {
                          sessionStorage.setItem(SCROLL_STORAGE_KEY, String(window.scrollY))
                        } catch {
                          // Ignore storage errors
                        }
                        navigate(to)
                      }}
                      className="ops-view-btn"
                    >
                      <span>{t('openFullCase')}</span>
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
                {loadingMore ? t('loadingMoreCases') : t('loadMoreCases')}
              </ActionButton>
            </div>
          )}
        </div>
      )}
    </StaffShell>
  )
}
