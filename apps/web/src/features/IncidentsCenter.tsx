import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowRight, GitMerge } from 'lucide-react'
import type { Incident, IncidentMember } from '@nivaran/contracts'
import { ActionButton } from '../components/ActionButton'
import { EmptyState } from '../components/EmptyState'
import { Field } from '../components/Field'
import { LoadingState } from '../components/LoadingState'
import { RecurringHotspotsPanel } from '../components/RecurringHotspotsPanel'
import { StaffShell } from '../components/StaffShell'
import { StatePanel } from '../components/StatePanel'
import { StatusLabel, toneForGrievanceStatus } from '../components/StatusLabel'
import { callApi, errorKeyForCode } from '../lib/api'
import { useAuth } from '../lib/auth'
import type { LocaleKey } from '../lib/locale'
import { AppLink } from '../lib/router'

function toneForMemberState(state: IncidentMember['state']) {
  if (state === 'CONFIRMED') return 'success' as const
  if (state === 'REJECTED') return 'danger' as const
  return 'warn' as const
}

function mergeIncident(prev: Incident, next: Incident): Incident {
  const prevById = new Map(prev.members.map(m => [m.grievanceId, m]))
  return {
    ...prev,
    ...next,
    members: next.members.map(m => {
      const old = prevById.get(m.grievanceId)
      return old ? { ...old, ...m } : m
    }),
  }
}

