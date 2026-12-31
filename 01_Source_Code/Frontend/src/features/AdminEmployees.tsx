import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Award, RefreshCw, Search, ShieldCheck, UserCog, UserPlus, Users, X } from 'lucide-react'
import type { EmployeeRecord, OperationalLevel, RouteResponse } from '@nivaran/contracts'
import { ActionButton } from '../components/ActionButton'
import { Field } from '../components/Field'
import { LoadingState } from '../components/LoadingState'
import { StaffShell } from '../components/StaffShell'
import { StatePanel } from '../components/StatePanel'
import { StatusLabel } from '../components/StatusLabel'
import { callApi, errorKeyForCode } from '../lib/api'
import { useAuth } from '../lib/auth'
import type { LocaleKey } from '../lib/locale'
import { getStaffPortalStrings } from './staff-portal-locale'

type DepartmentItem = RouteResponse<'departments'>['data'][number]

const LEVELS: readonly OperationalLevel[] = ['DUTY_OFFICER', 'SUPERVISOR', 'SENIOR_OFFICER']

function initialsFor(name: string | null, fallback: string): string {
  const source = (name ?? fallback).trim()
  const parts = source.split(/\s+/).filter(Boolean)
  if (parts.length >= 2) return `${parts[0]![0] ?? ''}${parts[1]![0] ?? ''}`.toUpperCase()
  return source.slice(0, 2).toUpperCase()
}

