import type { ReactNode } from 'react'

export function EmptyState({
  icon,
  title,
  description,
  headingLevel = 'h3',
  action,
}: {
  icon: ReactNode
  title: string
  description?: string | undefined
  headingLevel?: 'h2' | 'h3'
  action?: ReactNode
}) {
  const Heading = headingLevel
  return (
    <div className="empty-state-card" role="status">
      <span className="empty-state-icon" aria-hidden>{icon}</span>
      <Heading>{title}</Heading>
      {description && <p>{description}</p>}
      {action}
    </div>
  )
}
