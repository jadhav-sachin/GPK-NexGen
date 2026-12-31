import { Suspense, lazy, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Bell, Home, ListChecks, LogOut, PlusCircle, User } from 'lucide-react'
import { BrandMark } from './components/BrandMark'
import { LoadingState } from './components/LoadingState'
import { LocaleMenu } from './components/LocaleMenu'
import { callApi } from './lib/api'
import { AuthProvider, defaultRouteForRole, useAuth } from './lib/auth'
import { AppLink, usePathname } from './lib/router'
import { PublicLanding } from './features/PublicLanding'
import {
  ForgotPasswordPage,
  ResetPasswordPage,
  StaffSignInPage,
  UnifiedAuthPage,
} from './features/AuthPages'
import './features/citizen-theme.css'

const CitizenProfileView = lazy(() =>
  import('./features/CitizenProfile').then(m => ({ default: m.CitizenProfileView })),
)
const CitizenCompleteProfileView = lazy(() =>
  import('./features/CitizenCompleteProfile').then(m => ({ default: m.CitizenCompleteProfileView })),
)
const AccountPreferencesView = lazy(() =>
  import('./features/AccountPreferences').then(m => ({ default: m.AccountPreferencesView })),
)
const AdminDepartmentsView = lazy(() =>
  import('./features/AdminDepartments').then(m => ({ default: m.AdminDepartmentsView })),
)
const AdminEmployeesView = lazy(() =>
  import('./features/AdminEmployees').then(m => ({ default: m.AdminEmployeesView })),
)
const AdminOverviewView = lazy(() =>
  import('./features/AdminOverview').then(m => ({ default: m.AdminOverviewView })),
)
const AlertsCenterView = lazy(() =>
  import('./features/AlertsCenter').then(m => ({ default: m.AlertsCenterView })),
)
const CitizenCasesView = lazy(() =>
  import('./features/CitizenHome').then(m => ({ default: m.CitizenCasesView })),
)
const CitizenIntakeView = lazy(() =>
  import('./features/CitizenIntake').then(m => ({ default: m.CitizenIntakeView })),
)
const CitizenNotificationsView = lazy(() =>
  import('./features/CitizenNotifications').then(m => ({ default: m.CitizenNotificationsView })),
)
const GrievanceDetailView = lazy(() =>
  import('./features/GrievanceDetail').then(m => ({ default: m.GrievanceDetailView })),
)
const IncidentsCenterView = lazy(() =>
  import('./features/IncidentsCenter').then(m => ({ default: m.IncidentsCenterView })),
)
const IntelligenceCenterView = lazy(() =>
  import('./features/IntelligenceCenter').then(m => ({ default: m.IntelligenceCenterView })),
)
const OfficerQueueView = lazy(() =>
  import('./features/OfficerQueue').then(m => ({ default: m.OfficerQueueView })),
)
const PolicyLivePanel = lazy(() =>
  import('./features/PolicyLivePanel').then(m => ({ default: m.PolicyLivePanel })),
)
const ReviewsCenterView = lazy(() =>
  import('./features/ReviewsCenter').then(m => ({ default: m.ReviewsCenterView })),
)
const ReviewDetailView = lazy(() =>
  import('./features/ReviewDetail').then(m => ({ default: m.ReviewDetailView })),
)

