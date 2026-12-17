import type { ReactNode } from 'react'
import type { Promotion } from '@mandalika/api'
import { Copy, Edit2, Plus, Tag, Trash2 } from 'lucide-react'
import { Button } from '../../ui/Button'
import { DataTable, type Column } from '../../ui/DataTable'
import { EmptyState } from '../../ui/EmptyState'
import { IconButton } from '../../ui/IconButton'
import { Switch } from '../../ui/Switch'
import { BRAND } from '../../lib/brand'
import { PROMOTION_TYPE, labelOf } from '../../lib/labels'
import { promoScope, promoValueLabel } from './promoDisplay'
import { PromoPeriod } from './PromoPeriod'

interface PromotionsTableProps {
  rows: readonly Promotion[]
  /** The business day (WIB) the status badges are derived from. */
  today: string
  loading: boolean
  /** Matching rows on the server (not just this page); shown in the list title once loaded. */
  total?: number
  /** The empty catalogue's "Tambah promosi" action. */
  onCreate?: () => void
  error?: string | null
  onRetry?: () => void
  selectedId?: string | null
  filtered?: boolean
  /** Promotions whose status change is in flight (their Switch is off for the moment). */
  busyIds?: ReadonlySet<string>
  onToggle: (p: Promotion, next: boolean) => void
  onEdit: (p: Promotion) => void
  duplicating?: boolean
  onDuplicate: (p: Promotion) => void
  onDelete: (p: Promotion) => void
  footer?: ReactNode
}

export function PromotionsTable({ rows, today, loading, total, onCreate, error, onRetry, selectedId, filtered, busyIds, onToggle, onEdit, duplicating, onDuplicate, onDelete, footer }: PromotionsTableProps) {
  const columns: Column<Promotion>[] = [
    {
      id: 'name', header: 'Promosi',
      cell: p => <>
        <strong className="font-semibold">{p.name}</strong>
        <p className="promo-meta">{promoScope(p)}</p>
        {p.description && <p className="promo-meta">{p.description}</p>}
        {p.combinable && <p className="promo-meta">Bisa dikombinasikan</p>}
      </>,
    },
    {
      id: 'value', header: 'Nilai', align: 'right',
      cell: p => <>
        <span className="promo-label">Nilai</span>
        <strong className="font-semibold">{promoValueLabel(p)}</strong>
        <p className="promo-meta">{labelOf(PROMOTION_TYPE, p.type).label}</p>
      </>,
    },
    {
      id: 'min', header: 'Min. belanja', align: 'right',
      cell: p => <>
        <span className="promo-label">Min. belanja</span>
        {p.minPurchase ? BRAND.currency.format(p.minPurchase) : 'Tanpa minimum'}
      </>,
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
          <Switch size="sm" checked={row.isActive} disabled={busyIds?.has(row.id)} label={`Status ${row.name}`} onChange={next => onToggle(row, next)} />
        </div>
      ),
    },
    {
      id: 'actions',
      header: 'Aksi',
      align: 'right',
      cell: (p) => (
        <div className="flex items-center justify-end gap-1">
          <IconButton label={`Ubah ${p.name}`} onClick={() => onEdit(p)}><Edit2 className="h-4 w-4" /></IconButton>
          <IconButton label={`Duplikat ${p.name}`} title="Duplikat" disabled={duplicating} onClick={() => onDuplicate(p)}><Copy className="h-4 w-4" /></IconButton>
          <IconButton tone="danger" label={`Hapus ${p.name}`} onClick={() => onDelete(p)}><Trash2 className="h-4 w-4" /></IconButton>
        </div>
      ),
    },
  ]
  return (
    <div className="promo-table">
      <DataTable
        caption="Daftar promosi"
        title="Daftar promosi"
        titleCount={total}
        columns={columns}
        rows={rows}
        rowKey={(p) => p.id}
        loading={loading}
        error={error}
        onRetry={onRetry}
        selectedKey={selectedId}
        empty={
          <EmptyState
            icon={<Tag />}
            title={filtered ? 'Tidak ada promosi yang cocok' : 'Belum ada promosi'}
            subtitle={filtered ? 'Ubah atau atur ulang filter.' : 'Buat promosi pertama supaya bisa dipakai kasir di tablet.'}
            action={!filtered && onCreate ? <Button variant="secondary" icon={<Plus className="h-4 w-4" />} onClick={onCreate}>Tambah promosi</Button> : undefined}
          />
        }
        footer={footer}
      />
    </div>
  )
}
