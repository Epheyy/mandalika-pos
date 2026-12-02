import { describe, expect, it, vi } from 'vitest'
import * as XLSX from 'xlsx'

// Writing a sheet that really declares A1:XFD1048576 would itself take forever, so the huge declared
// range is injected on read (what a hostile file's <dimension> does).
const hugeRef = vi.hoisted(() => ({ on: false }))
vi.mock('xlsx', async (orig) => {
  const m = await orig<typeof import('xlsx')>()
  return {
    ...m,
    read: (...a: Parameters<typeof m.read>) => {
      const wb = m.read(...a)
      if (hugeRef.on) wb.Sheets[wb.SheetNames[0]]['!ref'] = 'A1:XFD1048576'
      return wb
    },
  }
})
import type { Product } from '@mandalika/api'
import { buildScanCatalog, type LineFactory } from './stockIoScan'
import type { FormLine } from './stockIoForm'
import { IMPORT_TEMPLATE_CSV, canApply, importChips, planImport, readSheetFile } from './stockIoImport'

const prod = (id: string, name: string, variants: Array<{ size: string; sku?: string; barcode?: string }>) =>
  ({ id, name, isActive: true, variants }) as unknown as Product

const cat = buildScanCatalog([
  prod('p1', 'Rose', [{ size: '30ml', sku: 'ROS-30', barcode: '8991234567890' }, { size: '50ml', sku: 'SHARED' }]),
  prod('p2', 'Musk', [{ size: '30ml', sku: 'SHARED', barcode: '0899111' }, { size: '50ml', sku: 'MSK-50' }]),
])

let n = 0
const factory: LineFactory = (v, direction) => ({
  key: `k${n++}`, productId: v.productId, variantSize: v.variantSize, productName: v.productName,
  stockNow: 5, direction, qty: '1', reasonCode: '', note: '',
})
const H = ['barcode', 'sku', 'arah', 'qty', 'alasan', 'catatan']
const plan = (rows: string[][], existing: FormLine[] = []) => planImport([H, ...rows], cat, existing, factory)
const msgs = (p: ReturnType<typeof plan>) => p.issues.map((i) => `${i.row}:${i.level}:${i.message}`)

describe('readSheetFile', () => {
  const csvComma = 'barcode,sku,arah,qty,alasan,catatan\n8991234567890,,masuk,3,Ditemukan,"a, b"\n'
  const csvSemi = '﻿barcode;sku;arah;qty;alasan;catatan\r\n8991234567890;;masuk;3;Ditemukan;"a, b"\r\n'
  it('parses comma and semicolon (BOM) CSV into the same table', async () => {
    const a = await readSheetFile(new File([csvComma], 'a.csv'))
    const b = await readSheetFile(new File([csvSemi], 'b.csv'))
    expect(a).toEqual(b)
    expect(a[1]).toEqual(['8991234567890', '', 'masuk', '3', 'Ditemukan', 'a, b'])
  })
  it('keeps numeric xlsx barcode cells as exact digits', async () => {
    const ws = XLSX.utils.aoa_to_sheet([H, [8991234567890, 'x', 'masuk', 2, '', '']])
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, ws, 'S')
    const bytes = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer
    const t = await readSheetFile(new File([bytes], 'a.xlsx'))
    expect(t[1][0]).toBe('8991234567890')
    expect(t[1][3]).toBe('2')
  })
  it('reads only the real rows of a sheet that declares a huge range', async () => {
    const ws = XLSX.utils.aoa_to_sheet([H, ['8991234567890', '', 'masuk', 2, '', '']])
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, ws, 'S')
    const bytes = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer
    hugeRef.on = true
    const t0 = Date.now()
    const t = await readSheetFile(new File([bytes], 'huge.xlsx')).finally(() => { hugeRef.on = false })
    expect(Date.now() - t0).toBeLessThan(3000)
    expect(t).toHaveLength(2)
    expect(t[1]).toEqual(['8991234567890', '', 'masuk', '2', '', ''])
  })
  it('refuses more than 5,000 data rows but accepts exactly 5,000', async () => {
    const mk = (n: number) => 'barcode,sku,arah,qty\n' + Array.from({ length: n }, (_, i) => `${i + 1},,masuk,1`).join('\n') + '\n'
    await expect(readSheetFile(new File([mk(5001)], 'big.csv'))).rejects.toThrow('Maksimal 5.000 baris data per file.')
    expect(await readSheetFile(new File([mk(5000)], 'ok.csv'))).toHaveLength(5001)
    const rows = [H, ...Array.from({ length: 5001 }, (_, i) => [String(i + 1), '', 'masuk', 1, '', ''])]
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), 'S')
    const bytes = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer
    await expect(readSheetFile(new File([bytes], 'big.xlsx'))).rejects.toThrow('Maksimal 5.000 baris data per file.')
  })
  const xlsxFile = (aoa: unknown[][], origin?: string) => {
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, XLSX.utils.sheet_add_aoa(XLSX.utils.aoa_to_sheet([]), aoa, { origin: origin ?? 'A1' }), 'S')
    return new File([XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer], 'f.xlsx')
  }
  const dataRows = (n: number) => Array.from({ length: n }, (_, i) => [String(i + 1), '', 'masuk', 1, '', ''])
  it('reads every row when the header sits below blank rows (A3)', async () => {
    const t = await readSheetFile(xlsxFile([H, ...dataRows(5000)], 'A3'))
    expect(t).toHaveLength(5001)
    expect(t[5000][0]).toBe('5000')
  })
  it('refuses 5,001 data rows under a header on row 3', async () => {
    await expect(readSheetFile(xlsxFile([H, ...dataRows(5001)], 'A3'))).rejects.toThrow('Maksimal 5.000 baris data per file.')
  })
  it('refuses a data row after a blank 5,001st row', async () => {
    const rows = [H, ...dataRows(5000), [], ['x', '', 'masuk', 1, '', '']]
    await expect(readSheetFile(xlsxFile(rows))).rejects.toThrow('Maksimal 5.000 baris data per file.')
  })
  it('reads a wide sheet with more than 130,000 non-empty cells', async () => {
    const head = Array.from({ length: 28 }, (_, i) => (i < H.length ? H[i] : `x${i}`))
    const rows = Array.from({ length: 5000 }, (_, i) => head.map((_h, c) => (c === 0 ? String(i + 1) : c === 2 ? 'masuk' : `v${c}`)))
    const t = await readSheetFile(xlsxFile([head, ...rows]))
    expect(t).toHaveLength(5001)
    expect(t[5000][0]).toBe('5000')
  })
  it('refuses files over 5 MiB', async () => {
    const big = new File([new Uint8Array(5 * 1024 * 1024 + 1)], 'big.csv')
    await expect(readSheetFile(big)).rejects.toThrow('File terlalu besar (maksimum 5 MB).')
  })
  it('template is the header only', () => {
    expect(IMPORT_TEMPLATE_CSV.trim()).toBe('barcode,sku,arah,qty,alasan,catatan')
  })
})

