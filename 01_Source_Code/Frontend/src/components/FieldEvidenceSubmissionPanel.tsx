import { useRef, useState, type ChangeEvent, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Camera, Upload } from 'lucide-react'
import type { EvidencePhotoInput, FieldVerificationRecord } from '@nivaran/contracts'
import { ActionButton } from './ActionButton'
import { Field } from './Field'
import { StatePanel } from './StatePanel'
import { callApi, errorKeyForCode } from '../lib/api'
import { useAuth } from '../lib/auth'
import type { LocaleKey } from '../lib/locale'

type SelectedPhoto = {
  readonly mimeType: 'image/jpeg' | 'image/png' | 'image/webp'
  readonly dataBase64: string
  readonly filename: string
}

const ALLOWED_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp'])
const MAX_BYTES = 2 * 1024 * 1024

function readFileAsPhoto(file: File): Promise<SelectedPhoto> {
  return new Promise((resolve, reject) => {
    if (!ALLOWED_MIMES.has(file.type)) {
      reject(new Error('UNSUPPORTED_TYPE'))
      return
    }
    if (file.size > MAX_BYTES || file.size < 16) {
      reject(new Error('SIZE_LIMIT'))
      return
    }
    const reader = new FileReader()
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : ''
      const base64 = result.includes(',') ? result.split(',')[1]! : result
      resolve({
        mimeType: file.type as SelectedPhoto['mimeType'],
        dataBase64: base64,
        filename: file.name.slice(0, 160),
      })
    }
    reader.onerror = () => reject(new Error('READ_FAILED'))
    reader.readAsDataURL(file)
  })
}

