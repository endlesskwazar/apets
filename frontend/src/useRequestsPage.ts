import { useNavigate, useSearch } from '@tanstack/react-router'
import { useCallback, useEffect, useMemo, useState } from 'react'

import {
  api,
  type RequestListParams,
  type RequestSortColumn,
  type RequestsPage,
} from './api'

export type RequestFilters = {
  workspaceId: string
  model: string
  providerId: string
  routeId: string
  status: '' | 'success' | 'error'
  start: string
  end: string
}

export const emptyRequestFilters: RequestFilters = {
  workspaceId: '',
  model: '',
  providerId: '',
  routeId: '',
  status: '',
  start: '',
  end: '',
}

export type RequestSort = {
  column: NonNullable<RequestListParams['sort']>
  order: 'asc' | 'desc'
}

export const defaultRequestSort: RequestSort = {
  column: 'created_at',
  order: 'desc',
}

export type RequestListState = {
  page: number
  pageSize: number
  filters: RequestFilters
  sort: RequestSort
}

export type RequestsSearch = {
  page?: number
  pageSize?: number
  sort?: RequestSortColumn
  order?: 'asc' | 'desc'
  workspaceId?: string
  model?: string
  providerId?: string
  routeId?: string
  status?: 'success' | 'error'
  start?: string
  end?: string
}

const SORT_COLUMNS: RequestSortColumn[] = [
  'created_at',
  'model',
  'provider_id',
  'status',
  'latency_ms',
  'first_token_ms',
  'tokens_per_sec',
  'tokens',
]

const PAGE_SIZES = [25, 50, 100, 250]

/** Reads pagination, sort and filters from the URL, dropping unknown values. */
export function validateRequestsSearch(search: Record<string, unknown>): RequestsSearch {
  const next: RequestsSearch = {}
  const page = Number(search.page)
  if (Number.isInteger(page) && page > 1) next.page = page
  const pageSize = Number(search.pageSize)
  if (PAGE_SIZES.includes(pageSize) && pageSize !== 50) next.pageSize = pageSize
  if (
    typeof search.sort === 'string' &&
    SORT_COLUMNS.includes(search.sort as RequestSortColumn) &&
    search.sort !== 'created_at'
  ) {
    next.sort = search.sort as RequestSortColumn
  }
  if (search.order === 'asc' || search.order === 'desc') {
    if (search.order !== 'desc') next.order = search.order
  }
  for (const key of ['workspaceId', 'model', 'providerId', 'routeId', 'start', 'end'] as const) {
    const value = search[key]
    if (typeof value === 'string' && value.length > 0) next[key] = value
  }
  if (search.status === 'success' || search.status === 'error') next.status = search.status
  return next
}

function compactSearch(search: RequestsSearch): RequestsSearch {
  return validateRequestsSearch(search as Record<string, unknown>)
}

/**
 * Owns the pagination/filter/sort state of the requests sub-page in the URL
 * and fetches the matching page from the API whenever it changes.
 */
export function useRequestsPage() {
  const navigate = useNavigate()
  const search = useSearch({ strict: false }) as RequestsSearch

  const page = search.page ?? 1
  const pageSize = search.pageSize ?? 50
  const sort = useMemo<RequestSort>(
    () => ({
      column: search.sort ?? defaultRequestSort.column,
      order: search.order ?? defaultRequestSort.order,
    }),
    [search.sort, search.order],
  )
  const filters = useMemo<RequestFilters>(
    () => ({
      workspaceId: search.workspaceId ?? '',
      model: search.model ?? '',
      providerId: search.providerId ?? '',
      routeId: search.routeId ?? '',
      status: search.status ?? '',
      start: search.start ?? '',
      end: search.end ?? '',
    }),
    [
      search.workspaceId,
      search.model,
      search.providerId,
      search.routeId,
      search.status,
      search.start,
      search.end,
    ],
  )

  const [data, setData] = useState<RequestsPage | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [reloadToken, setReloadToken] = useState(0)

  const updateSearch = useCallback(
    (patch: Record<string, unknown>) => {
      void navigate({
        to: '/usage/requests',
        search: (previous: RequestsSearch) =>
          compactSearch({ ...previous, ...patch } as RequestsSearch),
        replace: true,
      })
    },
    [navigate],
  )

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setError(null)

    const params: RequestListParams = {
      page,
      pageSize,
      sort: sort.column,
      order: sort.order,
    }
    if (filters.workspaceId) params.workspaceId = filters.workspaceId
    if (filters.model) params.model = filters.model
    if (filters.providerId) params.providerId = filters.providerId
    if (filters.routeId) params.routeId = filters.routeId
    if (filters.status) params.status = filters.status
    if (filters.start) params.start = new Date(filters.start).toISOString()
    if (filters.end) params.end = new Date(filters.end).toISOString()

    api.requests
      .page(params)
      .then((result) => {
        if (cancelled) return
        setData(result)
        setLoading(false)
      })
      .catch((cause: unknown) => {
        if (cancelled) return
        setError(cause instanceof Error ? cause.message : 'Could not load requests')
        setLoading(false)
      })

    return () => {
      cancelled = true
    }
  }, [page, pageSize, filters, sort, reloadToken])

  /** Any filter change resets to the first page. */
  const setFilters = useCallback(
    (patch: Partial<RequestFilters>) => {
      updateSearch({ ...patch, page: undefined })
    },
    [updateSearch],
  )

  const clearFilters = useCallback(() => {
    updateSearch({ ...emptyRequestFilters, page: undefined })
  }, [updateSearch])

  const setPage = useCallback(
    (next: number) => {
      updateSearch({ page: Math.max(1, next) })
    },
    [updateSearch],
  )

  const setPageSize = useCallback(
    (size: number) => {
      updateSearch({ pageSize: size, page: undefined })
    },
    [updateSearch],
  )

  /** Toggles the direction of a column, or switches to it ascending. */
  const toggleSort = useCallback(
    (column: RequestSort['column']) => {
      const order = sort.column === column && sort.order === 'asc' ? 'desc' : 'asc'
      updateSearch({ sort: column, order, page: undefined })
    },
    [sort.column, sort.order, updateSearch],
  )

  const retry = useCallback(() => {
    setReloadToken((value) => value + 1)
  }, [])

  const totalPages = useMemo(
    () => (data ? Math.max(1, Math.ceil(data.total / pageSize)) : 1),
    [data, pageSize],
  )

  return {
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
  }
}
