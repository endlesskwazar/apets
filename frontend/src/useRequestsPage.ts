import { useCallback, useEffect, useMemo, useState } from 'react'

import {
  api,
  type RequestListParams,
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

/**
 * Owns the local pagination/filter/sort state of the requests sub-page and
 * fetches the matching page from the API whenever it changes. This state is
 * deliberately outside the global store: the store's 5s polling snapshot
 * keeps serving Overview, while this hook's data lives and dies with the page.
 */
export function useRequestsPage() {
  const [state, setState] = useState<RequestListState>({
    page: 1,
    pageSize: 50,
    filters: emptyRequestFilters,
    sort: defaultRequestSort,
  })
  const [data, setData] = useState<RequestsPage | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [reloadToken, setReloadToken] = useState(0)

  const { page, pageSize, filters, sort } = state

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
  const setFilters = useCallback((patch: Partial<RequestFilters>) => {
    setState((current) => ({
      ...current,
      page: 1,
      filters: { ...current.filters, ...patch },
    }))
  }, [])

  const clearFilters = useCallback(() => {
    setState((current) => ({ ...current, page: 1, filters: emptyRequestFilters }))
  }, [])

  const setPage = useCallback((next: number) => {
    setState((current) => ({ ...current, page: Math.max(1, next) }))
  }, [])

  const setPageSize = useCallback((size: number) => {
    setState((current) => ({ ...current, page: 1, pageSize: size }))
  }, [])

  /** Toggles the direction of a column, or switches to it ascending. */
  const toggleSort = useCallback((column: RequestSort['column']) => {
    setState((current) => ({
      ...current,
      page: 1,
      sort:
        current.sort.column === column
          ? { column, order: current.sort.order === 'asc' ? 'desc' : 'asc' }
          : { column, order: 'asc' },
    }))
  }, [])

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
