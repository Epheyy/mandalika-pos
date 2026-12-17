import { Tabs } from '../../ui/Tabs'
import { useRouteTab } from '../../lib/router/useRouteTab'
import DaftarTab from './DaftarTab'
import StokMasukTab from './StokMasukTab'
import PenyesuaianTab from './PenyesuaianTab'
import TransferTab from './TransferTab'
import { IngredientOverviewMatrix } from './IngredientOverviewMatrix'

type Inner = 'overview' | 'daftar' | 'stok-masuk' | 'penyesuaian' | 'transfer'

const INNER_TABS: { id: Inner; label: string }[] = [
  { id: 'overview', label: 'Ikhtisar' },
  { id: 'daftar', label: 'Daftar' },
  { id: 'stok-masuk', label: 'Stok Masuk' },
  { id: 'penyesuaian', label: 'Penyesuaian' },
  { id: 'transfer', label: 'Transfer' },
]

// #/inventori/bahan/<slug>; a bare #/inventori/bahan is Ikhtisar.
const BASE = ['inventori', 'bahan'] as const
const PATH_TABS: ReadonlyArray<{ key: Inner; slug: string }> = INNER_TABS.map((t) => ({
  key: t.id,
  slug: t.id === 'overview' ? 'ikhtisar' : t.id,
}))

export default function Ingredients() {
  const [routed, setInner] = useRouteTab<Inner>(BASE, PATH_TABS)
  const inner = routed ?? 'overview'

  return (
    <div className="space-y-5">
      <Tabs className="inventory-sub" variant="sub" label="Tampilan bahan" scope="bahan" tabs={INNER_TABS} value={inner} onChange={setInner} />
      {inner === 'overview' && <IngredientOverviewMatrix />}
      {inner === 'daftar' && <DaftarTab />}
      {inner === 'stok-masuk' && <StokMasukTab />}
      {inner === 'penyesuaian' && <PenyesuaianTab />}
      {inner === 'transfer' && <TransferTab />}
    </div>
  )
}
