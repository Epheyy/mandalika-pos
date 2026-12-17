import { ChevronRight } from 'lucide-react'
import type { Shift } from '@mandalika/api'
import { format, isSameDay, parseISO } from 'date-fns'
import { id as idLocale } from 'date-fns/locale'
import { BRAND } from '../../lib/brand'
import type { Column } from '../../ui/DataTable'
import { csvDateTime } from '../orderTimes'
import { CASH_REFUNDS_PAID_HEADER, cashRefundsPaidCell } from '../refundDisplay'
import { Badge } from '../../ui/Badge'
import { NEGATIVE_STARTING_CASH_HINT, SNAPSHOT_PENDING_HINT, SNAPSHOT_PENDING_LABEL, isSnapshotPending, startingCashBadge } from './shiftFlags'

const money = (n: number) => BRAND.currency.format(n)
export const whenShort = (iso: string | null | undefined) => (iso ? format(parseISO(iso), 'dd MMM yyyy HH:mm', { locale: idLocale }) : '-')

export const REFUND_SHIFT_LABEL = 'Refund penjualan shift'
export const REFUND_SHIFT_HINT = 'Mengikuti shift yang membuat penjualan. Tab Unduh data menghitung refund pada hari refund, jadi angkanya bisa berbeda.'

export const CORRECTED_TAG = 'dikoreksi setelah ditutup'

/** "Asli → Setelah koreksi" when a void changed the figure after the shift closed, else the plain amount. */
export function correctedCell(original: number, corrected?: number): string {
  if (corrected === undefined || corrected === original) return money(original)
  return `${money(original)} → ${money(corrected)}`
}

export const isCorrected = (s: Shift): boolean => s.status === 'closed' && !!s.corrections

/** POS compares the count with sales less refunds paid for OTHER shifts.
 * Same-shift refunds are already netted in totalSales. Later corrections never rewrite the close. */
export function shiftReconciliation(s: Shift) {
  if (isSnapshotPending(s) || !s.refundsPaidByMethod || !s.countedByMethod) return null
  const counts = Object.values(s.countedByMethod)
  if (counts.length === 0) return null
  const paid = Object.values(s.refundsPaidByMethod).reduce((n, v) => n + v, 0)
  const counted = counts.reduce((n, v) => n + v, 0)
  const recorded = s.totalSales - paid
  return { counted, paid, recorded, difference: counted - recorded }
}

export const SHIFT_VIEWS = [
  { value: '', label: 'Semua shift' },
  { value: 'open', label: 'Masih buka' },
  { value: 'closed', label: 'Ditutup' },
  { value: 'corrected', label: 'Ada koreksi' },
  { value: 'difference', label: 'Ada selisih total' },
  { value: 'negative', label: 'Kas awal negatif' },
]

export function matchesShift(s: Shift, view: string, cashier: string): boolean {
  if (!s.cashierName.toLowerCase().includes(cashier.trim().toLowerCase())) return false
  switch (view) {
    case 'open': case 'closed': return s.status === view
    case 'corrected': return isCorrected(s)
    case 'difference': return !!shiftReconciliation(s)?.difference
    case 'negative': return !!startingCashBadge(s)
    default: return true
  }
}

function shiftPeriod(s: Shift) {
  const start = parseISO(s.openedAt)
  const end = s.closedAt ? parseISO(s.closedAt) : null
  if (end && !isSameDay(start, end)) {
    return (
      <span className="block text-xs">
        {whenShort(s.openedAt)}
        <span className="block text-ink-500 mt-1">s.d. {whenShort(s.closedAt)}</span>
      </span>
    )
  }
  return (
    <span className="block text-xs">
      {format(start, 'dd MMM yyyy', { locale: idLocale })}
      <span className="block text-ink-500 mt-1">
        {format(start, 'HH:mm')}{end ? ` – ${format(end, 'HH:mm')}` : ' – sekarang'}
      </span>
    </span>
  )
}

const pending = <span title={SNAPSHOT_PENDING_HINT}><span aria-hidden="true">—</span><span className="sr-only">{SNAPSHOT_PENDING_LABEL}</span></span>

