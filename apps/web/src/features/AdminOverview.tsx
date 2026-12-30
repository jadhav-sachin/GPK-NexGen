import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Inbox,
  RefreshCw,
  UserMinus,
} from 'lucide-react'
import type { Grievance, RouteResponse } from '@nivaran/contracts'
import { ActionButton } from '../components/ActionButton'
import { LoadingState } from '../components/LoadingState'
import { StaffShell } from '../components/StaffShell'
import { StatePanel } from '../components/StatePanel'
import { callApi, errorKeyForCode } from '../lib/api'
import { useAuth } from '../lib/auth'
import type { LocaleKey } from '../lib/locale'
import { AppLink } from '../lib/router'
import { getStaffPortalStrings } from './staff-portal-locale'

type AnalyticsOverview = RouteResponse<'analytics'>['data']
type GrievanceListItem = Grievance
type DepartmentItem = RouteResponse<'departments'>['data'][number]

const REASON_LABELS: Record<string, string> = {
  UNKNOWN_JURISDICTION: 'Jurisdiction requires verification',
  LOW_CONFIDENCE: 'Classification requires review',
  SENSITIVE_CASE: 'Authorized review required',
  ASSIGNMENT_FAILED: 'Assignment requires attention',
  TRANSFER_LOOP: 'Transfer loop detected',
  SLA_BREACH: 'Deadline breached',
}

function formatInterventionReason(item: GrievanceListItem): string {
  const raw = item.summary ?? ''
  const match = /\(([A-Z0-9_]+)\)/.exec(raw)
  const mappedLabel = match?.[1] ? REASON_LABELS[match[1]] : undefined
  if (mappedLabel) return mappedLabel
  if (item.status === 'HUMAN_REVIEW') return 'Authorized review required'
  if (!item.departmentId) return 'Assignment requires attention'
  if (item.priority === 'CRITICAL') return 'Critical priority attention'
  if (item.priority === 'HIGH') return 'High priority attention'
  return 'Requires review'
}

function displayTitleForCase(item: GrievanceListItem): string {
  const raw = (item.summary ?? '').trim()
  if (!raw || /^Policy requires human review\b/i.test(raw)) {
    return item.reference
  }
  return raw
}

