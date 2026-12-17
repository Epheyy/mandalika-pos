import { useRef, useState } from 'react'
import type { StoreReturn } from '@mandalika/api'
import { variantLabel } from '@mandalika/types'
import { ArrowLeft, Ban, Check, ExternalLink, Pencil, Send, Truck, X } from 'lucide-react'
import { api } from '../../api'
import { useAuth } from '../../auth'
import { usePolledQuery } from '../../hooks/usePolledQuery'
import { newIdempotencyKey } from '../../lib/inventoryApproval'
import { STORE_RETURN_STATUS, storeReturnReasonLabel } from '../../lib/labels/storeReturn'
import { navigate } from '../../lib/router/navigate'
import type { NavUser } from '../../lib/navAccess'
import { useActiveOutletId } from '../../outlet'
import { TableSkeleton } from '../../components/Skeleton'
import { Button } from '../../ui/Button'
import { Card } from '../../ui/Card'
import { useConfirm } from '../../ui/ConfirmDialog'
import { MessageStrip } from '../../ui/MessageStrip'
import { PageHeader } from '../../ui/PageHeader'
import { StatusBadge } from '../../ui/StatusBadge'
import { notifyApprovalsChanged } from '../approvals/useApprovalCount'
import { EVENT_LABEL } from '../requisitions/requisitionStatus'
import { transferHash } from '../transfers/transferRoute'
import { StoreReturnCheckIn } from './StoreReturnCheckIn'
import { STORE_RETURN_CHAIN, fmtDateTime, storeReturnActions } from './storeReturnStatus'

function StatusChain({ status }: { status: StoreReturn['status'] }) {
  const at = STORE_RETURN_CHAIN.indexOf(status)
  if (at < 0) return null
  return (
    <ol className="stock-doc-steps" aria-label="Status retur">
      {STORE_RETURN_CHAIN.map((s, i) => (
        <li key={s} data-reached={i <= at} aria-current={i === at ? 'step' : undefined}>
          <span>{i + 1}</span>{STORE_RETURN_STATUS[s].label}
        </li>
      ))}
    </ol>
  )
}

