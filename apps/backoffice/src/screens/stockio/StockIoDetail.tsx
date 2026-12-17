import { useRef, useState } from 'react'
import type { RequestOptions, StockIoDocument } from '@mandalika/api'
import { variantLabel } from '@mandalika/types'
import { ArrowLeft, Ban, Pencil, Printer, Send } from 'lucide-react'
import { api } from '../../api'
import { useAuth } from '../../auth'
import { usePolledQuery } from '../../hooks/usePolledQuery'
import { TableSkeleton } from '../../components/Skeleton'
import { STOCK_IO_DIRECTION, STOCK_IO_REASON, STOCK_IO_STATUS } from '../../lib/labels/stockIo'
import { labelOf } from '../../lib/labels/types'
import { newIdempotencyKey } from '../../lib/inventoryApproval'
import { Button } from '../../ui/Button'
import { Card } from '../../ui/Card'
import { useConfirm } from '../../ui/ConfirmDialog'
import { PageHeader } from '../../ui/PageHeader'
import { StatusBadge } from '../../ui/StatusBadge'
import { EVENT_LABEL, fmtDate, fmtDateTime } from '../requisitions/requisitionStatus'
import { notifyApprovalsChanged } from '../approvals/useApprovalCount'
import { outletOpts } from './outletOpts'
import { BACKDATED_HINT, isDraftBackdated, resolveOutletZone } from './stockIoForm'
import { LEDGER_KIND } from '../../lib/labels/ledger'
import { PrintSheet } from '../../ui/PrintSheet'
import { DocumentSheetTable, SheetFooter } from './SheetTables'
import { documentSheetRows } from './stockSheets'

