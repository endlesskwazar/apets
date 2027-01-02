import { createFileRoute } from '@tanstack/react-router'

import { ChevronLeftIcon, ChevronRightIcon } from '@/components/icons'
import { Card, CardHead, PageHeader, Pill, statusTone } from '@/components/ui'
import { formatWhen } from '@/lib'
import { useStore } from '@/store'
import { useTheme } from '@/theme'
import {
  useRequestsPage,
  validateRequestsSearch,
  type RequestSort,
} from '@/useRequestsPage'

export const Route = createFileRoute('/usage/requests')({
  validateSearch: validateRequestsSearch,
  component: RequestsListPage,
})

const PAGE_SIZES = [25, 50, 100, 250] as const

type SortableColumn = {
  label: string
  column: RequestSort['column']
  numeric?: boolean
  className?: string
}

const COLUMNS: SortableColumn[] = [
  { label: 'Time', column: 'created_at' },
  { label: 'Model', column: 'model' },
  { label: 'Provider', column: 'provider_id' },
  { label: 'Status', column: 'status' },
  { label: 'Latency', column: 'latency_ms', numeric: true },
  { label: 'TTFT', column: 'first_token_ms', numeric: true, className: 'hide-sm' },
  { label: 'Tok/s', column: 'tokens_per_sec', numeric: true, className: 'hide-sm' },
  { label: 'Tokens', column: 'tokens', numeric: true, className: 'hide-sm' },
]

function SortHeader({
  label,
  column,
  numeric,
  className,
  active,
  direction,
  onSort,
}: {
  label: string
  column: RequestSort['column']
  numeric?: boolean
  className?: string
  active: boolean
  direction: 'asc' | 'desc'
  onSort: (column: RequestSort['column']) => void
}) {
  return (
    <th
      className={[numeric ? 'num' : null, className].filter(Boolean).join(' ') || undefined}
      aria-sort={active ? (direction === 'asc' ? 'ascending' : 'descending') : 'none'}
    >
      <button
        type="button"
        className={`th-sort${active ? ' is-active' : ''}`}
        onClick={() => onSort(column)}
        title={`Sort by ${label.toLowerCase()}`}
      >
        {label}
        <span className="sort-arrow" aria-hidden="true">
          {active ? (direction === 'asc' ? '↑' : '↓') : '↕'}
        </span>
      </button>
    </th>
  )
}

