import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft, Eye, EyeOff, ShieldCheck } from 'lucide-react'
import { routes } from '@nivaran/contracts'
import { StatePanel } from '../components/StatePanel'
import { callApi, errorKeyForCode } from '../lib/api'
import { defaultRouteForRole, defaultRouteForSession, sanitizeReturnTo, useAuth } from '../lib/auth'
import { AppLink } from '../lib/router'

function AuthCardShell({
  titleId,
  title,
  navigate,
  belowCard,
  children,
}: {
  titleId: string
  title: string
  navigate: (to: string) => void
  belowCard?: ReactNode
  children: ReactNode
}) {
  const { t } = useTranslation()
  return (
    <div className="auth-page">
      <section className="auth-card" aria-labelledby={titleId}>
        <h1 id={titleId}>{title}</h1>
        {children}
      </section>
      {belowCard}
      <AppLink to="/" navigate={navigate} className="auth-back-below">
        <ArrowLeft size={16} aria-hidden />
        {t('backHome')}
      </AppLink>
    </div>
  )
}

function PasswordField({
  id,
  label,
  value,
  onChange,
  autoComplete,
  minLength,
  maxLength,
  hint,
  errorText,
  labelAction,
  invalid,
  inputRef,
}: {
  id: string
  label: string
  value: string
  onChange: (value: string) => void
  autoComplete: 'current-password' | 'new-password'
  minLength?: number
  maxLength?: number
  hint?: string | undefined
  errorText?: string | undefined
  labelAction?: ReactNode
  invalid?: boolean | undefined
  inputRef?: React.RefObject<HTMLInputElement | null>
}) {
  const { t } = useTranslation()
  const [visible, setVisible] = useState(false)
  const hintId = hint ? `${id}-hint` : undefined
  const errId = errorText ? `${id}-err` : undefined
  const describedBy = [hintId, errId].filter(Boolean).join(' ') || undefined
  return (
    <div className="field">
      <div className="field-label-row">
        <label htmlFor={id}>{label}</label>
        {labelAction}
      </div>
      <div className="password-wrap">
        <input
          ref={inputRef}
          id={id}
          type={visible ? 'text' : 'password'}
          autoComplete={autoComplete}
          minLength={minLength}
          maxLength={maxLength}
          aria-describedby={describedBy}
          aria-invalid={invalid || Boolean(errorText) ? true : undefined}
          required
          value={value}
          onChange={e => onChange(e.target.value)}
        />
        <button
          type="button"
          className="password-toggle"
          aria-label={visible ? t('hidePassword') : t('showPassword')}
          aria-pressed={visible}
          onClick={() => setVisible(v => !v)}
        >
          {visible ? <EyeOff size={18} aria-hidden /> : <Eye size={18} aria-hidden />}
        </button>
      </div>
      {hint && <span id={hintId} className="field-hint">{hint}</span>}
      {errorText && <span id={errId} className="field-error" role="alert">{errorText}</span>}
    </div>
  )
}

