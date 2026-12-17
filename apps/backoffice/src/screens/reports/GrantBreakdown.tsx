import { useState } from 'react'
import type { components } from '@mandalika/api'
import { ChevronDown, ChevronUp } from 'lucide-react'
import { BRAND } from '../../lib/brand'
import { labelOf, PROMOTION_TYPE } from '../../lib/labels'
import { Button } from '../../ui/Button'
import { Card } from '../../ui/Card'
import { wrapMoney } from '../../ui/wrapMoney'

type Row = components['schemas']['PromoGrantBreakdown']
interface Props {
  group: 'promotion' | 'product'
  rows: Row[]
  total?: number
}

const PREVIEW = 3

/** Both breakdowns use the full filtered value as the same scale, including when collapsed. */
export function GrantBreakdown({ group, rows, total }: Props) {
  const [expanded, setExpanded] = useState(false)
  const promo = group === 'promotion'
  const title = promo ? 'Per promosi' : 'Per produk'
  const shown = expanded ? rows : rows.slice(0, PREVIEW)
  return (
    <Card className="min-w-0 overflow-hidden">
      <div className="flex min-h-13 items-center justify-between gap-2 border-b border-paper-2 px-3 sm:px-5">
        <h2 className="font-semibold text-base">{title}</h2>
        {rows.length > PREVIEW && (
          <Button variant="ghost" size="sm" className="text-brand-strong! max-sm:px-1" aria-expanded={expanded}
            aria-label={expanded ? `Ringkas ${title.toLowerCase()}` : `Lihat semua ${promo ? 'promosi' : 'produk'} (${rows.length})`}
            onClick={() => setExpanded(!expanded)}>
            {expanded ? 'Ringkas' : `Lihat semua (${rows.length})`}
            {expanded ? <ChevronUp size={15} aria-hidden /> : <ChevronDown size={15} aria-hidden />}
          </Button>
        )}
      </div>
      <ol className="divide-y divide-paper-2 px-3 sm:px-5">
        {shown.map((row, i) => {
          const label = promo ? row.promotionName : row.productName
          const secondary = promo ? labelOf(PROMOTION_TYPE, row.promotionType).label : row.variantSize
          const share = total && total > 0 && row.value != null ? Math.min(100, Math.max(0, row.value / total * 100)) : 0
          return (
            <li key={`${promo ? row.promotionId : row.productId}-${i}`} className="py-3">
              <div className="flex items-baseline justify-between gap-3 text-sm wrap-anywhere">
                <div>
                  <span className="font-medium">{label || '—'}</span>
                  {secondary && <span className="max-sm:block max-sm:mt-0.5 sm:ml-2 text-xs text-ink-500">{secondary}</span>}
                </div>
                <div className="flex shrink-0 flex-wrap justify-end items-baseline gap-x-3 max-w-1/2 max-sm:flex-col-reverse max-sm:items-end max-sm:text-right">
                  <span className="text-xs text-ink-500">{row.items?.toLocaleString('id-ID') ?? '—'} item</span>
                  <span className="font-semibold">{row.value == null ? '—' : wrapMoney(BRAND.currency.format(row.value))}</span>
                </div>
              </div>
              <div aria-hidden="true" className="grant-track mt-2 h-1.5 overflow-hidden rounded-sm">
                <div className="h-full rounded-sm bg-brand-strong" style={{ width: `${share}%` }} />
              </div>
            </li>
          )
        })}
      </ol>
      {!shown.length && <p className="p-4 text-sm text-ink-500">Belum ada data</p>}
    </Card>
  )
}
