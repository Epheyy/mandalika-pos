import { useMemo, type ReactNode } from 'react'
import type { WeeklyAchievementReport } from '@mandalika/api'
import { BarChart3 } from 'lucide-react'
import { buildExportName, exportToCSV, exportToXLSX } from '../../../lib/csvUtils'
import { Button } from '../../../ui/Button'
import { EmptyState } from '../../../ui/EmptyState'
import { ExportButton } from '../../../ui/ExportButton'
import { FilterBar } from '../../../ui/FilterBar'
import { ListTitle } from '../../../ui/ListTitle'
import { MessageStrip } from '../../../ui/MessageStrip'
import { PageHeader } from '../../../ui/PageHeader'
import { StatTiles } from '../../../ui/StatTiles'
import { buildMatrix, type Basis, type ColumnMode, type DayGroup, type Matrix } from './weeklyAchievement'
import { NoTargetStrip, UnclassifiedStrip, WeeklyFootnotes } from './WeeklyNotices'
import { WeeklyMatrix } from './WeeklyMatrix'
import {
  BASIS_LABEL,
  COLUMN_LABEL,
  columnHeads,
  exportFilterSummary,
  exportRows,
  groupOptions,
  headerMeta,
  monthOptions,
  tiles,
  totalSub,
  weekOptions,
  type WeeklyScreen,
} from './weeklyView'

export interface WeeklyViewState {
  month: string
  week: string
  group: DayGroup | 'all'
  basis: Basis
  columns: ColumnMode
}

export interface WeeklyViewProps {
  report: WeeklyAchievementReport | undefined
  loading: boolean
  error: string | null
  state: WeeklyViewState
  /** The current month, YYYY-MM (the month select's newest entries and the future-month check). */
  thisMonth: string
  /** The "Cakupan" line. */
  scope: string
  /** The active outlet's name for file names; null = all outlets. */
  outletName: string | null
  canEdit: boolean
  chooserButton?: ReactNode
  onChange: (patch: Partial<WeeklyViewState>) => void
  onOpenScreen: (screen: WeeklyScreen) => void
  onRetry: () => void
}

const optionsOf = (labels: Record<string, string>) => Object.entries(labels).map(([value, label]) => ({ value, label }))

function ExportPair({ rows, name, filterSummary }: { rows: Record<string, unknown>[]; name: string; filterSummary: string[] }) {
  const props = { rowCount: rows.length, filterSummary, disabled: rows.length === 0 }
  return (
    <div className="flex items-center gap-2">
      <ExportButton formats={['csv']} {...props} onExport={() => exportToCSV(rows, name)} />
      <ExportButton formats={['xlsx']} {...props} onExport={() => exportToXLSX(rows, name)} />
    </div>
  )
}

function Filters({ p }: { p: WeeklyViewProps }) {
  const { state, onChange } = p
  return (
    <FilterBar>
      <FilterBar.Select labelPosition="above" label="Bulan" value={state.month} onChange={(v) => onChange({ month: v })} options={monthOptions(p.thisMonth, state.month)} />
      <FilterBar.Select labelPosition="above" label="Minggu" value={state.week} onChange={(v) => onChange({ week: v })} options={weekOptions(state.month)} />
      <FilterBar.Select labelPosition="above" label="Kelompok hari" value={state.group} onChange={(v) => onChange({ group: v as DayGroup | 'all' })} options={groupOptions} />
      <FilterBar.Select labelPosition="above" label="Target" value={state.basis} onChange={(v) => onChange({ basis: v as Basis })} options={optionsOf(BASIS_LABEL)} />
      <FilterBar.Select labelPosition="above" label="Kolom" value={state.columns} onChange={(v) => onChange({ columns: v as ColumnMode })} options={optionsOf(COLUMN_LABEL)} />
      <p data-filter-scope="" className="self-center text-xs font-bold text-ink-700">{p.scope}</p>
    </FilterBar>
  )
}

function Results({ p, report, matrix }: { p: WeeklyViewProps; report: WeeklyAchievementReport; matrix: Matrix }) {
  const { state } = p
  const heads = columnHeads(matrix, state.month)
  const rows = exportRows(matrix, heads, state.basis)
  const name = buildExportName('pencapaian-mingguan', [p.outletName, state.month, state.basis])
  const summary = exportFilterSummary({ ...state, scope: p.outletName ?? 'Semua outlet' })
  return (
    <>
      <UnclassifiedStrip sizes={report.unclassifiedSizes} canEdit={p.canEdit} onOpen={() => p.onOpenScreen('ukuran')} />
      <NoTargetStrip matrix={matrix} canEdit={p.canEdit} onOpen={() => p.onOpenScreen('target')} />
      <StatTiles tiles={tiles(matrix, state.basis, state)} columns="sm:grid-cols-2 xl:grid-cols-4" label="Ringkasan pencapaian" />
      <section aria-label="Per outlet" className="surface-card overflow-clip rounded-2xl">
        <ListTitle className="border-b border-paper-2" title="Per outlet" count={matrix.rows.length} actions={<ExportPair rows={rows} name={name} filterSummary={summary} />} />
        {matrix.rows.length === 0 ? (
          <EmptyState icon={<BarChart3 />} title="Belum ada outlet dengan penjualan pada bulan ini" />
        ) : (
          <WeeklyMatrix matrix={matrix} heads={heads} totalSub={totalSub(matrix)} basis={state.basis} />
        )}
        <WeeklyFootnotes matrix={matrix} />
      </section>
    </>
  )
}

/** The report page without data fetching: header, filters, notices, tiles and the outlet-by-column table. */
export function WeeklyAchievementView(p: WeeklyViewProps) {
  const { report, state } = p
  const matrix = useMemo(
    () => (report ? buildMatrix({ month: state.month, outlets: report.outlets, week: state.week, group: state.group, basis: state.basis, columns: state.columns }) : null),
    [report, state],
  )
  const actions = (
    <>
      {p.canEdit && <Button variant="secondary" onClick={() => p.onOpenScreen('target')}>Atur target</Button>}
      {p.canEdit && <Button variant="secondary" onClick={() => p.onOpenScreen('ukuran')}>Ukuran botol</Button>}
      {p.chooserButton}
    </>
  )
  return (
    <div className="space-y-5">
      <PageHeader title="Pencapaian Mingguan" meta={report && matrix ? headerMeta(state.month, matrix, report.outlets, p.thisMonth) : undefined} actions={actions} />
      <Filters p={p} />
      {p.error && report && <MessageStrip tone="error">Gagal memuat data. Data sebelumnya ditampilkan. {p.error}</MessageStrip>}
      {p.error && !report && (
        <p role="alert" className="text-sm font-bold text-danger">
          Gagal memuat data. {p.error} <button type="button" className="underline" onClick={p.onRetry}>Coba lagi</button>
        </p>
      )}
      {!report && !p.error && p.loading && <p role="status" aria-busy="true" className="text-sm text-ink-700">Memuat…</p>}
      {report && matrix && <Results p={p} report={report} matrix={matrix} />}
    </div>
  )
}
