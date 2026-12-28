import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { language, routes, type Language } from '@nivaran/contracts'
import { callApi, errorKeyForCode } from '../lib/api'
import { defaultRouteForRole, sanitizeReturnTo, useAuth } from '../lib/auth'
import { labels } from '../lib/locale'
import { AppLink } from '../lib/router'

function ErrorAlert({ message, requestId }: { message: string | null; requestId?: string | undefined }) {
  const { t } = useTranslation()
  if (!message) return null
  return (
    <div role="alert" className="form-alert">
      <p>{message}</p>
      {requestId && <small>{t('reference')} · {requestId}</small>}
    </div>
  )
}

export function SignInPage({ navigate }: { navigate: (to: string, replace?: boolean) => void }) {
  const { t } = useTranslation()
  const { setAuth, expiredNotice } = useAuth()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<{ message: string; requestId?: string | undefined } | null>(null)

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    if (pending) return
    const parsed = routes.signIn.input.safeParse({ email: email.trim(), password })
    if (!parsed.success) {
      setError({ message: t('errValidation') })
      return
    }
    setPending(true)
    setError(null)
    const res = await callApi({ route: 'signIn', input: parsed.data })
    setPending(false)
    if (!res.ok) {
      setError({ message: t(errorKeyForCode(res.code)), requestId: res.requestId })
      return
    }
    setAuth(res.data.data.session, res.data.data.accessToken)
    const returnTo = new URLSearchParams(window.location.search).get('returnTo')
    navigate(sanitizeReturnTo(returnTo, res.data.data.session.profile.role), true)
  }

  return (
    <section className="auth-card" aria-labelledby="signin-title">
      <h1 id="signin-title">{t('signInTitle')}</h1>
      <p>{t('signInSubtitle')}</p>
      {expiredNotice && <div role="status" className="form-info">{t('sessionExpired')}</div>}
      <ErrorAlert message={error?.message ?? null} requestId={error?.requestId} />
      <form onSubmit={onSubmit} noValidate>
        <div className="field">
          <label htmlFor="signin-email">{t('emailLabel')}</label>
          <input
            id="signin-email"
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={e => setEmail(e.target.value)}
          />
        </div>
        <div className="field">
          <label htmlFor="signin-password">{t('passwordLabel')}</label>
          <input
            id="signin-password"
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={e => setPassword(e.target.value)}
          />
        </div>
        <button type="submit" disabled={pending}>
          {pending ? t('submitting') : t('signIn')}
        </button>
      </form>
      <p className="auth-note">{t('staffProvisionNote')}</p>
      <div className="auth-links">
        <AppLink to="/forgot-password" navigate={navigate}>{t('forgotLink')}</AppLink>
        <AppLink to="/sign-up" navigate={navigate}>{t('noAccountLink')}</AppLink>
      </div>
    </section>
  )
}

export function SignUpPage({ navigate }: { navigate: (to: string, replace?: boolean) => void }) {
  const { t, i18n } = useTranslation()
  const { setAuth } = useAuth()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [preferredLanguage, setPreferredLanguage] = useState<Language>(
    () => language.safeParse(i18n.language).data ?? 'en',
  )
  const [pending, setPending] = useState(false)
  const [confirmationMsg, setConfirmationMsg] = useState<string | null>(null)
  const [error, setError] = useState<{ message: string; requestId?: string | undefined } | null>(null)

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    if (pending) return
    const parsed = routes.signUp.input.safeParse({
      email: email.trim(),
      password,
      preferredLanguage,
      redirectTo: `${window.location.origin}/sign-in`,
    })
    if (!parsed.success) {
      setError({ message: t('errValidation') })
      return
    }
    setPending(true)
    setError(null)
    setConfirmationMsg(null)
    const res = await callApi({ route: 'signUp', input: parsed.data })
    setPending(false)
    if (!res.ok) {
      setError({ message: t(errorKeyForCode(res.code)), requestId: res.requestId })
      return
    }
    const payload = res.data.data
    if (payload.confirmationRequired) {
      setConfirmationMsg(t('signUpConfirmRequired'))
      return
    }
    setAuth(payload.session, payload.accessToken)
    navigate(defaultRouteForRole(payload.session.profile.role), true)
  }

  return (
    <section className="auth-card" aria-labelledby="signup-title">
      <h1 id="signup-title">{t('signUpTitle')}</h1>
      <p>{t('signUpSubtitle')}</p>
      {confirmationMsg && <div role="status" className="form-info">{confirmationMsg}</div>}
      <ErrorAlert message={error?.message ?? null} requestId={error?.requestId} />
      <form onSubmit={onSubmit} noValidate>
        <div className="field">
          <label htmlFor="signup-email">{t('emailLabel')}</label>
          <input
            id="signup-email"
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={e => setEmail(e.target.value)}
          />
        </div>
        <div className="field">
          <label htmlFor="signup-password">{t('passwordLabel')}</label>
          <input
            id="signup-password"
            type="password"
            autoComplete="new-password"
            minLength={8}
            required
            value={password}
            onChange={e => setPassword(e.target.value)}
          />
        </div>
        <div className="field">
          <label htmlFor="signup-lang">{t('preferredLangLabel')}</label>
          <select
            id="signup-lang"
            value={preferredLanguage}
            onChange={e => setPreferredLanguage(language.parse(e.target.value))}
          >
            {language.options.map(code => (
              <option key={code} value={code} lang={code}>{labels[code]}</option>
            ))}
          </select>
        </div>
        <button type="submit" disabled={pending}>
          {pending ? t('submitting') : t('signUp')}
        </button>
      </form>
      <div className="auth-links">
        <AppLink to="/sign-in" navigate={navigate}>{t('hasAccountLink')}</AppLink>
      </div>
    </section>
  )
}

