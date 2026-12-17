import { useRef, useState } from 'react'
import type { StockRequisition } from '@mandalika/api'
import { variantLabel } from '@mandalika/types'
import { ArrowLeft, ExternalLink, Pencil, Send, Truck } from 'lucide-react'
import { api } from '../../api'
import { useAuth } from '../../auth'
import { usePolledQuery } from '../../hooks/usePolledQuery'
import { navigate } from '../../lib/router/navigate'
import { useActiveOutletId } from '../../outlet'
import { TableSkeleton } from '../../components/Skeleton'
import { Badge } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { Card } from '../../ui/Card'
import { Input, Select, Textarea } from '../../ui/Field'
import { quantityError } from './requisitionInput'
import { useStockDocumentGuard } from '../../hooks/useStockDocumentGuard'
import { MessageStrip } from '../../ui/MessageStrip'
import { useToast } from '../../ui/Toast'
import { useConfirm } from '../../ui/ConfirmDialog'
import { PageHeader } from '../../ui/PageHeader'
import { StatusBadge } from '../../ui/StatusBadge'
import { TRANSFER_STATUS } from '../../lib/labels/transfer'
import { requisitionConfirm, type RequisitionAction } from './requisitionConfirm'
import { transferHash } from '../transfers/transferRoute'
import {
  EVENT_LABEL, REQUISITION_CHAIN, REQUISITION_STATUS,
  canRefulfil, chainIndex, fmtDate, fmtDateTime,
} from './requisitionStatus'

interface RequisitionDetailProps {
  id: string
  onBack: () => void
  onEdit: (pb: StockRequisition) => void
}

/** Open the linked transfer on Inventori > Transfer. */
function openTransfer(transferId: string): void {
  void navigate(transferHash({ kind: 'detail', id: transferId }))
}

function StatusChain({ status }: { status: StockRequisition['status'] }) {
  const at = chainIndex(status)
  if (at < 0) return <Badge tone={REQUISITION_STATUS[status].tone}>{REQUISITION_STATUS[status].label}</Badge>
  return (
    <ol className="stock-doc-steps" aria-label="Status permintaan">
      {REQUISITION_CHAIN.map((s, i) => (
        <li key={s} aria-current={at === i ? 'step' : undefined} data-reached={i <= at}>
          <span aria-hidden>{i + 1}</span>{REQUISITION_STATUS[s].label}
        </li>
      ))}
    </ol>
  )
}

