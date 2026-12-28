import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { Home, ListChecks, LogOut, PlusCircle } from 'lucide-react'
import { BrandMark } from './components/BrandMark'
import { LocaleMenu } from './components/LocaleMenu'
import { AuthProvider, defaultRouteForRole, useAuth } from './lib/auth'
import { AppLink, usePathname } from './lib/router'
import { PublicLanding } from './features/PublicLanding'
import {
  ForgotPasswordPage,
  ResetPasswordPage,
  UnifiedAuthPage,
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
    <section className="fallback-card" aria-labelledby="fallback-title">
      <h1 id="fallback-title">{t(titleKey)}</h1>
      <p>{t(bodyKey)}</p>
      {session ? (
        <AppLink to={defaultRouteForRole(session.profile.role)} navigate={navigate} className="btn-link">
          {t('returnWorkspace')}
        </AppLink>
      ) : (
        <AppLink to="/" navigate={navigate} className="btn-link">
          {t('backHome')}
        </AppLink>
      )}
    </section>
  )
}

function Shell() {
  const { t } = useTranslation()
  const { session, ready, signOut } = useAuth()
  const [path, navigate] = usePathname()

  const isCitizenRoute = path === '/citizen' || path === '/citizen/new' || path === '/citizen/grievances'
  const isOfficerRoute = path === '/officer' || path.startsWith('/officer/')
  const isAdminRoute = path === '/admin' || path.startsWith('/admin/')
  const isProtected = isCitizenRoute || isOfficerRoute || isAdminRoute
  const isPublicLanding = path === '/'
  const isAuthRoute =
    path === '/sign-in' || path === '/sign-up' || path === '/forgot-password' || path === '/reset-password'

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
    if (isPublicLanding) return <PublicLanding navigate={navigate} />
    if (path === '/sign-in') return <UnifiedAuthPage mode="signIn" navigate={navigate} />
    if (path === '/sign-up') return <UnifiedAuthPage mode="signUp" navigate={navigate} />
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
      <header className="site-header">
        <div className="wrap header-inner">
          <AppLink to={session ? defaultRouteForRole(session.profile.role) : '/'} navigate={navigate} className="brand">
            <BrandMark />
          </AppLink>

          {showCitizenNav && (
            <nav className="desktop-nav" aria-label={t('navMain')}>
              <AppLink to="/citizen" navigate={navigate} current={path === '/citizen'}>{t('navHome')}</AppLink>
              <AppLink to="/citizen/new" navigate={navigate} current={path === '/citizen/new'}>{t('navNew')}</AppLink>
              <AppLink to="/citizen/grievances" navigate={navigate} current={path === '/citizen/grievances'}>{t('navTrack')}</AppLink>
            </nav>
          )}

          <div className="header-actions">
            {isPublicLanding && !session && (
              <div className="header-links">
                <a href="#guide">{t('navHowItWorks')}</a>
                <a href="#faq">{t('navFaq')}</a>
              </div>
            )}
            <LocaleMenu />
            {session ? (
              <button
                type="button"
                className="secondary-btn signout-btn"
                aria-label={t('signOut')}
                onClick={() => void handleSignOut()}
              >
                <LogOut size={16} aria-hidden />
                <span className="signout-label">{t('signOut')}</span>
              </button>
            ) : (
              isPublicLanding && (
                <AppLink to="/sign-in" navigate={navigate} className="btn-link">
                  {t('signIn')}
                </AppLink>
              )
            )}
          </div>
        </div>
      </header>

      <main className="wrap">{renderMain()}</main>

      {!isAuthRoute && (
        <footer className="wrap site-footer">
          <span>{t('footerCopy')}</span>
        </footer>
      )}

      {showCitizenNav && (
        <nav className="bottom-nav" aria-label={t('navMain')}>
          <AppLink to="/citizen" navigate={navigate} current={path === '/citizen'}>
            <Home size={18} aria-hidden />
            <span>{t('navHome')}</span>
          </AppLink>
          <AppLink to="/citizen/new" navigate={navigate} current={path === '/citizen/new'}>
            <PlusCircle size={18} aria-hidden />
            <span>{t('navNew')}</span>
          </AppLink>
          <AppLink to="/citizen/grievances" navigate={navigate} current={path === '/citizen/grievances'}>
            <ListChecks size={18} aria-hidden />
            <span>{t('navTrack')}</span>
          </AppLink>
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
