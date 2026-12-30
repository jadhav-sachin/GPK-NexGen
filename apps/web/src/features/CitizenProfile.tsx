import { useEffect, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import {
  BadgeCheck,
  Bell,
  Calendar,
  Check,
  Eye,
  EyeOff,
  Globe,
  KeyRound,
  LogOut,
  Mail,
  MapPin,
  Pencil,
  Phone,
  ShieldCheck,
  User,
  X,
} from 'lucide-react'
import { language, routes, type Language } from '@nivaran/contracts'
import { ActionButton } from '../components/ActionButton'
import { Field } from '../components/Field'
import { LoadingState } from '../components/LoadingState'
import { StatePanel } from '../components/StatePanel'
import { callApi, errorKeyForCode } from '../lib/api'
import { extractInitials, useAuth } from '../lib/auth'
import { AppLink } from '../lib/router'
import { formatIstDate } from './citizen-format'

const LABELS: Record<Language, string> = {
  en: 'English',
  hi: 'हिन्दी',
  mr: 'मराठी',
}

export function CitizenProfileView({
  navigate,
  onSignOut,
}: {
  navigate: (to: string, replace?: boolean) => void
  onSignOut: () => Promise<void>
}) {
  const { t, i18n } = useTranslation()
  const { accessToken, profileDetails, setProfileDetails, clearAuth } = useAuth()

  const [loading, setLoading] = useState(!profileDetails)
  const [loadError, setLoadError] = useState<string | null>(null)

  const [editing, setEditing] = useState(false)
  const [fullName, setFullName] = useState(profileDetails?.displayName ?? '')
  const [phone, setPhone] = useState(profileDetails?.phone ?? '')
  const [locality, setLocality] = useState(profileDetails?.locality ?? '')
  const [city, setCity] = useState(profileDetails?.city ?? '')
  const [savingProfile, setSavingProfile] = useState(false)
  const [profileNotice, setProfileNotice] = useState<{ tone: 'info' | 'error'; message: string } | null>(null)

  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [showCurrentPw, setShowCurrentPw] = useState(false)
  const [showNewPw, setShowNewPw] = useState(false)
  const [showConfirmPw, setShowConfirmPw] = useState(false)
  const [savingPassword, setSavingPassword] = useState(false)
  const [passwordModalOpen, setPasswordModalOpen] = useState(false)
  const [passwordNotice, setPasswordNotice] = useState<{ tone: 'info' | 'error'; message: string } | null>(null)
  const [signingOut, setSigningOut] = useState(false)

  function closePasswordModal() {
    setPasswordModalOpen(false)
    setCurrentPassword('')
    setNewPassword('')
    setConfirmPassword('')
    setShowCurrentPw(false)
    setShowNewPw(false)
    setShowConfirmPw(false)
    setPasswordNotice(null)
  }

  useEffect(() => {
    if (!passwordModalOpen) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closePasswordModal()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [passwordModalOpen])

  const currentLang = language.safeParse(i18n.language).success
    ? (i18n.language as Language)
    : 'en'

  useEffect(() => {
    if (!accessToken) return
    const controller = new AbortController()
    if (!profileDetails) setLoading(true)
    void callApi({ route: 'authProfile', token: accessToken, signal: controller.signal }).then(res => {
      if (controller.signal.aborted) return
      setLoading(false)
      if (!res.ok) {
        if (res.code === 'UNAUTHENTICATED') {
          clearAuth(true)
          navigate('/sign-in', true)
          return
        }
        setLoadError(t(errorKeyForCode(res.code)))
        return
      }
      setLoadError(null)
      setProfileDetails(res.data.data)
      if (!editing) {
        setFullName(res.data.data.displayName ?? '')
        setPhone(res.data.data.phone ?? '')
        setLocality(res.data.data.locality ?? '')
        setCity(res.data.data.city ?? '')
      }
    })
    return () => controller.abort()
  }, [accessToken]) // eslint-disable-line react-hooks/exhaustive-deps

  function startEditing() {
    setFullName(profileDetails?.displayName ?? '')
    setPhone(profileDetails?.phone ?? '')
    setLocality(profileDetails?.locality ?? '')
    setCity(profileDetails?.city ?? '')
    setProfileNotice(null)
    setEditing(true)
  }

  function cancelEditing() {
    setFullName(profileDetails?.displayName ?? '')
    setPhone(profileDetails?.phone ?? '')
    setLocality(profileDetails?.locality ?? '')
    setCity(profileDetails?.city ?? '')
    setProfileNotice(null)
    setEditing(false)
  }

  async function handleSaveProfile(e: FormEvent) {
    e.preventDefault()
    if (!accessToken || savingProfile) return
    const trimmedName = fullName.trim()
    const trimmedPhone = phone.trim()
    const trimmedLocality = locality.trim()
    const trimmedCity = city.trim()

    if (!trimmedName) {
      setProfileNotice({ tone: 'error', message: t('profileNameRequired') })
      return
    }
    if (trimmedPhone && !/^[+\d\s()-]{7,20}$/.test(trimmedPhone)) {
      setProfileNotice({ tone: 'error', message: t('profilePhoneInvalid') })
      return
    }

    const parsed = routes.updateProfile.input.safeParse({
      displayName: trimmedName,
      phone: trimmedPhone || null,
      locality: trimmedLocality || null,
      city: trimmedCity || null,
    })
    if (!parsed.success) {
      setProfileNotice({ tone: 'error', message: t('errValidation') })
      return
    }

    setSavingProfile(true)
    setProfileNotice(null)
    const res = await callApi({
      route: 'updateProfile',
      token: accessToken,
      input: parsed.data,
    })
    setSavingProfile(false)

    if (!res.ok) {
      if (res.code === 'UNAUTHENTICATED') {
        clearAuth(true)
        navigate('/sign-in', true)
        return
      }
      setProfileNotice({ tone: 'error', message: t(errorKeyForCode(res.code)) })
      return
    }

    setProfileDetails(res.data.data)
    setEditing(false)
    setProfileNotice({ tone: 'info', message: t('profileSavedSuccess') })
  }

  async function handleLanguageChange(next: Language) {
    try {
      localStorage.setItem('nivaran.locale', next)
    } catch {
      // Ignore storage failures
    }
    void i18n.changeLanguage(next)
    if (accessToken) {
      const res = await callApi({
        route: 'updateProfile',
        token: accessToken,
        input: { preferredLanguage: next },
      })
      if (res.ok) {
        setProfileDetails(res.data.data)
      }
    }
  }

  async function handlePasswordSubmit(e: FormEvent) {
    e.preventDefault()
    if (!accessToken || savingPassword) return
    if (!currentPassword) {
      setPasswordNotice({ tone: 'error', message: t('profileCurrentPasswordRequired') })
      return
    }
    if (newPassword.length < 8) {
      setPasswordNotice({ tone: 'error', message: t('passwordHint') })
      return
    }
    if (newPassword !== confirmPassword) {
      setPasswordNotice({ tone: 'error', message: t('passwordMismatch') })
      return
    }
    if (newPassword === currentPassword) {
      setPasswordNotice({ tone: 'error', message: t('profilePasswordSameError') })
      return
    }

    setSavingPassword(true)
    setPasswordNotice(null)
    const res = await callApi({
      route: 'changePassword',
      token: accessToken,
      input: { currentPassword, newPassword },
    })
    setSavingPassword(false)

    if (!res.ok) {
      if (res.code === 'UNAUTHENTICATED') {
        setPasswordNotice({ tone: 'error', message: t('profileCurrentPasswordWrong') })
        return
      }
      setPasswordNotice({ tone: 'error', message: t(errorKeyForCode(res.code)) })
      return
    }

    setCurrentPassword('')
    setNewPassword('')
    setConfirmPassword('')
    setPasswordNotice({ tone: 'info', message: t('profilePasswordUpdated') })
  }

  async function handleSignOutClick() {
    if (signingOut) return
    setSigningOut(true)
    await onSignOut()
  }

  const initials = extractInitials(profileDetails)
  const displayName = profileDetails?.displayName?.trim() || t('roleCitizenLabel')
  const emailDisplay = profileDetails?.email || t('profileNotProvided')

  return (
    <div className="citizen-view">
      <div className="view-header">
        <div>
          <h1>{t('profileTitle')}</h1>
          <p className="demo-banner">{t('profileSubtitle')}</p>
        </div>
      </div>

      {loading && <LoadingState label={t('pending')} rows={3} />}
      {!loading && loadError && <StatePanel tone="error" message={loadError} />}

      {!loading && (
        <div className="cz-profile-stack">
          {/* Profile Overview Card */}
          <section className="cz-card cz-profile-overview" aria-labelledby="profile-overview-name">
            <div className="cz-profile-identity">
              <span className="cz-profile-avatar-lg" aria-hidden="true">
                {initials ?? <User size={26} />}
              </span>
              <div className="cz-profile-identity-text">
                <div className="cz-profile-name-row">
                  <h2 id="profile-overview-name">{displayName}</h2>
                  <span className="cz-role-badge">{t('roleCitizenLabel')}</span>
                  {profileDetails?.emailVerified && (
                    <span className="cz-verified-badge">
                      <BadgeCheck size={14} aria-hidden />
                      <span>{t('profileEmailVerified')}</span>
                    </span>
                  )}
                </div>
                <div className="cz-profile-meta-row">
                  <span className="cz-case-meta-item">
                    <Mail size={14} aria-hidden />
                    <span>{emailDisplay}</span>
                  </span>
                  {profileDetails?.createdAt && (
                    <span className="cz-case-meta-item tabular">
                      <Calendar size={14} aria-hidden />
                      <span>{t('profileMemberSince', { date: formatIstDate(profileDetails.createdAt, i18n.language) })}</span>
                    </span>
                  )}
                </div>
              </div>
            </div>
          </section>

          {/* 60 / 40 Responsive Two-Column Layout */}
          <div className="cz-profile-grid">
            {/* LEFT: Personal Information (60%) */}
            <section className="cz-card" aria-labelledby="personal-info-heading">
              <div className="cz-card-head">
                <h2 id="personal-info-heading">{t('profilePersonalInfo')}</h2>
                {!editing && (
                  <ActionButton type="button" variant="secondary" onClick={startEditing}>
                    <Pencil size={15} aria-hidden />
                    <span>{t('profileEditBtn')}</span>
                  </ActionButton>
                )}
              </div>

              {profileNotice && (
                <StatePanel tone={profileNotice.tone} message={profileNotice.message} />
              )}

              {editing ? (
                <form className="cz-profile-form" onSubmit={e => void handleSaveProfile(e)} noValidate>
                  <Field htmlFor="profile-fullname" label={t('profileFullNameLabel')}>
                    <input
                      id="profile-fullname"
                      type="text"
                      maxLength={120}
                      required
                      value={fullName}
                      onChange={e => setFullName(e.target.value)}
                    />
                  </Field>

                  <Field htmlFor="profile-email-ro" label={t('emailLabel')} hint={t('profileEmailReadOnlyHint')}>
                    <input
                      id="profile-email-ro"
                      type="email"
                      value={profileDetails?.email ?? ''}
                      readOnly
                      disabled
                    />
                  </Field>

                  <Field htmlFor="profile-phone" label={t('profilePhoneLabel')}>
                    <input
                      id="profile-phone"
                      type="tel"
                      maxLength={32}
                      placeholder={t('profilePhonePlaceholder')}
                      value={phone}
                      onChange={e => setPhone(e.target.value)}
                    />
                  </Field>

                  <Field htmlFor="profile-locality" label={t('profileLocalityLabel')}>
                    <input
                      id="profile-locality"
                      type="text"
                      maxLength={200}
                      placeholder={t('profileLocalityPlaceholder')}
                      value={locality}
                      onChange={e => setLocality(e.target.value)}
                    />
                  </Field>

                  <Field htmlFor="profile-city" label={t('profileCityLabel')}>
                    <input
                      id="profile-city"
                      type="text"
                      maxLength={120}
                      placeholder={t('profileCityPlaceholder')}
                      value={city}
                      onChange={e => setCity(e.target.value)}
                    />
                  </Field>

                  <div className="cz-profile-form-actions">
                    <ActionButton type="submit" disabled={savingProfile}>
                      <Check size={15} aria-hidden />
                      <span>{savingProfile ? t('savingDraft') : t('profileSaveChanges')}</span>
                    </ActionButton>
                    <ActionButton type="button" variant="secondary" disabled={savingProfile} onClick={cancelEditing}>
                      <X size={15} aria-hidden />
                      <span>{t('voiceCancel')}</span>
                    </ActionButton>
                  </div>
                </form>
              ) : (
                <dl className="cz-profile-dl">
                  <div className="cz-profile-dl-row">
                    <dt>
                      <User size={15} aria-hidden />
                      <span>{t('profileFullNameLabel')}</span>
                    </dt>
                    <dd>{profileDetails?.displayName || t('profileNotProvided')}</dd>
                  </div>
                  <div className="cz-profile-dl-row">
                    <dt>
                      <Mail size={15} aria-hidden />
                      <span>{t('emailLabel')}</span>
                    </dt>
                    <dd>{emailDisplay}</dd>
                  </div>
                  <div className="cz-profile-dl-row">
                    <dt>
                      <Phone size={15} aria-hidden />
                      <span>{t('profilePhoneLabel')}</span>
                    </dt>
                    <dd className="tabular">{profileDetails?.phone || t('profileNotProvided')}</dd>
                  </div>
                  <div className="cz-profile-dl-row">
                    <dt>
                      <MapPin size={15} aria-hidden />
                      <span>{t('profileLocalityLabel')}</span>
                    </dt>
                    <dd>{profileDetails?.locality || t('profileNotProvided')}</dd>
                  </div>
                  <div className="cz-profile-dl-row">
                    <dt>
                      <MapPin size={15} aria-hidden />
                      <span>{t('profileCityLabel')}</span>
                    </dt>
                    <dd>{profileDetails?.city || t('profileNotProvided')}</dd>
                  </div>
                </dl>
              )}
            </section>

            {/* RIGHT: Account Settings (40%) */}
            <aside className="cz-profile-aside">
              {/* A. Preferences */}
              <section className="cz-card" aria-labelledby="profile-prefs-heading">
                <div className="cz-card-head">
                  <h2 id="profile-prefs-heading" style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                    <Globe size={16} aria-hidden />
                    <span>{t('profilePreferencesTitle')}</span>
                  </h2>
                </div>
                <Field htmlFor="profile-language-select" label={t('accountLanguageLabel')} hint={t('accountLanguageHint')}>
                  <select
                    id="profile-language-select"
                    value={currentLang}
                    onChange={e => {
                      const parsed = language.safeParse(e.target.value)
                      if (parsed.success) void handleLanguageChange(parsed.data)
                    }}
                  >
                    {language.options.map(code => (
                      <option key={code} value={code} lang={code}>
                        {LABELS[code]}
                      </option>
                    ))}
                  </select>
                </Field>
              </section>

              {/* B. Account Security */}
              <section className="cz-card" aria-labelledby="profile-security-heading">
                <div className="cz-card-head">
                  <h2 id="profile-security-heading" style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                    <KeyRound size={16} aria-hidden />
                    <span>{t('profileSecurityTitle')}</span>
                  </h2>
                </div>

                {passwordNotice && !passwordModalOpen && (
                  <StatePanel tone={passwordNotice.tone} message={passwordNotice.message} />
                )}

                <div className="cz-profile-pw-actions" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 }}>
                  <ActionButton type="button" variant="secondary" onClick={() => setPasswordModalOpen(true)}>
                    {t('profileUpdatePasswordBtn')}
                  </ActionButton>
                  <AppLink to="/forgot-password" navigate={navigate} className="cz-link-inline">
                    {t('forgotLink')}
                  </AppLink>
                </div>
              </section>

              {/* C. Notification Preferences */}
              <section className="cz-card" aria-labelledby="profile-notif-prefs-heading">
                <div className="cz-card-head">
                  <h2 id="profile-notif-prefs-heading" style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                    <Bell size={16} aria-hidden />
                    <span>{t('profileNotifPrefsTitle')}</span>
                  </h2>
                </div>
                <div className="cz-notif-pref-item">
                  <div>
                    <strong>{t('profileNotifMandatoryTitle')}</strong>
                    <p>{t('profileNotifMandatoryBody')}</p>
                  </div>
                  <span className="cz-verified-badge">
                    <ShieldCheck size={14} aria-hidden />
                    <span>{t('profileNotifActive')}</span>
                  </span>
                </div>
              </section>

              {/* D. Session Management */}
              <section className="cz-card" aria-labelledby="profile-session-heading">
                <div className="cz-card-head">
                  <h2 id="profile-session-heading">{t('profileSessionTitle')}</h2>
                </div>
                <p className="detail-sim-note" style={{ margin: 0 }}>{t('profileSessionNote')}</p>
                <div>
                  <ActionButton
                    type="button"
                    variant="secondary"
                    disabled={signingOut}
                    onClick={() => void handleSignOutClick()}
                  >
                    <LogOut size={15} aria-hidden />
                    <span>{t('signOut')}</span>
                  </ActionButton>
                </div>
              </section>
            </aside>
          </div>
        </div>
      )}

      {passwordModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="profile-pw-modal-title"
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 60,
            background: 'rgba(23, 32, 51, 0.45)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 16,
          }}
          onClick={closePasswordModal}
        >
          <div
            className="cz-card"
            style={{ width: '100%', maxWidth: 440, padding: 24, display: 'grid', gap: 16 }}
            onClick={e => e.stopPropagation()}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
              <h2 id="profile-pw-modal-title" style={{ margin: 0, fontSize: '1.1rem', fontWeight: 700 }}>
                {t('profileUpdatePasswordBtn')}
              </h2>
              <button
                type="button"
                className="secondary-btn"
                aria-label="Close"
                onClick={closePasswordModal}
                style={{ padding: 6 }}
              >
                <X size={16} aria-hidden />
              </button>
            </div>

            {passwordNotice && <StatePanel tone={passwordNotice.tone} message={passwordNotice.message} />}

            <form className="cz-profile-form" onSubmit={e => void handlePasswordSubmit(e)} noValidate>
              <div className="field">
                <label htmlFor="profile-current-pw">{t('profileCurrentPasswordLabel')}</label>
                <div className="password-wrap">
                  <input
                    id="profile-current-pw"
                    type={showCurrentPw ? 'text' : 'password'}
                    autoComplete="current-password"
                    autoFocus
                    value={currentPassword}
                    onChange={e => setCurrentPassword(e.target.value)}
                  />
                  <button
                    type="button"
                    className="password-toggle"
                    aria-label={showCurrentPw ? t('hidePassword') : t('showPassword')}
                    onClick={() => setShowCurrentPw(v => !v)}
                  >
                    {showCurrentPw ? <EyeOff size={16} aria-hidden /> : <Eye size={16} aria-hidden />}
                  </button>
                </div>
              </div>

              <div className="field">
                <label htmlFor="profile-new-pw">{t('newPasswordLabel')}</label>
                <div className="password-wrap">
                  <input
                    id="profile-new-pw"
                    type={showNewPw ? 'text' : 'password'}
                    autoComplete="new-password"
                    minLength={8}
                    value={newPassword}
                    onChange={e => setNewPassword(e.target.value)}
                  />
                  <button
                    type="button"
                    className="password-toggle"
                    aria-label={showNewPw ? t('hidePassword') : t('showPassword')}
                    onClick={() => setShowNewPw(v => !v)}
                  >
                    {showNewPw ? <EyeOff size={16} aria-hidden /> : <Eye size={16} aria-hidden />}
                  </button>
                </div>
                <span className="field-hint">{t('passwordHint')}</span>
              </div>

              <div className="field">
                <label htmlFor="profile-confirm-pw">{t('confirmPasswordLabel')}</label>
                <div className="password-wrap">
                  <input
                    id="profile-confirm-pw"
                    type={showConfirmPw ? 'text' : 'password'}
                    autoComplete="new-password"
                    minLength={8}
                    value={confirmPassword}
                    onChange={e => setConfirmPassword(e.target.value)}
                  />
                  <button
                    type="button"
                    className="password-toggle"
                    aria-label={showConfirmPw ? t('hidePassword') : t('showPassword')}
                    onClick={() => setShowConfirmPw(v => !v)}
                  >
                    {showConfirmPw ? <EyeOff size={16} aria-hidden /> : <Eye size={16} aria-hidden />}
                  </button>
                </div>
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
                <ActionButton type="button" variant="secondary" onClick={closePasswordModal}>
                  Cancel
                </ActionButton>
                <ActionButton type="submit" disabled={savingPassword}>
                  {savingPassword ? t('updatingPassword') : t('profileUpdatePasswordBtn')}
                </ActionButton>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  )
}
