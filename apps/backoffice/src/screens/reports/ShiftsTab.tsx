import { fetchAllPages } from '@mandalika/api'
import type { ListShiftsParams, Outlet, Shift } from '@mandalika/api'
import { ShoppingBag } from 'lucide-react'
import { api } from '../../api'
import { usePolledQuery } from '../../hooks/usePolledQuery'
import { exportToCSV, buildExportName } from '../../lib/csvUtils'
import { activeOutletName, exportScopeOf } from '../../lib/outletCoverage'
import { BRAND } from '../../lib/brand'
import { DataTable } from '../../ui/DataTable'
import { EmptyState } from '../../ui/EmptyState'
import { ExportButton } from '../../ui/ExportButton'
import { FilterBar } from '../../ui/FilterBar'
import { MessageStrip } from '../../ui/MessageStrip'
import { StatTiles } from '../../ui/StatTiles'
import { REFUND_SHIFT_HINT, REFUND_SHIFT_LABEL, shiftColumns, shiftCsvRow, summarizeShifts } from './shiftReport'

interface ShiftsTabProps {
  dateFrom: string
  dateTo: string
  outletId: string | null | undefined
  /** The outlet the server scopes to (choice, else home); names the export. null = all outlets. */
  activeOutletId: string | null
  outlets: Outlet[]
}

/** Laporan > Shift: shifts opened inside the WIB date range (server filtered on
 * opened_at), fetched only while this tab is active. */
export function ShiftsTab({ dateFrom, dateTo, outletId, activeOutletId, outlets }: ShiftsTabProps) {
  const sq = usePolledQuery<Shift[]>(() => {
    const params: ListShiftsParams = {}
    if (dateFrom) params.dateFrom = dateFrom
    if (dateTo) params.dateTo = dateTo
    return fetchAllPages((page, limit) => api.listShifts({ ...params, page, limit }))
  }, [outletId, dateFrom, dateTo])
  const shifts = sq.data ?? []
  const outletName = (oid: string) => outlets.find((o) => o.id === oid)?.name || oid
  const columns = shiftColumns(outletName)
  const sum = summarizeShifts(shifts)

  const exportSh = () =>
    exportToCSV(
      shifts.map((s) => shiftCsvRow(s, outletName)),
      buildExportName('laporan-shift', [
        exportScopeOf(activeOutletId, outlets.find((o) => o.id === activeOutletId)?.name ?? null),
        dateFrom ? `dari-${dateFrom}` : 'semua-tanggal',
        dateTo ? `sd-${dateTo}` : undefined,
      ]),
    )

  return (
    <>
      {sq.error && (
        <p role="alert" className="text-sm text-danger">
          Gagal memuat data lengkap. Data sebelumnya mungkin ditampilkan; ekspor dinonaktifkan. {sq.error}
        </p>
      )}
      {sq.loading && <p role="status">Memuat data lengkap…</p>}
      <FilterBar>
        <FilterBar.Scope />
      </FilterBar>
      {sq.data && (
        <>
          {/* Sales, transactions and refunds are written when a shift closes (summarizeShifts counts closed shifts only). */}
          <StatTiles
            tiles={[
              { label: 'Jumlah shift', value: String(sum.shiftCount) },
              { label: 'Penjualan shift ditutup', value: BRAND.currency.format(sum.totalSales) },
              { label: 'Transaksi shift ditutup', value: String(sum.totalOrders) },
              { label: REFUND_SHIFT_LABEL, value: BRAND.currency.format(sum.totalRefunds), note: REFUND_SHIFT_HINT },
            ]}
          />
          {sum.openCount > 0 && (
            <MessageStrip tone="info">
              {sum.openCount} shift masih buka. Penjualan, transaksi, dan refund shift dihitung setelah penutupan.
            </MessageStrip>
          )}
          <DataTable
            title="Shift pada rentang tanggal"
            caption="Shift pada rentang tanggal"
            columns={columns}
            rows={shifts}
            rowKey={(s) => s.id}
            empty={<EmptyState icon={<ShoppingBag />} title="Tidak ada shift" />}
            titleActions={
              <ExportButton
                rowCount={shifts.length}
                filterSummary={[activeOutletName(activeOutletId, outlets) ?? 'Semua outlet', dateFrom ? `dari ${dateFrom}` : 'semua tanggal', dateTo ? `sampai ${dateTo}` : ''].filter(Boolean)}
                disabled={sq.loading || !!sq.error}
                emptyReason="Tidak ada shift untuk diunduh."
                onExport={exportSh}
              />
            }
          />
        </>
      )}
    </>
  )
}