function RequestsListPage() {
  const { workspaces, providers, models, routes } = useStore()
  const { colors } = useTheme()
  const {
    page,
    pageSize,
    filters,
    sort,
    data,
    loading,
    error,
    totalPages,
    setFilters,
    clearFilters,
    setPage,
    setPageSize,
    toggleSort,
    retry,
  } = useRequestsPage()

  const providerById = new Map(providers.map((provider) => [provider.id, provider]))
  const routeById = new Map(routes.map((route) => [route.id, route]))

  const hasFilters =
    filters.workspaceId !== '' ||
    filters.model !== '' ||
    filters.providerId !== '' ||
    filters.routeId !== '' ||
    filters.status !== '' ||
    filters.start !== '' ||
    filters.end !== ''

  return (
    <>
      <PageHeader title="Requests" />

      <Card className="requests-card">
        <CardHead
          title="Request log"
          action={
            hasFilters ? (
              <button type="button" className="btn btn-ghost btn-sm" onClick={clearFilters}>
                Clear filters
              </button>
            ) : null
          }
        />

        <div className="requests-filters">
          <select
            className="select-mini"
            value={filters.workspaceId}
            onChange={(event) => setFilters({ workspaceId: event.target.value })}
            aria-label="Filter by workspace"
          >
            <option value="">All workspaces</option>
            {workspaces.map((workspace) => (
              <option key={workspace.id} value={workspace.id}>
                {workspace.name}
              </option>
            ))}
          </select>

          <select
            className="select-mini"
            value={filters.model}
            onChange={(event) => setFilters({ model: event.target.value })}
            aria-label="Filter by model"
          >
            <option value="">All models</option>
            {models.map((model) => (
              <option key={model.id} value={model.id}>
                {model.name}
              </option>
            ))}
          </select>

          <select
            className="select-mini"
            value={filters.providerId}
            onChange={(event) => setFilters({ providerId: event.target.value })}
            aria-label="Filter by provider"
          >
            <option value="">All providers</option>
            {providers.map((provider) => (
              <option key={provider.id} value={provider.id}>
                {provider.name}
              </option>
            ))}
          </select>

          <select
            className="select-mini"
            value={filters.routeId}
            onChange={(event) => setFilters({ routeId: event.target.value })}
            aria-label="Filter by smart route"
          >
            <option value="">All routes</option>
            {routes.map((route) => (
              <option key={route.id} value={route.id}>
                {route.name}
              </option>
            ))}
          </select>

          <select
            className="select-mini"
            value={filters.status}
            onChange={(event) =>
              setFilters({ status: event.target.value as '' | 'success' | 'error' })
            }
            aria-label="Filter by status"
          >
            <option value="">All statuses</option>
            <option value="success">Success</option>
            <option value="error">Error</option>
          </select>

          <label className="requests-date">
            <span>From</span>
            <input
              type="datetime-local"
              value={filters.start}
              onChange={(event) => setFilters({ start: event.target.value })}
              aria-label="Start of time range"
            />
          </label>
          <label className="requests-date">
            <span>To</span>
            <input
              type="datetime-local"
              value={filters.end}
              onChange={(event) => setFilters({ end: event.target.value })}
              aria-label="End of time range"
            />
          </label>
        </div>

        <div className="table-scroll">
          <table className="table">
            <thead>
              <tr>
                {COLUMNS.map((column) => (
                  <SortHeader
                    key={column.column}
                    label={column.label}
                    column={column.column}
                    numeric={column.numeric}
                    className={column.className}
                    active={sort.column === column.column}
                    direction={sort.order}
                    onSort={toggleSort}
                  />
                ))}
                <th className="hide-sm">Route</th>
              </tr>
            </thead>
            <tbody>
              {error ? (
                <tr>
                  <td colSpan={9} className="empty-row">
                    <span role="alert">{error}</span>{' '}
                    <button type="button" className="btn btn-sm" onClick={retry}>
                      Retry
                    </button>
                  </td>
                </tr>
              ) : loading && !data ? (
                Array.from({ length: 7 }, (_, row) => (
                  <tr key={`skeleton-${row}`} className="skeleton-row" aria-hidden="true">
                    {Array.from({ length: 9 }, (_, cell) => (
                      <td key={cell}>
                        <span className="skeleton-bar" />
                      </td>
                    ))}
                  </tr>
                ))
              ) : !data || data.items.length === 0 ? (
                <tr>
                  <td colSpan={9} className="empty-row">
                    {hasFilters
                      ? 'No requests match the current filters.'
                      : 'No requests recorded yet.'}
                  </td>
                </tr>
              ) : (
                data.items.map((request) => {
                  const provider = providerById.get(request.providerId)
                  const route = request.routeId ? routeById.get(request.routeId) : null
                  return (
                    <tr key={request.id}>
                      <td>
                        <span className="faint">{formatWhen(request.time)}</span>
                      </td>
                      <td>{request.model}</td>
                      <td>
                        <span className="provider-inline">
                          <i
                            style={{
                              background: provider?.color ?? colors.providerFallback,
                            }}
                          />
                          {provider?.name ?? request.providerId}
                        </span>
                      </td>
                      <td>
                        <Pill tone={statusTone(request.status)} dot>
                          {request.status}
                        </Pill>
                      </td>
                      <td className="num">
                        {request.latencyMs ? `${request.latencyMs} ms` : '—'}
                      </td>
                      <td className="num hide-sm">
                        {request.firstTokenMs ? `${request.firstTokenMs} ms` : '—'}
                      </td>
                      <td className="num hide-sm">
                        {request.tokensPerSec ? request.tokensPerSec.toFixed(1) : '—'}
                      </td>
                      <td className="num hide-sm">
                        {request.tokens ? request.tokens.toLocaleString() : '—'}
                      </td>
                      <td className="hide-sm">{route ? route.name : '—'}</td>
                    </tr>
                  )
                })
              )}
            </tbody>
          </table>
        </div>

        <div className="requests-footer">
          <div className="requests-page-size">
            <label>
              <span>Per page</span>
              <select
                className="select-mini"
                value={pageSize}
                onChange={(event) => setPageSize(Number(event.target.value))}
                aria-label="Rows per page"
              >
                {PAGE_SIZES.map((size) => (
                  <option key={size} value={size}>
                    {size}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="requests-pagination">
            <button
              type="button"
              className="icon-btn"
              aria-label="Previous page"
              disabled={page <= 1 || loading}
              onClick={() => setPage(page - 1)}
            >
              <ChevronLeftIcon size={16} />
            </button>
            <span className="requests-page-indicator">
              Page {page} of {totalPages}
            </span>
            <button
              type="button"
              className="icon-btn"
              aria-label="Next page"
              disabled={page >= totalPages || loading}
              onClick={() => setPage(page + 1)}
            >
              <ChevronRightIcon size={16} />
            </button>
          </div>
        </div>
      </Card>
    </>
  )
}
