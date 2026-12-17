import type { Outlet, SalesStaff } from '@mandalika/api'
import { Pencil } from 'lucide-react'
import { Avatar } from '../../ui/Avatar'
import { Badge } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import type { Column } from '../../ui/DataTable'

interface SalesStaffColumnOptions {
  outlets: readonly Outlet[]
  onEdit: (s: SalesStaff) => void
  disabled: boolean
}

export function salesStaffColumns({ outlets, onEdit, disabled }: SalesStaffColumnOptions): Column<SalesStaff>[] {
  const names = new Map(outlets.map(o => [o.id, o.name]))
  return [
    { id: 'nama', header: 'Nama sales', cell: s => (
      <div className="flex items-center gap-3">
        <Avatar user={{ displayName: s.name }} className="size-9 bg-paper-1 text-xs text-brand" />
        <span className="font-semibold">{s.name}</span>
      </div>
    ) },
    { id: 'outlet', header: 'Outlet penugasan', cell: s => (
      <>
        {s.outletIds.map(id => names.get(id) ?? 'Outlet tidak tersedia').join(', ') || '—'}
        {s.hiddenOutletCount > 0 && <span className="block text-xs text-ink-500">+{s.hiddenOutletCount} outlet lain</span>}
      </>
    ) },
    { id: 'akun', header: 'Akun tertaut', cell: s => s.user?.displayName ?? <span className="text-ink-500">Belum ditautkan</span> },
    { id: 'status', header: 'Status', cell: s => s.active ? <Badge tone="success" dot>Aktif</Badge> : <Badge tone="neutral" dot>Nonaktif</Badge> },
    { id: 'aksi', header: 'Aksi', align: 'right', hideable: false, cell: s => (
      <Button variant="ghost" disabled={disabled} aria-label={`${s.canEditDetails ? 'Ubah' : 'Atur outlet'} ${s.name}`} onClick={() => onEdit(s)} icon={<Pencil size={15} aria-hidden />}>
        {s.canEditDetails ? 'Ubah' : 'Atur outlet'}
      </Button>
    ) },
  ]
}
