import type { ReactNode } from 'react'
import { Clock, ChevronDown } from 'lucide-react'

export function CasePanel({ reference, title, status, details, children }: {
  reference: string, title: string, status: string, details: string, children: ReactNode
}) {
  return <article className="case-panel">
    <small>{reference}</small><h2>{title}</h2>
    <p className="case-status"><Clock aria-hidden size={16}/>{status}</p>
    <details><summary>{details}<ChevronDown aria-hidden size={18}/></summary><p>{children}</p></details>
  </article>
}
