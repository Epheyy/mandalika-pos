import { useRef, useState, type ReactNode } from 'react'
import type { Outlet, Warehouse } from '@mandalika/api'
import { Edit2, Plus, Trash2 } from 'lucide-react'
import { api } from '../../api'
import { useAuth } from '../../auth'
import { useOutlet } from '../../outlet'
import { canEditOutlet } from '../../lib/navAccess'
import { OUTLET_TIMEZONES } from '../../lib/businessDay'
import { usePolledQuery, type PolledQuery } from '../../hooks/usePolledQuery'
import { Badge } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { ConfirmDialog } from '../../ui/ConfirmDialog'
import { DataTable, type Column } from '../../ui/DataTable'
import { IconButton } from '../../ui/IconButton'
import { ListSearch } from '../../ui/Field'
import { Pagination } from '../../ui/Pagination'
import { Switch } from '../../ui/Switch'
import { useToast } from '../../ui/Toast'
import { OutletFormModal } from '../inventory/OutletFormModal'
import { WarehouseFormModal } from '../inventory/WarehouseFormModal'
import { outletToggleBody } from '../inventory/outletBody'
import './locations.css'

interface ListProps<T extends Warehouse> {
  title: 'Outlet' | 'Gudang'
  query: PolledQuery<T[]>
  manage: boolean
  edit: (row: T | null) => void
  actions: (row: T) => ReactNode
  toggle?: (row: T) => ReactNode
  selected?: string
}

function LocationsTable<T extends Warehouse>({ title, query, manage, edit, actions, toggle, selected }: ListProps<T>) {
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)
  const [size, setSize] = useState(25)
  const term = search.trim().toLowerCase()
  const noun = title.toLowerCase()
  const rows = (query.data ?? []).filter(row =>
    [row.name, row.code, row.address].some(value => value?.toLowerCase().includes(term)))
  const pages = Math.ceil(rows.length / size)
  const current = Math.min(page, Math.max(1, pages))
  const columns: Column<T>[] = [
    { id: 'name', header: 'Nama ' + noun, width: '34%', cell: row => {
      const zone = 'timezone' in row && OUTLET_TIMEZONES.find(z => z.value === row.timezone)?.label
      return <>
        <div className="flex flex-wrap items-center gap-2">
          <strong>{row.name}</strong>
          {'setupPending' in row && row.setupPending === true && <Badge tone="warning">Dari ERP · belum diatur</Badge>}
        </div>
        <span className="text-ink-700 text-[13px]">{[row.code, zone].filter(Boolean).join(' · ')}</span>
      </>
    } },
    { id: 'address', header: 'Alamat', cell: row => row.address || '—' },
    { id: 'status', header: 'Status', width: 164, cell: row =>
      <div className="flex items-center justify-between gap-2">
        <Badge tone={row.isActive ? 'success' : 'neutral'}>{row.isActive ? 'Aktif' : 'Nonaktif'}</Badge>
        {toggle?.(row)}
      </div> },
  ]
  if (manage) columns.push({ id: 'action', header: 'Tindakan', width: 132, align: 'right', cell: row =>
    <div className="flex justify-end gap-1">{actions(row)}</div> })

  return (
    <div className="locations-table">
      <DataTable
        caption={'Daftar ' + noun} title={title} titleCount={query.data && rows.length}
        titleDescription={manage ? 'Disimpan langsung' : 'Hanya lihat'}
        titleActions={<>
          <ListSearch label={'Cari ' + noun} placeholder="Nama, kode, alamat" value={search}
            onChange={value => { setSearch(value); setPage(1) }} />
          {manage && <Button variant="secondary" icon={<Plus size={16} />} onClick={() => edit(null)}>Tambah {noun}</Button>}
        </>}
        columns={columns} rowKey={row => row.id} selectedKey={selected}
        rows={rows.slice((current - 1) * size, current * size)}
        loading={query.loading} error={query.error && ('Gagal memuat ' + noun + '. ' + query.error)}
        onRetry={() => void query.refetch()}
        empty={<div className="p-5 text-center text-ink-700">
          {term ? <>{title} tidak ditemukan. <Button variant="ghost" onClick={() => setSearch('')}>Hapus pencarian</Button></> : 'Belum ada ' + noun}
        </div>}
        footer={rows.length > 25 && <Pagination page={current} total={rows.length} totalPages={pages} pageSize={size}
          onChange={setPage} onPageSizeChange={n => { setPage(1); setSize(n) }} />}
      />
    </div>
  )
}

// Polling must not silently replace the snapshot used for a full PUT.
function outdated<T extends Warehouse>(query: PolledQuery<T[]>, original: T | null) {
  if (!original) return false
  const current = query.data?.find(row => row.id === original.id)
  return !!query.error || !current || Object.keys({ ...original, ...current }).some(key =>
    current[key as keyof T] !== original[key as keyof T])
}

