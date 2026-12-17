import { useLayoutEffect, useState, type KeyboardEvent } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import type { PeakHoursReport } from '@mandalika/api'
import { BRAND } from '../../lib/brand'
import { Button } from '../../ui/Button'
import { SlideOver } from '../../ui/SlideOver'
import { useHorizontalOverflow } from '../../ui/useHorizontalOverflow'
import { wrapMoney } from '../../ui/wrapMoney'
import {
  WEEKDAYS, buildPeakGrid, busiest, grandTotal, peakCellMoney, peakClockRange, shadeStep, slotLabel,
  type PeakMeasure, type PeakView,
} from './peakHours'

type Cell = PeakHoursReport['cells'][number]
interface Props {
  report: PeakHoursReport
  measure: PeakMeasure
  view: PeakView
  scope?: string
}

const count = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 1 })
const money = (n: number) => wrapMoney(BRAND.currency.format(n))
const cellText = (v: number | null, measure: PeakMeasure) =>
  v === null ? '—' : measure === 'transactions' ? count.format(v) : peakCellMoney(v)

function SlotDetails({ report, cell, scope, onClose }: Pick<Props, 'report' | 'scope'> & { cell: Cell; onClose: () => void }) {
  const { weekday, hourSlot, transactions, netSales } = cell
  const days = report.weekdayDays[weekday - 1]
  const day = WEEKDAYS[weekday - 1]
  const values = WEEKDAYS.map((_, index) => {
    const row = report.cells.find(c => c.weekday === index + 1 && c.hourSlot === hourSlot)
    return report.weekdayDays[index] ? (row?.transactions ?? 0) / report.weekdayDays[index] : null
  })
  const max = Math.max(...values.map(v => v ?? 0)) || 1
  return (
    <SlideOver open docked title="Detail jam" onClose={onClose} dirty={false}
      footer={<div className="flex justify-end"><Button onClick={onClose}>Tutup rincian</Button></div>}>
      <div className="trx-receipt space-y-5 text-sm tabular-nums wrap-anywhere">
        <section>
          <h3 className="text-lg font-semibold">{day} · {peakClockRange(hourSlot)}</h3>
          <p className="mt-1 text-[13px] text-ink-700">{scope}</p>
          {hourSlot >= 24 && <p className="mt-2">Jam {hourSlot} terjadi setelah tengah malam dan masih termasuk shift {day}.</p>}
          <dl className="mt-5 grid grid-cols-2 gap-4">
            <div><dt>Total transaksi</dt><dd>{count.format(transactions)}</dd></div>
            <div><dt>Penjualan bersih</dt><dd>{money(netSales)}</dd></div>
            <div><dt>Rata-rata keranjang</dt><dd>{transactions ? money(netSales / transactions) : '—'}</dd></div>
            <div><dt>Jumlah hari {day}</dt><dd>{days}</dd></div>
          </dl>
        </section>
        <section className="space-y-3 border-t border-paper-2 pt-4">
          <h3 className="text-base font-semibold">Rata-rata setiap {day}</h3>
          <dl className="shift-figures space-y-3">
            <div><dt>Transaksi</dt><dd>{days ? count.format(transactions / days) : '—'}</dd></div>
            <div><dt>Penjualan bersih</dt><dd>{days ? money(netSales / days) : '—'}</dd></div>
          </dl>
        </section>
        <section className="border-t border-paper-2 pt-4">
          <h3 className="text-base font-semibold">Perbandingan pada jam yang sama</h3>
          <p className="mt-1 text-[13px] text-ink-700">Rata-rata transaksi per hari pada {peakClockRange(hourSlot)}</p>
          <ol className="mt-4 space-y-3">
            {values.map((value, i) => (
              <li key={i} className={'flex items-center gap-2 ' + (i + 1 === weekday ? 'font-semibold text-brand-strong' : '')}>
                <span className="w-16">{WEEKDAYS[i]}</span>
                <span aria-hidden className="grant-track h-2 flex-1 overflow-hidden rounded-sm">
                  <span className={'block h-full ' + (i + 1 === weekday ? 'bg-brand-strong' : 'bg-ink-500')}
                    style={{ width: (value ?? 0) / max * 100 + '%' }} />
                </span>
                <span className="min-w-10 text-right">{value === null ? '—' : count.format(value)}</span>
              </li>
            ))}
          </ol>
        </section>
        <p className="text-[13px] leading-relaxed text-ink-700">Jam mengikuti zona waktu masing-masing outlet. Refund dikurangkan dari jam penjualan asal.</p>
      </div>
    </SlideOver>
  )
}

