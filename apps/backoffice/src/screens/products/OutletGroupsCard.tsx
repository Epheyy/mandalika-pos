import { useMemo, useState } from 'react'
import type { BundleOutletGroup } from '@mandalika/api'
import { Badge } from '../../ui/Badge'
import { Card } from '../../ui/Card'
import type { GroupColumn } from './bundleGroupsForm'
import { filterOutletRows } from './outletGroupsList'

type OutletGroupsListProps = {
  outlets: BundleOutletGroup[]
  groups: GroupColumn[]
  /** The form's current outletId to groupId. */
  outletGroups: Record<string, string>
  /** The saved assignments; a row that differs is marked as changed. */
  savedOutletGroups: Record<string, string>
  outletCounts: Record<string, number>
  readOnly: boolean
  onMove: (outletId: string, groupId: string) => void
}

/** Outlet per price group: search, filter by group, and move an outlet with its select (saved with the prices). */
export function OutletGroupsList({ outlets, groups, outletGroups, savedOutletGroups, outletCounts, readOnly, onMove }: OutletGroupsListProps) {
  const [q, setQ] = useState('')
  const [filter, setFilter] = useState<string | null>(null)
  const rows = useMemo(() => filterOutletRows(outlets, outletGroups, q, filter), [outlets, outletGroups, q, filter])
  const filterBtn = (id: string | null, text: string) => (
    <button
      key={id ?? 'all'}
      type="button"
      aria-pressed={filter === id}
      onClick={() => setFilter(id)}
      className={`rounded-md px-2 py-0.5 text-xs font-bold ${filter === id ? 'bg-ink-900 text-white' : 'bg-paper-1 text-ink-700'}`}
    >
      {text}
    </button>
  )
  return (
    <Card className="p-4">
      <h2 className="text-sm font-bold text-ink-900">Outlet per kelompok</h2>
      <p className="text-xs text-ink-500 mt-0.5">Tablet outlet yang dipindah memakai harga barunya setelah sinkron berikutnya.</p>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <input
          type="search"
          aria-label="Cari outlet"
          placeholder="Cari outlet atau kode"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          className="placeholder-ink-500 w-64 max-w-full rounded-xl border border-paper-2 px-3 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-brand-strong"
        />
        <div role="group" aria-label="Filter kelompok" className="flex flex-wrap items-center gap-1.5">
          {filterBtn(null, `Semua ${outlets.length}`)}
          {groups.map((g) => filterBtn(g.id, `${g.name} ${outletCounts[g.id] ?? 0}`))}
        </div>
      </div>
      <div className="mt-3 overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs uppercase tracking-wide text-ink-500">
              <th scope="col" className="py-2 pr-3 font-bold">Outlet</th>
              <th scope="col" className="py-2 pr-3 font-bold">Kode</th>
              <th scope="col" className="py-2 font-bold">Kelompok harga</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((o) => {
              const changed = outletGroups[o.outletId] !== savedOutletGroups[o.outletId]
              return (
                <tr key={o.outletId} className="border-t border-paper-2" data-changed={changed || undefined}>
                  <th scope="row" className={`py-2 pr-3 text-left font-bold text-ink-900 ${changed ? 'pl-2 shadow-[inset_3px_0_0_var(--color-brand-strong)]' : ''}`}>
                    {o.name}
                    {!o.isActive && <Badge tone="neutral" className="ml-2">Nonaktif</Badge>}
                  </th>
                  <td className="py-2 pr-3 text-xs text-ink-500">{o.code}</td>
                  <td className="py-2">
                    <select
                      aria-label={`Kelompok ${o.name}`}
                      disabled={readOnly}
                      value={outletGroups[o.outletId] ?? o.groupId}
                      onChange={(e) => onMove(o.outletId, e.target.value)}
                      className="rounded-lg border border-paper-2 px-2 py-1 text-sm disabled:opacity-60"
                    >
                      {groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
                    </select>
                  </td>
                </tr>
              )
            })}
            {rows.length === 0 && (
              <tr><td colSpan={3} className="py-4 text-center text-xs text-ink-500">Tidak ada outlet yang cocok.</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </Card>
  )
}
