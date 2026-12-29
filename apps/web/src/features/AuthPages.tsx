import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
} from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft, CheckCircle2, Eye, EyeOff, ShieldCheck } from 'lucide-react'
import { routes } from '@nivaran/contracts'
import { StatePanel } from '../components/StatePanel'
import { callApi, errorKeyForCode } from '../lib/api'
import { defaultRouteForRole, sanitizeReturnTo, useAuth } from '../lib/auth'
import { AppLink } from '../lib/router'

const OTP_LENGTH = 6

function formatCountdown(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds))
  const m = Math.floor(safe / 60)
  const s = safe % 60
  return `${m}:${String(s).padStart(2, '0')}`
}

function useOtpTimers() {
  const [expiresAtMs, setExpiresAtMs] = useState<number | null>(null)
  const [resendAtMs, setResendAtMs] = useState<number | null>(null)
  const [nowMs, setNowMs] = useState(() => Date.now())

  useEffect(() => {
    if (!expiresAtMs && !resendAtMs) return
    const id = window.setInterval(() => {
      setNowMs(Date.now())
    }, 1000)
    return () => window.clearInterval(id)
  }, [expiresAtMs, resendAtMs])

  const start = useCallback((expiresInSeconds: number, resendAfterSeconds: number) => {
    const base = Date.now()
    setNowMs(base)
    setExpiresAtMs(base + expiresInSeconds * 1000)
    setResendAtMs(base + resendAfterSeconds * 1000)
  }, [])

  const startResendCooldown = useCallback((seconds: number) => {
    const base = Date.now()
    setNowMs(base)
    setResendAtMs(base + seconds * 1000)
  }, [])

  const reset = useCallback(() => {
    setExpiresAtMs(null)
    setResendAtMs(null)
  }, [])

  const expiresRemaining = expiresAtMs ? Math.max(0, Math.ceil((expiresAtMs - nowMs) / 1000)) : 0
  const resendRemaining = resendAtMs ? Math.max(0, Math.ceil((resendAtMs - nowMs) / 1000)) : 0
  const isExpired = expiresAtMs !== null && expiresRemaining === 0

  return useMemo(
    () => ({ start, startResendCooldown, reset, expiresRemaining, resendRemaining, isExpired }),
    [start, startResendCooldown, reset, expiresRemaining, resendRemaining, isExpired],
  )
}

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

