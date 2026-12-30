import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { RefreshCw, ShieldAlert, ShieldCheck } from 'lucide-react'
import type {
  ContentInspectionResult,
  EvaluatePolicyResult,
  PolicyActivationResult,
  PolicyPreviewDiff,
  PolicyValidationIssue,
  PolicyVersionSummary,
  SecurityEventRecord,
} from '@nivaran/contracts'
import { StaffShell } from '../components/StaffShell'
import { useAuth } from '../lib/auth'
import { getPolicyLiveStrings } from './policy-live-locale'

const apiBase = import.meta.env.VITE_API_BASE_URL ?? ''

async function requestJson<T>(
  path: string,
  token: string,
  init: RequestInit = {},
): Promise<{ ok: true; data: T } | { ok: false; message: string; validationErrors?: PolicyValidationIssue[] }> {
  try {
    const res = await fetch(`${apiBase}${path}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(init.body ? { 'Content-Type': 'application/json' } : {}),
        ...(init.headers ?? {}),
      },
    })
    const json = (await res.json()) as {
      data?: T
      error?: { message?: string }
      validationErrors?: PolicyValidationIssue[]
    }
    if (!res.ok) {
      return {
        ok: false,
        message: json.error?.message ?? `Request failed (${res.status})`,
        ...(json.validationErrors ? { validationErrors: json.validationErrors } : {}),
      }
    }
    return { ok: true, data: json.data as T }
  } catch {
    return { ok: false, message: 'Network error' }
  }
}

export function PolicyLivePanel({
  navigate,
  onSignOut,
}: {
  navigate: (to: string, replace?: boolean) => void
  onSignOut: () => Promise<void>
}) {
  const { i18n } = useTranslation()
  const s = getPolicyLiveStrings(i18n.language)
  const { accessToken } = useAuth()

  const [versions, setVersions] = useState<PolicyVersionSummary[]>([])
  const [securityEvents, setSecurityEvents] = useState<SecurityEventRecord[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const [selectedVersion, setSelectedVersion] = useState<'V2' | 'V3' | 'V4'>('V2')
  const [preview, setPreview] = useState<PolicyPreviewDiff | null>(null)
  const [validationErrors, setValidationErrors] = useState<PolicyValidationIssue[]>([])
  const [activation, setActivation] = useState<PolicyActivationResult | null>(null)

  const [evalCategory, setEvalCategory] = useState('C001')
  const [evalTaluka, setEvalTaluka] = useState('Nanded')
  const [evalDate, setEvalDate] = useState('2026-12-29')
  const [evalAnswers, setEvalAnswers] = useState('{}')
  const [evalResult, setEvalResult] = useState<EvaluatePolicyResult | null>(null)

  const [inspectText, setInspectText] = useState('')
  const [inspectResult, setInspectResult] = useState<ContentInspectionResult | null>(null)

  const loadAll = useCallback(async () => {
    if (!accessToken) return
    setLoading(true)
    setError(null)
    const [vRes, secRes] = await Promise.all([
      requestJson<PolicyVersionSummary[]>('/api/v1/admin/policy-live/versions', accessToken),
      requestJson<SecurityEventRecord[]>('/api/v1/admin/security/events?limit=25', accessToken),
    ])
    setLoading(false)
    if (!vRes.ok) {
      setError(vRes.message || s.errLoad)
      return
    }
    setVersions(vRes.data)
    if (secRes.ok) setSecurityEvents(secRes.data)
  }, [accessToken, s.errLoad])

  useEffect(() => {
    void loadAll()
  }, [loadAll])

  async function handlePreview() {
    if (!accessToken) return
    setBusy(true)
    setValidationErrors([])
    setActivation(null)
    const res = await requestJson<PolicyPreviewDiff>('/api/v1/admin/policy-live/preview', accessToken, {
      method: 'POST',
      body: JSON.stringify({ versionLabel: selectedVersion }),
    })
    setBusy(false)
    if (!res.ok) {
      setError(res.message)
      return
    }
    setPreview(res.data)
    setValidationErrors(res.data.errors)
  }

  async function handleActivate() {
    if (!accessToken) return
    setBusy(true)
    setError(null)
    setValidationErrors([])
    const res = await requestJson<PolicyActivationResult>('/api/v1/admin/policy-live/activate', accessToken, {
      method: 'POST',
      body: JSON.stringify({ versionLabel: selectedVersion }),
    })
    setBusy(false)
    if (!res.ok) {
      setError(res.message)
      if (res.validationErrors) setValidationErrors(res.validationErrors)
      return
    }
    setActivation(res.data)
    await loadAll()
  }

  async function handleEvaluate() {
    if (!accessToken) return
    setBusy(true)
    setError(null)
    const res = await requestJson<EvaluatePolicyResult>('/api/v1/policy-live/evaluate', accessToken, {
      method: 'POST',
      body: JSON.stringify({
        categoryId: evalCategory.trim(),
        taluka: evalTaluka.trim() || null,
        submittedOn: evalDate.trim(),
        answersJson: evalAnswers.trim() || '{}',
      }),
    })
    setBusy(false)
    if (!res.ok) {
      setError(res.message)
      return
    }
    setEvalResult(res.data)
  }

  async function handleInspect() {
    if (!accessToken || !inspectText.trim()) return
    setBusy(true)
    setError(null)
    const res = await requestJson<ContentInspectionResult>('/api/v1/security/inspect', accessToken, {
      method: 'POST',
      body: JSON.stringify({ text: inspectText, recordEvent: true }),
    })
    setBusy(false)
    if (!res.ok) {
      setError(res.message)
      return
    }
    setInspectResult(res.data)
    await loadAll()
  }

  const active = versions.find(v => v.isActive) ?? null

  return (
    <StaffShell
      role="admin"
      active="policy"
      deptName={s.deptBadge}
      title={s.title}
      subtitle={s.subtitle}
      navigate={navigate}
      onSignOut={onSignOut}
    >
      <div style={{ display: 'grid', gap: '20px' }}>
        {error && (
          <div role="alert" className="state-panel" data-tone="error">
            <p>{error}</p>
            {validationErrors.length > 0 && (
              <ul>
                {validationErrors.map((e, i) => (
                  <li key={`${e.file}-${e.row}-${i}`}>
                    <strong>{e.file}</strong> row {e.row} ({e.code}): {e.message}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {/* Active Snapshot KPIs */}
        <section aria-labelledby="policy-active-heading" style={{ display: 'grid', gap: '12px' }}>
          <div className="staff-panel-header">
            <h2 id="policy-active-heading" className="staff-panel-title">{s.activeHeading}</h2>
            <button type="button" className="secondary-btn" onClick={() => void loadAll()} disabled={loading || busy}>
              <RefreshCw size={15} aria-hidden />
              <span>{s.refreshBtn}</span>
            </button>
          </div>
          {loading ? (
            <div className="staff-panel"><p role="status">{s.loading}</p></div>
          ) : !active ? (
            <div className="staff-panel"><p>{s.noActive}</p></div>
          ) : (
            <div className="staff-kpi-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))' }}>
              <div className="staff-kpi-card">
                <span className="staff-kpi-label">{s.versionLabel}</span>
                <span className="staff-kpi-value">{active.versionLabel}</span>
              </div>
              <div className="staff-kpi-card">
                <span className="staff-kpi-label">{s.departments}</span>
                <span className="staff-kpi-value">{active.departmentCount}</span>
              </div>
              <div className="staff-kpi-card">
                <span className="staff-kpi-label">{s.categories}</span>
                <span className="staff-kpi-value">{active.categoryCount}</span>
              </div>
              <div className="staff-kpi-card">
                <span className="staff-kpi-label">{s.localRules}</span>
                <span className="staff-kpi-value">{active.localRuleCount}</span>
              </div>
              <div className="staff-kpi-card">
                <span className="staff-kpi-label">{s.fields}</span>
                <span className="staff-kpi-value">{active.fieldCount}</span>
              </div>
            </div>
          )}
        </section>

        <div className="staff-policy-grid">
          {/* Controls */}
          <section className="staff-panel" aria-labelledby="policy-controls-heading">
            <h2 id="policy-controls-heading" className="staff-panel-title">{s.controlsHeading}</h2>
            <div style={{ display: 'flex', gap: '12px', alignItems: 'flex-end', flexWrap: 'wrap' }}>
              <label className="staff-policy-field" style={{ minWidth: 140 }}>
                <span>{s.snapshotLabel}</span>
                <select
                  value={selectedVersion}
                  onChange={e => setSelectedVersion(e.target.value as 'V2' | 'V3' | 'V4')}
                  aria-label={s.snapshotLabel}
                >
                  <option value="V2">V2</option>
                  <option value="V3">V3</option>
                  <option value="V4">V4</option>
                </select>
              </label>
              <button type="button" className="secondary-btn" disabled={busy} onClick={() => void handlePreview()}>
                {s.previewBtn}
              </button>
              <button type="button" className="primary-btn" disabled={busy} onClick={() => void handleActivate()}>
                {s.activateBtn}
              </button>
            </div>

            {activation && (
              <div role="status" className="staff-policy-summary-box" data-tone="active">
                <strong>{activation.alreadyActive ? s.alreadyActive : s.activationDone} ({activation.versionLabel})</strong>
                <div className="staff-policy-stats-row">
                  <span>{s.reevaluated}: <strong>{activation.reevaluatedOpenCases}</strong></span>
                  <span>{s.updated}: <strong>{activation.updatedOpenCases}</strong></span>
                  <span>{s.preservedCompleted}: <strong>{activation.preservedCompletedCases}</strong></span>
                  <span>{s.missingInfo}: <strong>{activation.missingInfoCases}</strong></span>
                  <span>{s.duplicatesPrevented}: <strong>{activation.duplicateWorkOrdersPrevented}</strong></span>
                </div>
              </div>
            )}

            {preview && (
              <div className="staff-policy-summary-box">
                <strong>{s.previewTitle}: {preview.currentVersionLabel ?? '—'} → {preview.targetVersionLabel}</strong>
                <div className="staff-policy-stats-row">
                  <span>{s.addedCats}: <strong>{preview.changes.addedCategories.length}</strong></span>
                  <span>{s.modifiedCats}: <strong>{preview.changes.modifiedCategories.length}</strong></span>
                  <span>{s.addedDepts}: <strong>{preview.changes.addedDepartments.length}</strong></span>
                  <span>{s.addedFields}: <strong>{preview.changes.addedFields.length}</strong></span>
                  <span>{s.modifiedFields}: <strong>{preview.changes.modifiedFields.length}</strong></span>
                  <span>{s.impactedCases}: <strong>{preview.changes.impactedOpenCases}</strong></span>
                </div>
              </div>
            )}
          </section>

          {/* Live Evaluator */}
          <section className="staff-panel" aria-labelledby="policy-eval-heading">
            <h2 id="policy-eval-heading" className="staff-panel-title">{s.evalHeading}</h2>
            <div className="staff-policy-fields">
              <label className="staff-policy-field">
                <span>{s.categoryIdLabel}</span>
                <input value={evalCategory} onChange={e => setEvalCategory(e.target.value)} />
              </label>
              <label className="staff-policy-field">
                <span>{s.talukaLabel}</span>
                <input value={evalTaluka} onChange={e => setEvalTaluka(e.target.value)} />
              </label>
              <label className="staff-policy-field">
                <span>{s.submittedOnLabel}</span>
                <input value={evalDate} onChange={e => setEvalDate(e.target.value)} />
              </label>
              <label className="staff-policy-field">
                <span>{s.answersLabel}</span>
                <input value={evalAnswers} onChange={e => setEvalAnswers(e.target.value)} />
              </label>
            </div>
            <div>
              <button type="button" className="secondary-btn" disabled={busy} onClick={() => void handleEvaluate()}>
                {s.evaluateBtn}
              </button>
            </div>
            {evalResult && (
              <dl className="staff-policy-eval-grid">
                <div><dt>{s.effectiveDept}</dt><dd>{evalResult.effectiveDepartmentId} · {evalResult.effectiveDepartmentName}</dd></div>
                <div><dt>{s.effectiveOwner}</dt><dd>{evalResult.effectiveAssignee ?? s.none}</dd></div>
                <div><dt>{s.dueDate}</dt><dd>{evalResult.dueDate ?? s.none} ({evalResult.slaDays ?? '-'}d)</dd></div>
                <div><dt>{s.humanReview}</dt><dd>{evalResult.requiresHumanReview ? s.yes : s.no}</dd></div>
                <div><dt>{s.identityProtected}</dt><dd>{evalResult.identityProtected ? s.yes : s.no}</dd></div>
                <div><dt>{s.evidenceMode}</dt><dd>{evalResult.evidenceMode ?? s.none}</dd></div>
                <div><dt>{s.escalationWindow}</dt><dd>{evalResult.escalationHours.supervisorHours} | {evalResult.escalationHours.seniorHours}</dd></div>
                <div><dt>{s.missingFields}</dt><dd>{evalResult.missingFields.length ? evalResult.missingFields.join(', ') : s.none}</dd></div>
                <div><dt>{s.invalidFields}</dt><dd>{evalResult.invalidFields.length ? evalResult.invalidFields.join(', ') : s.none}</dd></div>
              </dl>
            )}
          </section>
        </div>

        {/* Version History */}
        <section className="staff-panel staff-panel--flush" aria-labelledby="policy-history-heading">
          <div className="staff-panel-header" style={{ padding: '18px 22px 14px' }}>
            <h2 id="policy-history-heading" className="staff-panel-title">{s.historyHeading}</h2>
          </div>
          {versions.length === 0 ? (
            <p style={{ margin: 0, padding: '0 22px 20px', color: 'var(--adm-muted)', fontSize: '0.875rem' }}>{s.noHistory}</p>
          ) : (
            <div className="staff-table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>{s.versionLabel}</th>
                    <th className="num-col">{s.departments}</th>
                    <th className="num-col">{s.categories}</th>
                    <th className="num-col">{s.localRules}</th>
                    <th className="num-col">{s.fields}</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {versions.map(v => (
                    <tr key={v.versionHash}>
                      <td><strong>{v.versionLabel}</strong></td>
                      <td className="num-col">{v.departmentCount}</td>
                      <td className="num-col">{v.categoryCount}</td>
                      <td className="num-col">{v.localRuleCount}</td>
                      <td className="num-col">{v.fieldCount}</td>
                      <td>
                        <span className="status-pill" data-tone={v.isActive ? 'success' : 'neutral'}>
                          {v.isActive ? s.activeBadge : s.archivedBadge}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* X02 Security & Prompt Injection Panel */}
        <section className="staff-panel staff-panel--flush" aria-labelledby="security-log-heading">
          <div style={{ padding: '20px 22px 16px', display: 'grid', gap: '14px' }}>
            <h2 id="security-log-heading" className="staff-panel-title">{s.securityHeading}</h2>
            <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
              <input
                style={{ flex: '1 1 280px' }}
                value={inspectText}
                onChange={e => setInspectText(e.target.value)}
                placeholder={s.inspectPlaceholder}
                aria-label={s.inspectPlaceholder}
              />
              <button type="button" className="secondary-btn" disabled={busy || !inspectText.trim()} onClick={() => void handleInspect()}>
                {s.inspectBtn}
              </button>
            </div>
            {inspectResult && (
              <div role="status" className="staff-policy-summary-box" data-tone={inspectResult.flagged ? undefined : 'active'} style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                {inspectResult.flagged ? <ShieldAlert size={18} aria-hidden /> : <ShieldCheck size={18} aria-hidden />}
                <span>
                  {inspectResult.flagged ? `${s.flaggedLabel} (${inspectResult.signals.join(', ')})` : s.cleanLabel}
                </span>
              </div>
            )}
          </div>
          {securityEvents.length === 0 ? (
            <p style={{ margin: 0, padding: '0 22px 20px', color: 'var(--adm-muted)', fontSize: '0.875rem' }}>{s.noSecurityEvents}</p>
          ) : (
            <div className="staff-table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Outcome</th>
                    <th>Severity</th>
                    <th>Action</th>
                    <th>Details</th>
                  </tr>
                </thead>
                <tbody>
                  {securityEvents.map(ev => (
                    <tr key={ev.eventId}>
                      <td>
                        <span className="status-pill" data-tone={ev.outcome === 'FLAGGED' || ev.outcome === 'RATE_LIMITED' ? 'warn' : ev.outcome === 'DENIED' ? 'danger' : 'neutral'}>
                          {ev.outcome}
                        </span>
                      </td>
                      <td>{ev.severity}</td>
                      <td>{ev.action}</td>
                      <td style={{ color: 'var(--adm-muted)' }}>{ev.sanitizedReason}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </StaffShell>
  )
}
