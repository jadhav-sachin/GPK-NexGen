import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  ArrowRight,
  CheckCircle2,
  Clock,
  FileText,
  FolderOpen,
  Globe2,
  Inbox,
  Layers,
  Mic,
  Route,
  Search,
  ShieldCheck,
  X,
} from 'lucide-react'
import { status as statusEnum, type Grievance } from '@nivaran/contracts'
import { ActionButton } from '../components/ActionButton'
import { CitizenGrievanceCard } from '../components/CitizenGrievanceCard'
import { EmptyState } from '../components/EmptyState'
import { LoadingState } from '../components/LoadingState'
import { StatePanel } from '../components/StatePanel'
import { callApi, errorKeyForCode } from '../lib/api'
import { useAuth } from '../lib/auth'
import type { LocaleKey } from '../lib/locale'
import { AppLink, replaceQueryParam, useLocationSearch } from '../lib/router'

type SortKey = 'newest' | 'oldest' | 'urgency'
type QuickBucket = 'all' | 'active' | 'awaiting' | 'resolved'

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

function parseBucketParam(locationSearch: string): QuickBucket {
  const params = new URLSearchParams(locationSearch)
  const bucket = params.get('bucket')
  if (bucket === 'active' || bucket === 'awaiting' || bucket === 'resolved') return bucket
  const status = params.get('status')
  if (status === 'RESOLVED') return 'awaiting'
  if (status === 'CLOSED') return 'resolved'
  return 'all'
}

function CivicHeroIllustration() {
  return (
    <svg
      className="cz-landing-art"
      viewBox="0 0 380 220"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="czHeroGradA" x1="0" y1="0" x2="380" y2="220" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#8438D1" stopOpacity="0.28" />
          <stop offset="100%" stopColor="#42116F" stopOpacity="0.14" />
        </linearGradient>
        <linearGradient id="czHeroDome" x1="190" y1="44" x2="190" y2="188" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#A569E5" stopOpacity="0.45" />
          <stop offset="100%" stopColor="#681DB5" stopOpacity="0.18" />
        </linearGradient>
      </defs>
      <ellipse cx="190" cy="190" rx="164" ry="18" fill="#EFE6FD" />
      <rect x="26" y="122" width="44" height="68" rx="6" fill="#E8DCFA" />
      <rect x="80" y="92" width="54" height="98" rx="7" fill="#DFCEFA" />
      <rect x="142" y="114" width="96" height="76" rx="8" fill="url(#czHeroGradA)" />
      <path d="M150 116C150 76 168 54 190 54C212 54 230 76 230 116H150Z" fill="url(#czHeroDome)" />
      <rect x="187" y="30" width="6" height="24" rx="3" fill="#681DB5" fillOpacity="0.7" />
      <circle cx="190" cy="26" r="5" fill="#681DB5" fillOpacity="0.85" />
      <rect x="246" y="84" width="54" height="106" rx="7" fill="#E3D4FA" />
      <rect x="310" y="114" width="44" height="76" rx="6" fill="#EDE3FC" />
      {/* Civic windows */}
      <rect x="92" y="108" width="9" height="10" rx="2" fill="#FFFFFF" fillOpacity="0.9" />
      <rect x="112" y="108" width="9" height="10" rx="2" fill="#FFFFFF" fillOpacity="0.9" />
      <rect x="92" y="130" width="9" height="10" rx="2" fill="#FFFFFF" fillOpacity="0.9" />
      <rect x="112" y="130" width="9" height="10" rx="2" fill="#FFFFFF" fillOpacity="0.9" />
      <rect x="160" y="132" width="12" height="16" rx="3" fill="#FFFFFF" fillOpacity="0.88" />
      <rect x="184" y="132" width="12" height="16" rx="3" fill="#FFFFFF" fillOpacity="0.88" />
      <rect x="208" y="132" width="12" height="16" rx="3" fill="#FFFFFF" fillOpacity="0.88" />
      <rect x="258" y="102" width="9" height="10" rx="2" fill="#FFFFFF" fillOpacity="0.9" />
      <rect x="278" y="102" width="9" height="10" rx="2" fill="#FFFFFF" fillOpacity="0.9" />
      <rect x="258" y="124" width="9" height="10" rx="2" fill="#FFFFFF" fillOpacity="0.9" />
      <rect x="278" y="124" width="9" height="10" rx="2" fill="#FFFFFF" fillOpacity="0.9" />
      {/* Subtle floating progress indicator card */}
      <rect x="258" y="34" width="96" height="36" rx="10" fill="#FFFFFF" stroke="#DFCCF9" />
      <circle cx="276" cy="52" r="7" fill="#E9FBF1" />
      <path d="M273 52L275.2 54.2L279.5 49.8" stroke="#16804A" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      <rect x="290" y="47" width="48" height="4" rx="2" fill="#681DB5" fillOpacity="0.3" />
      <rect x="290" y="55" width="32" height="3" rx="1.5" fill="#C4B5E0" />
      <path d="M16 190H364" stroke="#CBB4F0" strokeWidth="2" strokeLinecap="round" />
    </svg>
  )
}

