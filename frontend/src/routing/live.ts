import {
  createContext,
  createElement,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react'

import type { RouteLive, RouteTargetLive } from '@/mock'

export type ActiveCooldown = {
  modelId: string
  expiresAt: string
  remainingMs: number
}

export const ZERO_TRAFFIC: RouteTargetLive = { served: 0, errors: 0 }

/** Milliseconds left before a cooldown expires; 0 for invalid or past timestamps. */
export function cooldownRemaining(expiresAt: string | null | undefined, now: number): number {
  if (!expiresAt) return 0
  const until = Date.parse(expiresAt)
  if (Number.isNaN(until)) return 0
  return Math.max(0, until - now)
}

/** 45_000 → "45s", 125_000 → "2m 05s", 3_725_000 → "1h 02m". */
export function formatCountdown(ms: number): string {
  const totalSeconds = Math.max(0, Math.ceil(ms / 1000))
  if (totalSeconds < 60) return `${totalSeconds}s`
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  if (minutes < 60) return `${minutes}m ${String(seconds).padStart(2, '0')}s`
  const hours = Math.floor(minutes / 60)
  const remainingMinutes = minutes % 60
  return `${hours}h ${String(remainingMinutes).padStart(2, '0')}m`
}

/** Active cooldowns for a route, with expired entries filtered out locally. */
export function activeCooldowns(live: RouteLive | undefined, now: number): ActiveCooldown[] {
  if (!live) return []
  const out: ActiveCooldown[] = []
  for (const [modelId, expiresAt] of Object.entries(live.cooldowns ?? {})) {
    const remainingMs = cooldownRemaining(expiresAt, now)
    if (remainingMs > 0) out.push({ modelId, expiresAt, remainingMs })
  }
  return out
}

/** Last-24h counts for one target, zero-filled when the snapshot has no entry. */
export function targetTraffic(
  live: RouteLive | undefined,
  modelId: string,
): RouteTargetLive {
  return live?.targets?.[modelId] ?? ZERO_TRAFFIC
}

/** "3 served · 2 provider errors" */
export function trafficLabel(traffic: RouteTargetLive): string {
  const errors = `${traffic.errors} provider error${traffic.errors === 1 ? '' : 's'}`
  return `${traffic.served} served · ${errors}`
}

/** Ticks once per second while enabled, returning the current epoch milliseconds. */
export function useNow(intervalMs = 1000, enabled = true): number {
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    if (!enabled) return
    const timer = window.setInterval(() => setNow(Date.now()), intervalMs)
    return () => window.clearInterval(timer)
  }, [enabled, intervalMs])

  return now
}

const LiveClockContext = createContext<number | null>(null)

/**
 * One shared one-second clock for a mounted live view, so every node and badge
 * counts down from the same tick instead of starting its own interval.
 */
export function LiveClockProvider({
  children,
  intervalMs = 1000,
}: {
  children: ReactNode
  intervalMs?: number
}) {
  const now = useNow(intervalMs)
  return createElement(LiveClockContext.Provider, { value: now }, children)
}

/** Reads the shared live clock, falling back to a local one outside a provider. */
export function useLiveNow(): number {
  const shared = useContext(LiveClockContext)
  const local = useNow(1000, shared === null)
  return shared ?? local
}
