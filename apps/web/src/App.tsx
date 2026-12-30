import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Bell, Home, ListChecks, LogOut, PlusCircle, User } from 'lucide-react'
import { BrandMark } from './components/BrandMark'
import { LocaleMenu } from './components/LocaleMenu'
import { AuthProvider, defaultRouteForRole, useAuth } from './lib/auth'
import { AppLink, usePathname } from './lib/router'
import { PublicLanding } from './features/PublicLanding'
import {
  ForgotPasswordPage,
  ResetPasswordPage,
  StaffSignInPage,
  UnifiedAuthPage,
} from './features/AuthPages'
import { AccountPreferencesView } from './features/AccountPreferences'
import { AdminOverviewView } from './features/AdminOverview'
import { AlertsCenterView } from './features/AlertsCenter'
import { CitizenCasesView } from './features/CitizenHome'
import { CitizenIntakeView } from './features/CitizenIntake'
import { CitizenNotificationsView } from './features/CitizenNotifications'
import { GrievanceDetailView } from './features/GrievanceDetail'
import { IncidentsCenterView } from './features/IncidentsCenter'
import { IntelligenceCenterView } from './features/IntelligenceCenter'
import { OfficerQueueView } from './features/OfficerQueue'
import { PolicyLivePanel } from './features/PolicyLivePanel'
import { ReviewsCenterView } from './features/ReviewsCenter'

