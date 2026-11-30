import { Badge } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { Card } from '../../ui/Card'
import type { GroupColumn } from './bundleGroupsForm'
import { deleteBlockReason } from './outletGroupsList'

type PriceGroupsCardProps = {
  groups: GroupColumn[]
  /** Outlets per group id, from the form's current assignments. */
  outletCounts: Record<string, number>
  readOnly: boolean
  onAdd: () => void
  onRename: (group: GroupColumn) => void
  onDelete: (group: GroupColumn) => void
}

const LINK =
  'text-xs font-bold text-ink-700 underline hover:text-ink-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-strong disabled:cursor-not-allowed disabled:no-underline disabled:text-ink-500'

/** Produk › Bundle: one chip per price group; admins add, rename and delete groups. */
export function PriceGroupsCard({ groups, outletCounts, readOnly, onAdd, onRename, onDelete }: PriceGroupsCardProps) {
  return (
    <Card className="p-4">
      <h3 className="text-sm font-bold text-ink-900">Kelompok harga</h3>
      <p className="text-xs text-ink-500 mt-0.5">Outlet dalam satu kelompok memakai daftar harga bundle yang sama.</p>
      <div className="mt-3 flex flex-wrap items-start gap-2">
        {groups.map((g) => {
          const count = outletCounts[g.id] ?? 0
          const reason = deleteBlockReason(g, count)
          return (
            <div key={g.id} className="rounded-xl border border-paper-2 px-3 py-2">
              <div className="flex flex-wrap items-center gap-2">
                <b className="text-sm text-ink-900">{g.name}</b>
                {g.isDefault && <Badge tone="gold">Default</Badge>}
                <span className="text-xs text-ink-500">{count} outlet</span>
                {!readOnly && (
                  <>
                    <button type="button" className={LINK} onClick={() => onRename(g)}>Ubah nama</button>
                    <button type="button" className={LINK} disabled={reason !== null} title={reason ?? undefined} onClick={() => onDelete(g)}>Hapus</button>
                  </>
                )}
              </div>
              {!readOnly && reason && <p className="mt-1 text-[11px] text-ink-500">{reason}</p>}
            </div>
          )
        })}
        {!readOnly && <Button variant="secondary" size="sm" onClick={onAdd}>+ Tambah kelompok</Button>}
      </div>
    </Card>
  )
}
