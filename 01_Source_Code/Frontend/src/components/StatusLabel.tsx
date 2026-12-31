import { CheckCircle2, CircleAlert, Clock } from 'lucide-react'
import type { Grievance } from '@nivaran/contracts'

export type StatusTone = 'success' | 'warn' | 'orange' | 'action' | 'info' | 'danger' | 'deep-danger' | 'neutral'

export function toneForGrievanceStatus(value: Grievance['status']): StatusTone {
  if (value === 'SUBMITTED') return 'info'
  if (value === 'ASSESSING' || value === 'HUMAN_REVIEW') return 'warn'
  if (value === 'ASSIGNED' || value === 'IN_PROGRESS') return 'action'
  if (value === 'RESOLVED') return 'orange'
  if (value === 'CLOSED') return 'neutral'
  if (value === 'REOPENED') return 'danger'
  return 'neutral'
}

export function StatusLabel({
  label,
  tone = 'neutral',
}: {
  label: string
  tone?: StatusTone
}) {
  const Icon =
    tone === 'success'
      ? CheckCircle2
      : tone === 'danger' || tone === 'deep-danger' || tone === 'warn' || tone === 'orange'
        ? CircleAlert
        : Clock
  return (
    <span className="status-pill" data-tone={tone}>
      <Icon size={14} aria-hidden />
      <span>{label}</span>
    </span>
  )
}
