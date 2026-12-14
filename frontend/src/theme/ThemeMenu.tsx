import { useEffect, useRef, useState, type CSSProperties } from 'react'

import {
  CheckIcon,
  MonitorIcon,
  MoonIcon,
  SlidersIcon,
  SunIcon,
  XIcon,
} from '@/components/icons'

import { useTheme } from './ThemeProvider'
import { ACCENTS, ACCENT_ORDER, THEME_MODES, type ThemePreference } from './tokens'

const modeIcon = {
  system: MonitorIcon,
  light: SunIcon,
  dark: MoonIcon,
} satisfies Record<ThemePreference, typeof SunIcon>

/**
 * Appearance popover: theme mode (system/light/dark) + interchangeable accent.
 * Lives in the rail so it is reachable from every page.
 */
export function ThemeMenu() {
  const { preference, accent, setPreference, setAccent } = useTheme()
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: MouseEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) setOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  const family = ACCENTS[accent]

  return (
    <div className="theme-switch" ref={ref}>
      <button
        type="button"
        className="rail-link rail-settings"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label="Appearance"
        data-label="Appearance"
        onClick={() => setOpen((value) => !value)}
      >
        <SlidersIcon size={19} />
        <span className="rail-label">Appearance</span>
      </button>

      {open ? (
        <div className="theme-pop" role="dialog" aria-label="Appearance settings">
          <div className="theme-pop-head">
            <span className="theme-pop-title">Appearance</span>
            <button
              type="button"
              className="icon-btn"
              aria-label="Close appearance settings"
              onClick={() => setOpen(false)}
            >
              <XIcon size={15} />
            </button>
          </div>

          <div className="theme-pop-label" id="theme-mode-label">
            Theme
          </div>
          <div className="seg" role="radiogroup" aria-labelledby="theme-mode-label">
            {THEME_MODES.map((option) => {
              const Icon = modeIcon[option.value]
              const active = preference === option.value
              return (
                <button
                  key={option.value}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  className={`seg-item${active ? ' is-active' : ''}`}
                  onClick={() => setPreference(option.value)}
                >
                  <Icon size={15} />
                  <span>{option.label}</span>
                </button>
              )
            })}
          </div>

          <div className="theme-pop-label" id="theme-accent-label">
            Accent color
          </div>
          <div className="swatch-row" role="radiogroup" aria-labelledby="theme-accent-label">
            {ACCENT_ORDER.map((name) => {
              const option = ACCENTS[name]
              const active = accent === name
              return (
                <button
                  key={name}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  aria-label={option.label}
                  title={`${option.label} · ${option.hint}`}
                  className={`swatch${active ? ' is-active' : ''}`}
                  style={{ '--swatch': option.swatch } as CSSProperties}
                  onClick={() => setAccent(name)}
                >
                  {active ? <CheckIcon size={13} className="swatch-check" /> : null}
                </button>
              )
            })}
          </div>
          <p className="theme-pop-hint">
            <strong>{family.label}</strong> · {family.hint}
          </p>
        </div>
      ) : null}
    </div>
  )
}
