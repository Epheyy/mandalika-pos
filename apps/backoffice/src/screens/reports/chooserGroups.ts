/*
 * Pure pieces of the "Pilih laporan" page: the three groups of reports, what a report page prints under its title,
 * and the label of a chooser link.
 */
import { format, isValid, parse } from 'date-fns'
import { id as idLocale } from 'date-fns/locale'
import type { RouteTab } from '../../lib/router/routes'

export interface ReportGroup {
  title: string
  /** The report tab keys in the order they are listed. */
  keys: readonly string[]
}

export const REPORT_GROUPS: readonly ReportGroup[] = [
  { title: 'Transaksi dan kasir', keys: ['orders', 'export', 'shifts', 'refund', 'voids'] },
  { title: 'Promosi dan produk', keys: ['grants', 'codeReport', 'bundles', 'oversell'] },
  { title: 'Analisis penjualan', keys: ['weekly', 'sales', 'peak', 'compare'] },
]

export const reportDescriptions: Record<string, string> = {
  orders: 'Telusuri struk dan rincian pembayaran.',
  export: 'Ekspor transaksi untuk analisis.',
  shifts: 'Periksa jam kerja dan saldo kasir.',
  refund: 'Lihat nilai dan riwayat pengembalian dana.',
  voids: 'Tinjau alasan transaksi dibatalkan.',
  grants: 'Periksa hadiah yang diberikan ke pelanggan.',
  codeReport: 'Lihat pemakaian kode dan nilai potongan.',
  bundles: 'Bandingkan penjualan paket produk.',
  oversell: 'Telusuri produk dengan saldo negatif.',
  weekly: 'Bandingkan penjualan botol dengan target mingguan.',
  sales: 'Bandingkan hasil setiap anggota tim.',
  peak: 'Temukan waktu dengan transaksi terbanyak.',
  compare: 'Lihat perubahan hasil antarperiode.',
}

export interface ChooserGroup {
  title: string
  tabs: readonly RouteTab[]
}

/** The groups with only the reports this user may open (`tabs` is already permission-filtered); an empty group is left out. */
export function chooserGroups(tabs: readonly RouteTab[], search = ''): ChooserGroup[] {
  const term = search.trim().toLocaleLowerCase('id')
  const matches = tabs.filter(t => !term || [t.label, reportDescriptions[t.key]].some(
    text => text?.toLocaleLowerCase('id').includes(term),
  ))
  return REPORT_GROUPS.map((g) => ({
    title: g.title,
    tabs: g.keys.flatMap((k) => matches.filter((t) => t.key === k)),
  })).filter((g) => g.tabs.length > 0)
}

/** The chooser link text: Stok Minus carries its open count ("Stok Minus (3)"). */
export const chooserLabel = (tab: RouteTab, oversellOpen: number): string =>
  tab.key === 'oversell' && oversellOpen > 0 ? `${tab.label} (${oversellOpen})` : tab.label

const day = (value: string): Date | null => {
  const d = parse(value, 'yyyy-MM-dd', new Date(0))
  return isValid(d) ? d : null
}

/** "5 Desember 2026", "8 November – 5 Desember 2026" (the year shows on both ends only when they differ). '' when a day is not a date. */
export function reportRangeLabel(from: string, to: string): string {
  const a = day(from)
  const b = day(to)
  if (!a || !b) return ''
  const f = (d: Date, pattern: string) => format(d, pattern, { locale: idLocale })
  if (from === to) return f(b, 'd MMMM yyyy')
  const sameYear = a.getFullYear() === b.getFullYear()
  return `${f(a, sameYear ? 'd MMMM' : 'd MMMM yyyy')} – ${f(b, 'd MMMM yyyy')}`
}
