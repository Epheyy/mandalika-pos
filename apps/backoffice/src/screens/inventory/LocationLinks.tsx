import { useState } from 'react'
import type { InventoryOverviewLocation } from '@mandalika/api'
import { Store, Warehouse } from 'lucide-react'

interface Props {
  locations: readonly InventoryOverviewLocation[]
  onOpen: (location: InventoryOverviewLocation) => void
}

/** Keep drill-in available even when the table headers move into phone rows. */
export function LocationLinks({ locations, onOpen }: Props) {
  const [expanded, setExpanded] = useState(() =>
    locations.length <= 6 && typeof window !== 'undefined' && window.matchMedia('(min-width: 768px)').matches,
  )
  if (!locations.length) return null
  const links = (
    <div className="inventory-links flex flex-wrap items-center gap-2" role="group" aria-label="Buka lokasi">
      {locations.map(loc => {
        const Icon = loc.kind === 'warehouse' ? Warehouse : Store
        return (
          <button type="button" key={loc.id} onClick={() => onOpen(loc)}
            className="inline-flex items-center gap-2 rounded-md border border-paper-2 bg-white px-3 text-sm text-brand-strong hover:bg-paper-1"
            title={`Lihat stok ${loc.name}`}>
            <Icon size={16} aria-hidden="true" className="shrink-0" />
            {loc.name}
          </button>
        )
      })}
    </div>
  )
  return (
    <details className="inventory-locations" open={expanded} onToggle={e => setExpanded(e.currentTarget.open)}>
      <summary>Buka lokasi ({locations.length})</summary>
      {links}
    </details>
  )
}
