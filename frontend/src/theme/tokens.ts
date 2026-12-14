/**
 * Design tokens for the apets dashboard.
 *
 * One source of truth for both CSS and JS:
 *  - `buildTheme(mode, accent)` returns a flat map of CSS custom properties
 *    that <ThemeProvider> writes onto <html>, plus resolved colors for
 *    canvas/SVG charts that cannot read CSS variables.
 *
 * Adding a new accent = add one entry to `ACCENTS`.
 * Adding a new semantic surface = add it to the mode palette and expose it
 * in `buildTheme`. Nothing else in the app needs to know about raw hex values.
 */

import { alpha, mix, readableOn } from './color'

export type ThemeMode = 'dark' | 'light'
export type ThemePreference = ThemeMode | 'system'
export type AccentName = 'indigo' | 'cyan' | 'emerald'

type AccentScale = {
  /** Brand color used for buttons, rings and charts. */
  base: string
  /** Lighter (dark mode) or deeper (light mode) variant for text/icons. */
  hi: string
  /** Accent-colored text that sits on `soft` fills. */
  text: string
  gradFrom: string
  gradTo: string
  gradDeep: string
}

type AccentFamily = {
  label: string
  hint: string
  /** Representative swatch for the picker (always dark-mode friendly). */
  swatch: string
  dark: AccentScale
  light: AccentScale
}

export const ACCENTS: Record<AccentName, AccentFamily> = {
  indigo: {
    label: 'Electric Indigo',
    hint: 'Brand default',
    swatch: '#7C5CFF',
    dark: {
      base: '#7C5CFF',
      hi: '#9D8CFF',
      text: '#C6BCFF',
      gradFrom: '#8F7EF9',
      gradTo: '#6C56E8',
      gradDeep: '#4C3BBD',
    },
    light: {
      base: '#5936F7',
      hi: '#5936F7',
      text: '#4C1D95',
      gradFrom: '#7C5CFF',
      gradTo: '#5936F7',
      gradDeep: '#3B1FD6',
    },
  },
  cyan: {
    label: 'Cyber Cyan',
    hint: 'Tech & telecom',
    swatch: '#38B0FF',
    dark: {
      base: '#38B0FF',
      hi: '#7CCBFF',
      text: '#A5DBFF',
      gradFrom: '#38B0FF',
      gradTo: '#2563EB',
      gradDeep: '#1D4ED8',
    },
    light: {
      base: '#0284C7',
      hi: '#0284C7',
      text: '#075985',
      gradFrom: '#38B0FF',
      gradTo: '#0284C7',
      gradDeep: '#075985',
    },
  },
  emerald: {
    label: 'Emerald Mint',
    hint: 'Fintech & health',
    swatch: '#10B981',
    dark: {
      base: '#10B981',
      hi: '#34D399',
      text: '#A7F3D0',
      gradFrom: '#34D399',
      gradTo: '#059669',
      gradDeep: '#047857',
    },
    light: {
      base: '#059669',
      hi: '#059669',
      text: '#065F46',
      gradFrom: '#34D399',
      gradTo: '#059669',
      gradDeep: '#047857',
    },
  },
}

export const ACCENT_ORDER: AccentName[] = ['indigo', 'cyan', 'emerald']