function matchGrievanceDetailId(
  path: string,
  prefix: '/citizen/grievances/' | '/officer/grievances/' | '/admin/grievances/',
): string | null {
  if (!path.startsWith(prefix)) return null
  const rest = path.slice(prefix.length)
  if (!rest || rest.includes('/')) return null
  try {
    return decodeURIComponent(rest)
  } catch {
    return rest
  }
}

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

  const [menuOpen, setMenuOpen] = useState(false)

  const citizenDetailId = matchGrievanceDetailId(path, '/citizen/grievances/')
  const officerDetailId = matchGrievanceDetailId(path, '/officer/grievances/')
  const adminDetailId = matchGrievanceDetailId(path, '/admin/grievances/')
  const isCitizenRoute =
    path === '/citizen' ||
    path === '/citizen/new' ||
    path === '/citizen/grievances' ||
    path === '/citizen/notifications' ||
    path === '/citizen/account' ||
    Boolean(citizenDetailId)
  const isOfficerRoute = path === '/officer' || path.startsWith('/officer/')
  const isOfficerRailView = Boolean(
    session?.profile.role === 'officer' &&
      (path === '/officer' || path === '/officer/reviews' || path === '/officer/incidents' || path === '/officer/alerts'),
  )
  const isAdminRoute = path === '/admin' || path.startsWith('/admin/')
  const isIntelligenceRoute = path === '/intelligence'
  const isAdminRailView = Boolean(
    session?.profile.role === 'admin' &&
      (path === '/admin' ||
        path === '/admin/grievances' ||
        path === '/admin/reviews' ||
        path === '/admin/incidents' ||
        path === '/admin/alerts' ||
        path === '/admin/policy'),
  )
  const isIntelligenceRailView = Boolean(
    isIntelligenceRoute &&
      (session?.profile.role === 'officer' || session?.profile.role === 'admin'),
  )
  const isStaffRailView = isOfficerRailView || isAdminRailView || isIntelligenceRailView
  const isProtected = isCitizenRoute || isOfficerRoute || isAdminRoute || isIntelligenceRoute
  const isPublicLanding = path === '/'
  const isAuthRoute =
    path === '/sign-in' ||
    path === '/sign-up' ||
    path === '/staff/sign-in' ||
    path === '/forgot-password' ||
    path === '/reset-password'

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
    if (path === '/staff/sign-in') return <StaffSignInPage navigate={navigate} />
    if (path === '/forgot-password') return <ForgotPasswordPage navigate={navigate} />
    if (path === '/reset-password') return <ResetPasswordPage navigate={navigate} />

    if (isProtected) {
      if (!ready || !session) return <p role="status">{t('pending')}</p>
      const role = session.profile.role
      if (isCitizenRoute) {
        if (role !== 'citizen') return <FallbackView kind="forbidden" navigate={navigate} />
        if (path === '/citizen') return <CitizenCasesView mode="home" navigate={navigate} />
        if (path === '/citizen/grievances') return <CitizenCasesView mode="list" navigate={navigate} />
        if (path === '/citizen/notifications') return <CitizenNotificationsView navigate={navigate} />
        if (path === '/citizen/account') return <AccountPreferencesView navigate={navigate} onSignOut={handleSignOut} />
        if (citizenDetailId) {
          return <GrievanceDetailView grievanceId={citizenDetailId} role="citizen" navigate={navigate} />
        }
        if (path === '/citizen/new') return <CitizenIntakeView navigate={navigate} />
      }
      if (isOfficerRoute) {
        if (role !== 'officer') return <FallbackView kind="forbidden" navigate={navigate} />
        if (path === '/officer') return <OfficerQueueView role="officer" navigate={navigate} onSignOut={handleSignOut} />
        if (path === '/officer/reviews') return <ReviewsCenterView role="officer" navigate={navigate} onSignOut={handleSignOut} />
        if (path === '/officer/incidents') return <IncidentsCenterView role="officer" navigate={navigate} onSignOut={handleSignOut} />
        if (path === '/officer/alerts') return <AlertsCenterView role="officer" navigate={navigate} onSignOut={handleSignOut} />
        if (officerDetailId) {
          return <GrievanceDetailView grievanceId={officerDetailId} role="officer" navigate={navigate} />
        }
        return <FallbackView kind="notFound" navigate={navigate} />
      }
      if (isAdminRoute) {
        if (role !== 'admin') return <FallbackView kind="forbidden" navigate={navigate} />
        if (path === '/admin') return <AdminOverviewView navigate={navigate} onSignOut={handleSignOut} />
        if (path === '/admin/grievances') return <OfficerQueueView role="admin" navigate={navigate} onSignOut={handleSignOut} />
        if (path === '/admin/reviews') return <ReviewsCenterView role="admin" navigate={navigate} onSignOut={handleSignOut} />
        if (path === '/admin/incidents') return <IncidentsCenterView role="admin" navigate={navigate} onSignOut={handleSignOut} />
        if (path === '/admin/alerts') return <AlertsCenterView role="admin" navigate={navigate} onSignOut={handleSignOut} />
        if (path === '/admin/policy') return <PolicyLivePanel navigate={navigate} onSignOut={handleSignOut} />
        if (adminDetailId) {
          return <GrievanceDetailView grievanceId={adminDetailId} role="admin" navigate={navigate} />
        }
        return <FallbackView kind="notFound" navigate={navigate} />
      }
      if (isIntelligenceRoute) {
        if (role !== 'officer' && role !== 'admin') return <FallbackView kind="forbidden" navigate={navigate} />
        return <IntelligenceCenterView role={role} navigate={navigate} onSignOut={handleSignOut} />
      }
    }

    return <FallbackView kind="notFound" navigate={navigate} />
  }

  const showCitizenNav = Boolean(session?.profile.role === 'citizen' && isCitizenRoute)
  const isOfficerDetail = Boolean(session?.profile.role === 'officer' && officerDetailId)
  const isAdminDetail = Boolean(session?.profile.role === 'admin' && adminDetailId)

  if (isStaffRailView && ready && session) {
    return (
      <div className="officer-page-root">
        <main>{renderMain()}</main>
      </div>
    )
  }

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
              <AppLink to="/citizen/grievances" navigate={navigate} current={path === '/citizen/grievances' || Boolean(citizenDetailId)}>{t('navMyGrievances')}</AppLink>
              <AppLink to="/citizen/notifications" navigate={navigate} current={path === '/citizen/notifications'}>{t('navNotifications')}</AppLink>
            </nav>
          )}

          {isOfficerDetail && (
            <nav className="desktop-nav" aria-label={t('officerNavLabel')}>
              <AppLink to="/officer" navigate={navigate}>{t('officerQueueNav')}</AppLink>
              <AppLink to="/officer/reviews" navigate={navigate}>{t('staffReviewsNav')}</AppLink>
              <AppLink to="/officer/incidents" navigate={navigate}>{t('staffIncidentsNav')}</AppLink>
              <AppLink to="/officer/alerts" navigate={navigate}>{t('staffAlertsNav')}</AppLink>
              <AppLink to="/intelligence" navigate={navigate}>{t('staffIntelligenceNav')}</AppLink>
            </nav>
          )}

          {isAdminDetail && (
            <nav className="desktop-nav" aria-label={t('adminNavLabel')}>
              <AppLink to="/admin" navigate={navigate}>{t('adminOverviewNav')}</AppLink>
              <AppLink to="/admin/grievances" navigate={navigate}>{t('officerQueueNav')}</AppLink>
              <AppLink to="/admin/reviews" navigate={navigate}>{t('staffReviewsNav')}</AppLink>
              <AppLink to="/admin/incidents" navigate={navigate}>{t('staffIncidentsNav')}</AppLink>
              <AppLink to="/admin/alerts" navigate={navigate}>{t('staffAlertsNav')}</AppLink>
              <AppLink to="/intelligence" navigate={navigate}>{t('staffIntelligenceNav')}</AppLink>
              <AppLink to="/admin/policy" navigate={navigate}>Policy</AppLink>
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
              <div style={{ position: 'relative', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <button
                  type="button"
                  className="secondary-btn"
                  aria-expanded={menuOpen}
                  aria-label={t('profileMenuLabel')}
                  onClick={() => setMenuOpen(prev => !prev)}
                >
                  <User size={16} aria-hidden />
                </button>
                {menuOpen && (
                  <div
                    role="menu"
                    style={{
                      position: 'absolute',
                      right: 0,
                      top: '100%',
                      marginTop: 6,
                      minWidth: 200,
                      background: 'var(--surface-card, #fff)',
                      border: '1px solid var(--border-subtle, #e4dff0)',
                      borderRadius: 10,
                      padding: 8,
                      display: 'grid',
                      gap: 4,
                      zIndex: 40,
                      boxShadow: '0 8px 24px rgba(27, 18, 50, 0.12)',
                    }}
                  >
                    {session.profile.role === 'citizen' && (
                      <AppLink
                        to="/citizen/account"
                        navigate={to => {
                          setMenuOpen(false)
                          navigate(to)
                        }}
                        className="officer-nav-item"
                      >
                        <User size={15} aria-hidden />
                        <span>{t('navAccount')}</span>
                      </AppLink>
                    )}
                    <button
                      type="button"
                      className="secondary-btn signout-btn"
                      onClick={() => {
                        setMenuOpen(false)
                        void handleSignOut()
                      }}
                    >
                      <LogOut size={15} aria-hidden />
                      <span>{t('signOut')}</span>
                    </button>
                  </div>
                )}
              </div>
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

      <main className={isAuthRoute ? 'wrap main-auth' : 'wrap'}>{renderMain()}</main>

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
          <AppLink to="/citizen/grievances" navigate={navigate} current={path === '/citizen/grievances' || Boolean(citizenDetailId)}>
            <ListChecks size={18} aria-hidden />
            <span>{t('navMyGrievances')}</span>
          </AppLink>
          <AppLink to="/citizen/notifications" navigate={navigate} current={path === '/citizen/notifications'}>
            <Bell size={18} aria-hidden />
            <span>{t('navNotifications')}</span>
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