export function IncidentsCenterView({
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
  const [incidents, setIncidents] = useState<Incident[]>([])
  const [nextCursor, setNextCursor] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [departments, setDepartments] = useState<Map<string, string>>(() => new Map())
  const [reasons, setReasons] = useState<Record<string, string>>({})
  const [busyKey, setBusyKey] = useState<string | null>(null)
  const [error, setError] = useState<{ key: LocaleKey; requestId?: string | undefined; isAppend?: boolean } | null>(null)
  const [notice, setNotice] = useState<{ tone: 'info' | 'error'; key: LocaleKey; requestId?: string | undefined } | null>(null)
  const retryKeysRef = useRef<Map<string, string>>(new Map())
  const abortRef = useRef<AbortController | null>(null)

  const basePath = role === 'admin' ? '/admin' : '/officer'
  const dateFormatter = useMemo(
    () => new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium' }),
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
      route: 'incidents',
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
    setIncidents(prev => {
      if (!isAppend) return res.data.data
      const seen = new Set(prev.map(i => i.incidentId))
      return [...prev, ...res.data.data.filter(i => !seen.has(i.incidentId))]
    })
    setNextCursor(res.data.meta.nextCursor)
  }, [accessToken, clearAuth, navigate])

  useEffect(() => {
    void loadPage()
    return () => abortRef.current?.abort()
  }, [loadPage])

  async function decideMember(inc: Incident, member: IncidentMember, decision: 'CONFIRM' | 'REJECT') {
    if (!accessToken || busyKey) return
    const reasonFieldKey = `${inc.incidentId}:${member.grievanceId}`
    const reasonText = (reasons[reasonFieldKey] ?? '').trim()
    if (!reasonText) {
      setNotice({ tone: 'error', key: 'reviewDecisionReasonRequired' })
      return
    }
    const cacheKey = `${inc.incidentId}:${member.grievanceId}:${inc.version}:${decision}:${reasonText}`
    let idempotencyKey = retryKeysRef.current.get(cacheKey)
    if (!idempotencyKey) {
      idempotencyKey = crypto.randomUUID()
      retryKeysRef.current.set(cacheKey, idempotencyKey)
    }
    setBusyKey(reasonFieldKey)
    setNotice(null)

    const res = await callApi({
      route: 'member',
      params: { id: inc.incidentId, grievanceId: member.grievanceId },
      token: accessToken,
      input: {
        decision,
        reason: reasonText,
        expectedVersion: inc.version,
        idempotencyKey,
      },
    })
    setBusyKey(null)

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
    setIncidents(prev => prev.map(item => (item.incidentId === inc.incidentId ? mergeIncident(item, res.data.data) : item)))
    setNotice({ tone: 'info', key: 'incidentDecisionSaved' })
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
      active="incidents"
      deptName={deptName}
      title={t('incidentsTitle')}
      subtitle={t('incidentsSubtitle')}
      navigate={navigate}
      onSignOut={onSignOut}
    >
      {notice && (
        <StatePanel
          tone={notice.tone}
          message={t(notice.key)}
          requestId={notice.requestId}
          referenceLabel={t('reference')}
        />
      )}

      <RecurringHotspotsPanel basePath={basePath} navigate={navigate} />

      {loading && <LoadingState label={t('loadingIncidents')} rows={3} />}

      {!loading && error && incidents.length === 0 && (
        <StatePanel
          tone="error"
          message={t(error.key)}
          requestId={error.requestId}
          referenceLabel={t('reference')}
          action={<ActionButton onClick={() => void loadPage()}>{t('retry')}</ActionButton>}
        />
      )}

      {!loading && !error && incidents.length === 0 && (
        <EmptyState
          icon={<GitMerge size={24} />}
          title={t('incidentsEmptyTitle')}
          description={t('incidentsEmpty')}
          headingLevel="h2"
        />
      )}

      {!loading && incidents.length > 0 && (
        <div className="ops-card-list">
          {incidents.map(inc => {
            const deptLabel = inc.departmentId
              ? (departments.get(inc.departmentId) ?? t('departmentPending'))
              : t('unassignedLabel')
            return (
              <article key={inc.incidentId} className="ops-card">
                <div className="ops-card-header">
                  <div className="ops-card-refs">
                    {inc.kind && <span className="detail-priority-chip">{t(`incidentKind_${inc.kind}`)}</span>}
                    {inc.broadLocation && <strong>{inc.broadLocation}</strong>}
                  </div>
                  {inc.status && (
                    <StatusLabel
                      label={t(`incidentStatus_${inc.status}`)}
                      tone={toneForMemberState(inc.status)}
                    />
                  )}
                </div>

                {inc.evidenceSummary && <p className="ops-prose">{inc.evidenceSummary}</p>}
                <div className="ops-meta-row">
                  <span>{t('departmentLabel')}: <strong>{deptLabel}</strong></span>
                  {inc.windowDays !== undefined && (
                    <span className="tabular">
                      {t('incidentWindowLabel')}: {t('incidentDaysUnit', { days: inc.windowDays })}
                    </span>
                  )}
                  <span className="tabular">v{inc.version}</span>
                </div>

                {inc.collectiveFeedback && (() => {
                  const cf = inc.collectiveFeedback
                  const totalResp = Math.max(1, cf.respondingCitizens)
                  const resolvedPct = (cf.completelyResolvedCount / totalResp) * 100
                  const partialPct = (cf.partiallyResolvedCount / totalResp) * 100
                  const unresolvedPct = (cf.unresolvedCount / totalResp) * 100
                  const levelTone =
                    cf.reviewLevel === 'SENIOR_INTERVENTION'
                      ? 'danger'
                      : cf.reviewLevel === 'HIGH_PRIORITY_REVIEW' || cf.reviewLevel === 'INCIDENT_REASSESSMENT'
                        ? 'warn'
                        : cf.serviceQualityAlert
                          ? 'warn'
                          : 'info'
                  return (
                    <section className="cf-panel" aria-label={t('cfTitle')}>
                      <div className="cf-head">
                        <strong>{t('cfTitle')}</strong>
                        <div className="cf-badges">
                          <StatusLabel
                            label={t(`cfLevel_${cf.reviewLevel}` as LocaleKey)}
                            tone={levelTone}
                          />
                          {cf.serviceQualityAlert && (
                            <StatusLabel label={t('cfServiceQualityAlert')} tone="warn" />
                          )}
                        </div>
                      </div>
                      <div className="cf-bar" aria-hidden="true">
                        <span className="cf-bar-ok" style={{ width: `${resolvedPct}%` }} />
                        <span className="cf-bar-partial" style={{ width: `${partialPct}%` }} />
                        <span className="cf-bar-fail" style={{ width: `${unresolvedPct}%` }} />
                      </div>
                      <dl className="cf-stats">
                        <div><dt>{t('cfRespondents')}</dt><dd className="tabular">{cf.respondingCitizens}/{cf.eligibleCitizens}</dd></div>
                        <div><dt>{t('cfResolved')}</dt><dd className="tabular">{cf.completelyResolvedCount}</dd></div>
                        <div><dt>{t('cfPartial')}</dt><dd className="tabular">{cf.partiallyResolvedCount}</dd></div>
                        <div><dt>{t('cfUnresolved')}</dt><dd className="tabular">{cf.unresolvedCount}</dd></div>
                        <div><dt>{t('cfFailureRate')}</dt><dd className="tabular">{cf.failureRatePct}%</dd></div>
                        <div><dt>{t('cfAvgRating')}</dt><dd className="tabular">{cf.averageRating !== null ? `${cf.averageRating}/5` : t('notAvailableShort')}</dd></div>
                      </dl>
                      <p className="cf-summary">{cf.summary}</p>
                      <p className="cf-action"><strong>{t('cfRecommendedAction')}:</strong> {cf.recommendedAction}</p>
                    </section>
                  )
                })()}

                <h2 className="ops-subhead">
                  {t('incidentMembersLabel', { count: inc.members.length })}
                </h2>
                <ul className="member-list">
                  {inc.members.map(member => {
                    const key = `${inc.incidentId}:${member.grievanceId}`
                    const ev = member.evidence
                    const isBusy = busyKey === key
                    return (
                      <li key={member.grievanceId} className="member-card">
                        <div className="member-card-top">
                          <div className="ops-card-refs">
                            <span className="case-ref tabular">{member.reference ?? member.grievanceId.slice(0, 8)}</span>
                            {member.relation && (
                              <span className="detail-priority-chip">{t(`memberRelation_${member.relation}`)}</span>
                            )}
                            {member.grievanceStatus && (
                              <StatusLabel
                                label={t(`status_${member.grievanceStatus}`)}
                                tone={toneForGrievanceStatus(member.grievanceStatus)}
                              />
                            )}
                          </div>
                          <StatusLabel
                            label={t(`memberState_${member.state}`)}
                            tone={toneForMemberState(member.state)}
                          />
                        </div>

                        {member.submittedAt && (
                          <p className="case-row-meta tabular">
                            {t('submittedOn')}: {dateFormatter.format(new Date(member.submittedAt))}
                          </p>
                        )}

                        {ev && (
                          <div className="evidence-box">
                            <strong>{t('incidentEvidenceTitle')} ({t(`retrievalMode_${ev.retrievalMode}`)})</strong>
                            <dl className="evidence-grid">
                              <div>
                                <dt>{t('incidentSimilarityLabel')}</dt>
                                <dd className="tabular">{ev.semanticSimilarity !== null ? ev.semanticSimilarity.toFixed(3) : t('notAvailableShort')}</dd>
                              </div>
                              <div>
                                <dt>{t('incidentKeywordOverlapLabel')}</dt>
                                <dd className="tabular">{ev.keywordOverlap !== null ? ev.keywordOverlap.toFixed(3) : t('notAvailableShort')}</dd>
                              </div>
                              <div>
                                <dt>{t('incidentLocationMatchLabel')}</dt>
                                <dd>{ev.missingLocation ? t('incidentMissingLocationLabel') : ev.locationMatch ? t('boolYes') : t('boolNo')}</dd>
                              </div>
                              <div>
                                <dt>{t('incidentCategoryMatchLabel')}</dt>
                                <dd>{ev.categoryCompatible ? t('boolYes') : t('boolNo')}</dd>
                              </div>
                              <div>
                                <dt>{t('incidentTimeDeltaLabel')}</dt>
                                <dd className="tabular">{t('incidentHoursUnit', { hours: ev.temporalDeltaHours })}</dd>
                              </div>
                            </dl>
                            <p className="detail-sim-note">{ev.explanation}</p>
                          </div>
                        )}

                        {member.decisionReason && (
                          <p className="case-row-meta">
                            {t('reviewDecisionReasonLabel')}: {member.decisionReason}
                          </p>
                        )}

                        <Field htmlFor={`member-reason-${key}`} label={t('incidentDecisionReasonLabel')}>
                          <input
                            id={`member-reason-${key}`}
                            type="text"
                            placeholder={t('reviewDecisionReasonPlaceholder')}
                            value={reasons[key] ?? ''}
                            onChange={e => setReasons(prev => ({ ...prev, [key]: e.target.value }))}
                          />
                        </Field>

                        <div className="ops-actions-row">
                          <ActionButton
                            disabled={isBusy || member.state === 'CONFIRMED'}
                            onClick={() => void decideMember(inc, member, 'CONFIRM')}
                          >
                            {t('incidentConfirmMember')}
                          </ActionButton>
                          <ActionButton
                            variant="secondary"
                            disabled={isBusy || member.state === 'REJECTED'}
                            onClick={() => void decideMember(inc, member, 'REJECT')}
                          >
                            {t('incidentRejectMember')}
                          </ActionButton>
                          <AppLink
                            to={`${basePath}/grievances/${member.grievanceId}`}
                            navigate={navigate}
                            className="section-link"
                          >
                            <span>{t('viewFullCaseLink')}</span>
                            <ArrowRight size={15} aria-hidden />
                          </AppLink>
                        </div>
                      </li>
                    )
                  })}
                </ul>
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
                {loadingMore ? t('loadingMoreCases') : t('loadMoreIncidents')}
              </ActionButton>
            </div>
          )}
        </div>
      )}
    </StaffShell>
  )
}
