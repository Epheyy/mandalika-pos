import type { BundleCatalog, BundleSettings } from '@mandalika/api'
import { BRAND } from '../../lib/brand'
import { parseMoneyInput } from '../../lib/moneyInput'

export const DEFAULT_LARGE_SIZES = ['100ml', '110ml', '120ml']

/**
 * The sizes the promotion editor offers: the default large sizes plus the top-level Standar sizes,
 * smallest first. Reads nothing but `standard`, so it holds against a backend without price groups.
 */
export function bundleSizeList(s: Pick<BundleSettings, 'standard'>): string[] {
  const num = (size: string): number => Number.parseInt(size, 10) || 0
  return [...new Set([...DEFAULT_LARGE_SIZES, ...s.standard.map((e) => e.size)])].sort((a, b) => num(a) - num(b))
}

/** Shown instead of the catalogue note: only the admin edits bundle prices and groups. */
export const BUNDLE_ADMIN_NOTE = 'Hanya admin yang bisa mengubah harga bundle.'

/** "Rp 850.000" or "850000" to a number; 0 when there is nothing to read. */
export const readPrice = (text: string): number => {
  const digits = parseMoneyInput(text)
  return digits ? Number(digits) : 0
}

export type AromaRow = {
  productId: string
  name: string
  offers: { key: string; text: string }[]
  notes: { key: string; text: string }[]
}

export const money = (price: number): string => BRAND.currency.format(price).replace(/ /g, ' ')

/** One row per product: a chip per offer and a note per reason it lacks a bundle. */
export function aromaRows(c: BundleCatalog, filter: 'all' | 'missing'): AromaRow[] {
  const rows = c.products.map((p): AromaRow => {
    const offers = p.offers.map((o) => ({
      key: `${o.line}|${o.size}`,
      text: `${o.lineShort ? `${o.lineShort} ` : ''}${o.size} · ${money(o.price)}`,
    }))
    const seen = new Set<string>()
    const notes: AromaRow['notes'] = []
    for (const m of p.missing) {
      const text = m.reason === 'no_atomizer' ? m.text : `${m.line ? shortOfLine(c, m.line) : m.size}: ${m.text}`
      if (seen.has(text)) continue
      seen.add(text)
      notes.push({ key: `${m.line}|${m.size}|${m.reason}`, text })
    }
    return { productId: p.productId, name: p.productName, offers, notes }
  })
  return filter === 'missing' ? rows.filter((r) => r.notes.length > 0) : rows
}

const shortOfLine = (c: BundleCatalog, line: string): string => c.lines.find((l) => l.line === line)?.short ?? line
