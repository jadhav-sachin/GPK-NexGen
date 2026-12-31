import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import type { CitizenProfileDetails, Role, Session } from '@nivaran/contracts'
import { callApi } from './api'

type AuthState = {
  session: Session | null
  accessToken: string | null
  profileDetails: CitizenProfileDetails | null
  setProfileDetails: (details: CitizenProfileDetails | null) => void
  ready: boolean
  expiredNotice: boolean
  setAuth: (session: Session, accessToken: string) => void
  clearAuth: (expired?: boolean) => void
  signOut: () => Promise<void>
}

const TOKEN_STORAGE_KEY = 'nivaran.accessToken'

const AuthContext = createContext<AuthState | null>(null)

export function defaultRouteForRole(role: Role): string {
  if (role === 'officer') return '/officer'
  if (role === 'admin') return '/admin'
  return '/citizen/new'
}

export function defaultRouteForSession(session: Session): string {
  if (session.profile.role === 'officer') return '/officer'
  if (session.profile.role === 'admin') return '/admin'
  if (session.profile.profileComplete === false) return '/citizen/complete-profile'
  return '/citizen/new'
}

export function sanitizeReturnTo(
  candidate: string | null | undefined,
  role: Role,
  baseOrigin: string = typeof window !== 'undefined' ? window.location.origin : 'http://localhost',
): string {
  const fallback = defaultRouteForRole(role)
  if (!candidate || /[\r\n\t\\]/.test(candidate)) return fallback
  if (!candidate.startsWith('/') || candidate.startsWith('//')) return fallback
  try {
    const allowedOrigin = new URL(baseOrigin).origin
    const resolved = new URL(candidate, allowedOrigin)
    if (resolved.origin !== allowedOrigin) return fallback
    if (!['http:', 'https:'].includes(resolved.protocol)) return fallback
    const allowedPrefix = role === 'citizen' ? '/citizen' : role === 'officer' ? '/officer' : '/admin'
    if (resolved.pathname === allowedPrefix || resolved.pathname.startsWith(`${allowedPrefix}/`)) {
      return `${resolved.pathname}${resolved.search}${resolved.hash}`
    }
    if (
      (role === 'officer' || role === 'admin') &&
      (resolved.pathname === '/intelligence' || resolved.pathname.startsWith('/intelligence/'))
    ) {
      return `${resolved.pathname}${resolved.search}${resolved.hash}`
    }
    return fallback
  } catch {
    return fallback
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null)
  const [profileDetails, setProfileDetails] = useState<CitizenProfileDetails | null>(null)
  const [accessToken, setAccessToken] = useState<string | null>(() => {
    try {
      return localStorage.getItem(TOKEN_STORAGE_KEY) ?? sessionStorage.getItem(TOKEN_STORAGE_KEY)
    } catch {
      return null
    }
  })
  const [ready, setReady] = useState<boolean>(() => !accessToken)
  const [expiredNotice, setExpiredNotice] = useState(false)

  const clearAuth = useCallback((expired = false) => {
    setSession(null)
    setProfileDetails(null)
    setAccessToken(null)
    setExpiredNotice(expired)
    try {
      localStorage.removeItem(TOKEN_STORAGE_KEY)
      sessionStorage.removeItem(TOKEN_STORAGE_KEY)
    } catch {
      /* Storage may be unavailable. */
    }
  }, [])

  const setAuth = useCallback((nextSession: Session, nextToken: string) => {
    setSession(nextSession)
    setAccessToken(nextToken)
    setExpiredNotice(false)
    setReady(true)
    try {
      localStorage.setItem(TOKEN_STORAGE_KEY, nextToken)
      sessionStorage.setItem(TOKEN_STORAGE_KEY, nextToken)
    } catch {
      /* Storage may be unavailable. */
    }
  }, [])

  useEffect(() => {
    if (!accessToken || session) {
      setReady(true)
      return
    }
    const controller = new AbortController()
    void callApi({ route: 'authSession', token: accessToken, signal: controller.signal }).then(res => {
      if (controller.signal.aborted) return
      if (res.ok) {
        const expMs = Date.parse(res.data.data.expiresAt)
        if (!Number.isFinite(expMs) || expMs <= Date.now()) {
          clearAuth(true)
        } else {
          setSession(res.data.data)
        }
      } else {
        clearAuth(res.code === 'UNAUTHENTICATED')
      }
      setReady(true)
    })
    return () => controller.abort()
  }, [accessToken, session, clearAuth])

  useEffect(() => {
    if (!session) return
    const remainingMs = Date.parse(session.expiresAt) - Date.now()
    if (!Number.isFinite(remainingMs) || remainingMs <= 0) {
      clearAuth(true)
      return
    }
    // Cap timer delay to avoid 32-bit setTimeout overflow on distant timestamps.
    const delay = Math.min(remainingMs, 2_147_000_000)
    const timer = window.setTimeout(() => clearAuth(true), delay)
    return () => window.clearTimeout(timer)
  }, [session, clearAuth])

  useEffect(() => {
    if (!session || !accessToken || session.profile.role !== 'citizen') {
      setProfileDetails(null)
      return
    }
    const controller = new AbortController()
    void callApi({ route: 'authProfile', token: accessToken, signal: controller.signal }).then(res => {
      if (controller.signal.aborted || !res.ok) return
      setProfileDetails(res.data.data)
    })
    return () => controller.abort()
  }, [session, accessToken])

  const signOut = useCallback(async () => {
    const token = accessToken
    clearAuth(false)
    if (token) {
      await callApi({ route: 'signOut', token })
    }
  }, [accessToken, clearAuth])

  return (
    <AuthContext.Provider value={{ session, accessToken, profileDetails, setProfileDetails, ready, expiredNotice, setAuth, clearAuth, signOut }}>
      {children}
    </AuthContext.Provider>
  )
}

export function extractFirstName(details: CitizenProfileDetails | null): string | null {
  const name = details?.displayName?.trim()
  if (name) {
    return name.split(/\s+/)[0] ?? null
  }
  const email = details?.email?.trim()
  if (email) {
    const local = email.split('@')[0]?.trim()
    if (local) return local
  }
  return null
}

export function extractInitials(details: CitizenProfileDetails | null): string | null {
  const name = details?.displayName?.trim()
  if (name) {
    const parts = name.split(/\s+/).filter(Boolean)
    if (parts.length >= 2) {
      return `${parts[0]!.charAt(0)}${parts[parts.length - 1]!.charAt(0)}`.toUpperCase()
    }
    if (parts[0]) return parts[0].slice(0, 2).toUpperCase()
  }
  const email = details?.email?.trim()
  if (email) return email.slice(0, 2).toUpperCase()
  return null
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('AuthProvider missing')
  return ctx
}