function CitizenLandingHome({ navigate }: { navigate: (to: string, replace?: boolean) => void }) {
  const { t } = useTranslation()

  return (
    <div className="citizen-view cz-landing">
      <section className="cz-landing-hero" aria-labelledby="cz-landing-title">
        <div className="cz-landing-hero-copy">
          <h1 id="cz-landing-title">{t('czLandingHeadline')}</h1>
          <p className="cz-landing-lead">{t('czLandingLead')}</p>
          <div className="cz-landing-actions">
            <AppLink to="/citizen/new" navigate={navigate} className="cz-btn-primary">
              <span>{t('newGrievanceCta')}</span>
              <ArrowRight size={17} aria-hidden />
            </AppLink>
          </div>
        </div>
        <CivicHeroIllustration />
      </section>

      <section className="cz-landing-section" aria-labelledby="cz-how-title">
        <h2 id="cz-how-title" className="cz-landing-section-title">{t('czHowItWorksTitle')}</h2>
        <div className="cz-steps-grid">
          <article className="cz-step-card">
            <span className="cz-step-num">1</span>
            <h3>{t('czStep1Title')}</h3>
            <p>{t('czStep1Desc')}</p>
          </article>
          <article className="cz-step-card">
            <span className="cz-step-num">2</span>
            <h3>{t('czStep2Title')}</h3>
            <p>{t('czStep2Desc')}</p>
          </article>
          <article className="cz-step-card">
            <span className="cz-step-num">3</span>
            <h3>{t('czStep3Title')}</h3>
            <p>{t('czStep3Desc')}</p>
          </article>
        </div>
      </section>

      <section className="cz-landing-section" aria-labelledby="cz-caps-title">
        <h2 id="cz-caps-title" className="cz-landing-section-title">{t('czCapsTitle')}</h2>
        <div className="cz-caps-grid">
          <article className="cz-cap-card">
            <span className="cz-cap-icon" aria-hidden="true"><Globe2 size={18} /></span>
            <h3>{t('czCapMultilingualTitle')}</h3>
            <p>{t('czCapMultilingualDesc')}</p>
          </article>
          <article className="cz-cap-card">
            <span className="cz-cap-icon" aria-hidden="true"><Mic size={18} /></span>
            <h3>{t('czCapVoiceTitle')}</h3>
            <p>{t('czCapVoiceDesc')}</p>
          </article>
          <article className="cz-cap-card">
            <span className="cz-cap-icon" aria-hidden="true"><Route size={18} /></span>
            <h3>{t('czCapRoutingTitle')}</h3>
            <p>{t('czCapRoutingDesc')}</p>
          </article>
          <article className="cz-cap-card">
            <span className="cz-cap-icon" aria-hidden="true"><ShieldCheck size={18} /></span>
            <h3>{t('czCapTrackingTitle')}</h3>
            <p>{t('czCapTrackingDesc')}</p>
          </article>
        </div>
      </section>
    </div>
  )
}

