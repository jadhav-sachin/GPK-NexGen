import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Flame, RefreshCw } from 'lucide-react'
import type { PreventiveRecommendation, RecurringHotspot } from '@nivaran/contracts'
import { ActionButton } from './ActionButton'
import { EmptyState } from './EmptyState'
import { LoadingState } from './LoadingState'
import { RecurrenceComparisonCard } from './RecurrenceComparisonCard'
import { StatePanel } from './StatePanel'
import { callApi, errorKeyForCode } from '../lib/api'
import { useAuth } from '../lib/auth'
import type { LocaleKey } from '../lib/locale'

export function RecurringHotspotsPanel({
  basePath,
  navigate,
}: {
  basePath: '/officer' | '/admin'
  navigate: (to: string, replace?: boolean) => void
}) {
  const { t } = useTranslation()
  const { accessToken } = useAuth()
  const [hotspots, setHotspots] = useState<RecurringHotspot[]>([])
  const [loading, setLoading] = useState(true)
  const [analyzing, setAnalyzing] = useState(false)
  const [error, setError] = useState<{ key: LocaleKey; requestId?: string | undefined } | null>(null)

  const loadHotspots = useCallback(async () => {
    if (!accessToken) return
    setLoading(true)
    setError(null)
    const res = await callApi({
      route: 'hotspots',
      token: accessToken,
      input: { limit: 20 },
    })
    setLoading(false)
    if (!res.ok) {
      setError({ key: errorKeyForCode(res.code), requestId: res.requestId })
      return
    }
    setHotspots(res.data.data)
  }, [accessToken])

  useEffect(() => {
    void loadHotspots()
  }, [loadHotspots])

  async function runAnalyze() {
    if (!accessToken || analyzing) return
    setAnalyzing(true)
    setError(null)
    const res = await callApi({
      route: 'analyzeHotspots',
      token: accessToken,
      input: { recurrenceWindowDays: 180, duplicateWindowDays: 7 },
    })
    setAnalyzing(false)
    if (!res.ok) {
      setError({ key: errorKeyForCode(res.code), requestId: res.requestId })
      return
    }
    setHotspots(res.data.data)
  }

  function handleRecommendationUpdated(hotspotId: string, updated: PreventiveRecommendation) {
    setHotspots(prev =>
      prev.map(h =>
        h.hotspotId === hotspotId
          ? {
              ...h,
              recommendations: h.recommendations.map(r =>
                r.recommendationId === updated.recommendationId ? updated : r,
              ),
            }
          : h,
      ),
    )
  }

  return (
    <section aria-labelledby="hotspots-heading" style={{ display: 'grid', gap: 12, marginBottom: 24 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' }}>
        <div>
          <h2 id="hotspots-heading" style={{ margin: 0 }}>
            <Flame size={18} aria-hidden="true" style={{ marginRight: 6, verticalAlign: 'text-bottom' }} />
            {t('hotspotsTitle')}
          </h2>
          <p className="field-hint" style={{ margin: '4px 0 0' }}>{t('hotspotsSubtitle')}</p>
        </div>
        <ActionButton type="button" variant="secondary" disabled={analyzing} onClick={() => void runAnalyze()}>
          <RefreshCw size={14} aria-hidden="true" />
          {analyzing ? t('hotspotsAnalyzing') : t('hotspotsAnalyzeBtn')}
        </ActionButton>
      </div>

      {loading && <LoadingState label={t('pending')} />}
      {error && (
        <StatePanel
          tone="error"
          message={t(error.key)}
          requestId={error.requestId}
          referenceLabel={t('reference')}
          action={
            <ActionButton type="button" variant="secondary" onClick={() => void loadHotspots()}>
              {t('tryAgain')}
            </ActionButton>
          }
        />
      )}
      {!loading && !error && hotspots.length === 0 && (
        <EmptyState icon={<Flame size={22} />} title={t('hotspotsEmpty')} />
      )}
      {!loading && !error && hotspots.length > 0 && (
        <div style={{ display: 'grid', gap: 12 }}>
          {hotspots.map(h => (
            <RecurrenceComparisonCard
              key={h.hotspotId}
              hotspot={h}
              basePath={basePath}
              navigate={navigate}
              onRecommendationUpdated={handleRecommendationUpdated}
            />
          ))}
        </div>
      )}
    </section>
  )
}