/** The presentational part: header facts, lines (with Baik / Rusak / Hilang after check-in), linked transfer and the events. */
export function StoreReturnDetailBody({ ret, standalone = false }: { ret: StoreReturn; standalone?: boolean }) {
  const lines = ret.lines ?? []
  const counted = ret.status === 'checked_in'
  const heads = ['Produk', 'Ukuran', 'Jumlah', 'Alasan', 'Catatan', ...(counted ? ['Baik', 'Rusak', 'Hilang'] : [])]
  const t = ret.transfer
  return (
    <>
      <Card className="p-5 space-y-4">
        {standalone && <StatusChain status={ret.status} />}
        <div className="flex flex-wrap items-center justify-between gap-2">
          {standalone && <h2>Informasi retur</h2>}
          <StatusBadge map={STORE_RETURN_STATUS} value={ret.status} />
        </div>
        <dl className={standalone ? 'stock-doc-facts' : 'grid grid-cols-2 gap-4 text-sm'}>
          <div><dt className="text-ink-700">Outlet asal</dt><dd className="font-medium">{ret.outletName}</dd></div>
          <div><dt className="text-ink-700">Gudang tujuan</dt><dd className="font-medium">{ret.warehouseName}</dd></div>
          <div><dt className="text-ink-700">Dibuat oleh</dt><dd className="font-medium">{ret.createdByName ?? '—'}</dd></div>
          <div><dt className="text-ink-700">Dibuat pada</dt><dd className="font-medium">{fmtDateTime(ret.createdAt)}</dd></div>
        </dl>
        <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm text-ink-700">
          {ret.submittedAt && <span>Diajukan: {fmtDateTime(ret.submittedAt)}</span>}
          {ret.decidedAt && <span>Keputusan: {ret.decidedByName ?? '—'} · {fmtDateTime(ret.decidedAt)}</span>}
          {ret.sentAt && <span>Dikirim: {fmtDateTime(ret.sentAt)}</span>}
          {ret.checkedInAt && <span>Diterima gudang: {ret.checkedInByName ?? '—'} · {fmtDateTime(ret.checkedInAt)}</span>}
          {!standalone && <span>{ret.lineCount} baris · {ret.totalQty} unit</span>}
        </div>
        {ret.note && <p className="text-sm text-ink-700">Catatan: {ret.note}</p>}
        {ret.decisionNote && <p className="text-sm text-warn-strong">Catatan keputusan: {ret.decisionNote}</p>}
        {ret.checkInNote && <p className="text-sm text-warn-strong">Catatan gudang: {ret.checkInNote}</p>}
        {t && (
          <div className="flex flex-wrap items-center gap-3 text-sm">
            <span className="text-ink-700">Transfer:</span>
            <span className="font-mono font-bold text-ink-900">{t.transferNo}</span>
            {t.suratJalanNo && <span className="text-ink-700">SJ {t.suratJalanNo}</span>}
            {t.tandaTerimaNo && <span className="text-ink-700">TT {t.tandaTerimaNo}</span>}
            <Button size="sm" variant="secondary" icon={<ExternalLink className="w-3.5 h-3.5" />} onClick={() => void navigate(transferHash({ kind: 'detail', id: t.id }))}>
              Buka Transfer
            </Button>
          </div>
        )}
      </Card>

      <Card className={standalone ? 'stock-doc-lines' : 'p-5'}>
        {standalone && <h2 className="stock-doc-section">Barang retur ({ret.lineCount})</h2>}
        <table className="w-full" aria-label="Barang retur">
          <thead>
            <tr className="border-b border-paper-2 bg-paper-1">
              {heads.map((h) => (
                <th key={h} data-quantity={['Ukuran', 'Jumlah', 'Baik', 'Rusak', 'Hilang'].includes(h) ? '' : undefined} className="text-left px-4 py-2 text-xs font-black text-ink-700 uppercase tracking-wider">{h}</th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-paper-2">
            {lines.map((l) => (
              <tr key={l.id}>
                <td data-col-label="Produk" className="px-4 py-2 text-sm font-bold text-ink-900">{l.productName}</td>
                <td data-col-label="Ukuran" data-quantity="" className="px-4 py-2 text-sm text-ink-700">{variantLabel(l.variantSize)}</td>
                <td data-col-label="Jumlah" data-quantity="" className="px-4 py-2 text-sm text-ink-700">{l.qty}</td>
                <td data-col-label="Alasan" className="px-4 py-2 text-sm text-ink-700">{storeReturnReasonLabel(l.reasonCode)}</td>
                <td data-col-label="Catatan" className="px-4 py-2 text-sm text-ink-700">{l.note ?? '—'}</td>
                {counted && (
                  <>
                    <td data-col-label="Baik" data-quantity="" className="px-4 py-2 text-sm text-ink-700">{l.goodQty ?? 0}</td>
                    <td data-col-label="Rusak" data-quantity="" className="px-4 py-2 text-sm text-ink-700">{l.damagedQty ?? 0}</td>
                    <td data-col-label="Hilang" data-quantity="" className="px-4 py-2 text-sm text-ink-700">{l.missingQty ?? 0}</td>
                  </>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </Card>

      <Card className="p-5">
        {standalone ? <h2 className="mb-3">Riwayat</h2> : <h3 className="mb-3">Riwayat</h3>}
        {!ret.events?.length && <p className="text-sm text-ink-700">Belum ada riwayat.</p>}
        <ul className="space-y-2">
          {(ret.events ?? []).map((e) => (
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

interface StoreReturnDetailProps {
  id: string
  onBack: () => void
  onEdit: (r: StoreReturn) => void
}

/** Detail of one Retur ke Gudang with the actions the caller may take (the server decides; this only hides). */
export function StoreReturnDetail({ id, onBack, onEdit }: StoreReturnDetailProps) {
  const { user } = useAuth()
  const activeOutlet = useActiveOutletId()
  const ask = useConfirm()
  const q = usePolledQuery<StoreReturn>(() => api.getStoreReturn(id), [id])
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  // One Idempotency-Key per action until it succeeds: a retry of a failed or double-clicked action replays.
  const keys = useRef<Record<string, string>>({})

  const [recorded, setRecorded] = useState<{ before?: StoreReturn; updated: StoreReturn }>()
  // A successful write is authoritative even if the subsequent refresh fails.
  const ret = recorded && recorded.before === q.data ? recorded.updated : q.data
  const refresh = async (updated: StoreReturn) => {
    setRecorded({ before: q.data, updated })
    await q.refetch()
  }
  if (!ret || !user) {
    return (
      <div className="space-y-5">
        <PageHeader title="Retur ke Gudang" actions={<Button variant="secondary" icon={<ArrowLeft className="w-4 h-4" />} onClick={onBack}>Kembali</Button>} />
        <Card className="p-8">{q.error ? <MessageStrip tone="error">{q.error} <Button variant="secondary" onClick={() => void q.refetch()}>Coba lagi</Button></MessageStrip> : <TableSkeleton />}</Card>
      </div>
    )
  }

  const can = storeReturnActions(ret, user as unknown as NavUser & { id: string }, activeOutlet)

  const act = async (name: string, fn: (key: string) => Promise<StoreReturn>) => {
    const key = (keys.current[name] ??= newIdempotencyKey())
    setBusy(true)
    setErr(null)
    try {
      const updated = await fn(key)
      delete keys.current[name]
      notifyApprovalsChanged()
      await refresh(updated)
    } catch (e: unknown) {
      setErr(e instanceof Error ? e.message : 'Aksi gagal.')
    } finally {
      setBusy(false)
    }
  }

  const submit = async () => {
    const { confirmed } = await ask({
      title: `Ajukan retur ${ret.number}?`,
      consequence: 'Retur dikirim untuk disetujui dan tidak bisa diubah lagi.',
      confirmLabel: 'Ajukan',
    })
    if (confirmed) await act('submit', (k) => api.submitStoreReturn(ret.id, k))
  }
  const approve = async () => {
    const { confirmed, value } = await ask({
      title: `Setujui retur ${ret.number}?`,
      consequence: 'Stok belum berpindah. Stok outlet berkurang saat retur dikirim ke gudang.',
      confirmLabel: 'Setujui',
      input: { label: 'Catatan (opsional)', maxLength: 500 },
    })
    if (!confirmed) return
    const note = value?.trim()
    await act('approve:' + note, (k) => api.approveStoreReturn(ret.id, note ? { note } : {}, k))
  }
  const reject = async () => {
    const { confirmed, value } = await ask({
      title: `Tolak retur ${ret.number}?`,
      consequence: 'Retur ditolak dan tidak diproses. Stok tidak berubah.',
      confirmLabel: 'Tolak',
      cancelLabel: 'Kembali',
      tone: 'danger',
      input: { label: 'Catatan penolakan', required: true, maxLength: 500 },
    })
    if (confirmed) await act('reject:' + value?.trim(), (k) => api.rejectStoreReturn(ret.id, { note: (value ?? '').trim() }, k))
  }
  const send = async () => {
    const { confirmed } = await ask({
      title: `Kirim ${ret.totalQty} unit ke ${ret.warehouseName}?`,
      consequence: `Stok ${ret.outletName} berkurang ${ret.totalQty} unit sekarang.`,
      initialFocus: 'cancel',
      confirmLabel: 'Kirim ke gudang',
    })
    if (confirmed) await act('send', (k) => api.sendStoreReturn(ret.id, k))
  }
  const cancel = async () => {
    const afterSend = ret.status === 'sent'
    const { confirmed, value } = await ask({
      title: `Batalkan retur ${ret.number}?`,
      consequence: afterSend ? 'Barang yang sedang dikirim kembali ke stok outlet.' : 'Retur dibatalkan. Stok tidak berubah.',
      confirmLabel: 'Batalkan retur',
      cancelLabel: 'Kembali',
      tone: 'danger',
      input: { label: 'Alasan pembatalan (opsional)', maxLength: 500 },
    })
    if (!confirmed) return
    const note = value?.trim()
    await act('cancel:' + note, (k) => api.cancelStoreReturn(ret.id, note ? { note } : {}, k))
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title={ret.number}
        meta={`${ret.lineCount} baris · ${ret.totalQty} unit`}
        actions={
          <>
            <Button variant="secondary" icon={<ArrowLeft className="w-4 h-4" />} onClick={onBack}>Kembali</Button>
            {can.edit && <Button disabled={busy || !!q.error} variant="secondary" icon={<Pencil className="w-4 h-4" />} onClick={() => onEdit(ret)}>Ubah</Button>}
            {can.submit && <Button icon={<Send className="w-4 h-4" />} disabled={busy || !!q.error} onClick={() => void submit()}>Ajukan</Button>}
            {can.approve && <Button icon={<Check className="w-4 h-4" />} disabled={busy || !!q.error} onClick={() => void approve()}>Setujui</Button>}
            {can.reject && <Button variant="danger" icon={<X className="w-4 h-4" />} disabled={busy || !!q.error} onClick={() => void reject()}>Tolak</Button>}
            {can.send && <Button icon={<Truck className="w-4 h-4" />} disabled={busy || !!q.error} onClick={() => void send()}>Kirim ke gudang</Button>}
            {can.cancel && <Button variant="danger" icon={<Ban className="w-4 h-4" />} disabled={busy || !!q.error} onClick={() => void cancel()}>Batalkan</Button>}
          </>
        }
      />
      {err && <MessageStrip tone="error">{err}</MessageStrip>}
      {q.error && <MessageStrip tone="warning">Data terbaru gagal dimuat. <Button variant="secondary" onClick={() => void q.refetch()}>Coba lagi</Button></MessageStrip>}
      <StoreReturnDetailBody ret={ret} standalone />
      {can.checkIn && <StoreReturnCheckIn ret={ret} onDone={refresh} disabled={busy || !!q.error} />}
    </div>
  )
}
