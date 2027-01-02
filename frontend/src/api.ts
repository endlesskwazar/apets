// Typed client for the apets gateway API. Requests go to /api, which Vite
// proxies to the Go backend in development; set VITE_API_BASE to point
// elsewhere.

import type {
  ApiKey,
  CreatedApiKey,
  Health,
  Model,
  Provider,
  RequestLog,
  RouteAttempt,
  RouteLive,
  RouteRules,
  RouteStrategy,
  SmartRoute,
  Workspace,
} from './mock'

const BASE = (import.meta.env.VITE_API_BASE as string | undefined)?.replace(/\/+$/, '') ?? ''

export type UsageSummary = {
  requests: number
  tokens: number
  spend: number
  avgLatencyMs: number
  avgFirstTokenMs: number
  avgTokensPerSec: number
}

export type UsageSeries = {
  requests: number[]
  tokens: number[]
  spend: number[]
  latency: number[]
  firstToken: number[]
  tokensPerSec: number[]
}

/** One calendar cell: ``date`` is ``YYYY-MM-DD`` in UTC. */
export type UsageDay = { date: string; requests: number }

export type UsageTopModel = {
  model: string
  name: string
  providerId: string
  requests24h: number
  /** Of ``requests24h``, the ones served as a target of a smart route. */
  routedRequests24h: number
}

export type UsageReport = {
  days: number
  summary: UsageSummary
  series: UsageSeries
  calendar: UsageDay[]
  topModels: UsageTopModel[]
}

export type ProviderInput = {
  name: string
  baseUrl: string
  apiKey?: string
  color?: string
  workspaceIds?: string[]
}

export type RequestSortColumn =
  | 'created_at'
  | 'model'
  | 'provider_id'
  | 'status'
  | 'latency_ms'
  | 'first_token_ms'
  | 'tokens_per_sec'
  | 'tokens'

export type RequestListParams = {
  page: number
  pageSize: number
  workspaceId?: string
  model?: string
  providerId?: string
  routeId?: string
  /** "success" (status < 400) or "error" (status >= 400). */
  status?: 'success' | 'error'
  /** RFC 3339 timestamps. */
  start?: string
  end?: string
  sort?: RequestSortColumn
  order?: 'asc' | 'desc'
}

/** The paged envelope returned by /api/requests when ?page= is present. */
export type RequestsPage = {
  items: RequestLog[]
  total: number
  page: number
  pageSize: number
}

export type ProviderPatch = {
  name?: string
  baseUrl?: string
  apiKey?: string
  color?: string
  health?: Health
}

export type ModelInput = {
  id: string
  name: string
  providerId: string
  context: number
  inputPrice: number
  outputPrice: number
  /** USD per 1M cached input tokens; 0 when the provider publishes none. */
  cachedPrice: number
  capabilities?: string[]
  workspaceIds?: string[]
}

export type ModelPatch = Omit<ModelInput, 'workspaceIds'>

/** A model as the provider itself reports it, before it enters the catalog. */
export type UpstreamModel = {
  id: string
  name: string
  context: number
  inputPrice: number
  outputPrice: number
  /** USD per 1M cached input tokens; 0 when the provider publishes none. */
  cachedPrice: number
  capabilities: string[]
}

export type UpstreamCatalog = {
  providerId: string
  count: number
  models: UpstreamModel[]
}

export type WorkspaceInput = { name: string; slug?: string; budget?: number }

export type RouteInput = {
  name: string
  workspaceId: string
  targets: string[]
  strategy?: RouteStrategy
  rules?: Partial<RouteRules>
  cooldownSeconds?: number
  enabled?: boolean
}

export type RoutePatch = Partial<Omit<RouteInput, 'workspaceId'>>

export class ApiError extends Error {
  readonly status: number

  constructor(status: number, message: string) {
    super(message)
    this.name = 'ApiError'
    this.status = status
  }
}

type CallInit = Omit<RequestInit, 'body'> & { body?: unknown }

