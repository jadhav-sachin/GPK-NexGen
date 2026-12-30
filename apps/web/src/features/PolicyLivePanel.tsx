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
      <div className="officer-content-stack" style={{ display: 'grid', gap: '1.25rem' }}>
        {error && (
          <div role="alert" className="state-panel" style={{ borderColor: 'var(--danger, #b91c1c)' }}>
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

        {/* Active Snapshot */}
        <section className="case-panel" aria-labelledby="policy-active-heading">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
            <h2 id="policy-active-heading">{s.activeHeading}</h2>
            <button type="button" className="secondary-btn" onClick={() => void loadAll()} disabled={loading || busy}>
              <RefreshCw size={15} aria-hidden />
              <span>{s.refreshBtn}</span>
            </button>
          </div>
          {loading ? (
            <p role="status">{s.loading}</p>
          ) : !active ? (
            <p>{s.noActive}</p>
          ) : (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: '0.75rem', marginTop: '0.75rem' }}>
              <div><small>{s.versionLabel}</small><div style={{ fontWeight: 700, fontSize: '1.25rem' }}>{active.versionLabel}</div></div>
              <div><small>{s.departments}</small><div style={{ fontWeight: 700 }}>{active.departmentCount}</div></div>
              <div><small>{s.categories}</small><div style={{ fontWeight: 700 }}>{active.categoryCount}</div></div>
              <div><small>{s.localRules}</small><div style={{ fontWeight: 700 }}>{active.localRuleCount}</div></div>
              <div><small>{s.fields}</small><div style={{ fontWeight: 700 }}>{active.fieldCount}</div></div>
            </div>
          )}
        </section>

        {/* Controls */}
        <section className="case-panel" aria-labelledby="policy-controls-heading">
          <h2 id="policy-controls-heading">{s.controlsHeading}</h2>
          <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'flex-end', flexWrap: 'wrap', marginTop: '0.75rem' }}>
            <label style={{ display: 'grid', gap: '0.25rem' }}>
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
            <div role="status" style={{ marginTop: '0.75rem', padding: '0.75rem', borderRadius: '0.5rem', background: 'var(--surface-muted, #f3effb)' }}>
              <strong>{activation.alreadyActive ? s.alreadyActive : s.activationDone} ({activation.versionLabel})</strong>
              <div style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap', marginTop: '0.25rem' }}>
                <span>{s.reevaluated}: {activation.reevaluatedOpenCases}</span>
                <span>{s.updated}: {activation.updatedOpenCases}</span>
                <span>{s.preservedCompleted}: {activation.preservedCompletedCases}</span>
                <span>{s.missingInfo}: {activation.missingInfoCases}</span>
                <span>{s.duplicatesPrevented}: {activation.duplicateWorkOrdersPrevented}</span>
              </div>
            </div>
          )}

          {preview && (
            <div style={{ marginTop: '0.75rem', padding: '0.75rem', borderRadius: '0.5rem', background: 'var(--surface-muted, #f3effb)' }}>
              <strong>{s.previewTitle}: {preview.currentVersionLabel ?? '—'} → {preview.targetVersionLabel}</strong>
              <div style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap', marginTop: '0.25rem' }}>
                <span>{s.addedCats}: {preview.changes.addedCategories.length}</span>
                <span>{s.modifiedCats}: {preview.changes.modifiedCategories.length}</span>
                <span>{s.addedDepts}: {preview.changes.addedDepartments.length}</span>
                <span>{s.addedFields}: {preview.changes.addedFields.length}</span>
                <span>{s.modifiedFields}: {preview.changes.modifiedFields.length}</span>
                <span>{s.impactedCases}: {preview.changes.impactedOpenCases}</span>
              </div>
            </div>
          )}
        </section>

        {/* Live Evaluator */}
        <section className="case-panel" aria-labelledby="policy-eval-heading">
          <h2 id="policy-eval-heading">{s.evalHeading}</h2>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: '0.75rem', marginTop: '0.75rem' }}>
            <label style={{ display: 'grid', gap: '0.25rem' }}>
              <span>{s.categoryIdLabel}</span>
              <input value={evalCategory} onChange={e => setEvalCategory(e.target.value)} />
            </label>
            <label style={{ display: 'grid', gap: '0.25rem' }}>
              <span>{s.talukaLabel}</span>
              <input value={evalTaluka} onChange={e => setEvalTaluka(e.target.value)} />
            </label>
            <label style={{ display: 'grid', gap: '0.25rem' }}>
              <span>{s.submittedOnLabel}</span>
              <input value={evalDate} onChange={e => setEvalDate(e.target.value)} />
            </label>
            <label style={{ display: 'grid', gap: '0.25rem' }}>
              <span>{s.answersLabel}</span>
              <input value={evalAnswers} onChange={e => setEvalAnswers(e.target.value)} />
            </label>
          </div>
          <div style={{ marginTop: '0.75rem' }}>
            <button type="button" className="secondary-btn" disabled={busy} onClick={() => void handleEvaluate()}>
              {s.evaluateBtn}
            </button>
          </div>
          {evalResult && (
            <dl style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '0.5rem', marginTop: '0.75rem' }}>
              <div><dt><small>{s.effectiveDept}</small></dt><dd>{evalResult.effectiveDepartmentId} · {evalResult.effectiveDepartmentName}</dd></div>
              <div><dt><small>{s.effectiveOwner}</small></dt><dd>{evalResult.effectiveAssignee ?? s.none}</dd></div>
              <div><dt><small>{s.dueDate}</small></dt><dd>{evalResult.dueDate ?? s.none} ({evalResult.slaDays ?? '-'}d)</dd></div>
              <div><dt><small>{s.humanReview}</small></dt><dd>{evalResult.requiresHumanReview ? s.yes : s.no}</dd></div>
              <div><dt><small>{s.identityProtected}</small></dt><dd>{evalResult.identityProtected ? s.yes : s.no}</dd></div>
              <div><dt><small>{s.evidenceMode}</small></dt><dd>{evalResult.evidenceMode ?? s.none}</dd></div>
              <div><dt><small>{s.escalationWindow}</small></dt><dd>{evalResult.escalationHours.supervisorHours} | {evalResult.escalationHours.seniorHours}</dd></div>
              <div><dt><small>{s.missingFields}</small></dt><dd>{evalResult.missingFields.length ? evalResult.missingFields.join(', ') : s.none}</dd></div>
              <div><dt><small>{s.invalidFields}</small></dt><dd>{evalResult.invalidFields.length ? evalResult.invalidFields.join(', ') : s.none}</dd></div>
            </dl>
          )}
        </section>

        {/* Version History */}
        <section className="case-panel" aria-labelledby="policy-history-heading">
          <h2 id="policy-history-heading">{s.historyHeading}</h2>
          {versions.length === 0 ? (
            <p>{s.noHistory}</p>
          ) : (
            <ul style={{ listStyle: 'none', padding: 0, margin: '0.75rem 0 0', display: 'grid', gap: '0.5rem' }}>
              {versions.map(v => (
                <li key={v.versionHash} style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.5rem', padding: '0.5rem 0.75rem', borderRadius: '0.5rem', background: 'var(--surface-muted, #f3effb)' }}>
                  <span><strong>{v.versionLabel}</strong> · {v.departmentCount}D / {v.categoryCount}C / {v.localRuleCount}R / {v.fieldCount}F</span>
                  <span>{v.isActive ? s.activeBadge : s.archivedBadge}</span>
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* X02 Security & Prompt Injection Panel */}
        <section className="case-panel" aria-labelledby="security-log-heading">
          <h2 id="security-log-heading">{s.securityHeading}</h2>
          <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', marginTop: '0.75rem' }}>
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
            <div role="status" style={{ marginTop: '0.75rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
              {inspectResult.flagged ? <ShieldAlert size={18} aria-hidden /> : <ShieldCheck size={18} aria-hidden />}
              <span>
                {inspectResult.flagged ? `${s.flaggedLabel} (${inspectResult.signals.join(', ')})` : s.cleanLabel}
              </span>
            </div>
          )}
          {securityEvents.length === 0 ? (
            <p style={{ marginTop: '0.75rem' }}>{s.noSecurityEvents}</p>
          ) : (
            <ul style={{ listStyle: 'none', padding: 0, margin: '0.75rem 0 0', display: 'grid', gap: '0.5rem' }}>
              {securityEvents.map(ev => (
                <li key={ev.eventId} style={{ padding: '0.5rem 0.75rem', borderRadius: '0.5rem', background: 'var(--surface-muted, #f3effb)' }}>
                  <strong>{ev.outcome}</strong> · {ev.severity} · {ev.action}
                  <div><small>{ev.sanitizedReason}</small></div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </StaffShell>
  )
}
