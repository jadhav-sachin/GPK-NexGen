import { useTranslation } from 'react-i18next'
import { UserCheck } from 'lucide-react'
import { language, type Language } from '@nivaran/contracts'
import { ActionButton } from '../components/ActionButton'
import { Field } from '../components/Field'
import { useAuth } from '../lib/auth'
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
  const currentLang = language.safeParse(i18n.language).success
    ? (i18n.language as Language)
    : 'en'

  function handleLanguageChange(next: Language) {
    try {
      localStorage.setItem('nivaran.locale', next)
    } catch {
      // Ignore storage failures
    }
    void i18n.changeLanguage(next)
  }

  return (
    <section className="page-stack" aria-labelledby="account-heading">
      <div className="view-header">
        <div>
          <h1 id="account-heading">{t('accountTitle')}</h1>
          <p className="field-hint">{t('accountSubtitle')}</p>
        </div>
        <AppLink to="/citizen" navigate={navigate} className="btn-link secondary-btn">
          {t('navHome')}
        </AppLink>
      </div>

      <div className="detail-card" style={{ display: 'grid', gap: 14, maxWidth: 560 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <UserCheck size={20} aria-hidden />
          <strong>{session?.profile.role ?? 'citizen'}</strong>
        </div>

        <dl className="detail-meta-grid">
          <div>
            <dt>{t('accountRoleLabel')}</dt>
            <dd>{session?.profile.role ?? '—'}</dd>
          </div>
          <div>
            <dt>{t('accountUserIdLabel')}</dt>
            <dd className="mono">{session?.profile.userId ?? '—'}</dd>
          </div>
        </dl>

        <Field
          htmlFor="account-language-select"
          label={t('accountLanguageLabel')}
          hint={t('accountLanguageHint')}
        >
          <select
            id="account-language-select"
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
        </Field>

        <div>
          <ActionButton type="button" variant="secondary" onClick={() => void onSignOut()}>
            {t('signOut')}
          </ActionButton>
        </div>
      </div>
    </section>
  )
}
