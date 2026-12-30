import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AlertCircle, Calendar, MapPin, ShieldCheck } from 'lucide-react'
import type { PreventiveRecommendation, RecurringHotspot } from '@nivaran/contracts'
import { ActionButton } from './ActionButton'
import { Field } from './Field'
import { StatePanel } from './StatePanel'
import { StatusLabel, type StatusTone } from './StatusLabel'
import { callApi, errorKeyForCode } from '../lib/api'
import { useAuth } from '../lib/auth'
import type { LocaleKey } from '../lib/locale'
import { AppLink } from '../lib/router'

function toneForPattern(pattern: RecurringHotspot['patternType']): StatusTone {
  if (pattern === 'RECURRING_HOTSPOT') return 'danger'
  if (pattern === 'MIXED') return 'warn'
  return 'neutral'
}

export function RecurrenceComparisonCard({
  hotspot,
  basePath,
  navigate,
  onRecommendationUpdated,
}: {
  hotspot: RecurringHotspot
  basePath: '/officer' | '/admin'
  navigate: (to: string, replace?: boolean) => void
  onRecommendationUpdated: (hotspotId: string, updated: PreventiveRecommendation) => void
}) {
  const { t, i18n } = useTranslation()
  const { accessToken } = useAuth()
  const [reasons, setReasons] = useState<Record<string, string>>({})
  const [busyRecId, setBusyRecId] = useState<string | null>(null)
  const [notice, setNotice] = useState<{
    tone: 'info' | 'error'
    key: LocaleKey
    requestId?: string | undefined
  } | null>(null)
  const retryKeysRef = useRef<Map<string, string>>(new Map())

  const dateFmt = new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium' })

  async function decideRecommendation(
    rec: PreventiveRecommendation,
    decision: 'APPROVE' | 'DISMISS',
  ) {
    if (!accessToken || busyRecId) return
    const reason = (reasons[rec.recommendationId] ?? '').trim()
    if (!reason) {
      setNotice({ tone: 'error', key: 'reviewDecisionReasonRequired' })
      return
    }
    const cacheKey = `${rec.recommendationId}:${rec.version}:${decision}:${reason}`
    let idemKey = retryKeysRef.current.get(cacheKey)
    if (!idemKey) {
      idemKey = crypto.randomUUID()
      retryKeysRef.current.set(cacheKey, idemKey)
    }
    setBusyRecId(rec.recommendationId)
    setNotice(null)

    const res = await callApi({
      route: 'reviewHotspotRecommendation',
      params: { id: rec.recommendationId },
      token: accessToken,
      input: {
        decision,
        reason,
        expectedVersion: rec.version,
        idempotencyKey: idemKey,
      },
    })
    setBusyRecId(null)
    if (!res.ok) {
      setNotice({ tone: 'error', key: errorKeyForCode(res.code), requestId: res.requestId })
      return
    }
    retryKeysRef.current.delete(cacheKey)
    onRecommendationUpdated(hotspot.hotspotId, res.data.data)
  }

  return (
    <article className="detail-card" style={{ display: 'grid', gap: 12 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <StatusLabel
            tone={toneForPattern(hotspot.patternType)}
            label={t(`hotspotPattern_${hotspot.patternType}` as LocaleKey)}
          />
          {hotspot.categoryId && (
            <StatusLabel tone="neutral" label={hotspot.categoryId} />
          )}
          <span className="meta-muted" style={{ fontSize: 12 }}>
            <MapPin size={13} aria-hidden="true" style={{ marginRight: 3, verticalAlign: 'text-bottom' }} />
            {hotspot.broadLocation}
          </span>
        </div>
        <span className="meta-muted" style={{ fontSize: 12 }}>
          {hotspot.provider} · {dateFmt.format(new Date(hotspot.analyzedAt))}
        </span>
      </div>

      <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', fontSize: 13 }}>
        <span>
          <strong>{t('hotspotDistinctIncidents')}:</strong> {hotspot.distinctIncidentCount}
        </span>
        <span>
          <strong>{t('hotspotDuplicateClusters')}:</strong> {hotspot.duplicateClusterCount}
        </span>
        <span>
          <strong>{t('hotspotSpanDays')}:</strong> {hotspot.spanDays}
        </span>
      </div>

      <p style={{ margin: 0, fontSize: 14 }}>{hotspot.distinctionExplanation}</p>

      <div>
        <strong style={{ fontSize: 13 }}>{t('hotspotCitationsTitle')}</strong>
        <ul style={{ listStyle: 'none', padding: 0, margin: '6px 0 0', display: 'grid', gap: 6 }}>
          {hotspot.citations.map(c => (
            <li
              key={c.grievanceId}
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                flexWrap: 'wrap',
                gap: 8,
                fontSize: 12,
                padding: '6px 10px',
                borderRadius: 8,
                background: 'var(--surface-subtle, #faf9fc)',
                border: '1px solid var(--border-subtle, #e4dff0)',
              }}
            >
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                <AppLink
                  to={`${basePath}/grievances/${c.grievanceId}`}
                  navigate={navigate}
                  className="mono"
                >
                  {c.reference}
                </AppLink>
                <span>{c.broadLocation}</span>
              </div>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                <span>
                  <Calendar size={12} aria-hidden="true" style={{ marginRight: 3, verticalAlign: 'text-bottom' }} />
                  {dateFmt.format(new Date(c.submittedAt))}
                </span>
                <StatusLabel tone="neutral" label={t(`status_${c.status}` as LocaleKey)} />
              </div>
            </li>
          ))}
        </ul>
      </div>

      <div>
        <strong style={{ fontSize: 13 }}>
          <AlertCircle size={13} aria-hidden="true" style={{ marginRight: 4, verticalAlign: 'text-bottom' }} />
          {t('hotspotHypothesesTitle')}
        </strong>
        <p className="field-hint" style={{ margin: '4px 0 8px' }}>{hotspot.uncertaintySummary}</p>
        <div style={{ display: 'grid', gap: 8 }}>
          {hotspot.rootCauseHypotheses.map((h, idx) => (
            <div
              key={idx}
              style={{
                padding: '8px 10px',
                borderRadius: 8,
                border: '1px solid var(--border-subtle, #e4dff0)',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                <strong style={{ fontSize: 13 }}>{h.title}</strong>
                <StatusLabel
                  tone={h.confidence === 'MEDIUM' ? 'warn' : 'neutral'}
                  label={t(`hotspotConfidence_${h.confidence}` as LocaleKey)}
                />
              </div>
              <p style={{ margin: '4px 0', fontSize: 13 }}>{h.rationale}</p>
              <p className="field-hint" style={{ margin: 0 }}>{h.uncertaintyNote}</p>
            </div>
          ))}
        </div>
      </div>

      {notice && (
        <StatePanel
          tone={notice.tone === 'error' ? 'error' : 'info'}
          message={t(notice.key)}
          requestId={notice.requestId}
          referenceLabel={t('reference')}
        />
      )}

      {hotspot.recommendations.length > 0 && (
        <div>
          <strong style={{ fontSize: 13 }}>
            <ShieldCheck size={13} aria-hidden="true" style={{ marginRight: 4, verticalAlign: 'text-bottom' }} />
            {t('hotspotRecommendationsTitle')}
          </strong>
          <div style={{ display: 'grid', gap: 10, marginTop: 8 }}>
            {hotspot.recommendations.map(rec => (
              <div
                key={rec.recommendationId}
                style={{
                  padding: 10,
                  borderRadius: 10,
                  border: '1px solid var(--border-subtle, #e4dff0)',
                  background: 'var(--surface-subtle, #faf9fc)',
                  display: 'grid',
                  gap: 8,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                  <strong style={{ fontSize: 13 }}>{rec.title}</strong>
                  <StatusLabel
                    tone={
                      rec.status === 'APPROVED'
                        ? 'success'
                        : rec.status === 'DISMISSED'
                          ? 'danger'
                          : 'warn'
                    }
                    label={t(`hotspotRecStatus_${rec.status}` as LocaleKey)}
                  />
                </div>
                <p style={{ margin: 0, fontSize: 13 }}>{rec.inspectionScope}</p>
                <p className="field-hint" style={{ margin: 0 }}>{rec.rationale}</p>
                {rec.reviewReason && (
                  <p style={{ margin: 0, fontSize: 12 }}>
                    <strong>{t('hotspotRecReasonLabel')}:</strong> {rec.reviewReason}
                  </p>
                )}
                {rec.status === 'PROPOSED' && (
                  <div style={{ display: 'grid', gap: 8 }}>
                    <Field htmlFor={`rec-reason-${rec.recommendationId}`} label={t('hotspotRecReasonLabel')}>
                      <input
                        id={`rec-reason-${rec.recommendationId}`}
                        type="text"
                        value={reasons[rec.recommendationId] ?? ''}
                        onChange={e =>
                          setReasons(prev => ({ ...prev, [rec.recommendationId]: e.target.value }))
                        }
                        maxLength={400}
                      />
                    </Field>
                    <div className="inline-actions" style={{ gap: 8 }}>
                      <ActionButton
                        type="button"
                        variant="secondary"
                        disabled={busyRecId === rec.recommendationId}
                        onClick={() => void decideRecommendation(rec, 'APPROVE')}
                      >
                        {t('hotspotRecApproveBtn')}
                      </ActionButton>
                      <ActionButton
                        type="button"
                        variant="secondary"
                        disabled={busyRecId === rec.recommendationId}
                        onClick={() => void decideRecommendation(rec, 'DISMISS')}
                      >
                        {t('hotspotRecDismissBtn')}
                      </ActionButton>
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </article>
  )
}
