import { AlertCircle } from 'lucide-react'
import { cn } from '../../../ui/cn'
import { DAY_GROUPS, type DayGroup } from './weeklyAchievement'
import { GROUP_LONG, GROUP_SHORT, formatBottles, shortDate } from './weeklyView'
import { invalidGroups, rowTotals, type DraftRow } from './targetDraft'

interface Props {
  rows: readonly DraftRow[]
  month: string
  /** Row error by outlet id. */
  errors: Readonly<Record<string, string>>
  onValue: (outletId: string, group: DayGroup, text: string) => void
  onOpenOverrides: (outletId: string) => void
  /** A save or copy is on its way: nothing can be edited meanwhile. */
  disabled?: boolean
}

const TH = 'sticky top-0 z-[2] border-b border-paper-2 bg-white px-2 py-2 text-[11px] font-black text-ink-700'
const INPUT =
  'h-10 w-20 rounded-xl border border-paper-2 bg-white px-2 text-right text-sm tabular-nums text-ink-900 focus:outline-none focus:ring-2 focus:ring-brand-strong aria-[invalid=true]:border-danger disabled:opacity-50'

function overridesText(o: Record<string, number>): string {
  const entries = Object.entries(o).sort(([a], [b]) => a.localeCompare(b))
  if (entries.length === 0) return 'Tambah'
  if (entries.length === 1) return `1 tanggal: ${shortDate(entries[0][0])} = ${formatBottles(entries[0][1])}`
  return `${entries.length} tanggal`
}

/** One outlet per row, four number fields each. Scrolls inside its own box; the header stays while it does. */
export function TargetGrid({ rows, month, errors, onValue, onOpenOverrides, disabled = false }: Props) {
  return (
    <div role="region" aria-label="Target per outlet, geser untuk melihat kolom lain" tabIndex={0} className="max-h-[65vh] overflow-auto focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-strong">
      <table className="w-full border-collapse text-sm">
        <caption className="sr-only">Target harian per outlet</caption>
        <thead>
          <tr>
            <th scope="col" className={cn(TH, 'left-0 z-[3] w-56 min-w-56 max-w-56 pl-4 text-left')}>Outlet</th>
            {DAY_GROUPS.map((g) => (
              <th key={g} scope="col" className={cn(TH, 'text-right')}>
                {GROUP_SHORT[g]}
                <span className="block font-normal">{GROUP_LONG[g]}</span>
              </th>
            ))}
            <th scope="col" className={cn(TH, 'text-right')}>Sepekan penuh</th>
            <th scope="col" className={cn(TH, 'text-right')}>Sebulan</th>
            <th scope="col" className={cn(TH, 'pr-4 text-right')}>Pengecualian tanggal</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-paper-2">
          {rows.map((r) => {
            const totals = rowTotals(r, month)
            const error = errors[r.outletId]
            const errId = `err-${r.outletId}`
            const wrong = new Set(invalidGroups(r))
            return (
              <tr key={r.outletId}>
                <th scope="row" className="sticky left-0 z-[1] w-56 min-w-56 max-w-56 bg-white py-2 pl-4 pr-2 text-left align-top font-bold text-ink-900">
                  <span className="inline-block pt-2">{r.outletName}</span>
                  {!r.onPos && <span className="ml-2 rounded-md border border-paper-2 px-1.5 py-0.5 text-[11px] font-normal text-ink-700">belum di POS</span>}
                  {r.inactive && <span className="ml-2 rounded-md border border-paper-2 px-1.5 py-0.5 text-[11px] font-normal text-ink-700">nonaktif</span>}
                  {error && (
                    <p id={errId} className="mt-1 flex items-start gap-1 whitespace-normal break-words text-xs font-normal text-danger">
                      <AlertCircle className="mt-0.5 h-3.5 w-3.5 flex-shrink-0" aria-hidden="true" />
                      <span className="min-w-0">{r.outletName}: {error}</span>
                    </p>
                  )}
                </th>
                {DAY_GROUPS.map((g) => (
                  <td key={g} className="px-2 py-2 text-right align-top">
                    <input
                      type="text"
                      inputMode="numeric"
                      autoComplete="off"
                      aria-label={`${r.outletName}, ${GROUP_SHORT[g]} ${GROUP_LONG[g]}`}
                      placeholder="–"
                      disabled={disabled}
                      aria-invalid={wrong.has(g) ? true : undefined}
                      aria-describedby={error ? errId : undefined}
                      value={r.values[g]}
                      onChange={(e) => onValue(r.outletId, g, e.target.value)}
                      className={INPUT}
                    />
                  </td>
                ))}
                <td className="px-2 py-2 pt-4 text-right align-top tabular-nums">{totals ? formatBottles(totals.week) : '—'}</td>
                <td className="px-2 py-2 pt-4 text-right align-top tabular-nums">{totals ? formatBottles(totals.month) : '—'}</td>
                <td className="py-2 pl-2 pr-4 text-right align-top">
                  <button
                    type="button"
                    aria-label={`Pengecualian tanggal ${r.outletName}: ${overridesText(r.overrides)}`}
                    disabled={disabled}
                    onClick={() => onOpenOverrides(r.outletId)}
                    className="min-h-8 rounded-lg px-2 text-sm font-bold text-brand-strong underline focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-strong disabled:opacity-50"
                  >
                    {overridesText(r.overrides)}
                  </button>
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