export function UnifiedAuthPage({
  mode,
  navigate,
}: {
  mode: 'signIn' | 'signUp'
  navigate: (to: string, replace?: boolean) => void
}) {
  const { t } = useTranslation()
  const { setAuth, expiredNotice } = useAuth()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [pending, setPending] = useState(false)
  const [confirmationMsg, setConfirmationMsg] = useState<string | null>(null)
  const [error, setError] = useState<{
    message: string
    requestId?: string | undefined
    field?: 'email' | 'password' | 'confirmPassword'
  } | null>(null)

  const emailRef = useRef<HTMLInputElement | null>(null)
  const passwordRef = useRef<HTMLInputElement | null>(null)
  const confirmPasswordRef = useRef<HTMLInputElement | null>(null)
  const previousModeRef = useRef(mode)

  useEffect(() => {
    if (previousModeRef.current !== mode) {
      previousModeRef.current = mode
      setPassword('')
      setConfirmPassword('')
      setError(null)
      setConfirmationMsg(null)
    }
  }, [mode])

  const search = window.location.search
  const isSignIn = mode === 'signIn'

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    if (pending) return
    setConfirmationMsg(null)

    if (isSignIn) {
      const parsed = routes.signIn.input.safeParse({
        email: email.trim(),
        password,
        portal: 'citizen',
      })
      if (!parsed.success) {
        const firstPath = parsed.error.issues[0]?.path[0]
        const field = firstPath === 'password' ? 'password' : 'email'
        setError({ message: t('errValidation'), field })
        if (field === 'password') passwordRef.current?.focus()
        else emailRef.current?.focus()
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
      const nextSession = res.data.data.session
      if (returnTo && returnTo.trim()) {
        const safeTarget = sanitizeReturnTo(returnTo, nextSession.profile.role)
        if (
          nextSession.profile.role === 'citizen' &&
          nextSession.profile.profileComplete === false &&
          (safeTarget === '/citizen/new' || safeTarget === '/citizen/profile' || safeTarget === '/citizen/account')
        ) {
          navigate('/citizen/complete-profile', true)
        } else {
          navigate(safeTarget, true)
        }
      } else {
        navigate(defaultRouteForSession(nextSession), true)
      }
      return
    }

    const parsed = routes.signUp.input.safeParse({
      email: email.trim(),
      password,
      preferredLanguage: 'en',
    })
    if (!parsed.success) {
      const firstPath = parsed.error.issues[0]?.path[0]
      const field = firstPath === 'password' ? 'password' : 'email'
      setError({ message: t('errValidation'), field })
      if (field === 'password') passwordRef.current?.focus()
      else emailRef.current?.focus()
      return
    }
    if (password !== confirmPassword) {
      setError({ message: t('passwordMismatch'), field: 'confirmPassword' })
      confirmPasswordRef.current?.focus()
      return
    }
    setPending(true)
    setError(null)
    const res = await callApi({ route: 'signUp', input: parsed.data })
    setPending(false)
    if (!res.ok) {
      setError({ message: t(errorKeyForCode(res.code)), requestId: res.requestId })
      return
    }
    const payload = res.data.data
    if (payload.confirmationRequired) {
      setConfirmationMsg(t('signUpConfirmRequired'))
      setPassword('')
      setConfirmPassword('')
      return
    }
    setAuth(payload.session, payload.accessToken)
    if (payload.session.profile.role === 'citizen') {
      navigate('/citizen/complete-profile', true)
      return
    }
    const returnTo = new URLSearchParams(window.location.search).get('returnTo')
    navigate(
      sanitizeReturnTo(returnTo, payload.session.profile.role) ||
        defaultRouteForRole(payload.session.profile.role),
      true,
    )
  }

  return (
    <AuthCardShell
      titleId="auth-title"
      title={t('authTitle')}
      navigate={navigate}
      belowCard={
        <div className="auth-sublink-row">
          <AppLink to="/staff/sign-in" navigate={navigate} className="auth-staff-link">
            <ShieldCheck size={15} aria-hidden />
            {t('staffLoginLink')}
          </AppLink>
        </div>
      }
    >
      <nav className="auth-tabs" aria-label={t('authModeLabel')}>
        <AppLink
          to={`/sign-in${search}`}
          navigate={navigate}
          className="auth-tab"
          current={isSignIn}
        >
          {t('signIn')}
        </AppLink>
        <AppLink
          to={`/sign-up${search}`}
          navigate={navigate}
          className="auth-tab"
          current={!isSignIn}
        >
          {t('signUp')}
        </AppLink>
      </nav>

      {isSignIn && expiredNotice && <StatePanel tone="info" message={t('sessionExpired')} />}
      {!isSignIn && confirmationMsg && <StatePanel tone="info" message={confirmationMsg} />}
      {error && error.field !== 'confirmPassword' && (
        <StatePanel
          tone="error"
          message={error.message}
          requestId={error.requestId}
          referenceLabel={t('reference')}
        />
      )}

      {isSignIn ? (
        <form key="signIn" onSubmit={onSubmit} noValidate>
          <div className="field">
            <label htmlFor="signin-email">{t('emailLabel')}</label>
            <input
              ref={emailRef}
              id="signin-email"
              type="email"
              autoComplete="email"
              aria-invalid={error?.field === 'email' ? true : undefined}
              required
              value={email}
              onChange={e => setEmail(e.target.value)}
            />
          </div>
          <PasswordField
            id="signin-password"
            label={t('passwordLabel')}
            value={password}
            onChange={setPassword}
            autoComplete="current-password"
            maxLength={128}
            invalid={error?.field === 'password'}
            inputRef={passwordRef}
            labelAction={
              <AppLink to="/forgot-password" navigate={navigate} className="field-inline-link">
                {t('forgotLink')}
              </AppLink>
            }
          />
          <button type="submit" className="btn-full" disabled={pending}>
            {pending ? t('submitting') : t('signIn')}
          </button>
        </form>
      ) : (
        <form key="signUp" onSubmit={onSubmit} noValidate>
          <div className="field">
            <label htmlFor="signup-email">{t('emailLabel')}</label>
            <input
              ref={emailRef}
              id="signup-email"
              type="email"
              autoComplete="email"
              aria-invalid={error?.field === 'email' ? true : undefined}
              required
              value={email}
              onChange={e => setEmail(e.target.value)}
            />
          </div>
          <PasswordField
            id="signup-password"
            label={t('passwordLabel')}
            value={password}
            onChange={setPassword}
            autoComplete="new-password"
            minLength={8}
            maxLength={128}
            hint={t('passwordHint')}
            invalid={error?.field === 'password'}
            inputRef={passwordRef}
          />
          <PasswordField
            id="signup-confirm-password"
            label={t('confirmPasswordLabel')}
            value={confirmPassword}
            onChange={next => {
              setConfirmPassword(next)
              if (error?.field === 'confirmPassword') setError(null)
            }}
            autoComplete="new-password"
            minLength={8}
            maxLength={128}
            errorText={error?.field === 'confirmPassword' ? error.message : undefined}
            inputRef={confirmPasswordRef}
          />
          <button type="submit" className="btn-full" disabled={pending}>
            {pending ? t('creatingAccount') : t('createAccountSubmit')}
          </button>
        </form>
      )}
    </AuthCardShell>
  )
}

