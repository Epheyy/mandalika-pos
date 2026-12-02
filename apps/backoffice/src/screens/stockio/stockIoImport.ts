import type { StockIoDirection, StockIoReasonCode } from '@mandalika/api'
import { STOCK_IO_REASON } from '../../lib/labels/stockIo'
import { MAX_NOTE_LEN, REASONS_BY_DIRECTION, type FormLine } from './stockIoForm'
import { MAX_SCAN_LINES, resolveCode, type ScanCatalog, type ScanResolution, type LineFactory } from './stockIoScan'

const MAX_FILE_BYTES = 5 * 1024 * 1024
const MAX_QTY = 1_000_000
const MAX_DATA_ROWS = 5000
const MAX_COLS = 40
const DELIMITERS = [',', ';', '\t'] as const

/** Header only: the template has no data rows. */
export const IMPORT_TEMPLATE_CSV = 'barcode,sku,arah,qty,alasan,catatan\n'
export const IMPORT_TEMPLATE_NAME = 'template-stok-masuk-keluar.csv'

export interface ImportIssue {
  /** 1-based data row; 0 = the file as a whole. */
  row: number
  level: 'error' | 'warning'
  message: string
}

export interface ImportPlan {
  lines: FormLine[]
  issues: ImportIssue[]
  summary: { rows: number; added: number; merged: number; errors: number; warnings: number }
}

/** The delimiter that occurs most in the header line (comma wins ties). */
function detectDelimiter(text: string): string {
  const header = text.split(/\r?\n/).find((l) => l.trim() !== '') ?? ''
  let best = ','
  let bestCount = 0
  for (const d of DELIMITERS) {
    const c = header.split(d).length - 1
    if (c > bestCount) {
      best = d
      bestCount = c
    }
  }
  return best
}

/** First sheet as rows of strings. Numbers keep their exact digits; nothing is guessed as a number from CSV. */
export async function readSheetFile(file: File): Promise<string[][]> {
  if (file.size > MAX_FILE_BYTES) throw new Error('File terlalu besar (maksimum 5 MB).')
  const XLSX = await import('xlsx')
  const isCsv = /\.csv$/i.test(file.name) || file.type === 'text/csv'
  let wb
  if (isCsv) {
    const text = (await file.text()).replace(/^﻿/, '')
    wb = XLSX.read(text, { type: 'string', raw: true, FS: detectDelimiter(text) })
  } else {
    wb = XLSX.read(await file.arrayBuffer(), { type: 'array' })
  }
  const ws = wb.Sheets[wb.SheetNames[0]]
  if (!ws) return []
  // A file can declare a huge or loose range (A1:XFD1048576, a dimension that starts above the header),
  // so everything is judged from the real cells: the header is the first non-empty row, the table is
  // its width (max 40 columns) by at most header + 5,000 data rows.
  // Plain loops only: spreading every cell into Math.min/max overflows the call stack on big sheets.
  const real: Array<{ r: number; c: number }> = []
  let top = Infinity
  let bottom = -1
  for (const k of Object.keys(ws)) {
    if (k.startsWith('!')) continue
    const cell = ws[k]
    if (String(cell?.w ?? cell?.v ?? '').trim() === '') continue
    const pos = XLSX.utils.decode_cell(k)
    real.push(pos)
    if (pos.r < top) top = pos.r
    if (pos.r > bottom) bottom = pos.r
  }
  if (real.length === 0) return []
  if (bottom - top > MAX_DATA_ROWS) throw new Error('Maksimal 5.000 baris data per file.')
  let left = Infinity
  let right = -1
  for (const pos of real) {
    if (pos.r !== top) continue
    if (pos.c < left) left = pos.c
    if (pos.c > right) right = pos.c
  }
  const width = Math.min(right - left + 1, MAX_COLS)
  const rows: string[][] = []
  for (let r = top; r <= top + MAX_DATA_ROWS; r++) {
    const row: string[] = []
    for (let c = left; c < left + width; c++) {
      const cell = ws[XLSX.utils.encode_cell({ r, c })]
      if (!cell) row.push('')
      else if (cell.t === 'n' && Number.isInteger(cell.v)) row.push(String(cell.v))
      else row.push(String(cell.w ?? cell.v ?? ''))
    }
    rows.push(row)
  }
  while (rows.length > 1 && rows[rows.length - 1].every((v) => v.trim() === '')) rows.pop() // declared-but-empty tail
  return rows
}

const ALIASES: Record<string, string> = { jumlah: 'qty' }
const KNOWN = ['barcode', 'sku', 'arah', 'qty', 'alasan', 'catatan']

function parseDirection(s: string): StockIoDirection | null {
  const t = s.trim().toLowerCase()
  if (t === 'masuk' || t === 'in') return 'in'
  if (t === 'keluar' || t === 'out') return 'out'
  return null
}

/** A reason code or label (case-insensitive) → its code; null when unknown. */
function parseReason(s: string): StockIoReasonCode | null {
  const t = s.trim().toLowerCase()
  for (const code of Object.keys(STOCK_IO_REASON) as StockIoReasonCode[]) {
    if (code === t || STOCK_IO_REASON[code].label.toLowerCase() === t) return code
  }
  return null
}

function resolveRow(cat: ScanCatalog, barcode: string, sku: string): ScanResolution | 'blank' {
  if (barcode === '' && sku === '') return 'blank'
  let r: ScanResolution = barcode === '' ? { kind: 'unknown' } : resolveCode(cat, barcode)
  if (r.kind === 'unknown' && sku !== '') r = resolveCode(cat, sku)
  return r
}