function AuthSteps({ current }: { current: 1 | 2 | 3 }) {
  const { t } = useTranslation()
  const items = [
    { step: 1, label: t('stepEmail') },
    { step: 2, label: t('stepVerify') },
    { step: 3, label: t('stepPassword') },
  ] as const
  return (
    <ol className="auth-steps" aria-label={t('authModeLabel')}>
      {items.map(item => {
        const state = item.step < current ? 'done' : item.step === current ? 'active' : 'upcoming'
        return (
          <li key={item.step} className="auth-step" data-state={state} aria-current={state === 'active' ? 'step' : undefined}>
            <span className="auth-step-dot tabular" aria-hidden>{item.step}</span>
            <span>{item.label}</span>
          </li>
        )
      })}
    </ol>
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

function OtpInput({
  idPrefix,
  value,
  onChange,
  disabled,
  invalid,
  firstInputRef,
}: {
  idPrefix: string
  value: string
  onChange: (next: string) => void
  disabled?: boolean | undefined
  invalid?: boolean | undefined
  firstInputRef?: React.RefObject<HTMLInputElement | null>
}) {
  const { t } = useTranslation()
  const localRefs = useRef<Array<HTMLInputElement | null>>([])
  const digits = Array.from({ length: OTP_LENGTH }, (_, idx) => value[idx] ?? '')

  function setRef(idx: number, el: HTMLInputElement | null) {
    localRefs.current[idx] = el
    if (idx === 0 && firstInputRef) {
      firstInputRef.current = el
    }
  }

  function updateAt(idx: number, raw: string) {
    const cleaned = raw.replace(/\D/g, '')
    if (!cleaned) {
      const next = digits.slice()
      next[idx] = ''
      onChange(next.join(''))
      return
    }
    const next = digits.slice()
    const chars = cleaned.slice(0, OTP_LENGTH - idx).split('')
    chars.forEach((ch, offset) => {
      next[idx + offset] = ch
    })
    onChange(next.join(''))
    const focusIdx = Math.min(OTP_LENGTH - 1, idx + chars.length)
    localRefs.current[focusIdx]?.focus()
  }

  function onKeyDown(idx: number, e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Backspace') {
      if (digits[idx]) {
        const next = digits.slice()
        next[idx] = ''
        onChange(next.join(''))
      } else if (idx > 0) {
        const next = digits.slice()
        next[idx - 1] = ''
        onChange(next.join(''))
        localRefs.current[idx - 1]?.focus()
      }
      e.preventDefault()
    } else if (e.key === 'ArrowLeft' && idx > 0) {
      localRefs.current[idx - 1]?.focus()
      e.preventDefault()
    } else if (e.key === 'ArrowRight' && idx < OTP_LENGTH - 1) {
      localRefs.current[idx + 1]?.focus()
      e.preventDefault()
    }
  }

  function onPaste(idx: number, e: ClipboardEvent<HTMLInputElement>) {
    const pasted = e.clipboardData.getData('text').replace(/\D/g, '').slice(0, OTP_LENGTH)
    if (!pasted) return
    e.preventDefault()
    const next = digits.slice()
    const start = pasted.length === OTP_LENGTH ? 0 : idx
    for (let i = 0; i < pasted.length && start + i < OTP_LENGTH; i++) {
      next[start + i] = pasted[i] ?? ''
    }
    onChange(next.join(''))
    const focusIdx = Math.min(OTP_LENGTH - 1, start + pasted.length - 1)
    localRefs.current[focusIdx]?.focus()
  }

  return (
    <div className="field">
      <span id={`${idPrefix}-label`} className="otp-group-label">{t('otpLabel')}</span>
      <div className="otp-grid" role="group" aria-labelledby={`${idPrefix}-label`}>
        {digits.map((digit, idx) => (
          <input
            key={idx}
            ref={el => setRef(idx, el)}
            id={`${idPrefix}-${idx}`}
            type="text"
            inputMode="numeric"
            autoComplete={idx === 0 ? 'one-time-code' : 'off'}
            pattern="[0-9]*"
            maxLength={OTP_LENGTH}
            className="otp-digit tabular"
            aria-label={t('otpDigitLabel', { index: idx + 1 })}
            aria-invalid={invalid ? true : undefined}
            disabled={disabled}
            value={digit}
            onChange={e => updateAt(idx, e.target.value)}
            onKeyDown={e => onKeyDown(idx, e)}
            onPaste={e => onPaste(idx, e)}
            onFocus={e => e.currentTarget.select()}
          />
        ))}
      </div>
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
  const [signUpStep, setSignUpStep] = useState<'email' | 'otp' | 'password'>('email')
  const [otp, setOtp] = useState('')
  const [verificationToken, setVerificationToken] = useState<string | null>(null)
  const [pending, setPending] = useState(false)
  const [resending, setResending] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [existingAccountLink, setExistingAccountLink] = useState(false)
  const [error, setError] = useState<{
    message: string
    requestId?: string | undefined
    field?: 'email' | 'otp' | 'password' | 'confirmPassword'
  } | null>(null)

  const timers = useOtpTimers()
  const emailRef = useRef<HTMLInputElement | null>(null)
  const otpFirstRef = useRef<HTMLInputElement | null>(null)
  const passwordRef = useRef<HTMLInputElement | null>(null)
  const confirmPasswordRef = useRef<HTMLInputElement | null>(null)
  const previousModeRef = useRef(mode)

  useEffect(() => {
    if (mode !== 'signUp') return
    if (signUpStep === 'otp') otpFirstRef.current?.focus()
    else if (signUpStep === 'password') passwordRef.current?.focus()
  }, [mode, signUpStep])

  const resetTimers = timers.reset
  useEffect(() => {
    if (previousModeRef.current !== mode) {
      previousModeRef.current = mode
      setPassword('')
      setConfirmPassword('')
      setSignUpStep('email')
      setOtp('')
      setVerificationToken(null)
      setError(null)
      setNotice(null)
      setExistingAccountLink(false)
      resetTimers()
    }
  }, [mode, resetTimers])

  const search = window.location.search
  const isSignIn = mode === 'signIn'

  async function onSignInSubmit(e: FormEvent) {
    e.preventDefault()
    if (pending) return
    const parsed = routes.signIn.input.safeParse({ email: email.trim(), password, portal: 'citizen' })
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
    navigate(sanitizeReturnTo(returnTo, res.data.data.session.profile.role), true)
  }

  async function sendSignUpCode(isResend = false) {
    const trimmedEmail = email.trim()
    const parsed = routes.signUpSendOtp.input.safeParse({ email: trimmedEmail })
    if (!parsed.success) {
      setError({ message: t('errValidation'), field: 'email' })
      emailRef.current?.focus()
      return
    }
    if (isResend) setResending(true)
    else setPending(true)
    setError(null)
    setNotice(null)
    setExistingAccountLink(false)

    const res = await callApi({ route: 'signUpSendOtp', input: parsed.data })
    if (isResend) setResending(false)
    else setPending(false)

    if (!res.ok) {
      if (res.code === 'RATE_LIMITED' && res.retryAfterSeconds) {
        timers.startResendCooldown(res.retryAfterSeconds)
      }
      setError({
        message: res.code === 'RATE_LIMITED' ? t('errOtpRateLimited') : t(errorKeyForCode(res.code)),
        requestId: res.requestId,
      })
      return
    }

    setOtp('')
    setVerificationToken(null)
    timers.start(res.data.data.expiresInSeconds, res.data.data.resendAfterSeconds)
    setSignUpStep('otp')
    setNotice(t('otpSentTo', { email: trimmedEmail }))
  }

  async function onVerifySignUpOtp(e: FormEvent) {
    e.preventDefault()
    if (pending) return
    if (timers.isExpired) {
      setError({ message: t('otpExpired'), field: 'otp' })
      return
    }
    const parsed = routes.signUpVerifyOtp.input.safeParse({ email: email.trim(), otp: otp.trim() })
    if (!parsed.success) {
      setError({ message: t('otpInvalid'), field: 'otp' })
      otpFirstRef.current?.focus()
      return
    }
    setPending(true)
    setError(null)
    setExistingAccountLink(false)
    const res = await callApi({ route: 'signUpVerifyOtp', input: parsed.data })
    setPending(false)
    if (!res.ok) {
      if (res.code === 'CONFLICT') {
        setExistingAccountLink(true)
        setError({ message: t('errAccountExists'), requestId: res.requestId })
        return
      }
      setError({
        message:
          res.code === 'UNAUTHENTICATED'
            ? t('errOtpInvalid')
            : res.code === 'RATE_LIMITED'
              ? t('errOtpRateLimited')
              : t(errorKeyForCode(res.code)),
        requestId: res.requestId,
        field: 'otp',
      })
      otpFirstRef.current?.focus()
      return
    }
    setVerificationToken(res.data.data.verificationToken)
    setOtp('')
    setNotice(null)
    timers.reset()
    setSignUpStep('password')
  }

  async function onCompleteSignUp(e: FormEvent) {
    e.preventDefault()
    if (pending || !verificationToken) return
    if (password !== confirmPassword) {
      setError({ message: t('passwordMismatch'), field: 'confirmPassword' })
      confirmPasswordRef.current?.focus()
      return
    }
    const parsed = routes.signUpComplete.input.safeParse({
      email: email.trim(),
      verificationToken,
      password,
    })
    if (!parsed.success) {
      const firstPath = parsed.error.issues[0]?.path[0]
      const field = firstPath === 'password' ? 'password' : 'email'
      setError({ message: t('errValidation'), field })
      if (field === 'password') passwordRef.current?.focus()
      return
    }
    setPending(true)
    setError(null)
    const res = await callApi({ route: 'signUpComplete', input: parsed.data })
    setPending(false)
    if (!res.ok) {
      if (res.code === 'CONFLICT') {
        setExistingAccountLink(true)
        setError({ message: t('errAccountExists'), requestId: res.requestId })
        return
      }
      if (res.code === 'UNAUTHENTICATED') {
        setVerificationToken(null)
        setSignUpStep('email')
        setPassword('')
        setConfirmPassword('')
      }
      setError({ message: t(errorKeyForCode(res.code)), requestId: res.requestId })
      return
    }
    setAuth(res.data.data.session, res.data.data.accessToken)
    const returnTo = new URLSearchParams(window.location.search).get('returnTo')
    navigate(sanitizeReturnTo(returnTo, res.data.data.session.profile.role) || defaultRouteForRole(res.data.data.session.profile.role), true)
  }

  function handleChangeSignUpEmail() {
    setSignUpStep('email')
    setOtp('')
    setVerificationToken(null)
    setPassword('')
    setConfirmPassword('')
    setError(null)
    setNotice(null)
    setExistingAccountLink(false)
    timers.reset()
    window.setTimeout(() => emailRef.current?.focus(), 0)
  }

  const signUpStepNum: 1 | 2 | 3 = signUpStep === 'email' ? 1 : signUpStep === 'otp' ? 2 : 3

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
      {!isSignIn && notice && <StatePanel tone="info" message={notice} />}
      {error && error.field !== 'confirmPassword' && (
        <StatePanel
          tone="error"
          message={error.message}
          requestId={error.requestId}
          referenceLabel={t('reference')}
          action={
            existingAccountLink ? (
              <AppLink to={`/sign-in${search}`} navigate={navigate} className="field-inline-link">
                {t('signIn')}
              </AppLink>
            ) : undefined
          }
        />
      )}

      {isSignIn ? (
        <form key="signIn" onSubmit={onSignInSubmit} noValidate>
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
        <div key="signUp">
          <AuthSteps current={signUpStepNum} />

          {signUpStep === 'email' && (
            <form onSubmit={e => { e.preventDefault(); if (!pending) void sendSignUpCode(false) }} noValidate>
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
              <button type="submit" className="btn-full" disabled={pending}>
                {pending ? t('sendingOtp') : t('sendOtp')}
              </button>
            </form>
          )}

          {signUpStep === 'otp' && (
            <form onSubmit={onVerifySignUpOtp} noValidate>
              <div className="otp-email-row">
                <span className="otp-email-text">{email.trim()}</span>
                <button type="button" className="link-btn" onClick={handleChangeSignUpEmail}>
                  {t('changeEmail')}
                </button>
              </div>
              <OtpInput
                idPrefix="signup-otp"
                value={otp}
                onChange={next => {
                  setOtp(next)
                  if (error?.field === 'otp') setError(null)
                }}
                disabled={pending}
                invalid={error?.field === 'otp'}
                firstInputRef={otpFirstRef}
              />
              <div className="otp-meta-row">
                <span className={timers.isExpired ? 'otp-timer expired' : 'otp-timer tabular'} role="status">
                  {timers.isExpired
                    ? t('otpExpired')
                    : t('otpExpiresIn', { time: formatCountdown(timers.expiresRemaining) })}
                </span>
                <button
                  type="button"
                  className="link-btn"
                  disabled={resending || timers.resendRemaining > 0}
                  onClick={() => void sendSignUpCode(true)}
                >
                  {timers.resendRemaining > 0
                    ? t('resendIn', { seconds: timers.resendRemaining })
                    : t('resendOtp')}
                </button>
              </div>
              <button type="submit" className="btn-full" disabled={pending || otp.length !== OTP_LENGTH}>
                {pending ? t('verifyingOtp') : t('verifyOtp')}
              </button>
            </form>
          )}

          {signUpStep === 'password' && (
            <form onSubmit={onCompleteSignUp} noValidate>
              <div className="verified-pill" role="status">
                <CheckCircle2 size={16} aria-hidden />
                <span>{t('emailVerifiedLabel')}: {email.trim()}</span>
              </div>
              <PasswordField
                id="signup-password"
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
        </div>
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

  const [step, setStep] = useState<'email' | 'otp' | 'password' | 'done'>('email')
  const [email, setEmail] = useState('')
  const [otp, setOtp] = useState('')
  const [verificationToken, setVerificationToken] = useState<string | null>(null)
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [pending, setPending] = useState(false)
  const [resending, setResending] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [error, setError] = useState<{
    message: string
    requestId?: string | undefined
    field?: 'email' | 'otp' | 'password' | 'confirmPassword'
  } | null>(null)

  const timers = useOtpTimers()
  const emailRef = useRef<HTMLInputElement | null>(null)
  const otpFirstRef = useRef<HTMLInputElement | null>(null)
  const passwordRef = useRef<HTMLInputElement | null>(null)
  const confirmPasswordRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    if (step === 'otp') otpFirstRef.current?.focus()
    else if (step === 'password') passwordRef.current?.focus()
  }, [step])

  async function sendRecoveryCode(isResend = false) {
    const trimmedEmail = email.trim()
    const parsed = routes.recover.input.safeParse({
      email: trimmedEmail,
      redirectTo: `${window.location.origin}/reset-password`,
    })
    if (!parsed.success) {
      setError({ message: t('errValidation'), field: 'email' })
      emailRef.current?.focus()
      return
    }
    if (isResend) setResending(true)
    else setPending(true)
    setError(null)
    setNotice(null)
    const res = await callApi({ route: 'recover', input: parsed.data })
    if (isResend) setResending(false)
    else setPending(false)
    if (!res.ok) {
      if (res.code === 'RATE_LIMITED' && res.retryAfterSeconds) {
        timers.startResendCooldown(res.retryAfterSeconds)
      }
      setError({
        message: res.code === 'RATE_LIMITED' ? t('errOtpRateLimited') : t(errorKeyForCode(res.code)),
        requestId: res.requestId,
      })
      return
    }
    setOtp('')
    setVerificationToken(null)
    timers.start(res.data.data.expiresInSeconds ?? 300, res.data.data.resendAfterSeconds ?? 60)
    setStep('otp')
    setNotice(t('recoverSent'))
  }

  async function onVerifyOtp(e: FormEvent) {
    e.preventDefault()
    if (pending) return
    if (timers.isExpired) {
      setError({ message: t('otpExpired'), field: 'otp' })
      return
    }
    const parsed = routes.recoverVerifyOtp.input.safeParse({ email: email.trim(), otp: otp.trim() })
    if (!parsed.success) {
      setError({ message: t('otpInvalid'), field: 'otp' })
      otpFirstRef.current?.focus()
      return
    }
    setPending(true)
    setError(null)
    const res = await callApi({ route: 'recoverVerifyOtp', input: parsed.data })
    setPending(false)
    if (!res.ok) {
      setError({
        message:
          res.code === 'UNAUTHENTICATED'
            ? t('errOtpInvalid')
            : res.code === 'RATE_LIMITED'
              ? t('errOtpRateLimited')
              : t(errorKeyForCode(res.code)),
        requestId: res.requestId,
        field: 'otp',
      })
      otpFirstRef.current?.focus()
      return
    }
    setVerificationToken(res.data.data.verificationToken)
    setOtp('')
    setNotice(null)
    timers.reset()
    setStep('password')
  }

  async function onResetSubmit(e: FormEvent) {
    e.preventDefault()
    if (pending || !verificationToken) return
    if (password !== confirmPassword) {
      setError({ message: t('passwordMismatch'), field: 'confirmPassword' })
      confirmPasswordRef.current?.focus()
      return
    }
    const parsed = routes.resetPassword.input.safeParse({
      email: email.trim(),
      verificationToken,
      password,
    })
    if (!parsed.success) {
      setError({ message: t('errValidation'), field: 'password' })
      passwordRef.current?.focus()
      return
    }
    setPending(true)
    setError(null)
    const res = await callApi({ route: 'resetPassword', input: parsed.data })
    setPending(false)
    if (!res.ok) {
      if (res.code === 'UNAUTHENTICATED') {
        setVerificationToken(null)
        setStep('email')
        setPassword('')
        setConfirmPassword('')
      }
      setError({ message: t(errorKeyForCode(res.code)), requestId: res.requestId })
      return
    }
    setVerificationToken(null)
    setPassword('')
    setConfirmPassword('')
    setStep('done')
  }

  function handleChangeEmail() {
    setStep('email')
    setOtp('')
    setVerificationToken(null)
    setPassword('')
    setConfirmPassword('')
    setNotice(null)
    setError(null)
    timers.reset()
    window.setTimeout(() => emailRef.current?.focus(), 0)
  }

  const currentStepNum: 1 | 2 | 3 = step === 'email' ? 1 : step === 'otp' ? 2 : 3

  return (
    <AuthCardShell
      titleId="forgot-title"
      title={isStaff ? t('staffRecoverTitle') : t('forgotTitle')}
      navigate={navigate}
    >
      <div className="auth-card-title-gap" />
      {step !== 'done' && <AuthSteps current={currentStepNum} />}
      {notice && step !== 'done' && <StatePanel tone="info" message={notice} />}
      {step === 'done' && <StatePanel tone="info" message={t('resetSuccess')} />}
      {error && error.field !== 'confirmPassword' && (
        <StatePanel
          tone="error"
          message={error.message}
          requestId={error.requestId}
          referenceLabel={t('reference')}
        />
      )}
      {step === 'email' && (
        <form onSubmit={e => { e.preventDefault(); if (!pending) void sendRecoveryCode(false) }} noValidate>
          <div className="field">
            <label htmlFor="forgot-email">{t('emailLabel')}</label>
            <input
              ref={emailRef}
              id="forgot-email"
              type="email"
              autoComplete="email"
              aria-invalid={error?.field === 'email' ? true : undefined}
              required
              value={email}
              onChange={e => setEmail(e.target.value)}
            />
          </div>
          <button type="submit" className="btn-full" disabled={pending}>
            {pending ? t('sendingOtp') : t('sendRecoveryOtp')}
          </button>
        </form>
      )}

      {step === 'otp' && (
        <form onSubmit={onVerifyOtp} noValidate>
          <div className="otp-email-row">
            <span className="otp-email-text">{email.trim()}</span>
            <button type="button" className="link-btn" onClick={handleChangeEmail}>
              {t('changeEmail')}
            </button>
          </div>
          <OtpInput
            idPrefix="recover-otp"
            value={otp}
            onChange={next => {
              setOtp(next)
              if (error?.field === 'otp') setError(null)
            }}
            disabled={pending}
            invalid={error?.field === 'otp'}
            firstInputRef={otpFirstRef}
          />
          <div className="otp-meta-row">
            <span className={timers.isExpired ? 'otp-timer expired' : 'otp-timer tabular'} role="status">
              {timers.isExpired
                ? t('otpExpired')
                : t('otpExpiresIn', { time: formatCountdown(timers.expiresRemaining) })}
            </span>
            <button
              type="button"
              className="link-btn"
              disabled={resending || timers.resendRemaining > 0}
              onClick={() => void sendRecoveryCode(true)}
            >
              {timers.resendRemaining > 0
                ? t('resendIn', { seconds: timers.resendRemaining })
                : t('resendOtp')}
            </button>
          </div>
          <button type="submit" className="btn-full" disabled={pending || otp.length !== OTP_LENGTH}>
            {pending ? t('verifyingOtp') : t('verifyOtp')}
          </button>
        </form>
      )}

      {step === 'password' && (
        <form onSubmit={onResetSubmit} noValidate>
          <div className="verified-pill" role="status">
            <CheckCircle2 size={16} aria-hidden />
            <span>{t('emailVerifiedLabel')}: {email.trim()}</span>
          </div>
          <PasswordField
            id="forgot-new-password"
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
            id="forgot-confirm-password"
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
            {pending ? t('updatingPassword') : t('updatePassword')}
          </button>
        </form>
      )}

      <div className="auth-links">
        <AppLink to={loginPath} navigate={navigate}>
          {step === 'done' ? t('returnToLogin') : loginLabel}
        </AppLink>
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
