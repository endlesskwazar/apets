import type { Model, Provider, SmartRoute, Workspace } from './mock'

// Generates the `models.json` provider Pi needs to talk to this gateway.
// The dialog only shows the text; nothing is written to disk, so the user
// stays in control of their agent directory.

export const PI_MODELS_SCHEMA = 'https://pi.dev/schemas/models.schema.json'

/** The environment variable the generated provider reads its key from. */
export const PI_API_KEY_ENV = 'APETS_API_KEY'

export type PiModelCost = {
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
}

/**
 * Pi detects request/response differences from the URL it talks to. Through
 * the gateway that URL is the gateway itself, so the detection has to travel
 * with the config: these are the fields of Pi's `compat` block that depend on
 * the upstream that actually serves the model.
 */
export type PiCompat = {
  thinkingFormat?: 'openai' | 'openrouter' | 'deepseek' | 'together' | 'zai'
  maxTokensField?: 'max_tokens' | 'max_completion_tokens'
  supportsDeveloperRole?: boolean
  requiresReasoningContentOnAssistantMessages?: boolean
}

export type PiModel = {
  id: string
  name: string
  reasoning?: boolean
  input?: Array<'text' | 'image'>
  contextWindow?: number
  compat?: PiCompat
  cost: PiModelCost
}

export type PiProvider = {
  name: string
  baseUrl: string
  api: 'openai-completions'
  apiKey: string
  models: PiModel[]
}

export type PiConfig = {
  $schema: string
  providers: Record<string, PiProvider>
}

/** Provider id in `models.json`; one per workspace so configs can coexist. */
export function piProviderId(workspace: Workspace): string {
  if (workspace.isDefault) return 'apets'
  return `apets-${workspace.slug || workspace.id}`
}

/**
 * The OpenAI-style base URL for one workspace: the default workspace is served
 * at `/v1`, every other workspace at `/{slug}/v1`. No provider belongs in the
 * URL — the request body's `model` chooses the upstream.
 */
export function piBaseUrl(workspace: Workspace, gatewayUrl: string): string {
  const gateway = gatewayUrl.trim().replace(/\/+$/, '')
  if (workspace.isDefault) return `${gateway}/v1`
  return `${gateway}/${workspace.slug || workspace.id}/v1`
}

// Pi's chat loop cannot use embedding or media-generation entries, so they
// stay out of the generated list. A model with no capability tags is kept:
// the catalog often knows nothing about it, and chat is the useful guess.
const NON_CHAT = new Set(['embedding', 'image', 'video', 'audio'])

export function piModelsForWorkspace(
  workspace: Workspace,
  models: Model[],
): Model[] {
  return models.filter(
    (model) =>
      workspace.enabledModels.includes(model.id) &&
      (model.capabilities.length === 0 ||
        model.capabilities.some((capability) => !NON_CHAT.has(capability))),
  )
}

const round = (value: number): number => Math.round(value * 1e6) / 1e6

/**
 * The window a target actually serves on this route: the smaller known value of
 * its catalog context and the route's cap. A cap never raises the catalog one.
 */
function effectiveContext(model: Model, route: SmartRoute): number {
  const cap = route.rules.targetContext?.[model.id] ?? 0
  if (cap <= 0) return model.context
  if (model.context <= 0) return cap

  return Math.min(model.context, cap)
}

/**
 * The targets the proxy can actually pick: the route's capability and minimum
 * context rules are static filters, so a target that fails them never serves.
 */
function eligibleTargets(route: SmartRoute, targets: Model[]): Model[] {
  const required = route.rules.requireCapabilities ?? []
  const minContext = route.rules.minContext ?? 0

  return targets.filter((target) => {
    if (required.some((capability) => !target.capabilities.includes(capability))) {
      return false
    }
    if (minContext > 0 && effectiveContext(target, route) < minContext) {
      return false
    }

    return true
  })
}

/**
 * A smart route is a model name the gateway resolves itself, so Pi lists it
 * like any other model. Capabilities are the intersection of the *eligible*
 * targets: a request may land on any of them, so the route only claims what
 * every one supports (reasoning, vision). Context is the largest eligible
 * window instead, because pre-flight fit skips targets that are too small and
 * escalates to one that is large enough. Cost is the most expensive eligible
 * target, so Pi's local spend estimate never understates a call. Routes with no
 * eligible target are dropped — the proxy cannot serve them.
 */
export function piRouteModel(
  route: SmartRoute,
  models: Model[],
): PiModel | null {
  const resolved = route.targets
    .map((id) => models.find((model) => model.id === id))
    .filter((model): model is Model => model !== undefined)
  const targets = eligibleTargets(route, resolved)
  if (targets.length === 0) return null

  const supports = (capability: string): boolean =>
    targets.every((target) => target.capabilities.includes(capability))
  const contexts = targets
    .map((target) => effectiveContext(target, route))
    .filter((context) => context > 0)
  const cost = targets.reduce(
    (acc, target) => ({
      input: Math.max(acc.input, target.inputPrice),
      output: Math.max(acc.output, target.outputPrice),
      cacheRead: Math.max(acc.cacheRead, target.cachedPrice),
    }),
    { input: 0, output: 0, cacheRead: 0 },
  )

  return {
    // The route's name is what clients send as their model.
    id: route.name,
    name: route.name,
    ...(supports('reasoning') ? { reasoning: true } : {}),
    input: supports('vision') ? ['text', 'image'] : ['text'],
    ...(contexts.length > 0 ? { contextWindow: Math.max(...contexts) } : {}),
    cost: {
      input: round(cost.input),
      output: round(cost.output),
      cacheRead: round(cost.cacheRead),
      cacheWrite: 0,
    },
  }
}

