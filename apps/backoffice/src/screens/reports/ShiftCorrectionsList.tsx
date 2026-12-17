import type { AppSettings, components } from '@mandalika/api'
import { BRAND } from '../../lib/brand'
import { methodLabel } from '../../lib/splitPayment'
import { Link } from '../../lib/router/Link'
import { buildHash } from '../../lib/router/hash'
import { routeById } from '../../lib/router/routes'
import { whenShort } from './shiftReport'

interface Props {
  corrections: components['schemas']['ShiftCorrections']
  canViewOrders: boolean
  methods?: AppSettings['paymentMethods']
}

const KIND_LABEL = { void: 'Batal', replacement: 'Pengganti' }
const signed = (n: number) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${BRAND.currency.format(Math.abs(n))}`

export function ShiftCorrectionsList({ corrections, methods, canViewOrders }: Props) {
  return (
    <section className="border-t border-paper-2 pt-4">
      <h3 className="font-semibold text-base">Koreksi setelah penutupan ({corrections.count})</h3>
      <ul className="mt-2 divide-y divide-paper-2">
        {corrections.items.map(it => (
          <li key={`${it.voidId}-${it.kind}-${it.method}`} className="flex items-center justify-between py-2">
            <div>
              {canViewOrders ? (
                <Link to={buildHash([routeById('reports')?.path ?? 'laporan', 'transaksi'], { q: it.orderNumber })}
                  className="inline-flex min-h-6 items-center font-semibold text-brand-strong underline">
                  {it.orderNumber}
                </Link>
              ) : <span className="font-semibold">{it.orderNumber}</span>}
              <p className="mt-1 text-xs text-ink-500">{KIND_LABEL[it.kind]} · {methodLabel(it.method, methods)} · {whenShort(it.createdAt)}</p>
            </div>
            <span className={it.amount < 0 ? 'text-danger' : 'text-ok'}>{signed(it.amount)}</span>
          </li>
        ))}
      </ul>
    </section>
  )
}
