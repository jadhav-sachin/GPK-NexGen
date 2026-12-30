import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { WorkOrderHistoryItem } from '@nivaran/contracts'
import { LoadingState } from './LoadingState'
import { StatePanel } from './StatePanel'
import { callApi, errorKeyForCode } from '../lib/api'
import type { LocaleKey } from '../lib/locale'

export function WorkOrderHistoryPanel({
  grievanceId,
  accessToken,
  refreshKey = 0,
}: {
  grievanceId: string
  accessToken: string | null
  refreshKey?: number
}) {
  const { t, i18n } = useTranslation()
  const [orders, setOrders] = useState<WorkOrderHistoryItem[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<{ key: LocaleKey; requestId?: string | undefined } | null>(null)

  const loadOrders = useCallback(async () => {
    if (!accessToken) return
    setLoading(true)
    setError(null)
    const res = await callApi({ route: 'grievanceWorkOrders', params: { id: grievanceId }, token: accessToken })
    setLoading(false)
    if (!res.ok) {
      setError({ key: errorKeyForCode(res.code), requestId: res.requestId })
      return
    }
    setOrders(res.data.data)
  }, [accessToken, grievanceId])

  useEffect(() => {
    void loadOrders()
  }, [loadOrders, refreshKey])

  const dtFmt = new Intl.DateTimeFormat(i18n.language, { dateStyle: 'short', timeStyle: 'short' })

  return (
    <section className="detail-card" aria-labelledby="ext-wo-heading">
      <h2 id="ext-wo-heading">{t('extWorkOrdersTitle')}</h2>

      {error && (
        <StatePanel tone="error" message={t(error.key)} requestId={error.requestId} referenceLabel={t('reference')} />
      )}

      {loading ? (
        <LoadingState label={t('extWorkOrdersTitle')} rows={2} />
      ) : orders.length === 0 ? (
        <p className="detail-empty-timeline">{t('extWorkOrdersEmpty')}</p>
      ) : (
        <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'grid', gap: '0.5rem', fontSize: '0.85rem' }}>
          {orders.map(order => (
            <li key={order.workOrderId} style={{ padding: '0.5rem 0.65rem', border: '1px solid var(--border)', borderRadius: '6px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: '0.5rem' }}>
                <strong>{order.action}</strong>
                <span>{order.status}</span>
              </div>
              <div style={{ opacity: 0.85 }}>
                {order.dispatchChannel} · {dtFmt.format(new Date(order.createdAt))}
              </div>
              {order.receipt && (
                <div style={{ opacity: 0.9, marginTop: '0.2rem' }}>
                  {t('extWorkOrderReceiptLabel')}: <code>{order.receipt.receiptId.slice(0, 8)}</code> · {order.receipt.outcome}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
