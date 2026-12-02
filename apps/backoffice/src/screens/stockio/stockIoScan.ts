import type { Product, StockIoDirection } from '@mandalika/api'
import { variantLabel } from '@mandalika/types'
import type { FormLine } from './stockIoForm'

/** The server accepts at most this many lines per document. */
export const MAX_SCAN_LINES = 500

export interface ScanVariant {
  productId: string
  variantSize: string
  productName: string
}

export interface ScanCatalog {
  byBarcode: Map<string, ScanVariant>
  bySku: Map<string, ScanVariant[]>
}

export type ScanResolution = { kind: 'ok'; v: ScanVariant } | { kind: 'unknown' } | { kind: 'ambiguous' }

/** A fresh line for a scanned variant: new key, the outlet's stock, qty 1, no reason yet. */
export type LineFactory = (v: ScanVariant, direction: StockIoDirection) => FormLine

const skuKey = (s: string): string => s.trim().toUpperCase()

/** Barcode and SKU lookup over active products only. */
export function buildScanCatalog(products: readonly Product[]): ScanCatalog {
  const byBarcode = new Map<string, ScanVariant>()
  const bySku = new Map<string, ScanVariant[]>()
  for (const p of products) {
    if (!p.id || !p.isActive) continue
    for (const variant of p.variants) {
      const v: ScanVariant = { productId: p.id, variantSize: variant.size, productName: p.name }
      if (variant.barcode) byBarcode.set(variant.barcode, v)
      if (variant.sku) {
        const k = skuKey(variant.sku)
        bySku.set(k, [...(bySku.get(k) ?? []), v])
      }
    }
  }
  return { byBarcode, bySku }
}

/** Barcode first, then a SKU that names exactly one variant. */
export function resolveCode(cat: ScanCatalog, code: string): ScanResolution {
  const t = code.trim()
  const byCode = cat.byBarcode.get(t)
  if (byCode) return { kind: 'ok', v: byCode }
  const hits = cat.bySku.get(skuKey(t)) ?? []
  if (hits.length === 1) return { kind: 'ok', v: hits[0] }
  return hits.length > 1 ? { kind: 'ambiguous' } : { kind: 'unknown' }
}

export interface ApplyScanResult {
  lines: FormLine[]
  result: 'added' | 'incremented' | 'limit'
}

/** +1 on the last line with this product, size and direction, else a new line. Returns new arrays. */
export function applyScan(lines: readonly FormLine[], v: ScanVariant, direction: StockIoDirection, newLine: LineFactory): ApplyScanResult {
  let at = -1
  for (let i = lines.length - 1; i >= 0; i--) {
    const l = lines[i]
    if (l.productId === v.productId && l.variantSize === v.variantSize && l.direction === direction) {
      at = i
      break
    }
  }
  if (at >= 0) {
    const t = lines[at].qty.trim()
    const next = /^\d+$/.test(t) ? String(Number(t) + 1) : '1'
    return { lines: lines.map((l, i) => (i === at ? { ...l, qty: next } : l)), result: 'incremented' }
  }
  if (lines.length >= MAX_SCAN_LINES) return { lines: lines as FormLine[], result: 'limit' }
  return { lines: [...lines, newLine(v, direction)], result: 'added' }
}

export interface ScanEnterResult {
  lines: FormLine[]
  /** Shown for a few seconds; null when there was nothing to say. */
  message: string | null
  /** True when the code matched and the search box should be emptied. */
  clearSearch: boolean
  /** True when the text stays but should be selected, so the next scan replaces it instead of appending. */
  selectSearch: boolean
}

/** What Enter in the search box does: resolve the text as a scanned code and apply it. */
export function handleScanEnter(
  text: string,
  cat: ScanCatalog,
  lines: readonly FormLine[],
  direction: StockIoDirection,
  newLine: LineFactory,
): ScanEnterResult {
  const code = text.trim()
  if (code === '') return { lines: lines as FormLine[], message: null, clearSearch: false, selectSearch: false }
  const r = resolveCode(cat, code)
  if (r.kind === 'unknown') return { lines: lines as FormLine[], message: `Kode tidak dikenal: ${code}`, clearSearch: false, selectSearch: true }
  if (r.kind === 'ambiguous') return { lines: lines as FormLine[], message: 'SKU dipakai beberapa varian. Scan barcode-nya.', clearSearch: false, selectSearch: true }
  const a = applyScan(lines, r.v, direction, newLine)
  if (a.result === 'limit') return { lines: a.lines, message: `Maksimal ${MAX_SCAN_LINES} baris per dokumen.`, clearSearch: false, selectSearch: true }
  const label = `${r.v.productName} · ${variantLabel(r.v.variantSize)}`
  if (a.result === 'added') return { lines: a.lines, message: `Ditambahkan: ${label}`, clearSearch: true, selectSearch: false }
  const hit = [...a.lines].reverse().find((l) => l.productId === r.v.productId && l.variantSize === r.v.variantSize && l.direction === direction)
  return { lines: a.lines, message: `+1: ${label} (${hit?.qty ?? ''})`, clearSearch: true, selectSearch: false }
}
