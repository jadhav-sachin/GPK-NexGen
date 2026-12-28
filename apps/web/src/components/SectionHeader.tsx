import type { ReactNode } from 'react'

export function SectionHeader({
  title,
  action,
  headingId,
}: {
  title: string
  action?: ReactNode
  headingId?: string
}) {
  return (
    <div className="section-heading">
      <h2 id={headingId}>{title}</h2>
      {action}
    </div>
  )
}
