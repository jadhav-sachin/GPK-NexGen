import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowRight, Bell, RefreshCw } from 'lucide-react'
import type { SilentReminder } from '@nivaran/contracts'
import { ActionButton } from './ActionButton'
import { StatusLabel } from './StatusLabel'
import { callApi } from '../lib/api'
import { useAuth } from '../lib/auth'
import { AppLink } from '../lib/router'

export function SilentCitizensPanel({
  basePath,
  navigate,
}: {
  basePath: '/officer' | '/admin'
  navigate: (to: string, replace?: boolean) => void
}) {
  const { t } = useTranslation()
  const { accessToken } = useAuth()
  const [reminders, setReminders] = useState<SilentReminder[]>([])
  const [scanning, setScanning] = useState(false)

  const load = useCallback(async () => {
    if (!accessToken) return
    const res = await callApi({
      route: 'silentReminders',
      token: accessToken,
      input: { limit: 10 },
    })
    if (res.ok) setReminders(res.data.data)
  }, [accessToken])

  useEffect(() => {
    void load()
  }, [load])

  async function runScan() {
    if (!accessToken || scanning) return
    setScanning(true)
    await callApi({
      route: 'scanSilentCitizens',
      token: accessToken,
      input: { reminderAfterHours: 48, urgentAfterHours: 72 },
    })
    setScanning(false)
    void load()
  }

  return (
    <section className="detail-card" aria-labelledby="staff-silent-heading" style={{ marginBottom: 16 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <div>
          <h2 id="staff-silent-heading" style={{ margin: 0, fontSize: 16 }}>
            <Bell size={15} aria-hidden style={{ marginRight: 6, verticalAlign: 'text-bottom' }} />
            {t('silentRemindersTitle')}
          </h2>
          <p className="field-hint" style={{ margin: '4px 0 0' }}>{t('silentNeverClosesNote')}</p>
        </div>
        <ActionButton type="button" variant="secondary" disabled={scanning} onClick={() => void runScan()}>
          <RefreshCw size={14} aria-hidden />
          <span>{t('scanSilentCitizensBtn')}</span>
        </ActionButton>
      </div>

      {reminders.length > 0 && (
        <ul style={{ listStyle: 'none', padding: 0, margin: '10px 0 0', display: 'grid', gap: 8 }}>
          {reminders.map(r => (
            <li
              key={r.reminderId}
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: 8,
                flexWrap: 'wrap',
                padding: '8px 10px',
                borderRadius: 8,
                border: '1px solid var(--border-subtle, #e4dff0)',
              }}
            >
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                <span className="mono" style={{ fontWeight: 600 }}>{r.reference}</span>
                {r.urgentHumanFlag && (
                  <StatusLabel tone="danger" label={t('silentUrgentBadge')} />
                )}
                <span className="meta-muted" style={{ fontSize: 12 }}>{r.silentHours}h</span>
              </div>
              <AppLink
                to={`${basePath}/grievances/${r.grievanceId}`}
                navigate={navigate}
                className="section-link"
              >
                <span>{t('openCaseCta')}</span>
                <ArrowRight size={14} aria-hidden />
              </AppLink>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