async function call<T>(path: string, init: CallInit = {}): Promise<T> {
  const { body, headers, ...rest } = init
  const response = await fetch(`${BASE}${path}`, {
    ...rest,
    headers:
      body === undefined
        ? headers
        : { 'content-type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  })

  if (!response.ok) {
    let message = `request failed with ${response.status}`
    try {
      const payload = (await response.json()) as { error?: unknown }
      if (typeof payload.error === 'string') message = payload.error
    } catch {
      /* error body was not JSON */
    }
    throw new ApiError(response.status, message)
  }

  if (response.status === 204) return undefined as T
  return (await response.json()) as T
}

const seg = encodeURIComponent

export const api = {
  providers: {
    list: () => call<Provider[]>('/api/providers'),
    create: (input: ProviderInput) =>
      call<Provider>('/api/providers', { method: 'POST', body: input }),
    update: (id: string, patch: ProviderPatch) =>
      call<Provider>(`/api/providers/${seg(id)}`, { method: 'PATCH', body: patch }),
    remove: (id: string) =>
      call<void>(`/api/providers/${seg(id)}`, { method: 'DELETE' }),
    /** Reads `{baseUrl}/models` upstream with the stored key. */
    upstreamModels: (id: string) =>
      call<UpstreamCatalog>(`/api/providers/${seg(id)}/upstream-models`),
  },
  models: {
    list: () => call<Model[]>('/api/models'),
    create: (input: ModelInput) =>
      call<Model>('/api/models', { method: 'POST', body: input }),
    update: (id: string, patch: ModelPatch) =>
      call<Model>(`/api/models/${seg(id)}`, { method: 'PATCH', body: patch }),
    remove: (id: string) => call<void>(`/api/models/${seg(id)}`, { method: 'DELETE' }),
  },
  workspaces: {
    list: () => call<Workspace[]>('/api/workspaces'),
    create: (input: WorkspaceInput) =>
      call<Workspace>('/api/workspaces', { method: 'POST', body: input }),
    update: (id: string, patch: { name?: string; slug?: string; budget?: number; enabled?: boolean }) =>
      call<Workspace>(`/api/workspaces/${seg(id)}`, { method: 'PATCH', body: patch }),
    remove: (id: string) =>
      call<void>(`/api/workspaces/${seg(id)}`, { method: 'DELETE' }),
    enableProvider: (id: string, providerId: string) =>
      call<Workspace>(`/api/workspaces/${seg(id)}/providers/${seg(providerId)}`, {
        method: 'PUT',
      }),
    disableProvider: (id: string, providerId: string) =>
      call<Workspace>(`/api/workspaces/${seg(id)}/providers/${seg(providerId)}`, {
        method: 'DELETE',
      }),
    setProviderModels: (id: string, providerId: string, enabled: boolean) =>
      call<Workspace>(
        `/api/workspaces/${seg(id)}/providers/${seg(providerId)}/models`,
        { method: 'PUT', body: { enabled } },
      ),
    enableModel: (id: string, modelId: string) =>
      call<Workspace>(`/api/workspaces/${seg(id)}/models/${seg(modelId)}`, {
        method: 'PUT',
      }),
    disableModel: (id: string, modelId: string) =>
      call<Workspace>(`/api/workspaces/${seg(id)}/models/${seg(modelId)}`, {
        method: 'DELETE',
      }),
  },
  keys: {
    /** All keys, or one workspace's keys. The secret is never included. */
    list: (workspaceId?: string) =>
      call<ApiKey[]>(
        `/api/keys${workspaceId ? `?workspaceId=${seg(workspaceId)}` : ''}`,
      ),
    /** The only response that carries the plaintext secret. */
    create: (workspaceId: string, name: string) =>
      call<CreatedApiKey>('/api/keys', {
        method: 'POST',
        body: { workspaceId, name },
      }),
    update: (id: string, patch: { name?: string }) =>
      call<ApiKey>(`/api/keys/${seg(id)}`, { method: 'PATCH', body: patch }),
    /** Revoking deletes the hash, so the secret stops resolving immediately. */
    remove: (id: string) => call<void>(`/api/keys/${seg(id)}`, { method: 'DELETE' }),
  },
  routes: {
    list: (workspaceId?: string) =>
      call<SmartRoute[]>(
        `/api/routes${workspaceId ? `?workspaceId=${seg(workspaceId)}` : ''}`,
      ),
    create: (input: RouteInput) =>
      call<SmartRoute>('/api/routes', { method: 'POST', body: input }),
    update: (id: string, patch: RoutePatch) =>
      call<SmartRoute>(`/api/routes/${seg(id)}`, { method: 'PATCH', body: patch }),
    remove: (id: string) => call<void>(`/api/routes/${seg(id)}`, { method: 'DELETE' }),
    live: (workspaceId?: string) =>
      call<RouteLive[]>(
        `/api/routes/live${workspaceId ? `?workspaceId=${seg(workspaceId)}` : ''}`,
      ),
    attempts: (workspaceId?: string, routeId?: string, limit = 200) => {
      const params = new URLSearchParams({ limit: String(limit) })
      if (workspaceId) params.set('workspaceId', workspaceId)
      if (routeId) params.set('routeId', routeId)
      return call<RouteAttempt[]>(`/api/routes/attempts?${params.toString()}`)
    },
  },
  requests: {
    list: (limit = 100) => call<RequestLog[]>(`/api/requests?limit=${limit}`),
    page: (params: RequestListParams) => {
      const query = new URLSearchParams({
        page: String(params.page),
        pageSize: String(params.pageSize),
      })
      if (params.workspaceId) query.set('workspaceId', params.workspaceId)
      if (params.model) query.set('model', params.model)
      if (params.providerId) query.set('providerId', params.providerId)
      if (params.routeId) query.set('routeId', params.routeId)
      if (params.status) query.set('status', params.status)
      if (params.start) query.set('start', params.start)
      if (params.end) query.set('end', params.end)
      if (params.sort) query.set('sort', params.sort)
      if (params.order) query.set('order', params.order)
      return call<RequestsPage>(`/api/requests?${query.toString()}`)
    },
  },
  usage: {
    report: (days = 30) => call<UsageReport>(`/api/usage?days=${days}`),
  },
}
