import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import {
  Activity,
  BellRing,
  Building2,
  ClipboardCheck,
  GitMerge,
  LayoutDashboard,
  ListChecks,
  LogOut,
  Menu,
  ShieldCheck,
  X,
} from 'lucide-react'
import { BrandMark } from './BrandMark'
import { LocaleMenu } from './LocaleMenu'
import { AppLink } from '../lib/router'
import { getPolicyLiveStrings } from '../features/policy-live-locale'

export type StaffSection = 'overview' | 'queue' | 'reviews' | 'incidents' | 'alerts' | 'intelligence' | 'policy'

export function StaffShell({
  role,
  active,
  deptName,
  title,
  subtitle,
  navigate,
  onSignOut,
  children,
}: {
  role: 'officer' | 'admin'
  active: StaffSection
  deptName: string
  title: string
  subtitle: string
  navigate: (to: string, replace?: boolean) => void
  onSignOut: () => Promise<void>
  children: ReactNode
}) {
  const { t, i18n } = useTranslation()
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
  const policyStrings = getPolicyLiveStrings(i18n.language)
  const basePath = role === 'admin' ? '/admin' : '/officer'
  const navLabel = role === 'admin' ? t('adminNavLabel') : t('officerNavLabel')
  const workspaceLabel = role === 'admin' ? t('adminWorkspaceLabel') : t('officerWorkspaceLabel')

  const links =
    role === 'admin'
      ? [
          { id: 'overview' as const, to: '/admin', label: t('adminOverviewNav'), icon: LayoutDashboard },
          { id: 'queue' as const, to: '/admin/grievances', label: t('officerQueueNav'), icon: ListChecks },
          { id: 'reviews' as const, to: '/admin/reviews', label: t('staffReviewsNav'), icon: ClipboardCheck },
          { id: 'incidents' as const, to: '/admin/incidents', label: t('staffIncidentsNav'), icon: GitMerge },
          { id: 'alerts' as const, to: '/admin/alerts', label: t('staffAlertsNav'), icon: BellRing },
          { id: 'intelligence' as const, to: '/intelligence', label: t('staffIntelligenceNav'), icon: Activity },
          { id: 'policy' as const, to: '/admin/policy', label: policyStrings.navLabel, icon: ShieldCheck },
        ]
      : [
          { id: 'queue' as const, to: '/officer', label: t('officerQueueNav'), icon: ListChecks },
          { id: 'reviews' as const, to: '/officer/reviews', label: t('staffReviewsNav'), icon: ClipboardCheck },
          { id: 'incidents' as const, to: '/officer/incidents', label: t('staffIncidentsNav'), icon: GitMerge },
          { id: 'alerts' as const, to: '/officer/alerts', label: t('staffAlertsNav'), icon: BellRing },
          { id: 'intelligence' as const, to: '/intelligence', label: t('staffIntelligenceNav'), icon: Activity },
        ]

  return (
    <div className="officer-shell">
      <aside className="officer-rail" aria-label={navLabel}>
        <div className="officer-rail-brand">
          <AppLink to={basePath} navigate={navigate} className="brand">
            <BrandMark />
          </AppLink>
          <span className="officer-rail-role">{workspaceLabel}</span>
        </div>

        <div className="officer-dept-badge">
          <Building2 size={15} aria-hidden />
          <span>{deptName}</span>
        </div>

        <nav className="officer-rail-nav" aria-label={navLabel}>
          {links.map(link => {
            const Icon = link.icon
            return (
              <AppLink
                key={link.id}
                to={link.to}
                navigate={navigate}
                current={active === link.id}
                className="officer-nav-item"
              >
                <Icon size={17} aria-hidden />
                <span>{link.label}</span>
              </AppLink>
            )
          })}
        </nav>

        <div className="officer-rail-footer">
          <LocaleMenu />
          <button
            type="button"
            className="secondary-btn officer-signout-btn"
            onClick={() => void onSignOut()}
          >
            <LogOut size={16} aria-hidden />
            <span>{t('signOut')}</span>
          </button>
        </div>
      </aside>

      <div className="officer-main">
        <header className="officer-mobile-header">
          <AppLink to={basePath} navigate={navigate} className="brand">
            <BrandMark />
          </AppLink>
          <div className="officer-mobile-actions">
            <LocaleMenu />
            <button
              type="button"
              className="secondary-btn"
              aria-expanded={mobileMenuOpen}
              aria-label={navLabel}
              onClick={() => setMobileMenuOpen(prev => !prev)}
            >
              {mobileMenuOpen ? <X size={16} aria-hidden /> : <Menu size={16} aria-hidden />}
            </button>
            <button
              type="button"
              className="secondary-btn signout-btn"
              aria-label={t('signOut')}
              onClick={() => void onSignOut()}
            >
              <LogOut size={16} aria-hidden />
            </button>
          </div>
        </header>

        {mobileMenuOpen && (
          <nav className="officer-mobile-drawer" aria-label={navLabel} style={{ display: 'grid', gap: 6, padding: '8px 16px 12px', borderBottom: '1px solid var(--border-subtle, #e4dff0)' }}>
            {links.map(link => {
              const Icon = link.icon
              return (
                <AppLink
                  key={link.id}
                  to={link.to}
                  navigate={to => {
                    setMobileMenuOpen(false)
                    navigate(to)
                  }}
                  current={active === link.id}
                  className="officer-nav-item"
                >
                  <Icon size={16} aria-hidden />
                  <span>{link.label}</span>
                </AppLink>
              )
            })}
          </nav>
        )}

        <nav className="staff-mobile-tabs" aria-label={navLabel}>
          {links.map(link => {
            const Icon = link.icon
            return (
              <AppLink
                key={link.id}
                to={link.to}
                navigate={navigate}
                current={active === link.id}
                className="staff-mobile-tab"
              >
                <Icon size={15} aria-hidden />
                <span>{link.label}</span>
              </AppLink>
            )
          })}
        </nav>

        <div className="officer-header-bar">
          <div>
            <h1>{title}</h1>
            <p className="officer-subtitle">{subtitle}</p>
          </div>
          <span className="officer-dept-pill">{deptName}</span>
        </div>

        {children}
      </div>
    </div>
  )
}
