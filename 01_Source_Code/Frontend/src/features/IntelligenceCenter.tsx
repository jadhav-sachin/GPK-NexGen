import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Activity, ArrowRight, ExternalLink, FileClock, RefreshCw, ShieldCheck } from 'lucide-react'
import type { AuditEvent, RouteResponse } from '@nivaran/contracts'
import { ActionButton } from '../components/ActionButton'
import { EmptyState } from '../components/EmptyState'
import { LoadingState } from '../components/LoadingState'
import { StaffShell } from '../components/StaffShell'
import { StatePanel } from '../components/StatePanel'
import { StatusLabel, type StatusTone } from '../components/StatusLabel'
import { callApi, errorKeyForCode } from '../lib/api'
import { useAuth } from '../lib/auth'
import type { LocaleKey } from '../lib/locale'
import { AppLink } from '../lib/router'

type RunSummary = RouteResponse<'run'>['data']
type RunEventsPayload = RouteResponse<'runEvents'>['data']
type TabKey = 'runs' | 'audit'

const APPROVED_TRACE_URL_RE =
  /^https:\/\/cloud\.langfuse\.com\/(?:trace\/[0-9a-f]{32}|project\/[A-Za-z0-9_-]{8,64}\/traces\/[0-9a-f]{32})$/

function readApprovedPublicTraceUrl(): string | null {
  const candidate = import.meta.env.VITE_PUBLIC_TRACE_URL
  if (typeof candidate !== 'string') return null
  const trimmed = candidate.trim()
  return APPROVED_TRACE_URL_RE.test(trimmed) ? trimmed : null
}

function toneForRunState(state: RunSummary['state']): StatusTone {
  if (state === 'SUCCEEDED') return 'success'
  if (state === 'FAILED') return 'danger'
  if (state === 'REVIEW' || state === 'RETRY') return 'warn'
  if (state === 'RUNNING') return 'action'
  return 'neutral'
}

function toneForAuditOutcome(outcome: AuditEvent['outcome']): StatusTone {
  if (outcome === 'SUCCEEDED') return 'success'
  if (outcome === 'FAILED' || outcome === 'DENIED') return 'danger'
  return 'warn'
}

function computeDurationSeconds(startedAt: string, finishedAt: string | null): string | null {
  if (!finishedAt) return null
  const startMs = Date.parse(startedAt)
  const endMs = Date.parse(finishedAt)
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs < startMs) return null
  return ((endMs - startMs) / 1000).toFixed(1)
}

function shortId(value: string): string {
  return value.length > 13 ? `${value.slice(0, 8)}…` : value
}

