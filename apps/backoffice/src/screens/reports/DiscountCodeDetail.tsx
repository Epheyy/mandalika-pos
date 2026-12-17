import { ArrowRight } from 'lucide-react'
import { DISCOUNT_CODE_STATUS } from '../../lib/labels/discountCode'
import { Link } from '../../lib/router/Link'
import { buildHash } from '../../lib/router/hash'
import { routeById } from '../../lib/router/routes'
import { Button } from '../../ui/Button'
import { SlideOver } from '../../ui/SlideOver'
import { StatusBadge } from '../../ui/StatusBadge'
import { averageDiscount, count, money, quotaOf, type CodeRow } from './discountCodeReport'

export function CodeQuota({ row }: { row: CodeRow }) {
  const quota = quotaOf(row)
  return (
    <div className="space-y-1.5">
      <span className="block">
        {quota.unlimited ? `${count(row.usageCount)} kali` : `${count(row.usageCount)} dari ${quota.limit}`}
      </span>
      {quota.unlimited && <span className="code-unlimited text-xs text-ink-500">Tanpa batas</span>}
      {quota.ratio != null && (
        <div className="code-quota h-1.5 overflow-hidden rounded-sm" aria-hidden>
          <div className={quota.ratio === 1 ? 'h-full bg-warn-strong' : 'h-full bg-brand-strong'}
            style={{ width: `${quota.ratio * 100}%` }} />
        </div>
      )}
    </div>
  )
}

interface Props {
  row: CodeRow
  scope: string
  range: string
  canManageCodes: boolean
  onClose: () => void
}

export function DiscountCodeDetail({ row, scope, range, canManageCodes, onClose }: Props) {
  const quota = quotaOf(row)
  return (
    <SlideOver open docked title="Detail kode diskon" onClose={onClose}
      footer={<div className="flex justify-end"><Button onClick={onClose}>Tutup rincian</Button></div>}>
      <div className="trx-receipt space-y-5 text-sm tabular-nums wrap-anywhere [&_dd]:shrink-0 [&_dd]:max-w-3/5">
        <section>
          <div className="flex items-center justify-between gap-3">
            <h3 className="text-lg font-semibold">{row.code || '—'}</h3>
            <StatusBadge map={DISCOUNT_CODE_STATUS} value={row.status} className="shrink-0" />
          </div>
          <p className="mt-1 text-ink-500">{row.promotionName || 'Tanpa promosi terkait'}</p>
        </section>
        <section className="border-t border-paper-2 pt-4">
          <h3 className="font-semibold text-base">Penukaran pada periode ini</h3>
          <p className="mt-1 text-[13px] text-ink-700">{scope} · {range}</p>
          <dl className="shift-figures mt-4 space-y-3">
            <div><dt>Transaksi dengan kode ini</dt><dd>{count(row.redemptions)}</dd></div>
            <div><dt>Rata-rata diskon per transaksi</dt><dd>{money(averageDiscount(row))}</dd></div>
            <div><dt>Total nilai diskon</dt><dd>{money(row.valueGiven)}</dd></div>
          </dl>
        </section>
        <section className="border-t border-paper-2 pt-4 space-y-3">
          <h3 className="font-semibold text-base">Kuota saat ini</h3>
          <p className="text-[13px] text-ink-700">Pemakaian di semua outlet sejak kode dibuat.</p>
          <dl className="shift-figures space-y-3">
            <div><dt>Terpakai</dt><dd>{count(row.usageCount)}</dd></div>
            <div><dt>Batas pemakaian</dt><dd>{quota.limit}</dd></div>
            {!quota.unlimited && <div><dt>Sisa kuota</dt><dd>{quota.remaining}</dd></div>}
          </dl>
          {canManageCodes && row.code && (
            <Link to={buildHash([routeById('promotions')?.path ?? 'promosi', 'kode'], { q: row.code })}
              className="inline-flex items-center gap-2 min-h-11 text-brand-strong font-semibold">
              Lihat di menu Promosi <ArrowRight size={16} aria-hidden />
            </Link>
          )}
        </section>
      </div>
    </SlideOver>
  )
}
