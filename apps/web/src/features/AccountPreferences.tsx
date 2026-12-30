import { useTranslation } from 'react-i18next'
import { ArrowLeft, Globe, HelpCircle, LogOut, UserCheck } from 'lucide-react'
import { language, type Language } from '@nivaran/contracts'
import { ActionButton } from '../components/ActionButton'
import { Field } from '../components/Field'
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

  function handleLanguageChange(next: Language) {
    try {
      localStorage.setItem('nivaran.locale', next)
    } catch {
      // Ignore storage failures
    }
    void i18n.changeLanguage(next)
  }

  return (
    <section className="citizen-view" aria-labelledby="account-heading">
      <div className="view-header">
        <h1 id="account-heading">{t('accountTitle')}</h1>
        <AppLink to={backPath} navigate={navigate} className="btn-link secondary">
          <ArrowLeft size={16} aria-hidden />
          <span>{t('navHome')}</span>
        </AppLink>
      </div>

      <div className="detail-card" style={{ display: 'grid', gap: 18, maxWidth: 560 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
          <span
            aria-hidden="true"
            style={{
              width: 44,
              height: 44,
              borderRadius: '50%',
              background: 'var(--nv-tint, #f1e9ff)',
              color: 'var(--nv-action, #6426b5)',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontSize: 14,
              fontWeight: 700,
              flexShrink: 0,
            }}
          >
            {initials}
          </span>
          <div>
            <div style={{ fontWeight: 700, fontSize: '1rem', color: 'var(--nv-ink)' }}>
              {roleDisplay}
            </div>
            <div style={{ fontSize: '0.875rem', color: 'var(--nv-muted)', display: 'inline-flex', alignItems: 'center', gap: 5 }}>
              <UserCheck size={14} aria-hidden />
              <span>{t('accountRoleLabel')}: {roleDisplay}</span>
            </div>
          </div>
        </div>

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

        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            paddingTop: 12,
            borderTop: '1px solid var(--nv-border)',
          }}
        >
          <AppLink to="/#faq" navigate={navigate} className="section-link">
            <HelpCircle size={15} aria-hidden />
            <span>{t('navFaq')}</span>
          </AppLink>
          <ActionButton type="button" variant="secondary" onClick={() => void onSignOut()}>
            <LogOut size={15} aria-hidden />
            <span>{t('signOut')}</span>
          </ActionButton>
        </div>
      </div>
    </section>
  )
}
