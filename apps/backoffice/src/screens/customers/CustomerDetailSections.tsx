import type { Customer, Order, RewardGrant, Tag as TagType } from '@mandalika/api'
import { format, parseISO } from 'date-fns'
import { id as idLocale } from 'date-fns/locale'
import { orderTimeLabels } from '../orderTimes'
import {
  Edit2, Trash2, ShoppingBag,
  ChevronDown, ChevronUp, X, Plus,
} from 'lucide-react'
import { TableSkeleton } from '../../components/Skeleton'
import { CustomerAvatar } from './CustomerAvatar'
import { StatTiles } from '../../ui/StatTiles'
import { formatCount } from '../../lib/countLabel'
import { wrapMoney } from '../../ui/wrapMoney'
import { BRAND } from '../../lib/brand'
import { Button } from '../../ui/Button'
import { Card } from '../../ui/Card'
import { Badge } from '../../ui/Badge'
import { orderIconClasses, orderStatusLabel, orderStatusTone } from '../../lib/orderStatus'
import { IconButton } from '../../ui/IconButton'
import { EmptyState } from '../../ui/EmptyState'
import { tagChipClasses } from './tagColors'
import { methodLabel } from '../../lib/splitPayment'
import { daysUntilRecurrence } from './interactionTypes'
import { rewardGrantSummary } from './rewardTypes'

const fmtDate = (d?: string | null) =>
  d ? format(parseISO(d), 'dd MMM yyyy', { locale: idLocale }) : '—'

interface DetailHeaderProps {
  customer: Customer
  onEdit: (c: Customer) => void
  onDelete?: (c: Customer) => void
}

export function DetailHeader({ customer: c, onEdit, onDelete }: DetailHeaderProps) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex items-center gap-4">
        <CustomerAvatar name={c.name} large />
        <div>
          <h1 className="text-2xl font-bold text-ink-900">{c.name}</h1>
          {c.segment && (
            <span className={`inline-block mt-1 mr-1 px-2.5 py-1 text-xs font-bold rounded-full border ${tagChipClasses(c.segment.color)}`}>{c.segment.name}</span>
          )}
          {(() => {
            const db = daysUntilRecurrence(c.birthday)
            const da = daysUntilRecurrence(c.anniversary)
            const soon: string[] = []
            if (db !== null && db <= 30) soon.push(`Ulang tahun ${db === 0 ? 'hari ini' : `dalam ${db} hari`}`)
            if (da !== null && da <= 30) soon.push(`Hari jadi ${da === 0 ? 'hari ini' : `dalam ${da} hari`}`)
            return soon.map((s) => (
              <span key={s} className="inline-block mt-1 mr-1 px-2.5 py-1 text-xs font-bold rounded-full border bg-warn-bg text-warn-strong border-warn/30">{s}</span>
            ))
          })()}
        </div>
      </div>
      <div className="flex items-center gap-2">
        <Button variant="secondary" icon={<Edit2 className="w-4 h-4" />} onClick={() => onEdit(c)}>Edit</Button>
        {onDelete && <IconButton tone="danger" label={`Hapus pelanggan ${c.name}`} onClick={() => onDelete(c)}><Trash2 className="w-4 h-4" /></IconButton>}
      </div>
    </div>
  )
}

interface ProfileCardProps {
  customer: Customer
  allTags: TagType[]
  cTags: TagType[]
  tagBusy: boolean
  toggleTag: (tagId: string) => void
  onManageTags: () => void
}

export function ProfileCard({ customer: c, allTags, cTags, tagBusy, toggleTag, onManageTags }: ProfileCardProps) {
  return (
    <Card className="min-w-0 text-sm">
      <h2 className="border-b border-paper-2 px-5 py-4 text-base font-semibold">Profil</h2>
      <dl className="grid gap-4 p-5 sm:grid-cols-2 lg:grid-cols-1">
        {[
          ['Nomor telepon', c.phone], ['Email', c.email], ['Ulang tahun', fmtDate(c.birthday)],
          ['Hari jadi', fmtDate(c.anniversary)], ['Catatan', c.notes],
        ].map(([label, text]) => (
          <div key={label} className="last:col-span-full">
            <dt className="text-[13px] text-ink-700">{label}</dt>
            <dd className="mt-0.5 whitespace-pre-wrap font-medium">{text || '—'}</dd>
          </div>
        ))}
      </dl>
      <section className="border-t border-paper-2 p-5 pt-3">
        <div className="mb-2 flex items-center justify-between">
          <h3 className="font-semibold">Tag pelanggan</h3>
          <Button size="sm" variant="ghost" onClick={onManageTags}>Kelola tag</Button>
        </div>
        <div className="flex flex-wrap gap-2">
          {cTags.map(t => (
            <span key={t.id} className="inline-flex min-h-9 items-center gap-1 rounded-md border border-paper-2 bg-paper-1 pl-2.5 pr-1 font-medium">
              {t.name}
              <button type="button" aria-label={`Lepas ${t.name}`} disabled={tagBusy} onClick={() => toggleTag(t.id)}
                className="grid size-6 shrink-0 place-items-center rounded hover:bg-paper-2 disabled:opacity-50">
                <X size={14} aria-hidden />
              </button>
            </span>
          ))}
          {allTags.filter(t => !cTags.some(ct => ct.id === t.id)).map(t => (
            <button key={t.id} type="button" disabled={tagBusy} onClick={() => toggleTag(t.id)} aria-label={`Tambahkan ${t.name}`}
              className="inline-flex min-h-9 items-center gap-1 rounded-md border border-dashed border-brand-strong px-2.5 text-brand-strong disabled:opacity-50">
              <Plus size={14} aria-hidden />{t.name}
            </button>
          ))}
          {allTags.length === 0 && !cTags.length && <p className="text-ink-700">Belum ada tag.</p>}
        </div>
      </section>
    </Card>
  )
}