const lineKey = (l: Pick<FormLine, 'productId' | 'variantSize' | 'direction' | 'reasonCode'>) =>
  JSON.stringify([l.productId, l.variantSize, l.direction, l.reasonCode])

/** Pure: validates every row, resolves codes, merges equal lines. Never mutates `existing`. */
export function planImport(table: string[][], cat: ScanCatalog, existing: readonly FormLine[], newLine: LineFactory): ImportPlan {
  const issues: ImportIssue[] = []
  const fail = (message: string): ImportPlan => ({
    lines: [...existing],
    issues: [...issues, { row: 0, level: 'error', message }],
    summary: { rows: 0, added: 0, merged: 0, errors: issues.filter((i) => i.level === 'error').length + 1, warnings: issues.length - issues.filter((i) => i.level === 'error').length },
  })
  if (table.length === 0) return fail('File kosong.')

  const col = new Map<string, number>()
  const unknown: string[] = []
  table[0].forEach((h, i) => {
    const name = h.trim().toLowerCase()
    const key = ALIASES[name] ?? name
    if (KNOWN.includes(key)) {
      if (!col.has(key)) col.set(key, i)
    } else if (name !== '') unknown.push(h.trim())
  })
  if (!col.has('arah') || !col.has('qty')) return fail('Kolom arah dan qty wajib ada.')
  if (unknown.length > 0) issues.push({ row: 0, level: 'warning', message: `Kolom tidak dikenal diabaikan: ${unknown.join(', ')}` })
  const cell = (row: string[], key: string): string => {
    const i = col.get(key)
    return i === undefined ? '' : (row[i] ?? '').trim()
  }

  const lines: FormLine[] = [...existing]
  const indexOf = new Map<string, number>()
  lines.forEach((l, i) => indexOf.set(lineKey(l), i))
  let rows = 0
  let added = 0
  let merged = 0

  for (let r = 1; r < table.length; r++) {
    const row = table[r]
    if (row.every((c) => c.trim() === '')) continue
    rows++
    const n = rows
    const err = (message: string) => issues.push({ row: n, level: 'error', message })

    const resolved = resolveRow(cat, cell(row, 'barcode'), cell(row, 'sku'))
    if (resolved === 'blank') { err('barcode atau SKU wajib diisi'); continue }
    if (resolved.kind === 'unknown') { err('kode tidak dikenal'); continue }
    if (resolved.kind === 'ambiguous') { err('SKU dipakai beberapa varian, isi barcode'); continue }

    const arah = parseDirection(cell(row, 'arah'))
    if (arah === null) { err('arah harus Masuk atau Keluar'); continue }
    const qtyText = cell(row, 'qty')
    const qty = /^\d+$/.test(qtyText) ? Number(qtyText) : 0
    if (qty < 1 || qty > MAX_QTY) { err('jumlah harus bilangan bulat 1–1.000.000'); continue }
    const reasonText = cell(row, 'alasan')
    let reason: StockIoReasonCode | '' = ''
    if (reasonText !== '') {
      const code = parseReason(reasonText)
      if (code === null || !REASONS_BY_DIRECTION[arah].includes(code)) { err('alasan tidak sesuai dengan arah'); continue }
      reason = code
    }
    const note = cell(row, 'catatan')
    if (reason === 'other' && note === '') { err('alasan Lainnya wajib diisi catatan'); continue }
    if (Array.from(note).length > MAX_NOTE_LEN) { err('catatan terlalu panjang'); continue }

    const k = lineKey({ productId: resolved.v.productId, variantSize: resolved.v.variantSize, direction: arah, reasonCode: reason })
    const at = indexOf.get(k)
    if (at === undefined) {
      lines.push({ ...newLine(resolved.v, arah), qty: String(qty), reasonCode: reason, note })
      indexOf.set(k, lines.length - 1)
      added++
      continue
    }
    const prev = lines[at]
    const prevQty = /^\d+$/.test(prev.qty.trim()) ? Number(prev.qty.trim()) : 0
    let nextNote = prev.note
    if (prev.note.trim() === '') nextNote = note
    else if (note !== '' && note !== prev.note) issues.push({ row: n, level: 'warning', message: 'catatan berbeda dari baris lain yang digabung; catatan pertama dipakai' })
    lines[at] = { ...prev, qty: String(prevQty + qty), note: nextNote }
    merged++
  }

  if (rows === 0) return fail('File kosong.')
  if (lines.length > MAX_SCAN_LINES) {
    return {
      lines: [...existing],
      issues: [{ row: 0, level: 'error', message: `Maksimal ${MAX_SCAN_LINES} baris per dokumen.` }, ...issues],
      summary: { rows, added, merged, errors: issues.filter((i) => i.level === 'error').length + 1, warnings: issues.filter((i) => i.level === 'warning').length },
    }
  }
  const errors = issues.filter((i) => i.level === 'error').length
  return { lines, issues, summary: { rows, added, merged, errors, warnings: issues.length - errors } }
}

/** "Tambahkan ke dokumen" is allowed only when the file has no error (R2). */
export function canApply(plan: ImportPlan): boolean {
  return plan.summary.errors === 0
}

export function importChips(s: ImportPlan['summary']): Array<{ key: string; label: string; bad: boolean }> {
  return [
    { key: 'rows', label: `${s.rows} baris`, bad: false },
    { key: 'added', label: `${s.added} baru`, bad: false },
    { key: 'merged', label: `${s.merged} digabung`, bad: false },
    { key: 'errors', label: `${s.errors} galat`, bad: s.errors > 0 },
    { key: 'warnings', label: `${s.warnings} peringatan`, bad: false },
  ]
}
