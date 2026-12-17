import { useState } from 'react'
import type { LastCountedRow, StockHealthResponse, WarehouseStockRow } from '@mandalika/api'
import { ArrowLeft, Package, PackagePlus, Printer } from 'lucide-react'
import { api } from '../../api'
import { usePolledQuery } from '../../hooks/usePolledQuery'
import { Button } from '../../ui/Button'
import { DataTable } from '../../ui/DataTable'
import { FilterBar } from '../../ui/FilterBar'
import { Switch } from '../../ui/Switch'
import { EmptyState } from '../../ui/EmptyState'
import { PageHeader } from '../../ui/PageHeader'
import { useToast } from '../../ui/Toast'
import { GoodsInSlideOver } from '../warehouses/GoodsInSlideOver'
import { AdjustSlideOver } from '../warehouses/AdjustSlideOver'
import { navigate } from '../../lib/router/navigate'
import { stockIoLinkFor } from '../stockio/stockIoRoute'
import { saveLevel } from './parLevel'
import { lastCountedIndex } from './lastCounted'
import { DEFAULT_TIMEZONE } from '../../lib/businessDay'
import { locationStockColumns, stockRowKey } from './locationStockColumns'
import { deadDayOptions, stockHealthIndex, visibleStockRows } from './stockHealth'
import { outletOpts } from '../stockio/outletOpts'
import { resolveOutletZone } from '../stockio/stockIoForm'
import { PrintSheet } from '../../ui/PrintSheet'
import { SheetFooter, StockSheetTable } from '../stockio/SheetTables'
import { printedAtLabel, stockSheetRows } from '../stockio/stockSheets'

interface LocationTarget {
  kind: 'outlet' | 'warehouse'
  id: string
  name: string
}

interface LocationStockViewProps {
  location: LocationTarget
  onBack: () => void
}

