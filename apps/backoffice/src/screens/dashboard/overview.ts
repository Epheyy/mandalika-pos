import type { User } from '@mandalika/api'
import { ChartNoAxesColumn, ChartNoAxesCombined, Clock3, Download, GitCompareArrows, PackageMinus, ReceiptText } from 'lucide-react'
import { buildHash } from '../../lib/router/hash'
import { canSeeTab, hashFor, visibleRoutes, type NavId } from '../../lib/router/routes'
import { layoutProfileId } from '../users/accessProfiles'
import { dashboardAggregateParams } from './dashboardView'
import type { Period } from './metrics'

const reports = {
  oversell: { icon: PackageMinus, detail: 'Periksa stok minus yang belum ditinjau' },
  sales: { icon: ChartNoAxesCombined, detail: 'Bandingkan penjualan anggota tim' },
  shifts: { icon: Clock3, detail: 'Periksa jam kerja dan saldo kasir' },
  peak: { icon: ChartNoAxesColumn, detail: 'Temukan jam dengan transaksi terbanyak' },
  compare: { icon: GitCompareArrows, detail: 'Lihat perubahan antarperiode' },
  export: { icon: Download, detail: 'Ekspor transaksi untuk dianalisis' },
  refund: { icon: ReceiptText, detail: 'Telusuri nilai dan riwayat refund' },
}
const menus = {
  approvals: 'Tinjau permintaan perubahan stok',
  syncReview: 'Periksa transaksi yang perlu ditinjau',
  erpOutbox: 'Periksa pengiriman dokumen ke ERP',
  salesStaff: 'Kelola anggota tim dan outlet penugasan',
  loginHistory: 'Periksa aktivitas masuk pengguna',
} satisfies Partial<Record<NavId, string>>
type Shortcut = keyof typeof menus | keyof typeof reports

const admin: Shortcut[] = ['approvals', 'syncReview', 'oversell', 'erpOutbox']
const team: Shortcut[] = ['salesStaff', 'sales', 'shifts', 'loginHistory']
const analysis: Shortcut[] = ['compare', 'peak', 'refund', 'export']

/** Profiles order the content. The route and tab grants independently authorize each destination. */
export function overview(user: User | null, period: Period, now: Date) {
  const profile = user && layoutProfileId(user)
  const routes = visibleRoutes(user)
  const reportRoute = routes.find(r => r.id === 'reports')
  const { dateFrom, dateTo } = dashboardAggregateParams(period, now)
  const dates = dateFrom ? { dari: dateFrom, sampai: dateTo } : { dari: 'semua', sampai: 'semua' }
  const supervisor = profile === 'spv'
  const analyst = profile === 'analyst'
  const keys = supervisor ? team : analyst ? analysis : profile === 'admin' ? admin : [...admin, ...team, ...analysis]
  const actions = keys.flatMap(key => {
    const route = routes.find(r => r.id === key)
    if (route && key in menus) {
      return [{ key, id: route.id, title: route.label, icon: route.icon, detail: menus[key as keyof typeof menus], to: hashFor(route) }]
    }
    const tab = reportRoute?.tabs?.find(t => t.key === key)
    if (!reportRoute || !tab || !canSeeTab(tab, user)) return []
    // Stock is a current queue. Time comparisons, peak hours and Performa Sales (by month) need a finite range.
    const useDefault = key === 'oversell' || (period === 'all' && (key === 'compare' || key === 'peak' || key === 'sales'))
    const to = buildHash([reportRoute.path, tab.slug], useDefault ? {} : {
      ...dates, pb: key === 'compare' ? 'sebelumnya' : undefined,
    })
    const report = reports[key as keyof typeof reports]
    const detail = useDefault && key === 'peak' ? 'Lihat jam ramai selama 4 minggu terakhir'
      : useDefault && key === 'compare' ? 'Bandingkan bulan ini dengan bulan lalu'
      : report.detail
    return [{ key, id: reportRoute.id, title: tab.label, icon: report.icon, detail, to }]
  })
  return {
    supervisor, analyst, actions: actions.slice(0, 4),
    title: supervisor ? 'Ringkasan outlet' : analyst ? 'Analisis penjualan' : 'Ringkasan penjualan',
    actionTitle: supervisor ? 'Tim dan shift' : analyst ? 'Alat analisis' : profile === 'admin' ? 'Operasional' : 'Akses cepat',
  }
}
