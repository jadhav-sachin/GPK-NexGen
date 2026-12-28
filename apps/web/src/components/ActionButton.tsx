import type { ButtonHTMLAttributes, ReactNode } from 'react'

export type ActionButtonVariant = 'primary' | 'secondary' | 'outline' | 'ghost' | 'danger'

export function ActionButton({
  variant = 'primary',
  fullWidth = false,
  className,
  children,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ActionButtonVariant
  fullWidth?: boolean
  children: ReactNode
}) {
  const classes = [
    variant === 'secondary'
      ? 'secondary-btn'
      : variant === 'outline'
        ? 'outline-btn'
        : variant === 'ghost'
          ? 'ghost-btn'
          : variant === 'danger'
            ? 'btn-danger-ghost'
            : '',
    fullWidth ? 'btn-full' : '',
    className ?? '',
  ]
    .filter(Boolean)
    .join(' ')

  return (
    <button type={rest.type ?? 'button'} className={classes || undefined} {...rest}>
      {children}
    </button>
  )
}