/** Detail of one Permintaan Barang: status chain, lines, linked transfer, history and the actions the caller may take. */
export function RequisitionDetail({ id, onBack, onEdit }: RequisitionDetailProps) {
  const { user } = useAuth()
  const activeOutlet = useActiveOutletId()
  const perms = user?.permissions ?? []
  const isAdmin = user?.role === 'admin'
  const canWarehouse = isAdmin || perms.includes('manage_inventory')
  const canRequest = isAdmin || perms.includes('request_stock')

  const q = usePolledQuery<StockRequisition>(() => api.getRequisition(id), [id, activeOutlet])
  const warehouses = usePolledQuery(() => (canWarehouse ? api.listWarehouses() : Promise.resolve([])), [canWarehouse], 600000)
  const [approved, setApproved] = useState<Record<string, string>>({})
  const [warehouseId, setWarehouseId] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  // Keep keys through the refresh so a stale screen cannot repeat a successful action.
  // A key is tied to the payload it was minted for: an action whose content changed (other quantities) gets a new key.
  const keys = useRef<Record<string, { key: string; signature: string }>>({})
  const ask = useConfirm()

  const toast = useToast()
  const lock = useRef(false)
  const [checkWarehouse, setCheckWarehouse] = useState(false)
  const [checkNote, setCheckNote] = useState(false)
  const pb = q.data
  const participant = !!pb && !!user && (pb.requestedBy === user.id || pb.submittedBy === user.id)
  const deciding = canWarehouse && !participant && pb?.status === 'submitted'
  const dirty = !!(warehouseId || note || Object.keys(approved).length)
  useStockDocumentGuard('permintaan', dirty && deciding, busy)
  if (!pb) {
    return (
      <div className="space-y-5">
        <PageHeader title="Permintaan Barang" actions={<Button variant="secondary" icon={<ArrowLeft className="w-4 h-4" />} onClick={onBack}>Kembali</Button>} />
        <Card className="p-8">{q.error ? <MessageStrip tone="error">Permintaan gagal dimuat. <Button variant="secondary" onClick={() => void q.refetch()}>Coba lagi</Button></MessageStrip> : <TableSkeleton />}</Card>
      </div>
    )
  }

  const items = pb.items ?? []
  const linkedTransferId = pb.transfer?.id
  const ownOutlet = canRequest && activeOutlet === pb.outletId
  const approvedFor = (itemId: string, requested: number) => approved[itemId] ?? String(requested)

  const lines = items.map(it => ({ itemId: it.id, approvedQty: Number(approvedFor(it.id, it.requestedQty)) }))
  const requested = items.reduce((sum, it) => sum + it.requestedQty, 0)
  const total = lines.reduce((sum, l) => sum + l.approvedQty, 0)
  const invalid = items.find(it => quantityError(approvedFor(it.id, it.requestedQty), it.requestedQty))
  const sources = (warehouses.data ?? []).filter(w => w.isActive !== false)
  const source = sources.find(w => w.id === warehouseId)
  const fulfil = canWarehouse && !participant && (pb.status === 'approved' || canRefulfil(pb))
  const success: Record<RequisitionAction, string> = {
    submit: 'Permintaan diajukan.', cancel: 'Permintaan dibatalkan.', approve: 'Permintaan disetujui.',
    reject: 'Permintaan ditolak.', fulfil: 'Draf transfer dibuat.',
  }

  const confirmThen = async (
    action: RequisitionAction,
    send: (key: string) => Promise<unknown>,
    signature = '',
  ) => {
    if (lock.current || q.error) return
    lock.current = true
    try {
      const answer = await ask(requisitionConfirm(action, {
        number: pb.number, refulfil: canRefulfil(pb), approvedUnits: total, warehouseName: source?.name,
      }))
      if (!answer.confirmed) return
      const kept = keys.current[action]
      const entry = kept?.signature === signature ? kept : { key: crypto.randomUUID(), signature }
      keys.current[action] = entry
      setBusy(true)
      setErr(null)
      await send(entry.key)
      setWarehouseId('')
      setNote('')
      setApproved({})
      toast({ message: success[action], tone: 'ok' })
      await q.refetch()
    } catch (e: unknown) {
      setErr(e instanceof Error ? e.message : 'Permintaan gagal diproses.')
      await q.refetch()
    } finally {
      lock.current = false
      setBusy(false)
    }
  }

  const approve = () => {
    setCheckNote(false)
    setCheckWarehouse(true)
    if (!source || warehouses.error) {
      document.getElementById('pb-source')?.focus()
      return
    }
    if (invalid) {
      document.getElementById('pb-approve-' + invalid.id)?.focus()
      return
    }
    if (!total) return setErr('Semua jumlah 0. Gunakan Tolak jika tidak ada barang yang disetujui.')
    const body = { warehouseId, items: lines, note: note.trim() || undefined }
    void confirmThen('approve', key => api.approveRequisition(pb.id, body, key), JSON.stringify(body))
  }
  const reject = () => {
    setCheckWarehouse(false)
    setCheckNote(true)
    setErr(null)
    if (!note.trim()) {
      document.getElementById('pb-note')?.focus()
      return
    }
    const body = { note: note.trim() }
    void confirmThen('reject', key => api.rejectRequisition(pb.id, body, key), JSON.stringify(body))
  }

  return (
    <div className="space-y-5">
      <PageHeader title={pb.number} subtitle={pb.outletName ?? 'Permintaan Barang'}
        actions={
          <>
            <Button variant="secondary" disabled={busy} icon={<ArrowLeft size={16} />} onClick={onBack}>Kembali</Button>
            {ownOutlet && (pb.status === 'draft' || pb.status === 'submitted') && (
              <Button variant="secondary" disabled={busy || !!q.error} onClick={() => void confirmThen('cancel', k => api.cancelRequisition(pb.id, k))}>Batalkan</Button>
            )}
            {ownOutlet && pb.status === 'draft' && (
              <>
                <Button variant="secondary" icon={<Pencil size={16} />} disabled={busy || !!q.error} onClick={() => onEdit(pb)}>Ubah</Button>
                <Button icon={<Send size={16} />} disabled={busy || !!q.error} onClick={() => void confirmThen('submit', k => api.submitRequisition(pb.id, k))}>Ajukan</Button>
              </>
            )}
            {fulfil && (
              <Button icon={<Truck size={16} />} disabled={busy || !!q.error}
                onClick={() => void confirmThen('fulfil', k => api.fulfilRequisition(pb.id, k), linkedTransferId)}>
                {canRefulfil(pb) ? 'Buat transfer ulang' : 'Buat transfer'}
              </Button>
            )}
          </>
        } />
      {q.error && <MessageStrip tone="error">Status belum dapat diperbarui. <Button variant="secondary" onClick={() => void q.refetch()}>Coba lagi</Button></MessageStrip>}
      {!deciding && err && <MessageStrip tone="error">{err}</MessageStrip>}
      {participant && canWarehouse && (pb.status === 'submitted' || pb.status === 'approved' || canRefulfil(pb)) && (
        <MessageStrip tone="info">Anda membuat atau mengajukan permintaan ini. Pengguna gudang lain perlu memprosesnya.</MessageStrip>
      )}
      <Card className="stock-doc-section space-y-5">
        <StatusChain status={pb.status} />
        <dl className="stock-doc-facts">
          <div><dt>Pemohon</dt><dd>{pb.requestedByName ?? '—'}</dd></div>
          <div><dt>Dibutuhkan pada</dt><dd>{fmtDate(pb.neededBy)}</dd></div>
          <div><dt>Diajukan</dt><dd>{fmtDateTime(pb.submittedAt)}</dd></div>
          {pb.warehouseName && <div><dt>Gudang sumber</dt><dd>{pb.warehouseName}</dd></div>}
          {pb.decidedAt && <div><dt>Keputusan</dt><dd>{pb.decidedByName ?? '—'} · {fmtDateTime(pb.decidedAt)}</dd></div>}
        </dl>
        {pb.note && <p className="text-sm"><span className="text-ink-700">Catatan pemohon · </span>{pb.note}</p>}
        {pb.decisionNote && <p className="text-sm"><span className="text-ink-700">Catatan gudang · </span>{pb.decisionNote}</p>}
        {pb.transfer && (
          <div className="flex flex-wrap items-center gap-3 border-t border-paper-2 pt-4 text-sm">
            <strong>{pb.transfer.transferNo}</strong>
            <StatusBadge map={TRANSFER_STATUS} value={pb.transfer.status} />
            {canWarehouse && <Button variant="secondary" icon={<ExternalLink size={16} />} onClick={() => linkedTransferId && openTransfer(linkedTransferId)}>Buka transfer</Button>}
          </div>
        )}
      </Card>
      <Card className="stock-doc-lines">
        <div className="stock-doc-section space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2>Barang diminta ({items.length})</h2>
            <span className="text-sm text-ink-700">{requested.toLocaleString('id-ID')} unit</span>
          </div>
          {deciding && <>
            {warehouses.error && <MessageStrip tone="error">Daftar gudang gagal dimuat. <Button variant="secondary" onClick={() => void warehouses.refetch()}>Coba lagi</Button></MessageStrip>}
            {!warehouses.loading && !warehouses.error && !sources.length && <MessageStrip tone="warning">Belum ada gudang aktif untuk memenuhi permintaan.</MessageStrip>}
            <div className="max-w-sm">
              <Select id="pb-source" label="Gudang sumber" value={warehouseId} disabled={busy || warehouses.loading}
                error={checkWarehouse && !source ? 'Pilih gudang aktif untuk menyetujui permintaan.' : undefined}
                onChange={e => { setWarehouseId(e.target.value); setErr(null) }}>
                <option value="">{warehouses.loading ? 'Memuat gudang…' : 'Pilih gudang'}</option>
                {sources.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}
              </Select>
            </div>
          </>}
        </div>
        <table aria-label="Rincian barang">
          <thead><tr>
            <th>Produk / SKU</th><th className="stock-doc-num">Ukuran</th><th className="stock-doc-num">Diminta</th>
            <th className="stock-doc-num">Disetujui</th>{pb.transfer && <th className="stock-doc-num">Di transfer</th>}
          </tr></thead>
          <tbody>
            {items.map(it => {
              const value = approvedFor(it.id, it.requestedQty)
              const differs = it.transferQty != null && it.transferQty !== it.approvedQty
              return (
                <tr key={it.id}>
                  <td><strong>{it.productName ?? it.productId}</strong><span className="block text-xs text-ink-700">{it.sku}</span>{it.note && <p>{it.note}</p>}</td>
                  <td className="stock-doc-num" data-col-label="Ukuran">{variantLabel(it.variantSize)}</td>
                  <td className="stock-doc-num" data-col-label="Diminta">{it.requestedQty}</td>
                  <td className="stock-doc-num" data-col-label="Disetujui">
                    {deciding ? (
                      <Input id={'pb-approve-' + it.id} inputMode="numeric" value={value} readOnly={busy}
                        aria-label={`Jumlah disetujui ${it.productName} ${it.variantSize}`} error={quantityError(value, it.requestedQty)}
                        onChange={e => { const qty = e.target.value; setApproved(m => ({ ...m, [it.id]: qty })); setErr(null) }} />
                    ) : (it.approvedQty ?? '—')}
                  </td>
                  {pb.transfer && (
                    <td className="stock-doc-num" data-col-label="Di transfer">
                      {it.transferQty ?? ((it.approvedQty ?? 0) > 0 ? <span className="text-warn-strong">Tidak ada di transfer</span> : '—')}
                      {differs && <span className="block text-xs text-warn-strong">Berbeda dari persetujuan</span>}
                    </td>
                  )}
                </tr>
              )
            })}
          </tbody>
        </table>
        {deciding && (
          <div className="stock-doc-section border-t border-paper-2">
            <Textarea id="pb-note" label="Catatan gudang" onFocus={e => e.currentTarget.scrollIntoView({ block: 'nearest' })} rows={2} hint="Wajib diisi untuk menolak permintaan." value={note}
              readOnly={busy} error={checkNote && !note.trim() ? 'Isi alasan penolakan.' : undefined}
              onChange={e => { setNote(e.target.value); setErr(null) }} />
          </div>
        )}
      </Card>
      <Card className="stock-doc-section">
        <h2 className="mb-3">Riwayat</h2>
        <ul className="space-y-3">
          {(pb.events ?? []).map(e => (
            <li key={e.id} className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-ink-700">
              <time className="w-40 tabular-nums" dateTime={e.at}>{fmtDateTime(e.at)}</time>
              <strong className="text-ink-900">{EVENT_LABEL[e.action] ?? e.action}</strong>
              <span>{e.actorName ?? '—'}</span>{e.note && <span>{e.note}</span>}
            </li>
          ))}
        </ul>
      </Card>
      {deciding && <div className="stock-doc-footer" aria-busy={busy}>
        {err && <p role="alert" className="basis-full text-sm text-danger">{err}</p>}
        <span className="mr-auto text-sm" aria-live="polite">
          {invalid ? 'Periksa jumlah yang disetujui' : `Akan disetujui · ${total.toLocaleString('id-ID')} dari ${requested.toLocaleString('id-ID')} unit`}
        </span>
        <Button variant="secondary" aria-disabled={busy} disabled={!!q.error} onClick={reject}>Tolak</Button>
        <Button aria-disabled={busy} disabled={!!q.error} onClick={approve}>{busy ? 'Memproses…' : 'Setujui'}</Button>
      </div>}
    </div>
  )
}