/** One tab stop for the matrix. Arrow keys skip empty hours and weekdays. */
function moveCell(e: KeyboardEvent<HTMLButtonElement>) {
  const horizontal = e.key === 'ArrowLeft' || e.key === 'ArrowRight'
  if (!horizontal && e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return
  e.preventDefault()
  const step = e.key === 'ArrowUp' || e.key === 'ArrowLeft' ? -1 : 1
  const table = e.currentTarget.closest('table')
  const cell = e.currentTarget.closest('td')
  const row = cell?.closest('tr')
  if (!table || !row || !cell) return
  let y = row.rowIndex
  let x = cell.cellIndex
  while (true) {
    if (horizontal) x += step
    else y += step
    const next = table.rows[y]?.cells[x]
    if (!next) return
    const button = next.querySelector('button')
    if (button) {
      button.focus()
      return
    }
  }
}

export function PeakHeatmap({ report, measure, view, scope }: Props) {
  const { wrapperRef, tableRef, edges, overflowing } = useHorizontalOverflow()
  const [selected, setSelected] = useState('')
  const [focus, setFocus] = useState('')
  const grids = {
    transactions: buildPeakGrid(report, 'transactions', view),
    netSales: buildPeakGrid(report, 'netSales', view),
    avgBasket: buildPeakGrid(report, 'avgBasket', view),
  }
  const g = grids[measure]
  const busy = busiest(report, view)
  const cells = new Map(report.cells.map(c => [c.weekday + '-' + c.hourSlot, c]))
  const detail = cells.get(selected)
  const main = busy ? busy.weekday + '-' + busy.slot : cells.keys().next().value
  const anchor = cells.has(focus) ? focus : main
  const unit = view === 'perDay' ? 'rata-rata per hari' : 'total'
  const aggregate = measure === 'avgBasket' ? 'Keranjang' : view === 'perDay' ? 'Rata-rata' : 'Total'

  // Start a narrow viewport near the busiest hour. Keep scroll changes inside the table.
  useLayoutEffect(() => {
    const el = wrapperRef.current
    const button = tableRef.current?.querySelector<HTMLElement>('[data-peak-slot="slot-' + main + '"]')
    if (!el || !button || !overflowing) return
    el.scrollLeft += button.getBoundingClientRect().left - el.getBoundingClientRect().left - el.clientWidth / 2
  }, [main, overflowing, tableRef, wrapperRef])

  const scroll = (dir: number) => {
    const el = wrapperRef.current
    if (el) el.scrollBy({ left: dir * Math.max(60, el.clientWidth - 145) })
  }

  return <>
    <div className="peak-legend flex flex-wrap items-center justify-between gap-2 text-xs text-ink-700">
      <span className="flex items-center gap-1.5">
        Rendah
        {[1, 2, 3, 4, 5].map(i => <span key={i} className="h-3 w-5 rounded-xs" aria-hidden data-shade={i} />)}
        Tinggi
      </span>
      {overflowing && <div className="flex gap-1">
        <Button variant="secondary" size="sm" className="w-11" title="Jam sebelumnya" aria-label="Jam sebelumnya" disabled={!edges.start} onClick={() => scroll(-1)}><ChevronLeft size={16} /></Button>
        <Button variant="secondary" size="sm" className="w-11" title="Jam berikutnya" aria-label="Jam berikutnya" disabled={!edges.end} onClick={() => scroll(1)}><ChevronRight size={16} /></Button>
      </div>}
      <span>Pilih angka untuk melihat detail{measure === 'transactions' ? '.' : '. Nilai dalam rupiah.'}</span>
    </div>
    <div ref={wrapperRef} className="peak-scroll overflow-x-auto">
      <table ref={tableRef} aria-label="Jam ramai: hari dan jam" className="peak-grid w-full table-fixed border-separate text-right tabular-nums"
        style={{ minWidth: (11 + g.slots.length * (measure === 'transactions' ? 3.25 : 4.25)) + 'rem' }}>
        <thead>
          <tr>
            <th scope="col">Hari</th>
            {g.slots.map(slot => <th scope="col" key={slot}>{slotLabel(slot)}</th>)}
            <th scope="col">{aggregate}</th>
          </tr>
        </thead>
        <tbody>
          {g.rows.map(row => <tr key={row.weekday}>
            <th scope="row">{row.label}</th>
            {row.cells.map((v, i) => {
              const slot = g.slots[i]
              const id = row.weekday + '-' + slot
              const t = grids.transactions.rows[row.weekday - 1].cells[i]
              const n = grids.netSales.rows[row.weekday - 1].cells[i]
              const a = grids.avgBasket.rows[row.weekday - 1].cells[i]
              const label = row.label + ' ' + slotLabel(slot) + ':00, ' + unit + ': ' + count.format(t ?? 0) +
                ' transaksi, penjualan bersih ' + money(n ?? 0) + ', rata-rata keranjang ' + (a === null ? '—' : money(a))
              return <td key={slot} aria-label={label}>
                {v === null ? <span className="peak-empty">—</span> :
                  <button type="button" data-peak-slot={'slot-' + id} data-shade={shadeStep(v, g.max)}
                    aria-label={label} title={label} aria-haspopup="dialog" tabIndex={anchor === id ? 0 : -1}
                    onFocus={() => setFocus(id)} onKeyDown={moveCell} onClick={() => setSelected(id)}>
                    {cellText(v, measure)}
                  </button>}
              </td>
            })}
            <td>{cellText(row.total, measure)}</td>
          </tr>)}
        </tbody>
        <tfoot>
          <tr>
            <th scope="row">{aggregate}</th>
            {g.colTotals.map((v, i) => <td key={g.slots[i]}>{cellText(v, measure)}</td>)}
            <td>{cellText(grandTotal(report, measure, view), measure)}</td>
          </tr>
        </tfoot>
      </table>
    </div>
    {detail && <SlotDetails report={report} cell={detail} scope={scope} onClose={() => setSelected('')} />}
  </>
}
