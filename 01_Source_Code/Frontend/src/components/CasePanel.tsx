import type { ReactNode } from 'react'
import { CheckCircle2, ChevronDown, CircleAlert, Clock } from 'lucide-react'

export function CasePanel({
  reference,
  title,
  status,
  tone = 'warn',
  details,
  children,
}: {
  reference: string
  title: string
  status: string
  tone?: 'warn' | 'success' | 'action' | 'danger'
  details: string
  children: ReactNode
}) {
  const Icon = tone === 'success' ? CheckCircle2 : tone === 'danger' ? CircleAlert : Clock
  return (
    <article className="case-panel">
      <small>{reference}</small>
      <h2>{title}</h2>
      <p className="case-status" data-tone={tone}>
        <Icon aria-hidden size={16} />
        {status}
      </p>
      <details>
        <summary>
          {details}
          <ChevronDown aria-hidden size={18} />
        </summary>
        <p>{children}</p>
      </details>
    </article>
  )
}