export function AdminEmployeesView({
  navigate,
  onSignOut,
}: {
  navigate: (to: string, replace?: boolean) => void
  onSignOut: () => Promise<void>
}) {
  const { t, i18n } = useTranslation()
  const staffStrings = getStaffPortalStrings(i18n.language)
  const { accessToken, session, clearAuth } = useAuth()
  const [employees, setEmployees] = useState<EmployeeRecord[]>([])
  const [departments, setDepartments] = useState<DepartmentItem[]>([])
  const [search, setSearch] = useState('')
  const [filterDept, setFilterDept] = useState('')
  const [filterLevel, setFilterLevel] = useState('')
  const [filterActive, setFilterActive] = useState<'' | 'true' | 'false'>('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<{ key: LocaleKey; requestId?: string | undefined } | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)

  // Add employee drawer & confirm deactivation modal
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [confirmDeactivate, setConfirmDeactivate] = useState<EmployeeRecord | null>(null)
  const addBtnRef = useRef<HTMLButtonElement | null>(null)

  // Add employee form state
  const [newUserId, setNewUserId] = useState('')
  const [newDisplayName, setNewDisplayName] = useState('')
  const [newRole, setNewRole] = useState<'officer' | 'admin'>('officer')
  const [newDeptId, setNewDeptId] = useState('')
  const [newLevel, setNewLevel] = useState<OperationalLevel>('DUTY_OFFICER')
  const [newReviewUnassigned, setNewReviewUnassigned] = useState(false)
  const [newProtectedId, setNewProtectedId] = useState(false)
  const [creating, setCreating] = useState(false)

  const abortRef = useRef<AbortController | null>(null)

  const levelLabel = useCallback(
    (lvl: OperationalLevel): string => {
      switch (lvl) {
        case 'DUTY_OFFICER':
          return staffStrings.levelDutyOfficer
        case 'SUPERVISOR':
          return staffStrings.levelSupervisor
        case 'SENIOR_OFFICER':
          return staffStrings.levelSeniorOfficer
      }
    },
    [staffStrings],
  )

  const deptNameMap = useMemo(() => {
    const map = new Map<string, string>()
    for (const d of departments) map.set(d.departmentId, d.departmentName)
    return map
  }, [departments])

  const loadData = useCallback(async () => {
    if (!accessToken) return
    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller
    setLoading(true)
    setError(null)

    const [eRes, dRes] = await Promise.all([
      callApi({
        route: 'adminEmployees',
        token: accessToken,
        input: {
          limit: 200,
          ...(filterDept ? { departmentId: filterDept } : {}),
          ...(filterLevel ? { operationalLevel: filterLevel as OperationalLevel } : {}),
          ...(filterActive ? { active: filterActive } : {}),
          ...(search.trim() ? { search: search.trim() } : {}),
        },
        signal: controller.signal,
      }),
      callApi({ route: 'departments', token: accessToken, input: { limit: 200 }, signal: controller.signal }),
    ])
    if (controller.signal.aborted) return
    setLoading(false)

    if (!eRes.ok) {
      if (eRes.code === 'UNAUTHENTICATED') {
        clearAuth(true)
        navigate('/staff/sign-in?returnTo=%2Fadmin%2Femployees', true)
        return
      }
      setError({ key: errorKeyForCode(eRes.code), requestId: eRes.requestId })
      return
    }
    setEmployees(eRes.data.data)
    if (dRes.ok) {
      setDepartments(dRes.data.data)
      if (!newDeptId && dRes.data.data[0]) {
        setNewDeptId(dRes.data.data[0].departmentId)
      }
    }
  }, [accessToken, clearAuth, filterActive, filterDept, filterLevel, navigate, newDeptId, search])

  useEffect(() => {
    void loadData()
    return () => abortRef.current?.abort()
  }, [loadData])

  useEffect(() => {
    if (!drawerOpen && !confirmDeactivate) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setDrawerOpen(false)
        setConfirmDeactivate(null)
        addBtnRef.current?.focus()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [drawerOpen, confirmDeactivate])

  async function handleProvision(e: FormEvent) {
    e.preventDefault()
    if (!accessToken || creating) return
    setCreating(true)
    setError(null)
    setNotice(null)

    const res = await callApi({
      route: 'adminProvisionEmployee',
      token: accessToken,
      input: {
        userId: newUserId.trim(),
        displayName: newDisplayName.trim() || null,
        role: newRole,
        departmentId: newRole === 'officer' ? newDeptId : null,
        operationalLevel: newLevel,
        canReviewUnassigned: newRole === 'admin' ? true : newReviewUnassigned,
        canAccessProtectedIdentity: newProtectedId,
        preferredLanguage: 'en',
      },
    })
    setCreating(false)
    if (!res.ok) {
      setError({ key: errorKeyForCode(res.code), requestId: res.requestId })
      return
    }
    setNewUserId('')
    setNewDisplayName('')
    setDrawerOpen(false)
    addBtnRef.current?.focus()
    setNotice(`${res.data.data.displayName ?? staffStrings.roleOfficer} · ${levelLabel(res.data.data.operationalLevel)}`)
    await loadData()
  }

  async function handleUpdate(
    emp: EmployeeRecord,
    patch: {
      departmentId?: string | null
      operationalLevel?: OperationalLevel
      active?: boolean
    },
  ) {
    if (!accessToken || busyId) return
    setBusyId(emp.userId)
    setError(null)
    setNotice(null)
    const res = await callApi({
      route: 'adminUpdateEmployee',
      params: { userId: emp.userId },
      token: accessToken,
      input: patch,
    })
    setBusyId(null)
    setConfirmDeactivate(null)
    if (!res.ok) {
      setError({ key: errorKeyForCode(res.code), requestId: res.requestId })
      return
    }
    setNotice(`${emp.displayName ?? staffStrings.roleOfficer} · ${res.data.data.active ? staffStrings.statusActive : staffStrings.statusInactive}`)
    await loadData()
  }

  const activeOfficersCount = useMemo(
    () => employees.filter(e => e.role === 'officer' && e.active).length,
    [employees],
  )

  const headerActions = (
    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
      <ActionButton variant="secondary" disabled={loading} onClick={() => void loadData()}>
        <RefreshCw size={15} aria-hidden />
        <span>{staffStrings.refreshAction}</span>
      </ActionButton>
      <ActionButton
        ref={addBtnRef}
        onClick={() => {
          setError(null)
          setDrawerOpen(true)
        }}
      >
        <UserPlus size={15} aria-hidden />
        <span>{staffStrings.addEmployee}</span>
      </ActionButton>
    </div>
  )

  return (
    <StaffShell
      role="admin"
      active="employees"
      deptName={t('allDepartments')}
      title={staffStrings.employeesTitle}
      subtitle=""
      headerActions={headerActions}
      navigate={navigate}
      onSignOut={onSignOut}
    >
      {notice && <StatePanel tone="info" message={notice} />}
      {error && (
        <StatePanel
          tone="error"
          message={t(error.key)}
          requestId={error.requestId}
          referenceLabel={t('reference')}
        />
      )}

      <div className="staff-kpi-grid">
        <div className="staff-kpi-card">
          <div className="staff-kpi-head">
            <span className="staff-kpi-label">{staffStrings.totalStaffLabel}</span>
            <span className="staff-kpi-icon" data-tone="info" aria-hidden="true">
              <Users size={17} />
            </span>
          </div>
          <span className="staff-kpi-value">{employees.length}</span>
        </div>
        <div className="staff-kpi-card">
          <div className="staff-kpi-head">
            <span className="staff-kpi-label">{staffStrings.activeOfficersLabel}</span>
            <span className="staff-kpi-icon" data-tone="success" aria-hidden="true">
              <ShieldCheck size={17} />
            </span>
          </div>
          <span className="staff-kpi-value">{activeOfficersCount}</span>
        </div>
        <div className="staff-kpi-card">
          <div className="staff-kpi-head">
            <span className="staff-kpi-label">{staffStrings.levelSupervisor}</span>
            <span className="staff-kpi-icon" data-tone="warn" aria-hidden="true">
              <UserCog size={17} />
            </span>
          </div>
          <span className="staff-kpi-value">
            {employees.filter(e => e.operationalLevel === 'SUPERVISOR' && e.active).length}
          </span>
        </div>
        <div className="staff-kpi-card">
          <div className="staff-kpi-head">
            <span className="staff-kpi-label">{staffStrings.levelSeniorOfficer}</span>
            <span className="staff-kpi-icon" aria-hidden="true">
              <Award size={17} />
            </span>
          </div>
          <span className="staff-kpi-value">
            {employees.filter(e => e.operationalLevel === 'SENIOR_OFFICER' && e.active).length}
          </span>
        </div>
      </div>

      <div className="staff-filter-bar">
        <div className="staff-filter-group staff-filter-group--grow">
          <label htmlFor="emp-search" className="staff-filter-label">
            {staffStrings.searchFieldLabel}
          </label>
          <div className="staff-search-wrap">
            <Search size={15} aria-hidden />
            <input
              id="emp-search"
              type="search"
              className="staff-filter-select"
              placeholder={staffStrings.searchEmployeesPlaceholder}
              value={search}
              onChange={e => setSearch(e.target.value)}
            />
          </div>
        </div>
        <div className="staff-filter-group">
          <label htmlFor="emp-filter-dept" className="staff-filter-label">{staffStrings.filterDepartment}</label>
          <select
            id="emp-filter-dept"
            className="staff-filter-select"
            value={filterDept}
            onChange={e => setFilterDept(e.target.value)}
          >
            <option value="">{t('allDepartments')}</option>
            {departments.map(d => (
              <option key={d.departmentId} value={d.departmentId}>
                {d.departmentName}
              </option>
            ))}
          </select>
        </div>
        <div className="staff-filter-group">
          <label htmlFor="emp-filter-level" className="staff-filter-label">{staffStrings.responsibilityLabel}</label>
          <select
            id="emp-filter-level"
            className="staff-filter-select"
            value={filterLevel}
            onChange={e => setFilterLevel(e.target.value)}
          >
            <option value="">{staffStrings.allLevels}</option>
            {LEVELS.map(lvl => (
              <option key={lvl} value={lvl}>
                {levelLabel(lvl)}
              </option>
            ))}
          </select>
        </div>
        <div className="staff-filter-group">
          <label htmlFor="emp-filter-active" className="staff-filter-label">{staffStrings.statusColumnLabel}</label>
          <select
            id="emp-filter-active"
            className="staff-filter-select"
            value={filterActive}
            onChange={e => setFilterActive(e.target.value as '' | 'true' | 'false')}
          >
            <option value="">{staffStrings.allStatuses}</option>
            <option value="true">{staffStrings.statusActive}</option>
            <option value="false">{staffStrings.statusInactive}</option>
          </select>
        </div>
      </div>

      {loading && <LoadingState label={t('loadingOverview')} rows={3} />}

      {!loading && employees.length === 0 && (
        <StatePanel tone="info" message={staffStrings.noCasesInFilter} />
      )}

      {!loading && employees.length > 0 && (
        <div className="staff-panel staff-panel--flush">
          <div className="staff-table-wrap">
            <table className="data-table">
            <thead>
              <tr>
                <th>{staffStrings.employeeNameLabel}</th>
                <th>{staffStrings.roleLabel}</th>
                <th>{staffStrings.filterDepartment}</th>
                <th>{staffStrings.responsibilityLabel}</th>
                <th>{staffStrings.workloadLabel}</th>
                <th>{staffStrings.statusColumnLabel}</th>
                <th>{staffStrings.actionsLabel}</th>
              </tr>
            </thead>
            <tbody>
              {employees.map(emp => {
                const isSelf = session?.profile.userId === emp.userId
                const displayName = emp.displayName ?? (emp.role === 'admin' ? staffStrings.roleAdmin : staffStrings.roleOfficer)
                return (
                  <tr key={emp.userId}>
                    <td>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                        <span className="staff-avatar" aria-hidden="true">
                          {initialsFor(emp.displayName, emp.role)}
                        </span>
                        <strong style={{ color: 'var(--adm-ink)' }}>{displayName}</strong>
                      </div>
                    </td>
                    <td>{emp.role === 'admin' ? staffStrings.roleAdmin : staffStrings.roleOfficer}</td>
                    <td>
                      {emp.role === 'officer' ? (
                        <select
                          aria-label={`${staffStrings.filterDepartment} · ${displayName}`}
                          className="staff-filter-select"
                          disabled={busyId === emp.userId}
                          value={emp.departmentId ?? ''}
                          onChange={e => void handleUpdate(emp, { departmentId: e.target.value })}
                        >
                          {departments.map(d => (
                            <option key={d.departmentId} value={d.departmentId}>
                              {d.departmentName}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <span>{t('allDepartments')}</span>
                      )}
                    </td>
                    <td>
                      <select
                        aria-label={`${staffStrings.responsibilityLabel} · ${displayName}`}
                        className="staff-filter-select"
                        disabled={busyId === emp.userId}
                        value={emp.operationalLevel}
                        onChange={e => void handleUpdate(emp, { operationalLevel: e.target.value as OperationalLevel })}
                      >
                        {LEVELS.map(lvl => (
                          <option key={lvl} value={lvl}>
                            {levelLabel(lvl)}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="tabular">
                      {emp.assignedGrievanceCount} {staffStrings.assignedCountLabel} · {emp.escalatedCount} {staffStrings.escalatedColumn}
                    </td>
                    <td>
                      <StatusLabel
                        tone={emp.active ? 'success' : 'warn'}
                        label={emp.active ? staffStrings.statusActive : staffStrings.statusInactive}
                      />
                    </td>
                    <td>
                      <ActionButton
                        variant="secondary"
                        disabled={busyId === emp.userId || (isSelf && emp.active)}
                        onClick={() => {
                          if (emp.active) {
                            setConfirmDeactivate(emp)
                          } else {
                            void handleUpdate(emp, { active: true })
                          }
                        }}
                      >
                        {emp.active ? staffStrings.deactivate : staffStrings.activate}
                      </ActionButton>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          </div>
        </div>
      )}

      {drawerOpen && (
        <div
          className="staff-drawer-backdrop"
          role="presentation"
          onClick={() => {
            setDrawerOpen(false)
            addBtnRef.current?.focus()
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="add-employee-dialog-title"
            className="staff-drawer-panel"
            onClick={e => e.stopPropagation()}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
              <h2 id="add-employee-dialog-title" style={{ margin: 0, fontSize: '1.25rem' }}>
                {staffStrings.addEmployee}
              </h2>
              <button
                type="button"
                className="secondary-btn"
                aria-label={staffStrings.closeMenu}
                onClick={() => {
                  setDrawerOpen(false)
                  addBtnRef.current?.focus()
                }}
              >
                <X size={18} aria-hidden />
              </button>
            </div>

            <form onSubmit={e => void handleProvision(e)} style={{ display: 'grid', gap: 14 }}>
              <Field htmlFor="emp-display-name" label={staffStrings.employeeNameLabel}>
                <input
                  id="emp-display-name"
                  required
                  placeholder="e.g. Rajesh Patil"
                  value={newDisplayName}
                  onChange={e => setNewDisplayName(e.target.value)}
                />
              </Field>

              <Field htmlFor="emp-role" label={staffStrings.roleLabel}>
                <select id="emp-role" value={newRole} onChange={e => setNewRole(e.target.value as 'officer' | 'admin')}>
                  <option value="officer">{staffStrings.roleOfficer}</option>
                  <option value="admin">{staffStrings.roleAdmin}</option>
                </select>
              </Field>

              {newRole === 'officer' && (
                <Field htmlFor="emp-dept" label={staffStrings.filterDepartment}>
                  <select id="emp-dept" value={newDeptId} onChange={e => setNewDeptId(e.target.value)}>
                    {departments.map(d => (
                      <option key={d.departmentId} value={d.departmentId}>
                        {deptNameMap.get(d.departmentId) ?? d.departmentName} ({d.departmentId})
                      </option>
                    ))}
                  </select>
                </Field>
              )}

              <Field htmlFor="emp-level" label={staffStrings.responsibilityLabel}>
                <select id="emp-level" value={newLevel} onChange={e => setNewLevel(e.target.value as OperationalLevel)}>
                  {LEVELS.map(lvl => (
                    <option key={lvl} value={lvl}>
                      {levelLabel(lvl)}
                    </option>
                  ))}
                </select>
              </Field>

              <fieldset className="staff-account-link-box">
                <legend style={{ fontSize: 12, fontWeight: 600, color: 'var(--adm-muted)', padding: '0 6px' }}>
                  {staffStrings.linkAccountSection}
                </legend>
                <Field htmlFor="emp-user-id" label={staffStrings.accountIdLabel} hint={staffStrings.accountIdHelp}>
                  <input
                    id="emp-user-id"
                    required
                    placeholder="00000000-0000-4000-8000-000000000000"
                    value={newUserId}
                    onChange={e => setNewUserId(e.target.value)}
                  />
                </Field>
              </fieldset>

              <details>
                <summary style={{ cursor: 'pointer', fontSize: 13, fontWeight: 600, color: 'var(--nv-muted, #526078)' }}>
                  {staffStrings.advancedPermissions}
                </summary>
                <div style={{ display: 'grid', gap: 8, marginTop: 10 }}>
                  <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13 }}>
                    <input
                      type="checkbox"
                      checked={newRole === 'admin' ? true : newReviewUnassigned}
                      disabled={newRole === 'admin'}
                      onChange={e => setNewReviewUnassigned(e.target.checked)}
                    />
                    <span>{staffStrings.centralReviewPerm}</span>
                  </label>
                  <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13 }}>
                    <input
                      type="checkbox"
                      checked={newProtectedId}
                      onChange={e => setNewProtectedId(e.target.checked)}
                    />
                    <span>{staffStrings.protectedIdentityPerm}</span>
                  </label>
                </div>
              </details>

              <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', marginTop: 8 }}>
                <ActionButton
                  type="button"
                  variant="secondary"
                  onClick={() => {
                    setDrawerOpen(false)
                    addBtnRef.current?.focus()
                  }}
                >
                  {staffStrings.cancel}
                </ActionButton>
                <ActionButton type="submit" disabled={creating}>
                  {creating ? t('pending') : staffStrings.saveEmployee}
                </ActionButton>
              </div>
            </form>
          </div>
        </div>
      )}

      {confirmDeactivate && (
        <div
          className="staff-modal-backdrop"
          role="presentation"
          onClick={() => setConfirmDeactivate(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="confirm-deactivate-title"
            className="staff-modal"
            onClick={e => e.stopPropagation()}
          >
            <h2 id="confirm-deactivate-title" style={{ margin: 0, fontSize: '1.125rem' }}>
              {staffStrings.confirmDeactivateTitle}
            </h2>
            <p style={{ margin: 0, fontSize: 14, color: 'var(--adm-muted)' }}>
              {staffStrings.confirmDeactivateBody}
            </p>
            <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', marginTop: 8 }}>
              <ActionButton type="button" variant="secondary" onClick={() => setConfirmDeactivate(null)}>
                {staffStrings.cancel}
              </ActionButton>
              <ActionButton
                type="button"
                disabled={busyId === confirmDeactivate.userId}
                onClick={() => void handleUpdate(confirmDeactivate, { active: false })}
              >
                {staffStrings.deactivate}
              </ActionButton>
            </div>
          </div>
        </div>
      )}
    </StaffShell>
  )
}