export function CitizenCasesView({
  mode,
  navigate,
}: {
  mode: 'home' | 'list'
  navigate: (to: string, replace?: boolean) => void
}) {
  const { t } = useTranslation()
  const { accessToken, clearAuth } = useAuth()
  const locationSearch = useLocationSearch()

  const [cases, setCases] = useState<Grievance[]>([])
  const [nextCursor, setNextCursor] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState<{ key: LocaleKey; requestId?: string | undefined; isAppend?: boolean } | null>(null)
  const [categories, setCategories] = useState<Map<string, string>>(() => new Map())

  // Complete-dataset counts (fetched independently of pagination and active list filters)
  const [counts, setCounts] = useState<{ total: number; active: number; awaiting: number; resolved: number } | null>(null)

  const [search, setSearch] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState(() => (mode === 'list' ? parseStatusParam(locationSearch) : ''))
  const [activeBucket, setActiveBucket] = useState<QuickBucket>(() => (mode === 'list' ? parseBucketParam(locationSearch) : 'all'))
  const [sortBy, setSortBy] = useState<SortKey>('newest')

  const activeRequest = useRef<AbortController | null>(null)

  useEffect(() => {
    if (mode !== 'list') {
      setSearch('')
      setDebouncedSearch('')
      setStatusFilter('')
      setActiveBucket('all')
    } else {
      setStatusFilter(parseStatusParam(locationSearch))
      setActiveBucket(parseBucketParam(locationSearch))
    }
  }, [mode, locationSearch])

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(search.trim()), 250)
    return () => window.clearTimeout(timer)
  }, [search])

  useEffect(() => {
    if (mode !== 'list' || !accessToken) return
    const controller = new AbortController()
    void callApi({ route: 'categories', token: accessToken, input: { limit: 100 }, signal: controller.signal }).then(res => {
      if (controller.signal.aborted || !res.ok) return
      const cMap = new Map<string, string>()
      for (const c of res.data.data) cMap.set(c.categoryId, `${c.category} ${c.subcategory}`)
      setCategories(cMap)
    })
    return () => controller.abort()
  }, [mode, accessToken])

  // Fetch complete dataset stats across pages (up to 5 pages of 100 = 500 cases) so stats never depend on filters
  const refreshCounts = useCallback(async (signal?: AbortSignal) => {
    if (!accessToken) return
    let cursor: string | undefined
    const seen = new Set<string>()
    let total = 0
    let active = 0
    let awaiting = 0
    let resolved = 0
    for (let page = 0; page < 5; page++) {
      const res = await callApi({
        route: 'grievances',
        token: accessToken,
        ...(signal ? { signal } : {}),
        input: { limit: 100, ...(cursor ? { cursor } : {}) },
      })
      if (signal?.aborted || !res.ok) return
      for (const g of res.data.data) {
        if (seen.has(g.grievanceId)) continue
        seen.add(g.grievanceId)
        total++
        if (g.status === 'RESOLVED') awaiting++
        else if (g.status === 'CLOSED') resolved++
        else active++
      }
      const next = res.data.meta.nextCursor
      if (!next) break
      cursor = next
    }
    if (!signal?.aborted) setCounts({ total, active, awaiting, resolved })
  }, [accessToken])

  useEffect(() => {
    if (mode !== 'list') return
    const controller = new AbortController()
    void refreshCounts(controller.signal)
    return () => controller.abort()
  }, [mode, refreshCounts])

  const loadPage = useCallback(async (cursor?: string) => {
    if (mode !== 'list' || !accessToken) return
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
        ...(debouncedSearch ? { search: debouncedSearch } : {}),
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
    if (mode !== 'list') return
    void loadPage()
    return () => activeRequest.current?.abort()
  }, [mode, loadPage])

  function selectBucket(bucket: QuickBucket) {
    setActiveBucket(bucket)
    if (bucket === 'all') {
      setStatusFilter('')
      replaceQueryParam('status', '')
      replaceQueryParam('bucket', '')
    } else if (bucket === 'active') {
      setStatusFilter('')
      replaceQueryParam('status', '')
      replaceQueryParam('bucket', 'active')
    } else if (bucket === 'awaiting') {
      setStatusFilter('RESOLVED')
      replaceQueryParam('status', 'RESOLVED')
      replaceQueryParam('bucket', '')
    } else {
      setStatusFilter('CLOSED')
      replaceQueryParam('status', 'CLOSED')
      replaceQueryParam('bucket', '')
    }
  }

  function updateStatusFilter(nextStatus: string) {
    setStatusFilter(nextStatus)
    if (nextStatus === 'RESOLVED') setActiveBucket('awaiting')
    else if (nextStatus === 'CLOSED') setActiveBucket('resolved')
    else setActiveBucket('all')
    replaceQueryParam('bucket', '')
    replaceQueryParam('status', nextStatus)
  }

  function clearFilters() {
    setSearch('')
    setDebouncedSearch('')
    setSortBy('newest')
    setActiveBucket('all')
    setStatusFilter('')
    replaceQueryParam('bucket', '')
    replaceQueryParam('status', '')
  }

  const hasFilters = Boolean(search.trim() || statusFilter || activeBucket !== 'all' || sortBy !== 'newest')

  const visibleCases = useMemo(() => {
    const filtered =
      activeBucket === 'active' && !statusFilter
        ? cases.filter(c => c.status !== 'RESOLVED' && c.status !== 'CLOSED')
        : cases
    const copy = [...filtered]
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
  }, [cases, activeBucket, statusFilter, sortBy])

  if (mode === 'home') {
    return <CitizenLandingHome navigate={navigate} />
  }

  const displayCounts = counts ?? {
    total: cases.length,
    active: cases.filter(c => c.status !== 'RESOLVED' && c.status !== 'CLOSED').length,
    awaiting: cases.filter(c => c.status === 'RESOLVED').length,
    resolved: cases.filter(c => c.status === 'CLOSED').length,
  }

  return (
    <div className="citizen-view">
      <h1 className="sr-only">{t('trackTitle')}</h1>

      <div className="cz-stats-grid" role="region" aria-label={t('trackTitle')}>
        <button
          type="button"
          className={`cz-stat-card ${activeBucket === 'all' && !statusFilter ? 'is-selected' : ''}`}
          aria-pressed={activeBucket === 'all' && !statusFilter}
          onClick={() => selectBucket('all')}
        >
          <span className="cz-stat-icon" aria-hidden="true">
            <Layers size={18} />
          </span>
          <div className="cz-stat-body">
            <span className="cz-stat-value tabular">{displayCounts.total}</span>
            <span className="cz-stat-label">{t('statTotalGrievances')}</span>
          </div>
        </button>

        <button
          type="button"
          className={`cz-stat-card ${activeBucket === 'active' ? 'is-selected' : ''}`}
          aria-pressed={activeBucket === 'active'}
          onClick={() => selectBucket('active')}
        >
          <span className="cz-stat-icon" data-tone="info" aria-hidden="true">
            <FolderOpen size={18} />
          </span>
          <div className="cz-stat-body">
            <span className="cz-stat-value tabular">{displayCounts.active}</span>
            <span className="cz-stat-label">{t('statActiveShort')}</span>
          </div>
        </button>

        <button
          type="button"
          className={`cz-stat-card ${activeBucket === 'awaiting' ? 'is-selected' : ''}`}
          aria-pressed={activeBucket === 'awaiting'}
          onClick={() => selectBucket('awaiting')}
        >
          <span className="cz-stat-icon" data-tone="warn" aria-hidden="true">
            <Clock size={18} />
          </span>
          <div className="cz-stat-body">
            <span className="cz-stat-value tabular">{displayCounts.awaiting}</span>
            <span className="cz-stat-label">{t('citizenSummaryAwaiting')}</span>
          </div>
        </button>

        <button
          type="button"
          className={`cz-stat-card ${activeBucket === 'resolved' ? 'is-selected' : ''}`}
          aria-pressed={activeBucket === 'resolved'}
          onClick={() => selectBucket('resolved')}
        >
          <span className="cz-stat-icon" data-tone="success" aria-hidden="true">
            <CheckCircle2 size={18} />
          </span>
          <div className="cz-stat-body">
            <span className="cz-stat-value tabular">{displayCounts.resolved}</span>
            <span className="cz-stat-label">{t('statResolvedShort')}</span>
          </div>
        </button>
      </div>

      <div className="cz-toolbar-compact" role="search" aria-label={t('searchLabel')}>
        <div className="cz-toolbar-search">
          <label htmlFor="case-search" className="sr-only">{t('searchLabel')}</label>
          <Search size={15} className="cz-toolbar-search-icon" aria-hidden />
          <input
            id="case-search"
            type="search"
            placeholder={t('searchByIdOrTitle')}
            value={search}
            onChange={e => setSearch(e.target.value)}
          />
        </div>

        <div className="cz-toolbar-select-wrap">
          <label htmlFor="case-status" className="sr-only">{t('statusFilterLabel')}</label>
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
        </div>

        <div className="cz-toolbar-select-wrap">
          <label htmlFor="case-sort" className="sr-only">{t('sortLabel')}</label>
          <select
            id="case-sort"
            value={sortBy}
            onChange={e => setSortBy(e.target.value as SortKey)}
          >
            <option value="newest">{t('sortNewest')}</option>
            <option value="oldest">{t('sortOldest')}</option>
            <option value="urgency">{t('sortUrgency')}</option>
          </select>
        </div>

        {hasFilters && (
          <button type="button" className="cz-toolbar-clear" onClick={clearFilters}>
            <X size={14} aria-hidden />
            <span>{t('clearFilters')}</span>
          </button>
        )}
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

      {!loading && !error && visibleCases.length === 0 && (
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

      {!loading && visibleCases.length > 0 && (
        <>
          <div className="cz-case-list">
            {visibleCases.map(item => (
              <CitizenGrievanceCard
                key={item.grievanceId}
                item={item}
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
