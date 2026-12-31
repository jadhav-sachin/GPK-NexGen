import { useEffect, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft, Globe, HelpCircle, KeyRound, LogOut, UserCheck, X } from 'lucide-react'
import { language, routes, type Language } from '@nivaran/contracts'
import { ActionButton } from '../components/ActionButton'
import { Field } from '../components/Field'
import { StatePanel } from '../components/StatePanel'
import { callApi, errorKeyForCode } from '../lib/api'
import { defaultRouteForRole, useAuth } from '../lib/auth'
import { AppLink } from '../lib/router'

const LABELS: Record<Language, string> = {
  en: 'English',
  hi: 'हिन्दी',
  mr: 'मराठी',
}

export function AccountPreferencesView({
  navigate,
  onSignOut,
}: {
  navigate: (to: string, replace?: boolean) => void
  onSignOut: () => Promise<void>
}) {
  const { t, i18n } = useTranslation()
  const { session } = useAuth()
  const role = session?.profile.role ?? 'citizen'
  const currentLang = language.safeParse(i18n.language).success
    ? (i18n.language as Language)
    : 'en'

  const roleDisplay =
    role === 'admin'
      ? t('adminWorkspaceLabel')
      : role === 'officer'
        ? t('officerWorkspaceLabel')
        : 'Citizen'
  const initials = role === 'admin' ? 'AD' : role === 'officer' ? 'OF' : 'CI'
  const backPath = defaultRouteForRole(role)

  const [resetOpen, setResetOpen] = useState(false)
  const [resetEmail, setResetEmail] = useState('')
  const [resetPending, setResetPending] = useState(false)
  const [resetSent, setResetSent] = useState(false)
  const [resetError, setResetError] = useState<string | null>(null)

  function closeResetModal() {
    setResetOpen(false)
    setResetEmail('')
    setResetError(null)
    setResetSent(false)
    setResetPending(false)
  }

  useEffect(() => {
    if (!resetOpen) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeResetModal()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [resetOpen])

  function handleLanguageChange(next: Language) {
    try {
      localStorage.setItem('nivaran.locale', next)
    } catch {
      // Ignore storage failures
    }
    void i18n.changeLanguage(next)
  }

  async function handleRecoverSubmit(e: FormEvent) {
    e.preventDefault()
    if (resetPending) return
    setResetError(null)
    const parsed = routes.recover.input.safeParse({
      email: resetEmail.trim(),
      redirectTo: `${window.location.origin}/reset-password`,
    })
    if (!parsed.success) {
      setResetError(t('errValidation'))
      return
    }
    setResetPending(true)
    const res = await callApi({ route: 'recover', input: parsed.data })
    setResetPending(false)
    if (!res.ok) {
      setResetError(t(errorKeyForCode(res.code)))
      return
    }
    setResetSent(true)
  }

  return (
    <section className="citizen-view" aria-labelledby="account-heading" style={{ display: 'grid', gap: 20 }}>
      <div className="view-header">
        <h1 id="account-heading">{t('accountTitle')}</h1>
        <AppLink to={backPath} navigate={navigate} className="btn-link secondary">
          <ArrowLeft size={16} aria-hidden />
          <span>{t('navHome')}</span>
        </AppLink>
      </div>

      {/* Compact Profile Overview Header */}
      <div
        className="detail-card"
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: 16,
          padding: 20,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
          <span
            aria-hidden="true"
            style={{
              width: 52,
              height: 52,
              borderRadius: '50%',
              background: 'var(--nv-tint, #f1e9ff)',
              color: 'var(--nv-action, #6426b5)',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontSize: 16,
              fontWeight: 700,
              flexShrink: 0,
            }}
          >
            {initials}
          </span>
          <div style={{ display: 'grid', gap: 4 }}>
            <div style={{ fontWeight: 700, fontSize: '1.1rem', color: 'var(--nv-ink)' }}>
              {roleDisplay}
            </div>
            <div
              style={{
                fontSize: '0.875rem',
                color: 'var(--nv-muted)',
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
              }}
            >
              <UserCheck size={14} aria-hidden />
              <span>
                {t('accountRoleLabel')}: {roleDisplay}
              </span>
            </div>
          </div>
        </div>
        <ActionButton type="button" variant="secondary" onClick={() => void onSignOut()}>
          <LogOut size={15} aria-hidden />
          <span>{t('signOut')}</span>
        </ActionButton>
      </div>

      {/* Balanced Two-Column Account Settings */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))',
          gap: 20,
        }}
      >
        <div className="detail-card" style={{ display: 'grid', gap: 16, padding: 20, alignContent: 'start' }}>
          <h2 style={{ fontSize: '1rem', fontWeight: 700, margin: 0 }}>{t('accountLanguageLabel')}</h2>
          <Field
            htmlFor="account-language-select"
            label={t('accountLanguageLabel')}
            hint={t('accountLanguageHint')}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Globe size={16} aria-hidden style={{ color: 'var(--nv-muted)', flexShrink: 0 }} />
              <select
                id="account-language-select"
                style={{ flex: 1 }}
                value={currentLang}
                onChange={e => {
                  const parsed = language.safeParse(e.target.value)
                  if (parsed.success) handleLanguageChange(parsed.data)
                }}
              >
                {language.options.map(code => (
                  <option key={code} value={code}>
                    {LABELS[code]}
                  </option>
                ))}
              </select>
            </div>
          </Field>
        </div>

        <div className="detail-card" style={{ display: 'grid', gap: 16, padding: 20, alignContent: 'start' }}>
          <h2 style={{ fontSize: '1rem', fontWeight: 700, margin: 0 }}>Security & Help</h2>
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 12 }}>
            <button
              type="button"
              className="secondary-btn"
              onClick={() => setResetOpen(true)}
              style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
            >
              <KeyRound size={15} aria-hidden />
              <span>{t('forgotLink')}</span>
            </button>
            <AppLink to="/#faq" navigate={navigate} className="section-link">
              <HelpCircle size={15} aria-hidden />
              <span>{t('navFaq')}</span>
            </AppLink>
          </div>
        </div>
      </div>

      {/* Forgot Password Modal */}
      {resetOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="account-forgot-title"
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 60,
            background: 'rgba(23, 32, 51, 0.45)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 16,
          }}
          onClick={closeResetModal}
        >
          <div
            className="detail-card"
            style={{ width: '100%', maxWidth: 440, padding: 24, display: 'grid', gap: 16 }}
            onClick={e => e.stopPropagation()}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
              <h2 id="account-forgot-title" style={{ margin: 0, fontSize: '1.15rem', fontWeight: 700 }}>
                {t('forgotTitle')}
              </h2>
              <button
                type="button"
                className="secondary-btn"
                aria-label="Close"
                onClick={closeResetModal}
                style={{ padding: 6 }}
              >
                <X size={16} aria-hidden />
              </button>
            </div>

            {resetSent ? (
              <div style={{ display: 'grid', gap: 16 }}>
                <StatePanel tone="info" message={t('recoverSent')} />
                <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                  <ActionButton type="button" onClick={closeResetModal}>
                    Close
                  </ActionButton>
                </div>
              </div>
            ) : (
              <form onSubmit={e => void handleRecoverSubmit(e)} style={{ display: 'grid', gap: 16 }}>
                {resetError && <StatePanel tone="error" message={resetError} />}
                <Field htmlFor="modal-forgot-email" label={t('emailLabel')}>
                  <input
                    id="modal-forgot-email"
                    type="email"
                    required
                    autoFocus
                    value={resetEmail}
                    onChange={e => setResetEmail(e.target.value)}
                    autoComplete="email"
                  />
                </Field>
                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
                  <ActionButton type="button" variant="secondary" onClick={closeResetModal}>
                    Cancel
                  </ActionButton>
                  <ActionButton type="submit" disabled={resetPending}>
                    {resetPending ? t('submitting') : t('forgotTitle')}
                  </ActionButton>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </section>
  )
}
