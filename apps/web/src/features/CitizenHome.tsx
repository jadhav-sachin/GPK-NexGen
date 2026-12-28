import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { status as statusEnum, type Grievance } from '@nivaran/contracts'
import { CasePanel } from '../components/CasePanel'
import { callApi, errorKeyForCode } from '../lib/api'
import { useAuth } from '../lib/auth'
import { AppLink } from '../lib/router'

export function CitizenCasesView({
  mode,
  navigate,
}: {
  mode: 'home' | 'list'
  navigate: (to: string, replace?: boolean) => void
}) {
  const { t, i18n } = useTranslation()
  const { accessToken, clearAuth } = useAuth()
  const [cases, setCases] = useState<Grievance[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<{ message: string; requestId?: string | undefined } | null>(null)
  const [search, setSearch] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('')
  const activeRequest = useRef<AbortController | null>(null)

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(search.trim()), 250)
    return () => window.clearTimeout(timer)
  }, [search])

  const loadCases = useCallback(async () => {
    if (!accessToken) return
    activeRequest.current?.abort()
    const controller = new AbortController()
    activeRequest.current = controller
    setLoading(true)
    setError(null)
    const res = await callApi({
      route: 'grievances',
      token: accessToken,
      signal: controller.signal,
      input: {
        limit: mode === 'home' ? 5 : 20,
        ...(statusFilter ? { status: statusEnum.parse(statusFilter) } : {}),
        ...(debouncedSearch ? { search: debouncedSearch } : {}),
      },
    })
    if (controller.signal.aborted) return
    setLoading(false)
    if (!res.ok) {
      if (res.code === 'UNAUTHENTICATED') {
        clearAuth(true)
        navigate('/sign-in', true)
        return
      }
      setError({ message: t(errorKeyForCode(res.code)), requestId: res.requestId })
      return
    }
    setCases(res.data.data)
  }, [accessToken, mode, statusFilter, debouncedSearch, clearAuth, navigate, t])

  useEffect(() => {
    void loadCases()
    return () => activeRequest.current?.abort()
  }, [loadCases])

  const hasFilters = Boolean(search.trim() || statusFilter)

  return (
    <div className="citizen-view">
      <div className="view-header">
        <div>
          <h1>{mode === 'home' ? t('citizenHomeTitle') : t('trackTitle')}</h1>
          <p className="demo-banner">{t('privacy')}</p>
        </div>
        <AppLink to="/citizen/new" navigate={navigate} className="btn-link">
          {t('newGrievanceCta')}
        </AppLink>
      </div>

      {mode === 'list' && (
        <div className="filter-bar">
          <div className="field">
            <label htmlFor="case-search">{t('searchLabel')}</label>
            <input
              id="case-search"
              type="search"
              value={search}
              onChange={e => setSearch(e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="case-status">{t('statusFilterLabel')}</label>
            <select
              id="case-status"
              value={statusFilter}
              onChange={e => setStatusFilter(e.target.value)}
            >
              <option value="">{t('allStatuses')}</option>
              {statusEnum.options.map(s => (
                <option key={s} value={s}>{t(`status_${s}`)}</option>
              ))}
            </select>
          </div>
        </div>
      )}

      {mode === 'home' && <h2>{t('recentCases')}</h2>}

      {loading && <p role="status">{t('loadingCases')}</p>}

      {!loading && error && (
        <div role="alert" className="form-alert">
          <p>{error.message}</p>
          {error.requestId && <small>{t('reference')} · {error.requestId}</small>}
          <button type="button" onClick={() => void loadCases()}>{t('retry')}</button>
        </div>
      )}

      {!loading && !error && cases.length === 0 && (
        <div className="empty-state" role="status">
          <p>{hasFilters ? t('emptyFiltered') : t('emptyCases')}</p>
          {hasFilters ? (
            <button
              type="button"
              onClick={() => {
                setSearch('')
                setStatusFilter('')
              }}
            >
              {t('clearFilters')}
            </button>
          ) : (
            <AppLink to="/citizen/new" navigate={navigate} className="btn-link">
              {t('newGrievanceCta')}
            </AppLink>
          )}
        </div>
      )}

      {!loading && !error && cases.length > 0 && (
        <div className="case-list">
          {cases.map(item => (
            <CasePanel
              key={item.grievanceId}
              reference={`${item.reference} · ${t('submittedOn')} ${new Intl.DateTimeFormat(i18n.language).format(new Date(item.submittedAt))}`}
              title={item.summary ?? t('noSummaryYet')}
              status={t(`status_${item.status}`)}
              details={t('caseDetailsLabel')}
            >
              {item.summary ?? t('noSummaryYet')} ({t(`priority_${item.priority}`)})
            </CasePanel>
          ))}
        </div>
      )}
    </div>
  )
}
