import {
  Background,
  BackgroundVariant,
  Controls,
  ReactFlow,
  type EdgeTypes,
  type NodeTypes,
  type ReactFlowProps,
} from '@xyflow/react'
import type { ReactNode } from 'react'

import { useTheme } from '@/theme'

import { ModelNode } from './ModelNode'
import { PriorityEdge } from './PriorityEdge'
import { ProviderGroupNode } from './ProviderGroupNode'
import { RouteNode } from './RouteNode'
import type { RoutingEdge, RoutingNode } from './types'

export const routingNodeTypes = {
  route: RouteNode,
  model: ModelNode,
  providerGroup: ProviderGroupNode,
} as unknown as NodeTypes

export const routingEdgeTypes = {
  priority: PriorityEdge,
} as unknown as EdgeTypes

export type RouteFlowProps = ReactFlowProps<RoutingNode, RoutingEdge> & {
  className?: string
  children?: ReactNode
}

/** Shared React Flow canvas styled from the dashboard's theme tokens. */
export function RouteFlow({ className = '', children, ...props }: RouteFlowProps) {
  const { mode } = useTheme()

  return (
    <div className={`route-flow ${className}`.trim()}>
      <ReactFlow
        forceColorMode={mode}
        nodeTypes={routingNodeTypes}
        edgeTypes={routingEdgeTypes}
        fitView
        fitViewOptions={{ padding: 0.22 }}
        minZoom={0.3}
        maxZoom={1.6}
        {...props}
      >
        <Background variant={BackgroundVariant.Dots} gap={18} size={1} />
        <Controls showInteractive={false} />
        {children}
      </ReactFlow>
    </div>
  )
}
