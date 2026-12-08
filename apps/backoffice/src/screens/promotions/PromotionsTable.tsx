import type { ReactNode } from 'react'
import type { Promotion } from '@mandalika/api'
import { Copy, Edit2, Tag, Trash2 } from 'lucide-react'
import { PROMOTION_STATUS, labelOf } from '../../lib/labels'
import { Badge } from '../../ui/Badge'
import { Plus } from 'lucide-react'
import { Button } from '../../ui/Button'
import { DataTable, type Column } from '../../ui/DataTable'
import { EmptyState } from '../../ui/EmptyState'
import { IconButton } from '../../ui/IconButton'
import { Switch } from '../../ui/Switch'
import { promoMetaLine, promoValueLabel } from './promoDisplay'
import { promoStatus } from './promoStatus'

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
  onDuplicate: (p: Promotion) => void
  onDelete: (p: Promotion) => void
  footer?: ReactNode
}

export function PromotionsTable({ rows, today, loading, total, onCreate, error, onRetry, selectedId, filtered, busyIds, onToggle, onEdit, onDuplicate, onDelete, footer }: PromotionsTableProps) {
  const columns: Column<Promotion>[] = [
    {
      id: 'name',
      header: 'Promosi',
      cell: (p) => (
        <div>
          <p className="text-sm font-bold text-ink-900">{p.name}</p>
          <p className="text-xs text-ink-500">{promoMetaLine(p)}</p>
          {p.description && <p className="text-xs text-ink-500">{p.description}</p>}
          <div className="mt-0.5 flex flex-wrap gap-1">
            {p.combinable && <Badge tone="neutral">Bisa Kombinasi</Badge>}
          </div>
        </div>
      ),
    },
    { id: 'value', header: 'Nilai', cell: (p) => <span className="text-sm font-bold text-ink-900">{promoValueLabel(p)}</span> },
    {
      id: 'status',
      header: 'Status',
      cell: (p) => (
        <div className="flex flex-wrap items-center gap-2" onClick={(e) => e.stopPropagation()}>
          <Switch size="sm" checked={p.isActive} disabled={busyIds?.has(p.id)} label={`Status ${p.name}`} onChange={(next) => onToggle(p, next)} />
          <span className="text-xs font-semibold text-ink-700">{labelOf(PROMOTION_STATUS, promoStatus(p, today)).label}</span>
        </div>
      ),
    },
    {
      id: 'actions',
      header: 'Aksi',
      align: 'right',
      cell: (p) => (
        <div className="flex items-center justify-end gap-1" onClick={(e) => e.stopPropagation()}>
          <IconButton label={`Ubah ${p.name}`} onClick={() => onEdit(p)}><Edit2 className="h-4 w-4" /></IconButton>
          <IconButton label={`Duplikat ${p.name}`} title="Duplikat" onClick={() => onDuplicate(p)}><Copy className="h-4 w-4" /></IconButton>
          <IconButton tone="danger" label={`Hapus ${p.name}`} onClick={() => onDelete(p)}><Trash2 className="h-4 w-4" /></IconButton>
        </div>
      ),
    },
  ]
  return (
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
          action={!filtered && onCreate ? <Button icon={<Plus className="h-4 w-4" />} onClick={onCreate}>Tambah promosi</Button> : undefined}
        />
      }
      footer={footer}
    />
  )
}
