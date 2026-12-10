import { useState } from 'react'
import { Card } from '../../ui/Card'
import { RankedList } from './components'
import { RANK_ORDER_OPTIONS, rankingView, type RankOrder } from './rankingView'

interface RankedProduct {
  name: string
  qty: number
}

interface ProductRankingProps {
  top: readonly RankedProduct[]
  bottom: readonly RankedProduct[]
}

const BUTTON_CLASS =
  'mt-2 inline-flex min-h-6 items-center rounded text-sm font-bold text-brand-strong hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-strong'
const SELECT_CLASS =
  'h-8 rounded-lg border border-paper-2 bg-white px-2 text-xs font-semibold text-ink-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-strong'

/** One ranking card: Teratas / Terbawah in a select, four rows, the rest behind a text button. The expanded state survives a switch. */
export function ProductRanking({ top, bottom }: ProductRankingProps) {
  const [order, setOrder] = useState<RankOrder>('top')
  const [expanded, setExpanded] = useState(false)
  const view = rankingView(top, bottom, order, expanded)
  return (
    <Card className="p-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="font-black text-ink-900">Peringkat produk</h3>
          <p className="text-xs text-ink-500">Unit terjual per varian</p>
        </div>
        <select aria-label="Urutan peringkat" className={SELECT_CLASS} value={order} onChange={(e) => setOrder(e.target.value as RankOrder)}>
          {RANK_ORDER_OPTIONS.map((o) => (
            <option key={o.value} value={o.value}>{o.label}</option>
          ))}
        </select>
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
