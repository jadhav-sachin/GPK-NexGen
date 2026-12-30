import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  BarChart3,
  BellRing,
  Building2,
  ClipboardCheck,
  GitMerge,
  Inbox,
  RefreshCw,
  ShieldCheck,
  Table2,
  UserMinus,
  Users,
} from 'lucide-react'
import type { Grievance, RouteResponse } from '@nivaran/contracts'
import { ActionButton } from '../components/ActionButton'
import { LoadingState } from '../components/LoadingState'
import { StaffShell } from '../components/StaffShell'
import { StatePanel } from '../components/StatePanel'
import { StatusLabel, toneForGrievanceStatus } from '../components/StatusLabel'
import { callApi, errorKeyForCode } from '../lib/api'
import { useAuth } from '../lib/auth'
import type { LocaleKey } from '../lib/locale'
import { AppLink } from '../lib/router'
import { getPolicyLiveStrings } from './policy-live-locale'
import { getStaffPortalStrings } from './staff-portal-locale'

type AnalyticsOverview = RouteResponse<'analytics'>['data']
type GrievanceListItem = Grievance
type DepartmentItem = RouteResponse<'departments'>['data'][number]

type KpiFilter = 'all' | 'open' | 'unassigned' | 'at_risk' | 'senior_review'

export function AdminOverviewView({
  navigate,
  onSignOut,
}: {
  navigate: (to: string, replace?: boolean) => void
  onSignOut: () => Promise<void>
}) {
  const { t, i18n } = useTranslation()
  const staffStrings = getStaffPortalStrings(i18n.language)
  const policyStrings = getPolicyLiveStrings(i18n.language)
  const { accessToken, clearAuth } = useAuth()
  const [departments, setDepartments] = useState<DepartmentItem[]>([])
  const [overview, setOverview] = useState<AnalyticsOverview | null>(null)
  const [cases, setCases] = useState<GrievanceListItem[]>([])
  const [selectedDept, setSelectedDept] = useState<string>('ALL')
  const [kpiFilter, setKpiFilter] = useState<KpiFilter>('open')
  const [showWorkloadTable, setShowWorkloadTable] = useState(false)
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
    const [aRes, dRes, gRes] = await Promise.all([
      callApi({
        route: 'analytics',
        token: accessToken,
        input: { scope: 'LIVE', from: fromIso, to: nowIso },
        signal: controller.signal,
      }),
      callApi({ route: 'departments', token: accessToken, input: { limit: 100 }, signal: controller.signal }),
      callApi({
        route: 'grievances',
        token: accessToken,
        input: { limit: 50 },
        signal: controller.signal,
      }),
    ])
    if (controller.signal.aborted) return
    setLoading(false)

    const unauth = [aRes, dRes, gRes].find(r => !r.ok && r.code === 'UNAUTHENTICATED')
    if (unauth) {
      clearAuth(true)
      navigate('/staff/sign-in?returnTo=%2Fadmin', true)
      return
    }
    if (!aRes.ok) {
      setError({ key: errorKeyForCode(aRes.code), requestId: aRes.requestId })
      return
    }

    if (dRes.ok) setDepartments(dRes.data.data)
    if (gRes.ok) setCases(gRes.data.data)
    setOverview(aRes.data.data)
  }, [accessToken, clearAuth, navigate])

  useEffect(() => {
    void loadSnapshot()
    return () => abortRef.current?.abort()
  }, [loadSnapshot])

  const deptNameMap = useMemo(() => {
    const map = new Map<string, string>()
    for (const d of departments) map.set(d.departmentId, d.departmentName)
    return map
  }, [departments])

  const filteredCases = useMemo(() => {
    if (selectedDept === 'ALL') return cases
    return cases.filter(c => c.departmentId === selectedDept)
  }, [cases, selectedDept])

  const counts = useMemo(() => {
    const open = filteredCases.filter(c => c.status !== 'CLOSED')
    const unassigned = open.filter(c => !c.departmentId)
    const atRisk = open.filter(c => c.priority === 'CRITICAL' || c.priority === 'HIGH')
    const seniorReview = open.filter(c => c.status === 'HUMAN_REVIEW')
    return {
      open:
        selectedDept === 'ALL' && overview
          ? Math.max(0, overview.total - (overview.byStatus.CLOSED ?? 0))
          : open.length,
      unassigned: unassigned.length,
      atRisk:
        selectedDept === 'ALL' && overview
          ? Math.max(atRisk.length, overview.activeAlerts)
          : atRisk.length,
      seniorReview:
        selectedDept === 'ALL' && overview
          ? Math.max(seniorReview.length, overview.pendingReviews)
          : seniorReview.length,
    }
  }, [filteredCases, overview, selectedDept])

  const decisionQueue = useMemo(() => {
    const base = filteredCases.filter(c => {
      if (kpiFilter === 'open') return c.status !== 'CLOSED'
      if (kpiFilter === 'unassigned') return c.status !== 'CLOSED' && !c.departmentId
      if (kpiFilter === 'at_risk') {
        return c.status !== 'CLOSED' && (c.priority === 'CRITICAL' || c.priority === 'HIGH')
      }
      if (kpiFilter === 'senior_review') {
        return c.status !== 'CLOSED' && c.status === 'HUMAN_REVIEW'
      }
      return true
    })

    const urgencyScore = (c: GrievanceListItem) => {
      let score = 0
      if (c.status === 'HUMAN_REVIEW') score += 30
      if (!c.departmentId) score += 20
      if (c.priority === 'CRITICAL') score += 35
      else if (c.priority === 'HIGH') score += 20
      return score
    }

    return [...base].sort((a, b) => urgencyScore(b) - urgencyScore(a)).slice(0, 6)
  }, [filteredCases, kpiFilter])

  const workloadRows = useMemo(() => {
    const countMap = new Map<string, number>()
    if (overview) {
      for (const d of overview.departments) {
        countMap.set(d.departmentId ?? '__UNASSIGNED__', d.count)
      }
    }
    const rows = departments.map(d => ({
      id: d.departmentId,
      label: d.departmentName,
      count: countMap.get(d.departmentId) ?? 0,
    }))
    const unassignedCount = countMap.get('__UNASSIGNED__') ?? 0
    rows.push({
      id: '__UNASSIGNED__',
      label: t('unassignedLabel'),
      count: unassignedCount,
    })
    return rows.sort((a, b) => b.count - a.count)
  }, [overview, departments, t])

  const maxWorkload = useMemo(() => Math.max(1, ...workloadRows.map(r => r.count)), [workloadRows])
  const assignedTotal = useMemo(
    () => workloadRows.filter(r => r.id !== '__UNASSIGNED__').reduce((sum, r) => sum + r.count, 0),
    [workloadRows],
  )
  const awaitingTotal = useMemo(
    () => workloadRows.find(r => r.id === '__UNASSIGNED__')?.count ?? 0,
    [workloadRows],
  )

  const headerActions = (
    <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
      <ActionButton variant="secondary" disabled={loading} onClick={() => void loadSnapshot()}>
        <RefreshCw size={15} aria-hidden />
        <span>{staffStrings.refreshAction}</span>
      </ActionButton>
      <AppLink to="/admin/grievances" navigate={navigate} className="btn-link">
        <span>{staffStrings.openQueueLink}</span>
        <ArrowRight size={15} aria-hidden />
      </AppLink>
    </div>
  )

  const quickLinks = [
    { to: '/admin/departments', label: staffStrings.departmentsTitle, icon: Building2 },
    { to: '/admin/employees', label: staffStrings.employeesTitle, icon: Users },
    { to: '/admin/reviews', label: t('staffReviewsNav'), icon: ClipboardCheck },
    { to: '/admin/incidents', label: t('staffIncidentsNav'), icon: GitMerge },
    { to: '/admin/alerts', label: t('staffAlertsNav'), icon: BellRing },
    { to: '/admin/policy', label: policyStrings.navLabel, icon: ShieldCheck },
    { to: '/intelligence', label: t('staffIntelligenceNav'), icon: Activity },
  ]

  return (
    <StaffShell
      role="admin"
      active="overview"
      deptName={t('allDepartments')}
      title={t('adminOverviewTitle')}
      subtitle=""
      headerActions={headerActions}
      navigate={navigate}
      onSignOut={onSignOut}
    >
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

      {!loading && !error && (
        <>
          <div className="staff-kpi-grid" role="group" aria-label={t('adminOverviewTitle')}>
            <button
              type="button"
              className={`staff-kpi-card ${kpiFilter === 'open' ? 'is-selected' : ''}`}
              aria-pressed={kpiFilter === 'open'}
              onClick={() => setKpiFilter('open')}
            >
              <div className="staff-kpi-head">
                <span className="staff-kpi-label">{staffStrings.openCases}</span>
                <span className="staff-kpi-icon" data-tone="info" aria-hidden="true">
                  <Inbox size={17} />
                </span>
              </div>
              <span className="staff-kpi-value">{counts.open}</span>
            </button>

            <button
              type="button"
              className={`staff-kpi-card ${kpiFilter === 'unassigned' ? 'is-selected' : ''}`}
              aria-pressed={kpiFilter === 'unassigned'}
              onClick={() => setKpiFilter('unassigned')}
            >
              <div className="staff-kpi-head">
                <span className="staff-kpi-label">{staffStrings.unassignedCases}</span>
                <span className="staff-kpi-icon" data-tone="warn" aria-hidden="true">
                  <UserMinus size={17} />
                </span>
              </div>
              <span className="staff-kpi-value">{counts.unassigned}</span>
            </button>

            <button
              type="button"
              className={`staff-kpi-card ${kpiFilter === 'at_risk' ? 'is-selected' : ''}`}
              aria-pressed={kpiFilter === 'at_risk'}
              onClick={() => setKpiFilter('at_risk')}
            >
              <div className="staff-kpi-head">
                <span className="staff-kpi-label">{staffStrings.atRiskCases}</span>
                <span className="staff-kpi-icon" data-tone="danger" aria-hidden="true">
                  <AlertTriangle size={17} />
                </span>
              </div>
              <span className="staff-kpi-value">{counts.atRisk}</span>
            </button>

            <button
              type="button"
              className={`staff-kpi-card ${kpiFilter === 'senior_review' ? 'is-selected' : ''}`}
              aria-pressed={kpiFilter === 'senior_review'}
              onClick={() => setKpiFilter('senior_review')}
            >
              <div className="staff-kpi-head">
                <span className="staff-kpi-label">{staffStrings.seniorReviewCases}</span>
                <span className="staff-kpi-icon" aria-hidden="true">
                  <ClipboardCheck size={17} />
                </span>
              </div>
              <span className="staff-kpi-value">{counts.seniorReview}</span>
            </button>
          </div>

          <div className="staff-filter-bar" role="region" aria-label={staffStrings.filterDepartment}>
            <div className="staff-filter-group">
              <label htmlFor="admin-dept-filter" className="staff-filter-label">
                {staffStrings.filterDepartment}
              </label>
              <select
                id="admin-dept-filter"
                className="staff-filter-select"
                value={selectedDept}
                onChange={e => setSelectedDept(e.target.value)}
              >
                <option value="ALL">{t('allDepartments')}</option>
                {departments.map(d => (
                  <option key={d.departmentId} value={d.departmentId}>
                    {d.departmentName}
                  </option>
                ))}
              </select>
            </div>

            {selectedDept !== 'ALL' && (
              <ActionButton variant="secondary" onClick={() => setSelectedDept('ALL')}>
                {staffStrings.clearFilters}
              </ActionButton>
            )}
          </div>

          <div className="staff-decision-grid">
            <section className="staff-panel" aria-labelledby="needs-decision-heading">
              <div className="staff-panel-header">
                <h2 id="needs-decision-heading" className="staff-panel-title">
                  {staffStrings.needsDecisionTitle}
                </h2>
                <AppLink to="/admin/grievances" navigate={navigate} className="inline-link">
                  <span>{staffStrings.openQueueLink}</span>
                  <ArrowRight size={15} aria-hidden />
                </AppLink>
              </div>

              {decisionQueue.length === 0 ? (
                <StatePanel tone="info" message={staffStrings.noCasesInFilter} />
              ) : (
                <div className="staff-queue-list">
                  {decisionQueue.map(item => {
                    const deptLabel = item.departmentId
                      ? (deptNameMap.get(item.departmentId) ?? item.departmentId)
                      : t('unassignedLabel')
                    return (
                      <AppLink
                        key={item.grievanceId}
                        to={`/admin/grievances/${item.grievanceId}`}
                        navigate={navigate}
                        className="staff-queue-row"
                      >
                        <div className="staff-queue-row-main">
                          <p className="staff-queue-row-title">{item.summary || item.reference}</p>
                          <div className="staff-queue-row-meta">
                            <span
                              className="staff-queue-priority-dot"
                              data-priority={item.priority}
                              aria-hidden="true"
                            />
                            <span className="tabular">{item.reference}</span>
                            <span>·</span>
                            <span>{t(`priority_${item.priority}`)}</span>
                            <span>·</span>
                            <span>{deptLabel}</span>
                          </div>
                        </div>
                        <div className="staff-queue-row-end">
                          <StatusLabel label={t(`status_${item.status}`)} tone={toneForGrievanceStatus(item.status)} />
                          <ArrowRight size={15} aria-hidden />
                        </div>
                      </AppLink>
                    )
                  })}
                </div>
              )}
            </section>

            <section className="staff-panel" aria-labelledby="dept-workload-heading">
              <div className="staff-panel-header">
                <div>
                  <h2 id="dept-workload-heading" className="staff-panel-title">
                    {staffStrings.openCasesByDeptTitle}
                  </h2>
                  <p className="staff-panel-meta">
                    {assignedTotal} {staffStrings.assignedCountLabel} · {awaitingTotal} {staffStrings.awaitingAssignmentLabel}
                  </p>
                </div>
                <button
                  type="button"
                  className="secondary-btn"
                  onClick={() => setShowWorkloadTable(prev => !prev)}
                  aria-pressed={showWorkloadTable}
                >
                  {showWorkloadTable ? <BarChart3 size={15} aria-hidden /> : <Table2 size={15} aria-hidden />}
                  <span>{showWorkloadTable ? staffStrings.cardSummaryView : staffStrings.tableSummaryView}</span>
                </button>
              </div>

              {showWorkloadTable ? (
                <div className="staff-table-wrap">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>{staffStrings.filterDepartment}</th>
                        <th className="num-col">{staffStrings.openCases}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {workloadRows.map(row => (
                        <tr key={row.id}>
                          <td>{row.label}</td>
                          <td className="num-col">{row.count}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="staff-workload-list">
                  {workloadRows.slice(0, 8).map(row => (
                    <div key={row.id} className="staff-workload-item">
                      <div className="staff-workload-row">
                        <span>{row.label}</span>
                        <strong>{row.count}</strong>
                      </div>
                      <div className="staff-workload-track" aria-hidden="true">
                        <div
                          className="staff-workload-fill"
                          style={{ width: `${Math.round((row.count / maxWorkload) * 100)}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <AppLink to="/admin/departments" navigate={navigate} className="inline-link">
                <span>{staffStrings.viewAllDepartments}</span>
                <ArrowRight size={15} aria-hidden />
              </AppLink>
            </section>
          </div>

          <div className="staff-quick-links">
            {quickLinks.map(item => {
              const Icon = item.icon
              return (
                <AppLink key={item.to} to={item.to} navigate={navigate} className="staff-quick-link-card">
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 10 }}>
                    <span className="staff-quick-link-icon" aria-hidden="true">
                      <Icon size={16} />
                    </span>
                    <span>{item.label}</span>
                  </span>
                  <ArrowRight size={15} aria-hidden />
                </AppLink>
              )
            })}
          </div>
        </>
      )}
    </StaffShell>
  )
}
