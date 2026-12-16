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
  outletName: null,
  canEdit: true,
  chooserButton: <button type="button">Pilih laporan</button>,
  onChange: () => {},
  onOpenScreen: () => {},
  onRetry: () => {},
  ...over,
})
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

  it('marks the current week with the word Kini and a reached target with a hidden text', () => {
    const out = view()
    expect(out).toContain('Kini')
    expect(out).toContain('target tercapai')
  })

  it('shows a dash for no counted day, belum diatur for a missing target, and mulai for a late start', () => {
    const out = view()
    expect(out).toContain('—')
    expect(out).toContain('belum diatur')
    expect(out).toContain('mulai 9 Okt')
  })

  it('structures the table with scoped headers', () => {
    const out = view()
    expect(out).toContain('scope="colgroup"')
    expect(out).toContain('scope="col"')
    expect(out).toContain('scope="row"')
    expect(out).toContain('headers="')
    expect(out).toContain('tabular-nums')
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

  it('warns about new sizes and outlets without a target, with a link for an editor', () => {
    const out = view({ report: { ...report, unclassifiedSizes: ['500ML', '1L'] } })
    expect(out).toContain('2 ukuran baru belum diatur: 500ML, 1L. Penjualannya belum dihitung.')
    expect(out).toContain('Atur ukuran botol')
    expect(out).toContain('1 outlet belum diatur targetnya')
    expect(out).toContain('Outlet B')
    expect(out).toContain('Atur target</button>')
    const viewer = view({ canEdit: false })
    expect(viewer).toContain('1 outlet belum diatur targetnya')
    expect(viewer).not.toContain('Atur target')
  })

  it('renders group columns and the full basis', () => {
    const out = view({ state: { month: '2026-10', week: 'all', group: 'all', basis: 'full', columns: 'group' } })
    expect(out).toContain('Senin–Kamis')
    expect(out).toContain('Hari Minggu')
    expect(out).toContain('Target penuh')
    expect(out).not.toContain('Kini')
  })

  it('says so when no outlet has sales in the month', () => {
    const out = view({ report: { month: '2026-10', outlets: [], unclassifiedSizes: [] } })
    expect(out).toContain('Belum ada outlet dengan penjualan pada bulan ini')
    expect(out).not.toContain('<table')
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
