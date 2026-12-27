import { MarkerType, type ReactFlowInstance } from '@xyflow/react'
import { useEffect, useMemo, useRef, useState } from 'react'

import { Card, CardHead, Pill } from '@/components/ui'
import type { Model, Provider, RouteLive, SmartRoute, Workspace } from '@/mock'

import {
  LiveClockProvider,
  RouteFlow,
  cooldownRemaining,
  targetTraffic,
  topologyLayout,
  useLiveNow,
  type ModelNodeData,
  type ModelNodeType,
  type PriorityEdgeData,
  type PriorityEdgeType,
  type ProviderGroupNodeType,
  type RouteNodeType,
  type RoutingEdge,
  type RoutingNode,
} from './index'

type ModelTopologyViewProps = {
  workspaceId: string
  workspace?: Workspace
  routes: SmartRoute[]
  models: Model[]
  providers: Provider[]
  routeLive: Record<string, RouteLive>
  providerFilter: string
  query: string
  onOpenModel: (model: Model) => void
  onOpenRoute: (routeId: string) => void
}

const fallbackModel = (id: string): Model => ({
  id,
  name: id,
  providerId: 'unknown',
  context: 0,
  inputPrice: 0,
  outputPrice: 0,
  cachedPrice: 0,
  capabilities: [],
  requests24h: 0,
  routedRequests24h: 0,
})

const fallbackProvider = (id: string): Provider => ({
  id,
  name: id === 'unknown' ? 'Unknown provider' : id,
  baseUrl: '',
  keyMasked: '',
  health: 'down',
  latencyMs: 0,
  requests24h: 0,
  color: 'var(--text-muted)',
})

export function ModelTopologyView(props: ModelTopologyViewProps) {
  return (
    <LiveClockProvider>
      <TopologyGraph {...props} />
    </LiveClockProvider>
  )
}

