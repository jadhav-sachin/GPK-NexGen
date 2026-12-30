import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AlertTriangle, Clock, ShieldAlert } from 'lucide-react'
import type { EscalationState, PriorityAssessment } from '@nivaran/contracts'
import { ActionButton } from './ActionButton'
import { Field } from './Field'
import { LoadingState } from './LoadingState'
import { StatePanel } from './StatePanel'
import { callApi, errorKeyForCode } from '../lib/api'
import type { LocaleKey } from '../lib/locale'

export function PriorityEscalationPanel({
  grievanceId,
  grievanceVersion,
  accessToken,
  canManage,
  onUpdated,
}: {
  grievanceId: string
  grievanceVersion: number
  accessToken: string | null
  canManage: boolean
  onUpdated?: () => void
}) {
  const { t, i18n } = useTranslation()
  const [priorityInfo, setPriorityInfo] = useState<PriorityAssessment | null>(null)
  const [escalation, setEscalation] = useState<EscalationState | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<{ key: LocaleKey; requestId?: string | undefined } | null>(null)
  const [busy, setBusy] = useState(false)

  const [newPriority, setNewPriority] = useState<'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL'>('HIGH')
  const [overrideReason, setOverrideReason] = useState('')
  const idemRef = useRef<Map<string, string>>(new Map())

  const loadData = useCallback(async () => {
    if (!accessToken) return
    setLoading(true)
    setError(null)
    const [pRes, eRes] = await Promise.all([
      callApi({ route: 'grievancePriority', params: { id: grievanceId }, token: accessToken }),
      callApi({ route: 'grievanceEscalation', params: { id: grievanceId }, token: accessToken }),
    ])
    setLoading(false)
    if (pRes.ok) setPriorityInfo(pRes.data.data)
    if (eRes.ok) setEscalation(eRes.data.data)
    if (!pRes.ok) setError({ key: errorKeyForCode(pRes.code), requestId: pRes.requestId })
    else if (!eRes.ok) setError({ key: errorKeyForCode(eRes.code), requestId: eRes.requestId })
  }, [accessToken, grievanceId])

  useEffect(() => {
    void loadData()
  }, [loadData])

  function getIdemKey(op: string): string {
    let key = idemRef.current.get(op)
    if (!key) {
      key = crypto.randomUUID()
      idemRef.current.set(op, key)
    }
    return key
  }

  async function handleOverridePriority() {
    if (!accessToken || !overrideReason.trim() || busy) return
    setBusy(true)
    setError(null)
    const opKey = `override:${grievanceId}:${grievanceVersion}:${newPriority}:${overrideReason.trim()}`
    const res = await callApi({
      route: 'overrideGrievancePriority',
      params: { id: grievanceId },
      token: accessToken,
      input: {
        priority: newPriority,
        reason: overrideReason.trim(),
        expectedVersion: grievanceVersion,
        idempotencyKey: getIdemKey(opKey),
      },
    })
    setBusy(false)
    if (!res.ok) {
      setError({ key: errorKeyForCode(res.code), requestId: res.requestId })
      return
    }
    idemRef.current.delete(opKey)
    setOverrideReason('')
    await loadData()
    onUpdated?.()
  }

  async function handleCheckEscalation() {
    if (!accessToken || busy) return
    setBusy(true)
    setError(null)
    const opKey = `esc_check:${grievanceId}:${escalation?.version ?? 1}`
    const res = await callApi({
      route: 'checkEscalation',
      params: { id: grievanceId },
      token: accessToken,
      input: {
        idempotencyKey: getIdemKey(opKey),
      },
    })
    setBusy(false)
    if (!res.ok) {
      setError({ key: errorKeyForCode(res.code), requestId: res.requestId })
      return
    }
    idemRef.current.delete(opKey)
    setEscalation(res.data.data)
    onUpdated?.()
  }

  const dtFmt = new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium', timeStyle: 'short' })

  return (
    <section className="detail-card" aria-labelledby="ext-prio-esc-heading">
      <h2 id="ext-prio-esc-heading">{t('extEscalationTitle')}</h2>

      {error && (
        <StatePanel tone="error" message={t(error.key)} requestId={error.requestId} referenceLabel={t('reference')} />
      )}

      {loading ? (
        <LoadingState label={t('extEscalationTitle')} rows={2} />
      ) : (
        <div style={{ display: 'grid', gap: '1rem' }}>
          {escalation && (
            <div>
              {escalation.requiresHumanIntervention && (
                <div
                  role="alert"
                  style={{
                    padding: '0.65rem',
                    borderRadius: '8px',
                    border: '1px solid var(--danger, #b42318)',
                    background: 'rgba(180, 35, 24, 0.08)',
                    marginBottom: '0.75rem',
                    display: 'flex',
                    gap: '0.5rem',
                    alignItems: 'flex-start',
                  }}
                >
                  <ShieldAlert size={18} aria-hidden />
                  <div>
                    <strong>{t('extEscalationInterventionTitle')}</strong>
                    {escalation.humanInterventionReason && (
                      <div style={{ fontSize: '0.85rem' }}>{escalation.humanInterventionReason}</div>
                    )}
                  </div>
                </div>
              )}

              <dl className="detail-facts-grid" style={{ margin: 0 }}>
                <div>
                  <dt>{t('extEscalationLevelLabel')}</dt>
                  <dd>{t(`extEscalationLevel_${escalation.currentLevel}` as LocaleKey)}</dd>
                </div>
                <div>
                  <dt>{t('extEscalationOwnerLabel')}</dt>
                  <dd>{escalation.currentOwnerLabel}</dd>
                </div>
                <div>
                  <dt>{t('extEscalationNextDeadlineLabel')}</dt>
                  <dd className="tabular">
                    {escalation.nextDeadlineAt ? dtFmt.format(new Date(escalation.nextDeadlineAt)) : '—'}
                  </dd>
                </div>
                <div>
                  <dt>{t('extEscalationReopenCountLabel')}</dt>
                  <dd className="tabular">{escalation.disputeReopenCount}</dd>
                </div>
              </dl>

              {canManage && !escalation.requiresHumanIntervention && (
                <div style={{ marginTop: '0.65rem' }}>
                  <ActionButton variant="secondary" disabled={busy} onClick={() => void handleCheckEscalation()}>
                    <Clock size={14} aria-hidden />
                    {t('extEscalationCheckCta')}
                  </ActionButton>
                </div>
              )}

              {escalation.escalationHistory.length > 0 && (
                <div style={{ marginTop: '0.75rem' }}>
                  <h3 style={{ fontSize: '0.9rem', marginBottom: '0.35rem' }}>{t('extEscalationHistoryHeading')}</h3>
                  <ul style={{ margin: 0, paddingLeft: '1.1rem', fontSize: '0.84rem', display: 'grid', gap: '0.25rem' }}>
                    {escalation.escalationHistory.map(ev => (
                      <li key={ev.eventId}>
                        <strong>{t(`extEscalationLevel_${ev.level}` as LocaleKey)}</strong> ({ev.trigger}) · {ev.ownerLabel} ·{' '}
                        {dtFmt.format(new Date(ev.createdAt))}
                        {ev.receiptId ? ` · ${t('extWorkOrderReceiptLabel')}: ${ev.receiptId.slice(0, 8)}` : ''}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}

          {priorityInfo && (
            <div style={{ paddingTop: '0.75rem', borderTop: '1px solid var(--border)' }}>
              <h3 style={{ fontSize: '0.95rem', marginBottom: '0.35rem' }}>{t('extPriorityTitle')}</h3>
              <p style={{ fontSize: '0.85rem', margin: '0 0 0.4rem' }}>
                {t('extPriorityScoreLabel')}: <strong>{t(`priority_${priorityInfo.priority}`)}</strong>
                {priorityInfo.floorApplied ? ` · ${t('extPriorityFloorApplied')}` : ''}
              </p>
              {priorityInfo.unknowns.length > 0 && (
                <p style={{ fontSize: '0.82rem', opacity: 0.85, margin: '0 0 0.5rem' }}>
                  <AlertTriangle size={12} aria-hidden /> {t('extPriorityUnknownsLabel')}: {priorityInfo.unknowns.join(', ')}
                </p>
              )}

              {canManage && (
                <div style={{ display: 'grid', gap: '0.5rem', marginTop: '0.5rem' }}>
                  <Field htmlFor="ext-prio-select" label={t('extPriorityNewLabel')}>
                    <select
                      id="ext-prio-select"
                      value={newPriority}
                      onChange={e => setNewPriority(e.target.value as 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL')}
                    >
                      <option value="LOW">{t('priority_LOW')}</option>
                      <option value="MEDIUM">{t('priority_MEDIUM')}</option>
                      <option value="HIGH">{t('priority_HIGH')}</option>
                      <option value="CRITICAL">{t('priority_CRITICAL')}</option>
                    </select>
                  </Field>
                  <Field htmlFor="ext-prio-reason" label={t('extPriorityOverrideReasonLabel')}>
                    <input
                      id="ext-prio-reason"
                      type="text"
                      value={overrideReason}
                      onChange={e => setOverrideReason(e.target.value)}
                    />
                  </Field>
                  <div>
                    <ActionButton
                      variant="secondary"
                      disabled={busy || !overrideReason.trim()}
                      onClick={() => void handleOverridePriority()}
                    >
                      {t('extPriorityOverrideCta')}
                    </ActionButton>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  )
}