export function LocationStockView({ location, onBack }: LocationStockViewProps) {
  const sq = usePolledQuery<WarehouseStockRow[]>(
    () => api.getTransferLocationStock(location.kind, location.id),
    [location.kind, location.id],
  )
  const rows = sq.data ?? []

  const isOutlet = location.kind === 'outlet'

  // Outlet only: a warehouse makes no request. A failed load leaves the column showing — instead of an error page.
  const lastQ = usePolledQuery<LastCountedRow[]>(
    () => (isOutlet ? api.getLastCounted(outletOpts(location.id)) : Promise.resolve([])),
    [isOutlet, location.id],
    600000,
  )
  const zoneQ = usePolledQuery(() => (isOutlet ? api.listOutlets() : Promise.resolve([])), [isOutlet], 600000)
  const zone = resolveOutletZone(zoneQ.data, location.id, zoneQ.error !== null) ?? DEFAULT_TIMEZONE
  // One rule for the column and the printed sheet: no data yet means unknown (`—`), never `Belum pernah`.
  const lastIdx = lastQ.data === undefined ? null : lastCountedIndex(lastQ.data)
  const nowIso = new Date().toISOString()

  // `picked` stays null until the user chooses a cut-off: the read then omits deadDays and the server uses the saved
  // one. A failed load leaves — in the cells. The last known saved value keeps a non-standard one in the picker.
  const [picked, setPicked] = useState<number | null>(null)
  const healthQ = usePolledQuery<StockHealthResponse>(
    () =>
      api.getStockHealth(
        { locationType: location.kind, locationId: location.id, ...(picked === null ? {} : { deadDays: picked }) },
        isOutlet ? outletOpts(location.id) : undefined,
      ),
    [location.kind, location.id, picked],
    600000,
  )
  const [knownSaved, setKnownSaved] = useState<number | null>(null)
  const savedDeadDays = healthQ.data?.savedDeadDays
  if (savedDeadDays !== undefined && savedDeadDays !== knownSaved) setKnownSaved(savedDeadDays)
  const deadDays = picked ?? knownSaved
  const healthLoaded = healthQ.data !== undefined
  const healthIdx = stockHealthIndex(healthQ.data?.data ?? [])
  const [onlyDead, setOnlyDead] = useState(false)

  const [search, setSearch] = useState('')
  const filtered = rows.filter((r) => {
    const q = search.toLowerCase()
    return r.productName.toLowerCase().includes(q) || (r.sku ?? '').toLowerCase().includes(q)
  })
  const shown = isOutlet ? visibleStockRows(filtered, healthIdx, onlyDead, healthLoaded) : filtered

  // The instant of the print request; set while the count sheet is open.
  const [printAt, setPrintAt] = useState<string | null>(null)
  const [giOpen, setGiOpen] = useState(false)
  const [adjRow, setAdjRow] = useState<WarehouseStockRow | null>(null)
  const [parErr, setParErr] = useState<string | null>(null)
  const toast = useToast()

  // An outlet enters stock through Stok Masuk/Keluar (prefilled with the row); only a warehouse keeps the slide-overs.
  const goStockIo = (row?: WarehouseStockRow) => {
    const link = stockIoLinkFor(location, row)
    if (link) void navigate(link)
  }

  const save = (kind: 'par' | 'max', r: WarehouseStockRow, input: HTMLInputElement) =>
    saveLevel(kind, r, input, {
      api,
      outletId: location.id,
      setErr: setParErr,
      toast: (message) => toast({ message, tone: 'ok' }),
      refetch: sq.refetch,
    })

  const stockBadgeTone = (r: WarehouseStockRow): 'danger' | 'neutral' => {
    if (isOutlet && r.parLevel != null && r.stock <= r.parLevel) return 'danger'
    if (!isOutlet && r.stock <= 5) return 'danger'
    return 'neutral'
  }

  const columns = locationStockColumns({
    isOutlet,
    healthIdx,
    healthLoaded,
    lastIdx,
    zone,
    nowIso,
    stockBadgeTone,
    saveLevel: save,
    onAction: (r) => (isOutlet ? goStockIo(r) : setAdjRow(r)),
  })

  const subtitle = `${isOutlet ? 'Stok outlet' : 'Stok gudang'}${sq.data ? ` · ${rows.length} varian` : ''}`

  return (
    <div className="inventory-location space-y-5">
      <PageHeader
        title={location.name}
        subtitle={subtitle}
        actions={
          <>
            <Button variant="secondary" icon={<ArrowLeft className="w-4 h-4" />} onClick={onBack}>
              Kembali ke Ikhtisar
            </Button>
            {isOutlet && (
              <Button
                variant="secondary"
                icon={<Printer className="w-4 h-4" />}
                disabled={filtered.length === 0}
                onClick={() => setPrintAt(new Date().toISOString())}
              >
                Cetak lembar hitung
              </Button>
            )}
            {isOutlet ? (
              <Button icon={<PackagePlus className="w-4 h-4" />} onClick={() => goStockIo()}>
                Stok Masuk/Keluar
              </Button>
            ) : (
              <Button icon={<PackagePlus className="w-4 h-4" />} onClick={() => setGiOpen(true)}>
                Tambah barang masuk
              </Button>
            )}
          </>
        }
      />

      <FilterBar>
        <FilterBar.Search
          labelPosition="above"
          label="Cari produk atau SKU"
          placeholder="Nama produk atau SKU"
          value={search}
          onChange={setSearch}
        />
        {isOutlet && (
          <>
            <label className="flex h-10 items-center gap-2 text-sm text-ink-900">
              <Switch size="sm" label="Hanya stok mati" checked={onlyDead} disabled={!healthLoaded} onChange={setOnlyDead} />
              Hanya stok mati
            </label>
            {deadDays !== null && (
              <FilterBar.Select
                labelPosition="above"
                label="Batas stok mati"
                value={String(deadDays)}
                onChange={(v) => setPicked(Number(v))}
                options={deadDayOptions(knownSaved ?? deadDays).map((d) => ({ value: String(d), label: `${d} hari` }))}
              />
            )}
          </>
        )}
      </FilterBar>

      {parErr && <p role="alert" className="text-sm text-red-600">{parErr}</p>}

      <DataTable
        caption={isOutlet ? 'Stok outlet per varian' : 'Stok gudang per varian'}
        title={isOutlet ? 'Stok outlet' : 'Stok gudang'}
        titleCount={sq.data ? shown.length : undefined}
        rowHeight={52}
        columns={columns}
        rows={shown}
        rowKey={(r) => stockRowKey(r.productId, r.variantSize)}
        loading={sq.loading}
        error={sq.error ? 'Stok lokasi gagal dimuat.' : null}
        onRetry={() => void sq.refetch()}
        empty={<EmptyState icon={<Package />} title={rows.length === 0 ? 'Belum ada stok di lokasi ini' : 'Tidak ada hasil'} />}
      />

      {isOutlet && printAt && (
        <PrintSheet
          open
          title="Lembar Hitung Stok"
          subtitle={`${location.name} · Dicetak ${printedAtLabel(printAt, zone)}`}
          onDone={() => setPrintAt(null)}
        >
          <StockSheetTable rows={stockSheetRows(filtered, lastIdx, zone, printAt)} />
          <SheetFooter />
        </PrintSheet>
      )}

      {!isOutlet && (
      <GoodsInSlideOver
        open={giOpen}
        location={location}
        rows={rows}
        onClose={() => setGiOpen(false)}
        onDone={() => sq.refetch()}
      />
      )}

      {!isOutlet && adjRow && (
        <AdjustSlideOver
          location={location}
          row={adjRow}
          onClose={() => setAdjRow(null)}
          onDone={() => sq.refetch()}
        />
      )}
    </div>
  )
}
