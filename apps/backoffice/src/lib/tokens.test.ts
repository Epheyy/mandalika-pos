import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { BRAND_SKINS, resolveBrand, type BrandId } from './brand'

// The contrast table reads the colours the Backoffice really uses: the palette and the local token map in erp.css.
const css = readFileSync(new URL('../erp.css', import.meta.url), 'utf8')

const declared = new Map<string, string>()
for (const m of css.matchAll(/^\s*--([a-z0-9-]+):\s*([^;]+);/gm)) if (!declared.has(m[1])) declared.set(m[1], m[2].trim())

type Rgb = [number, number, number]

const hex = (rgb: Rgb) => '#' + rgb.map((c) => Math.round(c).toString(16).padStart(2, '0')).join('')
const parseHex = (h: string): Rgb => {
  const n = parseInt(h.slice(1), 16)
  return [(n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff]
}

/** `a, b` split at the commas outside brackets. */
function splitTop(s: string): string[] {
  const parts: string[] = []
  let depth = 0
  let from = 0
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '(') depth++
    else if (s[i] === ')') depth--
    else if (s[i] === ',' && depth === 0) { parts.push(s.slice(from, i).trim()); from = i + 1 }
  }
  parts.push(s.slice(from).trim())
  return parts
}

/** A colour as written in erp.css: #rrggbb, var(--x), or color-mix(in srgb, A p%, B). */
function resolve(value: string): Rgb {
  const v = value.trim()
  if (/^#[0-9a-f]{6}$/i.test(v)) return parseHex(v)
  const ref = v.match(/^var\(--([a-z0-9-]+)\)$/)
  if (ref) {
    const next = declared.get(ref[1])
    if (!next) throw new Error(`--${ref[1]} is not declared in erp.css`)
    return resolve(next)
  }
  const mix = v.match(/^color-mix\(in srgb,(.*)\)$/s)
  if (mix) {
    const [first, second] = splitTop(mix[1])
    const [color, pct] = first.match(/^(.*)\s+(\d+(?:\.\d+)?)%$/)!.slice(1)
    const a = resolve(color)
    const b = resolve(second)
    const p = Number(pct) / 100
    return [0, 1, 2].map((i) => a[i] * p + b[i] * (1 - p)) as Rgb
  }
  throw new Error(`cannot read colour "${v}"`)
}

const token = (name: string) => resolve(`var(--${name})`)
/** `fg` at `alpha` laid over `bg` (a utility such as text-sidebar-foreground/85). */
const over = (fg: Rgb, alpha: number, bg: Rgb): Rgb => [0, 1, 2].map((i) => fg[i] * alpha + bg[i] * (1 - alpha)) as Rgb

function luminance(rgb: Rgb): number {
  const [r, g, b] = rgb.map((c8) => {
    const c = c8 / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

export function contrast(a: Rgb, b: Rgb): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

const TEXT = 4.5
const FOCUS_RING = 3
const sidebar = token('sidebar')
const sidebarText = token('sidebar-foreground')

describe('colour reader', () => {
  it('reads plain colours, references and color-mix like the browser', () => {
    expect(hex(token('foreground'))).toBe('#19293b')
    expect(hex(token('color-ink-900'))).toBe('#19293b')
    expect(hex(resolve('color-mix(in srgb, #000000 50%, #ffffff)'))).toBe('#808080')
    expect(hex(token('color-ok-bg'))).toMatch(/^#[0-9a-f]{6}$/)
  })
})

describe('contrast table of the Backoffice palette (WCAG 2.x)', () => {
  const text: Array<[string, Rgb, Rgb]> = [
    ['body text on the page', token('foreground'), token('background')],
    ['body text on a card', token('foreground'), token('card')],
    ['muted text on the page', token('muted-foreground'), token('background')],
    ['muted text on a card', token('muted-foreground'), token('card')],
    ['muted text on a muted surface (table headers)', token('muted-foreground'), token('muted')],
    ['dark ink on a muted surface', token('color-ink-700'), token('muted')],
    ['link on a card', token('color-brand-strong'), token('card')],
    ['link on the page', token('color-brand-strong'), token('background')],
    ['link on a muted surface', token('color-brand-strong'), token('muted')],
    ['page title (primary) on a card', token('primary'), token('card')],
    ['primary button label', token('primary-foreground'), token('primary')],
    ['primary button label on hover', token('primary-foreground'), token('color-brand-strong-hover')],
    ['success badge', token('color-ok'), token('color-ok-bg')],
    ['warning badge', token('color-warn-strong'), token('color-warn-bg')],
    ['danger badge', token('color-danger'), token('color-danger-bg')],
    ['info badge', token('color-info'), token('color-info-bg')],
    ['promo badge', token('color-promo'), token('color-promo-bg')],
    ['reward badge', token('color-reward'), token('color-reward-bg')],
    ['danger text on a card', token('destructive'), token('card')],
    ['danger button label', token('destructive-foreground'), token('destructive')],
    ['sidebar text', sidebarText, sidebar],
    ['sidebar menu item (85%)', over(sidebarText, 0.85, sidebar), sidebar],
    ['sidebar subtitle (80%)', over(sidebarText, 0.8, sidebar), sidebar],
    ['sidebar shortcut hint (75%)', over(sidebarText, 0.75, sidebar), sidebar],
    ['sidebar search placeholder (70%)', over(sidebarText, 0.7, sidebar), sidebar],
    ['sidebar group heading', token('sidebar-accent'), sidebar],
  ]
  it.each(text)('%s reaches 4.5:1', (_name, fg, bg) => {
    expect(contrast(fg, bg)).toBeGreaterThanOrEqual(TEXT)
  })

  // The outlines the stylesheet draws: erp.css (content and header: foreground; sidebar: secondary) and the
  // `focus-visible:ring-brand-strong` utility of the shared controls.
  const rings: Array<[string, Rgb, Rgb]> = [
    ['content outline on a card', token('foreground'), token('card')],
    ['content outline on the page', token('foreground'), token('background')],
    ['content outline on a muted surface', token('foreground'), token('muted')],
    ['sidebar outline on the sidebar', token('secondary'), sidebar],
    ['control ring on a card', token('color-brand-strong'), token('card')],
    ['control ring on the page', token('color-brand-strong'), token('background')],
  ]
  it.each(rings)('focus ring: %s reaches 3:1', (_name, ring, bg) => {
    expect(contrast(ring, bg)).toBeGreaterThanOrEqual(FOCUS_RING)
  })

  it('documents that the unused --ring token (#6f9fbc) is below 3:1 on a card: no rule uses it', () => {
    expect(contrast(token('ring'), token('card'))).toBeLessThan(FOCUS_RING)
    expect(css.match(/var\(--ring\)/g)).toBeNull()
  })

  it('documents that the sidebar accent colour is for the dark sidebar only: it is below 4.5:1 on a card', () => {
    expect(contrast(token('sidebar-accent'), token('card'))).toBeLessThan(TEXT)
  })
})

describe('brand registry', () => {
  it('falls back to Mandalika for unknown or empty values', () => {
    expect(resolveBrand(undefined).id).toBe('mandalika')
    expect(resolveBrand('').id).toBe('mandalika')
    expect(resolveBrand('nope').id).toBe('mandalika')
    expect(resolveBrand(' Flamboyan ').id).toBe('flamboyan')
  })

  it('keeps the Mandalika logo literal that tests/browser/serve-app.mjs rewrites', () => {
    const src = readFileSync(new URL('./brand.ts', import.meta.url), 'utf8')
    expect(src).toContain('https://mandalikaperfume.co.id/wp-content/uploads/2025/02/GOLD-Tanpa-Text-Bawah.png')
  })

  it.each(Object.keys(BRAND_SKINS) as BrandId[])('the %s brand carries a name and a logo only, no colours', (id) => {
    const skin = BRAND_SKINS[id]
    expect(skin.name).not.toBe('')
    expect(skin.logoUrl).not.toBe('')
    expect(Object.keys(skin).sort()).toEqual(['id', 'logo', 'logoUrl', 'name', 'tagline'])
  })
})
