import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import type { DiscountCode, DiscountCodeBatchInput, Promotion } from '@mandalika/api'
import { Layers, Plus } from 'lucide-react'
import { api } from '../../api'
import { usePolledQuery } from '../../hooks/usePolledQuery'
import { newIdempotencyKey } from '../../lib/inventoryApproval'
import { countLabel } from '../../lib/countLabel'
import { useLastKnown } from '../../lib/useLastKnown'
import { buildExportName, exportToCSV, exportToXLSX } from '../../lib/csvUtils'
import { Button } from '../../ui/Button'
import { ExportButton, type ExportFormat } from '../../ui/ExportButton'
import { MessageStrip } from '../../ui/MessageStrip'
import { PageHeader } from '../../ui/PageHeader'
import { Pagination } from '../../ui/Pagination'
import { useConfirm } from '../../ui/ConfirmDialog'
import { useToast } from '../../ui/Toast'
import { DeleteConfirmDialog } from '../products/DeleteConfirmDialog'
import { isAmbiguousFailure } from '../warehouses/stockWrite'
import { batchWriteError, createBatchKeyHolder } from './batchWrite'
import { CodeEditorHost } from './CodeEditorHost'
import { CodesTable } from './CodesTable'
import { DiscountCodeBatchModal } from './DiscountCodeBatchModal'
import { PromoListFilters } from './PromoListFilters'
import { EMPTY_BATCH, codeToInput } from './discountCodeForm'
import { codeExportRows } from './promoDisplay'
import { PROMO_PAGE_SIZES } from './promoListState'
import { wibDay } from './promoStatus'
import { usePromoList } from './usePromoList'
import { useRowDelete } from './useRowDelete'
import { batchNeedsConfirm, confirmBatchActivation, useStatusToggle, type StatusToggleKind } from './useStatusToggle'

interface CodesTabProps {
  /** The Promosi / Kode Diskon tab strip, shown in the header. */
  tabs: ReactNode
}

const fetchPage = api.listDiscountCodesPage
const removeCode = (id: string) => api.deleteDiscountCode(id)
const fetchAllPromotions = () => api.listPromotions()

const STATUS_KIND: StatusToggleKind<DiscountCode> = {
  noun: 'kode',
  nameOf: (c) => c.code,
  fetchAll: () => api.listDiscountCodes(),
  save: async (fresh, isActive) => {
    await api.updateDiscountCode(fresh.id, { ...codeToInput(fresh), isActive })
  },
}

