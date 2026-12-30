import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Clock, RotateCcw } from 'lucide-react'
import type { SimulatedClockState } from '@nivaran/contracts'
import { ActionButton } from './ActionButton'
import { callApi } from '../lib/api'

export function SimulatedClockControl({
  accessToken,
  onClockChanged,
}: {
  accessToken: string | null
  onClockChanged?: () => void
}) {
  const { t, i18n } = useTranslation()
  const [clock, setClock] = useState<SimulatedClockState | null>(null)
  const [busy, setBusy] = useState(false)

  const loadClock = useCallback(async () => {
    if (!accessToken) return
    const res = await callApi({ route: 'slaClock', token: accessToken })
    if (res.ok) setClock(res.data.data)
  }, [accessToken])

  useEffect(() => {
    void loadClock()
  }, [loadClock])

  async function mutateClock(input: { advanceSeconds?: number; reset?: boolean }) {
    if (!accessToken || busy) return
    setBusy(true)
    const res = await callApi({ route: 'advanceSlaClock', token: accessToken, input })
    setBusy(false)
    if (res.ok) {
      setClock(res.data.data)
      onClockChanged?.()
    }
  }

  if (!clock) return null
  const dtFmt = new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium', timeStyle: 'short' })

  return (
    <section
      className="detail-card"
      aria-labelledby="ext-clock-heading"
      style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.75rem', marginBottom: '1rem' }}
    >
      <div>
        <h2 id="ext-clock-heading" style={{ fontSize: '0.95rem', margin: 0, display: 'inline-flex', alignItems: 'center', gap: '0.4rem' }}>
          <Clock size={15} aria-hidden />
          {t('extClockTitle')}
        </h2>
        <div style={{ fontSize: '0.85rem', opacity: 0.85, marginTop: '0.2rem' }} className="tabular">
          {t('extClockCurrentLabel')}: <strong>{dtFmt.format(new Date(clock.now))}</strong> · {t('extClockOffsetLabel')}: +{Math.round(clock.offsetSeconds / 3600)}h
        </div>
      </div>
      <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
        <ActionButton variant="secondary" disabled={busy} onClick={() => void mutateClock({ advanceSeconds: 12 * 3600 })}>
          {t('extClockAdvance12h')}
        </ActionButton>
        <ActionButton variant="secondary" disabled={busy} onClick={() => void mutateClock({ advanceSeconds: 24 * 3600 })}>
          {t('extClockAdvance24h')}
        </ActionButton>
        <ActionButton variant="secondary" disabled={busy || clock.offsetSeconds === 0} onClick={() => void mutateClock({ reset: true })}>
          <RotateCcw size={13} aria-hidden />
          {t('extClockReset')}
        </ActionButton>
      </div>
    </section>
  )
}
