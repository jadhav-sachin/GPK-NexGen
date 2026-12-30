import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AlertTriangle, Building2, ClipboardList, Flame, RefreshCw, Search } from 'lucide-react'
import type { DepartmentOverviewRecord } from '@nivaran/contracts'
import { ActionButton } from '../components/ActionButton'
import { LoadingState } from '../components/LoadingState'
import { StaffShell } from '../components/StaffShell'
import { StatePanel } from '../components/StatePanel'
import { StatusLabel } from '../components/StatusLabel'
import { callApi, errorKeyForCode } from '../lib/api'
import { useAuth } from '../lib/auth'
import type { LocaleKey } from '../lib/locale'
import { AppLink } from '../lib/router'
import { getStaffPortalStrings } from './staff-portal-locale'

export function AdminDepartmentsView({
  navigate,
  onSignOut,
}: {
  navigate: (to: string, replace?: boolean) => void
  onSignOut: () => Promise<void>
}) {
  const { t, i18n } = useTranslation()
  const staffStrings = getStaffPortalStrings(i18n.language)
  const { accessToken, clearAuth } = useAuth()
  const [departments, setDepartments] = useState<DepartmentOverviewRecord[]>([])
  const [search, setSearch] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<{ key: LocaleKey; requestId?: string | undefined } | null>(null)
  const abortRef = useRef<AbortController | null>(null)

  const loadDepartments = useCallback(async () => {
    if (!accessToken) return
    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller
    setLoading(true)
    setError(null)
    const res = await callApi({
      route: 'adminDepartments',
      token: accessToken,
      signal: controller.signal,
    })
    if (controller.signal.aborted) return
    setLoading(false)
    if (!res.ok) {
      if (res.code === 'UNAUTHENTICATED') {
        clearAuth(true)
        navigate('/staff/sign-in?returnTo=%2Fadmin%2Fdepartments', true)
        return
      }
      setError({ key: errorKeyForCode(res.code), requestId: res.requestId })
      return
    }
    setDepartments(res.data.data)
  }, [accessToken, clearAuth, navigate])

  useEffect(() => {
    void loadDepartments()
    return () => abortRef.current?.abort()
  }, [loadDepartments])

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return departments
    return departments.filter(
      d =>
        d.departmentId.toLowerCase().includes(q) ||
        d.departmentName.toLowerCase().includes(q) ||
        d.serviceScope.toLowerCase().includes(q),
    )
  }, [departments, search])

  const totals = useMemo(() => {
    return departments.reduce(
      (acc, d) => ({
        active: acc.active + d.activeGrievances,
        slaRisks: acc.slaRisks + d.slaRisks,
        escalated: acc.escalated + d.escalatedGrievances,
      }),
      { active: 0, slaRisks: 0, escalated: 0 },
    )
  }, [departments])

  const headerActions = (
    <ActionButton variant="secondary" disabled={loading} onClick={() => void loadDepartments()}>
      <RefreshCw size={15} aria-hidden />
      <span>{staffStrings.refreshAction}</span>
    </ActionButton>
  )

  return (
    <StaffShell
      role="admin"
      active="departments"
      deptName={t('allDepartments')}
      title={staffStrings.departmentsTitle}
      subtitle=""
      headerActions={headerActions}
      navigate={navigate}
      onSignOut={onSignOut}
    >
      {!loading && !error && departments.length > 0 && (
        <div className="staff-kpi-grid">
          <div className="staff-kpi-card">
            <div className="staff-kpi-head">
              <span className="staff-kpi-label">{staffStrings.totalDepartmentsLabel}</span>
              <span className="staff-kpi-icon" data-tone="info" aria-hidden="true">
                <Building2 size={17} />
              </span>
            </div>
            <span className="staff-kpi-value">{departments.length}</span>
          </div>
          <div className="staff-kpi-card">
            <div className="staff-kpi-head">
              <span className="staff-kpi-label">{staffStrings.activeGrievancesLabel}</span>
              <span className="staff-kpi-icon" aria-hidden="true">
                <ClipboardList size={17} />
              </span>
            </div>
            <span className="staff-kpi-value">{totals.active}</span>
          </div>
          <div className="staff-kpi-card">
            <div className="staff-kpi-head">
              <span className="staff-kpi-label">{staffStrings.slaRisksLabel}</span>
              <span className="staff-kpi-icon" data-tone="warn" aria-hidden="true">
                <AlertTriangle size={17} />
              </span>
            </div>
            <span className="staff-kpi-value">{totals.slaRisks}</span>
          </div>
          <div className="staff-kpi-card">
            <div className="staff-kpi-head">
              <span className="staff-kpi-label">{staffStrings.escalatedColumn}</span>
              <span className="staff-kpi-icon" data-tone="danger" aria-hidden="true">
                <Flame size={17} />
              </span>
            </div>
            <span className="staff-kpi-value">{totals.escalated}</span>
          </div>
        </div>
      )}

      <div className="staff-filter-bar">
        <div className="staff-filter-group staff-filter-group--grow">
          <label htmlFor="dept-search" className="staff-filter-label">
            {staffStrings.searchFieldLabel}
          </label>
          <div className="staff-search-wrap">
            <Search size={15} aria-hidden />
            <input
              id="dept-search"
              type="search"
              className="staff-filter-select"
              placeholder={staffStrings.searchDepartmentsPlaceholder}
              value={search}
              onChange={e => setSearch(e.target.value)}
            />
          </div>
        </div>
      </div>

      {loading && <LoadingState label={t('loadingOverview')} rows={3} />}
      {!loading && error && (
        <StatePanel
          tone="error"
          message={t(error.key)}
          requestId={error.requestId}
          referenceLabel={t('reference')}
          action={<ActionButton onClick={() => void loadDepartments()}>{t('retry')}</ActionButton>}
        />
      )}

      {!loading && !error && filtered.length === 0 && (
        <StatePanel tone="info" message={staffStrings.noDepartmentsFound} />
      )}

      {!loading && !error && filtered.length > 0 && (
        <div className="staff-panel staff-panel--flush">
          <div className="staff-table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>{staffStrings.filterDepartment}</th>
                  <th>{staffStrings.serviceScopeColumn}</th>
                  <th>{staffStrings.levelDutyOfficer}</th>
                  <th>{staffStrings.levelSupervisor}</th>
                  <th>{staffStrings.levelSeniorOfficer}</th>
                  <th className="num-col">{staffStrings.staffColumn}</th>
                  <th className="num-col">{staffStrings.statusActive}</th>
                  <th className="num-col">{staffStrings.tasksColumn}</th>
                  <th className="num-col">{staffStrings.slaRisksColumn}</th>
                  <th className="num-col">{staffStrings.escalatedColumn}</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map(dept => {
                  const renderLead = (lead: DepartmentOverviewRecord['dutyOfficer']) =>
                    lead ? (
                      <span>{lead.displayName ?? staffStrings.roleOfficer}</span>
                    ) : (
                      <StatusLabel tone="warn" label={staffStrings.unassignedLabel} />
                    )

                  return (
                    <tr key={dept.departmentId}>
                      <td>
                        <AppLink
                          to={`/admin/grievances?departmentId=${encodeURIComponent(dept.departmentId)}`}
                          navigate={navigate}
                          className="inline-link"
                        >
                          <Building2 size={14} aria-hidden />
                          <span>{dept.departmentName}</span>
                        </AppLink>
                      </td>
                      <td style={{ maxWidth: 210, color: 'var(--adm-muted)', fontSize: '0.8125rem' }}>{dept.serviceScope}</td>
                      <td>{renderLead(dept.dutyOfficer)}</td>
                      <td>{renderLead(dept.supervisor)}</td>
                      <td>{renderLead(dept.seniorOfficer)}</td>
                      <td className="num-col">{dept.assignedEmployees}</td>
                      <td className="num-col">{dept.activeGrievances}</td>
                      <td className="num-col">{dept.pendingTasks}</td>
                      <td className="num-col">{dept.slaRisks}</td>
                      <td className="num-col">{dept.escalatedGrievances}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </StaffShell>
  )
}
