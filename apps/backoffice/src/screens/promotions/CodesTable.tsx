import type { ReactNode } from 'react'
import type { DiscountCode, Promotion } from '@mandalika/api'
import { Copy, Edit2, Plus, Tag, Trash2 } from 'lucide-react'
import { BRAND } from '../../lib/brand'
import { Button } from '../../ui/Button'
import { DataTable, type Column } from '../../ui/DataTable'
import { EmptyState } from '../../ui/EmptyState'
import { IconButton } from '../../ui/IconButton'
import { Switch } from '../../ui/Switch'
import { codeValueLabel } from './promoDisplay'
import { PromoPeriod } from './PromoPeriod'

interface CodesTableProps {
  rows: readonly DiscountCode[]
  /** Every promotion, to name a code's linked promotion (the list page only holds codes). */
  promotions: readonly Promotion[]
  today: string
  loading: boolean
  /** Matching rows on the server (not just this page); shown in the list title once loaded. */
  total?: number
  /** The empty list's "Tambah kode" action. */
  onCreate?: () => void
  error?: string | null
  onRetry?: () => void
  selectedId?: string | null
  filtered?: boolean
  busyIds?: ReadonlySet<string>
  onToggle: (c: DiscountCode, next: boolean) => void
  onEdit: (c: DiscountCode) => void
  onCopy: (c: DiscountCode) => void
  onDelete: (c: DiscountCode) => void
  footer?: ReactNode
}

export function CodesTable({ rows, promotions, today, loading, total, onCreate, error, onRetry, selectedId, filtered, busyIds, onToggle, onEdit, onCopy, onDelete, footer }: CodesTableProps) {
  const columns: Column<DiscountCode>[] = [
    {
      id: 'code',
      header: 'Kode',
      cell: (c) => (
        <>
          <div className="flex items-center gap-1">
            <strong className="font-semibold tracking-wide">{c.code}</strong>
            <IconButton label={`Salin ${c.code}`} onClick={() => onCopy(c)}><Copy className="h-4 w-4" /></IconButton>
          </div>
          {c.promotionId && <p className="promo-meta">Tertaut: {promotions.find(p => p.id === c.promotionId)?.name ?? c.promotionId}</p>}
          {c.customerId && <p className="promo-meta">Khusus: {c.customerName ?? '—'}</p>}
          {c.combinable && <p className="promo-meta">Bisa dikombinasikan</p>}
        </>
      ),
    },
    {
      id: 'value', header: 'Diskon', align: 'right',
      cell: c => <>
        <span className="promo-label">Diskon</span>
        <strong className="font-semibold">{codeValueLabel(c)}</strong>
        <p className="promo-meta">{c.minPurchase ? 'Min. ' + BRAND.currency.format(c.minPurchase) : 'Tanpa minimum'}</p>
      </>,
    },
    {
      id: 'usage', header: 'Penggunaan', align: 'right',
      cell: c => {
        const limit = c.usageLimit ?? 0
        const full = limit > 0 && c.usageCount >= limit
        return (
          <div className="promo-usage" data-full={full}>
            <span className="promo-label">Penggunaan</span>
            {c.usageCount} / {limit || '∞'}
            {limit > 0
              ? <progress aria-label={`Penggunaan ${c.code}`} value={Math.min(c.usageCount, limit)} max={limit} />
              : <p className="promo-meta">Tanpa batas</p>}
            {full && <p className="text-xs">Kuota habis</p>}
          </div>
        )
      },
    },
    {
      id: 'status', header: 'Status dan periode (WIB)',
      cell: row => <PromoPeriod row={row} today={today} />,
    },
    {
      id: 'enabled', header: 'Diaktifkan',
      cell: row => (
        <div className="flex items-center justify-center gap-2">
          <span className="promo-label">Diaktifkan</span>
          <Switch size="sm" checked={row.isActive} disabled={busyIds?.has(row.id)} label={`Status ${row.code}`} onChange={next => onToggle(row, next)} />
        </div>
      ),
    },
    {
      id: 'actions',
      header: 'Aksi',
      align: 'right',
      cell: (c) => (
        <div className="flex items-center justify-end gap-1">
          <IconButton label={`Ubah ${c.code}`} onClick={() => onEdit(c)}><Edit2 className="h-4 w-4" /></IconButton>
          <IconButton tone="danger" label={`Hapus ${c.code}`} onClick={() => onDelete(c)}><Trash2 className="h-4 w-4" /></IconButton>
        </div>
      ),
    },
  ]
  return (
    <div className="promo-table">
      <DataTable
        caption="Daftar kode diskon"
        title="Daftar kode diskon"
        titleCount={total}
        columns={columns}
        rows={rows}
        rowKey={(c) => c.id}
        loading={loading}
        error={error}
        onRetry={onRetry}
        selectedKey={selectedId}
        empty={
          <EmptyState
            icon={<Tag />}
            title={filtered ? 'Tidak ada kode yang cocok' : 'Belum ada kode diskon'}
            subtitle={filtered ? 'Ubah atau atur ulang filter.' : 'Buat kode pertama supaya kasir bisa memasukkannya di tablet.'}
            action={!filtered && onCreate ? <Button variant="secondary" icon={<Plus className="h-4 w-4" />} onClick={onCreate}>Tambah kode</Button> : undefined}
          />
        }
        footer={footer}
      />
    </div>
  )
}
