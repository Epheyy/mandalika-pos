import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { BottleTargetRow } from '@mandalika/api'
import { OverridesDialog } from './OverridesDialog'
import { TargetEditorView, type TargetEditorViewProps } from './TargetEditorView'
import { toDraft, withValue } from './targetDraft'

const plan = { monThu: 12, friday: 15, saturday: 20, sunday: 18, overrides: {} }
const saved: BottleTargetRow[] = [
  { outletId: 'a', outletName: 'Outlet A', onPos: true, version: 3, target: { ...plan, overrides: { '2026-10-09': 30 } } },
  { outletId: 'b', outletName: 'Outlet B', onPos: false, version: 0 },
]

const props = (over: Partial<TargetEditorViewProps> = {}): TargetEditorViewProps => ({
  month: '2026-10',
  monthOptions: [{ value: '2026-10', label: 'Oktober 2026' }, { value: '2026-09', label: 'September 2026' }],
  state: 'ready',
  loadError: null,
  rows: toDraft(saved),
  errors: {},
  lastEdit: 'Terakhir diubah oleh Dewi, 10 Des 2026 15.00',
  changed: [],
  status: 'idle',
  blockedReason: null,
  conflict: null,
  copyInfo: null,
  copying: false,
  onMonth: () => {},
  onValue: () => {},
  onOpenOverrides: () => {},
  onCopy: () => {},
  onSave: () => {},
  onDiscard: () => {},
  onReload: () => {},
  onRetry: () => {},
  onBack: () => {},
  ...over,
})
const view = (over: Partial<TargetEditorViewProps> = {}) => renderToStaticMarkup(<TargetEditorView {...props(over)} />)

describe('TargetEditorView', () => {
  it('labels every number field with its outlet and day group, and shows the live sums', () => {
    const out = view()
    expect(out).toContain('aria-label="Outlet A, S-K Senin–Kamis"')
    expect(out).toContain('aria-label="Outlet B, M Hari Minggu"')
    expect(out).toContain('Sepekan penuh')
    expect(out).toContain('Sebulan')
    // 101 a week and 451 + (30 - 15) = 466 a month for Outlet A; nothing yet for Outlet B.
    expect(out).toContain('>101<')
    expect(out).toContain('>466<')
    expect(out).toContain('>—<')
  })

  it('has the header, back link, month, info text, outlet count, last editor and exceptions', () => {
    const out = view()
    expect(out).toContain('Atur target')
    expect(out).toContain('Kembali ke Pencapaian Mingguan')
    expect(out).toContain('Salin dari bulan lalu')
    expect(out).toContain('>Bulan</label>')
    expect(out).toContain('Kosong = belum diatur, 0 = tidak ada target.')
    expect(out).toContain('Target per outlet (2)')
    expect(out).toContain('Terakhir diubah oleh Dewi')
    expect(out).toContain('belum di POS')
    expect(out).toContain('1 tanggal: 9 Okt = 30')
    expect(out).toContain('>Tambah<')
  })

  it('is not a form, so Enter cannot submit by accident, and scrolls inside its own box', () => {
    const out = view()
    expect(out).not.toContain('<form')
    expect(out).toContain('overflow-auto')
    expect(out).toContain('sticky top-0')
  })

  it('shows a row error with the outlet name and disables Simpan with the reason next to it', () => {
    const rows = withValue(toDraft(saved), 'b', 'friday', '10')
    const out = view({
      rows,
      errors: { b: 'Isi keempat target harian.' },
      changed: ['Outlet B'],
      blockedReason: 'Perbaiki 1 baris dulu: Outlet B.',
    })
    expect(out).toContain('Outlet B: Isi keempat target harian.')
    expect(out).toContain('aria-invalid="true"')
    expect(out).toMatch(/<button[^>]*disabled=""[^>]*>Simpan perubahan<\/button>/)
    expect(out).toMatch(/<button[^>]*aria-describedby="[^"]+"[^>]*>Simpan perubahan<\/button>/)
    expect(out).toContain('Perbaiki 1 baris dulu: Outlet B.')
    expect(out).toContain('1 perubahan belum disimpan')
  })

  it('enables Simpan when nothing blocks it', () => {
    const out = view({ changed: ['Outlet A'] })
    expect(out).not.toMatch(/<button[^>]*disabled=""[^>]*>Simpan perubahan<\/button>/)
    expect(out).toContain('Simpan perubahan')
  })

  it('keeps the draft in view on a conflict and offers Muat ulang with the server message', () => {
    const out = view({ changed: ['Outlet A'], conflict: 'Target sudah diubah orang lain.', blockedReason: 'Muat ulang dulu: data sudah diubah orang lain.', status: 'error', message: 'Target belum tersimpan.' })
    expect(out).toContain('Target sudah diubah orang lain.')
    expect(out).toContain('Muat ulang')
    expect(out).toContain('aria-label="Outlet A, S-K Senin–Kamis"')
  })

  it('disables the copy button while loading the previous month and says what it did', () => {
    expect(view({ copying: true })).toMatch(/<button[^>]*disabled=""[^>]*>Salin dari bulan lalu<\/button>/)
    expect(view({ copyInfo: '1 outlet terisi. Periksa lalu simpan.' })).toContain('1 outlet terisi. Periksa lalu simpan.')
    expect(view({ state: 'loading', rows: [] })).toMatch(/<button[^>]*disabled=""[^>]*>Salin dari bulan lalu<\/button>/)
  })

  it('shows loading and a retryable error', () => {
    expect(view({ state: 'loading', rows: [] })).toContain('Memuat')
    expect(view({ state: 'error', rows: [], loadError: 'timeout' })).toContain('Coba lagi')
  })
})

describe('OverridesDialog', () => {
  const row = toDraft(saved)[0]
  const dialog = (r = row) => renderToStaticMarkup(<OverridesDialog row={r} month="2026-10" onChange={() => {}} onClose={() => {}} />)
  it('lists the exceptions by date with a remove button, shows the normal target as a hint and says it is only a draft', () => {
    const out = dialog()
    expect(out).toContain('Pengecualian tanggal: Outlet A')
    expect(out).toContain('Jum, 9 Oktober')
    expect(out).toContain('aria-label="Hapus pengecualian Jum, 9 Oktober"')
    expect(out).toContain('Target biasa hari itu: 12 botol.')
    expect(out).toContain('baru tersimpan setelah Anda menekan Simpan')
    expect(out).toContain('(sudah ada)')
  })
  it('asks for the four daily targets first when the row has no plan, and renders nothing without a row', () => {
    const empty = { ...row, values: { monThu: '', friday: '', saturday: '', sunday: '' }, overrides: {} }
    expect(dialog(empty)).toContain('Isi keempat target harian dulu.')
    expect(dialog(empty)).toContain('Belum ada pengecualian.')
    expect(renderToStaticMarkup(<OverridesDialog row={null} month="2026-10" onChange={() => {}} onClose={() => {}} />)).toBe('')
  })
})