export function StaffSignInPage({
  navigate,
}: {
  navigate: (to: string, replace?: boolean) => void
}) {
  const { t } = useTranslation()
  const { setAuth, expiredNotice } = useAuth()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<{
    message: string
    requestId?: string | undefined
    field?: 'email' | 'password'
  } | null>(null)
  const emailRef = useRef<HTMLInputElement | null>(null)
  const passwordRef = useRef<HTMLInputElement | null>(null)

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    if (pending) return
    const parsed = routes.signIn.input.safeParse({
      email: email.trim(),
      password,
      portal: 'staff',
    })
    if (!parsed.success) {
      const firstPath = parsed.error.issues[0]?.path[0]
      const field = firstPath === 'password' ? 'password' : 'email'
      setError({ message: t('errValidation'), field })
      if (field === 'password') passwordRef.current?.focus()
      else emailRef.current?.focus()
      return
    }
    setPending(true)
    setError(null)
    const res = await callApi({ route: 'signIn', input: parsed.data })
    setPending(false)
    if (!res.ok) {
      const message =
        res.code === 'FORBIDDEN'
          ? t('errStaffOnly')
          : t(errorKeyForCode(res.code))
      setError({ message, requestId: res.requestId })
      return
    }
    const role = res.data.data.session.profile.role
    if (role !== 'officer' && role !== 'admin') {
      setError({ message: t('errStaffOnly') })
      return
    }
    setAuth(res.data.data.session, res.data.data.accessToken)
    const returnTo = new URLSearchParams(window.location.search).get('returnTo')
    navigate(sanitizeReturnTo(returnTo, role), true)
  }

  return (
    <AuthCardShell
      titleId="staff-auth-title"
      title={t('staffLoginTitle')}
      navigate={navigate}
      belowCard={
        <div className="auth-sublink-row">
          <AppLink to="/sign-in" navigate={navigate} className="auth-staff-link">
            {t('backToCitizenLogin')}
          </AppLink>
        </div>
      }
    >
      <div className="auth-card-title-gap" />
      {expiredNotice && <StatePanel tone="info" message={t('sessionExpired')} />}
      {error && (
        <StatePanel
          tone="error"
          message={error.message}
          requestId={error.requestId}
          referenceLabel={t('reference')}
        />
      )}
      <form onSubmit={onSubmit} noValidate>
        <div className="field">
          <label htmlFor="staff-email">{t('emailLabel')}</label>
          <input
            ref={emailRef}
            id="staff-email"
            type="email"
            autoComplete="email"
            aria-invalid={error?.field === 'email' ? true : undefined}
            required
            value={email}
            onChange={e => setEmail(e.target.value)}
          />
        </div>
        <PasswordField
          id="staff-password"
          label={t('passwordLabel')}
          value={password}
          onChange={setPassword}
          autoComplete="current-password"
          maxLength={128}
          invalid={error?.field === 'password'}
          inputRef={passwordRef}
          labelAction={
            <AppLink to="/forgot-password?mode=staff" navigate={navigate} className="field-inline-link">
              {t('forgotLink')}
            </AppLink>
          }
        />
        <button type="submit" className="btn-full" disabled={pending}>
          {pending ? t('submitting') : t('signIn')}
        </button>
      </form>
    </AuthCardShell>
  )
}

