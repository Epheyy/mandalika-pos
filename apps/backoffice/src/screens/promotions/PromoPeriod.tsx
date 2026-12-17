import { CalendarClock, CircleCheck, CircleMinus, Clock3 } from 'lucide-react'
import { PROMOTION_STATUS } from '../../lib/labels'
import { periodRangeText } from './promoDisplay'
import { promoStatus } from './promoStatus'

const icons = { aktif: CircleCheck, terjadwal: CalendarClock, berakhir: Clock3, nonaktif: CircleMinus }

/** A switch may be on outside the validity window. Show the effective status with its dates. */
export function PromoPeriod({ row, today }: { row: Parameters<typeof promoStatus>[0]; today: string }) {
  const status = promoStatus(row, today)
  const Icon = icons[status]
  return (
    <>
      <span data-status={status} className="flex items-center gap-1.5 font-medium">
        <Icon size={16} aria-hidden="true" />{PROMOTION_STATUS[status].label}
      </span>
      <p className="promo-meta">{periodRangeText(row.startDate, row.endDate)}</p>
    </>
  )
}
