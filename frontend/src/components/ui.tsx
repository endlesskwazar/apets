import { Link } from '@tanstack/react-router'
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'

import type { Health, Workspace } from '@/mock'
import { workspaceLabel } from '@/access'
import { useStore } from '@/store'

import {
  ArrowRightIcon,
  CheckIcon,
  ChevronDownIcon,
  XIcon,
} from './icons'

/* ---------------------------------- shell --------------------------------- */

export function Card({
  children,
  className = '',
}: {
  children: ReactNode
  className?: string
}) {
  return <section className={`card ${className}`.trim()}>{children}</section>
}

export function CardHead({
  title,
  sub,
  action,
}: {
  title: string
  sub?: string
  action?: ReactNode
}) {
  return (
    <div className="card-head">
      <div className="card-head-main">
        <div className="card-title">{title}</div>
        {sub ? <div className="card-sub">{sub}</div> : null}
      </div>
      {action ? <div className="card-head-action">{action}</div> : null}
    </div>
  )
}

export function PageHeader({
  eyebrow,
  title,
  sub,
  children,
}: {
  eyebrow: string
  title: string
  sub?: string
  children?: ReactNode
}) {
  return (
    <header className="page-head">
      <div>
        <div className="eyebrow">{eyebrow}</div>
        <h1 className="page-title">{title}</h1>
        {sub ? <p className="page-sub">{sub}</p> : null}
      </div>
      {children ? <div className="head-actions">{children}</div> : null}
    </header>
  )
}

/* --------------------------------- atoms ---------------------------------- */

export type Tone = 'green' | 'amber' | 'red' | 'violet' | 'blue' | 'neutral'

export function Pill({
  tone = 'neutral',
  dot = false,
  children,
}: {
  tone?: Tone
  dot?: boolean
  children: ReactNode
}) {
  return (
    <span className={`pill pill-${tone}${dot ? ' pill-dot' : ''}`}>{children}</span>
  )
}

const healthLabels: Record<Health, string> = {
  healthy: 'Healthy',
  degraded: 'Degraded',
  down: 'Down',
}

export function healthLabel(health: Health): string {
  return healthLabels[health]
}

export function healthTone(health: Health): Tone {
  if (health === 'healthy') return 'green'
  if (health === 'degraded') return 'amber'
  return 'red'
}

export function statusTone(status: number): Tone {
  if (status < 300) return 'green'
  if (status === 429) return 'amber'
  return 'red'
}

export function Avatar({
  label,
  color,
  size = 32,
}: {
  label: string
  color: string
  size?: number
}) {
  return (
    <span
      className="avatar"
      style={{
        width: size,
        height: size,
        background: `${color}1f`,
        color,
        fontSize: size <= 28 ? 12 : 13,
      }}
      aria-hidden="true"
    >
      {label}
    </span>
  )
}

export function Toggle({
  checked,
  onChange,
  label,
}: {
  checked: boolean
  onChange: () => void
  label: string
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      className="toggle"
      onClick={onChange}
    />
  )
}

/**
 * Multi-select of workspaces, used when adding a provider or model to the
 * shared catalog so it can be enabled in one, several or no workspaces.
 */
export function WorkspaceChecks({
  value,
  onChange,
  emptyHint = 'No workspaces yet — create one first.',
}: {
  value: string[]
  onChange: (ids: string[]) => void
  emptyHint?: string
}) {
  const { workspaces } = useStore()
  if (workspaces.length === 0) return <span className="field-hint">{emptyHint}</span>
  return (
    <div className="chips chips-sm">
      {workspaces.map((workspace) => {
        const on = value.includes(workspace.id)
        return (
          <button
            key={workspace.id}
            type="button"
            className={`chip${on ? ' is-active' : ''}`}
            aria-pressed={on}
            onClick={() =>
              onChange(
                on ? value.filter((id) => id !== workspace.id) : [...value, workspace.id],
              )
            }
          >
            {on ? <CheckIcon size={11} /> : null}
            {workspaceLabel(workspace)}
          </button>
        )
      })}
    </div>
  )
}

/** Read-only list of the workspaces something is enabled in. */
export function WorkspacePills({
  workspaces,
  max = 3,
}: {
  workspaces: Workspace[]
  max?: number
}) {
  if (workspaces.length === 0) return <span className="faint">Not enabled</span>
  const shown = workspaces.slice(0, max)
  const rest = workspaces.length - shown.length
  return (
    <span className="chips chips-sm">
      {shown.map((workspace) => (
        <span key={workspace.id} className="chip chip-static">
          {workspaceLabel(workspace)}
        </span>
      ))}
      {rest > 0 ? <span className="chip chip-static">+{rest}</span> : null}
    </span>
  )
}

export function Progress({
  value,
  color,
  height = 5,
}: {
  value: number
  color: string
  height?: number
}) {
  return (
    <div className="progress" style={{ height }}>
      <span style={{ width: `${Math.min(100, Math.max(0, value))}%`, background: color }} />
    </div>
  )
}