function TopologyGraph({
  workspaceId,
  workspace,
  routes,
  models,
  providers,
  routeLive,
  providerFilter,
  query,
  onOpenModel,
  onOpenRoute,
}: ModelTopologyViewProps) {
  const now = useLiveNow()
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null)
  const flowRef = useRef<ReactFlowInstance<RoutingNode, RoutingEdge> | null>(null)

  const modelById = useMemo(
    () => new Map(models.map((model) => [model.id, model])),
    [models],
  )
  const providerById = useMemo(
    () => new Map(providers.map((provider) => [provider.id, provider])),
    [providers],
  )
  const modelNames = useMemo(
    () => Object.fromEntries(models.map((model) => [model.id, model.name])),
    [models],
  )

  const workspaceRoutes = useMemo(
    () => routes.filter((route) => route.workspaceId === workspaceId),
    [routes, workspaceId],
  )

  const needle = query.trim().toLowerCase()
  const candidateModelIds = useMemo(() => {
    const ids = new Set<string>()
    for (const route of workspaceRoutes) {
      for (const id of route.targets) ids.add(id)
    }
    return ids
  }, [workspaceRoutes])

  const visibleModelIds = useMemo(() => {
    const matchingRouteIds = new Set(
      workspaceRoutes
        .filter(
          (route) => needle.length === 0 || route.name.toLowerCase().includes(needle),
        )
        .map((route) => route.id),
    )
    const ids = new Set<string>()
    for (const id of candidateModelIds) {
      const model = modelById.get(id) ?? fallbackModel(id)
      if (providerFilter !== 'all' && model.providerId !== providerFilter) continue
      if (needle.length === 0) {
        ids.add(id)
        continue
      }
      const provider = providerById.get(model.providerId)
      const modelMatches =
        model.name.toLowerCase().includes(needle) ||
        model.id.toLowerCase().includes(needle) ||
        (provider?.name.toLowerCase().includes(needle) ?? false)
      const routeMatches = workspaceRoutes.some(
        (route) => matchingRouteIds.has(route.id) && route.targets.includes(id),
      )
      if (modelMatches || routeMatches) ids.add(id)
    }
    return ids
  }, [candidateModelIds, modelById, providerById, providerFilter, needle, workspaceRoutes])

  const visibleRoutes = useMemo(
    () =>
      workspaceRoutes.filter((route) => {
        const routeMatches =
          needle.length === 0 || route.name.toLowerCase().includes(needle)
        return routeMatches || route.targets.some((id) => visibleModelIds.has(id))
      }),
    [workspaceRoutes, needle, visibleModelIds],
  )

  const selectedRouteId = visibleRoutes.some((route) => route.id === selectedNodeId)
    ? selectedNodeId
    : null
  const selectedModelId =
    selectedNodeId && visibleModelIds.has(selectedNodeId) ? selectedNodeId : null
  const activeSelectedNodeId = selectedRouteId ?? selectedModelId

  const relatedNodeIds = useMemo(() => {
    const ids = new Set<string>()
    if (selectedRouteId) {
      ids.add(selectedRouteId)
      const route = visibleRoutes.find((item) => item.id === selectedRouteId)
      for (const id of route?.targets ?? []) {
        if (visibleModelIds.has(id)) ids.add(id)
      }
    } else if (selectedModelId) {
      ids.add(selectedModelId)
      for (const route of visibleRoutes) {
        if (route.targets.includes(selectedModelId)) ids.add(route.id)
      }
    }
    return ids
  }, [selectedRouteId, selectedModelId, visibleRoutes, visibleModelIds])

  const layout = useMemo(
    () =>
      topologyLayout(
        visibleRoutes.map((route) => ({
          id: route.id,
          targets: route.targets.filter((id) => visibleModelIds.has(id)),
        })),
        Object.fromEntries(
          [...visibleModelIds].map((id) => [
            id,
            (modelById.get(id) ?? fallbackModel(id)).providerId,
          ]),
        ),
        providers.map((provider) => provider.id),
      ),
    [visibleRoutes, visibleModelIds, modelById, providers],
  )

  const nodes = useMemo<RoutingNode[]>(() => {
    const groups: ProviderGroupNodeType[] = layout.groups.map((group) => ({
      id: `provider:${group.providerId}`,
      type: 'providerGroup',
      position: group.position,
      draggable: false,
      selectable: false,
      connectable: false,
      focusable: false,
      zIndex: -1,
      data: {
        provider: providerById.get(group.providerId) ?? fallbackProvider(group.providerId),
        count: group.modelIds.length,
        width: group.width,
        height: group.height,
      },
    }))

    const routeNodes: RouteNodeType[] = visibleRoutes.map((route) => {
      const dimmed =
        activeSelectedNodeId !== null &&
        route.id !== activeSelectedNodeId &&
        !relatedNodeIds.has(route.id)
      return {
        id: route.id,
        type: 'route',
        position: layout.routes[route.id] ?? { x: 0, y: 0 },
        draggable: false,
        selectable: true,
        selected: route.id === activeSelectedNodeId,
        zIndex: 1,
        data: {
          name: route.name,
          workspaceName: workspace?.name,
          strategy: route.strategy,
          enabled: route.enabled,
          live: routeLive[route.id],
          targets: route.targets,
          modelNames,
          dimmed,
          related: relatedNodeIds.has(route.id),
          onOpen: () => onOpenRoute(route.id),
        },
      }
    })

    const modelNodes: ModelNodeType[] = [...visibleModelIds].map((id) => {
      const model = modelById.get(id) ?? fallbackModel(id)
      const provider =
        providerById.get(model.providerId) ?? fallbackProvider(model.providerId)
      const targetingRoutes = workspaceRoutes.filter((route) => route.targets.includes(id))

      let served = 0
      let errors = 0
      let coolingCount = 0
      let earliestCooldown: string | undefined
      let earliestRemaining = Number.POSITIVE_INFINITY
      for (const route of targetingRoutes) {
        const live = routeLive[route.id]
        const traffic = targetTraffic(live, id)
        served += traffic.served
        errors += traffic.errors
        const expiresAt = live?.cooldowns?.[id]
        const remaining = cooldownRemaining(expiresAt, now)
        if (remaining > 0) {
          coolingCount += 1
          if (remaining < earliestRemaining) {
            earliestRemaining = remaining
            earliestCooldown = expiresAt
          }
        }
      }

      const routeOnly = Boolean(
        workspace &&
          (!workspace.enabledModels.includes(model.id) ||
            !workspace.enabledProviders.includes(model.providerId)),
      )
      const data: ModelNodeData = {
        model,
        provider,
        routeOnly,
        cooldownUntil: earliestCooldown,
        coolingCount,
        traffic: { served, errors },
        trafficNote: '24h routed',
        onOpen: () => onOpenModel(model),
      }
      const dimmed =
        activeSelectedNodeId !== null &&
        id !== activeSelectedNodeId &&
        !relatedNodeIds.has(id)
      data.dimmed = dimmed
      data.related = relatedNodeIds.has(id)
      return {
        id,
        type: 'model',
        position: layout.models[id] ?? { x: 0, y: 0 },
        draggable: false,
        selectable: true,
        selected: id === activeSelectedNodeId,
        zIndex: 1,
        data,
      }
    })

    return [...groups, ...routeNodes, ...modelNodes]
  }, [
    layout,
    visibleRoutes,
    visibleModelIds,
    providerById,
    workspace,
    routeLive,
    modelById,
    modelNames,
    activeSelectedNodeId,
    selectedRouteId,
    selectedModelId,
    relatedNodeIds,
    workspaceRoutes,
    now,
    onOpenModel,
    onOpenRoute,
  ])

  const edges = useMemo<RoutingEdge[]>(() => {
    const out: PriorityEdgeType[] = []
    for (const route of visibleRoutes) {
      const live = routeLive[route.id]
      route.targets.forEach((targetId, index) => {
        if (!visibleModelIds.has(targetId)) return
        let highlighted = false
        let dimmed = false
        if (selectedRouteId || selectedModelId) {
          if (selectedRouteId) {
            highlighted = route.id === selectedRouteId
          } else if (selectedModelId) {
            highlighted = targetId === selectedModelId
          }
          dimmed = !highlighted
        }
        const data: PriorityEdgeData = {
          priority: index + 1,
          traffic: live ? targetTraffic(live, targetId) : undefined,
          coolingUntil: live?.cooldowns?.[targetId],
          highlighted,
          dimmed,
        }
        out.push({
          id: `${route.id}->${targetId}`,
          source: route.id,
          target: targetId,
          type: 'priority',
          markerEnd: { type: MarkerType.ArrowClosed, color: 'var(--border-strong)' },
          data,
        })
      })
    }
    return out
  }, [
    visibleRoutes,
    visibleModelIds,
    routeLive,
    selectedRouteId,
    selectedModelId,
  ])

  useEffect(() => {
    setSelectedNodeId(null)
  }, [workspaceId])

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void flowRef.current?.fitView({ padding: 0.2, duration: 180 })
    }, 60)
    return () => window.clearTimeout(timer)
  }, [workspaceId, providerFilter, needle, visibleRoutes.length, visibleModelIds.size])

  if (workspaceRoutes.length === 0) {
    return (
      <Card className="topology-card">
        <CardHead
          title="Model topology"
          sub={`${workspace?.name ?? workspaceId} · no routes`}
          action={<Pill tone="neutral">0 routes</Pill>}
        />
        <div className="empty-row">
          No smart routes in this workspace yet. Create a route to see its models here.
        </div>
      </Card>
    )
  }

  if (visibleRoutes.length === 0) {
    return (
      <Card className="topology-card">
        <CardHead
          title="Model topology"
          sub={`${workspace?.name ?? workspaceId} · filtered`}
          action={<Pill tone="neutral">0 routes</Pill>}
        />
        <div className="empty-row">No routes or models match this filter.</div>
      </Card>
    )
  }

  return (
    <Card className="topology-card">
      <CardHead
        title="Model topology"
        sub={`${visibleRoutes.length} of ${workspaceRoutes.length} routes · ${visibleModelIds.size} models · ${
          workspace?.name ?? workspaceId
        }`}
        action={<Pill tone="neutral">{layout.groups.length} providers</Pill>}
      />
      <div className="topology-canvas">
        <RouteFlow
          nodes={nodes}
          edges={edges}
          nodesDraggable={false}
          nodesConnectable={false}
          elementsSelectable
          onInit={(instance) => {
            flowRef.current = instance
          }}
          onNodeClick={(_, node) => {
            if (node.type === 'route' || node.type === 'model') {
              setSelectedNodeId(node.id)
            }
          }}
          onNodeDoubleClick={(_, node) => {
            if (node.type === 'route') {
              onOpenRoute(node.id)
              return
            }
            if (node.type === 'model') {
              const model = modelById.get(node.id) ?? fallbackModel(node.id)
              onOpenModel(model)
            }
          }}
          onPaneClick={() => setSelectedNodeId(null)}
          deleteKeyCode={null}
          fitView
        />
      </div>
    </Card>
  )
}
