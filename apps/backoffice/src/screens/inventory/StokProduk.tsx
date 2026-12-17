import { useState } from 'react'
import { useRoute } from '../../lib/router/useRoute'
import { useRouteTab } from '../../lib/router/useRouteTab'
import { locationFromPath } from './overviewRoute'
import { Tabs } from '../../ui/Tabs'
import { DaftarStok } from './DaftarStokList'
import { MovementSummary } from './MovementSummary'
import { OverviewMatrix } from './OverviewMatrix'
import { StockCard } from './StockCard'

type SubTab = 'overview' | 'pergerakan' | 'kartu' | 'daftar'

const SUB_TABS: ReadonlyArray<{ id: SubTab; label: string }> = [
  { id: 'overview', label: 'Ikhtisar' },
  { id: 'pergerakan', label: 'Pergerakan' },
  { id: 'kartu', label: 'Kartu Stok' },
  { id: 'daftar', label: 'Daftar Stok' },
]

// #/inventori/stok/<slug>; a bare #/inventori/stok is Ikhtisar.
const BASE = ['inventori', 'stok'] as const
const PATH_TABS: ReadonlyArray<{ key: SubTab; slug: string }> = [
  { key: 'overview', slug: 'ikhtisar' },
  { key: 'pergerakan', slug: 'pergerakan' },
  { key: 'kartu', slug: 'kartu-stok' },
  { key: 'daftar', slug: 'daftar-stok' },
]

export default function StokProduk() {
  const [routed, setSubTab] = useRouteTab<SubTab>(BASE, PATH_TABS)
  const subTab = routed ?? 'overview'
  // One location's stock is a record page: no sub-tab row above it.
  const inLocation = locationFromPath(useRoute().path, BASE) !== null
  // Kartu Stok portals its Unduh CSV into the sub-tab row (the filter row stays for filters).
  const [exportSlot, setExportSlot] = useState<HTMLDivElement | null>(null)
  return (
    <div className="inventory-stock space-y-5">
      {!inLocation && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Tabs className="inventory-sub" variant="sub" label="Tampilan Stok Produk" value={subTab} onChange={setSubTab} tabs={SUB_TABS} />
          {subTab === 'kartu' && <div ref={setExportSlot} />}
        </div>
      )}

      {subTab === 'overview' && <OverviewMatrix />}

      {subTab === 'pergerakan' && <MovementSummary />}

      {subTab === 'kartu' && <StockCard exportSlot={exportSlot} />}

      {subTab === 'daftar' && <DaftarStok />}
    </div>
  )
}
