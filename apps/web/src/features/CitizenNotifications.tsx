import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowRight, Bell, Check, Inbox } from 'lucide-react'
import type { Notification } from '@nivaran/contracts'
import { ActionButton } from '../components/ActionButton'
import { EmptyState } from '../components/EmptyState'
import { LoadingState } from '../components/LoadingState'
import { StatePanel } from '../components/StatePanel'
import { callApi, errorKeyForCode } from '../lib/api'
import { useAuth } from '../lib/auth'
import type { LocaleKey } from '../lib/locale'
import { AppLink } from '../lib/router'

function notifTextKey(key: Notification['key']): LocaleKey {
  return `notif_${key.replace('.', '_')}` as LocaleKey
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
  const [error, setError] = useState<{ key: LocaleKey; requestId?: string | undefined; isAppend?: boolean } | null>(null)
  const [actionError, setActionError] = useState<{ key: LocaleKey; requestId?: string | undefined } | null>(null)
  const retryKeysRef = useRef<Map<string, string>>(new Map())
  const activeAbortRef = useRef<AbortController | null>(null)

  const dateTimeFormatter = useMemo(
    () => new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium', timeStyle: 'short' }),
    [i18n.language],
  )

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
    // Reuse stable idempotencyKey per notificationId+version across network retries.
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
  }

  return (
    <div className="citizen-view">
      <div className="view-header">
        <div>
          <h1>{t('notificationsTitle')}</h1>
          <p className="demo-banner">{t('notificationsSubtitle')}</p>
        </div>
      </div>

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

      {!loading && items.length > 0 && (
        <>
          <ul className="notif-list">
            {items.map(item => {
              const unread = item.readAt === null
              return (
                <li
                  key={item.notificationId}
                  className={unread ? 'notif-card unread' : 'notif-card'}
                >
                  <div className="notif-card-top">
                    <span className="notif-badge" data-unread={unread}>
                      {unread ? <Bell size={14} aria-hidden /> : <Check size={14} aria-hidden />}
                      <span>{unread ? t('notificationUnreadLabel') : t('notificationReadLabel')}</span>
                    </span>
                    <time className="case-row-meta tabular" dateTime={item.createdAt}>
                      {dateTimeFormatter.format(new Date(item.createdAt))}
                    </time>
                  </div>
                  <p className="notif-body">{t(notifTextKey(item.key))}</p>
                  <div className="notif-meta">
                    <span>{t('notificationChannelLabel')}</span>
                    {item.parameters.resolutionVersion !== undefined && (
                      <span className="tabular">
                        {t('resolutionVersionLabel')}: {item.parameters.resolutionVersion}
                      </span>
                    )}
                  </div>
                  <div className="notif-actions">
                    <AppLink
                      to={`/citizen/grievances/${item.parameters.grievanceId}`}
                      navigate={navigate}
                      className="section-link"
                    >
                      <span>{t('notificationOpenCase')}</span>
                      <ArrowRight size={15} aria-hidden />
                    </AppLink>
                    {unread && (
                      <ActionButton
                        variant="secondary"
                        disabled={markingId === item.notificationId}
                        onClick={() => void handleMarkRead(item)}
                      >
                        {markingId === item.notificationId ? t('markingRead') : t('markAsRead')}
                      </ActionButton>
                    )}
                  </div>
                </li>
              )
            })}
          </ul>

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