/** The presentational part: header fields, lines with their ledger kind, and the events. */
export function StockIoDetailBody({ doc }: { doc: StockIoDocument }) {
  return (
    <>
      <Card className="p-5 space-y-3">
        <div className="flex flex-wrap items-center gap-x-6 gap-y-1 text-sm text-ink-700">
          <StatusBadge map={STOCK_IO_STATUS} value={doc.status} />
          <span>Outlet: {doc.outletName ?? '—'}</span>
          <span>Tanggal transaksi: {fmtDate(doc.transactionDate)}</span>
          {doc.backdated && <StatusBadge tone="warn" label="Tanggal lampau" />}
          <span>Dibuat oleh: {doc.createdByName ?? '—'} · {fmtDateTime(doc.createdAt)}</span>
          {doc.submittedAt && <span>Dikirim: {doc.submittedByName ?? '—'} · {fmtDateTime(doc.submittedAt)}</span>}
          {doc.postedAt && <span>Diposting: {fmtDateTime(doc.postedAt)}</span>}
          {doc.decidedAt && <span>Keputusan: {doc.decidedByName ?? '—'} · {fmtDateTime(doc.decidedAt)}</span>}
          <span>Masuk {doc.inQty} · Keluar {doc.outQty}</span>
        </div>
        {doc.note && <p className="text-sm text-ink-700">Catatan: {doc.note}</p>}
        {doc.status === 'rejected' && doc.decisionNote && <p className="text-sm text-danger">Catatan penolakan: {doc.decisionNote}</p>}
      </Card>

      <Card className="p-5">
        <table className="w-full">
          <thead>
            <tr className="border-b border-paper-2 bg-paper-1">
              {['Produk', 'Ukuran', 'Arah', 'Qty', 'Alasan', 'Jenis di buku stok', 'Stok kini', 'Catatan'].map((h) => (
                <th key={h} className="text-left px-4 py-2 text-xs font-black text-ink-700 uppercase tracking-wider">{h}</th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-paper-2">
            {doc.lines.map((l) => (
              <tr key={l.id}>
                <td data-col-label="Produk" className="px-4 py-2 text-sm font-bold text-ink-900">{l.productName ?? l.productId}</td>
                <td data-col-label="Ukuran" className="px-4 py-2 text-sm text-ink-700">{variantLabel(l.variantSize)}</td>
                <td data-col-label="Arah" className="px-4 py-2 text-sm"><StatusBadge map={STOCK_IO_DIRECTION} value={l.direction} /></td>
                <td data-col-label="Qty" data-quantity="" className="px-4 py-2 text-sm text-ink-700">{l.qty}</td>
                <td data-col-label="Alasan" className="px-4 py-2 text-sm text-ink-700">{labelOf(STOCK_IO_REASON, l.reasonCode).label}</td>
                <td data-col-label="Jenis di buku stok" className="px-4 py-2 text-sm text-ink-700">{labelOf(LEDGER_KIND, l.ledgerKind).label}</td>
                <td data-col-label="Stok kini" data-quantity="" className="px-4 py-2 text-sm text-ink-700">{l.liveQty}</td>
                <td data-col-label="Catatan" className="px-4 py-2 text-sm text-ink-700">{l.note ?? '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>

      <Card className="p-5">
        <h3 className="text-sm font-black text-ink-900 mb-3">Riwayat</h3>
        <ul className="space-y-2">
          {doc.events.map((e) => (
            <li key={e.id} className="text-sm text-ink-700 flex flex-wrap gap-x-3">
              <span className="text-ink-500 w-40">{fmtDateTime(e.at)}</span>
              <span className="font-bold text-ink-900">{EVENT_LABEL[e.action] ?? e.action}</span>
              <span>{e.actorName ?? ''}</span>
              {e.note && <span>— {e.note}</span>}
            </li>
          ))}
        </ul>
      </Card>
    </>
  )
}

interface StockIoDetailProps {
  id: string
  /** The document's outlet from the link; the first load names it so the active outlet cannot hide the document. */
  outletId?: string
  onBack: () => void
  onEdit: (id: string, outletId: string) => void
}

export function StockIoDetail({ id, outletId, onBack, onEdit }: StockIoDetailProps) {
  const { user } = useAuth()
  const ask = useConfirm()
  // The document's own outlet, known once it has loaded; later reads and every write name it.
  const outletRef = useRef<string | null>(outletId ?? null)
  const q = usePolledQuery<StockIoDocument>(async () => {
    const doc = await api.getStockIo(id, outletRef.current ? outletOpts(outletRef.current) : undefined)
    outletRef.current = doc.outletId
    return doc
  }, [id])
  const [printing, setPrinting] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  // One key per user action, kept across retries until it succeeds.
  const keys = useRef<Record<string, string>>({})
  const keyFor = (name: string): string => (keys.current[name] ??= newIdempotencyKey())

  // The outlet's zone from its own list call, as the editor does; unknown until loaded, so no hint shows early.
  const zoneQ = usePolledQuery(() => api.listOutlets(), [], 600000)
  const doc = q.data
  if (!doc) {
    return (
      <div className="space-y-5">
        <PageHeader title="Stok Masuk/Keluar" actions={<Button variant="secondary" icon={<ArrowLeft className="w-4 h-4" />} onClick={onBack}>Kembali ke Stok Masuk/Keluar</Button>} />
        <Card className="p-8">{q.error ? <p className="text-sm text-danger">{q.error}</p> : <TableSkeleton />}</Card>
      </div>
    )
  }

  const act = async (name: string, fn: (key: string, opts: RequestOptions) => Promise<unknown>) => {
    setBusy(true)
    setErr(null)
    try {
      await fn(keyFor(name), outletOpts(doc.outletId))
      delete keys.current[name]
      // Submit, cancel, approve and reject all move the Persetujuan Stok queue.
      notifyApprovalsChanged()
      await q.refetch()
    } catch (e: unknown) {
      setErr(e instanceof Error ? e.message : 'Aksi gagal.')
    } finally {
      setBusy(false)
    }
  }

  const zone = resolveOutletZone(zoneQ.data, doc.outletId, zoneQ.error !== null)
  const draftBackdated = doc.status === 'draft' && isDraftBackdated(doc.transactionDate, zone, new Date().toISOString())

  const submit = async () => {
    const { confirmed } = await ask({
      title: `Kirim dokumen ${doc.number}?`,
      consequence: draftBackdated
        ? 'Dokumen dikirim dan tidak bisa diubah lagi. Tanggal transaksi sudah lewat, jadi dokumen menunggu persetujuan dan stok berubah saat disetujui.'
        : 'Dokumen dikirim dan tidak bisa diubah lagi. Stok berubah saat dokumen diposting.',
      confirmLabel: 'Kirim',
    })
    if (confirmed) await act('submit', (k, o) => api.submitStockIo(doc.id, k, o))
  }
  const cancel = async () => {
    const { confirmed, value } = await ask({
      title: `Batalkan dokumen ${doc.number}?`,
      consequence: 'Dokumen dibatalkan dan tidak diposting. Stok tidak berubah.',
      confirmLabel: 'Batalkan dokumen',
      cancelLabel: 'Kembali',
      tone: 'danger',
      input: { label: 'Alasan pembatalan (opsional)', maxLength: 500 },
    })
    if (!confirmed) return
    const note = value?.trim()
    await act('cancel', (k, o) => api.cancelStockIo(doc.id, note ? { note } : {}, k, o))
  }

  const isSubmitter = doc.submittedBy !== undefined && doc.submittedBy === user?.id
  return (
    <div className="space-y-5">
      <PageHeader
        title={doc.number}
        subtitle={doc.outletName ?? 'Outlet'}
        actions={
          <>
            <Button variant="secondary" icon={<ArrowLeft className="w-4 h-4" />} onClick={onBack}>Kembali ke Stok Masuk/Keluar</Button>
            <Button variant="secondary" icon={<Printer className="w-4 h-4" />} onClick={() => setPrinting(true)}>Cetak</Button>
            {doc.status === 'draft' && (
              <>
                <Button variant="secondary" icon={<Pencil className="w-4 h-4" />} onClick={() => onEdit(doc.id, doc.outletId)}>Ubah</Button>
                <Button icon={<Send className="w-4 h-4" />} loading={busy} onClick={() => void submit()}>Kirim</Button>
                <Button variant="danger" icon={<Ban className="w-4 h-4" />} loading={busy} onClick={() => void cancel()}>Batalkan</Button>
              </>
            )}
            {doc.status === 'pending_approval' && isSubmitter && (
              <Button variant="danger" icon={<Ban className="w-4 h-4" />} loading={busy} onClick={() => void cancel()}>Batalkan</Button>
            )}
          </>
        }
      />
      {err && <p className="text-sm text-danger">{err}</p>}
      {draftBackdated && <p className="text-sm font-bold text-warn-strong">{BACKDATED_HINT}</p>}
      <StockIoDetailBody doc={doc} />
      {printing && (
        <PrintSheet
          open
          title={`Stok Masuk/Keluar ${doc.number}`}
          subtitle={[
            doc.outletName ?? 'Outlet',
            `Tanggal transaksi: ${fmtDate(doc.transactionDate)}`,
            `Status: ${labelOf(STOCK_IO_STATUS, doc.status).label}`,
            doc.note ? `Catatan: ${doc.note}` : '',
          ].filter(Boolean).join(' · ')}
          onDone={() => setPrinting(false)}
        >
          <DocumentSheetTable rows={documentSheetRows(doc)} />
          <SheetFooter />
        </PrintSheet>
      )}
    </div>
  )
}
