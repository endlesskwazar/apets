import type { Edge, Node } from '@xyflow/react'

import type {
  Model,
  Provider,
  RouteLive,
  RouteStrategy,
  RouteTargetLive,
} from '@/mock'

export type RouteNodeData = {
  [key: string]: unknown
  name: string
  workspaceName?: string
  strategy: RouteStrategy
  enabled?: boolean
  live?: RouteLive
  /** Configured target ids in priority order, for live cooldown/traffic rows. */
  targets?: string[]
  /** Target id → display name, used by live badges. */
  modelNames?: Record<string, string>
  /** Builder-only configuration summary inputs. */
  cooldownSeconds?: number
  targetLimit?: number
  /** Builder hides the duplicated per-target traffic rows. */
  showTargetTraffic?: boolean
  /** Builder-only action for adding a target from the route node. */
  onAddTarget?: (trigger?: HTMLElement | null) => void
  /** Muted visual treatment while editing a disabled route. */
  hint?: string
  /** Topology selection de-emphasis/highlight. */
  dimmed?: boolean
  related?: boolean
  /** Activation action, e.g. opening the builder from the topology. */
  onOpen?: () => void
}

export type ModelNodeData = {
  [key: string]: unknown
  model: Model
  provider?: Provider
  /** Builder-only sizing/identity treatment. */
  builder?: boolean
  /** Builder priority badge (1-based). */
  priority?: number
  /** Builder annotations. */
  routeOnly?: boolean
  excludedByRules?: boolean
  contextCap?: number
  effectiveContext?: number
  /** Per-target cooldown override in seconds; 0 disables cooldown. */
  cooldownOverride?: number
  /** Route-level cooldown used to decide whether an override differs from the default. */
  routeCooldownSeconds?: number
  /** Builder actions. */
  canMoveUp?: boolean
  canMoveDown?: boolean
  onMoveUp?: () => void
  onMoveDown?: () => void
  onRemove?: () => void
  /** Live overlays. */
  cooldownUntil?: string
  coolingCount?: number
  traffic?: RouteTargetLive
  trafficNote?: string
  /** Topology selection de-emphasis/highlight. */
  dimmed?: boolean
  related?: boolean
  /** Activation action, e.g. opening the edit dialog from the topology. */
  onOpen?: () => void
}

export type ProviderGroupNodeData = {
  [key: string]: unknown
  provider: Provider
  count: number
  width: number
  height: number
}

export type PriorityEdgeData = {
  [key: string]: unknown
  priority?: number
  traffic?: RouteTargetLive
  coolingUntil?: string
  highlighted?: boolean
  dimmed?: boolean
}

export type RouteNodeType = Node<RouteNodeData, 'route'>
export type ModelNodeType = Node<ModelNodeData, 'model'>
export type ProviderGroupNodeType = Node<ProviderGroupNodeData, 'providerGroup'>
export type RoutingNode = RouteNodeType | ModelNodeType | ProviderGroupNodeType

export type PriorityEdgeType = Edge<PriorityEdgeData, 'priority'>
export type RoutingEdge = PriorityEdgeType