export function shiftColumns(outletName: (id: string) => string): Column<Shift>[] {
  return [
    {
      id: 'kasir', header: 'Kasir',
      cell: s => {
        const warning = startingCashBadge(s)
        return (
          <span className="block py-2">
            <span className="block font-semibold text-brand-strong">{s.cashierName}</span>
            <span className="trx-compact text-xs mt-1">{s.outletName || outletName(s.outletId)}</span>
            <span className="trx-compact mt-1 text-ink-500">{shiftPeriod(s)}</span>
            {isCorrected(s) && <span className="block text-xs mt-1 text-warn-strong">{CORRECTED_TAG}</span>}
            {warning && <span className="block text-xs mt-1 text-danger" title={NEGATIVE_STARTING_CASH_HINT}>{warning}</span>}
          </span>
        )
      },
    },
    { id: 'outlet', header: 'Outlet', cell: s => s.outletName || outletName(s.outletId) },
    { id: 'transaksi', header: 'Transaksi', align: 'right', cell: s => isSnapshotPending(s) ? pending : s.totalOrders },
    { id: 'waktu', header: 'Waktu shift', cell: shiftPeriod },
    { id: 'refund', header: 'Refund', align: 'right', cell: s => isSnapshotPending(s) ? pending : money(s.totalRefunds || 0) },
    {
      id: 'status', header: 'Status',
      cell: s => (
        <Badge className="inline-block" tone={isSnapshotPending(s) ? 'success' : 'neutral'}>
          {isSnapshotPending(s) ? 'Buka' : 'Ditutup'}
        </Badge>
      ),
    },
    {
      id: 'penjualan', header: 'Penjualan', align: 'right',
      cell: s => {
        const diff = shiftReconciliation(s)?.difference
        return (
          <div className="flex items-center justify-end gap-2 py-2">
            {isSnapshotPending(s)
              ? <span className="text-xs text-ink-500" title={SNAPSHOT_PENDING_HINT}>{SNAPSHOT_PENDING_LABEL}</span>
              : <div>
                <span className="font-semibold">{money(s.totalSales)}</span>
                {isCorrected(s) && s.correctedTotalSales != null && s.totalSales !== s.correctedTotalSales &&
                  <span className="block text-xs text-ink-500 mt-1">→ {money(s.correctedTotalSales)}</span>}
                {!!diff && <span className={`block text-xs mt-1 ${diff < 0 ? 'text-danger' : 'text-warn-strong'}`}>Selisih {diff > 0 && '+'}{money(diff)}</span>}
              </div>}
            <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-brand" />
          </div>
        )
      },
    },
  ]
}

export interface ShiftSummary {
  /** Sums over closed shifts only. */
  totalSales: number
  totalOrders: number
  totalRefunds: number
  /** Every shift in the range, open or closed. */
  shiftCount: number
  /** Shifts whose totals are not computed yet. */
  openCount: number
}

export function summarizeShifts(shifts: readonly Shift[]): ShiftSummary {
  const closed = shifts.filter((s) => !isSnapshotPending(s))
  return {
    totalSales: closed.reduce((n, s) => n + s.totalSales, 0),
    totalOrders: closed.reduce((n, s) => n + s.totalOrders, 0),
    totalRefunds: closed.reduce((n, s) => n + (s.totalRefunds || 0), 0),
    shiftCount: shifts.length,
    openCount: shifts.length - closed.length,
  }
}

/** One CSV row. Open shifts get "Belum dihitung" in the snapshot columns; closed rows stay numeric. */
export function shiftCsvRow(s: Shift, outletName: (id: string) => string): Record<string, string | number> {
  const pending = isSnapshotPending(s)
  const snap = (n: number) => (pending ? SNAPSHOT_PENDING_LABEL : n)
  // Blank when no void corrected this shift, so the original columns above stay the close-time snapshot.
  const koreksi = (n: number | undefined) => (isCorrected(s) && n !== undefined ? n : '')
  return {
    Kasir: s.cashierName,
    Outlet: outletName(s.outletId),
    Dibuka: csvDateTime(s.openedAt) || '-',
    Ditutup: csvDateTime(s.closedAt) || '-',
    Status: s.status,
    'Kas Awal': s.startingCash,
    'Kas Akhir': snap(s.closingCash || 0),
    'Total Penjualan': snap(s.totalSales),
    [REFUND_SHIFT_LABEL]: snap(s.totalRefunds || 0),
    [CASH_REFUNDS_PAID_HEADER]: cashRefundsPaidCell(s),
    'Jumlah Transaksi': snap(s.totalOrders),
    Tunai: snap(s.cashSales),
    Kartu: snap(s.cardSales),
    Transfer: snap(s.transferSales),
    QRIS: snap(s.qrisSales),
    'Koreksi Total Penjualan': koreksi(s.correctedTotalSales),
    'Koreksi Jumlah Transaksi': koreksi(s.correctedTotalOrders),
    'Koreksi Tunai': koreksi(s.correctedCashSales),
    'Koreksi Kartu': koreksi(s.correctedCardSales),
    'Koreksi Transfer': koreksi(s.correctedTransferSales),
    'Koreksi QRIS': koreksi(s.correctedQrisSales),
  }
}
