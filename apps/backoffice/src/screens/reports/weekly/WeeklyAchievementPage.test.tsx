import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { WeeklyAchievementReport } from '@mandalika/api'
import { WeeklyAchievementView, type WeeklyViewProps } from './WeeklyAchievementView'

const plan = { monThu: 12, friday: 15, saturday: 20, sunday: 18, overrides: {} }
const report: WeeklyAchievementReport = {
  month: '2026-10',
  unclassifiedSizes: [],
  outlets: [
    // Reaches its target: sold 250 up to the 14th (target 202).
    { outletId: 'a', outletName: 'Outlet A', startDate: '2026-01-01', today: '2026-10-15', todayClosed: false, target: plan, bottles: { '2026-10-05': 250, '2026-10-15': 11 } },
    { outletId: 'b', outletName: 'Outlet B', startDate: '2026-10-09', today: '2026-10-15', todayClosed: true, bottles: { '2026-10-12': 5 } },
    { outletId: 'c', outletName: 'Outlet C', today: '2026-10-15', todayClosed: false, bottles: {} },
    { outletId: 'd', outletName: 'Outlet D', startDate: '2026-11-02', today: '2026-10-15', todayClosed: false, bottles: {} },
  ],
}

const props = (over: Partial<WeeklyViewProps> = {}): WeeklyViewProps => ({
  report,
  loading: false,
  error: null,
  state: { month: '2026-10', week: 'all', group: 'all', basis: 'toDate', columns: 'week' },
  thisMonth: '2026-10',
  scope: 'Cakupan: Semua outlet · mengikuti pilihan di header',
  activeOutletId: null,
  outletName: null,
  coverageCount: null,
  canEdit: true,
  chooserButton: <button type="button">Pilih laporan</button>,
  onChange: () => {},
  onOpenScreen: () => {},
  onRetry: () => {},
  ...over,
})
const table = (out: string): string => out.match(/<table[\s\S]*<\/table>/)?.[0] ?? ''
/** The warning strip that names the outlets without a target, up to its closing tag. */
const noTargetStrip = (out: string): string => out.match(/role="status"[^>]*>(?:(?!role="status")[\s\S])*?belum diatur targetnya[\s\S]*?<\/div><\/div>/)?.[0] ?? ''
const view = (over: Partial<WeeklyViewProps> = {}) => renderToStaticMarkup(<WeeklyAchievementView {...props(over)} />)

describe('WeeklyAchievementView', () => {
  it('renders the header, filters, tiles and the matrix', () => {
    const out = view()
    expect(out).toContain('Pencapaian Mingguan')
    expect(out).toContain('Oktober 2026 · botol · data s.d. 15 Oktober 2026')
    for (const label of ['Bulan', 'Minggu', 'Kelompok hari', 'Target', 'Kolom']) expect(out).toContain(`>${label}</label>`)
    expect(out).toContain('Cakupan: Semua outlet · mengikuti pilihan di header')
    expect(out).toContain('Pencapaian')
    expect(out).toContain('Per outlet (2)')
    expect(out).toContain('Outlet A')
    expect(out).toContain('Minggu 3')
    expect(out).toContain('Pilih laporan')
  })

  it('marks the current week with the word Kini and a reached target with a hidden text, inside the table', () => {
    const t = table(view())
    expect(t).toContain('Kini')
    expect(t).toContain('target tercapai')
    expect(view({ state: { month: '2026-10', week: 'all', group: 'all', basis: 'toDate', columns: 'group' } })).not.toContain('Kini')
  })

  it('shows a dash for no counted day, says once under the name that a target is missing, and never fills cells with the words', () => {
    const t = table(view())
    expect(t).toContain('—')
    expect(t).toContain('mulai 9 Okt')
    expect(t).toContain('target belum diatur')
    expect(t).not.toContain('>belum diatur<')
    expect(t).toContain('1 outlet belum diatur')
    // The words under a name appear once for the one outlet, not once per cell.
    expect(t.split('target belum diatur')).toHaveLength(2)
  })

  it('structures the table with scoped headers', () => {
    const t = table(view())
    expect(t).toContain('scope="colgroup"')
    expect(t).toContain('scope="col"')
    expect(t).toContain('scope="row"')
    expect(t).toContain('headers="')
    expect(t).toContain('tabular-nums')
    expect(t).toContain('whitespace-nowrap')
  })

  it('lists the outlets that are not on the POS yet, outside the total', () => {
    const out = view()
    expect(out).toContain('2 outlet belum di POS')
    expect(out).toContain('tidak masuk total')
    expect(out).toContain('Lihat daftar')
    expect(out).toContain('Outlet C')
    expect(out).toContain('Outlet D')
  })

  it('offers the edit actions only to an editor', () => {
    const editor = view()
    expect(editor).toContain('Atur target')
    expect(editor).toContain('Ukuran botol')
    const viewer = view({ canEdit: false, report: { ...report, unclassifiedSizes: ['500ML'] } })
    expect(viewer).not.toContain('Atur target')
    expect(viewer).not.toContain('Ukuran botol')
    expect(viewer).not.toContain('Atur ukuran botol')
    expect(viewer).toContain('1 ukuran baru belum diatur: 500ML. Penjualannya belum dihitung.')
  })

  it('warns about new sizes and outlets without a target; the edit link sits inside the strip, for an editor only', () => {
    const out = view({ report: { ...report, unclassifiedSizes: ['500ML', '1L'] } })
    expect(out).toContain('2 ukuran baru belum diatur: 500ML, 1L. Penjualannya belum dihitung.')
    expect(out).toMatch(/Penjualannya belum dihitung\.\s*<button[^>]*>Atur ukuran botol<\/button>/)
    const strip = noTargetStrip(out)
    expect(strip).toContain('1 outlet belum diatur targetnya: Outlet B')
    expect(strip).toContain('Atur target</button>')
    const viewer = noTargetStrip(view({ canEdit: false }))
    expect(viewer).toContain('1 outlet belum diatur targetnya')
    expect(viewer).not.toContain('<button')
  })

  it('renders group columns and the full basis', () => {
    const out = view({ state: { month: '2026-10', week: 'all', group: 'all', basis: 'full', columns: 'group' } })
    expect(out).toContain('Senin–Kamis')
    expect(out).toContain('Hari Minggu')
    expect(out).toContain('Target sebulan')
    expect(out).not.toContain('Target s.d. hari ini')
    expect(out).toContain('sm:grid-cols-3')
    expect(out).not.toContain('Kini')
  })

  it('says so when no outlet has sales in the month', () => {
    const out = view({ report: { month: '2026-10', outlets: [], unclassifiedSizes: [] } })
    expect(out).toContain('Belum ada outlet dengan penjualan pada bulan ini')
    expect(out).not.toContain('<table')
    expect(out).toContain('Belum ada data untuk diunduh.')
    expect(out).toContain('Per outlet (0)')
  })

  it('counts the outlets, not the total row, on the export button', () => {
    expect(view()).toContain('2 baris')
  })

  it('gives the notes disclosure a 24 px target', () => {
    expect(view()).toContain('min-h-6')
  })

  it('shows loading, error and stale states', () => {
    expect(view({ report: undefined, loading: true })).toContain('Memuat')
    const failed = view({ report: undefined, error: 'timeout' })
    expect(failed).toContain('role="alert"')
    expect(failed).toContain('Coba lagi')
    const stale = view({ error: 'timeout' })
    expect(stale).toContain('Data sebelumnya ditampilkan')
    expect(stale).toContain('Outlet A')
  })
})
