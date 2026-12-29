import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowRight, RefreshCw } from 'lucide-react'
import type { Grievance } from '@nivaran/contracts'
import { ActionButton } from '../components/ActionButton'
import { LoadingState } from '../components/LoadingState'
import { StaffShell } from '../components/StaffShell'
import { StatePanel } from '../components/StatePanel'
import { callApi, errorKeyForCode } from '../lib/api'
import { useAuth } from '../lib/auth'
import type { LocaleKey } from '../lib/locale'
import { AppLink } from '../lib/router'

type Snapshot = {
  openGrievances: Grievance[]
  grievancesMore: boolean
  reviewsCount: number
  reviewsMore: boolean
  incidentsCount: number
  incidentsMore: boolean
  openAlertsCount: number
  alertsMore: boolean
}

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
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null)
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

    const [gRes, rRes, iRes, aRes, dRes] = await Promise.all([
      callApi({ route: 'grievances', token: accessToken, input: { limit: 100 }, signal: controller.signal }),
      callApi({ route: 'reviews', token: accessToken, input: { limit: 100 }, signal: controller.signal }),
      callApi({ route: 'incidents', token: accessToken, input: { limit: 100 }, signal: controller.signal }),
      callApi({ route: 'alerts', token: accessToken, input: { limit: 100 }, signal: controller.signal }),
      callApi({ route: 'departments', token: accessToken, input: { limit: 100 }, signal: controller.signal }),
    ])
    if (controller.signal.aborted) return
    setLoading(false)

    const unauth = [gRes, rRes, iRes, aRes, dRes].find(r => !r.ok && r.code === 'UNAUTHENTICATED')
    if (unauth) {
      clearAuth(true)
      navigate('/sign-in?returnTo=%2Fadmin', true)
      return
    }
    const firstError = [gRes, rRes, iRes, aRes].find(r => !r.ok)
    if (firstError && !firstError.ok) {
      setError({ key: errorKeyForCode(firstError.code), requestId: firstError.requestId })
      return
    }

    if (dRes.ok) {
      const map = new Map<string, string>()
      for (const d of dRes.data.data) map.set(d.departmentId, d.departmentName)
      setDepartments(map)
    }

    const openGrievances = gRes.ok ? gRes.data.data.filter(g => g.status !== 'CLOSED') : []
    const openAlertsCount = aRes.ok
      ? aRes.data.data.filter(a => a.acknowledgedAt === null && a.status !== 'ACKNOWLEDGED').length
      : 0

    setSnapshot({
      openGrievances,
      grievancesMore: gRes.ok ? gRes.data.meta.nextCursor !== null : false,
      reviewsCount: rRes.ok ? rRes.data.data.length : 0,
      reviewsMore: rRes.ok ? rRes.data.meta.nextCursor !== null : false,
      incidentsCount: iRes.ok ? iRes.data.data.length : 0,
      incidentsMore: iRes.ok ? iRes.data.meta.nextCursor !== null : false,
      openAlertsCount,
      alertsMore: aRes.ok ? aRes.data.meta.nextCursor !== null : false,
    })
  }, [accessToken, clearAuth, navigate])

  useEffect(() => {
    void loadSnapshot()
    return () => abortRef.current?.abort()
  }, [loadSnapshot])

  const breakdown = useMemo(() => {
    if (!snapshot) return []
    const counts = new Map<string, { id: string | null; label: string; count: number }>()
    for (const g of snapshot.openGrievances) {
      const key = g.departmentId ?? '__unassigned__'
      const prev = counts.get(key)
      if (prev) {
        prev.count += 1
      } else {
        counts.set(key, {
          id: g.departmentId,
          label: g.departmentId ? (departments.get(g.departmentId) ?? g.departmentId) : t('unassignedLabel'),
          count: 1,
        })
      }
    }
    return [...counts.values()].sort((a, b) => b.count - a.count)
  }, [snapshot, departments, t])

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
        <p className="detail-sim-note">{t('snapshotLimitNote')}</p>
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

      {!loading && !error && snapshot && (
        <>
          <div className="admin-kpi-grid">
            <article className="admin-kpi-card">
              <span className="admin-kpi-label">{t('openSnapshotLabel')}</span>
              <strong className="admin-kpi-value tabular">
                {snapshot.openGrievances.length}{snapshot.grievancesMore ? '+' : ''}
              </strong>
              <AppLink to="/admin/grievances" navigate={navigate} className="section-link">
                <span>{t('openSectionCta')}</span>
                <ArrowRight size={14} aria-hidden />
              </AppLink>
            </article>
            <article className="admin-kpi-card">
              <span className="admin-kpi-label">{t('reviewsOpenLabel')}</span>
              <strong className="admin-kpi-value tabular">
                {snapshot.reviewsCount}{snapshot.reviewsMore ? '+' : ''}
              </strong>
              <AppLink to="/admin/reviews" navigate={navigate} className="section-link">
                <span>{t('openSectionCta')}</span>
                <ArrowRight size={14} aria-hidden />
              </AppLink>
            </article>
            <article className="admin-kpi-card">
              <span className="admin-kpi-label">{t('incidentsCountLabel')}</span>
              <strong className="admin-kpi-value tabular">
                {snapshot.incidentsCount}{snapshot.incidentsMore ? '+' : ''}
              </strong>
              <AppLink to="/admin/incidents" navigate={navigate} className="section-link">
                <span>{t('openSectionCta')}</span>
                <ArrowRight size={14} aria-hidden />
              </AppLink>
            </article>
            <article className="admin-kpi-card">
              <span className="admin-kpi-label">{t('alertsOpenLabel')}</span>
              <strong className="admin-kpi-value tabular">
                {snapshot.openAlertsCount}{snapshot.alertsMore ? '+' : ''}
              </strong>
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
