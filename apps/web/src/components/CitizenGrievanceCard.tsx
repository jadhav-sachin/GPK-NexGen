import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  ArrowRight,
  Building2,
  Calendar,
  Check,
  ChevronDown,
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
import { formatCitizenTitle, formatIstDate, isInternalPolicySummary } from '../features/citizen-format'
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
  departmentName,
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
    t('citizenDepartmentVerifying'),
  )
  const hasInternalPolicy = isInternalPolicySummary(item.summary)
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
            <Heading className="cz-case-title">{displayTitle}</Heading>
          </div>
        </div>
        <StatusLabel label={t(`status_${item.status}`)} tone={toneForGrievanceStatus(item.status)} />
      </div>

      <div className="cz-case-meta">
        {departmentName && (
          <span className="cz-case-meta-item">
            <Building2 size={14} aria-hidden />
            <span>{departmentName}</span>
          </span>
        )}
        <span className="cz-case-meta-item tabular">
          <Calendar size={14} aria-hidden />
          <span>{t('submittedOn')} {formatIstDate(item.submittedAt, i18n.language)}</span>
        </span>
        {item.dueAt && item.status !== 'CLOSED' && (
          <span className="cz-case-meta-item tabular">
            <Clock size={14} aria-hidden />
            <span>{t('dueOn')} {formatIstDate(item.dueAt, i18n.language)}</span>
          </span>
        )}
      </div>

      <div className="cz-case-footer">
        <details className="cz-case-expand">
          <summary>
            <span>{t('caseDetailsLabel')}</span>
            <ChevronDown size={14} aria-hidden />
          </summary>
          <p>
            {hasInternalPolicy
              ? t('citizenPolicyReviewFriendly')
              : `${displayTitle} · ${t(`priority_${item.priority}`)}`}
          </p>
        </details>

        <AppLink
          to={`/citizen/grievances/${item.grievanceId}`}
          navigate={navigate}
          className="cz-link-inline"
        >
          <span>{t('trackCaseCta')}</span>
          <ArrowRight size={14} aria-hidden />
        </AppLink>
      </div>
    </article>
  )
}
