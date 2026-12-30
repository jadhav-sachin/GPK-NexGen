import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  ArrowRight,
  Calendar,
  Check,
  Clock,
  Construction,
  Copy,
  Droplets,
  FileText,
  Lightbulb,
  Trash2,
} from 'lucide-react'
import type { Grievance } from '@nivaran/contracts'
import { AppLink } from '../lib/router'
import { formatCitizenTitle, formatIstDate } from '../features/citizen-format'
import { StatusLabel, toneForGrievanceStatus } from './StatusLabel'

function CategoryIcon({ categoryLabel }: { categoryLabel: string }) {
  const lower = categoryLabel.toLowerCase()
  if (lower.includes('water') || lower.includes('pipe') || lower.includes('drain')) {
    return <Droplets size={18} aria-hidden />
  }
  if (lower.includes('light') || lower.includes('electric') || lower.includes('power')) {
    return <Lightbulb size={18} aria-hidden />
  }
  if (lower.includes('road') || lower.includes('pothole') || lower.includes('infra')) {
    return <Construction size={18} aria-hidden />
  }
  if (lower.includes('sanitation') || lower.includes('garbage') || lower.includes('waste') || lower.includes('clean')) {
    return <Trash2 size={18} aria-hidden />
  }
  return <FileText size={18} aria-hidden />
}

export function CitizenGrievanceCard({
  item,
  categoryLabel = '',
  headingLevel = 'h3',
  navigate,
}: {
  item: Grievance
  departmentName?: string | undefined
  categoryLabel?: string
  headingLevel?: 'h2' | 'h3'
  navigate: (to: string) => void
}) {
  const { t, i18n } = useTranslation()
  const [copied, setCopied] = useState(false)
  const Heading = headingLevel

  const displayTitle = formatCitizenTitle(
    item.summary,
    t('noSummaryYet'),
    t(`status_${item.status}`),
  )
  const highlight = item.status === 'RESOLVED'

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(item.reference)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1800)
    } catch {
      setCopied(false)
    }
  }

  return (
    <article className={highlight ? 'cz-case-card is-highlight' : 'cz-case-card'}>
      <div className="cz-case-top">
        <div className="cz-case-lead">
          <span className="cz-cat-icon" aria-hidden="true">
            <CategoryIcon categoryLabel={`${categoryLabel} ${displayTitle}`} />
          </span>
          <div className="cz-case-headings">
            <Heading className="cz-case-title">{displayTitle}</Heading>
            <div className="cz-case-ref-line">
              <span className="case-ref tabular">{item.reference}</span>
              <button
                type="button"
                className="cz-copy-mini"
                aria-label={copied ? t('referenceCopied') : t('copyReference')}
                title={copied ? t('referenceCopied') : t('copyReference')}
                onClick={() => void handleCopy()}
              >
                {copied ? <Check size={13} aria-hidden /> : <Copy size={13} aria-hidden />}
              </button>
            </div>
          </div>
        </div>
        <StatusLabel label={t(`status_${item.status}`)} tone={toneForGrievanceStatus(item.status)} />
      </div>

      <div className="cz-case-bottom">
        <div className="cz-case-meta">
          <span className="cz-case-meta-item tabular">
            <Calendar size={14} aria-hidden />
            <span>{t('submittedOn')} {formatIstDate(item.submittedAt, i18n.language)}</span>
          </span>
          {item.dueAt && item.status !== 'CLOSED' && item.status !== 'RESOLVED' && (
            <span className="cz-case-meta-item tabular">
              <Clock size={14} aria-hidden />
              <span>{t('dueOn')} {formatIstDate(item.dueAt, i18n.language)}</span>
            </span>
          )}
        </div>

        <AppLink
          to={`/citizen/grievances/${item.grievanceId}`}
          navigate={navigate}
          className="cz-track-btn"
        >
          <span>{t('citizenTrackAction')}</span>
          <ArrowRight size={14} aria-hidden />
        </AppLink>
      </div>
    </article>
  )
}
