import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AlertTriangle, Bell, Check, CheckCheck, CheckCircle2, Clock, Inbox } from 'lucide-react'
import type { Notification } from '@nivaran/contracts'
import { ActionButton } from '../components/ActionButton'
import { EmptyState } from '../components/EmptyState'
import { LoadingState } from '../components/LoadingState'
import { StatePanel } from '../components/StatePanel'
import { callApi, errorKeyForCode } from '../lib/api'
import { useAuth } from '../lib/auth'
import type { LocaleKey } from '../lib/locale'
import { formatIstDateTime, istDayKey } from './citizen-format'

function notifTextKey(key: Notification['key']): LocaleKey {
  return `notif_${key.replace('.', '_')}` as LocaleKey
}

function notifTitleKey(key: Notification['key']): LocaleKey {
  return `notifTitle_${key.replace('.', '_')}` as LocaleKey
}

function notifIconKind(key: Notification['key']): 'resolved' | 'closed' | 'escalated' | 'review' | 'reopened' | 'default' {
  if (key === 'grievance.resolved') return 'resolved'
  if (key === 'grievance.closed') return 'closed'
  if (key === 'grievance.escalated') return 'escalated'
  if (key === 'grievance.review') return 'review'
  if (key === 'grievance.reopened') return 'reopened'
  return 'default'
}