interface CustomerStatsCardsProps {
  customer: Customer
  loyaltyEnabled: boolean
}

export function CustomerStatsCards({ customer: c, loyaltyEnabled }: CustomerStatsCardsProps) {
  return (
    <StatTiles label="Ringkasan pelanggan" className="report-summary customer-summary" columns={loyaltyEnabled ? 'grid-cols-2 md:grid-cols-4' : 'grid-cols-1 sm:grid-cols-3'}
      tiles={[
        { label: 'Total belanja', value: wrapMoney(BRAND.currency.format(c.totalSpent)) },
        { label: 'Kunjungan', value: formatCount(c.visitCount) },
        ...(loyaltyEnabled ? [{ label: 'Poin', value: formatCount(c.points) }] : []),
        { label: 'Kunjungan terakhir', value: fmtDate(c.lastVisit) },
      ]} />
  )
}

interface PurchaseHistoryCardProps {
  error: string | null
  onRetry: () => void
  orders: Order[]
  loading: boolean
  expanded: string | null
  setExpanded: (id: string | null) => void
}

export function PurchaseHistoryCard({ orders, error, onRetry, loading, expanded, setExpanded }: PurchaseHistoryCardProps) {
  return (
    <Card className="overflow-clip">
      <div className="px-5 py-3 border-b border-paper-2 flex items-center gap-2">
        <h2 className="text-base font-semibold">Riwayat Pembelian{!loading && !error && ' (' + formatCount(orders.length) + ')'}</h2>
      </div>
      {error ? (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-2 p-4 text-sm text-danger">
          Riwayat pembelian gagal dimuat.
          <Button variant="secondary" onClick={onRetry}>Coba lagi</Button>
        </div>
      ) : loading ? (
        <TableSkeleton />
      ) : orders.length === 0 ? (
        <EmptyState icon={<ShoppingBag />} title="Belum ada transaksi" />
      ) : (
        <div className="divide-y divide-paper-1">
          {orders.map((o) => (
            <div key={o.id}>
              <div
                role="button"
                tabIndex={0}
                aria-expanded={expanded === o.id}
                className="customer-order flex items-center gap-3 px-4 py-4 hover:bg-paper-1 cursor-pointer"
                onClick={() => setExpanded(expanded === o.id ? null : o.id)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault()
                    setExpanded(expanded === o.id ? null : o.id)
                  }
                }}
              >
                <div className={`w-8 h-8 rounded-xl flex items-center justify-center flex-shrink-0 ${orderIconClasses(o.status).tile}`}>
                  <ShoppingBag className={`w-4 h-4 ${orderIconClasses(o.status).glyph}`} />
                </div>
                <div className="flex-1 min-w-0">
                  <p className="font-bold text-ink-900 text-sm">{o.orderNumber}</p>
                  <p className="text-xs text-ink-500">{orderTimeLabels(o).main}{orderTimeLabels(o).received ? ` · ${orderTimeLabels(o).received}` : ''} · {methodLabel(o.paymentMethod)}</p>
                </div>
                <div className="flex items-center gap-2 flex-shrink-0">
                  <Badge tone={orderStatusTone(o.status)}>{orderStatusLabel(o.status)}</Badge>
                  <p className="font-black text-ink-900 text-sm">{BRAND.currency.format(o.total)}</p>
                  {expanded === o.id ? <ChevronUp className="w-4 h-4 text-ink-500" /> : <ChevronDown className="w-4 h-4 text-ink-500" />}
                </div>
              </div>
              {expanded === o.id && (
                <div className="px-5 pb-3 bg-paper-1 border-t border-paper-2">
                  <div className="pt-3 space-y-1">
                    {o.items.map((it, i) => (
                      <div key={`${it.productId}-${it.variantSize}-${i}`} className="flex justify-between gap-3 text-sm">
                        <span className="text-ink-700">{it.productName} {it.variantSize} ×{it.quantity}</span>
                        <span className="font-bold text-ink-900">{BRAND.currency.format(it.subtotal)}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </Card>
  )
}

interface RewardGrantsListProps {
  rewardGrants: RewardGrant[]
}

export function RewardGrantsList({ rewardGrants }: RewardGrantsListProps) {
  if (rewardGrants.length === 0) return null
  return (
    <div className="border-t border-paper-2 px-4 py-3">
      <p className="text-xs font-bold text-ink-500 mb-2">Reward Produk</p>
      <ul className="space-y-1">
        {rewardGrants.map((g) => (
          <li key={g.id} className="flex items-center justify-between text-xs">
            <span className="font-semibold text-ink-700">{g.conditionName}</span>
            <span className="text-ink-500">
              {rewardGrantSummary(g.rewardProductIds)}
              {g.orderNumber ? ` · ${g.orderNumber}` : ''}
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}