export function CodesTab({ tabs }: CodesTabProps) {
  const list = usePromoList<DiscountCode>('codes', fetchPage)
  const toast = useToast()
  const confirm = useConfirm()
  const del = useRowDelete<DiscountCode>(removeCode, list.refetch, 'Gagal menghapus kode diskon.')
  const status = useStatusToggle(STATUS_KIND, list.refetch)
  // Names for "Tertaut: …" and the batch picker. The code list is paged, the promotions are not.
  const promos = usePolledQuery<Promotion[]>(fetchAllPromotions, [], 60_000)
  const promotions = promos.data ?? []
  const { state, setOverlay } = list
  const today = wibDay()

  const editingId = state.ubah !== '' ? state.ubah : null
  const overlayOpen = editingId !== null || state.baru
  const openEditor = (patch: { ubah?: string; baru?: boolean }) => setOverlay(patch)
  const closeEditor = useCallback(() => setOverlay({ ubah: '', baru: false }, { replace: true }), [setOverlay])

  const [batchOpen, setBatchOpen] = useState(false)
  const [batchForm, setBatchForm] = useState<DiscountCodeBatchInput>(EMPTY_BATCH)
  const [batchBusy, setBatchBusy] = useState(false)
  const [batchError, setBatchError] = useState<string | null>(null)

  // One key per form open, never rotated by edits: a retry of a batch that may already have landed cannot create a
  // second set of active codes. It is dropped when the form closes, so a reopen is a new batch.
  const batchKey = useRef(createBatchKeyHolder(newIdempotencyKey)).current
  // True after an answer that may hide a landed batch (no answer, 5xx): closing and reopening then keeps the form and
  // the key, so the next Generate is a replay and not a second batch. Cleared by a success or a definite refusal.
  const batchUnclear = useRef(false)
  const openBatch = () => {
    if (batchUnclear.current) {
      setBatchOpen(true)
      return
    }
    batchKey.drop()
    setBatchForm({ ...EMPTY_BATCH })
    setBatchError(null)
    setBatchOpen(true)
  }
  const closeBatch = () => {
    if (batchBusy) return
    if (!batchUnclear.current) batchKey.drop()
    setBatchOpen(false)
  }
  // Held from the click through the question and the send: `batchBusy` is state and lags a render, so a second click
  // landing just after the confirm closes would otherwise send a second batch.
  const batchInFlight = useRef(false)
  // The question outlives this screen (the provider sits at the root): a confirm after a route change sends nothing.
  const aliveRef = useRef(true)
  useEffect(() => {
    aliveRef.current = true
    return () => {
      aliveRef.current = false
    }
  }, [])
  const generateBatch = async () => {
    if (batchInFlight.current) return
    batchInFlight.current = true
    try {
      const input = { ...batchForm, prefix: (batchForm.prefix || '').toUpperCase() }
      // N active codes reach the tablets on the next sync, so ask first (D-79). Batal leaves the panel and its error as
      // they were and sends nothing.
      if (batchNeedsConfirm(input) && !(await confirmBatchActivation(confirm, input.count))) return
      if (!aliveRef.current) return
      setBatchBusy(true)
      setBatchError(null)
      try {
        const created = await api.createDiscountCodeBatch(input, batchKey.current())
        await list.refetch()
        batchKey.drop()
        batchUnclear.current = false
        setBatchOpen(false)
        if (created.length) {
          exportToCSV(created.map((c) => ({ Kode: c.code, Tipe: c.type, Nilai: c.value, Kuota: c.usageLimit ?? 0 })), 'kode-diskon-batch')
          toast({ message: `${created.length} kode dibuat. Daftar kode sudah diunduh.`, tone: 'ok' })
        }
      } catch (e: unknown) {
        batchUnclear.current = isAmbiguousFailure(e)
        setBatchError(batchWriteError(e, 'Kode massal gagal dibuat.'))
      } finally {
        setBatchBusy(false)
      }
    } finally {
      batchInFlight.current = false
    }
  }

  const copy = async (c: DiscountCode) => {
    try {
      await navigator.clipboard.writeText(c.code)
      toast({ message: `Kode ${c.code} disalin`, tone: 'ok' })
    } catch {
      toast({ message: 'Kode gagal disalin. Salin manual dari tabel.', tone: 'warn' })
    }
  }

  const exportAll = useCallback(
    async (format: ExportFormat) => {
      const all = await list.fetchEvery()
      if (all.length === 0) return
      const name = buildExportName('kode-diskon', list.filterSummary)
      const rows = codeExportRows(all, wibDay())
      if (format === 'xlsx') exportToXLSX(rows, name)
      else exportToCSV(rows, name)
    },
    [list],
  )

  // The count stays on screen while a page or sort refetches; a new filter drops it.
  const shownTotal = useLastKnown(list.loaded ? list.total : undefined, `${state.q.trim()}|${state.jenis}|${state.status}`, list.data)
  const totalPages = Math.max(1, Math.ceil(list.total / state.per))

  return (
    <>
      <PageHeader
        title="Promosi"
        meta={shownTotal === undefined ? undefined : countLabel(shownTotal, 'kode')}
        tabs={tabs}
        actions={
          <>
            <ExportButton formats={['csv', 'xlsx']} rowCount={list.loaded ? list.total : null} filterSummary={list.filterSummary} onExport={exportAll} disabled={list.loaded && list.total === 0} emptyReason="Belum ada data untuk diunduh." />
            <Button variant="secondary" icon={<Layers className="h-4 w-4" />} onClick={openBatch}>Buat Massal</Button>
            <Button variant="primary" icon={<Plus className="h-4 w-4" />} onClick={() => openEditor({ baru: true, ubah: '' })}>Tambah kode</Button>
          </>
        }
      />

      <MessageStrip tone="info">Kode yang dimasukkan kasir. Perubahan tersedia di tablet setelah sinkron berikutnya.</MessageStrip>

      <PromoListFilters kind="codes" state={state} activeCount={list.activeCount} onChange={list.setFilter} onReset={list.reset} />

      <CodesTable
        rows={list.rows}
        promotions={promotions}
        today={today}
        loading={list.loading}
        total={shownTotal}
        onCreate={() => openEditor({ baru: true, ubah: '' })}
        error={list.error ? 'Daftar kode diskon gagal dimuat.' : null}
        onRetry={() => void list.refetch()}
        selectedId={editingId}
        filtered={list.activeCount > 0}
        busyIds={status.busyIds}
        onToggle={(c, next) => void status.toggle(c, next)}
        onEdit={(c) => openEditor({ ubah: c.id, baru: false })}
        onCopy={(c) => void copy(c)}
        onDelete={del.ask}
        footer={
          <Pagination
            page={state.hal}
            totalPages={totalPages}
            total={list.total}
            onChange={list.setPage}
            pageSize={state.per}
            onPageSizeChange={list.setPageSize}
            pageSizes={[...PROMO_PAGE_SIZES]}
          />
        }
      />

      {overlayOpen && <CodeEditorHost key={editingId ?? 'baru'} codeId={editingId} closeEditor={closeEditor} refetchList={list.refetch} />}

      <DiscountCodeBatchModal
        open={batchOpen}
        busy={batchBusy}
        error={batchError}
        form={batchForm}
        setForm={setBatchForm}
        promotions={promotions}
        onGenerate={() => void generateBatch()}
        onClose={closeBatch}
      />

      <DeleteConfirmDialog
        open={del.target !== null}
        subject={del.target ? `kode "${del.target.code}"` : 'kode diskon'}
        error={del.error}
        busy={del.busy}
        onConfirm={() => void del.confirm()}
        onCancel={del.cancel}
      />
    </>
  )
}
