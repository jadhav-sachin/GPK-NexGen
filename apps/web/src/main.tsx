import { useCallback, useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { useTranslation } from 'react-i18next'
import { CheckCircle2, ChevronDown, CircleAlert, Globe2, Info, RefreshCw } from 'lucide-react'
import { language, type HealthResponse } from '@nivaran/contracts'
import { initLocale, labels } from './lib/locale'
import { checkHealth } from './lib/api'
import './style.css'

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
    if (!controller.signal.aborted) setConnection(result.ok
      ? { status: result.data.status }
      : { status: 'unavailable', requestId: result.requestId })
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
  return <section className="connection" aria-labelledby="connection-label">
    <div>
      <h2 className="font-semibold" id="connection-label">{t('connection')}</h2>
      <div role="status" className="result" data-state={status}>
        <Icon aria-hidden size={18}/><span>{t(status)}</span>
      </div>
      {requestId && <small>{t('reference')} · {requestId}</small>}
    </div>
    <button type="button" onClick={refresh} disabled={pending || status === 'offline'}>
      <RefreshCw size={16} aria-hidden/>{t('retry')}
    </button>
  </section>
}

function App() {
  const { t, i18n } = useTranslation()
  return <>
    <header>
      <div className="wrap flex items-center justify-between gap-3">
        <div className="brand flex items-center gap-2"><img src="/mark.svg" alt="" width="34" height="34"/>Nivaran OS</div>
        <label className="picker">
          <Globe2 size={18} aria-hidden/>
          <select aria-label={t('language')} value={i18n.language}
            onChange={e => void i18n.changeLanguage(language.parse(e.target.value))}>
            {language.options.map(code => <option key={code} value={code} lang={code}>{labels[code]}</option>)}
          </select>
          <ChevronDown size={16} aria-hidden/>
        </label>
      </div>
    </header>
    <main className="wrap">
      <section className="intro">
        <div>
          <h1>{t('title')}</h1>
          <p>{t('intro')}</p>
        </div>
        <img src="/neighborhood.svg" alt="" width="376" height="180"/>
      </section>
      <div className="columns">
        <section aria-labelledby="guide">
          <h2 id="guide">{t('guide')}</h2>
          <div className="guide">
            {(['submit', 'review', 'resolve'] as const).map((key, index) =>
              <details key={key} open={index === 0}>
                <summary>{t(key)}<ChevronDown aria-hidden size={20}/></summary>
                <p>{t(`${key}Info`)}</p>
              </details>)}
          </div>
        </section>
        <aside>
          <div className="notice">
            <h2 className="flex items-center gap-2"><Info size={20} aria-hidden/>{t('notice')}</h2>
            <p>{t('privacy')}</p>
          </div>
          <ConnectionStatus/>
        </aside>
      </div>
    </main>
  </>
}

void initLocale().then(() => createRoot(document.getElementById('root')!).render(<App/>))
