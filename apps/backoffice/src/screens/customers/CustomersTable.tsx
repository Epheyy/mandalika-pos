import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import type { Customer } from '@mandalika/api'
import { Edit2, Trash2, Users } from 'lucide-react'
import { BRAND } from '../../lib/brand'
import { DataTable, type Column } from '../../ui/DataTable'
import { EmptyState } from '../../ui/EmptyState'
import { Button } from '../../ui/Button'
import { IconButton } from '../../ui/IconButton'
import { formatCount } from '../../lib/countLabel'
import { wrapMoney } from '../../ui/wrapMoney'
import { CustomerAvatar } from './CustomerAvatar'
import { tagChipClasses } from './tagColors'

// The sidebar can collapse independently of the viewport.
function useCustomerLayout() {
  const container = useRef<HTMLDivElement>(null)
  const [layout, setLayout] = useState<'full' | 'medium' | 'compact'>('full')
  useLayoutEffect(() => {
    const el = container.current
    if (!el) return
    const observer = new ResizeObserver(([entry]) => {
      const width = entry.contentRect.width
      setLayout(width < 680 ? 'compact' : width < 1000 ? 'medium' : 'full')
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  return { container, layout }
}

interface CustomersTableProps {
  rows: readonly Customer[]
  loading: boolean
  error?: string | null
  onRetry?: () => void
  /** The Poin column only shows while the loyalty system is on. */
  showPoints: boolean
  /** True when search or filters narrow the list: the empty state then says so. */
  filtered: boolean
  /** The search text; the empty state quotes it. */
  query?: string
  /** The customer whose edit panel is open (row tint). */
  selectedId?: string | null
  /** Matching customers across all pages; shown in the list title once known. */
  total?: number
  onManageSegments: () => void
  onOpen: (c: Customer) => void
  onEdit: (c: Customer) => void
  /** Absent when the user may not delete: no button. */
  onDelete?: (c: Customer) => void
  footer?: ReactNode
}

export function CustomersTable({ rows, loading, error, onRetry, showPoints, filtered, query, selectedId, total, onManageSegments, onOpen, onEdit, onDelete, footer }: CustomersTableProps) {
  const { container, layout } = useCustomerLayout()
  const compact = layout === 'compact'
  const medium = layout === 'medium'
  const columns: Column<Customer>[] = [
    {
      id: 'customer', header: 'Pelanggan', hideable: false,
      cell: c => (
        <span className="flex items-center gap-3 py-2">
          <CustomerAvatar name={c.name} />
          <span className="block min-w-0">
            <span className="block font-semibold">{c.name}</span>
            {layout !== 'full' && <span className="block text-[13px] text-ink-700">{c.phone}</span>}
            <span className="block text-[13px] text-ink-700">
              {formatCount(c.visitCount)} kunjungan{compact && ' · ' + wrapMoney(BRAND.currency.format(c.totalSpent))}
            </span>
            {compact && <span className="block text-[13px] text-ink-700">
              {[c.segment?.name, showPoints && formatCount(c.points) + ' poin'].filter(Boolean).join(' · ')}
            </span>}
          </span>
        </span>
      ),
    },
    {
      id: 'contact', header: 'Kontak',
      cell: c => <span>{c.phone}<span className="block text-[13px] text-ink-700">{c.email}</span></span>,
    },
    {
      id: 'segment', header: 'Segmen', width: 116,
      cell: c => c.segment
        ? <span className="inline-flex items-center gap-2"><span aria-hidden className={'size-2 shrink-0 rounded-full ' + tagChipClasses(c.segment.color)} style={{ backgroundColor: 'currentColor' }} />{c.segment.name}</span>
        : '—',
    },
    {
      id: 'tags', header: 'Tag',
      cell: c => <span className="block py-2 text-[13px] text-ink-700">{c.tags?.map(t => t.name).join(', ') || '—'}</span>,
    },
    {
      id: 'spent', header: 'Total Belanja', width: medium ? 132 : 156, align: 'right',
      cell: c => <span className="font-semibold">{wrapMoney(BRAND.currency.format(c.totalSpent))}</span>,
    },
    ...(showPoints ? [{
      id: 'points', header: 'Poin', width: 80, align: 'right', cell: c => formatCount(c.points),
    } satisfies Column<Customer>] : []),
    {
      id: 'actions',
      width: compact ? 68 : 106,
      hideable: false,
      header: 'Aksi',
      align: 'right',
      cell: (c) => (
        <div className={'flex items-center justify-end gap-1' + (compact ? ' flex-col' : '')} onClick={(e) => e.stopPropagation()}>
          <IconButton label={`Ubah ${c.name}`} onClick={() => onEdit(c)}><Edit2 className="w-4 h-4" /></IconButton>
          {onDelete && <IconButton tone="danger" label={`Hapus ${c.name}`} onClick={() => onDelete(c)}><Trash2 className="w-4 h-4" /></IconButton>}
        </div>
      ),
    },
  ]

  return (
    <div ref={container} className="customer-table" data-layout={layout}>
      <span role="status" className="sr-only">{total !== undefined && formatCount(total) + ' pelanggan'}</span>
      <DataTable
        rowHeight={66}
        caption="Daftar pelanggan"
        title="Daftar pelanggan"
        titleCount={total}
        titleActions={<Button variant="ghost" size="sm" onClick={onManageSegments}>Kelola segmen</Button>}
        columns={columns.filter(c => compact ? c.id === 'customer' || c.id === 'actions' : !medium || c.id !== 'contact')}
        rows={rows}
        rowKey={(c) => c.id}
        loading={loading}
        error={error}
        onRetry={onRetry}
        onRowClick={onOpen}
        selectedKey={selectedId}
        columnPrefsKey={compact ? undefined : 'bo.customers.columns'}
        empty={<EmptyState icon={<Users />} title={query ? `Tidak ada yang cocok dengan '${query}'` : filtered ? 'Tidak ada pelanggan yang cocok' : 'Belum ada pelanggan'} subtitle={filtered ? 'Ubah atau atur ulang filter.' : undefined} />}
        footer={footer}
      />
    </div>
  )
}
