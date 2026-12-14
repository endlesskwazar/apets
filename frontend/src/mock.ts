// Wire types shared with the backend. Field names match the JSON produced by
// backend/serializers, so API responses drop straight into the store.

export type Health = 'healthy' | 'degraded' | 'down'

export type Workspace = {
  id: string
  name: string
  slug: string
  isDefault?: boolean
  /** The workspace switch: a disabled workspace is refused by the proxy. */
  enabled: boolean
  requests24h: number
  spendMonth: number
  budget: number
  /** ISO 8601, e.g. ``2025-10-02T00:00:00+00:00``. */
  createdAt: string
  /** Global provider ids this workspace may route to. */
  enabledProviders: string[]
  /** Global model ids this workspace may route to (subset of enabledProviders). */
  enabledModels: string[]
}

export type Provider = {
  id: string
  name: string
  baseUrl: string
  keyMasked: string
  health: Health
  latencyMs: number
  requests24h: number
  color: string
}

export type Model = {
  id: string
  name: string
  providerId: string
  context: number
  inputPrice: number
  outputPrice: number
  /** USD per 1M cached input tokens; 0 when the provider publishes none. */
  cachedPrice: number
  /** Normalised ids from the backend (``tools``, ``vision``, ``reasoning``…). */
  capabilities: string[]
  requests24h: number
  /** Of ``requests24h``, the ones served as a target of a smart route. */
  routedRequests24h: number
}

export type RouteStrategy = 'failover' | 'round_robin'

export type RouteRules = {
  requireCapabilities: string[]
  minContext: number
  /** Per-target context caps keyed by model id; missing or 0 uses the catalog window. */
  targetContext: Record<string, number>
}

/** A named chain of models, resolved per workspace by the proxy. */
export type SmartRoute = {
  id: string
  /** What clients send as their model, e.g. ``fast``. */
  name: string
  workspaceId: string
  enabled: boolean
  strategy: RouteStrategy
  /** Ordered model ids: the first one that answers wins. */
  targets: string[]
  rules: RouteRules
  cooldownSeconds: number
  requests24h: number
}

/**
 * A client credential for the proxy, scoped to one workspace. The secret is
 * only ever present on the creation response; the API returns a mask after
 * that.
 */
export type ApiKey = {
  id: string
  workspaceId: string
  /** Human label, e.g. ``Production app``. */
  name: string
  /** ``apk_1a2b…9z8y`` — enough to tell keys apart, not enough to use. */
  keyMasked: string
  requests24h: number
  /** ISO 8601. */
  createdAt: string
  /** ISO 8601, or null for a key that has never authenticated a call. */
  lastUsedAt: string | null
}

export type CreatedApiKey = ApiKey & { secret: string }

export type RequestLog = {
  id: string
  /** ISO 8601, e.g. ``2025-10-02T14:32:11+00:00``. */
  time: string
  model: string
  providerId: string
  status: number
  latencyMs: number
  /** Milliseconds until the first generated token; 0 when not observable. */
  firstTokenMs: number
  tokens: number
  /** Completion tokens per second over the generation window. */
  tokensPerSec: number
  workspaceId: string
}
