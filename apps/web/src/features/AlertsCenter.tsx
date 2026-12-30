import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowRight, BellRing, CheckCircle2 } from 'lucide-react'
import type { SlaAlert } from '@nivaran/contracts'
import { ActionButton } from '../components/ActionButton'
import { EmptyState } from '../components/EmptyState'
import { LoadingState } from '../components/LoadingState'
import { SilentCitizensPanel } from '../components/SilentCitizensPanel'
import { SimulatedClockControl } from '../components/SimulatedClockControl'
import { StaffShell } from '../components/StaffShell'
import { StatePanel } from '../components/StatePanel'
import { StatusLabel } from '../components/StatusLabel'
import { callApi, errorKeyForCode } from '../lib/api'
import { useAuth } from '../lib/auth'
import type { LocaleKey } from '../lib/locale'
import { AppLink } from '../lib/router'

function toneForAlertKind(kind: SlaAlert['kind']) {
  if (kind === 'OVERDUE') return 'danger' as const
  if (kind === 'AT_RISK') return 'warn' as const
  return 'action' as const
}

export function AlertsCenterView({
  role,
  navigate,
  onSignOut,
}: {
  role: 'officer' | 'admin'
  navigate: (to: string, replace?: boolean) => void
  onSignOut: () => Promise<void>
}) {
  const { t, i18n } = useTranslation()
  const { session, accessToken, clearAuth } = useAuth()
  const [alerts, setAlerts] = useState<SlaAlert[]>([])
  const [nextCursor, setNextCursor] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [departments, setDepartments] = useState<Map<string, string>>(() => new Map())
  const [busyId, setBusyId] = useState<string | null>(null)
  const [error, setError] = useState<{ key: LocaleKey; requestId?: string | undefined; isAppend?: boolean } | null>(null)
  const [notice, setNotice] = useState<{ tone: 'info' | 'error'; key: LocaleKey; requestId?: string | undefined } | null>(null)
  const retryKeysRef = useRef<Map<string, string>>(new Map())
  const abortRef = useRef<AbortController | null>(null)

  const basePath = role === 'admin' ? '/admin' : '/officer'
  const dateTimeFormatter = useMemo(
    () => new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium', timeStyle: 'short' }),
    [i18n.language],
  )

  useEffect(() => {
    setDepartments(new Map())
    if (!accessToken) return
    const controller = new AbortController()
    void callApi({
      route: 'departments',
      token: accessToken,
      input: { limit: 100 },
      signal: controller.signal,
    }).then(res => {
      if (controller.signal.aborted || !res.ok) return
      const map = new Map<string, string>()
      for (const d of res.data.data) map.set(d.departmentId, d.departmentName)
      setDepartments(map)
    })
    return () => controller.abort()
  }, [accessToken])

  const loadPage = useCallback(async (cursor?: string) => {
    if (!accessToken) return
    const isAppend = Boolean(cursor)
    if (!isAppend) {
      abortRef.current?.abort()
      setLoadingMore(false)
    }
    const controller = new AbortController()
    abortRef.current = controller
    if (isAppend) setLoadingMore(true)
    else setLoading(true)
    setError(null)

    const res = await callApi({
      route: 'alerts',
      token: accessToken,
      signal: controller.signal,
      input: { limit: 20, ...(cursor ? { cursor } : {}) },
    })
    if (controller.signal.aborted) return
    if (isAppend) setLoadingMore(false)
    else setLoading(false)

    if (!res.ok) {
      if (res.code === 'UNAUTHENTICATED') {
        clearAuth(true)
        navigate(`/sign-in?returnTo=${encodeURIComponent(window.location.pathname)}`, true)
        return
      }
      setError({ key: errorKeyForCode(res.code), requestId: res.requestId, isAppend })
      return
    }
    setAlerts(prev => {
      if (!isAppend) return res.data.data
      const seen = new Set(prev.map(a => a.alertId))
      return [...prev, ...res.data.data.filter(a => !seen.has(a.alertId))]
    })
    setNextCursor(res.data.meta.nextCursor)
  }, [accessToken, clearAuth, navigate])

  useEffect(() => {
    void loadPage()
    return () => abortRef.current?.abort()
  }, [loadPage])

  async function handleAcknowledge(item: SlaAlert) {
    if (!accessToken || busyId || item.acknowledgedAt !== null) return
    const cacheKey = `${item.alertId}:${item.version}`
    let idempotencyKey = retryKeysRef.current.get(cacheKey)
    if (!idempotencyKey) {
      idempotencyKey = crypto.randomUUID()
      retryKeysRef.current.set(cacheKey, idempotencyKey)
    }
    setBusyId(item.alertId)
    setNotice(null)

    const res = await callApi({
      route: 'acknowledge',
      params: { id: item.alertId },
      token: accessToken,
      input: { expectedVersion: item.version, idempotencyKey },
    })
    setBusyId(null)

    if (!res.ok) {
      if (res.code === 'UNAUTHENTICATED') {
        clearAuth(true)
        navigate(`/sign-in?returnTo=${encodeURIComponent(window.location.pathname)}`, true)
        return
      }
      if (res.code === 'CONFLICT') {
        retryKeysRef.current.delete(cacheKey)
        setNotice({ tone: 'error', key: 'actionConflictReloaded', requestId: res.requestId })
        void loadPage()
        return
      }
      setNotice({ tone: 'error', key: errorKeyForCode(res.code), requestId: res.requestId })
      return
    }
    retryKeysRef.current.delete(cacheKey)
    setAlerts(prev => prev.map(a => (a.alertId === item.alertId ? { ...a, ...res.data.data } : a)))
    setNotice({ tone: 'info', key: 'alertAcknowledgedNotice' })
  }

  const deptName =
    role === 'admin'
      ? t('allDepartments')
      : session?.profile.departmentId
        ? (departments.get(session.profile.departmentId) ?? t('departmentPending'))
        : t('officerWorkspaceLabel')

  return (
    <StaffShell
      role={role}
      active="alerts"
      deptName={deptName}
      title={t('alertsTitle')}
      subtitle={t('alertsSubtitle')}
      navigate={navigate}
      onSignOut={onSignOut}
    >
      <StatePanel tone="info" message={t('alertHeuristicNotice')} />

      <SimulatedClockControl accessToken={accessToken} onClockChanged={() => void loadPage()} />

      <SilentCitizensPanel basePath={basePath} navigate={navigate} />

      {notice && (
        <StatePanel
          tone={notice.tone}
          message={t(notice.key)}
          requestId={notice.requestId}
          referenceLabel={t('reference')}
        />
      )}

      {loading && <LoadingState label={t('loadingAlerts')} rows={3} />}

      {!loading && error && alerts.length === 0 && (
        <StatePanel
          tone="error"
          message={t(error.key)}
          requestId={error.requestId}
          referenceLabel={t('reference')}
          action={<ActionButton onClick={() => void loadPage()}>{t('retry')}</ActionButton>}
        />
      )}

      {!loading && !error && alerts.length === 0 && (
        <EmptyState
          icon={<BellRing size={24} />}
          title={t('alertsEmptyTitle')}
          description={t('alertsEmpty')}
          headingLevel="h2"
        />
      )}

      {!loading && alerts.length > 0 && (
        <div className="ops-card-list">
          {alerts.map(item => {
            const rf = item.riskFactors
            const isAck = item.acknowledgedAt !== null || item.status === 'ACKNOWLEDGED'
            const gDept = item.departmentId
              ? (departments.get(item.departmentId) ?? t('departmentPending'))
              : t('unassignedLabel')
            return (
              <article key={item.alertId} className="ops-card">
                <div className="ops-card-header">
                  <div className="ops-card-refs">
                    <span className="case-ref tabular">{item.reference ?? item.grievanceId.slice(0, 8)}</span>
                    <StatusLabel label={t(`alertKind_${item.kind}`)} tone={toneForAlertKind(item.kind)} />
                    {item.severity && (
                      <span className="detail-priority-chip">{t(`priority_${item.severity}`)}</span>
                    )}
                  </div>
                  <StatusLabel
                    label={isAck ? t('alertStatus_ACKNOWLEDGED') : t('alertStatus_OPEN')}
                    tone={isAck ? 'success' : 'warn'}
                  />
                </div>

                <div className="ops-meta-row">
                  <span>{t('departmentLabel')}: <strong>{gDept}</strong></span>
                  <time className="tabular" dateTime={item.createdAt}>
                    {dateTimeFormatter.format(new Date(item.createdAt))}
                  </time>
                  {item.escalationStatus && (
                    <span>{t(`escalationStatus_${item.escalationStatus}`)}</span>
                  )}
                </div>

                {rf && (
                  <div className="evidence-box">
                    <strong>{t(`alertRiskBasis_${rf.basis}`)}</strong>
                    <dl className="evidence-grid">
                      {item.heuristicScore !== undefined && item.heuristicScore !== null && (
                        <div>
                          <dt>{t('alertHeuristicScoreLabel')}</dt>
                          <dd className="tabular">{item.heuristicScore.toFixed(2)}</dd>
                        </div>
                      )}
                      <div>
                        <dt>{t('alertSampleSizeLabel')}</dt>
                        <dd className="tabular">{rf.historical.sampleSize}</dd>
                      </div>
                      <div>
                        <dt>{t('alertAgeLabel')}</dt>
                        <dd className="tabular">{t('incidentHoursUnit', { hours: Math.round(rf.unresolvedAgeHours) })}</dd>
                      </div>
                      <div>
                        <dt>{t('alertRemainingLabel')}</dt>
                        <dd className="tabular">
                          {rf.remainingHours !== null
                            ? t('incidentHoursUnit', { hours: Math.round(rf.remainingHours) })
                            : t('notAvailableShort')}
                        </dd>
                      </div>
                      <div>
                        <dt>{t('alertRecurringCountLabel')}</dt>
                        <dd className="tabular">{rf.distinctRecurringIncidents}</dd>
                      </div>
                    </dl>
                    {rf.historical.insufficientData && (
                      <p className="detail-sim-note">{t('alertInsufficientData')}</p>
                    )}
                    {rf.policyChanged && (
                      <p className="detail-sim-note">{t('alertPolicyChangedNote')}</p>
                    )}
                    <p className="detail-sim-note">{rf.explanation}</p>
                  </div>
                )}

                <div className="ops-actions-row">
                  {!isAck && (
                    <ActionButton
                      disabled={busyId === item.alertId}
                      onClick={() => void handleAcknowledge(item)}
                    >
                      <CheckCircle2 size={15} aria-hidden />
                      <span>{busyId === item.alertId ? t('acknowledgingAlert') : t('acknowledgeAlertCta')}</span>
                    </ActionButton>
                  )}
                  <AppLink
                    to={`${basePath}/grievances/${item.grievanceId}`}
                    navigate={navigate}
                    className="section-link"
                  >
                    <span>{t('viewFullCaseLink')}</span>
                    <ArrowRight size={15} aria-hidden />
                  </AppLink>
                </div>
              </article>
            )
          })}

          {error && (
            <StatePanel
              tone="error"
              message={t(error.key)}
              requestId={error.requestId}
              referenceLabel={t('reference')}
              action={
                <ActionButton onClick={() => void loadPage(error.isAppend ? (nextCursor ?? undefined) : undefined)}>
                  {t('retry')}
                </ActionButton>
              }
            />
          )}

          {nextCursor && (
            <div className="load-more-wrap">
              <ActionButton
                variant="secondary"
                disabled={loadingMore}
                onClick={() => void loadPage(nextCursor)}
              >
                {loadingMore ? t('loadingMoreCases') : t('loadMoreAlerts')}
              </ActionButton>
            </div>
          )}
        </div>
      )}
    </StaffShell>
  )
}
