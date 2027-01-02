import type { RouteTargetLive } from '@/mock'

import {
  cooldownRemaining,
  formatCountdown,
  trafficLabel,
  useLiveNow,
} from './live'

export function CooldownBadge({
  expiresAt,
  label,
}: {
  expiresAt: string
  label?: string
}) {
  const now = useLiveNow()
  const remaining = cooldownRemaining(expiresAt, now)
  if (remaining <= 0) return null

  return (
    <span
      className="live-badge is-cooling"
      title={`Cooling until ${new Date(expiresAt).toLocaleTimeString()}`}
    >
      cooling{label ? ` ${label}` : ''} ({formatCountdown(remaining)})
    </span>
  )
}

export function TrafficBadge({
  served,
  errors,
  compact = false,
}: {
  served: number
  errors: number
  compact?: boolean
}) {
  const label = trafficLabel({ served, errors })
  return (
    <span
      className={`live-traffic${compact ? ' is-compact' : ''}`}
      title={`Last 24h: ${label}`}
      aria-label={`Last 24h: ${label}`}
    >
      <span className={`live-served${served === 0 ? ' is-zero' : ''}`}>
        ✓ {served.toLocaleString()}
      </span>
      <span className={`live-errors${errors === 0 ? ' is-zero' : ''}`}>
        ✕ {errors.toLocaleString()}
      </span>
    </span>
  )
}

export function TrafficCounts({ traffic }: { traffic: RouteTargetLive }) {
  return <TrafficBadge served={traffic.served} errors={traffic.errors} />
}

export function RoundRobinBadge({ next, label }: { next: string; label?: string }) {
  return (
    <span className="live-badge is-rr" title="Next round-robin starting target">
      next start {label ?? next}
    </span>
  )
}

export function CoolingCountBadge({ count }: { count: number }) {
  if (count <= 0) return null
  return (
    <span className="live-badge is-cooling">
      cooling in {count} route{count === 1 ? '' : 's'}
    </span>
  )
}
