import type { XYPosition } from '@xyflow/react'

export const ROUTE_NODE_ID = 'route'

const BUILDER_TARGET_X = 360
const BUILDER_TARGET_GAP = 132
const BUILDER_ROUTE_X = 0

export type BuilderLayout = {
  routePosition: XYPosition
  targetPositions: Record<string, XYPosition>
}

/** Route node on the left, ordered targets stacked vertically on the right. */
export function builderFanoutLayout(targetIds: string[]): BuilderLayout {
  const targetPositions: Record<string, XYPosition> = {}
  targetIds.forEach((id, index) => {
    targetPositions[id] = {
      x: BUILDER_TARGET_X,
      y: index * BUILDER_TARGET_GAP,
    }
  })
  const routePosition: XYPosition = {
    x: BUILDER_ROUTE_X,
    y: targetIds.length <= 1 ? 0 : ((targetIds.length - 1) * BUILDER_TARGET_GAP) / 2,
  }
  return { routePosition, targetPositions }
}

const TOPOLOGY_ROUTE_X = 0
const TOPOLOGY_GROUP_X = 380
const TOPOLOGY_GROUP_WIDTH = 320
const TOPOLOGY_GROUP_PADDING_X = 22
const TOPOLOGY_GROUP_HEADER = 46
const TOPOLOGY_GROUP_PADDING_BOTTOM = 20
const TOPOLOGY_MODEL_GAP = 18
const TOPOLOGY_MODEL_HEIGHT = 108
const TOPOLOGY_GROUP_GAP = 28
const TOPOLOGY_ROUTE_GAP = 44
const TOPOLOGY_ROUTE_HEIGHT = 126
const TOPOLOGY_START_Y = 20

export type TopologyLayoutRoute = {
  id: string
  targets: string[]
}

export type TopologyLayoutGroup = {
  providerId: string
  modelIds: string[]
  position: XYPosition
  width: number
  height: number
}

export type TopologyLayout = {
  routes: Record<string, XYPosition>
  models: Record<string, XYPosition>
  groups: TopologyLayoutGroup[]
  width: number
  height: number
}

/**
 * Deterministic topology layout: route nodes in a left column, provider groups
 * stacked on the right, and each shared model placed once inside its provider
 * group. Routes and models with no visible connection are simply omitted by the
 * caller before calling this helper.
 */
export function topologyLayout(
  routes: TopologyLayoutRoute[],
  modelProvider: Record<string, string>,
  providerOrder: string[] = [],
): TopologyLayout {
  const providerModels = new Map<string, string[]>()
  const modelIds = new Set<string>()
  for (const route of routes) {
    for (const modelId of route.targets) {
      if (modelIds.has(modelId)) continue
      modelIds.add(modelId)
      const providerId = modelProvider[modelId] ?? 'unknown'
      const list = providerModels.get(providerId) ?? []
      list.push(modelId)
      providerModels.set(providerId, list)
    }
  }

  const orderIndex = new Map(providerOrder.map((id, index) => [id, index]))
  const providerIds = [...providerModels.keys()].sort((a, b) => {
    const aIndex = orderIndex.get(a)
    const bIndex = orderIndex.get(b)
    if (aIndex !== undefined && bIndex !== undefined) return aIndex - bIndex
    if (aIndex !== undefined) return -1
    if (bIndex !== undefined) return 1
    return a.localeCompare(b)
  })

  const groups: TopologyLayoutGroup[] = []
  const models: Record<string, XYPosition> = {}
  let cursorY = TOPOLOGY_START_Y
  for (const providerId of providerIds) {
    const ids = providerModels.get(providerId) ?? []
    const height =
      TOPOLOGY_GROUP_HEADER +
      ids.length * TOPOLOGY_MODEL_HEIGHT +
      Math.max(0, ids.length - 1) * TOPOLOGY_MODEL_GAP +
      TOPOLOGY_GROUP_PADDING_BOTTOM
    const group: TopologyLayoutGroup = {
      providerId,
      modelIds: ids,
      position: { x: TOPOLOGY_GROUP_X, y: cursorY },
      width: TOPOLOGY_GROUP_WIDTH,
      height,
    }
    groups.push(group)
    ids.forEach((modelId, index) => {
      models[modelId] = {
        x: TOPOLOGY_GROUP_X + TOPOLOGY_GROUP_PADDING_X,
        y:
          cursorY +
          TOPOLOGY_GROUP_HEADER +
          index * (TOPOLOGY_MODEL_HEIGHT + TOPOLOGY_MODEL_GAP),
      }
    })
    cursorY += height + TOPOLOGY_GROUP_GAP
  }

  const contentHeight = Math.max(
    TOPOLOGY_START_Y,
    cursorY - (groups.length > 0 ? TOPOLOGY_GROUP_GAP : 0),
  )
  const routeColumnHeight =
    routes.length > 0
      ? routes.length * TOPOLOGY_ROUTE_HEIGHT +
        (routes.length - 1) * TOPOLOGY_ROUTE_GAP
      : 0
  const routeStartY = Math.max(
    TOPOLOGY_START_Y,
    TOPOLOGY_START_Y + (contentHeight - TOPOLOGY_START_Y - routeColumnHeight) / 2,
  )
  const routePositions: Record<string, XYPosition> = {}
  routes.forEach((route, index) => {
    routePositions[route.id] = {
      x: TOPOLOGY_ROUTE_X,
      y: routeStartY + index * (TOPOLOGY_ROUTE_HEIGHT + TOPOLOGY_ROUTE_GAP),
    }
  })

  return {
    routes: routePositions,
    models,
    groups,
    width: TOPOLOGY_GROUP_X + TOPOLOGY_GROUP_WIDTH + 40,
    height: Math.max(contentHeight, routeStartY + routeColumnHeight) + 40,
  }
}
