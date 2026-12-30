import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AlertTriangle, CheckCircle2, HelpCircle, ShieldAlert } from 'lucide-react'
import type { FieldVerificationRecord } from '@nivaran/contracts'
import { ActionButton } from './ActionButton'
import { EmptyState } from './EmptyState'
import { Field } from './Field'
import { StatePanel } from './StatePanel'
import { StatusLabel, type StatusTone } from './StatusLabel'
import { callApi, errorKeyForCode } from '../lib/api'
import { useAuth } from '../lib/auth'
import type { LocaleKey } from '../lib/locale'

function toneForVerdict(verdict: FieldVerificationRecord['verdict']): StatusTone {
  if (verdict === 'PLAUSIBLE_REPAIR') return 'success'
  if (verdict === 'DOUBTFUL') return 'danger'
  return 'warn'
}

export function FieldEvidenceComparisonPanel({
  grievanceId,
  records,
  onUpdated,
}: {
  grievanceId: string
  records: readonly FieldVerificationRecord[]
  onUpdated: (updated: FieldVerificationRecord) => void
}) {
  const { t, i18n } = useTranslation()
  const { accessToken } = useAuth()
  const [reasons, setReasons] = useState<Record<string, string>>({})
  const [busyId, setBusyId] = useState<string | null>(null)
  const [notice, setNotice] = useState<{
    tone: 'info' | 'error'
    key: LocaleKey
    requestId?: string | undefined
  } | null>(null)
  const retryKeysRef = useRef<Map<string, string>>(new Map())

  const dateFmt = new Intl.DateTimeFormat(i18n.language, {
    dateStyle: 'medium',
    timeStyle: 'short',
  })

  async function submitDecision(
    rec: FieldVerificationRecord,
    decision: 'ACCEPT_EVIDENCE' | 'REQUEST_MORE_EVIDENCE',
  ) {
    if (!accessToken || busyId) return
    const reason = (reasons[rec.verificationId] ?? '').trim()
    if (!reason) {
      setNotice({ tone: 'error', key: 'fieldEvidenceReviewReasonRequired' })
      return
    }
    const cacheKey = `${rec.verificationId}:${rec.version}:${decision}:${reason}`
    let idemKey = retryKeysRef.current.get(cacheKey)
    if (!idemKey) {
      idemKey = crypto.randomUUID()
      retryKeysRef.current.set(cacheKey, idemKey)
    }
    setBusyId(rec.verificationId)
    setNotice(null)

    const res = await callApi({
      route: 'reviewFieldEvidence',
      params: { id: grievanceId },
      token: accessToken,
      input: {
        verificationId: rec.verificationId,
        decision,
        reason,
        expectedVersion: rec.version,
        idempotencyKey: idemKey,
      },
    })
    setBusyId(null)
    if (!res.ok) {
      setNotice({ tone: 'error', key: errorKeyForCode(res.code), requestId: res.requestId })
      return
    }
    retryKeysRef.current.delete(cacheKey)
    onUpdated(res.data.data)
  }

  if (records.length === 0) {
    return <EmptyState icon={<HelpCircle size={22} />} title={t('fieldEvidenceEmpty')} />
  }

  return (
    <div style={{ display: 'grid', gap: 14 }}>
      {notice && (
        <StatePanel
          tone={notice.tone === 'error' ? 'error' : 'info'}
          message={t(notice.key)}
          requestId={notice.requestId}
          referenceLabel={t('reference')}
        />
      )}
      {records.map(rec => (
        <article
          key={rec.verificationId}
          className="detail-card"
          style={{ display: 'grid', gap: 12 }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <StatusLabel
                tone={toneForVerdict(rec.verdict)}
                label={t(`fieldEvidenceVerdict_${rec.verdict}` as LocaleKey)}
              />
              <StatusLabel
                tone={rec.reviewStatus === 'ACCEPTED' ? 'success' : 'warn'}
                label={t(`fieldEvidenceReview_${rec.reviewStatus}` as LocaleKey)}
              />
              {rec.evidenceMode && (
                <StatusLabel tone="neutral" label={rec.evidenceMode} />
              )}
              {rec.confidence !== null && (
                <span className="meta-muted" style={{ fontSize: 12 }}>
                  {t('staffConfidence')}: {Math.round(rec.confidence * 100)}% ({rec.provider})
                </span>
              )}
            </div>
            <span className="meta-muted" style={{ fontSize: 12 }}>
              {dateFmt.format(new Date(rec.submittedAt))}
            </span>
          </div>

          <p className="field-hint" style={{ margin: 0 }}>
            <ShieldAlert size={14} aria-hidden="true" style={{ marginRight: 6, verticalAlign: 'text-bottom' }} />
            {t('fieldEvidenceAiGuardNotice')}
          </p>

          <p style={{ margin: 0, fontSize: 14 }}>
            <strong>{t('fieldEvidenceOfficerNote')}:</strong> {rec.officerNote}
          </p>

          {rec.photos.length > 0 && (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>
              {rec.photos.map(photo => (
                <figure
                  key={photo.photoId}
                  style={{
                    margin: 0,
                    padding: 10,
                    borderRadius: 10,
                    border: '1px solid var(--border-subtle, #e4dff0)',
                    background: 'var(--surface-subtle, #faf9fc)',
                  }}
                >
                  {photo.previewDataUrl && (
                    <img
                      src={photo.previewDataUrl}
                      alt={`${photo.role} evidence`}
                      style={{
                        width: '100%',
                        maxHeight: 180,
                        objectFit: 'contain',
                        borderRadius: 6,
                        marginBottom: 8,
                        background: '#fff',
                      }}
                    />
                  )}
                  <figcaption style={{ fontSize: 12, display: 'grid', gap: 4 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <strong>{photo.role}</strong>
                      <span className="mono">{photo.width ?? '?'}×{photo.height ?? '?'}</span>
                    </div>
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      {photo.reuseDetected && (
                        <StatusLabel tone="danger" label={t('fieldEvidenceReuseFlag')} />
                      )}
                      {photo.cropOrSimilarityDetected && (
                        <StatusLabel tone="danger" label={t('fieldEvidenceCropFlag')} />
                      )}
                    </div>
                    <span className="mono meta-muted" style={{ fontSize: 11 }}>
                      SHA-256: {photo.sha256.slice(0, 12)}…
                    </span>
                    {photo.capturedAt && (
                      <span className="meta-muted">{dateFmt.format(new Date(photo.capturedAt))}</span>
                    )}
                  </figcaption>
                </figure>
              ))}
            </div>
          )}

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 10 }}>
            {rec.matchedEvidence.length > 0 && (
              <div>
                <strong style={{ fontSize: 12 }}>
                  <CheckCircle2 size={13} aria-hidden="true" style={{ marginRight: 4, verticalAlign: 'text-bottom' }} />
                  {t('fieldEvidenceMatched')}
                </strong>
                <ul style={{ margin: '4px 0 0', paddingLeft: 18, fontSize: 13 }}>
                  {rec.matchedEvidence.map((item, i) => <li key={i}>{item}</li>)}
                </ul>
              </div>
            )}
            {rec.apparentChanges.length > 0 && (
              <div>
                <strong style={{ fontSize: 12 }}>{t('fieldEvidenceChanges')}</strong>
                <ul style={{ margin: '4px 0 0', paddingLeft: 18, fontSize: 13 }}>
                  {rec.apparentChanges.map((item, i) => <li key={i}>{item}</li>)}
                </ul>
              </div>
            )}
            {rec.suspiciousObservations.length > 0 && (
              <div>
                <strong style={{ fontSize: 12, color: 'var(--danger, #b42318)' }}>
                  <AlertTriangle size={13} aria-hidden="true" style={{ marginRight: 4, verticalAlign: 'text-bottom' }} />
                  {t('fieldEvidenceSuspicious')}
                </strong>
                <ul style={{ margin: '4px 0 0', paddingLeft: 18, fontSize: 13 }}>
                  {rec.suspiciousObservations.map((item, i) => <li key={i}>{item}</li>)}
                </ul>
              </div>
            )}
            {rec.remainingUncertainty.length > 0 && (
              <div>
                <strong style={{ fontSize: 12 }}>
                  <HelpCircle size={13} aria-hidden="true" style={{ marginRight: 4, verticalAlign: 'text-bottom' }} />
                  {t('fieldEvidenceUncertainty')}
                </strong>
                <ul style={{ margin: '4px 0 0', paddingLeft: 18, fontSize: 13 }}>
                  {rec.remainingUncertainty.map((item, i) => <li key={i}>{item}</li>)}
                </ul>
              </div>
            )}
          </div>

          {rec.reviewStatus === 'PENDING_REVIEW' && (
            <div style={{ borderTop: '1px solid var(--border-subtle, #e4dff0)', paddingTop: 10, display: 'grid', gap: 10 }}>
              <Field htmlFor={`review-reason-${rec.verificationId}`} label={t('fieldEvidenceReviewReasonLabel')}>
                <input
                  id={`review-reason-${rec.verificationId}`}
                  type="text"
                  value={reasons[rec.verificationId] ?? ''}
                  onChange={e =>
                    setReasons(prev => ({ ...prev, [rec.verificationId]: e.target.value }))
                  }
                  maxLength={400}
                />
              </Field>
              <div className="inline-actions" style={{ gap: 8 }}>
                <ActionButton
                  type="button"
                  variant="secondary"
                  disabled={busyId === rec.verificationId}
                  onClick={() => void submitDecision(rec, 'ACCEPT_EVIDENCE')}
                >
                  {t('fieldEvidenceAcceptBtn')}
                </ActionButton>
                <ActionButton
                  type="button"
                  variant="secondary"
                  disabled={busyId === rec.verificationId}
                  onClick={() => void submitDecision(rec, 'REQUEST_MORE_EVIDENCE')}
                >
                  {t('fieldEvidenceRequestMoreBtn')}
                </ActionButton>
              </div>
            </div>
          )}
        </article>
      ))}
    </div>
  )
}
