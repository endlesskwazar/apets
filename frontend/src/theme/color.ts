/**
 * Tiny, dependency-free color helpers used to derive the theme scales.
 * Everything the design system needs is computed from a handful of base
 * colors, so adding an accent family never means hand-writing dozens of
 * rgba() literals.
 */

export type RGB = [number, number, number]

const clamp = (value: number) => Math.max(0, Math.min(255, Math.round(value)))

export function parseHex(hex: string): RGB {
  const raw = hex.trim().replace(/^#/, '')
  const full =
    raw.length === 3
      ? raw
          .split('')
          .map((char) => char + char)
          .join('')
      : raw
  return [
    Number.parseInt(full.slice(0, 2), 16),
    Number.parseInt(full.slice(2, 4), 16),
    Number.parseInt(full.slice(4, 6), 16),
  ]
}

export function toHex(rgb: RGB): string {
  return `#${rgb.map((channel) => clamp(channel).toString(16).padStart(2, '0')).join('')}`
}

/** `alpha('#7C5CFF', 0.12)` -> `rgba(124, 92, 255, 0.12)` */
export function alpha(hex: string, opacity: number): string {
  const [r, g, b] = parseHex(hex)
  return `rgba(${r}, ${g}, ${b}, ${Number(opacity.toFixed(3))})`
}

/** Linear mix in sRGB. `amount = 0` returns `from`, `amount = 1` returns `to`. */
export function mix(from: string, to: string, amount: number): string {
  const a = parseHex(from)
  const b = parseHex(to)
  const t = Math.max(0, Math.min(1, amount))
  return toHex([
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
    a[2] + (b[2] - a[2]) * t,
  ])
}

/** Relative luminance per WCAG 2.1, used to pick readable foregrounds. */
export function luminance(hex: string): number {
  const [r, g, b] = parseHex(hex).map((channel) => {
    const c = channel / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

export function contrastRatio(a: string, b: string): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (light + 0.05) / (dark + 0.05)
}

/** Picks white or near-black depending on which is more readable on `background`. */
export function readableOn(background: string, light = '#ffffff', dark = '#0f172a'): string {
  return contrastRatio(background, light) >= contrastRatio(background, dark) ? light : dark
}
