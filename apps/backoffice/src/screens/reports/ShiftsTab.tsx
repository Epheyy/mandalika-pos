import { useEffect, useState } from 'react'
import { fetchAllPages, type AppSettings, type Outlet, type Shift } from '@mandalika/api'
import { ChevronDown, Clock3, Info } from 'lucide-react'
import { api } from '../../api'
import { usePolledQuery } from '../../hooks/usePolledQuery'
import { exportToCSV, buildExportName } from '../../lib/csvUtils'
import { activeOutletName, exportScopeOf } from '../../lib/outletCoverage'
import { BRAND } from '../../lib/brand'
import { useListState } from '../../lib/router/useListState'
import { DataTable } from '../../ui/DataTable'
import { EmptyState } from '../../ui/EmptyState'
import { ExportButton } from '../../ui/ExportButton'
import { Input, Select } from '../../ui/Field'
import { Pagination } from '../../ui/Pagination'
import { StatTiles } from '../../ui/StatTiles'
import { wrapMoney } from '../../ui/wrapMoney'
import { ReportDateFilters } from './ReportDateFilters'
import { ShiftDetailPanel } from './ShiftDetailPanel'
import { PAGING_SCHEMA, dateRangeError, dayToQuery, enumOf, pageOf, pageSizeOf, pageToClamp, totalPagesOf } from './reportFilters'
import { REFUND_SHIFT_HINT, REFUND_SHIFT_LABEL, SHIFT_VIEWS, matchesShift, shiftColumns, shiftCsvRow, summarizeShifts } from './shiftReport'

interface ShiftsTabProps {
  dateFrom: string
  dateTo: string
  today: string
  outletId: string | null | undefined
  activeOutletId: string | null
  outlets: Outlet[]
  methods?: AppSettings['paymentMethods']
  canViewOrders: boolean
}

const SCHEMA = {
  dari: { key: 'dari', default: '' },
  sampai: { key: 'sampai', default: '' },
  kasir: { key: 'kasir', default: '' },
  kondisi: { key: 'kondisi', default: '' },
  hal: PAGING_SCHEMA.hal,
  per: PAGING_SCHEMA.per,
}