export function IntelligenceCenterView({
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
  const [tab, setTab] = useState<TabKey>('runs')
  const [departments, setDepartments] = useState<Map<string, string>>(() => new Map())

  // Runs state
  const [runs, setRuns] = useState<RunSummary[]>([])
  const [runsCursor, setRunsCursor] = useState<string | null>(null)
  const [runsLoading, setRunsLoading] = useState(true)
  const [runsLoadingMore, setRunsLoadingMore] = useState(false)
  const [runsError, setRunsError] = useState<{ key: LocaleKey; requestId?: string | undefined; isAppend?: boolean } | null>(null)

  // Selected run detail + events
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null)
  const [selectedRun, setSelectedRun] = useState<RunSummary | null>(null)
  const [eventsPayload, setEventsPayload] = useState<RunEventsPayload | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [detailError, setDetailError] = useState<{ key: LocaleKey; requestId?: string | undefined } | null>(null)

  // Audit state
  const [auditItems, setAuditItems] = useState<AuditEvent[]>([])
  const [auditCursor, setAuditCursor] = useState<string | null>(null)
  const [auditLoading, setAuditLoading] = useState(false)
  const [auditLoadingMore, setAuditLoadingMore] = useState(false)
  const [auditLoadedOnce, setAuditLoadedOnce] = useState(false)
  const [auditError, setAuditError] = useState<{ key: LocaleKey; requestId?: string | undefined; isAppend?: boolean } | null>(null)

  const runsAbortRef = useRef<AbortController | null>(null)
  const detailAbortRef = useRef<AbortController | null>(null)
  const auditAbortRef = useRef<AbortController | null>(null)

  const approvedTraceUrl = useMemo(() => readApprovedPublicTraceUrl(), [])
  const basePath = role === 'admin' ? '/admin' : '/officer'
  const dateTimeFormatter = useMemo(
    () => new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium', timeStyle: 'medium' }),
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

  const loadRuns = useCallback(async (cursor?: string) => {
    if (!accessToken) return
    const isAppend = Boolean(cursor)
    if (!isAppend) {
      runsAbortRef.current?.abort()
      setRunsLoadingMore(false)
    }
    const controller = new AbortController()
    runsAbortRef.current = controller
    if (isAppend) setRunsLoadingMore(true)
    else setRunsLoading(true)
    setRunsError(null)

    const res = await callApi({
      route: 'runs',
      token: accessToken,
      signal: controller.signal,
      input: { limit: 20, ...(cursor ? { cursor } : {}) },
    })
    if (controller.signal.aborted) return
    if (isAppend) setRunsLoadingMore(false)
    else setRunsLoading(false)

    if (!res.ok) {
      if (res.code === 'UNAUTHENTICATED') {
        clearAuth(true)
        navigate('/sign-in?returnTo=%2Fintelligence', true)
        return
      }
      setRunsError({ key: errorKeyForCode(res.code), requestId: res.requestId, isAppend })
      return
    }
    setRuns(prev => {
      if (!isAppend) return res.data.data
      const seen = new Set(prev.map(r => r.runId))
      return [...prev, ...res.data.data.filter(r => !seen.has(r.runId))]
    })
    setRunsCursor(res.data.meta.nextCursor)
    if (!isAppend && res.data.data.length > 0) {
      const targetGrievanceId = new URLSearchParams(window.location.search).get('grievanceId')
      const matched = targetGrievanceId
        ? res.data.data.find(r => r.grievanceId === targetGrievanceId)
        : undefined
      setSelectedRunId(prev => matched?.runId ?? prev ?? res.data.data[0]!.runId)
    }
  }, [accessToken, clearAuth, navigate])

  const loadRunDetail = useCallback(async (runId: string) => {
    if (!accessToken) return
    detailAbortRef.current?.abort()
    const controller = new AbortController()
    detailAbortRef.current = controller
    setDetailLoading(true)
    setDetailError(null)

    const [runRes, eventsRes] = await Promise.all([
      callApi({ route: 'run', params: { id: runId }, token: accessToken, signal: controller.signal }),
      callApi({ route: 'runEvents', params: { id: runId }, token: accessToken, input: { limit: 100 }, signal: controller.signal }),
    ])
    if (controller.signal.aborted) return
    setDetailLoading(false)

    if ((!runRes.ok && runRes.code === 'UNAUTHENTICATED') || (!eventsRes.ok && eventsRes.code === 'UNAUTHENTICATED')) {
      clearAuth(true)
      navigate('/sign-in?returnTo=%2Fintelligence', true)
      return
    }
    if (!runRes.ok) {
      setSelectedRun(null)
      setEventsPayload(null)
      setDetailError({ key: errorKeyForCode(runRes.code), requestId: runRes.requestId })
      return
    }
    setSelectedRun(runRes.data.data)
    if (!eventsRes.ok) {
      setEventsPayload(null)
      setDetailError({ key: errorKeyForCode(eventsRes.code), requestId: eventsRes.requestId })
      return
    }
    setEventsPayload(eventsRes.data.data)
  }, [accessToken, clearAuth, navigate])

  const loadAudit = useCallback(async (cursor?: string) => {
    if (!accessToken) return
    const isAppend = Boolean(cursor)
    if (!isAppend) {
      auditAbortRef.current?.abort()
      setAuditLoadingMore(false)
    }
    const controller = new AbortController()
    auditAbortRef.current = controller
    if (isAppend) setAuditLoadingMore(true)
    else setAuditLoading(true)
    setAuditError(null)

    const res = await callApi({
      route: 'audit',
      token: accessToken,
      signal: controller.signal,
      input: { limit: 20, ...(cursor ? { cursor } : {}) },
    })
    if (controller.signal.aborted) return
    if (isAppend) setAuditLoadingMore(false)
    else setAuditLoading(false)
    setAuditLoadedOnce(true)

    if (!res.ok) {
      if (res.code === 'UNAUTHENTICATED') {
        clearAuth(true)
        navigate('/sign-in?returnTo=%2Fintelligence', true)
        return
      }
      setAuditError({ key: errorKeyForCode(res.code), requestId: res.requestId, isAppend })
      return
    }
    setAuditItems(prev => {
      if (!isAppend) return res.data.data
      const seen = new Set(prev.map(a => a.eventId))
      return [...prev, ...res.data.data.filter(a => !seen.has(a.eventId))]
    })
    setAuditCursor(res.data.meta.nextCursor)
  }, [accessToken, clearAuth, navigate])

  useEffect(() => {
    void loadRuns()
    return () => {
      runsAbortRef.current?.abort()
      detailAbortRef.current?.abort()
      auditAbortRef.current?.abort()
    }
  }, [loadRuns])

  useEffect(() => {
    if (!selectedRunId) return
    void loadRunDetail(selectedRunId)
  }, [selectedRunId, loadRunDetail])

  useEffect(() => {
    if (tab === 'audit' && !auditLoadedOnce) {
      void loadAudit()
    }
  }, [tab, auditLoadedOnce, loadAudit])

  const deptName =
    role === 'admin'
      ? t('allDepartments')
      : session?.profile.departmentId
        ? (departments.get(session.profile.departmentId) ?? t('departmentPending'))
        : t('officerWorkspaceLabel')

  const activeDuration = selectedRun
    ? computeDurationSeconds(selectedRun.startedAt, selectedRun.finishedAt)
    : null
  const isTerminalRun =
    selectedRun !== null &&
    (selectedRun.state === 'SUCCEEDED' || selectedRun.state === 'FAILED' || selectedRun.state === 'REVIEW')

  return (
    <StaffShell
      role={role}
      active="intelligence"
      deptName={deptName}
      title={t('intelTitle')}
      subtitle={t('intelSubtitle')}
      navigate={navigate}
      onSignOut={onSignOut}
    >
      <StatePanel tone="info" message={t('intelPrivacyNotice')} />

      <div className="intel-toolbar">
        <div className="intel-tabs" role="tablist" aria-label={t('intelTabLabel')}>
          <button
            type="button"
            role="tab"
            id="intel-tab-runs"
            aria-selected={tab === 'runs'}
            aria-controls="intel-panel-runs"
            className="intel-tab"
            data-active={tab === 'runs'}
            onClick={() => setTab('runs')}
          >
            <Activity size={16} aria-hidden />
            <span>{t('intelTabRuns')}</span>
          </button>
          <button
            type="button"
            role="tab"
            id="intel-tab-audit"
            aria-selected={tab === 'audit'}
            aria-controls="intel-panel-audit"
            className="intel-tab"
            data-active={tab === 'audit'}
            onClick={() => setTab('audit')}
          >
            <ShieldCheck size={16} aria-hidden />
            <span>{t('intelTabAudit')}</span>
          </button>
        </div>

        <ActionButton
          variant="secondary"
          disabled={tab === 'runs' ? runsLoading || detailLoading : auditLoading}
          onClick={() => {
            if (tab === 'runs') {
              void loadRuns()
              if (selectedRunId) void loadRunDetail(selectedRunId)
            } else {
              void loadAudit()
            }
          }}
        >
          <RefreshCw size={15} aria-hidden />
          <span>{t('intelRefreshCta')}</span>
        </ActionButton>
      </div>

      {tab === 'runs' && (
        <section id="intel-panel-runs" role="tabpanel" aria-labelledby="intel-tab-runs">
          {runsLoading && <LoadingState label={t('intelLoadingRuns')} rows={4} />}

          {!runsLoading && runsError && runs.length === 0 && (
            <StatePanel
              tone="error"
              message={t(runsError.key)}
              requestId={runsError.requestId}
              referenceLabel={t('reference')}
              action={<ActionButton onClick={() => void loadRuns()}>{t('retry')}</ActionButton>}
            />
          )}

          {!runsLoading && !runsError && runs.length === 0 && (
            <EmptyState
              icon={<Activity size={24} />}
              title={t('intelRunsEmptyTitle')}
              description={t('intelRunsEmpty')}
              headingLevel="h2"
            />
          )}

          {!runsLoading && runs.length > 0 && (
            <div className="intel-split">
              <div className="intel-run-list-col">
                <ul className="intel-run-list" aria-label={t('intelTabRuns')}>
                  {runs.map(item => {
                    const dur = computeDurationSeconds(item.startedAt, item.finishedAt)
                    const active = selectedRunId === item.runId
                    return (
                      <li key={item.runId}>
                        <button
                          type="button"
                          className="intel-run-row"
                          data-selected={active}
                          aria-pressed={active}
                          onClick={() => setSelectedRunId(item.runId)}
                        >
                          <div className="intel-run-row-top">
                            <span className="case-ref tabular" title={item.runId}>{shortId(item.runId)}</span>
                            <StatusLabel label={t(`intelRunState_${item.state}`)} tone={toneForRunState(item.state)} />
                          </div>
                          <div className="intel-run-row-meta">
                            <time className="tabular" dateTime={item.startedAt}>
                              {dateTimeFormatter.format(new Date(item.startedAt))}
                            </time>
                            {dur !== null && (
                              <span className="tabular">{t('intelDurationSeconds', { seconds: dur })}</span>
                            )}
                          </div>
                        </button>
                      </li>
                    )
                  })}
                </ul>

                {runsError && (
                  <StatePanel
                    tone="error"
                    message={t(runsError.key)}
                    requestId={runsError.requestId}
                    referenceLabel={t('reference')}
                    action={
                      <ActionButton onClick={() => void loadRuns(runsError.isAppend ? (runsCursor ?? undefined) : undefined)}>
                        {t('retry')}
                      </ActionButton>
                    }
                  />
                )}

                {runsCursor && (
                  <div className="load-more-wrap">
                    <ActionButton
                      variant="secondary"
                      disabled={runsLoadingMore}
                      onClick={() => void loadRuns(runsCursor)}
                    >
                      {runsLoadingMore ? t('loadingMoreCases') : t('intelLoadMoreRuns')}
                    </ActionButton>
                  </div>
                )}
              </div>

              <div className="intel-detail-panel">
                {!selectedRunId && (
                  <p className="intel-hint">{t('intelRunSelectHint')}</p>
                )}

                {selectedRunId && detailLoading && (
                  <LoadingState label={t('intelLoadingEvents')} rows={3} />
                )}

                {selectedRunId && !detailLoading && detailError && (
                  <StatePanel
                    tone="error"
                    message={t(detailError.key)}
                    requestId={detailError.requestId}
                    referenceLabel={t('reference')}
                    action={<ActionButton onClick={() => void loadRunDetail(selectedRunId)}>{t('retry')}</ActionButton>}
                  />
                )}

                {selectedRunId && !detailLoading && !detailError && selectedRun && (
                  <div className="intel-detail-body">
                    <div className="intel-detail-header">
                      <div>
                        <h2>{t('intelRunDetailTitle')}</h2>
                        <span className="case-ref tabular" title={selectedRun.runId}>{selectedRun.runId}</span>
                      </div>
                      <StatusLabel
                        label={t(`intelRunState_${selectedRun.state}`)}
                        tone={toneForRunState(selectedRun.state)}
                      />
                    </div>

                    <StatePanel
                      tone={
                        selectedRun.state === 'FAILED'
                          ? 'error'
                          : selectedRun.state === 'RETRY' || selectedRun.state === 'REVIEW'
                            ? 'warn'
                            : 'info'
                      }
                      message={t(`intelStateNote_${selectedRun.state}`)}
                    />

                    <dl className="evidence-grid">
                      <div>
                        <dt>{t('intelStartedLabel')}</dt>
                        <dd className="tabular">{dateTimeFormatter.format(new Date(selectedRun.startedAt))}</dd>
                      </div>
                      <div>
                        <dt>{t('intelFinishedLabel')}</dt>
                        <dd className="tabular">
                          {selectedRun.finishedAt
                            ? dateTimeFormatter.format(new Date(selectedRun.finishedAt))
                            : t('notAvailableShort')}
                        </dd>
                      </div>
                      <div>
                        <dt>{t('intelDurationLabel')}</dt>
                        <dd className="tabular">
                          {activeDuration !== null
                            ? t('intelDurationSeconds', { seconds: activeDuration })
                            : t('notAvailableShort')}
                        </dd>
                      </div>
                      {selectedRun.grievanceId && (
                        <div>
                          <dt>{t('intelGrievanceLabel')}</dt>
                          <dd>
                            <AppLink
                              to={`${basePath}/grievances/${selectedRun.grievanceId}`}
                              navigate={navigate}
                              className="section-link"
                            >
                              <span className="tabular">{shortId(selectedRun.grievanceId)}</span>
                              <ArrowRight size={14} aria-hidden />
                            </AppLink>
                          </dd>
                        </div>
                      )}
                      {selectedRun.conversationId && (
                        <div>
                          <dt>{t('intelConversationLabel')}</dt>
                          <dd className="tabular" title={selectedRun.conversationId}>
                            {shortId(selectedRun.conversationId)}
                          </dd>
                        </div>
                      )}
                      {selectedRun.traceId && (
                        <div>
                          <dt>{t('runTraceIdLabel')}</dt>
                          <dd className="mono">{shortId(selectedRun.traceId)}</dd>
                        </div>
                      )}
                      {selectedRun.policyVersion && (
                        <div>
                          <dt>{t('runPolicyVersionLabel')}</dt>
                          <dd className="mono">{shortId(selectedRun.policyVersion)}</dd>
                        </div>
                      )}
                    </dl>

                    <div className="intel-trace-box" style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
                      {selectedRun.traceUrl && APPROVED_TRACE_URL_RE.test(selectedRun.traceUrl) && (
                        <a
                          href={selectedRun.traceUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="btn-link secondary-btn intel-trace-link"
                        >
                          <ExternalLink size={15} aria-hidden />
                          <span>{t('runOpenTrace')}</span>
                        </a>
                      )}
                      {approvedTraceUrl && (
                        <a
                          href={approvedTraceUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="btn-link secondary-btn intel-trace-link"
                        >
                          <ExternalLink size={15} aria-hidden />
                          <span>{t('intelTraceLinkLabel')}</span>
                        </a>
                      )}
                      {!(selectedRun.traceUrl && APPROVED_TRACE_URL_RE.test(selectedRun.traceUrl)) && !approvedTraceUrl && (
                        <p className="detail-sim-note">{t('intelTraceUnavailable')}</p>
                      )}
                      {!isTerminalRun && eventsPayload && (
                        <p className="detail-sim-note">
                          {t('intelPollHint', { seconds: Math.max(1, Math.round(eventsPayload.pollAfterMs / 1000)) })}
                        </p>
                      )}
                    </div>

                    <h3>{t('intelStepsHeading')}</h3>
                    {eventsPayload && eventsPayload.events.length > 0 ? (
                      <ol className="intel-step-list">
                        {eventsPayload.events.map(ev => (
                          <li key={ev.eventId} className="intel-step-item">
                            <div className="intel-step-top">
                              <span className="intel-step-seq tabular">{ev.sequence}</span>
                              <strong>{t(`intelStep_${ev.step}`)}</strong>
                              <StatusLabel label={t(`intelRunState_${ev.state}`)} tone={toneForRunState(ev.state)} />
                            </div>
                            <time className="intel-step-time tabular" dateTime={ev.at}>
                              {dateTimeFormatter.format(new Date(ev.at))}
                            </time>
                            {ev.reason && (
                              <span className="review-reason-chip">{t(`reviewReason_${ev.reason}`)}</span>
                            )}
                            <div className="intel-evidence-row">
                              <span className="intel-evidence-label">{t('intelEvidenceLabel')}:</span>
                              {ev.evidenceIds.length > 0 ? (
                                <div className="intel-evidence-chips">
                                  {ev.evidenceIds.map(eid => (
                                    <span key={eid} className="intel-evidence-chip tabular">{eid}</span>
                                  ))}
                                </div>
                              ) : (
                                <span className="detail-sim-note">{t('intelNoEvidence')}</span>
                              )}
                            </div>
                          </li>
                        ))}
                      </ol>
                    ) : (
                      <p className="detail-sim-note">{t('intelEventsEmpty')}</p>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}
        </section>
      )}

      {tab === 'audit' && (
        <section id="intel-panel-audit" role="tabpanel" aria-labelledby="intel-tab-audit">
          <div className="intel-audit-head">
            <span className="detail-priority-chip">{t('intelAuditReadOnlyBadge')}</span>
          </div>

          {auditLoading && <LoadingState label={t('intelAuditLoading')} rows={4} />}

          {!auditLoading && auditError && auditItems.length === 0 && (
            <StatePanel
              tone="error"
              message={t(auditError.key)}
              requestId={auditError.requestId}
              referenceLabel={t('reference')}
              action={<ActionButton onClick={() => void loadAudit()}>{t('retry')}</ActionButton>}
            />
          )}

          {!auditLoading && !auditError && auditItems.length === 0 && (
            <EmptyState
              icon={<FileClock size={24} />}
              title={t('intelAuditEmptyTitle')}
              description={t('intelAuditEmpty')}
              headingLevel="h2"
            />
          )}

          {!auditLoading && auditItems.length > 0 && (
            <div className="ops-card-list">
              {auditItems.map(ev => (
                <article key={ev.eventId} className="ops-card">
                  <div className="ops-card-header">
                    <div className="ops-card-refs">
                      <span className="detail-priority-chip">{t(`intelAuditActor_${ev.actor}`)}</span>
                      <span className="case-ref tabular">{ev.action}</span>
                    </div>
                    <StatusLabel
                      label={t(`intelAuditOutcome_${ev.outcome}`)}
                      tone={toneForAuditOutcome(ev.outcome)}
                    />
                  </div>

                  <div className="ops-meta-row">
                    <time className="tabular" dateTime={ev.at}>
                      {dateTimeFormatter.format(new Date(ev.at))}
                    </time>
                    {ev.reason && (
                      <span className="review-reason-chip">{t(`reviewReason_${ev.reason}`)}</span>
                    )}
                  </div>

                  {ev.decisionSummary && (
                    <div className="evidence-box">
                      <strong>{t('intelAuditSummaryLabel')}</strong>
                      <p>{ev.decisionSummary}</p>
                    </div>
                  )}

                  <dl className="evidence-grid">
                    <div>
                      <dt>{t('intelAuditConfidenceLabel')}</dt>
                      <dd className="tabular">
                        {ev.confidence !== null ? ev.confidence.toFixed(2) : t('intelAuditConfidenceUnavailable')}
                      </dd>
                    </div>
                    {ev.model && (
                      <div>
                        <dt>{t('intelAuditModelLabel')}</dt>
                        <dd>{ev.model}</dd>
                      </div>
                    )}
                    {ev.tool && (
                      <div>
                        <dt>{t('intelAuditToolLabel')}</dt>
                        <dd className="tabular">{ev.tool}</dd>
                      </div>
                    )}
                    {ev.policyVersion && (
                      <div>
                        <dt>{t('intelAuditPolicyLabel')}</dt>
                        <dd className="tabular" title={ev.policyVersion}>{shortId(ev.policyVersion)}</dd>
                      </div>
                    )}
                    <div>
                      <dt>{t('intelAuditRequestIdLabel')}</dt>
                      <dd className="tabular" title={ev.requestId}>{shortId(ev.requestId)}</dd>
                    </div>
                    {ev.runId && (
                      <div>
                        <dt>{t('intelRunIdLabel')}</dt>
                        <dd className="tabular" title={ev.runId}>{shortId(ev.runId)}</dd>
                      </div>
                    )}
                  </dl>
                </article>
              ))}

              {auditError && (
                <StatePanel
                  tone="error"
                  message={t(auditError.key)}
                  requestId={auditError.requestId}
                  referenceLabel={t('reference')}
                  action={
                    <ActionButton onClick={() => void loadAudit(auditError.isAppend ? (auditCursor ?? undefined) : undefined)}>
                      {t('retry')}
                    </ActionButton>
                  }
                />
              )}

              {auditCursor && (
                <div className="load-more-wrap">
                  <ActionButton
                    variant="secondary"
                    disabled={auditLoadingMore}
                    onClick={() => void loadAudit(auditCursor)}
                  >
                    {auditLoadingMore ? t('loadingMoreCases') : t('intelLoadMoreAudit')}
                  </ActionButton>
                </div>
              )}
            </div>
          )}
        </section>
      )}
    </StaffShell>
  )
}
