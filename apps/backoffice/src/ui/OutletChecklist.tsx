import { useState } from 'react'
import type { Outlet } from '@mandalika/api'
import { ListSearch } from './Field'

interface OutletChecklistProps {
  label: string
  outlets: readonly Outlet[]
  selected: readonly string[]
  onToggle: (id: string) => void
}

export function OutletChecklist({ label, outlets, selected, onToggle }: OutletChecklistProps) {
  const [search, setSearch] = useState('')
  const term = search.trim().toLocaleLowerCase('id')
  const results = outlets.filter(o => o.name.toLocaleLowerCase('id').includes(term))
  return (
    <div role="group" aria-label={label} className="overflow-hidden rounded-md">
      <div className="bo-outlet-search">
        <ListSearch label="Cari outlet" value={search} onChange={setSearch} />
      </div>
      <div className="max-h-56 divide-y divide-paper-2 overflow-y-auto rounded-b-md border-x border-b border-paper-2">
        {results.map(o => (
          <label key={o.id} className="flex min-h-11 cursor-pointer items-center gap-3 px-4 py-2 text-sm text-ink-900 hover:bg-paper-1 has-checked:bg-paper-0 has-checked:font-medium">
            <input type="checkbox" className="size-4.5 shrink-0 accent-brand" checked={selected.includes(o.id)} onChange={() => onToggle(o.id)} />
            <span className="wrap-anywhere">{o.name}</span>
          </label>
        ))}
        {!results.length && <p className="p-4 text-sm text-ink-500">{term ? 'Outlet tidak ditemukan.' : 'Belum ada outlet.'}</p>}
      </div>
      <span role="status" className="sr-only">{results.length} outlet tersedia</span>
    </div>
  )
}