export const THEME_MODES: { value: ThemePreference; label: string }[] = [
  { value: 'system', label: 'System' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
]

/* ------------------------------ mode palettes ----------------------------- */

type ModePalette = {
  appBg: string
  surface: string
  elevated: string
  subtle: string
  code: string
  textPrimary: string
  textSecondary: string
  textMuted: string
  borderSubdued: string
  borderProminent: string
  borderStrong: string
  fillSubtle: string
  fill1: string
  fill2: string
  fill3: string
  fill4: string
  fillTrack: string
  hoverFaint: string
  railBg: string
  railBgSolid: string
  overlay: string
  modalGrad: string
  cardSheen: string
  shadow: string
  shadowModal: string
  chartGrid: string
  donutTrack: string
  scrollbarThumb: string
  syntaxFg: string
  syntaxString: string
  syntaxComment: string
  syntaxMethod: string
}

const MODES: Record<ThemeMode, ModePalette> = {
  dark: {
    appBg: '#0B0A0F',
    surface: '#131219',
    elevated: '#1A1922',
    subtle: '#22202E',
    code: '#0A0A10',
    textPrimary: '#FFFFFF',
    textSecondary: '#94A3B8',
    textMuted: '#52526B',
    borderSubdued: '#1E1C28',
    borderProminent: '#2D2A3D',
    borderStrong: 'rgba(255, 255, 255, 0.17)',
    fillSubtle: alpha('#ffffff', 0.022),
    fill1: alpha('#ffffff', 0.035),
    fill2: alpha('#ffffff', 0.055),
    fill3: alpha('#ffffff', 0.07),
    fill4: alpha('#ffffff', 0.09),
    fillTrack: alpha('#ffffff', 0.06),
    hoverFaint: alpha('#ffffff', 0.018),
    railBg: alpha('#0B0A0F', 0.72),
    railBgSolid: alpha('#0B0A0F', 0.92),
    overlay: 'rgba(0, 0, 0, 0.6)',
    modalGrad: 'linear-gradient(180deg, #16161F, #101016)',
    cardSheen: 'linear-gradient(180deg, rgba(255, 255, 255, 0.028), rgba(255, 255, 255, 0) 46%)',
    shadow: '0 24px 60px -24px rgba(0, 0, 0, 0.85)',
    shadowModal: '0 40px 90px -24px rgba(0, 0, 0, 0.92)',
    chartGrid: alpha('#ffffff', 0.045),
    donutTrack: alpha('#ffffff', 0.06),
    scrollbarThumb: alpha('#ffffff', 0.12),
    syntaxFg: '#A9A7BD',
    syntaxString: '#6EE7A0',
    syntaxComment: '#52526B',
    syntaxMethod: '#F5B544',
  },
  light: {
    appBg: '#F8FAFC',
    surface: '#FFFFFF',
    elevated: '#F1F5F9',
    subtle: '#E2E8F0',
    code: '#F1F5F9',
    textPrimary: '#0F172A',
    textSecondary: '#475569',
    textMuted: '#94A3B8',
    borderSubdued: '#E2E8F0',
    borderProminent: '#CBD5E1',
    borderStrong: '#94A3B8',
    fillSubtle: alpha('#0F172A', 0.03),
    fill1: alpha('#0F172A', 0.04),
    fill2: alpha('#0F172A', 0.06),
    fill3: alpha('#0F172A', 0.08),
    fill4: alpha('#0F172A', 0.1),
    fillTrack: alpha('#0F172A', 0.08),
    hoverFaint: alpha('#0F172A', 0.02),
    railBg: alpha('#F8FAFC', 0.8),
    railBgSolid: alpha('#F8FAFC', 0.94),
    overlay: 'rgba(15, 23, 42, 0.4)',
    modalGrad: 'linear-gradient(180deg, #FFFFFF, #F8FAFC)',
    cardSheen: 'linear-gradient(180deg, rgba(15, 23, 42, 0.012), rgba(15, 23, 42, 0) 46%)',
    shadow: '0 24px 60px -24px rgba(15, 23, 42, 0.22)',
    shadowModal: '0 40px 90px -24px rgba(15, 23, 42, 0.28)',
    chartGrid: alpha('#0F172A', 0.07),
    donutTrack: alpha('#0F172A', 0.08),
    scrollbarThumb: alpha('#0F172A', 0.18),
    syntaxFg: '#334155',
    syntaxString: '#047857',
    syntaxComment: '#94A3B8',
    syntaxMethod: '#B45309',
  },
}

/* ---------------------------- functional states --------------------------- */

type StatusScale = {
  solid: string
  text: string
  soft: string
  border: string
}

type StatusPalette = Record<'success' | 'warning' | 'danger' | 'info' | 'neutral', StatusScale>

const STATUS: Record<ThemeMode, StatusPalette> = {
  dark: {
    success: {
      solid: '#10B981',
      text: '#6EE7A0',
      soft: 'rgba(16, 185, 129, 0.12)',
      border: 'rgba(16, 185, 129, 0.24)',
    },
    warning: {
      solid: '#F59E0B',
      text: '#F7C56A',
      soft: 'rgba(245, 158, 11, 0.12)',
      border: 'rgba(245, 158, 11, 0.24)',
    },
    danger: {
      solid: '#EF4444',
      text: '#FCA5A5',
      soft: 'rgba(239, 68, 68, 0.12)',
      border: 'rgba(239, 68, 68, 0.24)',
    },
    info: {
      solid: '#38B0FF',
      text: '#93C5FD',
      soft: 'rgba(56, 176, 255, 0.12)',
      border: 'rgba(56, 176, 255, 0.24)',
    },
    neutral: {
      solid: '#94A3B8',
      text: '#94A3B8',
      soft: 'rgba(148, 163, 184, 0.12)',
      border: 'rgba(148, 163, 184, 0.24)',
    },
  },
  light: {
    success: { solid: '#059669', text: '#047857', soft: '#DCFCE7', border: '#A7F3D0' },
    warning: { solid: '#D97706', text: '#B45309', soft: '#FEF3C7', border: '#FDE68A' },
    danger: { solid: '#DC2626', text: '#B91C1C', soft: '#FEE2E2', border: '#FECACA' },
    info: { solid: '#0284C7', text: '#0369A1', soft: '#E0F2FE', border: '#BAE6FD' },
    neutral: { solid: '#64748B', text: '#475569', soft: '#F1F5F9', border: '#E2E8F0' },
  },
}

/* --------------------------------- helpers -------------------------------- */

function svgUrl(body: string): string {
  return `url("data:image/svg+xml,${body}")`
}

function chevron(color: string): string {
  return svgUrl(
    `%3Csvg xmlns='http://www.w3.org/2000/svg' width='10' height='6' viewBox='0 0 10 6' fill='none'%3E%3Cpath d='M1 1l4 4 4-4' stroke='${encodeURIComponent(
      color,
    )}' stroke-width='1.4' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E`,
  )
}

/** Accent-derived tokens for a single mode. */
function accentScale(mode: ThemeMode, scale: AccentScale) {
  const dark = mode === 'dark'
  const { base, hi, text } = scale

  return {
    accent: base,
    accentHi: hi,
    accentText: text,
    accentSoft: dark ? alpha(base, 0.12) : mix(base, '#FFFFFF', 0.92),
    accentSoftStrong: dark ? alpha(base, 0.45) : mix(base, '#FFFFFF', 0.12),
    accentBorder: dark ? alpha(base, 0.28) : mix(base, '#FFFFFF', 0.68),
    accentBorderSubtle: dark ? alpha(base, 0.16) : mix(base, '#FFFFFF', 0.8),
    accentBorderStrong: dark ? alpha(base, 0.55) : mix(base, '#FFFFFF', 0.45),
    accentWash: dark ? alpha(base, 0.05) : mix(base, '#FFFFFF', 0.95),
    accentWashFaint: dark ? alpha(base, 0.015) : mix(base, '#FFFFFF', 0.985),
    accentGlow: dark ? alpha(base, 0.9) : alpha(base, 0.3),
    accentOn: readableOn(base),
    accentToday: dark ? alpha(base, 0.34) : mix(base, '#FFFFFF', 0.78),
    accentTodayText: dark ? '#FFFFFF' : base,
    accentHeat: dark
      ? [alpha(base, 0.12), alpha(base, 0.24), alpha(base, 0.4), alpha(base, 0.62)]
      : [mix(base, '#FFFFFF', 0.94), mix(base, '#FFFFFF', 0.84), mix(base, '#FFFFFF', 0.7), base],
    accentHeatText: dark
      ? [mix(base, '#FFFFFF', 0.45), mix(base, '#FFFFFF', 0.65), mix(base, '#FFFFFF', 0.85), '#FFFFFF']
      : [base, base, base, '#FFFFFF'],
    chartAccent: dark ? hi : base,
    btnGrad: dark
      ? `linear-gradient(180deg, ${mix(base, '#FFFFFF', 0.12)}, ${mix(base, '#000000', 0.12)})`
      : `linear-gradient(180deg, ${mix(base, '#FFFFFF', 0.08)}, ${mix(base, '#000000', 0.06)})`,
    btnGradHover: dark
      ? `linear-gradient(180deg, ${mix(base, '#FFFFFF', 0.2)}, ${mix(base, '#000000', 0.06)})`
      : `linear-gradient(180deg, ${mix(base, '#FFFFFF', 0.16)}, ${base})`,
    btnBorder: dark ? alpha('#FFFFFF', 0.18) : alpha(base, 0.35),
    btnBorderHover: dark ? alpha('#FFFFFF', 0.26) : alpha(base, 0.5),
    btnInset: dark ? alpha('#FFFFFF', 0.18) : alpha('#FFFFFF', 0.45),
    logoGrad: dark
      ? `linear-gradient(145deg, ${mix(base, '#FFFFFF', 0.16)}, ${mix(base, '#000000', 0.2)} 60%, ${mix(base, '#000000', 0.4)})`
      : `linear-gradient(145deg, ${scale.gradFrom}, ${base} 60%, ${scale.gradDeep})`,
    budgetGrad: `radial-gradient(120% 130% at 0% 0%, ${scale.gradFrom} 0%, ${scale.gradTo} 46%, ${scale.gradDeep} 100%)`,
    budgetShadow: dark ? alpha(scale.gradTo, 0.55) : alpha(base, 0.35),
    budgetBorder: alpha('#FFFFFF', dark ? 0.14 : 0.22),
    budgetHairline: alpha('#FFFFFF', dark ? 0.12 : 0.2),
    budgetTrack: alpha('#FFFFFF', dark ? 0.22 : 0.3),
    budgetText: alpha('#FFFFFF', dark ? 0.72 : 0.82),
    budgetTextMuted: alpha('#FFFFFF', dark ? 0.62 : 0.75),
    budgetSelectBg: alpha('#FFFFFF', dark ? 0.14 : 0.18),
    budgetSelectBorder: alpha('#FFFFFF', dark ? 0.22 : 0.3),
    budgetOptionBg: dark ? '#2A2350' : scale.gradDeep,
    focusRing: alpha(base, dark ? 0.65 : 0.45),
    selectionBg: alpha(base, dark ? 0.4 : 0.22),
  }
}

/* ---------------------------------- theme --------------------------------- */

export type ThemeColors = {
  appBg: string
  accent: string
  accentHi: string
  accentText: string
  accentSoft: string
  onAccent: string
  success: string
  successText: string
  warning: string
  warningText: string
  danger: string
  dangerText: string
  info: string
  infoText: string
  neutral: string
  neutralText: string
  chart: {
    requests: string
    tokens: string
    spend: string
    latency: string
    firstToken: string
    tokensPerSec: string
  }
  heat: {
    levels: string[]
    text: string[]
  }
  providerFallback: string
}

export type Theme = {
  mode: ThemeMode
  accent: AccentName
  /** Flat `--token: value` map applied to <html>. */
  cssVars: Record<string, string>
  /** Resolved values for SVG/canvas rendering and inline styles. */
  colors: ThemeColors
}

export function buildTheme(mode: ThemeMode, accent: AccentName): Theme {
  const palette = MODES[mode]
  const status = STATUS[mode]
  const scale = accentScale(mode, ACCENTS[accent][mode])
  const chartAccent = scale.chartAccent

  const cssVars: Record<string, string> = {
    /* surfaces */
    '--bg-app': palette.appBg,
    '--bg-surface': palette.surface,
    '--bg-elevated': palette.elevated,
    '--bg-subtle': palette.subtle,
    '--bg-code': palette.code,

    /* typography */
    '--text-primary': palette.textPrimary,
    '--text-secondary': palette.textSecondary,
    '--text-muted': palette.textMuted,

    /* borders */
    '--border-subdued': palette.borderSubdued,
    '--border-prominent': palette.borderProminent,
    '--border-strong': palette.borderStrong,

    /* neutral fills (hover, selected, inputs) */
    '--fill-subtle': palette.fillSubtle,
    '--fill-1': palette.fill1,
    '--fill-2': palette.fill2,
    '--fill-3': palette.fill3,
    '--fill-4': palette.fill4,
    '--fill-track': palette.fillTrack,
    '--fill-hover-faint': palette.hoverFaint,

    /* chrome */
    '--rail-bg': palette.railBg,
    '--rail-bg-solid': palette.railBgSolid,
    '--overlay': palette.overlay,
    '--modal-grad': palette.modalGrad,
    '--card-sheen': palette.cardSheen,
    '--shadow': palette.shadow,
    '--shadow-modal': palette.shadowModal,
    '--scrollbar-thumb': palette.scrollbarThumb,
    '--chart-grid': palette.chartGrid,
    '--donut-track': palette.donutTrack,
    '--app-glow-1': alpha(scale.accent, mode === 'dark' ? 0.1 : 0.07),
    '--app-glow-2': alpha(status.info.solid, mode === 'dark' ? 0.05 : 0.04),
    '--select-arrow': chevron(palette.textSecondary),
    '--select-arrow-on-accent': chevron('#FFFFFF'),
    '--syntax-fg': palette.syntaxFg,
    '--syntax-key': scale.accentText,
    '--syntax-string': palette.syntaxString,
    '--syntax-comment': palette.syntaxComment,
    '--syntax-method': palette.syntaxMethod,

    /* accent */
    '--accent': scale.accent,
    '--accent-hi': scale.accentHi,
    '--accent-text': scale.accentText,
    '--accent-soft': scale.accentSoft,
    '--accent-soft-strong': scale.accentSoftStrong,
    '--accent-border': scale.accentBorder,
    '--accent-border-subtle': scale.accentBorderSubtle,
    '--accent-border-strong': scale.accentBorderStrong,
    '--accent-wash': scale.accentWash,
    '--accent-wash-faint': scale.accentWashFaint,
    '--accent-glow': scale.accentGlow,
    '--accent-on': scale.accentOn,
    '--accent-today': scale.accentToday,
    '--accent-today-text': scale.accentTodayText,
    '--accent-1': scale.accentHeat[0],
    '--accent-2': scale.accentHeat[1],
    '--accent-3': scale.accentHeat[2],
    '--accent-4': scale.accentHeat[3],
    '--accent-1-text': scale.accentHeatText[0],
    '--accent-2-text': scale.accentHeatText[1],
    '--accent-3-text': scale.accentHeatText[2],
    '--accent-4-text': scale.accentHeatText[3],
    '--selection-bg': scale.selectionBg,
    '--focus-ring': scale.focusRing,

    /* accent gradients */
    '--btn-grad': scale.btnGrad,
    '--btn-grad-hover': scale.btnGradHover,
    '--btn-border': scale.btnBorder,
    '--btn-border-hover': scale.btnBorderHover,
    '--btn-inset': scale.btnInset,
    '--logo-grad': scale.logoGrad,

    /* accent card (budget) */
    '--budget-grad': scale.budgetGrad,
    '--budget-shadow': scale.budgetShadow,
    '--budget-border': scale.budgetBorder,
    '--budget-hairline': scale.budgetHairline,
    '--budget-track': scale.budgetTrack,
    '--budget-text': scale.budgetText,
    '--budget-text-muted': scale.budgetTextMuted,
    '--budget-select-bg': scale.budgetSelectBg,
    '--budget-select-border': scale.budgetSelectBorder,
    '--budget-option-bg': scale.budgetOptionBg,

    /* functional */
    '--success': status.success.solid,
    '--success-text': status.success.text,
    '--success-soft': status.success.soft,
    '--success-border': status.success.border,
    '--warning': status.warning.solid,
    '--warning-text': status.warning.text,
    '--warning-soft': status.warning.soft,
    '--warning-border': status.warning.border,
    '--danger': status.danger.solid,
    '--danger-text': status.danger.text,
    '--danger-soft': status.danger.soft,
    '--danger-border': status.danger.border,
    '--info': status.info.solid,
    '--info-text': status.info.text,
    '--info-soft': status.info.soft,
    '--info-border': status.info.border,
    '--neutral': status.neutral.solid,
    '--neutral-text': status.neutral.text,
    '--neutral-soft': status.neutral.soft,
    '--neutral-border': status.neutral.border,
  }

  const colors: ThemeColors = {
    appBg: palette.appBg,
    accent: scale.accent,
    accentHi: scale.accentHi,
    accentText: scale.accentText,
    accentSoft: scale.accentSoft,
    onAccent: scale.accentOn,
    success: status.success.solid,
    successText: status.success.text,
    warning: status.warning.solid,
    warningText: status.warning.text,
    danger: status.danger.solid,
    dangerText: status.danger.text,
    info: status.info.solid,
    infoText: status.info.text,
    neutral: status.neutral.solid,
    neutralText: status.neutral.text,
    chart: {
      requests: chartAccent,
      tokens: status.info.solid,
      spend: status.success.solid,
      latency: status.warning.solid,
      firstToken: status.warning.solid,
      tokensPerSec: status.success.solid,
    },
    heat: {
      levels: scale.accentHeat,
      text: scale.accentHeatText,
    },
    providerFallback: palette.textSecondary,
  }

  return { mode, accent, cssVars, colors }
}