export function ForgotPasswordPage({ navigate }: { navigate: (to: string) => void }) {
  const { t } = useTranslation()
  const isStaff = new URLSearchParams(window.location.search).get('mode') === 'staff'
  const loginPath = isStaff ? '/staff/sign-in' : '/sign-in'
  const loginLabel = isStaff ? t('backToStaffLogin') : t('signIn')

  const [email, setEmail] = useState('')
  const [pending, setPending] = useState(false)
  const [sent, setSent] = useState(false)
  const [error, setError] = useState<{
    message: string
    requestId?: string | undefined
    invalidEmail?: boolean
  } | null>(null)
  const emailRef = useRef<HTMLInputElement | null>(null)

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    if (pending) return
    const parsed = routes.recover.input.safeParse({
      email: email.trim(),
      redirectTo: `${window.location.origin}/reset-password`,
    })
    if (!parsed.success) {
      setError({ message: t('errValidation'), invalidEmail: true })
      emailRef.current?.focus()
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
    <AuthCardShell
      titleId="forgot-title"
      title={isStaff ? t('staffRecoverTitle') : t('forgotTitle')}
      navigate={navigate}
    >
      <div className="auth-card-title-gap" />
      {sent && <StatePanel tone="info" message={t('recoverSent')} />}
      {error && (
        <StatePanel
          tone="error"
          message={error.message}
          requestId={error.requestId}
          referenceLabel={t('reference')}
        />
      )}
      <form onSubmit={onSubmit} noValidate>
        <div className="field">
          <label htmlFor="forgot-email">{t('emailLabel')}</label>
          <input
            ref={emailRef}
            id="forgot-email"
            type="email"
            autoComplete="email"
            aria-invalid={error?.invalidEmail ? true : undefined}
            required
            value={email}
            onChange={e => setEmail(e.target.value)}
          />
        </div>
        <button type="submit" className="btn-full" disabled={pending}>
          {pending ? t('submitting') : t('forgotTitle')}
        </button>
      </form>
      <div className="auth-links">
        <AppLink to={loginPath} navigate={navigate}>{loginLabel}</AppLink>
      </div>
    </AuthCardShell>
  )
}

