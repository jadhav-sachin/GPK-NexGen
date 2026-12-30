import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowRight, RefreshCw } from 'lucide-react'
import type { RouteResponse } from '@nivaran/contracts'
import { ActionButton } from '../components/ActionButton'
import { LoadingState } from '../components/LoadingState'
import { StaffShell } from '../components/StaffShell'
import { StatePanel } from '../components/StatePanel'
import { callApi, errorKeyForCode } from '../lib/api'
import { useAuth } from '../lib/auth'
import type { LocaleKey } from '../lib/locale'
import { AppLink } from '../lib/router'

type AnalyticsOverview = RouteResponse<'analytics'>['data']

export function AdminOverviewView({
  navigate,
  onSignOut,
}: {
  navigate: (to: string, replace?: boolean) => void
  onSignOut: () => Promise<void>
}) {
  const { t } = useTranslation()
  const { accessToken, clearAuth } = useAuth()
  const [departments, setDepartments] = useState<Map<string, string>>(() => new Map())
  const [overview, setOverview] = useState<AnalyticsOverview | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<{ key: LocaleKey; requestId?: string | undefined } | null>(null)
  const abortRef = useRef<AbortController | null>(null)

  const loadSnapshot = useCallback(async () => {
    if (!accessToken) return
    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller
    setLoading(true)
    setError(null)

    const nowIso = new Date().toISOString()
    const fromIso = new Date(Date.now() - 365 * 86_400_000).toISOString()
    const [aRes, dRes] = await Promise.all([
      callApi({
        route: 'analytics',
        token: accessToken,
        input: { scope: 'LIVE', from: fromIso, to: nowIso },
        signal: controller.signal,
      }),
      callApi({ route: 'departments', token: accessToken, input: { limit: 100 }, signal: controller.signal }),
    ])
    if (controller.signal.aborted) return
    setLoading(false)

    const unauth = [aRes, dRes].find(r => !r.ok && r.code === 'UNAUTHENTICATED')
    if (unauth) {
      clearAuth(true)
      navigate('/sign-in?returnTo=%2Fadmin', true)
      return
    }
    if (!aRes.ok) {
      setError({ key: errorKeyForCode(aRes.code), requestId: aRes.requestId })
      return
    }

    if (dRes.ok) {
      const map = new Map<string, string>()
      for (const d of dRes.data.data) map.set(d.departmentId, d.departmentName)
      setDepartments(map)
    }

    setOverview(aRes.data.data)
  }, [accessToken, clearAuth, navigate])

  useEffect(() => {
    void loadSnapshot()
    return () => abortRef.current?.abort()
  }, [loadSnapshot])

  const openCount = useMemo(() => {
    if (!overview) return 0
    return Math.max(0, overview.total - (overview.byStatus.CLOSED ?? 0))
  }, [overview])

  const breakdown = useMemo(() => {
    if (!overview) return []
    return overview.departments
      .map(d => ({
        id: d.departmentId,
        label: d.departmentId ? (departments.get(d.departmentId) ?? d.departmentId) : t('unassignedLabel'),
        count: d.count,
      }))
      .sort((a, b) => b.count - a.count)
  }, [overview, departments, t])

  return (
    <StaffShell
      role="admin"
      active="overview"
      deptName={t('allDepartments')}
      title={t('adminOverviewTitle')}
      subtitle={t('adminOverviewSubtitle')}
      navigate={navigate}
      onSignOut={onSignOut}
    >
      <div className="ops-toolbar">
        <p className="detail-sim-note">{t('analyticsLiveNote')}</p>
        <ActionButton variant="secondary" disabled={loading} onClick={() => void loadSnapshot()}>
          <RefreshCw size={15} aria-hidden />
          <span>{t('refreshSnapshot')}</span>
        </ActionButton>
      </div>

      {loading && <LoadingState label={t('loadingOverview')} rows={3} />}

      {!loading && error && (
        <StatePanel
          tone="error"
          message={t(error.key)}
          requestId={error.requestId}
          referenceLabel={t('reference')}
          action={<ActionButton onClick={() => void loadSnapshot()}>{t('retry')}</ActionButton>}
        />
      )}

      {!loading && !error && overview && (
        <>
          <div className="admin-kpi-grid">
            <article className="admin-kpi-card">
              <span className="admin-kpi-label">{t('openSnapshotLabel')}</span>
              <strong className="admin-kpi-value tabular">{openCount}</strong>
              <AppLink to="/admin/grievances" navigate={navigate} className="section-link">
                <span>{t('openSectionCta')}</span>
                <ArrowRight size={14} aria-hidden />
              </AppLink>
            </article>
            <article className="admin-kpi-card">
              <span className="admin-kpi-label">{t('reviewsOpenLabel')}</span>
              <strong className="admin-kpi-value tabular">{overview.pendingReviews}</strong>
              <AppLink to="/admin/reviews" navigate={navigate} className="section-link">
                <span>{t('openSectionCta')}</span>
                <ArrowRight size={14} aria-hidden />
              </AppLink>
            </article>
            <article className="admin-kpi-card">
              <span className="admin-kpi-label">{t('incidentsCountLabel')}</span>
              <strong className="admin-kpi-value tabular">{overview.incidents}</strong>
              <AppLink to="/admin/incidents" navigate={navigate} className="section-link">
                <span>{t('openSectionCta')}</span>
                <ArrowRight size={14} aria-hidden />
              </AppLink>
            </article>
            <article className="admin-kpi-card">
              <span className="admin-kpi-label">{t('alertsOpenLabel')}</span>
              <strong className="admin-kpi-value tabular">{overview.activeAlerts}</strong>
              <AppLink to="/admin/alerts" navigate={navigate} className="section-link">
                <span>{t('openSectionCta')}</span>
                <ArrowRight size={14} aria-hidden />
              </AppLink>
            </article>
          </div>

          <section className="detail-card" aria-labelledby="dept-breakdown-heading">
            <h2 id="dept-breakdown-heading">{t('deptBreakdownTitle')}</h2>
            {breakdown.length === 0 ? (
              <p className="detail-empty-timeline">{t('officerQueueEmpty')}</p>
            ) : (
              <ul className="dept-breakdown-list">
                {breakdown.map(row => (
                  <li key={row.id ?? '__unassigned__'} className="dept-breakdown-row">
                    <span>{row.label}</span>
                    <div className="dept-breakdown-right">
                      <strong className="tabular">{t('deptBreakdownCount', { count: row.count })}</strong>
                      <AppLink
                        to={row.id ? `/admin/grievances?departmentId=${encodeURIComponent(row.id)}` : '/admin/reviews'}
                        navigate={navigate}
                        className="section-link"
                      >
                        <span>{t('openSectionCta')}</span>
                        <ArrowRight size={14} aria-hidden />
                      </AppLink>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </StaffShell>
  )
}
