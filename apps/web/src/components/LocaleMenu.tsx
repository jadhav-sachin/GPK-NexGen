import { useTranslation } from 'react-i18next'
import { ChevronDown } from 'lucide-react'
import { language } from '@nivaran/contracts'
import { labels } from '../lib/locale'

export function LocaleMenu({ hideIcon = false }: { hideIcon?: boolean }) {
  const { t, i18n } = useTranslation()
  return (
    <label className="picker">
<<<<<<< HEAD
=======
      {!hideIcon && <Globe2 size={17} aria-hidden />}
>>>>>>> origin/feat-admin
      <select
        aria-label={t('language')}
        value={i18n.language}
        onChange={e => {
          const next = language.parse(e.target.value)
          try {
            localStorage.setItem('nivaran.locale', next)
          } catch {
            // Ignore storage failures
          }
          void i18n.changeLanguage(next)
        }}
      >
        {language.options.map(code => (
          <option key={code} value={code} lang={code}>{labels[code]}</option>
        ))}
      </select>
      <ChevronDown size={15} aria-hidden />
    </label>
  )
}
