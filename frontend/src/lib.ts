import type { RouteStrategy } from './mock'

export function slugify(value: string): string {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32)
}

/** 8192 → "8K", 1_000_000 → "1M", unknown/0 → "—". */
export function formatContext(value: number): string {
  return value <= 0
    ? '—'
    : value >= 1_000_000
      ? `${(value / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`
      : `${Math.round(value / 1000)}K`
}

export function strategyLabel(strategy: RouteStrategy): string {
  return strategy === 'round_robin' ? 'Round robin' : 'Failover'
}

/** 12_847 → "12.8k", 8_400_000 → "8.4M". */
export function formatCompact(value: number): string {
  const abs = Math.abs(value)
  if (abs >= 1_000_000_000) return `${(value / 1_000_000_000).toFixed(1)}B`
  if (abs >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`
  if (abs >= 1_000) return `${(value / 1_000).toFixed(1)}k`
  return String(value)
}

/**
 * USD for the dashboard. Normal amounts keep cents; a tiny per-token total
 * shows enough decimals to stay distinguishable from zero.
 */
export function formatMoney(value: number): string {
  if (!Number.isFinite(value)) return '—'
  const abs = Math.abs(value)
  if (abs === 0) return '$0.00'
  if (abs >= 0.01) return `$${value.toFixed(2)}`

  const decimals = Math.min(12, Math.max(2, 2 - Math.floor(Math.log10(abs))))
  const fixed = value.toFixed(decimals)
  return `$${fixed.replace(/(\.\d{2}\d*?)0+$/, '$1')}`
}

/** ISO timestamp → "Oct 2, 2025". */
export function formatDate(iso: string | null | undefined): string {
  if (!iso) return '—'
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return date.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  })
}

/** ISO timestamp → "14:32" today, "Oct 2" otherwise. */
export function formatWhen(iso: string | null | undefined): string {
  if (!iso) return '—'
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  const now = new Date()
  if (date.toDateString() === now.toDateString()) {
    return date.toLocaleTimeString('en-US', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    })
  }
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
}

/** Local calendar key matching the API's UTC ``YYYY-MM-DD`` dates. */
export function dayKey(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${date.getFullYear()}-${month}-${day}`
}
