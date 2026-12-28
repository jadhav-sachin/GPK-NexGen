import type { ReactNode } from 'react'

export function StatePanel({
  tone,
  message,
  requestId,
  referenceLabel,
  action,
}: {
  tone: 'error' | 'info' | 'warn'
  message: string
  requestId?: string | undefined
  referenceLabel?: string | undefined
  action?: ReactNode
}) {
  return (
    <div role={tone === 'error' ? 'alert' : 'status'} className={`state-panel ${tone}`}>
      <p>{message}</p>
      {requestId && referenceLabel && <small className="ref-text">{referenceLabel} · {requestId}</small>}
      {action}
    </div>
  )
}
