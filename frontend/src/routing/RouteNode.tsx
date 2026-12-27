import { Handle, Position, type NodeProps } from '@xyflow/react'

import { PlusIcon } from '@/components/icons'
import { strategyLabel } from '@/lib'

import { CooldownBadge, RoundRobinBadge, TrafficBadge } from './LiveBadges'
import { activeCooldowns, targetTraffic, useLiveNow } from './live'
import type { RouteNodeType } from './types'

export function RouteNode({ data, selected }: NodeProps<RouteNodeType>) {
  const now = useLiveNow()
  const live = data.live
  const targets = data.targets ?? []
  const cooldowns = activeCooldowns(live, now).filter(
    (item) => targets.length === 0 || targets.includes(item.modelId),
  )
  const roundRobinNext =
    data.strategy === 'round_robin' ? (live?.roundRobinNext ?? null) : null
  const labelFor = (id: string) => data.modelNames?.[id] ?? id
  const hasConfigSummary = data.cooldownSeconds !== undefined
  const showTargetTraffic = data.showTargetTraffic !== false
  const hasLiveContent =
    Boolean(roundRobinNext) ||
    cooldowns.length > 0 ||
    (showTargetTraffic && targets.length > 0)
  const cooldownSummary =
    data.cooldownSeconds && data.cooldownSeconds > 0
      ? `${data.cooldownSeconds}s cooldown`
      : 'no cooldown'

  return (
    <div
      className={`routing-node route-node${data.enabled === false ? ' is-disabled' : ''}${
        selected ? ' is-selected' : ''
      }${data.dimmed ? ' is-dimmed' : ''}${data.related ? ' is-related' : ''}`}
    >
      <Handle type="source" position={Position.Right} className="routing-handle" />
      <div className="route-node-head">
        <span className="node-kicker">Route</span>
        <span className="route-node-name mono">{data.name || 'Untitled route'}</span>
        {data.onAddTarget ? (
          <button
            type="button"
            className="route-node-add nodrag nopan"
            aria-label="Add target"
            title="Add target"
            onClick={(event) => {
              event.stopPropagation()
              data.onAddTarget?.(event.currentTarget)
            }}
          >
            <PlusIcon size={13} />
          </button>
        ) : null}
      </div>
      {hasConfigSummary ? (
        <div className="route-node-summary">
          <span>{strategyLabel(data.strategy)}</span>
          <span>·</span>
          <span>{cooldownSummary}</span>
          <span>·</span>
          <span>
            {targets.length}/{data.targetLimit ?? 0} targets
          </span>
        </div>
      ) : (
        <div className="route-node-meta">
          {data.workspaceName ? (
            <span className="routing-pill">{data.workspaceName}</span>
          ) : null}
          <span
            className={`routing-pill ${
              data.strategy === 'round_robin' ? 'is-violet' : 'is-blue'
            }`}
          >
            {strategyLabel(data.strategy)}
          </span>
          {data.enabled === false ? (
            <span className="routing-pill is-muted">disabled</span>
          ) : null}
        </div>
      )}
      {hasConfigSummary && data.enabled === false ? (
        <div className="route-node-meta">
          <span className="routing-pill is-muted">disabled</span>
        </div>
      ) : null}
      {data.hint ? <div className="node-hint">{data.hint}</div> : null}
      {live && hasLiveContent ? (
        <div className="node-live">
          {roundRobinNext ? (
            <RoundRobinBadge next={roundRobinNext} label={labelFor(roundRobinNext)} />
          ) : null}
          {cooldowns.map((item) => (
            <CooldownBadge
              key={item.modelId}
              expiresAt={item.expiresAt}
              label={labelFor(item.modelId)}
            />
          ))}
          {showTargetTraffic && targets.length > 0 ? (
            <div className="route-node-traffic">
              {targets.map((id) => {
                const traffic = targetTraffic(live, id)
                return (
                  <div className="route-node-traffic-row" key={id}>
                    <span className="route-node-traffic-name">{labelFor(id)}</span>
                    <TrafficBadge
                      served={traffic.served}
                      errors={traffic.errors}
                      compact
                    />
                  </div>
                )
              })}
            </div>
          ) : null}
        </div>
      ) : null}
      {data.onOpen ? (
        <button
          type="button"
          className="node-open-btn nodrag nopan"
          onClick={data.onOpen}
        >
          Open
        </button>
      ) : null}
    </div>
  )
}
