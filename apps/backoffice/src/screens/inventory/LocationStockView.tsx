import { useState } from 'react'
import type { LastCountedRow, StockHealthResponse, WarehouseStockRow } from '@mandalika/api'
import { ArrowLeft, Package, PackagePlus, Printer, Search, SlidersHorizontal } from 'lucide-react'
import { api } from '../../api'
import { usePolledQuery } from '../../hooks/usePolledQuery'
import { TableSkeleton } from '../../components/Skeleton'
import { Button } from '../../ui/Button'
import { fieldClass } from '../../ui/Field'
import { Card } from '../../ui/Card'
import { Badge } from '../../ui/Badge'
import { Switch } from '../../ui/Switch'
import { EmptyState } from '../../ui/EmptyState'
import { PageHeader } from '../../ui/PageHeader'
import { useToast } from '../../ui/Toast'
import { GoodsInSlideOver } from '../warehouses/GoodsInSlideOver'
import { AdjustSlideOver } from '../warehouses/AdjustSlideOver'
import { navigate } from '../../lib/router/navigate'
import { stockIoLinkFor } from '../stockio/stockIoRoute'
import { saveLevel } from './parLevel'
import { encodeSku } from './kartuStokUrl'
import { lastCountedIndex, lastCountedLabel } from './lastCounted'
import { DEFAULT_TIMEZONE } from '../../lib/businessDay'
import { DaysOfInventoryCell, InTransitCell, StokMatiChip } from './StockHealthCells'
import { deadDayOptions, stockHealthIndex, visibleStockRows } from './stockHealth'
import { outletOpts } from '../stockio/outletOpts'
import { resolveOutletZone } from '../stockio/stockIoForm'
import { PrintSheet } from '../../ui/PrintSheet'
import { SheetFooter, StockSheetTable } from '../stockio/SheetTables'
import { printedAtLabel, stockSheetRows } from '../stockio/stockSheets'

const rowKey = (productId: string, variantSize: string) => `${productId}|${variantSize}`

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

  const columnHeaders = isOutlet
    ? ['Produk', 'Ukuran', 'SKU', 'Stok', 'Dalam perjalanan', 'Hari persediaan', 'Terakhir dihitung', 'PAR / Maks', 'Aksi']
    : ['Produk', 'Ukuran', 'SKU', 'Stok', 'Dalam perjalanan', 'Aksi']

  const subtitle = isOutlet
    ? `Stok outlet · ${rows.length} varian`
    : `Stok gudang · ${rows.length} varian`

  return (
    <div className="p-6 space-y-5">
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

      <div className="flex flex-wrap items-center gap-3">
      <div className="relative max-w-md flex-1 min-w-[16rem]">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400 z-10" />
        <input
          type="text"
          placeholder="Cari produk / SKU..."
          aria-label="Cari produk atau SKU"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className={`${fieldClass} pl-9`}
        />
      </div>
      {isOutlet && (
        <>
          <label className="flex items-center gap-2 text-sm text-ink-900">
            <Switch size="sm" label="Hanya stok mati" checked={onlyDead} disabled={!healthLoaded} onChange={setOnlyDead} />
            Hanya stok mati
          </label>
          {deadDays !== null && (
            <select
              aria-label="Batas stok mati"
              value={deadDays}
              onChange={(e) => setPicked(Number(e.target.value))}
              className={`${fieldClass} w-28!`}
            >
              {deadDayOptions(knownSaved ?? deadDays).map((d) => (
                <option key={d} value={d}>{d} hari</option>
              ))}
            </select>
          )}
        </>
      )}
      </div>

      {parErr && <p role="alert" className="text-sm text-red-600">{parErr}</p>}

      <Card className="overflow-clip">
        {sq.loading ? (
          <TableSkeleton />
        ) : shown.length === 0 ? (
          <EmptyState
            icon={<Package />}
            title={rows.length === 0 ? 'Belum ada stok di lokasi ini' : 'Tidak ada hasil'}
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr className="border-b border-gray-100 bg-gray-50">
                  {columnHeaders.map((h) => (
                    <th
                      key={h}
                      className="text-left px-3 py-3 text-xs font-black text-gray-400 uppercase tracking-wider"
                    >
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-50">
                {shown.map((r) => (
                  <tr key={rowKey(r.productId, r.variantSize)} className="hover:bg-gray-50">
                    <td className="px-4 py-3 font-bold text-gray-900 text-sm">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <span>{r.productName}</span>
                        {isOutlet && healthLoaded && <StokMatiChip dead={healthIdx.get(encodeSku(r))?.dead} />}
                      </div>
                    </td>
                    <td className="px-3 py-3 text-sm text-gray-500">{r.variantSize}</td>
                    <td className="px-3 py-3 text-sm text-gray-500 font-mono whitespace-nowrap">{r.sku || '—'}</td>
                    <td className="px-3 py-3">
                      <Badge tone={stockBadgeTone(r)}>{r.stock}</Badge>
                    </td>
                    <InTransitCell health={healthIdx.get(encodeSku(r))} loaded={healthLoaded} />
                    {isOutlet && <DaysOfInventoryCell health={healthIdx.get(encodeSku(r))} loaded={healthLoaded} />}
                    {isOutlet && (
                      <td className="px-3 py-3 text-sm text-gray-500 whitespace-nowrap">
                        {lastIdx === null
                          ? '—'
                          : lastCountedLabel(lastIdx.get(encodeSku(r)), zone, nowIso)}
                      </td>
                    )}
                    {isOutlet && (
                      <td className="px-3 py-3">
                        <div className="space-y-1.5">
                        <label className="block text-xs text-gray-500">
                          PAR
                          <input
                            key={`${rowKey(r.productId, r.variantSize)}|${r.parLevel ?? ''}`}
                            type="number"
                            min={0}
                            step={1}
                            defaultValue={r.parLevel ?? ''}
                            placeholder="—"
                            aria-label="PAR level stok"
                            onBlur={(e) => void save('par', r, e.currentTarget)}
                            className={`${fieldClass} mt-0.5 block w-20! min-w-20 py-1.5`}
                          />
                        </label>
                        <label className="block text-xs text-gray-500">
                          Maks
                          <input
                            key={`${rowKey(r.productId, r.variantSize)}|${r.maxLevel ?? ''}`}
                            type="number"
                            min={0}
                            step={1}
                            defaultValue={r.maxLevel ?? ''}
                            placeholder="—"
                            aria-label="Maks stok"
                            onBlur={(e) => void save('max', r, e.currentTarget)}
                            className={`${fieldClass} mt-0.5 block w-20! min-w-20 py-1.5`}
                          />
                        </label>
                        </div>
                      </td>
                    )}
                    <td className="px-3 py-3">
                      <div className="flex items-center justify-end whitespace-nowrap">
                        <Button
                          variant="ghost"
                          size="sm"
                          icon={<SlidersHorizontal className="w-3.5 h-3.5" />}
                          onClick={() => (isOutlet ? goStockIo(r) : setAdjRow(r))}
                          aria-label={isOutlet ? 'Stok masuk/keluar' : undefined}
                          title={isOutlet ? 'Stok masuk/keluar' : undefined}
                        >
                          {isOutlet ? <span className="hidden min-[1440px]:inline">Stok masuk/keluar</span> : 'Penyesuaian'}
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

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
