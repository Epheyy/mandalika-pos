import type { components } from '@mandalika/api'
import { BRAND } from '../../lib/brand'
import { PROMOTION_TYPE, labelOf } from '../../lib/labels'
import { Link } from '../../lib/router/Link'
import { buildHash } from '../../lib/router/hash'
import { routeById } from '../../lib/router/routes'
import { Button } from '../../ui/Button'
import { SlideOver } from '../../ui/SlideOver'
import { whenShort } from './shiftReport'

interface Props {
  grant: components['schemas']['PromoRewardGrantGroup']
  canViewOrders: boolean
  onClose: () => void
}

export function GrantDetailPanel({ grant: g, canViewOrders, onClose }: Props) {
  return (
    <SlideOver open docked title="Detail hadiah" onClose={onClose}
      footer={<div className="flex justify-end"><Button onClick={onClose}>Tutup rincian</Button></div>}>
      <div className="trx-receipt space-y-5 text-sm wrap-anywhere tabular-nums">
        <section>
          <h3 className="text-lg font-semibold">{g.productName || '—'}</h3>
          <p className="mt-1 text-ink-500">{g.variantSize}</p>
          <dl className="mt-4 grid grid-cols-2 gap-4">
            <div><dt>Promosi</dt><dd>{g.promotionName || '—'}</dd></div>
            <div><dt>Jenis</dt><dd>{labelOf(PROMOTION_TYPE, g.promotionType).label}</dd></div>
            <div><dt>No. struk</dt><dd>
              {g.orderNumber && canViewOrders ? (
                <Link to={buildHash([routeById('reports')?.path ?? 'laporan', 'transaksi'], { q: g.orderNumber })}
                  className="inline-flex min-h-11 items-center font-semibold text-brand-strong underline lg:min-h-6">
                  {g.orderNumber}
                </Link>
              ) : g.orderNumber || '—'}
            </dd></div>
            <div><dt>Tercatat di server</dt><dd>{whenShort(g.createdAt)}</dd></div>
          </dl>
        </section>
        <section className="space-y-3 border-t border-paper-2 pt-4">
          <h3 className="text-base font-semibold">Nilai hadiah</h3>
          <dl className="shift-figures space-y-3 [&_dd]:shrink-0 [&_dd]:max-w-3/5">
            <div><dt>Jumlah item</dt><dd>{g.quantity?.toLocaleString('id-ID') ?? '—'}</dd></div>
            <div><dt>{(g.quantity ?? 0) > 1 ? 'Harga normal tertinggi per item' : 'Harga normal per item'}</dt>
              <dd>{g.fullPrice == null ? '—' : BRAND.currency.format(g.fullPrice)}</dd></div>
            <div><dt>Total nilai hadiah</dt><dd>{g.valueGivenAway == null ? '—' : BRAND.currency.format(g.valueGivenAway)}</dd></div>
          </dl>
          <p className="text-[13px] leading-relaxed text-ink-700">
            Nilai hadiah adalah selisih harga normal dan harga promo untuk item yang masih tercatat setelah retur.
          </p>
        </section>
      </div>
    </SlideOver>
  )
}