/* --------------------------------- charts --------------------------------- */

export function Donut({
  value,
  color,
  size = 86,
  stroke = 6,
}: {
  value: number
  color: string
  size?: number
  stroke?: number
}) {
  const radius = (size - stroke) / 2
  const circumference = 2 * Math.PI * radius
  const offset = circumference * (1 - Math.min(100, Math.max(0, value)) / 100)
  return (
    <svg className="donut" width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
      <circle
        cx={size / 2}
        cy={size / 2}
        r={radius}
        fill="none"
        strokeWidth={stroke}
        className="donut-track"
      />
      <circle
        cx={size / 2}
        cy={size / 2}
        r={radius}
        fill="none"
        strokeWidth={stroke}
        style={{ stroke: color }}
        strokeLinecap="round"
        strokeDasharray={circumference}
        strokeDashoffset={offset}
        transform={`rotate(-90 ${size / 2} ${size / 2})`}
        className="donut-arc"
      />
      <text
        x="50%"
        y="50%"
        dominantBaseline="central"
        textAnchor="middle"
        style={{ fill: color }}
        fontSize="16"
        fontWeight="600"
        className="donut-text"
      >
        {Math.round(value)}%
      </text>
    </svg>
  )
}

function smoothPath(points: [number, number][]): string {
  if (points.length === 0) return ''
  if (points.length === 1) return `M ${points[0][0]},${points[0][1]}`
  let d = `M ${points[0][0]},${points[0][1]}`
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[i - 1] ?? points[i]
    const p1 = points[i]
    const p2 = points[i + 1]
    const p3 = points[i + 2] ?? p2
    const c1x = p1[0] + (p2[0] - p0[0]) / 6
    const c1y = p1[1] + (p2[1] - p0[1]) / 6
    const c2x = p2[0] - (p3[0] - p1[0]) / 6
    const c2y = p2[1] - (p3[1] - p1[1]) / 6
    d += ` C ${c1x},${c1y} ${c2x},${c2y} ${p2[0]},${p2[1]}`
  }
  return d
}

export function AreaChart({
  data,
  height = 120,
  color = 'var(--accent)',
  grid = false,
  zero = false,
}: {
  data: number[]
  height?: number
  color?: string
  grid?: boolean
  zero?: boolean
}) {
  const rawId = useId()
  const gradientId = `chart-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`
  const width = 600
  const padY = 8
  const max = Math.max(...data)
  const min = zero ? 0 : Math.min(...data)
  const range = max - min || 1
  const points = data.map(
    (value, index) =>
      [
        (index / (data.length - 1)) * width,
        padY + (1 - (value - min) / range) * (height - padY * 2),
      ] as [number, number],
  )
  const line = smoothPath(points)
  const area = `${line} L ${width},${height} L 0,${height} Z`

  return (
    <svg
      className="chart"
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
      style={{ height }}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" style={{ stopColor: color }} stopOpacity="0.32" />
          <stop offset="1" style={{ stopColor: color }} stopOpacity="0" />
        </linearGradient>
      </defs>
      {grid
        ? [0.2, 0.4, 0.6, 0.8].map((t) => (
            <line
              key={t}
              x1="0"
              x2={width}
              y1={height * t}
              y2={height * t}
              strokeWidth="1"
              className="chart-grid-line"
              vectorEffect="non-scaling-stroke"
            />
          ))
        : null}
      <path d={area} fill={`url(#${gradientId})`} />
      <path
        d={line}
        fill="none"
        strokeWidth="2"
        style={{ stroke: color }}
        strokeLinecap="round"
        vectorEffect="non-scaling-stroke"
        pathLength={1}
        className="chart-line"
      />
    </svg>
  )
}

/* --------------------------------- overlay -------------------------------- */

export function Modal({
  open,
  onClose,
  title,
  sub,
  children,
}: {
  open: boolean
  onClose: () => void
  title: string
  sub?: string
  children: ReactNode
}) {
  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    const previous = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    document.addEventListener('keydown', onKey)
    return () => {
      document.body.style.overflow = previous
      document.removeEventListener('keydown', onKey)
    }
  }, [open, onClose])

  if (!open) return null

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div className="modal" role="dialog" aria-modal="true" aria-label={title}>
        <div className="modal-head">
          <div>
            <div className="modal-title">{title}</div>
            {sub ? <div className="modal-sub">{sub}</div> : null}
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close dialog">
            <XIcon size={16} />
          </button>
        </div>
        {children}
      </div>
    </div>
  )
}

export function Field({
  label,
  hint,
  children,
}: {
  label: string
  hint?: string
  children: ReactNode
}) {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      {children}
      {hint ? <span className="field-hint">{hint}</span> : null}
    </label>
  )
}

export type PopoverCloseReason = 'escape' | 'outside'