export function ShiftsTab(props: ShiftsTabProps) {
  const { dateFrom, dateTo, today, activeOutletId, outlets } = props
  const [state, setState] = useListState(SCHEMA)
  const view = enumOf<string>(state.kondisi, SHIFT_VIEWS.map(v => v.value), '')
  const cashier = state.kasir
  const scope = activeOutletName(activeOutletId, outlets) ?? 'Semua outlet'
  const summary = [cashier.trim(), view && SHIFT_VIEWS.find(v => v.value === view)?.label].filter(Boolean) as string[]
  const error = dateRangeError(dateFrom, dateTo)
  return (
    <div className="space-y-4">
      <ReportDateFilters title="Filter shift" value={{ dateFrom, dateTo, view, cashier }}
        reset={{ dateFrom: today, dateTo: today, cashier: '', view: '' }}
        summary={summary}
        onChange={v => setState({
          dari: v.dateFrom === today ? '' : dayToQuery(v.dateFrom),
          sampai: v.dateTo === today ? '' : dayToQuery(v.dateTo),
          kasir: v.cashier, kondisi: v.view, hal: 1,
        }, { replace: cashier !== v.cashier || v.dateFrom !== dateFrom || v.dateTo !== dateTo })}
        fields={(v, set) => <>
          <Input label="Cari kasir" type="search" placeholder="Nama kasir" value={v.cashier}
            onChange={e => set({ ...v, cashier: e.target.value })} />
          <Select label="Kondisi shift" value={v.view} onChange={e => set({ ...v, view: e.target.value })}>
            {SHIFT_VIEWS.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
          </Select>
        </>}
        extra={() => <p data-filter-scope="" className="text-[13px] text-ink-700 max-lg:mt-4">{scope} · Berdasarkan hari bisnis saat shift dibuka</p>}
      />
      {error ? <p role="alert" data-testid="range-error" className="text-sm text-danger">{error}</p> : (
        <ShiftResults key={JSON.stringify([activeOutletId, dateFrom, dateTo])} {...props}
          scope={scope} view={view} cashier={cashier} summary={summary} />
      )}
    </div>
  )
}

interface ResultsProps extends ShiftsTabProps {
  scope: string
  view: string
  cashier: string
  summary: string[]
}

function ShiftResults({ dateFrom, dateTo, outletId, activeOutletId, outlets, methods, canViewOrders, scope, view, cashier, summary }: ResultsProps) {
  const [state, setState] = useListState(SCHEMA)
  const page = pageOf(state.hal)
  const size = pageSizeOf(state.per)
  const [selected, setSelected] = useState<string | null>(null)
  // Fetch the complete business-day range, then filter, summarize and export the same set before paging.
  const sq = usePolledQuery<Shift[]>(() => fetchAllPages((p, limit) =>
    api.listShifts({ dateFrom: dateFrom || undefined, dateTo: dateTo || undefined, page: p, limit })),
  [outletId, dateFrom, dateTo])
  const shifts = (sq.data ?? []).filter(s => matchesShift(s, view, cashier))
  const names = new Map(outlets.map(o => [o.id, o.name]))
  const outletName = (id: string) => names.get(id) || 'Outlet tidak diketahui'
  const total = shifts.length
  const sum = summarizeShifts(shifts)
  const hasClosed = !!sq.data && (total === 0 || total > sum.openCount)
  const shownPage = pageToClamp(page, total, size) ?? page
  const rows = shifts.slice((shownPage - 1) * size, shownPage * size)
  const detail = rows.find(s => s.id === selected)
  if (selected && !detail) setSelected(null)
  useEffect(() => {
    if (sq.data && !sq.error && shownPage !== page) setState({ hal: shownPage }, { replace: true })
  }, [sq.data, sq.error, shownPage, page, setState])

  const exportSh = () => exportToCSV(
    shifts.map(s => shiftCsvRow(s, id => s.outletName || names.get(id) || id)),
    buildExportName('laporan-shift', [
      exportScopeOf(activeOutletId, activeOutletId ? names.get(activeOutletId) ?? null : null),
      dateFrom ? `dari-${dateFrom}` : 'semua-tanggal',
      dateTo ? `sd-${dateTo}` : undefined, view || undefined,
    ]),
  )

  return (
    <>
      <StatTiles label="Ringkasan shift" className="report-summary" columns="grid-cols-2 md:grid-cols-4"
        tiles={[
          { label: 'Jumlah shift', value: sq.data ? sum.shiftCount.toLocaleString('id-ID') : '—' },
          { label: 'Penjualan shift ditutup', value: hasClosed ? wrapMoney(BRAND.currency.format(sum.totalSales)) : '—' },
          { label: 'Transaksi shift ditutup', value: hasClosed ? sum.totalOrders.toLocaleString('id-ID') : '—' },
          { label: REFUND_SHIFT_LABEL, value: hasClosed ? wrapMoney(BRAND.currency.format(sum.totalRefunds)) : '—' },
        ]} />
      <details className="group text-[13px] text-ink-700">
        <summary className="flex min-h-7 cursor-pointer items-center gap-2 text-brand-strong">
          <Info size={16} className="shrink-0" aria-hidden="true" />
          <span>{sum.openCount > 0 && `${sum.openCount} shift masih buka. `}Ringkasan penjualan mengikuti angka saat shift ditutup.</span>
          <ChevronDown className="size-4 shrink-0 group-open:rotate-180" aria-hidden="true" />
        </summary>
        <p className="mt-2 max-w-4xl leading-relaxed">Panah menunjukkan perubahan setelah koreksi. <strong>{REFUND_SHIFT_LABEL}</strong> · {REFUND_SHIFT_HINT}</p>
      </details>
      <div className="trx-table">
        <DataTable
          title="Shift pada rentang tanggal" caption="Shift pada rentang tanggal"
          columns={shiftColumns(outletName)} rows={rows} rowKey={s => s.id} rowHeight={66}
          selectedKey={selected} onRowClick={s => setSelected(s.id)}
          loading={sq.loading && !sq.data}
          error={sq.error ? `Gagal memuat data lengkap. Data sebelumnya mungkin ditampilkan. Ekspor dinonaktifkan. ${sq.error}` : null}
          onRetry={() => void sq.refetch()}
          empty={<EmptyState icon={<Clock3 />} title={summary.length ? 'Tidak ada shift yang sesuai dengan filter' : 'Tidak ada shift'} />}
          titleActions={
            <ExportButton rowCount={sq.data ? total : null}
              filterSummary={[scope, dateFrom ? `dari ${dateFrom}` : 'semua tanggal', dateTo ? `sampai ${dateTo}` : '', ...summary].filter(Boolean)}
              disabled={sq.loading || !!sq.error}
              emptyReason="Tidak ada shift untuk diunduh." onExport={exportSh} />
          }
          footer={total > 0 ? (
            <Pagination page={shownPage} totalPages={totalPagesOf(total, size)} total={total}
              onChange={hal => setState({ hal })} pageSize={size} onPageSizeChange={per => setState({ per, hal: 1 })} />
          ) : undefined}
        />
      </div>
      {detail && <ShiftDetailPanel shift={detail} outlet={detail.outletName || outletName(detail.outletId)}
        methods={methods} canViewOrders={canViewOrders} onClose={() => setSelected(null)} />}
    </>
  )
}
