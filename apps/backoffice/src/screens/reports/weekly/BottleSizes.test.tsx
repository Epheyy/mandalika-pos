import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { BottleSize } from '@mandalika/api'
import { BottleSizesView, type BottleSizesViewProps } from './BottleSizes'
import { addToOrder, keepOrder, sizeRows } from './sizeList'

const list: BottleSize[] = [
  { size: '100ml EXTRAIT', variantCount: 13, countsAsBottle: true },
  { size: '15ml LEATHER', variantCount: 7, countsAsBottle: false },
  { size: '120ml HAMPERS', variantCount: 1 },
  { size: '10ml ATOMIZER', variantCount: 27, countsAsBottle: false },
]

describe('sizeRows', () => {
  it('puts sizes without a setting first, then sorts by name', () => {
    expect(sizeRows(list, []).map((r) => r.size)).toEqual(['120ml HAMPERS', '10ml ATOMIZER', '15ml LEATHER', '100ml EXTRAIT'])
  })
  it('adds the month\'s unclassified sizes that no product carries, once', () => {
    const rows = sizeRows(list, ['500ML', '120ml HAMPERS', '500ML'])
    expect(rows.filter((r) => r.size === '500ML')).toEqual([{ size: '500ML', variantCount: 0, countsAsBottle: undefined, onlyInSales: true }])
    expect(rows).toHaveLength(5)
  })
  it('tags a size with no variants as only in sales, also after the server has stored a setting for it', () => {
    const rows = sizeRows([...list, { size: '500ML', variantCount: 0, countsAsBottle: true }], [])
    expect(rows.find((r) => r.size === '500ML')).toMatchObject({ onlyInSales: true, countsAsBottle: true })
    expect(rows.find((r) => r.size === '120ml HAMPERS')?.onlyInSales).toBe(false)
  })
})

describe('addToOrder', () => {
  const unset = (s: string) => s.startsWith('u')
  it('puts sizes that arrive later after the last unset size, so nothing shown moves', () => {
    expect(addToOrder(['u1', 'u2', 's1', 's2'], ['new'], unset)).toEqual(['u1', 'u2', 'new', 's1', 's2'])
    expect(addToOrder(['s1', 's2'], ['new'], unset)).toEqual(['new', 's1', 's2'])
  })
  it('ignores sizes already there and repeats', () => {
    expect(addToOrder(['u1', 's1'], ['u1', 'a', 'a'], unset)).toEqual(['u1', 'a', 's1'])
    expect(addToOrder(['u1'], [], unset)).toEqual(['u1'])
  })
})

describe('keepOrder', () => {
  it('keeps the order the screen opened with, so a row does not jump away under the pointer after a choice', () => {
    const opened = sizeRows(list, ['500ML']).map((r) => r.size)
    const afterChoice = sizeRows(list.map((s) => (s.size === '120ml HAMPERS' ? { ...s, countsAsBottle: true } : s)), ['500ML'])
    // By the sort rules the chosen size would drop below the unset one; kept order says otherwise.
    expect(afterChoice[0].size).toBe('500ML')
    expect(keepOrder(afterChoice, opened).map((r) => r.size)).toEqual(opened)
  })
  it('puts a size that was not there at the start last, and tolerates a missing order', () => {
    const rows = sizeRows(list, [])
    expect(keepOrder(rows, ['100ml EXTRAIT']).map((r) => r.size)[0]).toBe('100ml EXTRAIT')
    expect(keepOrder(rows, null)).toEqual(rows)
  })
})

const props = (over: Partial<BottleSizesViewProps> = {}): BottleSizesViewProps => ({
  rows: sizeRows(list, ['500ML']),
  state: 'ready',
  loadError: null,
  pending: [],
  message: null,
  note: null,
  onSet: () => {},
  onBack: () => {},
  onRetry: () => {},
  ...over,
})
const view = (over: Partial<BottleSizesViewProps> = {}) => renderToStaticMarkup(<BottleSizesView {...props(over)} />)

describe('BottleSizesView', () => {
  it('lists unset sizes first with Belum diatur and Ya / Tidak buttons, set sizes with a switch and its word', () => {
    const out = view()
    expect(out.indexOf('500ML')).toBeLessThan(out.indexOf('100ml EXTRAIT'))
    expect(out.indexOf('120ml HAMPERS')).toBeLessThan(out.indexOf('10ml ATOMIZER'))
    expect(out.match(/Belum diatur/g)).toHaveLength(2)
    expect(out).toContain('aria-label="120ml HAMPERS: dihitung sebagai botol"')
    expect(out).toContain('role="switch"')
    expect(out).toContain('aria-checked="true"')
    expect(out).toContain('>Ya<')
    expect(out).toContain('>Tidak<')
    expect(out).toContain('hanya di penjualan')
  })
  it('says what happens on a change and warns about the unset ones', () => {
    const out = view()
    expect(out).toContain('Disimpan langsung. Berlaku juga untuk bulan yang sudah lewat.')
    expect(out).toContain('2 ukuran baru belum diatur. Penjualannya belum dihitung sampai Anda memilih.')
    expect(view({ rows: sizeRows(list.slice(0, 2), []) })).not.toContain('belum dihitung sampai')
  })
  it('disables the control of a size while it is being saved, and shows a failure message', () => {
    const out = view({ pending: ['100ml EXTRAIT'], message: 'Gagal menyimpan 15ml LEATHER. Pengaturan dikembalikan.' })
    expect(out).toMatch(/aria-label="100ml EXTRAIT[^"]*"[^>]*disabled=""|disabled=""[^>]*aria-label="100ml EXTRAIT/)
    expect(out).toContain('role="alert"')
    expect(out).toContain('Pengaturan dikembalikan.')
  })
  it('disables Ya and Tidak of an unset size while it is being saved', () => {
    const out = view({ pending: ['120ml HAMPERS'] })
    expect(out).toMatch(/<button[^>]*disabled=""[^>]*>Ya<\/button>/)
    expect(out).toMatch(/<button[^>]*disabled=""[^>]*>Tidak<\/button>/)
    expect(view()).not.toMatch(/<button[^>]*disabled=""[^>]*>Ya<\/button>/)
  })
  it('shows loading and a retryable error', () => {
    expect(view({ state: 'loading', rows: [] })).toContain('Memuat')
    const failed = view({ state: 'error', rows: [], loadError: 'timeout' })
    expect(failed).toContain('Coba lagi')
    expect(failed).toContain('timeout')
  })
  it('has a way back', () => {
    expect(view()).toContain('Kembali ke Pencapaian Mingguan')
  })
})
