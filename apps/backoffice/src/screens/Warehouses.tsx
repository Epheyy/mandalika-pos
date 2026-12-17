import { opnameIngredientsOffered } from '../lib/navAccess'
import { useEffect, useState } from 'react'
import { api } from '../api'
import { useAuth } from '../auth'
import './inventory/inventory.css'
import { Select } from '../ui/Field'
import { PageHeader } from '../ui/PageHeader'
import { Tabs } from '../ui/Tabs'
import { useScreenTabs } from '../lib/router/useScreenTabs'
import { Transfers } from './transfers/Transfers'
import { transferViewFromPath } from './transfers/transferRoute'
import { stockIoViewFromPath } from './stockio/stockIoRoute'
import { locationFromPath } from './inventory/overviewRoute'
import { useRoute } from '../lib/router/useRoute'
import Ingredients from './ingredients/Ingredients'
import StokProduk from './inventory/StokProduk'
import { StockIoSection } from './stockio/StockIoSection'
import { GoodsReceiptsList } from './inventory/GoodsReceiptsList'
import OpnameSection from './inventory/OpnameSection'

type InventoriTab = 'stok' | 'transfer' | 'stokMasukKeluar' | 'barangMasuk' | 'bahan' | 'opname'

export default function Inventori() {
  const { user } = useAuth()
  const isAdmin = user?.role === 'admin'
  const perms: string[] = user?.permissions ?? []

  const canInventory = isAdmin || perms.includes('manage_inventory')
  const canOpname = isAdmin || perms.includes('manage_stock_count')

  // A record page (a transfer, a stock document, one location's stock) has its own title and Kembali: no Inventori frame above it.
  const route = useRoute()
  const isDrillIn =
    transferViewFromPath(route.path).kind !== 'list' ||
    stockIoViewFromPath(route.path, new URLSearchParams(route.query)).kind !== 'list' ||
    locationFromPath(route.path, ['inventori', 'stok']) !== null ||
    locationFromPath(route.path, ['inventori', 'bahan'], 1) !== null

  const [recipesEnabled, setRecipesEnabled] = useState(false)

  useEffect(() => {
    api
      .getAppSettings()
      .then((settings) => {
        setRecipesEnabled(settings.recipesEnabled === true)
      })
      .catch(() => {
        // silently ignore — flag stays false
      })
  }, [])

  // The tab lives in the path (#/inventori/transfer). Bahan waits for recipesEnabled: until it loads, a URL naming
  // Bahan shows the first tab, then lands on Bahan (the tab set is re-resolved, nothing is rewritten).
  const { tabs: routeTabs, tab: activeTab, setTab } = useScreenTabs<InventoriTab>('warehouses', user, recipesEnabled ? [] : ['bahan'])
  const tabs = routeTabs.map((t) => ({ id: t.key, label: t.label }))

  const body = 'inventory-body'

  if (tabs.length === 0) {
    return (
      <div className="p-6 text-sm text-gray-400">
        Tidak ada tab yang dapat diakses.
      </div>
    )
  }

  return (
    <div className="bo-worklist inventory-page space-y-5 p-4" data-inventory={activeTab}>
      {!isDrillIn && (
        <PageHeader
          className="inventory-header"
          title="Inventori"
          tabs={tabs.length > 1 && <>
            <Tabs className="inventory-primary" variant="underline" label="Bagian Inventori" value={activeTab ?? 'stok'} onChange={setTab} tabs={tabs} />
            <div className="inventory-picker">
              <Select label="Bagian Inventori" value={activeTab ?? 'stok'} onChange={e => setTab(e.target.value as InventoriTab)}>
                {tabs.map(t => <option key={t.id} value={t.id}>{t.label}</option>)}
              </Select>
            </div>
          </>}
        />
      )}
      {activeTab === 'stok' && canInventory && <StokProduk />}
      {activeTab === 'transfer' && canInventory && (
        <div className={body}>
          <Transfers />
        </div>
      )}
      {activeTab === 'stokMasukKeluar' && canInventory && <StockIoSection />}
      {activeTab === 'barangMasuk' && canInventory && (
        <div className={body}>
          <GoodsReceiptsList />
        </div>
      )}
      {activeTab === 'bahan' && canInventory && recipesEnabled && (
        <div className={body}>
          <Ingredients />
        </div>
      )}
      {activeTab === 'opname' && canOpname && <OpnameSection recipesEnabled={opnameIngredientsOffered(recipesEnabled, canInventory)} />}
    </div>
  )
}