describe('planImport', () => {
  it('builds a line from a barcode row', () => {
    const p = plan([['8991234567890', '', 'masuk', '3', 'Ditemukan', 'n1']])
    expect(p.issues).toEqual([])
    expect(p.lines).toHaveLength(1)
    expect(p.lines[0]).toMatchObject({ productId: 'p1', variantSize: '30ml', direction: 'in', qty: '3', reasonCode: 'found', note: 'n1' })
    expect(p.summary).toEqual({ rows: 1, added: 1, merged: 0, errors: 0, warnings: 0 })
  })
  it('a number-stored barcode that lost its leading zero is an error, not a wrong match', () => {
    const p = plan([['899111', '', 'in', '1', '', '']])
    expect(msgs(p)).toEqual(['1:error:kode tidak dikenal'])
  })
  it('falls back to the sku when the barcode is blank or unknown', () => {
    const p = plan([['', 'ros-30', 'in', '1', '', ''], ['nope', 'MSK-50', 'out', '1', '', '']])
    expect(p.issues).toEqual([])
    expect(p.lines.map((l) => l.productId + l.variantSize)).toEqual(['p130ml', 'p250ml'])
  })
  it('a shared sku is an error; both blank is an error', () => {
    const p = plan([['', 'shared', 'in', '1', '', ''], ['', '', 'in', '1', '', '']])
    expect(msgs(p)).toEqual(['1:error:SKU dipakai beberapa varian, isi barcode', '2:error:barcode atau SKU wajib diisi'])
  })
  it('sums rows with the same variant, direction and reason', () => {
    const p = plan([['8991234567890', '', 'masuk', '2', 'found', ''], ['', 'ROS-30', 'in', '3', 'Ditemukan', '']])
    expect(p.lines).toHaveLength(1)
    expect(p.lines[0].qty).toBe('5')
    expect(p.summary.merged).toBe(1)
    expect(p.summary.added).toBe(1)
  })
  it('adds to an existing draft line with the same key', () => {
    const existing = [{ ...factory({ productId: 'p1', variantSize: '30ml', productName: 'Rose' }, 'in'), qty: '4', reasonCode: 'found' as const }]
    const p = plan([['8991234567890', '', 'in', '2', 'found', '']], existing)
    expect(p.lines).toHaveLength(1)
    expect(p.lines[0]).toMatchObject({ key: existing[0].key, qty: '6' })
    expect(p.summary).toMatchObject({ added: 0, merged: 1 })
    expect(existing[0].qty).toBe('4')
  })
  it('keeps the first note and warns when a different one is dropped', () => {
    const p = plan([['8991234567890', '', 'in', '1', 'found', 'satu'], ['8991234567890', '', 'in', '1', 'found', 'dua']])
    expect(p.lines[0].note).toBe('satu')
    expect(msgs(p)).toEqual(['2:warning:catatan berbeda dari baris lain yang digabung; catatan pertama dipakai'])
  })
  it('accepts reason by label or code for the right direction only', () => {
    const ok = plan([['8991234567890', '', 'keluar', '1', 'Rusak', ''], ['', 'MSK-50', 'out', '1', 'damaged', '']])
    expect(ok.issues).toEqual([])
    expect(ok.lines.every((l) => l.reasonCode === 'damaged')).toBe(true)
    const bad = plan([['8991234567890', '', 'masuk', '1', 'Rusak', '']])
    expect(msgs(bad)).toEqual(['1:error:alasan tidak sesuai dengan arah'])
  })
  it('allows a blank reason', () => {
    const p = plan([['8991234567890', '', 'in', '1', '', '']])
    expect(p.issues).toEqual([])
    expect(p.lines[0].reasonCode).toBe('')
  })
  it('validates arah, qty, Lainnya note and note length', () => {
    const p = plan([
      ['8991234567890', '', 'x', '1', '', ''],
      ['8991234567890', '', 'in', '0', '', ''],
      ['8991234567890', '', 'in', '1.5', '', ''],
      ['8991234567890', '', 'in', '1000001', '', ''],
      ['8991234567890', '', 'in', '1', 'Lainnya', ''],
      ['8991234567890', '', 'in', '1', 'found', 'a'.repeat(501)],
    ])
    expect(msgs(p)).toEqual([
      '1:error:arah harus Masuk atau Keluar',
      '2:error:jumlah harus bilangan bulat 1–1.000.000',
      '3:error:jumlah harus bilangan bulat 1–1.000.000',
      '4:error:jumlah harus bilangan bulat 1–1.000.000',
      '5:error:alasan Lainnya wajib diisi catatan',
      '6:error:catatan terlalu panjang',
    ])
    expect(p.summary.errors).toBe(6)
  })
  it('file errors: missing columns, empty, unknown column warning, qty alias', () => {
    expect(planImport([['barcode', 'sku']], cat, [], factory).issues).toEqual([{ row: 0, level: 'error', message: 'Kolom arah dan qty wajib ada.' }])
    expect(planImport([], cat, [], factory).issues).toEqual([{ row: 0, level: 'error', message: 'File kosong.' }])
    expect(planImport([H], cat, [], factory).issues).toEqual([{ row: 0, level: 'error', message: 'File kosong.' }])
    const p = planImport([[' Barcode ', 'ARAH', 'Jumlah', 'warna'], ['8991234567890', 'in', '2', 'x']], cat, [], factory)
    expect(msgs(p)).toEqual(['0:warning:Kolom tidak dikenal diabaikan: warna'])
    expect(p.lines[0].qty).toBe('2')
  })
  it('skips fully blank rows', () => {
    const p = plan([['', '', '', '', '', ''], ['8991234567890', '', 'in', '1', '', '']])
    expect(p.summary.rows).toBe(1)
  })
  it('499 draft lines + 2 new is a file error and lines stay unchanged', () => {
    const existing: FormLine[] = Array.from({ length: 499 }, (_, i) => ({
      ...factory({ productId: `x${i}`, variantSize: '30ml', productName: 'X' }, 'in'),
    }))
    const p = plan([['8991234567890', '', 'in', '1', '', ''], ['', 'MSK-50', 'in', '1', '', '']], existing)
    expect(msgs(p)).toContain('0:error:Maksimal 500 baris per dokumen.')
    expect(p.lines).toHaveLength(499)
    expect(p.summary.errors).toBeGreaterThan(0)
  })
})

