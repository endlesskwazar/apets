import {
  BaseEdge,
  EdgeLabelRenderer,
  getBezierPath,
  type EdgeProps,
} from '@xyflow/react'

import { TrafficBadge } from './LiveBadges'
import { cooldownRemaining, useLiveNow } from './live'
import type { PriorityEdgeType } from './types'

export function PriorityEdge({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  data,
  selected,
  markerEnd,
  style,
}: EdgeProps<PriorityEdgeType>) {
  const [path, labelX, labelY] = getBezierPath({
    sourceX,
    sourceY,
    sourcePosition,
    targetX,
    targetY,
    targetPosition,
  })
  const now = useLiveNow()

  const highlighted = Boolean(data?.highlighted || selected)
  const dimmed = Boolean(data?.dimmed)
  const cooling = cooldownRemaining(data?.coolingUntil, now) > 0
  const priority = data?.priority
  const traffic = data?.traffic
  const showLabel = Boolean(priority || traffic || cooling)

  return (
    <>
      <BaseEdge
        id={id}
        path={path}
        markerEnd={markerEnd}
        style={style}
        className={`priority-edge${cooling ? ' is-cooling' : ''}${
          highlighted ? ' is-highlighted' : ''
        }${dimmed ? ' is-dimmed' : ''}`}
      />
      {showLabel ? (
        <EdgeLabelRenderer>
          <div
            className={`priority-edge-label nodrag nopan${cooling ? ' is-cooling' : ''}${
              highlighted ? ' is-highlighted' : ''
            }${dimmed ? ' is-dimmed' : ''}`}
            style={{
              transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`,
            }}
          >
            {priority ? <span className="priority-badge">{priority}</span> : null}
            {traffic ? (
              <TrafficBadge
                served={traffic.served}
                errors={traffic.errors}
                compact
              />
            ) : null}
            {cooling ? <span className="edge-cooling">cooling</span> : null}
          </div>
        </EdgeLabelRenderer>
      ) : null}
    </>
  )
}