/** Enabled routes of one workspace, as Pi model entries. */
export function piRouteModelsForWorkspace(
  workspace: Workspace,
  routes: SmartRoute[],
  models: Model[],
): PiModel[] {
  return routes
    .filter((route) => route.workspaceId === workspace.id && route.enabled)
    .map((route) => piRouteModel(route, models))
    .filter((model): model is PiModel => model !== null)
}

/**
 * The subset of Pi's own URL heuristics that changes the wire format, applied
 * to the *upstream* URL instead of the gateway URL Pi sees. Anything unknown
 * keeps Pi's generic OpenAI defaults, which is what most OpenAI-compatible
 * providers want.
 */
export function piCompat(provider: Provider | undefined): PiCompat {
  const base = (provider?.baseUrl ?? '').toLowerCase()
  if (base.includes('openrouter.ai')) return { thinkingFormat: 'openrouter' }
  if (base.includes('deepseek.com')) {
    return {
      thinkingFormat: 'deepseek',
      maxTokensField: 'max_tokens',
      requiresReasoningContentOnAssistantMessages: true,
    }
  }
  if (base.includes('together.')) {
    return { thinkingFormat: 'together', maxTokensField: 'max_tokens' }
  }
  if (base.includes('api.z.ai') || base.includes('open.bigmodel.cn')) {
    return { thinkingFormat: 'zai', maxTokensField: 'max_tokens' }
  }
  if (base.includes('api.moonshot.') || base.includes('api.nvidia.com')) {
    return { maxTokensField: 'max_tokens' }
  }
  if (base.includes('api.openai.com')) return { supportsDeveloperRole: true }
  return {}
}

function piModel(model: Model, providers: Map<string, Provider>): PiModel {
  const input: Array<'text' | 'image'> = model.capabilities.includes('vision')
    ? ['text', 'image']
    : ['text']
  const compat = piCompat(providers.get(model.providerId))
  return {
    id: model.id,
    name: model.name,
    ...(model.capabilities.includes('reasoning') ? { reasoning: true } : {}),
    input,
    ...(model.context > 0 ? { contextWindow: model.context } : {}),
    // One Pi provider spans several upstreams, so the wire differences stay on
    // the model that has them rather than on the gateway provider.
    ...(Object.keys(compat).length > 0 ? { compat } : {}),
    cost: {
      input: round(model.inputPrice),
      output: round(model.outputPrice),
      cacheRead: round(model.cachedPrice),
      cacheWrite: 0,
    },
  }
}

export function buildPiConfig(
  workspace: Workspace,
  models: Model[],
  gatewayUrl: string,
  providers: Provider[],
  routes: SmartRoute[] = [],
): PiConfig {
  const byId = new Map(providers.map((provider) => [provider.id, provider]))
  const routeModels = piRouteModelsForWorkspace(workspace, routes, models)
  // The proxy resolves a route by name before it looks up a model, so a route
  // that shadows a catalog model hides the model; keep the entry that works.
  const routeNames = new Set(routeModels.map((model) => model.id))
  return {
    $schema: PI_MODELS_SCHEMA,
    providers: {
      [piProviderId(workspace)]: {
        name: `apets · ${workspace.name}`,
        // Every model in this provider reaches the same workspace base URL.
        // The body's `model` tells the gateway which upstream to use.
        baseUrl: piBaseUrl(workspace, gatewayUrl),
        api: 'openai-completions',
        apiKey: `$${PI_API_KEY_ENV}`,
        models: [
          ...piModelsForWorkspace(workspace, models)
            .filter((model) => !routeNames.has(model.id))
            .map((model) => piModel(model, byId)),
          ...routeModels,
        ],
      },
    },
  }
}

export function piConfigText(
  workspace: Workspace,
  models: Model[],
  gatewayUrl: string,
  providers: Provider[],
  routes: SmartRoute[] = [],
): string {
  return `${JSON.stringify(buildPiConfig(workspace, models, gatewayUrl, providers, routes), null, 2)}\n`
}

/**
 * Best guess at the gateway origin. Pi runs on the user's machine, so the
 * browser's origin is only right when the gateway is served from it; the Vite
 * dev server on :5173 proxies /api to the Go backend on :8000.
 */
export function defaultGatewayUrl(): string {
  const configured = (import.meta.env.VITE_GATEWAY_URL as string | undefined)?.trim()
  if (configured) return configured.replace(/\/+$/, '')
  if (typeof window === 'undefined') return 'http://localhost:8000'
  const { protocol, hostname, port } = window.location
  return port === '5173'
    ? `${protocol}//${hostname}:8000`
    : window.location.origin
}
