import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react'

import {
  ACCENTS,
  buildTheme,
  type AccentName,
  type Theme,
  type ThemeColors,
  type ThemeMode,
  type ThemePreference,
} from './tokens'

const STORAGE_KEY = 'apets:appearance'

type Appearance = {
  preference: ThemePreference
  accent: AccentName
}

const DEFAULT_APPEARANCE: Appearance = { preference: 'dark', accent: 'indigo' }

const isPreference = (value: unknown): value is ThemePreference =>
  value === 'system' || value === 'light' || value === 'dark'

const isAccent = (value: unknown): value is AccentName =>
  typeof value === 'string' && value in ACCENTS

function readAppearance(): Appearance {
  if (typeof window === 'undefined') return DEFAULT_APPEARANCE
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return DEFAULT_APPEARANCE
    const parsed = JSON.parse(raw) as Partial<Appearance>
    return {
      preference: isPreference(parsed.preference) ? parsed.preference : DEFAULT_APPEARANCE.preference,
      accent: isAccent(parsed.accent) ? parsed.accent : DEFAULT_APPEARANCE.accent,
    }
  } catch {
    return DEFAULT_APPEARANCE
  }
}

function writeAppearance(appearance: Appearance): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(appearance))
  } catch {
    /* storage can be unavailable (private mode, quota) — the theme still works */
  }
}

function systemMode(): ThemeMode {
  if (typeof window === 'undefined') return 'dark'
  return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark'
}

export function resolveMode(preference: ThemePreference, system: ThemeMode): ThemeMode {
  return preference === 'system' ? system : preference
}

/** Writes the token map + data attributes onto <html>. Idempotent. */
export function applyTheme(theme: Theme): void {
  if (typeof document === 'undefined') return
  const root = document.documentElement
  for (const [token, value] of Object.entries(theme.cssVars)) {
    root.style.setProperty(token, value)
  }
  root.dataset.theme = theme.mode
  root.dataset.accent = theme.accent
  root.style.colorScheme = theme.mode

  const themeColor = document.querySelector('meta[name="theme-color"]')
  if (themeColor) themeColor.setAttribute('content', theme.colors.appBg)
}

/**
 * Applies the persisted theme before React mounts so the first paint already
 * has the right colors (no flash of the wrong theme).
 */
export function initTheme(): void {
  const { preference, accent } = readAppearance()
  applyTheme(buildTheme(resolveMode(preference, systemMode()), accent))
}

export type ThemeValue = {
  /** User preference, may be `system`. */
  preference: ThemePreference
  /** Concrete theme currently rendered. */
  mode: ThemeMode
  accent: AccentName
  colors: ThemeColors
  setPreference: (preference: ThemePreference) => void
  setAccent: (accent: AccentName) => void
  /** Flip between light and dark, leaving `system` behind. */
  toggleMode: () => void
}

const ThemeContext = createContext<ThemeValue | null>(null)

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [appearance, setAppearance] = useState<Appearance>(readAppearance)
  const [system, setSystem] = useState<ThemeMode>(systemMode)

  // Follow the OS while the preference is `system`.
  useEffect(() => {
    if (typeof window === 'undefined') return
    const query = window.matchMedia('(prefers-color-scheme: light)')
    const onChange = () => setSystem(query.matches ? 'light' : 'dark')
    query.addEventListener('change', onChange)
    return () => query.removeEventListener('change', onChange)
  }, [])

  const mode = resolveMode(appearance.preference, system)
  const theme = useMemo(() => buildTheme(mode, appearance.accent), [mode, appearance.accent])

  useLayoutEffect(() => {
    applyTheme(theme)
  }, [theme])

  useEffect(() => {
    writeAppearance(appearance)
  }, [appearance])

  const setPreference = useCallback((preference: ThemePreference) => {
    setAppearance((current) => ({ ...current, preference }))
  }, [])

  const setAccent = useCallback((accent: AccentName) => {
    setAppearance((current) => ({ ...current, accent }))
  }, [])

  const toggleMode = useCallback(() => {
    setAppearance((current) => ({
      ...current,
      preference: resolveMode(current.preference, system) === 'dark' ? 'light' : 'dark',
    }))
  }, [system])

  const value = useMemo<ThemeValue>(
    () => ({
      preference: appearance.preference,
      mode,
      accent: appearance.accent,
      colors: theme.colors,
      setPreference,
      setAccent,
      toggleMode,
    }),
    [appearance.preference, appearance.accent, mode, theme.colors, setPreference, setAccent, toggleMode],
  )

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
}

export function useTheme(): ThemeValue {
  const value = useContext(ThemeContext)
  if (!value) throw new Error('useTheme must be used inside <ThemeProvider>')
  return value
}
