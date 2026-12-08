import { useState } from 'react'
import type { Outlet, Warehouse } from '@mandalika/api'
import {
  Store,
  Warehouse as WarehouseIcon,
  Plus,
  Edit2,
  Trash2,
} from 'lucide-react'
import { api } from '../../api'
import { useOutlet } from '../../outlet'
import { useAuth } from '../../auth'
import { canEditOutlet } from '../../lib/navAccess'
import { usePolledQuery } from '../../hooks/usePolledQuery'
import { Button } from '../../ui/Button'
import { ConfirmDialog } from '../../ui/ConfirmDialog'
import { Modal } from '../../ui/Modal'
import { Switch } from '../../ui/Switch'
import { Badge } from '../../ui/Badge'
import { Card } from '../../ui/Card'
import { IconButton } from '../../ui/IconButton'
import { EmptyState } from '../../ui/EmptyState'
import { OutletFormModal } from '../inventory/OutletFormModal'
import { outletToggleBody } from '../inventory/outletBody'
import { WarehouseFormModal } from '../inventory/WarehouseFormModal'

/** Outlet and warehouse changes are written as soon as they are confirmed (no Simpan), so the card says so beside its controls. */
function SavedNow() {
  return (
    <p className="mt-3 border-t border-paper-2 pt-3 text-xs text-ink-700">Disimpan langsung</p>
  )
}