describe('canApply and importChips', () => {
  it('blocks apply on any error (R2) and allows warnings only', () => {
    expect(canApply(plan([['nope', '', 'in', '1', '', '']]))).toBe(false)
    expect(canApply(plan([['8991234567890', '', 'in', '1', '', '']]))).toBe(true)
    const warn = plan([['8991234567890', '', 'in', '1', 'found', 'a'], ['8991234567890', '', 'in', '1', 'found', 'b']])
    expect(warn.summary.warnings).toBe(1)
    expect(canApply(warn)).toBe(true)
  })
  it('lists the five chips and marks errors', () => {
    const chips = importChips({ rows: 3, added: 2, merged: 1, errors: 1, warnings: 0 })
    expect(chips.map((c) => c.label)).toEqual(['3 baris', '2 baru', '1 digabung', '1 galat', '0 peringatan'])
    expect(chips.filter((c) => c.bad).map((c) => c.key)).toEqual(['errors'])
  })
})

describe('re-planning against current lines', () => {
  it('keeps edits made after the first plan', () => {
    const table = [H, ['8991234567890', '', 'in', '2', 'found', '']]
    const first = planImport(table, cat, [], factory)
    expect(first.lines).toHaveLength(1)
    const edited: FormLine[] = [{ ...factory({ productId: 'p2', variantSize: '50ml', productName: 'Musk' }, 'out'), qty: '9', reasonCode: 'lost' }]
    const fresh = planImport(table, cat, edited, factory)
    expect(fresh.lines).toHaveLength(2)
    expect(fresh.lines[0]).toMatchObject({ productId: 'p2', qty: '9' })
    expect(fresh.lines[1]).toMatchObject({ productId: 'p1', qty: '2' })
  })
})
