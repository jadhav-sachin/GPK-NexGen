import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { useTranslation } from 'react-i18next'
import { language } from '@nivaran/contracts'
import { BrandMark } from '../components/BrandMark'
import { CasePanel } from '../components/CasePanel'
import { initLocale, labels } from '../lib/locale'
import { reviewStrings } from './strings'
import '../style.css'
import './review.css'

function Review() {
  const { t, i18n } = useTranslation()
  const s = reviewStrings[language.parse(i18n.language)]
  const office = new URLSearchParams(location.search).get('view') === 'officer'
  const [filter, setFilter] = useState('all')
  const rows = [{ ref: 'DEMO–041', title: s.road, state: 'review' as const },
    ...office ? [{ ref: 'DEMO–042', title: s.light, state: 'sent' as const }] : []]
  const visible = rows.filter(row => filter === 'all' || filter === row.state)
  return <><header className="site-header"><div className="wrap review-bar"><div className="brand"><BrandMark /></div>
    <select aria-label={t('language')} value={i18n.language} onChange={e=>void i18n.changeLanguage(e.target.value)}>
      {language.options.map(l=><option key={l} value={l} lang={l}>{labels[l]}</option>)}</select></div></header>
    <main className="wrap review-grid"><nav aria-label={s.workspace}><h2>{s.workspace}</h2>
      {(['citizen','officer'] as const).map(role=><a key={role} href={'?view='+role} aria-current={(role==='officer')===office?'page':undefined}>{s[role]}</a>)}</nav>
    <section><p>{s.sample}</p><h1>{office?s.queue:s.cases}</h1>
      <label>{s.filter}<select value={filter} onChange={e=>setFilter(e.target.value)}>
      {(['all','sent','review'] as const).map(k=><option value={k} key={k}>{s[k]}</option>)}</select></label>
      {visible.map(row=><CasePanel key={row.ref} reference={s.reference+' · '+row.ref} title={row.title} status={s[row.state]} details={s.details}>{s.note}</CasePanel>)}
      {!visible.length && <p role="status">{s.empty}</p>}</section></main></>
}
if (import.meta.env.DEV) void initLocale().then(()=>createRoot(document.getElementById('root')!).render(<Review/>))
