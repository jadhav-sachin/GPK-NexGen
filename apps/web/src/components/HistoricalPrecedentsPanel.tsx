import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { History, Search } from 'lucide-react'
import type { RouteResponse } from '@nivaran/contracts'
import { ActionButton } from './ActionButton'
import { EmptyState } from './EmptyState'
import { Field } from './Field'
import { LoadingState } from './LoadingState'
import { StatePanel } from './StatePanel'
import { StatusLabel } from './StatusLabel'
import { callApi, errorKeyForCode } from '../lib/api'
import { useAuth } from '../lib/auth'
import type { LocaleKey } from '../lib/locale'

type PrecedentItem = RouteResponse<'history'>['data'][number]

export function HistoricalPrecedentsPanel({
  defaultQuery,
  categoryId,
}: {
  defaultQuery: string
  categoryId: string | null
}) {
  const { t } = useTranslation()
  const { accessToken } = useAuth()
  const [query, setQuery] = useState(defaultQuery)
  const [items, setItems] = useState<PrecedentItem[]>([])
  const [loading, setLoading] = useState(false)
  const [searchedOnce, setSearchedOnce] = useState(false)
  const [error, setError] = useState<{ key: LocaleKey; requestId?: string | undefined } | null>(null)

  const runSearch = useCallback(
    async (searchQuery: string) => {
      const trimmed = searchQuery.trim()
      if (!accessToken || !trimmed) return
      setLoading(true)
      setError(null)
      const res = await callApi({
        route: 'history',
        token: accessToken,
        input: {
          query: trimmed.slice(0, 200),
          ...(categoryId ? { categoryId } : {}),
          limit: 5,
        },
      })
      setLoading(false)
      setSearchedOnce(true)
      if (!res.ok) {
        setError({ key: errorKeyForCode(res.code), requestId: res.requestId })
        return
      }
      setItems(res.data.data)
    },
    [accessToken, categoryId],
  )

  useEffect(() => {
    setQuery(defaultQuery)
    if (defaultQuery.trim()) {
      void runSearch(defaultQuery)
    }
  }, [defaultQuery, runSearch])

  function onSubmit(e: FormEvent) {
    e.preventDefault()
    void runSearch(query)
  }

  return (
    <section className="detail-card" aria-labelledby="precedents-heading">
      <div className="detail-card-head">
        <div>
          <h2 id="precedents-heading">
            <History size={16} aria-hidden="true" style={{ marginRight: 6, verticalAlign: 'text-bottom' }} />
            {t('precedentsTitle')}
          </h2>
          <p className="field-hint">{t('precedentsSubtitle')}</p>
        </div>
      </div>

      <form onSubmit={onSubmit} className="inline-actions" style={{ alignItems: 'flex-end', gap: 10 }}>
        <div style={{ flex: 1, minWidth: 200 }}>
          <Field htmlFor="precedents-search" label={t('precedentsSearchLabel')}>
            <input
              id="precedents-search"
              type="text"
              value={query}
              onChange={e => setQuery(e.target.value)}
              maxLength={200}
            />
          </Field>
        </div>
        <ActionButton type="submit" variant="secondary" disabled={loading || !query.trim()}>
          <Search size={14} aria-hidden="true" />
          {t('precedentsSearchAction')}
        </ActionButton>
      </form>

      {loading && <LoadingState label={t('pending')} />}
      {error && (
        <StatePanel
          tone="error"
          message={t(error.key)}
          requestId={error.requestId}
          referenceLabel={t('reference')}
          action={
            <ActionButton type="button" variant="secondary" onClick={() => void runSearch(query)}>
              {t('tryAgain')}
            </ActionButton>
          }
        />
      )}
      {!loading && !error && searchedOnce && items.length === 0 && (
        <EmptyState icon={<History size={22} />} title={t('precedentsEmpty')} />
      )}
      {!loading && !error && items.length > 0 && (
        <ul className="precedents-list" style={{ listStyle: 'none', padding: 0, margin: '12px 0 0', display: 'grid', gap: 10 }}>
          {items.map(item => (
            <li
              key={item.sourceId}
              style={{
                border: '1px solid var(--border-subtle, #e4dff0)',
                borderRadius: 10,
                padding: '10px 12px',
                background: 'var(--surface-subtle, #faf9fc)',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', marginBottom: 4 }}>
                <span className="mono" style={{ fontSize: 12, fontWeight: 600 }}>
                  {item.sourceId}
                </span>
                <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                  <StatusLabel
                    tone={item.retrieval === 'VECTOR' ? 'action' : 'neutral'}
                    label={item.retrieval === 'VECTOR' ? t('precedentsRetrievalVector') : t('precedentsRetrievalKeyword')}
                  />
                  {item.similarity !== null && (
                    <span className="meta-muted" style={{ fontSize: 12 }}>
                      {t('precedentsSimilarity')}: {Math.round(item.similarity * 100)}%
                    </span>
                  )}
                </div>
              </div>
              <p style={{ margin: 0, fontSize: 13 }}>{item.snippet}</p>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
