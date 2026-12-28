import { useTranslation } from 'react-i18next'
import { ChevronDown, Globe2 } from 'lucide-react'
import { language } from '@nivaran/contracts'
import { labels } from '../lib/locale'

export function LocaleMenu() {
  const { t, i18n } = useTranslation()
  return (
    <label className="picker">
      <Globe2 size={17} aria-hidden />
      <select
        aria-label={t('language')}
        value={i18n.language}
        onChange={e => void i18n.changeLanguage(language.parse(e.target.value))}
      >
        {language.options.map(code => (
          <option key={code} value={code} lang={code}>{labels[code]}</option>
        ))}
      </select>
      <ChevronDown size={15} aria-hidden />
    </label>
  )
}
