import type { ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'
import { StatusLabel, type StatusTone } from './StatusLabel'

export function CaseRow({
  reference,
  title,
  statusLabel,
  statusTone,
  meta,
  highlight = false,
  headingLevel = 'h3',
  detailsLabel,
  detailsContent,
  action,
}: {
  reference: string
  title: string
  statusLabel: string
  statusTone: StatusTone
  meta?: string | undefined
  highlight?: boolean
  headingLevel?: 'h2' | 'h3'
  detailsLabel: string
  detailsContent: ReactNode
  action?: ReactNode
}) {
  const Heading = headingLevel
  return (
    <article className={highlight ? 'case-row case-row-highlight' : 'case-row'}>
      <div className="case-row-main">
        <div className="case-row-top">
          <span className="case-ref tabular">{reference}</span>
          <StatusLabel label={statusLabel} tone={statusTone} />
        </div>
        <Heading className="case-row-title">{title}</Heading>
        {meta && <p className="case-row-meta">{meta}</p>}
        {action && <div className="case-row-action">{action}</div>}
      </div>
      <details className="case-row-details">
        <summary>
          <span>{detailsLabel}</span>
          <ChevronDown size={16} aria-hidden />
        </summary>
        <div className="case-row-body">{detailsContent}</div>
      </details>
    </article>
  )
}
