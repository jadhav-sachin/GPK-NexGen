import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronDown, Globe2, LogOut } from 'lucide-react'
import { language } from '@nivaran/contracts'
import { labels } from './lib/locale'
import { AuthProvider, defaultRouteForRole, useAuth } from './lib/auth'
import { AppLink, usePathname } from './lib/router'
import { PublicLanding } from './features/PublicLanding'
import {
  ForgotPasswordPage,
  ResetPasswordPage,
  SignInPage,
  SignUpPage,
} from './features/AuthPages'
import { CitizenCasesView } from './features/CitizenHome'
import { CitizenIntakeView } from './features/CitizenIntake'

function FallbackView({
  kind,
  navigate,
}: {
  kind: 'forbidden' | 'notFound' | 'staff'
  navigate: (to: string) => void
}) {
  const { t } = useTranslation()
  const { session } = useAuth()
  const titleKey = kind === 'forbidden' ? 'forbiddenTitle' : kind === 'staff' ? 'staffShellTitle' : 'notFoundTitle'
  const bodyKey = kind === 'forbidden' ? 'forbiddenBody' : kind === 'staff' ? 'staffShellBody' : 'notFoundBody'

  return (
    <section className="auth-card" aria-labelledby="fallback-title">
      <h1 id="fallback-title">{t(titleKey)}</h1>
      <p>{t(bodyKey)}</p>
      <div className="auth-links">
        {session ? (
          <AppLink to={defaultRouteForRole(session.profile.role)} navigate={navigate} className="btn-link">
            {t('returnWorkspace')}
          </AppLink>
        ) : (
          <AppLink to="/" navigate={navigate} className="btn-link">
            {t('backHome')}
          </AppLink>
        )}
      </div>
    </section>
  )
}

function Shell() {
  const { t, i18n } = useTranslation()
  const { session, ready, signOut } = useAuth()
  const [path, navigate] = usePathname()

  const isCitizenRoute = path === '/citizen' || path === '/citizen/new' || path === '/citizen/grievances'
  const isOfficerRoute = path === '/officer' || path.startsWith('/officer/')
  const isAdminRoute = path === '/admin' || path.startsWith('/admin/')
  const isProtected = isCitizenRoute || isOfficerRoute || isAdminRoute

  useEffect(() => {
    if (!ready) return
    if (isProtected && !session) {
      const returnTo = encodeURIComponent(window.location.pathname + window.location.search)
      navigate(`/sign-in?returnTo=${returnTo}`, true)
    }
  }, [ready, isProtected, session, navigate])

  async function handleSignOut() {
    await signOut()
    navigate('/sign-in', true)
  }

  function renderMain() {
    if (path === '/') return <PublicLanding navigate={navigate} />
    if (path === '/sign-in') return <SignInPage navigate={navigate} />
    if (path === '/sign-up') return <SignUpPage navigate={navigate} />
    if (path === '/forgot-password') return <ForgotPasswordPage navigate={navigate} />
    if (path === '/reset-password') return <ResetPasswordPage navigate={navigate} />

    if (isProtected) {
      if (!ready || !session) return <p role="status">{t('pending')}</p>
      const role = session.profile.role
      if (isCitizenRoute) {
        if (role !== 'citizen') return <FallbackView kind="forbidden" navigate={navigate} />
        if (path === '/citizen') return <CitizenCasesView mode="home" navigate={navigate} />
        if (path === '/citizen/grievances') return <CitizenCasesView mode="list" navigate={navigate} />
        if (path === '/citizen/new') return <CitizenIntakeView navigate={navigate} />
      }
      if (isOfficerRoute) {
        if (role !== 'officer') return <FallbackView kind="forbidden" navigate={navigate} />
        return <FallbackView kind="staff" navigate={navigate} />
      }
      if (isAdminRoute) {
        if (role !== 'admin') return <FallbackView kind="forbidden" navigate={navigate} />
        return <FallbackView kind="staff" navigate={navigate} />
      }
    }

    return <FallbackView kind="notFound" navigate={navigate} />
  }

  const showCitizenNav = Boolean(session?.profile.role === 'citizen' && isCitizenRoute)

  return (
    <div className={showCitizenNav ? 'has-bottom-nav' : undefined}>
      <header>
        <div className="wrap flex items-center justify-between gap-3">
          <AppLink to={session ? defaultRouteForRole(session.profile.role) : '/'} navigate={navigate} className="brand flex items-center gap-2">
            <img src="/mark.svg" alt="" width="34" height="34" />
            Nivaran OS
          </AppLink>

          {showCitizenNav && (
            <nav className="desktop-nav" aria-label={t('navMain')}>
              <AppLink to="/citizen" navigate={navigate} current={path === '/citizen'}>{t('navHome')}</AppLink>
              <AppLink to="/citizen/new" navigate={navigate} current={path === '/citizen/new'}>{t('navNew')}</AppLink>
              <AppLink to="/citizen/grievances" navigate={navigate} current={path === '/citizen/grievances'}>{t('navTrack')}</AppLink>
            </nav>
          )}

          <div className="header-actions">
            <label className="picker">
              <Globe2 size={18} aria-hidden />
              <select
                aria-label={t('language')}
                value={i18n.language}
                onChange={e => void i18n.changeLanguage(language.parse(e.target.value))}
              >
                {language.options.map(code => (
                  <option key={code} value={code} lang={code}>{labels[code]}</option>
                ))}
              </select>
              <ChevronDown size={16} aria-hidden />
            </label>
            {session && (
              <button type="button" className="secondary-btn signout-btn" onClick={() => void handleSignOut()}>
                <LogOut size={16} aria-hidden />
                <span>{t('signOut')}</span>
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="wrap">{renderMain()}</main>

      {showCitizenNav && (
        <nav className="bottom-nav" aria-label={t('navMain')}>
          <AppLink to="/citizen" navigate={navigate} current={path === '/citizen'}>{t('navHome')}</AppLink>
          <AppLink to="/citizen/new" navigate={navigate} current={path === '/citizen/new'}>{t('navNew')}</AppLink>
          <AppLink to="/citizen/grievances" navigate={navigate} current={path === '/citizen/grievances'}>{t('navTrack')}</AppLink>
        </nav>
      )}
    </div>
  )
}

export function App() {
  return (
    <AuthProvider>
      <Shell />
    </AuthProvider>
  )
}
