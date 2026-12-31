import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react'

export type ActionButtonVariant = 'primary' | 'secondary' | 'outline' | 'ghost' | 'danger'

export const ActionButton = forwardRef<
  HTMLButtonElement,
  ButtonHTMLAttributes<HTMLButtonElement> & {
    variant?: ActionButtonVariant
    fullWidth?: boolean
    children: ReactNode
  }
>(function ActionButton({ variant = 'primary', fullWidth = false, className, children, ...rest }, ref) {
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
    <button ref={ref} type={rest.type ?? 'button'} className={classes || undefined} {...rest}>
      {children}
    </button>
  )
})
