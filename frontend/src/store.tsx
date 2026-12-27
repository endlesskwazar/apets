import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'

import { api, type UpstreamModel, type UsageDay, type UsageReport } from './api'
import type {
  ApiKey,
  CreatedApiKey,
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

export type NewProvider = {
  name: string
  baseUrl: string
  /** Stored server-side and never returned; only the mask comes back. */
  apiKey?: string
  /** Workspaces that should start routing to it. */
  workspaceIds: string[]
}
export type NewModel = {
  id: string
  name: string
  providerId: string
  context: number
  inputPrice: number
  outputPrice: number
  /** USD per 1M cached input tokens; 0 when the provider publishes none. */
  cachedPrice: number
  capabilities: string[]
  workspaceIds: string[]
}
export type ModelPatch = Omit<NewModel, 'workspaceIds'>
export type ProviderPatch = {
  name?: string
  baseUrl?: string
  /** Omitted or empty keeps the stored key; only the mask ever comes back. */
  apiKey?: string
  color?: string
}
export type NewRoute = {
  name: string
  workspaceId: string
  targets: string[]
  strategy: RouteStrategy
  rules: RouteRules
  cooldownSeconds: number
}
export type NewWorkspace = { name: string; slug: string }

export type ToastTone = 'success' | 'error'
export type ToastMessage = { text: string; tone: ToastTone }
export type LoadStatus = 'loading' | 'ready' | 'error'

type StoreValue = {
  workspaces: Workspace[]
  providers: Provider[]
  models: Model[]
  routes: SmartRoute[]
  /** Runtime cooldowns, round-robin cursors and last-24h counts, keyed by route id. */
  routeLive: Record<string, RouteLive>
  /** Recent failed upstream attempts behind smart routes, newest first. */
  routeAttempts: RouteAttempt[]
  /** Proxy credentials, each scoped to one workspace. */
  keys: ApiKey[]
  requests: RequestLog[]
  /** Rolling 30-day report driving the Overview and Usage pages. */
  usage: UsageReport | null
  /** One entry per day for the last year, for the activity calendar. */
  calendar: UsageDay[]
  status: LoadStatus
  error: string | null
  reload: () => Promise<void>
  scope: string
  setScope: (scope: string) => void
  /** Global catalog mutations. Each resolves to whether the API accepted it. */
  addProvider: (input: NewProvider) => Promise<boolean>
  /** Edits global provider metadata; workspace enablement is untouched. */
  updateProvider: (id: string, patch: ProviderPatch) => Promise<boolean>
  addModel: (input: NewModel) => Promise<boolean>
  /** Adds several catalog entries, refreshing once at the end. */
  addModels: (inputs: NewModel[]) => Promise<boolean>
  /** The provider's own model list for the picker; rejects with the API message. */
  fetchUpstreamModels: (providerId: string) => Promise<UpstreamModel[]>
  /** Edits global metadata; workspace enablement is untouched (only remapped). */
  updateModel: (currentId: string, patch: ModelPatch) => Promise<boolean>
  /** Removes a model from the catalog, every workspace and every route chain. */
  removeModel: (id: string) => Promise<boolean>
  /** Per-workspace enablement of the shared catalog. */
  toggleWorkspaceProvider: (
    workspaceId: string,
    providerId: string,
  ) => Promise<boolean>
  setWorkspaceProviderModels: (
    workspaceId: string,
    providerId: string,
    enabled: boolean,
  ) => Promise<boolean>
  toggleWorkspaceModel: (workspaceId: string, modelId: string) => Promise<boolean>
  /** Smart routes are workspace-scoped chains of models. */
  toggleRoute: (id: string) => Promise<boolean>
  addRoute: (input: NewRoute) => Promise<boolean>
  updateRoute: (id: string, patch: Partial<NewRoute>) => Promise<boolean>
  removeRoute: (id: string) => Promise<boolean>
  addWorkspace: (input: NewWorkspace) => Promise<boolean>
  /** The workspace switch: a disabled workspace is refused by the proxy. */
  setWorkspaceEnabled: (workspaceId: string, enabled: boolean) => Promise<boolean>
  /**
   * Creates a key and resolves to it including the one-time secret, or null
   * when the API refused. The secret is never part of the store afterwards.
   */
  addKey: (workspaceId: string, name: string) => Promise<CreatedApiKey | null>
  removeKey: (id: string) => Promise<boolean>
  notify: (message: string, tone?: ToastTone) => void
  toast: ToastMessage | null
}

const StoreContext = createContext<StoreValue | null>(null)

export function StoreProvider({ children }: { children: ReactNode }) {
  const [workspaces, setWorkspaces] = useState<Workspace[]>([])
  const [providers, setProviders] = useState<Provider[]>([])
  const [models, setModels] = useState<Model[]>([])
  const [routes, setRoutes] = useState<SmartRoute[]>([])
  const [routeLive, setRouteLive] = useState<Record<string, RouteLive>>({})
  const [routeAttempts, setRouteAttempts] = useState<RouteAttempt[]>([])
  const [keys, setKeys] = useState<ApiKey[]>([])
  const [requests, setRequests] = useState<RequestLog[]>([])
  const [usage, setUsage] = useState<UsageReport | null>(null)
  const [calendar, setCalendar] = useState<UsageDay[]>([])
  const [status, setStatus] = useState<LoadStatus>('loading')
  const [error, setError] = useState<string | null>(null)
  const [scope, setScope] = useState('all')
  const [toast, setToast] = useState<ToastMessage | null>(null)
  const toastTimer = useRef<number | null>(null)

  const notify = useCallback((message: string, tone: ToastTone = 'success') => {
    setToast({ text: message, tone })
    if (toastTimer.current !== null) window.clearTimeout(toastTimer.current)
    toastTimer.current = window.setTimeout(() => setToast(null), 2800)
  }, [])

  /** One round trip for every list the UI renders. */
  const load = useCallback(async () => {
    const [
      nextWorkspaces,
      nextProviders,
      nextModels,
      nextRoutes,
      nextKeys,
      nextRequests,
      report,
      year,
      nextLive,
      nextAttempts,
    ] = await Promise.all([
      api.workspaces.list(),
      api.providers.list(),
      api.models.list(),
      api.routes.list(),
      api.keys.list(),
      api.requests.list(100),
      api.usage.report(30),
      api.usage.report(365),
      // Live state is optional: a transient failure keeps the last snapshot
      // instead of breaking the rest of the store refresh.
      api.routes.live().catch(() => null),
      api.routes.attempts().catch(() => null),
    ])

    setWorkspaces(nextWorkspaces)
    setProviders(nextProviders)
    setModels(nextModels)
    setRoutes(nextRoutes)
    setKeys(nextKeys)
    setRequests(nextRequests)
    setUsage(report)
    setCalendar(year.calendar)
    if (nextLive) {
      setRouteLive(
        Object.fromEntries(nextLive.map((item) => [item.routeId, item])),
      )
    }
    if (nextAttempts) setRouteAttempts(nextAttempts)
  }, [])

  const reload = useCallback(async () => {
    try {
      await load()
      setStatus('ready')
      setError(null)
    } catch (cause) {
      setStatus('error')
      setError(cause instanceof Error ? cause.message : 'Could not reach the API')
    }
  }, [load])

  useEffect(() => {
    void reload()
  }, [reload])

  // Proxied calls are recorded by the backend, not by this tab, so the store
  // has to re-read on its own — otherwise traffic that arrives while the page
  // is open never shows up. Poll only while the tab is visible, one round trip
  // at a time, and keep the last good snapshot if a tick fails.
  const polling = useRef(false)
  useEffect(() => {
    const tick = async () => {
      if (polling.current || document.visibilityState === 'hidden') return
      polling.current = true
      try {
        await load()
        setStatus('ready')
        setError(null)
      } catch {
        // Transient failure: keep rendering the previous snapshot.
      } finally {
        polling.current = false
      }
    }
    const timer = window.setInterval(() => void tick(), 5_000)
    const onVisibility = () => {
      if (document.visibilityState === 'visible') void tick()
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [load])

  // A workspace removed elsewhere must not stay selected.
  useEffect(() => {
    if (status !== 'ready') return
    if (scope !== 'all' && !workspaces.some((workspace) => workspace.id === scope)) {
      setScope('all')
    }
  }, [status, scope, workspaces])

  /** Run a mutation, then refresh from the server so derived state stays exact. */
  const run = useCallback(
    async (action: () => Promise<unknown>, failure: string) => {
      try {
        await action()
        await load()
        return true
      } catch (cause) {
        const detail = cause instanceof Error ? cause.message : 'request failed'
        notify(`${failure}: ${detail}`, 'error')
        return false
      }
    },
    [load, notify],
  )

  const addProvider = useCallback(
    (input: NewProvider) =>
      run(
        () =>
          api.providers.create({
            name: input.name,
            baseUrl: input.baseUrl,
            apiKey: input.apiKey || undefined,
            workspaceIds: input.workspaceIds,
          }),
        'Could not add provider',
      ),
    [run],
  )

  const updateProvider = useCallback(
    (id: string, patch: ProviderPatch) =>
      run(() => api.providers.update(id, patch), 'Could not update provider'),
    [run],
  )

  const addModel = useCallback(
    (input: NewModel) =>
      run(() => api.models.create(input), 'Could not add model'),
    [run],
  )

  const addModels = useCallback(
    async (inputs: NewModel[]) => {
      if (inputs.length === 0) return true
      try {
        for (const input of inputs) await api.models.create(input)
        await load()
        return true
      } catch (cause) {
        const detail = cause instanceof Error ? cause.message : 'request failed'
        notify(`Could not add models: ${detail}`, 'error')
        // Some may have landed before the failure; show what the server has.
        await load().catch(() => undefined)
        return false
      }
    },
    [load, notify],
  )

  const fetchUpstreamModels = useCallback(
    async (providerId: string) => (await api.providers.upstreamModels(providerId)).models,
    [],
  )

  const updateModel = useCallback(
    (currentId: string, patch: ModelPatch) =>
      run(() => api.models.update(currentId, patch), 'Could not update model'),
    [run],
  )

  const removeModel = useCallback(
    (id: string) => run(() => api.models.remove(id), 'Could not remove model'),
    [run],
  )

  const toggleWorkspaceProvider = useCallback(
    (workspaceId: string, providerId: string) => {
      const workspace = workspaces.find((item) => item.id === workspaceId)
      const enabled = workspace?.enabledProviders.includes(providerId) ?? false
      return run(
        () =>
          enabled
            ? api.workspaces.disableProvider(workspaceId, providerId)
            : api.workspaces.enableProvider(workspaceId, providerId),
        'Could not update provider access',
      )
    },
    [run, workspaces],
  )

  const setWorkspaceProviderModels = useCallback(
    (workspaceId: string, providerId: string, enabled: boolean) =>
      run(
        () => api.workspaces.setProviderModels(workspaceId, providerId, enabled),
        'Could not update model access',
      ),
    [run],
  )

  const toggleWorkspaceModel = useCallback(
    (workspaceId: string, modelId: string) => {
      const workspace = workspaces.find((item) => item.id === workspaceId)
      const enabled = workspace?.enabledModels.includes(modelId) ?? false
      return run(
        () =>
          enabled
            ? api.workspaces.disableModel(workspaceId, modelId)
            : api.workspaces.enableModel(workspaceId, modelId),
        'Could not update model access',
      )
    },
    [run, workspaces],
  )

  const toggleRoute = useCallback(
    (id: string) => {
      const route = routes.find((item) => item.id === id)
      return run(
        () => api.routes.update(id, { enabled: !(route?.enabled ?? true) }),
        'Could not update route',
      )
    },
    [routes, run],
  )

  const addRoute = useCallback(
    (input: NewRoute) =>
      run(() => api.routes.create(input), 'Could not create route'),
    [run],
  )

  const updateRoute = useCallback(
    (id: string, patch: Partial<NewRoute>) =>
      run(() => api.routes.update(id, patch), 'Could not update route'),
    [run],
  )

  const removeRoute = useCallback(
    (id: string) => run(() => api.routes.remove(id), 'Could not remove route'),
    [run],
  )

  const addWorkspace = useCallback(
    (input: NewWorkspace) =>
      run(
        () => api.workspaces.create({ name: input.name, slug: input.slug }),
        'Could not create workspace',
      ),
    [run],
  )

  const setWorkspaceEnabled = useCallback(
    (workspaceId: string, enabled: boolean) =>
      run(
        () => api.workspaces.update(workspaceId, { enabled }),
        'Could not update workspace',
      ),
    [run],
  )

  const addKey = useCallback(
    async (workspaceId: string, name: string) => {
      try {
        const created = await api.keys.create(workspaceId, name)
        // Refresh without the secret: it lives in the caller's state only.
        await load()
        return created
      } catch (cause) {
        const detail = cause instanceof Error ? cause.message : 'request failed'
        notify(`Could not create key: ${detail}`, 'error')
        return null
      }
    },
    [load, notify],
  )

  const removeKey = useCallback(
    (id: string) => run(() => api.keys.remove(id), 'Could not revoke key'),
    [run],
  )

  const value = useMemo<StoreValue>(
    () => ({
      workspaces,
      providers,
      models,
      routes,
      routeLive,
      routeAttempts,
      keys,
      requests,
      usage,
      calendar,
      status,
      error,
      reload,
      scope,
      setScope,
      addProvider,
      updateProvider,
      addModel,
      addModels,
      fetchUpstreamModels,
      updateModel,
      removeModel,
      toggleWorkspaceProvider,
      setWorkspaceProviderModels,
      toggleWorkspaceModel,
      toggleRoute,
      addRoute,
      updateRoute,
      removeRoute,
      addWorkspace,
      setWorkspaceEnabled,
      addKey,
      removeKey,
      notify,
      toast,
    }),
    [
      workspaces,
      providers,
      models,
      routes,
      routeLive,
      routeAttempts,
      keys,
      requests,
      usage,
      calendar,
      status,
      error,
      reload,
      scope,
      addProvider,
      updateProvider,
      addModel,
      addModels,
      fetchUpstreamModels,
      updateModel,
      removeModel,
      toggleWorkspaceProvider,
      setWorkspaceProviderModels,
      toggleWorkspaceModel,
      toggleRoute,
      addRoute,
      updateRoute,
      removeRoute,
      addWorkspace,
      setWorkspaceEnabled,
      addKey,
      removeKey,
      notify,
      toast,
    ],
  )

  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>
}

export function useStore(): StoreValue {
  const value = useContext(StoreContext)
  if (!value) throw new Error('useStore must be used inside StoreProvider')
  return value
}