export function AdminOverviewView({
  navigate,
  onSignOut,
}: {
  navigate: (to: string, replace?: boolean) => void
  onSignOut: () => Promise<void>
}) {
  const { t, i18n } = useTranslation()
  const staffStrings = getStaffPortalStrings(i18n.language)
  const { accessToken, clearAuth } = useAuth()
  const [departments, setDepartments] = useState<DepartmentItem[]>([])
  const [overview, setOverview] = useState<AnalyticsOverview | null>(null)
  const [cases, setCases] = useState<GrievanceListItem[]>([])
  const [selectedDept, setSelectedDept] = useState<string>('ALL')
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
    const openList = filteredCases.filter(c => c.status !== 'CLOSED')
    const resolvedList = filteredCases.filter(c => c.status === 'CLOSED')
    const unassigned = openList.filter(c => !c.departmentId)
    const nowMs = Date.now()
    const overdue = openList.filter(c => c.dueAt && Date.parse(c.dueAt) < nowMs)
    const atRisk = openList.filter(c => {
      if (c.dueAt && Date.parse(c.dueAt) < nowMs) return false
      return c.priority === 'CRITICAL' || c.priority === 'HIGH'
    })
    const intervention = openList.filter(c => c.status === 'HUMAN_REVIEW')

    if (selectedDept === 'ALL' && overview) {
      const overviewResolved = overview.byStatus.CLOSED ?? 0
      const overviewOpen = Math.max(0, overview.total - overviewResolved)
      return {
        open: overviewOpen,
        resolved: overviewResolved,
        unassigned: overview.departments.find(d => d.departmentId === null)?.count ?? unassigned.length,
        atRisk: Math.max(atRisk.length, overview.activeAlerts),
        overdue: overdue.length,
        intervention: Math.max(intervention.length, overview.pendingReviews),
      }
    }

    return {
      open: openList.length,
      resolved: resolvedList.length,
      unassigned: unassigned.length,
      atRisk: atRisk.length,
      overdue: overdue.length,
      intervention: intervention.length,
    }
  }, [filteredCases, overview, selectedDept])

  const needsAttention = useMemo(() => {
    const openList = filteredCases.filter(c => c.status !== 'CLOSED')
    const urgencyScore = (c: GrievanceListItem) => {
      let score = 0
      if (c.status === 'HUMAN_REVIEW') score += 30
      if (!c.departmentId) score += 20
      if (c.priority === 'CRITICAL') score += 35
      else if (c.priority === 'HIGH') score += 20
      return score
    }
    return [...openList].sort((a, b) => urgencyScore(b) - urgencyScore(a)).slice(0, 5)
  }, [filteredCases])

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
      isUnassigned: false,
    }))
    const unassignedCount = countMap.get('__UNASSIGNED__') ?? 0
    rows.sort((a, b) => b.count - a.count)
    rows.push({
      id: '__UNASSIGNED__',
      label: t('unassignedLabel'),
      count: unassignedCount,
      isUnassigned: true,
    })
    return rows
  }, [overview, departments, t])

  const headerActions = (
    <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
      <select
        id="admin-dept-filter"
        aria-label={staffStrings.filterDepartment}
        className="staff-filter-select"
        value={selectedDept}
        onChange={e => setSelectedDept(e.target.value)}
        style={{ minWidth: 180, height: 38 }}
      >
        <option value="ALL">{t('allDepartments')}</option>
        {departments.map(d => (
          <option key={d.departmentId} value={d.departmentId}>
            {d.departmentName}
          </option>
        ))}
      </select>
      <ActionButton variant="secondary" disabled={loading} onClick={() => void loadSnapshot()}>
        <RefreshCw size={15} aria-hidden />
        <span>{staffStrings.refreshAction}</span>
      </ActionButton>
    </div>
  )

  const statCards = [
    {
      label: 'Open grievances',
      value: counts.open,
      to: selectedDept !== 'ALL' ? `/admin/grievances?departmentId=${selectedDept}` : '/admin/grievances',
      icon: Inbox,
      tone: 'info',
    },
    {
      label: 'Resolved grievances',
      value: counts.resolved,
      to: selectedDept !== 'ALL' ? `/admin/grievances?status=CLOSED&departmentId=${selectedDept}` : '/admin/grievances?status=CLOSED',
      icon: CheckCircle2,
      tone: 'success',
    },
    {
      label: 'Unassigned',
      value: counts.unassigned,
      to: '/admin/grievances',
      icon: UserMinus,
      tone: 'warn',
    },
    {
      label: 'At risk of delay',
      value: counts.atRisk,
      to: '/admin/alerts',
      icon: Clock,
      tone: 'warn',
    },
    {
      label: 'Overdue',
      value: counts.overdue,
      to: '/admin/alerts',
      icon: AlertTriangle,
      tone: 'danger',
    },
    {
      label: 'Intervention required',
      value: counts.intervention,
      to: '/admin/reviews',
      icon: ClipboardCheck,
      tone: 'default',
    },
  ]

  return (
    <StaffShell
      role="admin"
      active="overview"
      deptName={selectedDept === 'ALL' ? t('allDepartments') : (deptNameMap.get(selectedDept) ?? t('allDepartments'))}
      title="District Overview"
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
          <div
            className="staff-kpi-grid"
            role="group"
            aria-label="District Overview"
            style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(165px, 1fr))' }}
          >
            {statCards.map(card => {
              const Icon = card.icon
              return (
                <AppLink key={card.label} to={card.to} navigate={navigate} className="staff-kpi-card">
                  <div className="staff-kpi-head">
                    <span className="staff-kpi-label">{card.label}</span>
                    <span className="staff-kpi-icon" data-tone={card.tone === 'default' ? undefined : card.tone} aria-hidden="true">
                      <Icon size={16} />
                    </span>
                  </div>
                  <span className="staff-kpi-value">{card.value}</span>
                </AppLink>
              )
            })}
          </div>

          <div className="staff-decision-grid">
            <section className="staff-panel" aria-labelledby="needs-attention-heading">
              <div className="staff-panel-header">
                <h2 id="needs-attention-heading" className="staff-panel-title">
                  Needs attention
                </h2>
                <AppLink to="/admin/reviews" navigate={navigate} className="inline-link">
                  <span>View all</span>
                  <ArrowRight size={15} aria-hidden />
                </AppLink>
              </div>

              {needsAttention.length === 0 ? (
                <StatePanel tone="info" message={staffStrings.noCasesInFilter} />
              ) : (
                <div className="staff-table-wrap">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>ID</th>
                        <th>Grievance</th>
                        <th>Department</th>
                        <th>Reason</th>
                        <th>Priority</th>
                        <th><span className="sr-only">Actions</span></th>
                      </tr>
                    </thead>
                    <tbody>
                      {needsAttention.map(item => {
                        const deptLabel = item.departmentId
                          ? (deptNameMap.get(item.departmentId) ?? item.departmentId)
                          : t('unassignedLabel')
                        return (
                          <tr key={item.grievanceId}>
                            <td className="tabular" style={{ whiteSpace: 'nowrap' }}>{item.reference}</td>
                            <td style={{ fontWeight: 600 }}>{displayTitleForCase(item)}</td>
                            <td>{deptLabel}</td>
                            <td>{formatInterventionReason(item)}</td>
                            <td>{t(`priority_${item.priority}`)}</td>
                            <td style={{ textAlign: 'right' }}>
                              <AppLink to={`/admin/grievances/${item.grievanceId}`} navigate={navigate} className="inline-link">
                                <span>View</span>
                                <ArrowRight size={14} aria-hidden />
                              </AppLink>
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            <section className="staff-panel" aria-labelledby="dept-performance-heading">
              <div className="staff-panel-header">
                <h2 id="dept-performance-heading" className="staff-panel-title">
                  Department performance
                </h2>
                <AppLink to="/admin/departments" navigate={navigate} className="inline-link">
                  <span>{staffStrings.viewAllDepartments}</span>
                  <ArrowRight size={15} aria-hidden />
                </AppLink>
              </div>

              <div className="staff-table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Department</th>
                      <th className="num-col">Grievances</th>
                      <th><span className="sr-only">Actions</span></th>
                    </tr>
                  </thead>
                  <tbody>
                    {workloadRows.map(row => (
                      <tr key={row.id} style={row.isUnassigned ? { background: 'var(--adm-surface-subtle)' } : undefined}>
                        <td style={{ fontWeight: row.isUnassigned ? 600 : 500 }}>{row.label}</td>
                        <td className="num-col tabular">{row.count}</td>
                        <td style={{ textAlign: 'right' }}>
                          {!row.isUnassigned && (
                            <AppLink
                              to={`/admin/grievances?departmentId=${row.id}`}
                              navigate={navigate}
                              className="inline-link"
                            >
                              <span>View</span>
                              <ArrowRight size={14} aria-hidden />
                            </AppLink>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          </div>
        </>
      )}
    </StaffShell>
  )
}