export function CitizenNotificationsView({
  navigate,
}: {
  navigate: (to: string, replace?: boolean) => void
}) {
  const { t, i18n } = useTranslation()
  const { accessToken, clearAuth } = useAuth()
  const [items, setItems] = useState<Notification[]>([])
  const [nextCursor, setNextCursor] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [markingId, setMarkingId] = useState<string | null>(null)
  const [markingAll, setMarkingAll] = useState(false)
  const [filter, setFilter] = useState<'all' | 'unread'>('all')
  const [error, setError] = useState<{ key: LocaleKey; requestId?: string | undefined; isAppend?: boolean } | null>(null)
  const [actionError, setActionError] = useState<{ key: LocaleKey; requestId?: string | undefined } | null>(null)
  const retryKeysRef = useRef<Map<string, string>>(new Map())
  const activeAbortRef = useRef<AbortController | null>(null)

  const loadPage = useCallback(async (cursor?: string) => {
    if (!accessToken) return
    const isAppend = Boolean(cursor)
    if (!isAppend) {
      activeAbortRef.current?.abort()
      setLoadingMore(false)
    }
    const controller = new AbortController()
    activeAbortRef.current = controller
    if (isAppend) setLoadingMore(true)
    else setLoading(true)
    setError(null)

    const res = await callApi({
      route: 'notifications',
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
        navigate('/sign-in?returnTo=%2Fcitizen%2Fnotifications', true)
        return
      }
      setError({ key: errorKeyForCode(res.code), requestId: res.requestId, isAppend })
      return
    }
    setItems(prev => {
      if (!isAppend) return res.data.data
      const seen = new Set(prev.map(n => n.notificationId))
      return [...prev, ...res.data.data.filter(n => !seen.has(n.notificationId))]
    })
    setNextCursor(res.data.meta.nextCursor)
  }, [accessToken, clearAuth, navigate])

  useEffect(() => {
    void loadPage()
    return () => activeAbortRef.current?.abort()
  }, [loadPage])

  async function handleMarkRead(item: Notification) {
    if (!accessToken || markingId || item.readAt !== null) return
    const cacheKey = `${item.notificationId}:${item.version}`
    let idempotencyKey = retryKeysRef.current.get(cacheKey)
    if (!idempotencyKey) {
      idempotencyKey = crypto.randomUUID()
      retryKeysRef.current.set(cacheKey, idempotencyKey)
    }
    setMarkingId(item.notificationId)
    setActionError(null)

    const res = await callApi({
      route: 'read',
      params: { id: item.notificationId },
      token: accessToken,
      input: { expectedVersion: item.version, idempotencyKey },
    })
    setMarkingId(null)

    if (!res.ok) {
      if (res.code === 'UNAUTHENTICATED') {
        clearAuth(true)
        navigate('/sign-in?returnTo=%2Fcitizen%2Fnotifications', true)
        return
      }
      if (res.code === 'CONFLICT') {
        retryKeysRef.current.delete(cacheKey)
        setActionError({ key: 'actionConflictReloaded', requestId: res.requestId })
        void loadPage()
        return
      }
      setActionError({ key: errorKeyForCode(res.code), requestId: res.requestId })
      return
    }
    retryKeysRef.current.delete(cacheKey)
    setItems(prev => prev.map(n => (n.notificationId === item.notificationId ? { ...n, ...res.data.data } : n)))
    window.dispatchEvent(new Event('nivaran:notifications-updated'))
  }

  async function handleMarkAllRead() {
    if (!accessToken || markingAll) return
    const unreadItems = items.filter(n => n.readAt === null)
    if (unreadItems.length === 0) return

    setMarkingAll(true)
    setActionError(null)
    const results = await Promise.all(
      unreadItems.map(item => {
        const cacheKey = `${item.notificationId}:${item.version}`
        let idempotencyKey = retryKeysRef.current.get(cacheKey)
        if (!idempotencyKey) {
          idempotencyKey = crypto.randomUUID()
          retryKeysRef.current.set(cacheKey, idempotencyKey)
        }
        return callApi({
          route: 'read',
          params: { id: item.notificationId },
          token: accessToken,
          input: { expectedVersion: item.version, idempotencyKey },
        }).then(res => ({ item, res, cacheKey }))
      }),
    )
    setMarkingAll(false)

    const updatedMap = new Map<string, Notification>()
    let hadError: { key: LocaleKey; requestId?: string | undefined } | null = null
    for (const { item, res, cacheKey } of results) {
      if (res.ok) {
        retryKeysRef.current.delete(cacheKey)
        updatedMap.set(item.notificationId, { ...item, ...res.data.data })
      } else if (!hadError) {
        hadError = { key: errorKeyForCode(res.code), requestId: res.requestId }
      }
    }

    if (updatedMap.size > 0) {
      setItems(prev => prev.map(n => updatedMap.get(n.notificationId) ?? n))
      window.dispatchEvent(new Event('nivaran:notifications-updated'))
    }
    if (hadError) {
      setActionError(hadError)
    }
  }

  const unreadCount = useMemo(() => items.filter(n => n.readAt === null).length, [items])
  const visibleItems = useMemo(
    () => (filter === 'unread' ? items.filter(n => n.readAt === null) : items),
    [items, filter],
  )

  const groupedItems = useMemo(() => {
    const todayKey = istDayKey(new Date().toISOString())
    const yesterdayKey = istDayKey(new Date(Date.now() - 86_400_000).toISOString())
    const groups: Array<{ id: 'today' | 'yesterday' | 'earlier'; label: string; rows: Notification[] }> = [
      { id: 'today', label: t('todayLabel'), rows: [] },
      { id: 'yesterday', label: t('yesterdayLabel'), rows: [] },
      { id: 'earlier', label: t('earlierLabel'), rows: [] },
    ]
    for (const item of visibleItems) {
      const day = istDayKey(item.createdAt)
      if (day === todayKey) groups[0]!.rows.push(item)
      else if (day === yesterdayKey) groups[1]!.rows.push(item)
      else groups[2]!.rows.push(item)
    }
    return groups.filter(g => g.rows.length > 0)
  }, [visibleItems, t])

  return (
    <div className="citizen-view">
      <div className="view-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <h1>{t('navNotifications')}</h1>
          {unreadCount > 0 && (
            <span className="cz-count-pill tabular">{t('inboxUnreadCount', { count: unreadCount })}</span>
          )}
        </div>
      </div>

      {!loading && items.length > 0 && (
        <div className="cz-inbox-toolbar">
          <div className="cz-segmented" role="tablist" aria-label={t('notificationsTitle')}>
            <button
              type="button"
              role="tab"
              aria-selected={filter === 'all'}
              className={filter === 'all' ? 'cz-seg-btn is-active' : 'cz-seg-btn'}
              onClick={() => setFilter('all')}
            >
              {t('filterAll')}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={filter === 'unread'}
              className={filter === 'unread' ? 'cz-seg-btn is-active' : 'cz-seg-btn'}
              onClick={() => setFilter('unread')}
            >
              {t('filterUnread')} ({unreadCount})
            </button>
          </div>

          {unreadCount > 0 && (
            <ActionButton
              type="button"
              variant="secondary"
              disabled={markingAll}
              onClick={() => void handleMarkAllRead()}
            >
              <CheckCheck size={15} aria-hidden />
              <span>{markingAll ? t('markingAllReadBtn') : t('markAllReadBtn')}</span>
            </ActionButton>
          )}
        </div>
      )}

      {actionError && (
        <StatePanel
          tone="error"
          message={t(actionError.key)}
          requestId={actionError.requestId}
          referenceLabel={t('reference')}
        />
      )}

      {loading && <LoadingState label={t('loadingNotifications')} rows={3} />}

      {!loading && error && items.length === 0 && (
        <StatePanel
          tone="error"
          message={t(error.key)}
          requestId={error.requestId}
          referenceLabel={t('reference')}
          action={<ActionButton onClick={() => void loadPage()}>{t('retry')}</ActionButton>}
        />
      )}

      {!loading && !error && items.length === 0 && (
        <EmptyState
          icon={<Inbox size={24} />}
          title={t('notificationsEmptyTitle')}
          description={t('notificationsEmpty')}
          headingLevel="h2"
        />
      )}

      {!loading && items.length > 0 && visibleItems.length === 0 && filter === 'unread' && (
        <EmptyState
          icon={<CheckCircle2 size={24} />}
          title={t('allCaughtUpTitle')}
          description={t('allCaughtUpBody')}
          headingLevel="h2"
        />
      )}

      {!loading && groupedItems.length > 0 && (
        <>
          {groupedItems.map(group => (
            <section key={group.id} className="cz-notif-group" aria-labelledby={`notif-group-${group.id}`}>
              <h2 id={`notif-group-${group.id}`} className="cz-notif-group-title">{group.label}</h2>
              <div className="cz-feed-card">
                {group.rows.map(item => {
                  const unread = item.readAt === null
                  const kind = notifIconKind(item.key)
                  const Icon =
                    kind === 'resolved' || kind === 'closed'
                      ? CheckCircle2
                      : kind === 'escalated' || kind === 'review' || kind === 'reopened'
                        ? AlertTriangle
                        : Bell
                  return (
                    <div
                      key={item.notificationId}
                      className={unread ? 'cz-feed-row is-unread' : 'cz-feed-row'}
                    >
                      <span className="cz-feed-icon" data-kind={kind} aria-hidden="true">
                        <Icon size={17} />
                      </span>
                      <a
                        href={`/citizen/grievances/${item.parameters.grievanceId}`}
                        className="cz-feed-body cz-feed-link"
                        onClick={e => {
                          if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return
                          e.preventDefault()
                          if (unread) void handleMarkRead(item)
                          navigate(`/citizen/grievances/${item.parameters.grievanceId}`)
                        }}
                      >
                        <div className="cz-feed-title-row">
                          <strong className="cz-feed-title">{t(notifTitleKey(item.key))}</strong>
                          {unread && <span className="cz-unread-dot" aria-label={t('notificationUnreadLabel')} />}
                        </div>
                        <p className="cz-feed-msg">{t(notifTextKey(item.key))}</p>
                        <div className="cz-feed-meta">
                          <span className="case-ref tabular">{item.parameters.grievanceId.slice(0, 8)}</span>
                          <time className="tabular" dateTime={item.createdAt} style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                            <Clock size={12} aria-hidden />
                            <span>{formatIstDateTime(item.createdAt, i18n.language)}</span>
                          </time>
                        </div>
                      </a>
                      {unread && (
                        <div className="cz-feed-actions">
                          <ActionButton
                            variant="secondary"
                            disabled={markingId === item.notificationId}
                            onClick={() => void handleMarkRead(item)}
                          >
                            <Check size={14} aria-hidden />
                            <span>{markingId === item.notificationId ? t('markingRead') : t('markAsRead')}</span>
                          </ActionButton>
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            </section>
          ))}

          {error && (
            <div className="load-more-error">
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
            </div>
          )}

          {nextCursor && (
            <div className="load-more-wrap">
              <ActionButton
                variant="secondary"
                disabled={loadingMore}
                onClick={() => void loadPage(nextCursor)}
              >
                {loadingMore ? t('loadingMoreCases') : t('loadMoreNotifications')}
              </ActionButton>
            </div>
          )}
        </>
      )}
    </div>
  )
}
