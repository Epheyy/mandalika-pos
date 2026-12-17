import { useState } from 'react'
import { Card } from '../../ui/Card'
import { Select } from '../../ui/Field'
import { RankedList } from './components'
import { RANK_ORDER_OPTIONS, rankingView, type RankOrder } from './rankingView'

interface RankedProduct {
  name: string
  qty: number
}

interface ProductRankingProps {
  wide?: boolean
  top: readonly RankedProduct[]
  bottom: readonly RankedProduct[]
}

const BUTTON_CLASS =
  'mt-2 inline-flex min-h-9 max-lg:min-h-11 items-center rounded text-sm font-bold text-brand-strong hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-strong'

/** One ranking card: Teratas / Terbawah in a select, four rows, the rest behind a text button. The expanded state survives a switch. */
export function ProductRanking({ top, bottom, wide }: ProductRankingProps) {
  const [order, setOrder] = useState<RankOrder>('top')
  const [expanded, setExpanded] = useState(false)
  const view = rankingView(top, bottom, order, expanded)
  return (
    <Card className={wide ? 'xl:col-span-2 p-5' : 'p-5'}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold tracking-tight text-ink-900">Peringkat produk</h2>
          <p className="text-xs text-ink-500">Unit terjual per varian</p>
        </div>
        <Select aria-label="Urutan peringkat" className="w-auto" value={order} onChange={(e) => setOrder(e.target.value as RankOrder)}>
          {RANK_ORDER_OPTIONS.map((o) => (
            <option key={o.value} value={o.value}>{o.label}</option>
          ))}
        </Select>
      </div>
      <div className="mt-3">
        <RankedList
          rows={view.rows.map((p) => ({ name: p.name, right: `${p.qty.toLocaleString('id-ID')} Pcs` }))}
          empty="Belum ada penjualan"
        />
        {view.toggleLabel && (
          <button type="button" className={BUTTON_CLASS} aria-expanded={expanded} onClick={() => setExpanded((e) => !e)}>
            {view.toggleLabel}
          </button>
        )}
      </div>
    </Card>
  )
}
