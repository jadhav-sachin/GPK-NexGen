import { useEffect, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import {
  BadgeCheck,
  Bell,
  Building2,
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
  const [fieldErrors, setFieldErrors] = useState<{ fullName?: string | undefined; phone?: string | undefined }>({})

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
    setFieldErrors({})
    setEditing(true)
  }

  function cancelEditing() {
    setFullName(profileDetails?.displayName ?? '')
    setPhone(profileDetails?.phone ?? '')
    setLocality(profileDetails?.locality ?? '')
    setCity(profileDetails?.city ?? '')
    setProfileNotice(null)
    setFieldErrors({})
    setEditing(false)
  }

  async function handleSaveProfile(e: FormEvent) {
    e.preventDefault()
    if (!accessToken || savingProfile) return
    const trimmedName = fullName.trim()
    const trimmedPhone = phone.trim()
    const trimmedLocality = locality.trim()
    const trimmedCity = city.trim()

    const nextErrors: { fullName?: string | undefined; phone?: string | undefined } = {}
    if (!trimmedName) {
      nextErrors.fullName = t('profileNameRequired')
    }
    if (trimmedPhone && !/^[+\d\s()-]{7,20}$/.test(trimmedPhone)) {
      nextErrors.phone = t('profilePhoneInvalid')
    }
    if (nextErrors.fullName || nextErrors.phone) {
      setFieldErrors(nextErrors)
      setProfileNotice({ tone: 'error', message: nextErrors.fullName ?? nextErrors.phone ?? t('errValidation') })
      return
    }
    setFieldErrors({})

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
  const filledFields = [
    profileDetails?.displayName?.trim(),
    profileDetails?.phone?.trim(),
    profileDetails?.locality?.trim(),
    profileDetails?.city?.trim(),
  ].filter(Boolean).length
  const totalFields = 4
  const completionPct = Math.round((filledFields / totalFields) * 100)

  return (
    <div className="citizen-view cz-profile-page">
      <div className="view-header cz-profile-page-head">
        <div>
          <h1>{t('profileTitle')}</h1>
          <p className="demo-banner">{t('profileSubtitle')}</p>
        </div>
      </div>

      {loading && <LoadingState label={t('pending')} rows={3} />}
      {!loading && loadError && <StatePanel tone="error" message={loadError} />}

      {!loading && (
        <div className="cz-profile-stack">
          {/* Compact Profile Identity Header */}
          <section className="cz-card cz-profile-header-card" aria-labelledby="profile-overview-name">
            <div className="cz-profile-identity">
              <span className="cz-profile-avatar-lg" aria-hidden="true">
                {initials ?? <User size={24} />}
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
                {profileDetails && (
                  <div className="cz-profile-completion">
                    <div className="cz-profile-completion-bar" role="progressbar" aria-valuenow={completionPct} aria-valuemin={0} aria-valuemax={100} aria-label="Profile completion">
                      <span style={{ width: `${completionPct}%` }} />
                    </div>
                    <span className="cz-profile-completion-text tabular">
                      {completionPct === 100 ? '100% complete' : `${completionPct}% complete (${filledFields}/${totalFields})`}
                    </span>
                  </div>
                )}
              </div>
            </div>
            {!editing && (
              <div className="cz-profile-header-action">
                <ActionButton type="button" variant="secondary" onClick={startEditing}>
                  <Pencil size={15} aria-hidden />
                  <span>{t('profileEditBtn')}</span>
                </ActionButton>
              </div>
            )}
          </section>

          {/* Balanced 59 / 41 Responsive Two-Column Dashboard */}
          <div className="cz-profile-grid">
            {/* LEFT: Personal Information */}
            <section className="cz-card cz-profile-info-card" aria-labelledby="personal-info-heading">
              <div className="cz-card-head">
                <h2 id="personal-info-heading">{t('profilePersonalInfo')}</h2>
              </div>

              {profileNotice && (
                <StatePanel tone={profileNotice.tone} message={profileNotice.message} />
              )}

              {editing ? (
                <form className="cz-profile-form" onSubmit={e => void handleSaveProfile(e)} noValidate>
                  <div className="cz-profile-form-grid">
                    <Field htmlFor="profile-fullname" label={`${t('profileFullNameLabel')} *`}>
                      <input
                        id="profile-fullname"
                        type="text"
                        maxLength={120}
                        required
                        aria-invalid={Boolean(fieldErrors.fullName)}
                        value={fullName}
                        onChange={e => {
                          setFullName(e.target.value)
                          if (fieldErrors.fullName) setFieldErrors(prev => ({ ...prev, fullName: undefined }))
                        }}
                      />
                      {fieldErrors.fullName && <span className="field-error">{fieldErrors.fullName}</span>}
                    </Field>

                    <Field htmlFor="profile-phone" label={t('profilePhoneLabel')}>
                      <input
                        id="profile-phone"
                        type="tel"
                        maxLength={32}
                        aria-invalid={Boolean(fieldErrors.phone)}
                        placeholder={t('profilePhonePlaceholder')}
                        value={phone}
                        onChange={e => {
                          setPhone(e.target.value)
                          if (fieldErrors.phone) setFieldErrors(prev => ({ ...prev, phone: undefined }))
                        }}
                      />
                      {fieldErrors.phone && <span className="field-error">{fieldErrors.phone}</span>}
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

                    <div className="cz-profile-span-2">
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
                    </div>
                  </div>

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
                <div className="cz-info-sections">
                  <div className="cz-info-grid">
                    <div className="cz-info-item">
                      <span className="cz-info-label">
                        <User size={14} aria-hidden />
                        <span>{t('profileFullNameLabel')}</span>
                      </span>
                      <span className="cz-info-value">{profileDetails?.displayName || t('profileNotProvided')}</span>
                    </div>

                    <div className="cz-info-item">
                      <span className="cz-info-label">
                        <Mail size={14} aria-hidden />
                        <span>{t('emailLabel')}</span>
                      </span>
                      <span className="cz-info-value cz-wrap-anywhere">{emailDisplay}</span>
                    </div>

                    <div className="cz-info-item">
                      <span className="cz-info-label">
                        <Phone size={14} aria-hidden />
                        <span>{t('profilePhoneLabel')}</span>
                      </span>
                      <span className={`cz-info-value tabular${profileDetails?.phone ? '' : ' is-empty'}`}>
                        {profileDetails?.phone || t('profileNotProvided')}
                      </span>
                    </div>

                    <div className="cz-info-item">
                      <span className="cz-info-label">
                        <Building2 size={14} aria-hidden />
                        <span>{t('profileCityLabel')}</span>
                      </span>
                      <span className={`cz-info-value${profileDetails?.city ? '' : ' is-empty'}`}>
                        {profileDetails?.city || t('profileNotProvided')}
                      </span>
                    </div>

                    <div className="cz-info-item cz-info-span-2">
                      <span className="cz-info-label">
                        <MapPin size={14} aria-hidden />
                        <span>{t('profileLocalityLabel')}</span>
                      </span>
                      <span className={`cz-info-value cz-wrap-anywhere${profileDetails?.locality ? '' : ' is-empty'}`}>
                        {profileDetails?.locality || t('profileNotProvided')}
                      </span>
                    </div>
                  </div>
                </div>
              )}
            </section>

            {/* RIGHT: Organized Preferences & Security Cards */}
            <aside className="cz-profile-aside">
              {/* Combined Preferences Card (Language + Notifications) */}
              <section className="cz-card cz-settings-card" aria-labelledby="profile-prefs-heading">
                <div className="cz-card-head">
                  <h2 id="profile-prefs-heading" className="cz-card-title-icon">
                    <Globe size={16} aria-hidden />
                    <span>{t('profilePreferencesTitle')}</span>
                  </h2>
                </div>

                <div className="cz-settings-group">
                  <Field htmlFor="profile-language-select" label={t('accountLanguageLabel')}>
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
                </div>

                <div className="cz-settings-divider" />

                <div className="cz-settings-group cz-notif-pref-item">
                  <div className="cz-notif-pref-copy">
                    <span className="cz-notif-pref-label">
                      <Bell size={14} aria-hidden />
                      <strong>{t('profileNotifMandatoryTitle')}</strong>
                    </span>
                    <p>{t('profileNotifMandatoryBody')}</p>
                  </div>
                  <span className="cz-verified-badge cz-shrink-0">
                    <ShieldCheck size={13} aria-hidden />
                    <span>{t('profileNotifActive')}</span>
                  </span>
                </div>
              </section>

              {/* Combined Account Security & Session Card */}
              <section className="cz-card cz-settings-card" aria-labelledby="profile-security-heading">
                <div className="cz-card-head">
                  <h2 id="profile-security-heading" className="cz-card-title-icon">
                    <KeyRound size={16} aria-hidden />
                    <span>{t('profileSecurityTitle')}</span>
                  </h2>
                </div>

                {passwordNotice && !passwordModalOpen && (
                  <StatePanel tone={passwordNotice.tone} message={passwordNotice.message} />
                )}

                <div className="cz-security-row">
                  <ActionButton type="button" variant="secondary" onClick={() => setPasswordModalOpen(true)}>
                    <KeyRound size={15} aria-hidden />
                    <span>{t('profileUpdatePasswordBtn')}</span>
                  </ActionButton>
                  <AppLink to="/forgot-password" navigate={navigate} className="cz-link-inline">
                    {t('forgotLink')}
                  </AppLink>
                </div>

                <div className="cz-settings-divider" />

                <div className="cz-session-row">
                  <div className="cz-session-copy">
                    <strong>{t('profileSessionTitle')}</strong>
                    <p>{t('profileSessionNote')}</p>
                  </div>
                  <button
                    type="button"
                    className="btn-danger-ghost cz-signout-btn"
                    disabled={signingOut}
                    onClick={() => void handleSignOutClick()}
                  >
                    <LogOut size={15} aria-hidden />
                    <span>{t('signOut')}</span>
                  </button>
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
          className="cz-modal-backdrop"
          onClick={closePasswordModal}
        >
          <div
            className="cz-card cz-modal-card"
            onClick={e => e.stopPropagation()}
          >
            <div className="cz-modal-head">
              <h2 id="profile-pw-modal-title">{t('profileUpdatePasswordBtn')}</h2>
              <button
                type="button"
                className="secondary-btn cz-modal-close"
                aria-label="Close"
                onClick={closePasswordModal}
              >
                <X size={18} aria-hidden />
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
