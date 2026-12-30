import { useEffect, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { BadgeCheck, LogOut, Mail, ShieldCheck } from 'lucide-react'
import { routes } from '@nivaran/contracts'
import { ActionButton } from '../components/ActionButton'
import { Field } from '../components/Field'
import { LoadingState } from '../components/LoadingState'
import { StatePanel } from '../components/StatePanel'
import { callApi, errorKeyForCode } from '../lib/api'
import { useAuth } from '../lib/auth'

const PHONE_RE = /^[+\d\s()-]{7,20}$/
const PIN_CODE_RE = /^\d{6}$/

type FieldErrors = Partial<Record<'displayName' | 'phone' | 'address' | 'city' | 'district' | 'state' | 'pinCode', string | undefined>>

export function CitizenCompleteProfileView({
  navigate,
  onSignOut,
}: {
  navigate: (to: string, replace?: boolean) => void
  onSignOut: () => Promise<void>
}) {
  const { t } = useTranslation()
  const { session, accessToken, profileDetails, setProfileDetails, setAuth, clearAuth } = useAuth()

  const [loading, setLoading] = useState(!profileDetails)
  const [displayName, setDisplayName] = useState(profileDetails?.displayName ?? '')
  const [phone, setPhone] = useState(profileDetails?.phone ?? '')
  const [address, setAddress] = useState(profileDetails?.address ?? profileDetails?.locality ?? '')
  const [city, setCity] = useState(profileDetails?.city ?? '')
  const [district, setDistrict] = useState(profileDetails?.district ?? '')
  const [stateName, setStateName] = useState(profileDetails?.state ?? '')
  const [pinCode, setPinCode] = useState(profileDetails?.pinCode ?? '')

  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({})
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [signingOut, setSigningOut] = useState(false)

  useEffect(() => {
    if (!accessToken) return
    const controller = new AbortController()
    void callApi({ route: 'authProfile', token: accessToken, signal: controller.signal }).then(res => {
      if (controller.signal.aborted) return
      setLoading(false)
      if (!res.ok) {
        if (res.code === 'UNAUTHENTICATED') {
          clearAuth(true)
          navigate('/sign-in', true)
        }
        return
      }
      const d = res.data.data
      setProfileDetails(d)
      setDisplayName(prev => prev || d.displayName || '')
      setPhone(prev => prev || d.phone || '')
      setAddress(prev => prev || d.address || d.locality || '')
      setCity(prev => prev || d.city || '')
      setDistrict(prev => prev || d.district || '')
      setStateName(prev => prev || d.state || '')
      setPinCode(prev => prev || d.pinCode || '')
      if (d.profileComplete === true && session?.profile.role === 'citizen') {
        setAuth(
          {
            ...session,
            profile: { ...session.profile, profileComplete: true },
          },
          accessToken,
        )
        navigate('/citizen/new', true)
      }
    })
    return () => controller.abort()
  }, [accessToken]) // eslint-disable-line react-hooks/exhaustive-deps

  function validate(): FieldErrors {
    const errors: FieldErrors = {}
    if (!displayName.trim()) errors.displayName = t('profileNameRequired')
    const p = phone.trim()
    if (!p) errors.phone = t('cpFieldRequired')
    else if (!PHONE_RE.test(p)) errors.phone = t('profilePhoneInvalid')
    if (!address.trim()) errors.address = t('cpFieldRequired')
    if (!city.trim()) errors.city = t('cpFieldRequired')
    if (!district.trim()) errors.district = t('cpFieldRequired')
    if (!stateName.trim()) errors.state = t('cpFieldRequired')
    const pin = pinCode.trim()
    if (!pin) errors.pinCode = t('cpFieldRequired')
    else if (!PIN_CODE_RE.test(pin)) errors.pinCode = t('cpPinInvalid')
    return errors
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    if (!accessToken || saving) return
    setSubmitError(null)
    const errors = validate()
    setFieldErrors(errors)
    if (Object.keys(errors).length > 0) return

    const parsed = routes.updateProfile.input.safeParse({
      displayName: displayName.trim(),
      phone: phone.trim(),
      address: address.trim(),
      locality: address.trim(),
      city: city.trim(),
      district: district.trim(),
      state: stateName.trim(),
      pinCode: pinCode.trim(),
    })
    if (!parsed.success) {
      setSubmitError(t('errValidation'))
      return
    }

    setSaving(true)
    const res = await callApi({
      route: 'updateProfile',
      token: accessToken,
      input: parsed.data,
    })
    setSaving(false)

    if (!res.ok) {
      if (res.code === 'UNAUTHENTICATED') {
        clearAuth(true)
        navigate('/sign-in', true)
        return
      }
      setSubmitError(t(errorKeyForCode(res.code)))
      return
    }

    const updated = res.data.data
    setProfileDetails(updated)
    if (session?.profile.role === 'citizen') {
      setAuth(
        {
          ...session,
          profile: { ...session.profile, profileComplete: updated.profileComplete ?? true },
        },
        accessToken,
      )
    }
    navigate('/citizen/new', true)
  }

  async function handleSignOut() {
    if (signingOut) return
    setSigningOut(true)
    await onSignOut()
  }

  return (
    <div className="citizen-view cp-wrap">
      <section className="cz-card cp-card" aria-labelledby="complete-profile-title">
        <div className="cp-header">
          <div className="cp-icon-badge" aria-hidden="true">
            <ShieldCheck size={22} />
          </div>
          <div>
            <h1 id="complete-profile-title">{t('cpTitle')}</h1>
            <p className="cp-subtitle">{t('cpSubtitle')}</p>
          </div>
        </div>

        {loading ? (
          <LoadingState label={t('pending')} rows={3} />
        ) : (
          <form className="cp-form" onSubmit={e => void handleSubmit(e)} noValidate>
            {submitError && <StatePanel tone="error" message={submitError} />}

            <div className="cp-email-banner">
              <div className="cp-email-info">
                <Mail size={16} aria-hidden />
                <span>{profileDetails?.email ?? t('profileNotProvided')}</span>
              </div>
              {profileDetails?.emailVerified && (
                <span className="cz-verified-badge">
                  <BadgeCheck size={14} aria-hidden />
                  <span>{t('profileEmailVerified')}</span>
                </span>
              )}
            </div>

            <div className="cp-grid">
              <Field htmlFor="cp-fullname" label={`${t('profileFullNameLabel')} *`} error={fieldErrors.displayName}>
                <input
                  id="cp-fullname"
                  type="text"
                  autoComplete="name"
                  maxLength={120}
                  required
                  value={displayName}
                  onChange={e => {
                    setDisplayName(e.target.value)
                    if (fieldErrors.displayName) setFieldErrors(prev => ({ ...prev, displayName: undefined }))
                  }}
                />
              </Field>

              <Field htmlFor="cp-phone" label={`${t('profilePhoneLabel')} *`} error={fieldErrors.phone}>
                <input
                  id="cp-phone"
                  type="tel"
                  autoComplete="tel"
                  maxLength={20}
                  placeholder="+91 98765 43210"
                  required
                  value={phone}
                  onChange={e => {
                    setPhone(e.target.value)
                    if (fieldErrors.phone) setFieldErrors(prev => ({ ...prev, phone: undefined }))
                  }}
                />
              </Field>

              <div className="cp-span-2">
                <Field htmlFor="cp-address" label={`${t('cpAddressLabel')} *`} error={fieldErrors.address}>
                  <input
                    id="cp-address"
                    type="text"
                    autoComplete="street-address"
                    maxLength={300}
                    required
                    value={address}
                    onChange={e => {
                      setAddress(e.target.value)
                      if (fieldErrors.address) setFieldErrors(prev => ({ ...prev, address: undefined }))
                    }}
                  />
                </Field>
              </div>

              <Field htmlFor="cp-city" label={`${t('cpCityLabel')} *`} error={fieldErrors.city}>
                <input
                  id="cp-city"
                  type="text"
                  autoComplete="address-level2"
                  maxLength={120}
                  required
                  value={city}
                  onChange={e => {
                    setCity(e.target.value)
                    if (fieldErrors.city) setFieldErrors(prev => ({ ...prev, city: undefined }))
                  }}
                />
              </Field>

              <Field htmlFor="cp-district" label={`${t('cpDistrictLabel')} *`} error={fieldErrors.district}>
                <input
                  id="cp-district"
                  type="text"
                  maxLength={120}
                  required
                  value={district}
                  onChange={e => {
                    setDistrict(e.target.value)
                    if (fieldErrors.district) setFieldErrors(prev => ({ ...prev, district: undefined }))
                  }}
                />
              </Field>

              <Field htmlFor="cp-state" label={`${t('cpStateLabel')} *`} error={fieldErrors.state}>
                <input
                  id="cp-state"
                  type="text"
                  autoComplete="address-level1"
                  maxLength={120}
                  required
                  value={stateName}
                  onChange={e => {
                    setStateName(e.target.value)
                    if (fieldErrors.state) setFieldErrors(prev => ({ ...prev, state: undefined }))
                  }}
                />
              </Field>

              <Field htmlFor="cp-pincode" label={`${t('cpPinLabel')} *`} error={fieldErrors.pinCode}>
                <input
                  id="cp-pincode"
                  type="text"
                  inputMode="numeric"
                  autoComplete="postal-code"
                  maxLength={6}
                  placeholder="400001"
                  required
                  value={pinCode}
                  onChange={e => {
                    setPinCode(e.target.value.replace(/\D/g, '').slice(0, 6))
                    if (fieldErrors.pinCode) setFieldErrors(prev => ({ ...prev, pinCode: undefined }))
                  }}
                />
              </Field>
            </div>

            <div className="cp-actions">
              <button
                type="button"
                className="cz-btn-ghost"
                disabled={signingOut || saving}
                onClick={() => void handleSignOut()}
              >
                <LogOut size={15} aria-hidden />
                <span>{t('signOut')}</span>
              </button>

              <ActionButton type="submit" disabled={saving}>
                {saving ? t('savingBtn') : t('cpSaveContinue')}
              </ActionButton>
            </div>
          </form>
        )}
      </section>
    </div>
  )
}