export function FieldEvidenceSubmissionPanel({
  grievanceId,
  grievanceVersion,
  defaultLocality,
  onSubmitted,
}: {
  grievanceId: string
  grievanceVersion: number
  defaultLocality: string | null
  onSubmitted: (record: FieldVerificationRecord) => void
}) {
  const { t } = useTranslation()
  const { accessToken } = useAuth()
  const [officerNote, setOfficerNote] = useState('')
  const [localityHint, setLocalityHint] = useState(defaultLocality ?? '')
  const [observedAt, setObservedAt] = useState('')
  const [beforePhoto, setBeforePhoto] = useState<SelectedPhoto | null>(null)
  const [afterPhoto, setAfterPhoto] = useState<SelectedPhoto | null>(null)
  const [beforeCapturedAt, setBeforeCapturedAt] = useState('')
  const [afterCapturedAt, setAfterCapturedAt] = useState('')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<{
    tone: 'info' | 'error'
    key: LocaleKey
    requestId?: string | undefined
  } | null>(null)
  const retryKeyRef = useRef<string | null>(null)

  async function handleFileChange(role: 'BEFORE' | 'AFTER', e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) {
      if (role === 'BEFORE') setBeforePhoto(null)
      else setAfterPhoto(null)
      return
    }
    try {
      const parsed = await readFileAsPhoto(file)
      if (role === 'BEFORE') setBeforePhoto(parsed)
      else setAfterPhoto(parsed)
      setNotice(null)
    } catch {
      setNotice({ tone: 'error', key: errorKeyForCode('VALIDATION') })
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    if (!accessToken || busy) return
    const trimmedNote = officerNote.trim()
    if (!trimmedNote) {
      setNotice({ tone: 'error', key: 'fieldEvidenceNoteRequired' })
      return
    }
    const photos: EvidencePhotoInput[] = []
    if (beforePhoto) {
      photos.push({
        role: 'BEFORE',
        mimeType: beforePhoto.mimeType,
        dataBase64: beforePhoto.dataBase64,
        filename: beforePhoto.filename,
        ...(beforeCapturedAt ? { capturedAt: new Date(beforeCapturedAt).toISOString() } : {}),
        ...(localityHint.trim() ? { localityHint: localityHint.trim() } : {}),
      })
    }
    if (afterPhoto) {
      photos.push({
        role: 'AFTER',
        mimeType: afterPhoto.mimeType,
        dataBase64: afterPhoto.dataBase64,
        filename: afterPhoto.filename,
        ...(afterCapturedAt ? { capturedAt: new Date(afterCapturedAt).toISOString() } : {}),
        ...(localityHint.trim() ? { localityHint: localityHint.trim() } : {}),
      })
    }

    if (!retryKeyRef.current) retryKeyRef.current = crypto.randomUUID()
    setBusy(true)
    setNotice(null)

    const res = await callApi({
      route: 'submitFieldEvidence',
      params: { id: grievanceId },
      token: accessToken,
      input: {
        officerNote: trimmedNote,
        ...(observedAt ? { observedAt: new Date(observedAt).toISOString() } : {}),
        ...(localityHint.trim() ? { localityHint: localityHint.trim() } : {}),
        photos,
        expectedVersion: grievanceVersion,
        idempotencyKey: retryKeyRef.current,
      },
    })
    setBusy(false)

    if (!res.ok) {
      setNotice({ tone: 'error', key: errorKeyForCode(res.code), requestId: res.requestId })
      return
    }
    retryKeyRef.current = null
    setOfficerNote('')
    setBeforePhoto(null)
    setAfterPhoto(null)
    setNotice({ tone: 'info', key: 'fieldEvidenceSubmitted' })
    onSubmitted(res.data.data)
  }

  return (
    <form onSubmit={handleSubmit} className="detail-card" aria-labelledby="field-submit-heading">
      <div className="detail-card-head">
        <div>
          <h3 id="field-submit-heading">
            <Camera size={16} aria-hidden="true" style={{ marginRight: 6, verticalAlign: 'text-bottom' }} />
            {t('fieldEvidenceSubmitHeading')}
          </h3>
          <p className="field-hint">{t('fieldEvidenceSubtitle')}</p>
        </div>
      </div>

      <div style={{ display: 'grid', gap: 12 }}>
        <Field htmlFor="field-officer-note" label={t('fieldEvidenceOfficerNote')}>
          <textarea
            id="field-officer-note"
            rows={2}
            value={officerNote}
            onChange={e => setOfficerNote(e.target.value)}
            maxLength={1000}
          />
        </Field>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>
          <Field htmlFor="field-locality-hint" label={t('fieldEvidenceLocalityHint')}>
            <input
              id="field-locality-hint"
              type="text"
              value={localityHint}
              onChange={e => setLocalityHint(e.target.value)}
              maxLength={240}
            />
          </Field>
          <Field htmlFor="field-observed-at" label={t('fieldEvidenceObservedAt')}>
            <input
              id="field-observed-at"
              type="datetime-local"
              value={observedAt}
              onChange={e => setObservedAt(e.target.value)}
            />
          </Field>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 12 }}>
          <div>
            <Field htmlFor="field-before-photo" label={t('fieldEvidenceBeforePhoto')}>
              <input
                id="field-before-photo"
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={e => void handleFileChange('BEFORE', e)}
              />
            </Field>
            <Field htmlFor="field-before-time" label={t('fieldEvidenceBeforeTime')}>
              <input
                id="field-before-time"
                type="datetime-local"
                value={beforeCapturedAt}
                onChange={e => setBeforeCapturedAt(e.target.value)}
              />
            </Field>
          </div>
          <div>
            <Field htmlFor="field-after-photo" label={t('fieldEvidenceAfterPhoto')}>
              <input
                id="field-after-photo"
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={e => void handleFileChange('AFTER', e)}
              />
            </Field>
            <Field htmlFor="field-after-time" label={t('fieldEvidenceAfterTime')}>
              <input
                id="field-after-time"
                type="datetime-local"
                value={afterCapturedAt}
                onChange={e => setAfterCapturedAt(e.target.value)}
              />
            </Field>
          </div>
        </div>

        {notice && (
          <StatePanel
            tone={notice.tone === 'error' ? 'error' : 'info'}
            message={t(notice.key)}
            requestId={notice.requestId}
            referenceLabel={t('reference')}
          />
        )}

        <div>
          <ActionButton type="submit" disabled={busy}>
            <Upload size={14} aria-hidden="true" />
            {busy ? t('fieldEvidenceSubmitting') : t('fieldEvidenceSubmitBtn')}
          </ActionButton>
        </div>
      </div>
    </form>
  )
}