export function LocationsSection() {
  const { refreshOutlets } = useOutlet()
  const { user } = useAuth()
  const ouq = usePolledQuery<Outlet[]>(() => api.listOutlets(), [])
  const wq = usePolledQuery<Warehouse[]>(() => api.listWarehouses(), [])
  const outlets = ouq.data ?? []
  const warehouses = wq.data ?? []

  // Warehouse CRUD state
  const [warehouseFormOpen, setWarehouseFormOpen] = useState(false)
  const [editingWarehouse, setEditingWarehouse] = useState<Warehouse | null>(null)
  const [delId, setDelId] = useState<string | null>(null)
  const [delErr, setDelErr] = useState<string | null>(null)
  const [deleting, setDeleting] = useState(false)

  // Outlet CRUD state
  const [outletFormOpen, setOutletFormOpen] = useState(false)
  const [editingOutlet, setEditingOutlet] = useState<Outlet | null>(null)
  const [toggleErr, setToggleErr] = useState<string | null>(null)
  const [deactivating, setDeactivating] = useState<Outlet | null>(null)

  const openAddWarehouse = () => {
    setEditingWarehouse(null)
    setWarehouseFormOpen(true)
  }

  const openEditWarehouse = (w: Warehouse) => {
    setEditingWarehouse(w)
    setWarehouseFormOpen(true)
  }

  const confirmDelete = (w: Warehouse) => {
    setDelErr(null)
    setDelId(w.id)
  }

  const del = async () => {
    if (!delId || deleting) return
    setDeleting(true)
    setDelErr(null)
    try {
      await api.deleteWarehouse(delId)
      setDelId(null)
      await wq.refetch()
    } catch (e: unknown) {
      setDelErr(e instanceof Error ? e.message : 'Gagal menghapus gudang.')
    } finally {
      setDeleting(false)
    }
  }

  const openAddOutlet = () => {
    setEditingOutlet(null)
    setOutletFormOpen(true)
  }

  const openEditOutlet = (o: Outlet) => {
    setEditingOutlet(o)
    setOutletFormOpen(true)
  }

  const toggleOutlet = async (o: Outlet) => {
    try {
      setToggleErr(null)
      await api.updateOutlet(o.id, outletToggleBody(o))
      await ouq.refetch()
      refreshOutlets()
    } catch (e: unknown) {
      setToggleErr(e instanceof Error ? e.message : 'Gagal mengubah status outlet.')
    }
  }

  const onOutletDone = async () => {
    await ouq.refetch()
    refreshOutlets()
  }

  return (
    <>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* ── OUTLET SECTION ── */}
        <Card className="p-5">
          <div className="flex items-center justify-between gap-3 mb-3">
            <h3 className="font-black text-ink-900">Outlet{ouq.data ? ` (${outlets.length})` : ''}</h3>
            <Button
              size="sm"
              variant="secondary"
              icon={<Plus className="w-3.5 h-3.5" />}
              onClick={openAddOutlet}
            >
              Tambah outlet
            </Button>
          </div>

          {toggleErr && <p className="mb-2 text-sm text-danger">{toggleErr}</p>}

          {!ouq.loading && outlets.length === 0 && (
            <EmptyState icon={<Store />} title="Belum ada outlet" />
          )}

          <div className="space-y-2">
            {outlets.map((o) => (
              <div
                key={o.id}
                className={`flex items-center gap-3 rounded-xl border border-paper-2 px-4 py-3.5 transition-colors ${
                  o.isActive ? '' : 'opacity-60'
                }`}
              >
                <div className="w-10 h-10 rounded-xl bg-paper-1 grid place-items-center flex-shrink-0">
                  <Store className="w-5 h-5 text-brand-strong" />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-bold text-ink-900 text-[15px]">{o.name}</span>
                    {o.setupPending && <Badge tone="neutral">Dari ERP · belum diatur</Badge>}
                  </div>
                  {o.code && (
                    <span className="text-xs text-ink-700 font-mono">{o.code}</span>
                  )}
                </div>

                <div className="flex items-center gap-1">
                  <span className="text-xs font-bold text-ink-700">{o.isActive ? 'Aktif' : 'Nonaktif'}</span>
                  {canEditOutlet(user, o.id) && (
                    <>
                      <IconButton onClick={() => openEditOutlet(o)} label={`Edit outlet ${o.name}`}>
                        <Edit2 className="w-3.5 h-3.5" />
                      </IconButton>
                      <Switch
                        label={`Status outlet ${o.name}`}
                        checked={o.isActive}
                        size="sm"
                        onChange={() => (o.isActive ? setDeactivating(o) : void toggleOutlet(o))}
                      />
                    </>
                  )}
                </div>
              </div>
            ))}
          </div>
          <SavedNow />
        </Card>

        {/* ── GUDANG SECTION ── */}
        <Card className="p-5">
          <div className="flex items-center justify-between gap-3 mb-3">
            <h3 className="font-black text-ink-900">Gudang{wq.data ? ` (${warehouses.length})` : ''}</h3>
            <Button
              size="sm"
              variant="secondary"
              icon={<Plus className="w-3.5 h-3.5" />}
              onClick={openAddWarehouse}
            >
              Tambah gudang
            </Button>
          </div>

          {!wq.loading && warehouses.length === 0 && (
            <EmptyState icon={<WarehouseIcon />} title="Belum ada gudang" />
          )}

          <div className="space-y-2">
            {warehouses.map((w) => (
              <div
                key={w.id}
                className={`flex items-center gap-3 rounded-xl border border-paper-2 px-4 py-3.5 transition-colors ${
                  w.isActive ? '' : 'opacity-60'
                }`}
              >
                <div className="w-10 h-10 rounded-xl bg-paper-1 grid place-items-center flex-shrink-0">
                  <WarehouseIcon className="w-5 h-5 text-brand-strong" />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-bold text-ink-900 text-[15px]">{w.name}</span>
                    {!w.isActive && <Badge tone="neutral">Nonaktif</Badge>}
                  </div>
                  {w.code && (
                    <span className="text-xs text-ink-700 font-mono">{w.code}</span>
                  )}
                </div>

                <div className="flex items-center gap-1">
                  <IconButton
                    onClick={() => openEditWarehouse(w)}
                    label={`Edit gudang ${w.name}`}
                  >
                    <Edit2 className="w-3.5 h-3.5" />
                  </IconButton>
                  <IconButton
                    tone="danger"
                    onClick={() => confirmDelete(w)}
                    label={`Hapus gudang ${w.name}`}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </IconButton>
                </div>
              </div>
            ))}
          </div>
          <SavedNow />
        </Card>
      </div>

      {outletFormOpen && (
        <OutletFormModal
          key={editingOutlet?.id ?? 'new'}
          editing={editingOutlet}
          onClose={() => setOutletFormOpen(false)}
          onDone={onOutletDone}
        />
      )}

      {warehouseFormOpen && (
        <WarehouseFormModal
          key={editingWarehouse?.id ?? 'new'}
          editing={editingWarehouse}
          onClose={() => setWarehouseFormOpen(false)}
          onDone={() => wq.refetch()}
        />
      )}

      {/* Delete warehouse confirmation: a refusal (409) stays inside the dialog */}
      <ConfirmDialog
        open={!!delId}
        title={`Hapus gudang ${warehouses.find((w) => w.id === delId)?.name ?? ''}?`}
        consequence="Data tidak dapat dikembalikan."
        confirmLabel="Hapus gudang"
        tone="danger"
        busy={deleting}
        error={delErr}
        onConfirm={() => void del()}
        onCancel={() => {
          setDelId(null)
          setDelErr(null)
        }}
      />

      <Modal
        open={deactivating !== null}
        onClose={() => setDeactivating(null)}
        title={`Nonaktifkan outlet ${deactivating?.name ?? ''}?`}
        size="sm"
        footer={
          <div className="flex gap-2 w-full">
            <Button variant="secondary" className="flex-1" onClick={() => setDeactivating(null)}>Batal</Button>
            <Button
              variant="danger"
              className="flex-1"
              onClick={() => {
                const o = deactivating
                setDeactivating(null)
                if (o) void toggleOutlet(o)
              }}
            >
              Ya, nonaktifkan
            </Button>
          </div>
        }
      >
        <p className="text-sm">Outlet tidak lagi muncul di pilihan outlet kasir dan daftar lokasi stok. Data lama tetap tersimpan dan outlet bisa diaktifkan lagi. Berlaku langsung, tanpa tombol Simpan.</p>
      </Modal>
    </>
  )
}
