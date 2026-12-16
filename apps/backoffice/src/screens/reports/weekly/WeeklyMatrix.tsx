import { useId } from 'react'
import { Check } from 'lucide-react'
import { cn } from '../../../ui/cn'
import { cellText, shortDate, type ColumnHead } from './weeklyView'
import type { Basis, Cell, Matrix } from './weeklyAchievement'

interface Props {
  matrix: Matrix
  heads: readonly ColumnHead[]
  /** Days the Total column covers, e.g. "1–31 Des". */
  totalSub: string
  basis: Basis
}

const TH = 'border-b border-paper-2 px-1.5 text-[11px] font-black text-ink-700'
const SPLIT = 'border-l border-paper-2'

/** Target, Aktual and % of one cell as three table cells; a reached target gets a check mark and a hidden text. */
function Triple({ cell, basis, headers, tint, strong }: { cell: Cell; basis: Basis; headers: string[]; tint: string; strong?: boolean }) {
  const t = cellText(cell, basis)
  const base = cn('whitespace-nowrap px-1.5 py-3 text-right align-middle tabular-nums', tint, strong && 'font-black')
  return (
    <>
      <td headers={headers[0]} className={cn(base, SPLIT, 'pl-3')}>{t.target}</td>
      <td headers={headers[1]} className={base}>{t.actual}</td>
      <td headers={headers[2]} className={cn(base, t.reached && 'font-bold text-ok')}>
        {t.reached && <Check className="mr-1 inline h-3.5 w-3.5 align-[-2px]" aria-hidden="true" />}
        {t.pct}
        {t.reached && <span className="sr-only"> target tercapai</span>}
      </td>
    </>
  )
}

/** The outlet-by-column table: two header rows, a sticky outlet column, scrolling inside its own wrapper. */
export function WeeklyMatrix({ matrix, heads, totalSub, basis }: Props) {
  const uid = useId()
  const cols = [...heads.map((h, i) => ({ id: `${uid}-c${i}`, head: h, tint: h.isCurrent ? 'bg-warn-bg' : '' })), { id: `${uid}-total`, head: null, tint: 'bg-paper-0' }]
  const ids = (colId: string, rowId: string) => [`${rowId} ${colId} ${colId}-t`, `${rowId} ${colId} ${colId}-a`, `${rowId} ${colId} ${colId}-p`]
  return (
    <div role="region" aria-label="Tabel Pencapaian Mingguan, geser untuk melihat kolom lain" tabIndex={0} className="overflow-x-auto focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-strong">
      <table className="w-full border-collapse text-sm">
        <caption className="sr-only">Pencapaian Mingguan per outlet</caption>
        <thead>
          <tr>
            <th id={`${uid}-outlet`} rowSpan={2} scope="col" className={cn(TH, 'sticky left-0 z-[2] min-w-36 bg-white py-2 pl-3 text-left align-bottom')}>Outlet</th>
            {cols.map((c) => (
              <th key={c.id} id={c.id} colSpan={3} scope="colgroup" className={cn(TH, SPLIT, 'pt-2 text-center text-[13px] text-ink-900', c.tint || 'bg-white')}>
                {c.head ? c.head.title : 'Total'}
                {c.head?.isCurrent && <span className="ml-1.5 rounded bg-brand-strong px-1.5 py-0.5 align-middle text-[10px] font-black text-on-brand">Kini</span>}
                <span className="block text-[11px] font-normal text-ink-700">{c.head ? c.head.sub : totalSub}</span>
              </th>
            ))}
          </tr>
          <tr>
            {cols.flatMap((c) =>
              (['t', 'a', 'p'] as const).map((k) => (
                <th key={`${c.id}-${k}`} id={`${c.id}-${k}`} scope="col" className={cn(TH, 'pb-1 pt-1 text-right', k === 't' && SPLIT, c.tint || (c.head ? 'bg-white' : 'bg-paper-0'))}>
                  {k === 't' ? 'Target' : k === 'a' ? 'Aktual' : '%'}
                </th>
              )),
            )}
          </tr>
        </thead>
        <tbody className="divide-y divide-paper-2">
          {matrix.rows.map((r, j) => {
            const rowId = `${uid}-r${j}`
            return (
              <tr key={r.outletId}>
                <th id={rowId} scope="row" className="sticky left-0 z-[1] bg-white px-3 py-3 text-left font-bold text-ink-900">
                  {r.outletName}
                  {r.startedOn && <span className="block text-[11px] font-normal text-ink-700">mulai {shortDate(r.startedOn)}</span>}
                  {r.total.unset > 0 && <span className="block text-[11px] font-normal text-ink-700">target belum diatur</span>}
                </th>
                {[...r.cells, r.total].map((cell, i) => (
                  <Triple key={cols[i].id} cell={cell} basis={basis} headers={ids(cols[i].id, rowId)} tint={cols[i].tint} strong={i === r.cells.length} />
                ))}
              </tr>
            )
          })}
        </tbody>
        <tfoot>
          <tr className="border-t-2 border-paper-2">
            <th id={`${uid}-foot`} scope="row" className="sticky left-0 z-[1] bg-paper-0 px-3 py-3 text-left font-black text-ink-900">
              Total {matrix.rows.length} outlet
              {matrix.total.unset > 0 && <span className="block text-[11px] font-normal text-ink-700">{matrix.total.unset} outlet belum diatur</span>}
            </th>
            {[...matrix.footer, matrix.total].map((cell, i) => (
              <Triple key={cols[i].id} cell={cell} basis={basis} headers={ids(cols[i].id, `${uid}-foot`)} tint={cols[i].tint || 'bg-paper-0'} strong />
            ))}
          </tr>
        </tfoot>
      </table>
    </div>
  )
}
