import type { ReactNode } from 'react'

export function Field({
  htmlFor,
  label,
  labelAction,
  hint,
  hintId,
  error,
  className,
  children,
}: {
  htmlFor: string
  label: string
  labelAction?: ReactNode
  hint?: string
  hintId?: string
  error?: string | undefined
  className?: string
  children: ReactNode
}) {
  return (
    <div className={className ? `field ${className}` : 'field'}>
      {labelAction ? (
        <div className="field-label-row">
          <label htmlFor={htmlFor}>{label}</label>
          {labelAction}
        </div>
      ) : (
        <label htmlFor={htmlFor}>{label}</label>
      )}
      {children}
      {hint && <span id={hintId} className="field-hint">{hint}</span>}
      {error && <span role="alert" className="field-error">{error}</span>}
    </div>
  )
}
