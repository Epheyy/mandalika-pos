import { useState } from 'react'
import { fetchAllPages, type IngredientStockCount, type IngredientStockCountItem, type Outlet, type Warehouse } from '@mandalika/api'
import { format, parseISO } from 'date-fns'
import { id as idLocale } from 'date-fns/locale'
import { Plus, Play, CheckCircle, XCircle, ChevronDown, ChevronUp, ClipboardList } from 'lucide-react'
import { api } from '../../api'
import { localDay } from '../../lib/businessDay'
import { usePolledQuery } from '../../hooks/usePolledQuery'
import { TableSkeleton } from '../../components/Skeleton'
import { exportToCSV, exportToXLSX } from '../../lib/csvUtils'
import { ImportExportMenu } from '../../ui/ImportExportMenu'
import { Button } from '../../ui/Button'
import { Input, Select, Textarea, fieldClass } from '../../ui/Field'
import { Modal } from '../../ui/Modal'
import { Card } from '../../ui/Card'
import { Badge } from '../../ui/Badge'
import { badgeTone } from '../../lib/labels/badgeTone'
import { OPNAME_STATUS } from '../../lib/labels/opname'
import { labelOf } from '../../lib/labels/types'
import { IconButton } from '../../ui/IconButton'
import { EmptyState } from '../../ui/EmptyState'
import { ListTitle } from '../../ui/ListTitle'
import { Pagination } from '../../ui/Pagination'
import { useConfirm } from '../../ui/ConfirmDialog'
import {
  UNSAVED_COUNT_MESSAGE,
  completeIngredientCountConfirm,
  startIngredientCountConfirm,
  summarizeIngredientCount,
} from './opnameConfirm'
import { cancelCountConfirm } from '../stockcount/countConfirm'
import { useIngredientCountDetails, type CountDetail } from './useIngredientCountDetails'
import { buildIngredientCountSaveItems, countInputLabel, parseCountInput, unsavedEntryCount, withCountEntry, withoutSavedEntries } from './opnameSave'
import { useCountLeaveGuard } from './useCountLeaveGuard'

const fmtQty = (n: number | null | undefined) => {
  if (n == null) return '—'
  return n.toLocaleString('id-ID', { maximumFractionDigits: 3 })
}

// ---- inline subcomponents ----

interface ItemsTableProps {
  sc: IngredientStockCount
  items: IngredientStockCountItem[]
  counted: Record<string, number>
  onCountChange: (itemId: string, val: number | null) => void
}