function matchDetailId(
  path: string,
  prefix:
    | '/citizen/grievances/'
    | '/officer/grievances/'
    | '/admin/grievances/'
    | '/officer/reviews/'
    | '/admin/reviews/',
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
  const { session, accessToken, ready, signOut } = useAuth()
  const [path, navigate] = usePathname()

  const [menuOpen, setMenuOpen] = useState(false)
  const [unreadCount, setUnreadCount] = useState(0)
  const menuWrapRef = useRef<HTMLDivElement | null>(null)

  const citizenDetailId = matchDetailId(path, '/citizen/grievances/')
  const officerDetailId = matchDetailId(path, '/officer/grievances/')
  const adminDetailId = matchDetailId(path, '/admin/grievances/')
  const officerReviewId = matchDetailId(path, '/officer/reviews/')
  const adminReviewId = matchDetailId(path, '/admin/reviews/')
  const isCitizenRoute =
    path === '/citizen' ||
    path === '/citizen/new' ||
    path === '/citizen/grievances' ||
    path === '/citizen/notifications' ||
    path === '/citizen/profile' ||
    path === '/citizen/complete-profile' ||
    path === '/citizen/account' ||
    Boolean(citizenDetailId)
  const isOfficerRoute = path === '/officer' || path.startsWith('/officer/')
  const isOfficerRailView = Boolean(
    session?.profile.role === 'officer' &&
      (path === '/officer' ||
        path === '/officer/reviews' ||
        Boolean(officerReviewId) ||
        path === '/officer/incidents' ||
        path === '/officer/alerts'),
  )
  const isAdminRoute = path === '/admin' || path.startsWith('/admin/')
  const isIntelligenceRoute = path === '/intelligence'
  const isAccountRoute = path === '/account'
  const isAdminRailView = Boolean(
    session?.profile.role === 'admin' &&
      (path === '/admin' ||
        path === '/admin/grievances' ||
        path === '/admin/departments' ||
        path === '/admin/employees' ||
        path === '/admin/reviews' ||
        Boolean(adminReviewId) ||
        path === '/admin/incidents' ||
        path === '/admin/alerts' ||
        path === '/admin/activity' ||
        path === '/admin/policy'),
  )
  const isIntelligenceRailView = Boolean(
    isIntelligenceRoute &&
      (session?.profile.role === 'officer' || session?.profile.role === 'admin'),
  )
  const isStaffRailView = isOfficerRailView || isAdminRailView || isIntelligenceRailView
  const isProtected = isCitizenRoute || isOfficerRoute || isAdminRoute || isIntelligenceRoute || isAccountRoute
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
      return
    }
    if (
      session?.profile.role === 'citizen' &&
      session.profile.profileComplete === false &&
      (path === '/citizen/new' || path === '/citizen/profile' || path === '/citizen/account')
    ) {
      navigate('/citizen/complete-profile', true)
    }
  }, [ready, isProtected, session, path, navigate])

  useEffect(() => {
    if (!menuOpen) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false)
    }
    const onPointerDown = (e: MouseEvent) => {
      if (menuWrapRef.current && !menuWrapRef.current.contains(e.target as Node)) {
        setMenuOpen(false)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('mousedown', onPointerDown)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('mousedown', onPointerDown)
    }
  }, [menuOpen])

  useEffect(() => {
    if (!ready || !session || session.profile.role !== 'citizen' || !accessToken) {
      setUnreadCount(0)
      return
    }
    let activeController = new AbortController()
    const fetchUnread = () => {
      activeController.abort()
      activeController = new AbortController()
      void callApi({
        route: 'notifications',
        token: accessToken,
        input: { limit: 50 },
        signal: activeController.signal,
      }).then(res => {
        if (activeController.signal.aborted || !res.ok) return
        setUnreadCount(res.data.data.filter(n => n.readAt === null).length)
      })
    }
    fetchUnread()
    window.addEventListener('nivaran:notifications-updated', fetchUnread)
    return () => {
      activeController.abort()
      window.removeEventListener('nivaran:notifications-updated', fetchUnread)
    }
  }, [ready, session, accessToken, path])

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
        if (path === '/citizen/complete-profile') {
          return <CitizenCompleteProfileView navigate={navigate} onSignOut={handleSignOut} />
        }
        if (path === '/citizen/profile' || path === '/citizen/account') {
          return <CitizenProfileView navigate={navigate} onSignOut={handleSignOut} />
        }
        if (citizenDetailId) {
          return <GrievanceDetailView grievanceId={citizenDetailId} role="citizen" navigate={navigate} />
        }
        if (path === '/citizen/new') return <CitizenIntakeView navigate={navigate} />
      }
      if (isOfficerRoute) {
        if (role !== 'officer') return <FallbackView kind="forbidden" navigate={navigate} />
        if (path === '/officer') return <OfficerQueueView role="officer" navigate={navigate} onSignOut={handleSignOut} />
        if (path === '/officer/reviews') return <ReviewsCenterView role="officer" navigate={navigate} onSignOut={handleSignOut} />
        if (officerReviewId) {
          return <ReviewDetailView reviewId={officerReviewId} role="officer" navigate={navigate} onSignOut={handleSignOut} />
        }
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
        if (path === '/admin/departments') return <AdminDepartmentsView navigate={navigate} onSignOut={handleSignOut} />
        if (path === '/admin/employees') return <AdminEmployeesView navigate={navigate} onSignOut={handleSignOut} />
        if (path === '/admin/reviews') return <ReviewsCenterView role="admin" navigate={navigate} onSignOut={handleSignOut} />
        if (adminReviewId) {
          return <ReviewDetailView reviewId={adminReviewId} role="admin" navigate={navigate} onSignOut={handleSignOut} />
        }
        if (path === '/admin/incidents') return <IncidentsCenterView role="admin" navigate={navigate} onSignOut={handleSignOut} />
        if (path === '/admin/alerts') return <AlertsCenterView role="admin" navigate={navigate} onSignOut={handleSignOut} />
        if (path === '/admin/activity') return <IntelligenceCenterView role="admin" navigate={navigate} onSignOut={handleSignOut} />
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
      if (isAccountRoute) {
        return <AccountPreferencesView navigate={navigate} onSignOut={handleSignOut} />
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
        <Suspense fallback={<LoadingState label={t('pending')} rows={3} />}>{renderMain()}</Suspense>
      </div>
    )
  }

  if (showCitizenNav && ready && session) {
    const unreadLabel = unreadCount > 99 ? '99+' : String(unreadCount)
    const isProfileActive = path === '/citizen/profile' || path === '/citizen/account'

    return (
      <div className="citizen-shell has-bottom-nav">
        <header className="citizen-header">
          <div className="wrap citizen-header-inner">
            <AppLink to="/citizen" navigate={navigate} className="brand">
              <BrandMark />
            </AppLink>

            <nav className="citizen-nav" aria-label={t('navMain')}>
              <AppLink to="/citizen" navigate={navigate} current={path === '/citizen'} className="citizen-nav-link">
                <Home size={16} aria-hidden />
                <span>{t('navHome')}</span>
              </AppLink>
              <AppLink to="/citizen/new" navigate={navigate} current={path === '/citizen/new'} className="citizen-nav-link">
                <PlusCircle size={16} aria-hidden />
                <span>{t('newGrievanceCta')}</span>
              </AppLink>
              <AppLink
                to="/citizen/grievances"
                navigate={navigate}
                current={path === '/citizen/grievances' || Boolean(citizenDetailId)}
                className="citizen-nav-link"
              >
                <ListChecks size={16} aria-hidden />
                <span>{t('navMyGrievances')}</span>
              </AppLink>
              <AppLink
                to="/citizen/notifications"
                navigate={navigate}
                current={path === '/citizen/notifications'}
                className="citizen-nav-link"
              >
                <Bell size={16} aria-hidden />
                <span>{t('navNotifications')}</span>
                {unreadCount > 0 && <span className="citizen-nav-badge">{unreadLabel}</span>}
              </AppLink>
            </nav>

            <div className="citizen-header-actions">
              <LocaleMenu />
              <AppLink
                to="/citizen/profile"
                navigate={navigate}
                current={isProfileActive}
                className={isProfileActive ? 'citizen-avatar-btn is-active' : 'citizen-avatar-btn'}
                aria-label={t('navProfile')}
                title={t('navProfile')}
              >
                <User size={18} aria-hidden="true" />
              </AppLink>
            </div>
          </div>
        </header>

        <main className="wrap citizen-main">
          <Suspense fallback={<LoadingState label={t('pending')} rows={3} />}>{renderMain()}</Suspense>
        </main>

        <footer className="wrap site-footer">
          <span>{t('footerCopy')}</span>
        </footer>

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
            {unreadCount > 0 && <span className="cz-bottom-badge">{unreadLabel}</span>}
          </AppLink>
        </nav>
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
              <AppLink to="/officer" navigate={navigate} current>{t('officerQueueNav')}</AppLink>
              <AppLink to="/officer/reviews" navigate={navigate}>{t('staffReviewsNav')}</AppLink>
              <AppLink to="/officer/incidents" navigate={navigate}>{t('staffIncidentsNav')}</AppLink>
              <AppLink to="/officer/alerts" navigate={navigate}>{t('staffAlertsNav')}</AppLink>
              <AppLink to="/intelligence" navigate={navigate}>{t('staffIntelligenceNav')}</AppLink>
            </nav>
          )}

          {isAdminDetail && (
            <nav className="desktop-nav" aria-label={t('adminNavLabel')}>
              <AppLink to="/admin" navigate={navigate}>{t('adminOverviewNav')}</AppLink>
              <AppLink to="/admin/grievances" navigate={navigate} current>{t('officerQueueNav')}</AppLink>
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

      <main className={isAuthRoute ? 'wrap main-auth' : 'wrap'}>
        <Suspense fallback={<LoadingState label={t('pending')} rows={3} />}>{renderMain()}</Suspense>
      </main>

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