export function ForgotPasswordPage({ navigate }: { navigate: (to: string) => void }) {
  const { t } = useTranslation()
  const [email, setEmail] = useState('')
  const [pending, setPending] = useState(false)
  const [sent, setSent] = useState(false)
  const [error, setError] = useState<{ message: string; requestId?: string | undefined } | null>(null)

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    if (pending) return
    const parsed = routes.recover.input.safeParse({
      email: email.trim(),
      redirectTo: `${window.location.origin}/reset-password`,
    })
    if (!parsed.success) {
      setError({ message: t('errValidation') })
      return
    }
    setPending(true)
    setError(null)
    const res = await callApi({ route: 'recover', input: parsed.data })
    setPending(false)
    if (!res.ok) {
      setError({ message: t(errorKeyForCode(res.code)), requestId: res.requestId })
      return
    }
    setSent(true)
  }

  return (
    <section className="auth-card" aria-labelledby="forgot-title">
      <h1 id="forgot-title">{t('forgotTitle')}</h1>
      <p>{t('forgotSubtitle')}</p>
      {sent && <div role="status" className="form-info">{t('recoverSent')}</div>}
      <ErrorAlert message={error?.message ?? null} requestId={error?.requestId} />
      <form onSubmit={onSubmit} noValidate>
        <div className="field">
          <label htmlFor="forgot-email">{t('emailLabel')}</label>
          <input
            id="forgot-email"
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={e => setEmail(e.target.value)}
          />
        </div>
        <button type="submit" disabled={pending}>
          {pending ? t('submitting') : t('forgotTitle')}
        </button>
      </form>
      <div className="auth-links">
        <AppLink to="/sign-in" navigate={navigate}>{t('hasAccountLink')}</AppLink>
      </div>
    </section>
  )
}

export function ResetPasswordPage({ navigate }: { navigate: (to: string) => void }) {
  const { t } = useTranslation()
  const params = new URLSearchParams(window.location.search)
  const [email, setEmail] = useState(() => params.get('email') ?? '')
  const [tokenHash, setTokenHash] = useState(() => params.get('token_hash') ?? params.get('tokenHash') ?? '')
  const [password, setPassword] = useState('')
  const [pending, setPending] = useState(false)
  const [done, setDone] = useState(false)
  const [error, setError] = useState<{ message: string; requestId?: string | undefined } | null>(null)

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    if (pending) return
    const parsed = routes.resetPassword.input.safeParse({
      email: email.trim(),
      tokenHash: tokenHash.trim(),
      password,
    })
    if (!parsed.success) {
      setError({ message: t('errValidation') })
      return
    }
    setPending(true)
    setError(null)
    const res = await callApi({ route: 'resetPassword', input: parsed.data })
    setPending(false)
    if (!res.ok) {
      setError({ message: t(errorKeyForCode(res.code)), requestId: res.requestId })
      return
    }
    setDone(true)
  }

  return (
    <section className="auth-card" aria-labelledby="reset-title">
      <h1 id="reset-title">{t('resetTitle')}</h1>
      <p>{t('resetSubtitle')}</p>
      {done && <div role="status" className="form-info">{t('resetSuccess')}</div>}
      <ErrorAlert message={error?.message ?? null} requestId={error?.requestId} />
      {!done && (
        <form onSubmit={onSubmit} noValidate>
          <div className="field">
            <label htmlFor="reset-email">{t('emailLabel')}</label>
            <input
              id="reset-email"
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={e => setEmail(e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="reset-token">{t('tokenHashLabel')}</label>
            <input
              id="reset-token"
              type="text"
              required
              value={tokenHash}
              onChange={e => setTokenHash(e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="reset-password">{t('newPasswordLabel')}</label>
            <input
              id="reset-password"
              type="password"
              autoComplete="new-password"
              minLength={8}
              required
              value={password}
              onChange={e => setPassword(e.target.value)}
            />
          </div>
          <button type="submit" disabled={pending}>
            {pending ? t('submitting') : t('resetTitle')}
          </button>
        </form>
      )}
      <div className="auth-links">
        <AppLink to="/sign-in" navigate={navigate}>{t('signIn')}</AppLink>
        <AppLink to="/forgot-password" navigate={navigate}>{t('forgotLink')}</AppLink>
      </div>
    </section>
  )
}