function ItemsTable({ sc, items, counted, onCountChange }: ItemsTableProps) {
  const isEditable = sc.status === 'in_progress'
  const showDiff = sc.status === 'completed' || sc.status === 'in_progress'
  return (
    <div className="border-t border-gray-100 overflow-x-auto">
      <table className="w-full">
        <thead className="sticky top-0 bg-gray-50">
          <tr>
            {['Bahan', 'Satuan', 'Dihitung', ...(showDiff ? [sc.status === 'in_progress' ? 'Belum disimpan' : 'Selisih'] : [])].map((h) => (
              <th key={h} className="text-left px-4 py-2 text-xs font-black text-gray-400 uppercase">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-gray-50">
          {items.map((it) => {
            const serverDiff = it.difference
            return (
              <tr key={it.id} className="hover:bg-gray-50">
                <td className="px-4 py-2 text-sm font-bold text-gray-900">{it.ingredientName}</td>
                <td className="px-4 py-2 text-xs text-gray-600">{it.ingredientUnit}</td>
                <td className="px-4 py-2">
                  {isEditable ? (
                    <input
                      type="number"
                      step="any"
                      value={counted[it.id] !== undefined ? counted[it.id] : (it.counted ?? '')}
                      onChange={(e) => onCountChange(it.id, parseCountInput(e.target.value))}
                      className={`${fieldClass} w-24 px-2 py-1 text-center`}
                      aria-label={countInputLabel(it.ingredientName, it.ingredientUnit)}
                    />
                  ) : (
                    <span className="text-sm font-bold text-gray-900">{fmtQty(it.counted)}</span>
                  )}
                </td>
                {showDiff && (
                  <td className="px-4 py-2">
                    {sc.status === 'completed' && serverDiff != null ? (
                      <span
                        className={`text-sm font-black ${serverDiff > 0 ? 'text-green-600' : serverDiff < 0 ? 'text-red-600' : 'text-gray-400'}`}
                      >
                        {serverDiff > 0 ? '+' : ''}
                        {fmtQty(serverDiff)}
                      </span>
                    ) : sc.status === 'in_progress' && counted[it.id] !== undefined ? (
                      <span className="text-xs font-bold text-amber-700">
                        Belum disimpan
                        {it.counted != null && (
                          <span className="ml-1 font-normal">
                            ({counted[it.id] - it.counted > 0 ? '+' : ''}
                            {fmtQty(counted[it.id] - it.counted)})
                          </span>
                        )}
                      </span>
                    ) : (
                      <span className="text-gray-300">—</span>
                    )}
                  </td>
                )}
              </tr>
            )
          })}
        </tbody>
      </table>
      {items.length === 0 && (
        <p className="text-sm text-gray-400 px-4 py-6 text-center">Belum ada item</p>
      )}
    </div>
  )
}


function DetailError({ detail, onRetry }: { detail: CountDetail; onRetry: () => void }) {
  return (
    <div role="alert" className="border-t border-gray-100 px-4 py-6 text-center text-sm text-red-700">
      <p>{detail.error}</p>
      <Button variant="secondary" size="sm" className="mt-2" onClick={onRetry}>
        Coba lagi
      </Button>
    </div>
  )
}

function DetailStatus({ detail, onRetry }: { detail: CountDetail; onRetry: () => void }) {
  if (detail.error) return <DetailError detail={detail} onRetry={onRetry} />
  return (
    <p role="status" className="border-t border-gray-100 px-4 py-6 text-center text-sm text-gray-400">
      Memuat rincian…
    </p>
  )
}

// ---- main component ----

const parseLocationKey = (key: string): { kind: 'outlet' | 'warehouse'; id: string } | null => {
  if (!key) return null
  const idx = key.indexOf(':')
  return { kind: key.slice(0, idx) as 'outlet' | 'warehouse', id: key.slice(idx + 1) }
}

const exportIngredientStockCounts = async (fmt: 'csv' | 'xlsx') => {
  const all = await fetchAllPages((page, limit) => api.listIngredientStockCounts({ page, limit }))
  const exportRows = all.map((sc) => ({
    Nama: sc.name,
    Lokasi: sc.location.name ?? sc.location.id,
    'Tipe Lokasi': sc.location.kind === 'outlet' ? 'Outlet' : 'Gudang',
    Status:
      sc.status === 'planned' ? 'Direncanakan'
      : sc.status === 'in_progress' ? 'Sedang Berjalan'
      : sc.status === 'completed' ? 'Selesai'
      : 'Dibatalkan',
    'Tanggal Rencana': sc.plannedDate ?? '',
    Selesai: sc.completedAt ? sc.completedAt.slice(0, 10) : '',
  }))
  if (fmt === 'csv') exportToCSV(exportRows, 'opname-bahan')
  else exportToXLSX(exportRows, 'opname-bahan')
}

const tone = (s: string) => badgeTone(labelOf(OPNAME_STATUS, s).tone)

const statusLabel = (s: string) => labelOf(OPNAME_STATUS, s).label

const locationKindLabel = (kind: 'outlet' | 'warehouse') =>
  kind === 'outlet' ? 'Outlet' : 'Gudang'

export default function OpnameTab() {
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(25)
  const scq = usePolledQuery(
    () => api.listIngredientStockCounts({ page, limit: pageSize }),
    [page, pageSize],
  )
  const ouq = usePolledQuery<Outlet[]>(() => api.listOutlets(), [])
  const wq = usePolledQuery<Warehouse[]>(() => api.listWarehouses(), [])
  const stockCounts = scq.data?.data ?? []
  const scTotal = scq.data?.meta?.total ?? 0
  const scTotalPages = Math.max(1, Math.ceil(scTotal / pageSize))
  const outlets = ouq.data ?? []
  const warehouses = (wq.data ?? []).filter((w) => w.isActive)

  // All location options encoded as "kind:id"
  const locationOptions = [
    ...warehouses.map((w) => ({ value: `warehouse:${w.id}`, label: `Gudang · ${w.name}` })),
    ...outlets.map((o) => ({ value: `outlet:${o.id}`, label: `Outlet · ${o.name}` })),
  ]

  const [expanded, setExpanded] = useState<string | null>(null)
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [activeId, setActiveId] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [pageErr, setPageErr] = useState<string | null>(null)
  const ask = useConfirm()
  // draft counted values: Record<stockCountId, Record<itemId, counted>>
  const [draft, setDraft] = useState<Record<string, Record<string, number>>>({})
  const [form, setForm] = useState({
    name: '',
    locationKey: '',
    plannedDate: localDay(),
    notes: '',
  })

  const { detailOf, reload } = useIngredientCountDetails(stockCounts, expanded)
  // Typed-but-unsaved rows live only in `draft`: asking before the screen is left keeps them from vanishing silently.
  useCountLeaveGuard(unsavedEntryCount(draft, stockCounts))
  const countedFor = (sc: IngredientStockCount) => draft[sc.id] ?? {}

  const createSC = async () => {
    if (!form.name.trim()) return setErr('Nama wajib diisi')
    const loc = parseLocationKey(form.locationKey)
    if (!loc) return setErr('Pilih lokasi')
    setBusy(true)
    setErr(null)
    try {
      await api.createIngredientStockCount({
        name: form.name.trim(),
        location: { kind: loc.kind, id: loc.id },
        plannedDate: form.plannedDate || null,
        notes: form.notes.trim() || null,
      })
      setOpen(false)
      setForm({ name: '', locationKey: '', plannedDate: localDay(), notes: '' })
      await scq.refetch()
    } catch (e: unknown) {
      setErr(e instanceof Error ? e.message : 'Gagal membuat opname.')
    } finally {
      setBusy(false)
    }
  }

  const startSC = async (sc: IngredientStockCount) => {
    if (!(await ask(startIngredientCountConfirm(sc.name))).confirmed) return
    setActiveId(sc.id)
    setPageErr(null)
    try {
      await api.startIngredientStockCount(sc.id)
      setExpanded(sc.id)
      await Promise.all([scq.refetch(), reload(sc.id)])
    } catch (e: unknown) {
      setPageErr(e instanceof Error ? e.message : 'Gagal memulai opname.')
    } finally {
      setActiveId(null)
    }
  }

  const setQty = (sc: IngredientStockCount, itemId: string, val: number | null) => {
    setDraft((d) => ({ ...d, [sc.id]: withCountEntry(d[sc.id] ?? {}, itemId, val) }))
  }

  const saveProgress = async (sc: IngredientStockCount) => {
    const lines = detailOf(sc.id).items
    if (!lines) return setPageErr('Rincian opname belum dimuat. Tunggu sebentar atau coba lagi.')
    const saveItems = buildIngredientCountSaveItems(lines, countedFor(sc))
    // Nothing entered since the last save: nothing to send, and uncounted lines must stay uncounted.
    if (saveItems.length === 0) return
    setActiveId(sc.id)
    setPageErr(null)
    try {
      await api.saveIngredientStockCount(sc.id, { items: saveItems })
      // Saved: the server now holds these quantities. Edits made while the request was in flight stay in the draft.
      setDraft((d) => ({ ...d, [sc.id]: withoutSavedEntries(d[sc.id] ?? {}, saveItems) }))
      await Promise.all([scq.refetch(), reload(sc.id)])
    } catch (e: unknown) {
      setPageErr(e instanceof Error ? e.message : 'Gagal menyimpan hitungan.')
    } finally {
      setActiveId(null)
    }
  }

  const completeSC = async (sc: IngredientStockCount) => {
    // Only saved quantities are completed by the server: unsaved ones would be silently left out.
    if (Object.keys(countedFor(sc)).length > 0) return setPageErr(UNSAVED_COUNT_MESSAGE)
    if (!detailOf(sc.id).items) return setPageErr('Rincian opname belum dimuat. Tunggu sebentar atau coba lagi.')
    // Read the lines fresh: the confirm names what the server will apply, so it must not come from a stale detail.
    let lines: IngredientStockCountItem[]
    try {
      lines = (await api.getIngredientStockCount(sc.id)).items ?? []
    } catch (e: unknown) {
      return setPageErr(e instanceof Error ? e.message : 'Gagal memuat rincian opname.')
    }
    const locationLabel = sc.location.name ?? sc.location.id
    const summary = summarizeIngredientCount(lines)
    if (!(await ask(completeIngredientCountConfirm(sc.name, locationLabel, summary))).confirmed) return
    setActiveId(sc.id)
    setPageErr(null)
    try {
      await api.completeIngredientStockCount(sc.id)
      setDraft((d) => {
        const n = { ...d }
        delete n[sc.id]
        return n
      })
      await scq.refetch()
    } catch (e: unknown) {
      setPageErr(e instanceof Error ? e.message : 'Gagal menyelesaikan opname.')
    } finally {
      setActiveId(null)
    }
  }

  const cancelSC = async (sc: IngredientStockCount) => {
    if (!(await ask(cancelCountConfirm(sc.name, sc.status))).confirmed) return
    setActiveId(sc.id)
    setPageErr(null)
    try {
      await api.cancelIngredientStockCount(sc.id)
      setDraft((d) => {
        const n = { ...d }
        delete n[sc.id]
        return n
      })
      await scq.refetch()
    } catch (e: unknown) {
      setPageErr(e instanceof Error ? e.message : 'Gagal membatalkan opname.')
    } finally {
      setActiveId(null)
    }
  }

  return (
    <div className="space-y-5">
      <ListTitle
        className="px-0 py-0"
        title="Opname Bahan"
        description="Hitung stok bahan baku per lokasi (outlet atau gudang)."
        actions={
          <>
            <ImportExportMenu
              onExport={(fmt) => void exportIngredientStockCounts(fmt)}
              exportDisabled={scTotal === 0}
            />
            <Button
              icon={<Plus className="w-4 h-4" />}
              onClick={() => {
                setErr(null)
                setOpen(true)
              }}
            >
              Tambah opname
            </Button>
          </>
        }
      />

      {pageErr && (
        <div role="alert" className="bg-red-50 text-red-700 rounded-xl px-4 py-3 text-sm flex justify-between gap-3">
          <span>{pageErr}</span>
          <button type="button" className="font-bold" onClick={() => setPageErr(null)}>Tutup</button>
        </div>
      )}

      <div className="space-y-3">
        {scq.loading ? (
          <TableSkeleton />
        ) : stockCounts.length === 0 ? (
          <Card>
            <EmptyState icon={<ClipboardList />} title="Belum ada opname bahan" />
          </Card>
        ) : (
          stockCounts.map((sc) => {
            const detail = detailOf(sc.id)
            const items = detail.items
            const counted = countedFor(sc)
            const countedCount = (items ?? []).filter(
              (it) => counted[it.id] !== undefined || it.counted != null,
            ).length
            return (
              <Card key={sc.id} className="overflow-clip">
                {/* Row header */}
                <div className="px-5 py-4 flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 bg-gold-50 rounded-xl flex items-center justify-center">
                      <ClipboardList className="w-5 h-5 text-gold-600" />
                    </div>
                    <div>
                      <p className="font-bold text-gray-900">{sc.name}</p>
                      <p className="text-xs text-gray-400">
                        <span className="font-bold text-gray-500">
                          {locationKindLabel(sc.location.kind)}
                        </span>{' '}
                        {sc.location.name ?? sc.location.id} ·{' '}
                        {sc.plannedDate
                          ? format(parseISO(sc.plannedDate), 'dd MMM yyyy', { locale: idLocale })
                          : format(parseISO(sc.createdAt), 'dd MMM yyyy', { locale: idLocale })}{' '}
                        {items
                          ? ` · ${items.length} bahan${sc.status === 'in_progress' ? ` · ${countedCount}/${items.length} dihitung` : ''}`
                          : detail.error
                            ? ' · rincian gagal dimuat'
                            : sc.status === 'planned'
                              ? ''
                              : sc.status === 'in_progress' || expanded === sc.id
                                ? ' · memuat rincian…'
                                : ''}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge tone={tone(sc.status)}>{statusLabel(sc.status)}</Badge>

                    {sc.status === 'planned' && (
                      <Button
                        size="sm"
                        icon={<Play className="w-3 h-3" />}
                        loading={activeId === sc.id}
                        onClick={() => startSC(sc)}
                      >
                        Mulai Opname
                      </Button>
                    )}

                    {sc.status === 'in_progress' && (
                      <>
                        <Button
                          variant="secondary"
                          size="sm"
                          loading={activeId === sc.id}
                          disabled={!items}
                          onClick={() => saveProgress(sc)}
                        >
                          Simpan
                        </Button>
                        <Button
                          size="sm"
                          icon={<CheckCircle className="w-3 h-3" />}
                          disabled={activeId === sc.id || !items}
                          onClick={() => completeSC(sc)}
                        >
                          Selesai
                        </Button>
                      </>
                    )}

                    {['planned', 'in_progress'].includes(sc.status) && (
                      <IconButton
                        tone="danger"
                        aria-label={`Batalkan opname ${sc.name}`}
                        disabled={activeId === sc.id}
                        onClick={() => cancelSC(sc)}
                      >
                        <XCircle className="w-4 h-4" />
                      </IconButton>
                    )}
                    <IconButton
                      label={expanded === sc.id ? `Tutup rincian ${sc.name}` : `Buka rincian ${sc.name}`}
                      aria-expanded={expanded === sc.id}
                      onClick={() => setExpanded(expanded === sc.id ? null : sc.id)}
                    >
                      {expanded === sc.id ? (
                        <ChevronUp className="w-4 h-4" />
                      ) : (
                        <ChevronDown className="w-4 h-4" />
                      )}
                    </IconButton>
                  </div>
                </div>

                {/* Expandable items table */}
                {expanded === sc.id && (
                  items ? (
                    <>
                    {detail.error && <DetailError detail={detail} onRetry={() => void reload(sc.id)} />}
                    <ItemsTable
                      sc={sc}
                      items={items}
                      counted={counted}
                      onCountChange={(itemId, val) => setQty(sc, itemId, val)}
                    />
                    </>
                  ) : (
                    <DetailStatus detail={detail} onRetry={() => void reload(sc.id)} />
                  )
                )}
              </Card>
            )
          })
        )}
      </div>

      <Pagination
        page={page}
        totalPages={scTotalPages}
        total={scTotal}
        onChange={setPage}
        pageSize={pageSize}
        onPageSizeChange={(s) => { setPageSize(s); setPage(1) }}
      />

      {/* Create modal */}
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title="Tambah opname"
        footer={
          <>
            <Button variant="secondary" className="flex-1" onClick={() => setOpen(false)}>
              Batal
            </Button>
            <Button className="flex-1" loading={busy} onClick={createSC}>
              {busy ? 'Membuat...' : 'Tambah opname'}
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <Input
            label="Nama *"
            type="text"
            value={form.name}
            onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
            placeholder="mis. Opname Mei 2026"
          />
          <Select
            label="Lokasi *"
            value={form.locationKey}
            onChange={(e) => setForm((f) => ({ ...f, locationKey: e.target.value }))}
          >
            <option value="">Pilih lokasi...</option>
            {locationOptions.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </Select>
          <Input
            label="Tanggal Rencana"
            type="date"
            value={form.plannedDate}
            onChange={(e) => setForm((f) => ({ ...f, plannedDate: e.target.value }))}
          />
          <Textarea
            label="Catatan"
            rows={2}
            value={form.notes}
            onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
          />
          <div className="bg-amber-50 rounded-xl p-3 text-xs text-amber-700">
            Item bahan baku di lokasi terpilih akan diambil otomatis saat opname dimulai.
          </div>
          {err && <p className="text-sm text-red-600">{err}</p>}
        </div>
      </Modal>
    </div>
  )
}
