import { CheckCircle2, CircleAlert, Clock } from 'lucide-react'
import type { Grievance } from '@nivaran/contracts'

export type StatusTone = 'success' | 'warn' | 'action' | 'danger' | 'neutral'

export function toneForGrievanceStatus(value: Grievance['status']): StatusTone {
  if (value === 'CLOSED') return 'success'
  if (value === 'RESOLVED' || value === 'HUMAN_REVIEW') return 'warn'
  if (value === 'ASSIGNED' || value === 'IN_PROGRESS') return 'action'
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
      : tone === 'danger' || tone === 'warn'
        ? CircleAlert
        : Clock
  return (
    <span className="status-pill" data-tone={tone}>
      <Icon size={14} aria-hidden />
      <span>{label}</span>
    </span>
  )
}
