import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  ArrowLeft,
  ArrowRight,
  ChevronDown,
  Info,
  RefreshCw,
  RotateCcw,
} from 'lucide-react'
import type { HealthResponse } from '@nivaran/contracts'
import { ActionButton } from '../components/ActionButton'
import { StatePanel } from '../components/StatePanel'
import { checkHealth } from '../lib/api'
import { defaultRouteForRole, useAuth } from '../lib/auth'
import { AppLink } from '../lib/router'

type Connection = {
  status: HealthResponse['data']['status'] | 'pending' | 'unavailable' | 'offline'
  requestId?: string | undefined
}

function ConnectionRecovery() {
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
  if (status === 'live' || status === 'ready' || status === 'pending') {
    return null
  }

  return (
    <div className="connection-recovery">
      <StatePanel
        tone="warn"
        message={t(status)}
        requestId={requestId}
        referenceLabel={t('reference')}
        action={
          <ActionButton
            variant="secondary"
            onClick={() => void refresh()}
            disabled={status === 'offline'}
          >
            <RefreshCw size={16} aria-hidden />
            {t('retry')}
          </ActionButton>
        }
      />
    </div>
  )
}

function ExampleWalkthrough() {
  const { t } = useTranslation()
  const [stepIndex, setStepIndex] = useState(0)
  const steps = [
    { label: t('exampleStep1Label'), text: t('exampleStep1Text') },
    { label: t('exampleStep2Label'), text: t('exampleStep2Text') },
    { label: t('exampleStep3Label'), text: t('exampleStep3Text') },
  ] as const
  const active = steps[stepIndex] ?? steps[0]

  return (
    <div className="stage" aria-label={t('exampleBadge')}>
      <div className="stage-bar">
        <span className="stage-badge">{t('exampleBadge')}</span>
        <span>{t('exampleLocation')}</span>
      </div>
      <img src="/favicon-192x192.png" alt="" width="56" height="56" className="stage-mark" />
      <div className="stage-case">
        <h2>{t('exampleTitle')}</h2>
        <div className="stage-steps" aria-hidden="true">
          {steps.map((s, idx) => (
            <i key={s.label} className={idx <= stepIndex ? 'on' : undefined} />
          ))}
        </div>
        <div aria-live="polite">
          <strong className="tabular">{active.label}</strong>
          <p>{active.text}</p>
        </div>
      </div>
      <div className="stage-bar stage-controls">
        <button
          type="button"
          className="stage-btn"
          disabled={stepIndex === 0}
          onClick={() => setStepIndex(i => Math.max(0, i - 1))}
        >
          <ArrowLeft size={16} aria-hidden />
          {t('exampleBack')}
        </button>
        <button
          type="button"
          className="stage-btn"
          onClick={() => setStepIndex(i => (i + 1) % steps.length)}
        >
          {stepIndex === steps.length - 1 ? (
            <>
              <RotateCcw size={16} aria-hidden />
              {t('exampleReplay')}
            </>
          ) : (
            <>
              {t('exampleNext')}
              <ArrowRight size={16} aria-hidden />
            </>
          )}
        </button>
      </div>
    </div>
  )
}

export function PublicLanding({ navigate }: { navigate: (to: string) => void }) {
  const { t } = useTranslation()
  const { session } = useAuth()
  const reportTarget = session?.profile.role === 'citizen' ? '/citizen/new' : session ? defaultRouteForRole(session.profile.role) : '/citizen/new'
  const trackTarget = session?.profile.role === 'citizen' ? '/citizen/grievances' : session ? defaultRouteForRole(session.profile.role) : '/citizen/grievances'

  return (
    <>
      <ConnectionRecovery />

      <section className="hero" aria-labelledby="hero-title">
        <div>
          <p className="hero-kicker">{t('kicker')}</p>
          <h1 id="hero-title">
            {t('title')}
            <span>{t('titleAccent')}</span>
          </h1>
          <p className="hero-lead">{t('intro')}</p>
          <div className="hero-actions">
            {session ? (
              <AppLink to={defaultRouteForRole(session.profile.role)} navigate={navigate} className="btn-link white-cta">
                {t('goToPortal')}
                <ArrowRight size={17} aria-hidden />
              </AppLink>
            ) : (
              <>
                <AppLink to={reportTarget} navigate={navigate} className="btn-link white-cta">
                  {t('reportCta')}
                  <ArrowRight size={17} aria-hidden />
                </AppLink>
                <AppLink to={trackTarget} navigate={navigate} className="btn-link ghost-cta">
                  {t('trackCta')}
                </AppLink>
              </>
            )}
          </div>
        </div>
        <ExampleWalkthrough />
      </section>

      <section className="guide-section" id="guide" aria-labelledby="guide-heading">
        <h2 id="guide-heading">{t('guide')}</h2>
        <div className="guide-grid">
          {([
            ['01', 'submit'],
            ['02', 'review'],
            ['03', 'resolve'],
          ] as const).map(([num, key]) => (
            <article key={key}>
              <h3>
                <span className="guide-num tabular">{num}</span>
                {t(key)}
              </h3>
              <p>{t(`${key}Info`)}</p>
            </article>
          ))}
        </div>

        <div className="faq-columns">
          <section id="faq" aria-labelledby="faq-heading">
            <h2 id="faq-heading">{t('faqHeading')}</h2>
            <div className="faq-list">
              {([
                ['faqVoiceQ', 'faqVoiceA'],
                ['faqGovQ', 'faqGovA'],
                ['faqPrivacyQ', 'faqPrivacyA'],
              ] as const).map(([q, a], index) => (
                <details key={q} open={index === 0}>
                  <summary>
                    {t(q)}
                    <ChevronDown size={18} aria-hidden />
                  </summary>
                  <p>{t(a)}</p>
                </details>
              ))}
            </div>
          </section>

          <aside className="info-rail" aria-label={t('notice')}>
            <div className="notice-box">
              <h3>
                <Info size={18} aria-hidden />
                {t('notice')}
              </h3>
              <p>{t('privacy')}</p>
            </div>
          </aside>
        </div>
      </section>
    </>
  )
}