export function ResetPasswordPage({ navigate }: { navigate: (to: string) => void }) {
  const { t } = useTranslation()
  const params = new URLSearchParams(window.location.search)
  const [email, setEmail] = useState(() => params.get('email') ?? '')
  const [tokenHash, setTokenHash] = useState(() => params.get('token_hash') ?? params.get('tokenHash') ?? '')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [pending, setPending] = useState(false)
  const [done, setDone] = useState(false)
  const [error, setError] = useState<{
    message: string
    requestId?: string | undefined
    field?: 'email' | 'tokenHash' | 'password' | 'confirmPassword'
  } | null>(null)
  const emailRef = useRef<HTMLInputElement | null>(null)
  const tokenRef = useRef<HTMLInputElement | null>(null)
  const passwordRef = useRef<HTMLInputElement | null>(null)
  const confirmPasswordRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    const urlParams = new URLSearchParams(window.location.search)
    if (urlParams.has('token_hash') || urlParams.has('tokenHash')) {
      urlParams.delete('token_hash')
      urlParams.delete('tokenHash')
      const qs = urlParams.toString()
      window.history.replaceState(null, '', qs ? `${window.location.pathname}?${qs}` : window.location.pathname)
    }
  }, [])

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    if (pending) return
    const parsed = routes.resetPassword.input.safeParse({
      email: email.trim(),
      tokenHash: tokenHash.trim(),
      password,
    })
    if (!parsed.success) {
      const firstPath = parsed.error.issues[0]?.path[0]
      const field = firstPath === 'password' ? 'password' : firstPath === 'tokenHash' ? 'tokenHash' : 'email'
      setError({ message: t('errValidation'), field })
      if (field === 'password') passwordRef.current?.focus()
      else if (field === 'tokenHash') tokenRef.current?.focus()
      else emailRef.current?.focus()
      return
    }
    if (password !== confirmPassword) {
      setError({ message: t('passwordMismatch'), field: 'confirmPassword' })
      confirmPasswordRef.current?.focus()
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
    <AuthCardShell titleId="reset-title" title={t('resetTitle')} navigate={navigate}>
      <div className="auth-card-title-gap" />
      {done && <StatePanel tone="info" message={t('resetSuccess')} />}
      {error && error.field !== 'confirmPassword' && (
        <StatePanel tone="error" message={error.message} requestId={error.requestId} referenceLabel={t('reference')} />
      )}
      {!done && (
        <form onSubmit={onSubmit} noValidate>
          <div className="field">
            <label htmlFor="reset-email">{t('emailLabel')}</label>
            <input
              ref={emailRef}
              id="reset-email"
              type="email"
              autoComplete="email"
              aria-invalid={error?.field === 'email' ? true : undefined}
              required
              value={email}
              onChange={e => setEmail(e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="reset-token">{t('tokenHashLabel')}</label>
            <input
              ref={tokenRef}
              id="reset-token"
              type="text"
              aria-invalid={error?.field === 'tokenHash' ? true : undefined}
              required
              value={tokenHash}
              onChange={e => setTokenHash(e.target.value)}
            />
          </div>
          <PasswordField
            id="reset-password"
            label={t('newPasswordLabel')}
            value={password}
            onChange={setPassword}
            autoComplete="new-password"
            minLength={8}
            maxLength={128}
            hint={t('passwordHint')}
            invalid={error?.field === 'password'}
            inputRef={passwordRef}
          />
          <PasswordField
            id="reset-confirm-password"
            label={t('confirmPasswordLabel')}
            value={confirmPassword}
            onChange={next => {
              setConfirmPassword(next)
              if (error?.field === 'confirmPassword') setError(null)
            }}
            autoComplete="new-password"
            minLength={8}
            maxLength={128}
            errorText={error?.field === 'confirmPassword' ? error.message : undefined}
            inputRef={confirmPasswordRef}
          />
          <button type="submit" className="btn-full" disabled={pending}>
            {pending ? t('updatingPassword') : t('resetTitle')}
          </button>
        </form>
      )}
      <div className="auth-links">
        <AppLink to="/sign-in" navigate={navigate}>{t('signIn')}</AppLink>
        <AppLink to="/forgot-password" navigate={navigate}>{t('forgotLink')}</AppLink>
      </div>
    </AuthCardShell>
  )
}