/**
 * Non-modal floating panel used by contextual builder controls. The caller
 * owns the trigger (with aria-expanded/aria-controls) and focus placement;
 * this handles Escape, outside-pointer dismissal and cleanup.
 */
export function Popover({
  id,
  open,
  onClose,
  triggerRef,
  className = '',
  label,
  children,
}: {
  id: string
  open: boolean
  onClose: (reason: PopoverCloseReason) => void
  triggerRef: { current: HTMLElement | null }
  className?: string
  label: string
  children: ReactNode
}) {
  const panelRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      onClose('escape')
    }
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null
      if (!target) return
      if (panelRef.current?.contains(target)) return
      if (triggerRef.current?.contains(target)) return
      onClose('outside')
    }
    document.addEventListener('keydown', onKey)
    document.addEventListener('pointerdown', onPointerDown)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('pointerdown', onPointerDown)
    }
  }, [onClose, open, triggerRef])

  if (!open) return null

  return (
    <div
      ref={panelRef}
      id={id}
      role="dialog"
      aria-label={label}
      className={`popover ${className}`.trim()}
    >
      {children}
    </div>
  )
}

/** Small keyboard/touch-accessible helper tooltip triggered by a `?` button. */
export function InfoTip({
  label,
  children,
}: {
  label: string
  children: ReactNode
}) {
  const [open, setOpen] = useState(false)
  const id = useId()
  const wrapRef = useRef<HTMLSpanElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.stopPropagation()
      setOpen(false)
      buttonRef.current?.focus()
    }
    const onPointerDown = (event: PointerEvent) => {
      if (wrapRef.current?.contains(event.target as Node)) return
      setOpen(false)
    }
    document.addEventListener('keydown', onKey)
    document.addEventListener('pointerdown', onPointerDown)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('pointerdown', onPointerDown)
    }
  }, [open])

  return (
    <span
      ref={wrapRef}
      className="info-tip"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
    >
      <button
        ref={buttonRef}
        type="button"
        className="info-tip-btn"
        aria-label={label}
        aria-expanded={open}
        aria-controls={id}
        onClick={(event) => {
          event.preventDefault()
          event.stopPropagation()
          setOpen((value) => !value)
        }}
        onFocus={() => setOpen(true)}
        onBlur={(event) => {
          if (!wrapRef.current?.contains(event.relatedTarget as Node | null)) {
            setOpen(false)
          }
        }}
      >
        ?
      </button>
      {open ? (
        <span id={id} role="tooltip" className="info-tip-pop">
          {children}
        </span>
      ) : null}
    </span>
  )
}

export function Toast() {
  const { toast } = useStore()
  if (!toast) return null
  const failed = toast.tone === 'error'
  return (
    <div className={`toast${failed ? ' is-error' : ''}`} role="status">
      <span className="toast-icon">{failed ? '!' : <CheckIcon size={13} />}</span>
      {toast.text}
    </div>
  )
}

/* -------------------------------- switcher -------------------------------- */

export function WorkspaceSwitcher() {
  const { workspaces, scope, setScope } = useStore()
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const handle = (event: MouseEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', handle)
    return () => document.removeEventListener('mousedown', handle)
  }, [open])

  const current = scope === 'all' ? null : workspaces.find((w) => w.id === scope)

  return (
    <div className="ws-switch" ref={ref}>
      <button
        type="button"
        className="btn ws-switch-btn"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <span className="ws-dot" />
        <span className="ws-switch-label">{current?.name ?? 'All workspaces'}</span>
        <ChevronDownIcon size={14} className={`chev${open ? ' is-open' : ''}`} />
      </button>
      {open ? (
        <div className="dropdown" role="menu">
          <button
            type="button"
            role="menuitem"
            className={`dropdown-item${scope === 'all' ? ' is-active' : ''}`}
            onClick={() => {
              setScope('all')
              setOpen(false)
            }}
          >
            <span>All workspaces</span>
            {scope === 'all' ? <CheckIcon size={14} /> : null}
          </button>
          <div className="dropdown-sep" />
          {workspaces.map((workspace) => (
            <button
              key={workspace.id}
              type="button"
              role="menuitem"
              className={`dropdown-item${scope === workspace.id ? ' is-active' : ''}`}
              onClick={() => {
                setScope(workspace.id)
                setOpen(false)
              }}
            >
              <span>
                {workspace.name}
                {workspace.isDefault ? <span className="dropdown-tag">default</span> : null}
              </span>
              {scope === workspace.id ? <CheckIcon size={14} /> : null}
            </button>
          ))}
          <div className="dropdown-sep" />
          <Link
            to="/workspaces"
            className="dropdown-item dropdown-link"
            onClick={() => setOpen(false)}
          >
            <span>Manage workspaces</span>
            <ArrowRightIcon size={14} />
          </Link>
        </div>
      ) : null}
    </div>
  )
}
