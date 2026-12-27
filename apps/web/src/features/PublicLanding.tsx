import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CheckCircle2, ChevronDown, CircleAlert, Info, RefreshCw } from 'lucide-react'
import type { HealthResponse } from '@nivaran/contracts'
import { checkHealth } from '../lib/api'
import { useAuth, defaultRouteForRole } from '../lib/auth'
import { AppLink } from '../lib/router'

type Connection = {
  status: HealthResponse['data']['status'] | 'pending' | 'unavailable' | 'offline'
  requestId?: string | undefined
}

function ConnectionStatus() {
  const { t } = useTranslation()
  const [connection, setConnection] = useState<Connection>({ status: 'pending' })
  const active = useRef<AbortController | null>(null)

  const refresh = useCallback(async () => {
    active.current?.abort()
    if (!navigator.onLine) {
      setConnection({ status: 'offline' })
      return
    }
    const controller = new AbortController()
    active.current = controller
    setConnection({ status: 'pending' })
    const result = await checkHealth(controller.signal)
    if (!controller.signal.aborted) {
      setConnection(
        result.ok
          ? { status: result.data.status }
          : { status: 'unavailable', requestId: result.requestId },
      )
    }
  }, [])

  useEffect(() => {
    void refresh()
    window.addEventListener('offline', refresh)
    window.addEventListener('online', refresh)
    return () => {
      active.current?.abort()
      window.removeEventListener('offline', refresh)
      window.removeEventListener('online', refresh)
    }
  }, [refresh])

  const { status, requestId } = connection
  const pending = status === 'pending'
  const connected = status === 'live' || status === 'ready'
  const Icon = connected ? CheckCircle2 : pending ? RefreshCw : CircleAlert

  return (
    <section className="connection" aria-labelledby="connection-label">
      <div>
        <h2 className="font-semibold" id="connection-label">{t('connection')}</h2>
        <div role="status" className="result" data-state={status}>
          <Icon aria-hidden size={18} />
          <span>{t(status)}</span>
        </div>
        {requestId && <small>{t('reference')} · {requestId}</small>}
      </div>
      <button type="button" onClick={refresh} disabled={pending || status === 'offline'}>
        <RefreshCw size={16} aria-hidden />
        {t('retry')}
      </button>
    </section>
  )
}

export function PublicLanding({ navigate }: { navigate: (to: string) => void }) {
  const { t } = useTranslation()
  const { session } = useAuth()

  return (
    <>
      <section className="intro">
        <div>
          <h1>{t('title')}</h1>
          <p>{t('intro')}</p>
          <div className="intro-actions">
            {session ? (
              <AppLink to={defaultRouteForRole(session.profile.role)} navigate={navigate} className="btn-link">
                {t('goToPortal')}
              </AppLink>
            ) : (
              <>
                <AppLink to="/sign-in" navigate={navigate} className="btn-link">
                  {t('signIn')}
                </AppLink>
                <AppLink to="/sign-up" navigate={navigate} className="btn-link secondary">
                  {t('signUp')}
                </AppLink>
              </>
            )}
          </div>
        </div>
        <img src="/neighborhood.svg" alt="" width="376" height="180" />
      </section>
      <div className="columns">
        <section aria-labelledby="guide">
          <h2 id="guide">{t('guide')}</h2>
          <div className="guide">
            {(['submit', 'review', 'resolve'] as const).map((key, index) => (
              <details key={key} open={index === 0}>
                <summary>
                  {t(key)}
                  <ChevronDown aria-hidden size={20} />
                </summary>
                <p>{t(`${key}Info`)}</p>
              </details>
            ))}
          </div>
        </section>
        <aside>
          <div className="notice">
            <h2 className="flex items-center gap-2">
              <Info size={20} aria-hidden />
              {t('notice')}
            </h2>
            <p>{t('privacy')}</p>
          </div>
          <ConnectionStatus />
        </aside>
      </div>
    </>
  )
}
