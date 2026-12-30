import { useEffect, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import {
  Activity,
  Bell,
  BellRing,
  Building2,
  ClipboardCheck,
  FileClock,
  GitMerge,
  LayoutDashboard,
  ListChecks,
  LogOut,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  ShieldCheck,
  User,
  X,
} from 'lucide-react'
import { BrandMark } from './BrandMark'
import { LocaleMenu } from './LocaleMenu'
import { callApi } from '../lib/api'
import { useAuth } from '../lib/auth'
import { AppLink } from '../lib/router'
import { getPolicyLiveStrings } from '../features/policy-live-locale'
import { getStaffPortalStrings } from '../features/staff-portal-locale'
import '../features/staff-portal.css'

export type StaffSection = 'overview' | 'queue' | 'departments' | 'employees' | 'reviews' | 'incidents' | 'alerts' | 'intelligence' | 'activity' | 'policy'

type NavLinkItem = {
  id: StaffSection
  to: string
  label: string
  icon: typeof LayoutDashboard
  badge?: number | undefined
}

type NavGroup = {
  label: string
  items: NavLinkItem[]
}

function getInitials(name: string | null | undefined, fallback: string): string {
  const trimmed = name?.trim()
  if (!trimmed) return fallback
  const parts = trimmed.split(/\s+/).filter(Boolean)
  if (parts.length >= 2) {
    return `${parts[0]!.charAt(0)}${parts[parts.length - 1]!.charAt(0)}`.toUpperCase()
  }
  return parts[0] ? parts[0].slice(0, 2).toUpperCase() : fallback
}

export function StaffShell({
  role,
  active,
  deptName,
  title,
  titleBadge,
  subtitle,
  kicker,
  headerActions,
  navigate,
  onSignOut,
  children,
}: {
  role: 'officer' | 'admin'
  active: StaffSection
  deptName: string
  title: string
  titleBadge?: ReactNode | undefined
  subtitle?: string | undefined
  kicker?: string | undefined
  headerActions?: ReactNode | undefined
  navigate: (to: string, replace?: boolean) => void
  onSignOut: () => Promise<void>
  children: ReactNode
}) {
  const { t, i18n } = useTranslation()
  const { session, accessToken } = useAuth()
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
  const [railCollapsed, setRailCollapsed] = useState(false)
  const [pendingReviewsCount, setPendingReviewsCount] = useState<number | null>(null)
  const [openAlertsCount, setOpenAlertsCount] = useState<number | null>(null)
  const policyStrings = getPolicyLiveStrings(i18n.language)
  const staffStrings = getStaffPortalStrings(i18n.language)
  const basePath = role === 'admin' ? '/admin' : '/officer'
  const navLabel = role === 'admin' ? t('adminNavLabel') : t('officerNavLabel')
  const profileLevel = session?.profile && 'operationalLevel' in session.profile ? session.profile.operationalLevel : undefined
  const profileDisplayName =
    session?.profile && 'displayName' in session.profile && typeof session.profile.displayName === 'string'
      ? session.profile.displayName.trim()
      : ''
  const levelText =
    profileLevel === 'SUPERVISOR'
      ? staffStrings.levelSupervisor
      : profileLevel === 'SENIOR_OFFICER'
        ? staffStrings.levelSeniorOfficer
        : profileLevel === 'DUTY_OFFICER'
          ? staffStrings.levelDutyOfficer
          : null
  const designationText =
    role === 'admin'
      ? (levelText ?? staffStrings.roleAdmin)
      : (levelText ?? staffStrings.levelDutyOfficer)
  const officerNameDisplay = profileDisplayName || designationText
  const roleInitials = getInitials(profileDisplayName, role === 'admin' ? 'DC' : 'OF')

  useEffect(() => {
    if (
      !accessToken ||
      !session ||
      (session.profile.role !== 'officer' && session.profile.role !== 'admin') ||
      active === 'intelligence'
    ) {
      return
    }
    const controller = new AbortController()
    void Promise.all([
      callApi({ route: 'reviews', token: accessToken, input: { limit: 100 }, signal: controller.signal }),
      callApi({ route: 'alerts', token: accessToken, input: { limit: 100 }, signal: controller.signal }),
    ]).then(([revRes, alertRes]) => {
      if (controller.signal.aborted) return
      if (revRes.ok) {
        setPendingReviewsCount(revRes.data.data.length)
      }
      if (alertRes.ok) {
        setOpenAlertsCount(alertRes.data.data.filter(a => !a.acknowledgedAt).length)
      }
    }).catch(() => {})
    return () => controller.abort()
  }, [accessToken, session, active])

  useEffect(() => {
    if (!mobileMenuOpen) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMobileMenuOpen(false)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [mobileMenuOpen])

  const navGroups: NavGroup[] =
    role === 'admin'
      ? [
          {
            label: 'Overview',
            items: [
              { id: 'overview', to: '/admin', label: 'Dashboard', icon: LayoutDashboard },
            ],
          },
          {
            label: staffStrings.navGroupOperations,
            items: [
<<<<<<< HEAD
              { id: 'queue', to: '/admin/grievances', label: t('officerQueueNav'), icon: ListChecks },
              { id: 'reviews', to: '/admin/reviews', label: t('staffReviewsNav'), icon: ClipboardCheck, badge: pendingReviewsCount ?? undefined },
              { id: 'incidents', to: '/admin/incidents', label: t('staffIncidentsNav'), icon: GitMerge },
              { id: 'alerts', to: '/admin/alerts', label: t('staffAlertsNav'), icon: BellRing, badge: openAlertsCount ?? undefined },
            ],
          },
          {
            label: staffStrings.navGroupOrg,
            items: [
=======
              { id: 'queue', to: '/admin/grievances', label: 'Grievances', icon: ListChecks },
              { id: 'reviews', to: '/admin/reviews', label: 'Interventions', icon: ClipboardCheck },
>>>>>>> origin/feat-admin
              { id: 'departments', to: '/admin/departments', label: staffStrings.departmentsTitle, icon: Building2 },
            ],
          },
          {
            label: staffStrings.navGroupGovernance,
            items: [
              { id: 'intelligence', to: '/intelligence', label: 'Intelligence', icon: Activity },
              { id: 'policy', to: '/admin/policy', label: policyStrings.navLabel, icon: ShieldCheck },
              { id: 'activity', to: '/admin/activity', label: 'Activity Logs', icon: FileClock },
            ],
          },
        ]
      : [
          {
            label: staffStrings.navGroupOperations,
            items: [
              { id: 'queue', to: '/officer', label: t('officerQueueNav'), icon: ListChecks },
              { id: 'reviews', to: '/officer/reviews', label: t('staffReviewsNav'), icon: ClipboardCheck, badge: pendingReviewsCount ?? undefined },
              { id: 'incidents', to: '/officer/incidents', label: t('staffIncidentsNav'), icon: GitMerge },
              { id: 'alerts', to: '/officer/alerts', label: t('staffAlertsNav'), icon: BellRing, badge: openAlertsCount ?? undefined },
            ],
          },
          {
            label: staffStrings.navGroupGovernance,
            items: [
              { id: 'intelligence', to: '/intelligence', label: t('staffIntelligenceNav'), icon: Activity },
            ],
          },
        ]

  const renderNav = (onNavigate?: () => void) => (
    <nav className="staff-rail-nav" aria-label={navLabel}>
      {navGroups.map(group => (
        <div key={group.label} className="staff-nav-group">
          <div className="staff-nav-group-label">{group.label}</div>
          {group.items.map(link => {
            const Icon = link.icon
            const isCurrent = active === link.id
            return (
              <AppLink
                key={link.id}
                to={link.to}
                navigate={to => {
                  onNavigate?.()
                  navigate(to)
                }}
                current={isCurrent}
                className={`staff-nav-item ${isCurrent ? 'is-active' : ''}`}
              >
                <Icon size={18} aria-hidden />
                <span className="staff-nav-label">{link.label}</span>
                {typeof link.badge === 'number' && link.badge > 0 && (
                  <span className="staff-nav-badge tabular">{link.badge > 99 ? '99+' : link.badge}</span>
                )}
              </AppLink>
            )
          })}
        </div>
      ))}
    </nav>
  )

  return (
    <div className="staff-shell">
      <aside className={`staff-rail ${railCollapsed ? 'is-collapsed' : ''}`} aria-label={navLabel}>
        <div className="staff-rail-top">
          <AppLink to={basePath} navigate={navigate} className="staff-rail-brand">
            <BrandMark />
          </AppLink>
          <button
            type="button"
            className="staff-rail-toggle"
            aria-label={railCollapsed ? staffStrings.expandRail : staffStrings.collapseRail}
            aria-expanded={!railCollapsed}
            onClick={() => setRailCollapsed(prev => !prev)}
          >
            {railCollapsed ? <PanelLeftOpen size={17} aria-hidden /> : <PanelLeftClose size={17} aria-hidden />}
          </button>
        </div>

        <div className="staff-dept-badge" title={deptName}>
          <Building2 size={15} aria-hidden />
          <span>{deptName}</span>
        </div>

        {renderNav()}

        <div className="staff-rail-footer">
          {role !== 'admin' && (
            <AppLink to="/account" navigate={navigate} className="staff-nav-item">
              <User size={18} aria-hidden />
              <span>{staffStrings.accountLink}</span>
            </AppLink>
          )}
          <button
            type="button"
            className="staff-signout-btn"
            onClick={() => void onSignOut()}
          >
            <LogOut size={16} aria-hidden />
            <span>{t('signOut')}</span>
          </button>
        </div>
      </aside>

      <div className="staff-main">
        <header className="staff-topbar">
          <div className="staff-topbar-context">
<<<<<<< HEAD
            <span>{role === 'admin' ? staffStrings.districtContext : deptName}</span>
          </div>
          <div className="staff-topbar-actions">
            <span className="staff-sim-pill">{staffStrings.simulationBadge}</span>
            <LocaleMenu />
            <AppLink
              to={`${basePath}/alerts`}
              navigate={navigate}
              className="staff-bell-btn"
              title={t('staffAlertsNav')}
            >
              <Bell size={18} aria-hidden />
              <span className="sr-only">{t('staffAlertsNav')}</span>
              {typeof openAlertsCount === 'number' && openAlertsCount > 0 && (
                <span className="staff-bell-badge tabular">{openAlertsCount > 99 ? '99+' : openAlertsCount}</span>
              )}
            </AppLink>
            <AppLink
              to="/account"
              navigate={navigate}
              className="staff-profile-chip"
              title={staffStrings.accountLink}
            >
              <span className="staff-role-avatar" aria-hidden="true">{roleInitials}</span>
              <span className="staff-profile-meta">
                <strong className="staff-profile-name">{officerNameDisplay}</strong>
                {profileDisplayName && <span className="staff-profile-designation">{designationText}</span>}
=======
            <span>{role === 'admin' ? 'District Administration' : staffStrings.districtContext}</span>
          </div>
          <div className="staff-topbar-actions">
            <span className="staff-sim-pill">{staffStrings.simulationBadge}</span>
            <LocaleMenu hideIcon={role === 'admin'} />
            <AppLink to="/account" navigate={navigate} className="staff-role-chip" aria-label={staffStrings.accountLink}>
              <span className="staff-role-avatar" aria-hidden="true">{roleInitials}</span>
              <span style={{ display: 'flex', flexDirection: 'column', lineHeight: 1.2 }}>
                <span style={{ fontWeight: 600 }}>
                  {role === 'admin' ? (levelText ?? 'District Admin') : workspaceLabel}
                </span>
                {role === 'admin' && (
                  <span style={{ fontSize: '0.7rem', color: 'var(--adm-muted)', fontWeight: 500 }}>
                    {staffStrings.roleAdmin}
                  </span>
                )}
>>>>>>> origin/feat-admin
              </span>
            </AppLink>
          </div>
        </header>

        <header className="staff-mobile-header">
          <AppLink to={basePath} navigate={navigate} className="staff-rail-brand">
            <BrandMark />
          </AppLink>
          <div className="staff-mobile-actions">
            <LocaleMenu />
            <button
              type="button"
              className="staff-rail-toggle"
              aria-label={mobileMenuOpen ? staffStrings.closeMenu : staffStrings.openMenu}
              aria-expanded={mobileMenuOpen}
              onClick={() => setMobileMenuOpen(prev => !prev)}
            >
              {mobileMenuOpen ? <X size={20} aria-hidden /> : <Menu size={20} aria-hidden />}
            </button>
          </div>
        </header>

        {mobileMenuOpen && (
          <div
            className="staff-drawer-backdrop"
            role="presentation"
            onClick={() => setMobileMenuOpen(false)}
          >
            <div
              className="staff-drawer"
              role="dialog"
              aria-modal="true"
              aria-label={navLabel}
              onClick={e => e.stopPropagation()}
            >
              <div className="staff-rail-top">
                <AppLink
                  to={basePath}
                  navigate={to => {
                    setMobileMenuOpen(false)
                    navigate(to)
                  }}
                  className="staff-rail-brand"
                >
                  <BrandMark />
                </AppLink>
                <button
                  type="button"
                  className="staff-rail-toggle"
                  aria-label={staffStrings.closeMenu}
                  onClick={() => setMobileMenuOpen(false)}
                >
                  <X size={20} aria-hidden />
                </button>
              </div>
              <div className="staff-dept-badge">
                <Building2 size={15} aria-hidden />
                <span>{deptName}</span>
              </div>
              {renderNav(() => setMobileMenuOpen(false))}
              <div className="staff-rail-footer">
                <AppLink
                  to="/account"
                  navigate={to => {
                    setMobileMenuOpen(false)
                    navigate(to)
                  }}
                  className="staff-nav-item"
                >
                  <User size={18} aria-hidden />
                  <span>{staffStrings.accountLink}</span>
                </AppLink>
                <button
                  type="button"
                  className="staff-signout-btn"
                  onClick={() => {
                    setMobileMenuOpen(false)
                    void onSignOut()
                  }}
                >
                  <LogOut size={16} aria-hidden />
                  <span>{t('signOut')}</span>
                </button>
              </div>
            </div>
          </div>
        )}

        <main className="staff-content">
          <div className="staff-page-header">
            <div className="staff-page-header-main">
              {kicker && <p className="staff-page-kicker">{kicker}</p>}
              <div className="staff-page-title-row">
                <h1 className="staff-page-title">{title}</h1>
                {titleBadge}
              </div>
              {subtitle && <p className="staff-page-subtitle">{subtitle}</p>}
            </div>
            {headerActions && <div className="staff-page-actions">{headerActions}</div>}
          </div>
          {children}
        </main>

        <footer className="staff-footer">
          <span>{staffStrings.footerDisclaimer}</span>
        </footer>
      </div>
    </div>
  )
}
