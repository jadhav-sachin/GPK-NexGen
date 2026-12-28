import { useCallback, useEffect, useState, type ReactNode } from 'react'

export function usePathname(): [string, (to: string, replace?: boolean) => void] {
  const [path, setPath] = useState(() => window.location.pathname)

  useEffect(() => {
    const onPop = () => setPath(window.location.pathname)
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])

  const navigate = useCallback((to: string, replace = false) => {
    const url = new URL(to, window.location.origin)
    if (
      url.pathname === window.location.pathname &&
      url.search === window.location.search &&
      url.hash === window.location.hash
    ) return
    if (replace) {
      window.history.replaceState(null, '', url.pathname + url.search + url.hash)
    } else {
      window.history.pushState(null, '', url.pathname + url.search + url.hash)
    }
    setPath(url.pathname)
    window.scrollTo(0, 0)
  }, [])

  return [path, navigate]
}

export function AppLink({
  to,
  navigate,
  className,
  current,
  children,
}: {
  to: string
  navigate: (to: string) => void
  className?: string
  current?: boolean
  children: ReactNode
}) {
  return (
    <a
      href={to}
      className={className}
      aria-current={current ? 'page' : undefined}
      onClick={e => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return
        e.preventDefault()
        navigate(to)
      }}
    >
      {children}
    </a>
  )
}
