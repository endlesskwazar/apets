import { Handle, Position, type NodeProps } from '@xyflow/react'

import { TrashIcon } from '@/components/icons'
import { formatContext } from '@/lib'

import { CooldownBadge, CoolingCountBadge, TrafficBadge } from './LiveBadges'
import type { ModelNodeType } from './types'

export function ModelNode({ data, selected }: NodeProps<ModelNodeType>) {
  const { model, provider } = data
  const context = data.effectiveContext ?? model.context
  const hasActions = Boolean(data.onRemove || data.onMoveUp || data.onMoveDown)
  const sameNameAndId = model.name === model.id

  return (
    <div
      className={`routing-node model-node${data.builder ? ' is-builder' : ''}${
        selected ? ' is-selected' : ''
      }${data.excludedByRules ? ' is-excluded' : ''}${
        data.dimmed ? ' is-dimmed' : ''
      }${data.related ? ' is-related' : ''}`}
    >
      <Handle type="target" position={Position.Left} className="routing-handle" />
      <div className="model-node-head">
        <span
          className="dot"
          style={{ background: provider?.color ?? 'var(--text-muted)' }}
        />
        <div className="model-node-title">
          <div className="model-node-name" title={model.id}>
            {model.name}
          </div>
          {!sameNameAndId ? (
            <div className="model-node-id mono" title={model.id}>
              {model.id}
            </div>
          ) : null}
        </div>
        {data.priority ? (
          <span className="model-node-priority" title="Route priority">
            {data.priority}
          </span>
        ) : null}
      </div>
      <div className="model-node-meta">
        <span>{provider?.name ?? model.providerId}</span>
        <span title="Effective context window">{formatContext(context)}</span>
        {data.contextCap && data.contextCap > 0 ? (
          <span title="Per-target context cap">cap {formatContext(data.contextCap)}</span>
        ) : null}
        {data.cooldownOverride !== undefined &&
        data.routeCooldownSeconds !== undefined &&
        data.cooldownOverride !== data.routeCooldownSeconds ? (
          <span title="Per-target cooldown override">
            {data.cooldownOverride === 0 ? 'no cooldown' : `cooldown ${data.cooldownOverride}s`}
          </span>
        ) : null}
      </div>
      {data.routeOnly || data.excludedByRules ? (
        <div className="model-node-notes">
          {data.routeOnly ? <span className="route-note">route-only</span> : null}
          {data.excludedByRules ? (
            <span className="route-note is-warning">excluded by rules</span>
          ) : null}
        </div>
      ) : null}
      {data.cooldownUntil ? <CooldownBadge expiresAt={data.cooldownUntil} /> : null}
      {data.coolingCount ? <CoolingCountBadge count={data.coolingCount} /> : null}
      {data.traffic ? (
        <div className="model-node-live">
          {data.trafficNote ? (
            <span className="node-live-note">{data.trafficNote}</span>
          ) : null}
          <TrafficBadge served={data.traffic.served} errors={data.traffic.errors} />
        </div>
      ) : null}
      {hasActions ? (
        <div className="model-node-actions nodrag nopan">
          {data.onMoveUp ? (
            <button
              type="button"
              className="icon-btn"
              aria-label={`Move ${model.name} up`}
              disabled={!data.canMoveUp}
              onClick={(event) => {
                event.stopPropagation()
                data.onMoveUp?.()
              }}
            >
              ↑
            </button>
          ) : null}
          {data.onMoveDown ? (
            <button
              type="button"
              className="icon-btn"
              aria-label={`Move ${model.name} down`}
              disabled={!data.canMoveDown}
              onClick={(event) => {
                event.stopPropagation()
                data.onMoveDown?.()
              }}
            >
              ↓
            </button>
          ) : null}
          {data.onRemove ? (
            <button
              type="button"
              className="icon-btn is-danger"
              aria-label={`Remove ${model.name}`}
              onClick={(event) => {
                event.stopPropagation()
                data.onRemove?.()
              }}
            >
              <TrashIcon size={13} />
            </button>
          ) : null}
        </div>
      ) : null}
      {data.onOpen ? (
        <button
          type="button"
          className="node-open-btn nodrag nopan"
          onClick={data.onOpen}
        >
          Edit model
        </button>
      ) : null}
    </div>
  )
}