type Decision = { outlet: Outlet } | { warehouse: Warehouse }

export function LocationsSection() {
  const { refreshOutlets } = useOutlet()
  const { user } = useAuth()
  const toast = useToast()
  const outlets = usePolledQuery(() => api.listOutlets(), [])
  const warehouses = usePolledQuery(() => api.listWarehouses(), [])
  const manageOutlets = user?.role === 'admin' || !!user?.permissions?.includes('manage_outlets')
  const manageWarehouses = user?.role === 'admin' || !!user?.permissions?.includes('manage_inventory')
  const editable = (row: Outlet) => manageOutlets && canEditOutlet(user, row.id)
  // undefined closes the editor, null opens an empty form.
  const [outlet, setOutlet] = useState<Outlet | null>()
  const [warehouse, setWarehouse] = useState<Warehouse | null>()
  const [decision, setDecision] = useState<Decision | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const pending = useRef(false)
  const target = decision && 'outlet' in decision ? decision.outlet : null
  const removal = decision && 'warehouse' in decision ? decision.warehouse : null
  const changed = target
    ? !editable(target) || outdated(outlets, target)
    : removal && (!manageWarehouses || outdated(warehouses, removal))
  const refresh = () => { void outlets.refetch(); refreshOutlets() }
  const close = () => { setDecision(null); setError(null) }
  const apply = async () => {
    if (pending.current || changed || !decision) return
    pending.current = true
    setBusy(true)
    setError(null)
    try {
      if (target) {
        await api.updateOutlet(target.id, outletToggleBody(target))
        refresh()
        toast({ message: target.name + (target.isActive ? ' dinonaktifkan.' : ' diaktifkan.') })
      } else if (removal) {
        await api.deleteWarehouse(removal.id)
        void warehouses.refetch()
        toast({ message: removal.name + ' dihapus.' })
      }
      close()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Perubahan gagal disimpan.')
    } finally {
      setBusy(false)
      pending.current = false
    }
  }
  return (
    <div className="locations-section space-y-5">
      <LocationsTable title="Outlet" query={outlets} manage={manageOutlets} edit={setOutlet} selected={outlet?.id ?? target?.id}
        toggle={row => editable(row) && <Switch label={'Status outlet ' + row.name} checked={row.isActive}
          disabled={!!outlets.error} onChange={() => setDecision({ outlet: row })} />}
        actions={row => editable(row) && <IconButton label={'Edit outlet ' + row.name} onClick={() => setOutlet(row)}><Edit2 size={16} /></IconButton>}
      />
      <LocationsTable title="Gudang" query={warehouses} manage={manageWarehouses} edit={setWarehouse} selected={warehouse?.id ?? removal?.id}
        actions={row => <>
          <IconButton label={'Edit gudang ' + row.name} onClick={() => setWarehouse(row)}><Edit2 size={16} /></IconButton>
          <IconButton tone="danger" label={'Hapus gudang ' + row.name} disabled={!!warehouses.error}
            onClick={() => setDecision({ warehouse: row })}><Trash2 size={16} /></IconButton>
        </>}
      />
      {outlet !== undefined && manageOutlets && (!outlet || editable(outlet)) && (
        <OutletFormModal editing={outlet} stale={outdated(outlets, outlet)} onClose={() => setOutlet(undefined)} onDone={refresh} />
      )}
      {warehouse !== undefined && manageWarehouses && (
        <WarehouseFormModal editing={warehouse} stale={outdated(warehouses, warehouse)} onClose={() => setWarehouse(undefined)} onDone={() => void warehouses.refetch()} />
      )}
      <ConfirmDialog open={!!decision} busy={busy} initialFocus="cancel"
        title={target ? (target.isActive ? 'Nonaktifkan outlet ' : 'Aktifkan outlet ') + target.name + '?' : 'Hapus “' + removal?.name + '”?'}
        consequence={target ? target.isActive
          ? 'Outlet langsung hilang dari pilihan kasir dan lokasi stok. Riwayat tetap tersimpan dan outlet bisa diaktifkan lagi.'
          : (target.setupPending ? 'Periksa zona waktu, staf dan struk sebelum mengaktifkan outlet dari ERP. ' : '') + 'Outlet akan muncul di pilihan kasir dan lokasi stok.'
          : 'Data gudang tidak dapat dikembalikan.'}
        confirmLabel={changed ? 'Kembali ke daftar' : target ? target.isActive ? 'Ya, nonaktifkan' : 'Aktifkan outlet' : 'Hapus gudang'}
        tone={target && !target.isActive ? 'default' : 'danger'}
        error={changed ? 'Data lokasi berubah atau tidak tersedia. Periksa daftar terbaru.' : error}
        onConfirm={changed ? close : apply} onCancel={close}
      />
    </div>
  )
}
