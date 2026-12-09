import { useRef, useState } from 'react'
import type { Transfer } from '@mandalika/api'
import { variantLabel } from '@mandalika/types'
import { ArrowLeft, Send, Ban, PackageCheck } from 'lucide-react'
import { api } from '../../api'
import { usePolledQuery } from '../../hooks/usePolledQuery'
import { TableSkeleton } from '../../components/Skeleton'
import { newIdempotencyKey } from '../../lib/inventoryApproval'
import { TRANSFER_STATUS } from '../../lib/labels/transfer'
import { Button } from '../../ui/Button'
import { Card } from '../../ui/Card'
import { ConfirmDialog } from '../../ui/ConfirmDialog'
import { PageHeader } from '../../ui/PageHeader'
import { StatusBadge } from '../../ui/StatusBadge'
import { storeReturnHash } from '../storereturns/storeReturnRoute'
import { navigate } from '../../lib/router/navigate'
import { transferLockedByReturn, transferReturnBanner } from './transferReturn'
import { ReceiveModal } from './ReceiveModal'
import { SuratJalanPanel } from './SuratJalanPanel'
import {
  TRANSFER_CHANGED_MESSAGE,
  isIdempotencyConflict,
  transferActionError,
  transferChangedSince,
  transferConfirmCopy,
  transferSnapshot,
  type TransferAction,
  type TransferConfirmCopy,
  type TransferSnapshot,
} from './transferAction'

/** What the open dialog asked: the copy and the transfer state it described are frozen at the moment it opened. */
interface Asking {
  action: TransferAction
  opened: TransferSnapshot
  copy: TransferConfirmCopy
}

interface TransferDetailProps {
  id: string
  onBack: () => void
}

export function TransferDetail({ id, onBack }: TransferDetailProps) {
  const q = usePolledQuery<Transfer>(() => api.getTransfer(id), [id])
  const t = q.data
  const [receiving, setReceiving] = useState(false)
  const [asking, setAsking] = useState<Asking | null>(null)
  const [busy, setBusy] = useState(false)
  const [dialogError, setDialogError] = useState<string | null>(null)
  // One Idempotency-Key per dialog open: a retry inside the same dialog replays the write, a new open is a new action.
  const keyRef = useRef<string | null>(null)
  // Set synchronously so a fast double-click cannot start a second call before `busy` re-renders.
  const inFlight = useRef(false)

  const ask = (action: TransferAction, current: Transfer) => {
    keyRef.current = newIdempotencyKey()
    setDialogError(null)
    setAsking({ action, opened: transferSnapshot(current), copy: transferConfirmCopy(action, current) })
  }
  const dismiss = () => {
    if (inFlight.current) return
    keyRef.current = null
    setAsking(null)
    setDialogError(null)
  }
  const confirm = async () => {
    const key = keyRef.current
    if (inFlight.current || !asking || !t || !key) return
    inFlight.current = true
    setBusy(true)
    setDialogError(null)
    try {
      // The write carries only the transfer id, so check against the server's current copy right before it:
      // another user may have sent, cancelled or edited the transfer while this dialog was open.
      const fresh = await api.getTransfer(t.id)
      if (transferChangedSince(asking.opened, fresh)) {
        setDialogError(TRANSFER_CHANGED_MESSAGE)
        await q.refetch()
        return
      }
      if (asking.action === 'send') await api.sendTransfer(t.id, key)
      else await api.cancelTransfer(t.id, key)
      keyRef.current = null
      setAsking(null)
      await q.refetch()
    } catch (e: unknown) {
      setDialogError(transferActionError(e))
      // The write is already recorded: show the current state behind the dialog.
      if (isIdempotencyConflict(e)) void q.refetch()
    } finally {
      inFlight.current = false
      setBusy(false)
    }
  }

  if (!t) {
    return (
      <div className="space-y-5">
        <PageHeader title="Transfer" actions={<Button variant="secondary" icon={<ArrowLeft className="w-4 h-4" />} onClick={onBack}>Kembali ke Transfer</Button>} />
        <Card className="p-8"><TableSkeleton /></Card>
      </div>
    )
  }
  const copy = asking?.copy ?? null
  // A transfer of a Retur ke Gudang is received and cancelled through the Retur (the server refuses both here with 409).
  const locked = transferLockedByReturn(t)

  return (
    <div className="space-y-5">
      <PageHeader
        title={t.transferNo}
        subtitle={`${t.source.name} → ${t.dest.name}`}
        actions={
          <>
            <Button variant="secondary" icon={<ArrowLeft className="w-4 h-4" />} onClick={onBack}>
              Kembali ke Transfer
            </Button>
            {t.status === 'draft' && (
              <Button icon={<Send className="w-4 h-4" />} onClick={() => ask('send', t)}>
                Kirim
              </Button>
            )}
            {!locked && t.status === 'in_transit' && (
              <Button
                variant={t.dest.kind === 'outlet' ? 'secondary' : 'primary'}
                icon={<PackageCheck className="w-4 h-4" />}
                onClick={() => setReceiving(true)}
              >
                {t.dest.kind === 'outlet' ? 'Terima paksa' : 'Terima'}
              </Button>
            )}
            {!locked && (t.status === 'draft' || t.status === 'in_transit') && (
              <button
                type="button"
                onClick={() => ask('cancel', t)}
                className="inline-flex h-10 items-center gap-2 rounded-xl px-4 text-sm font-bold text-danger hover:bg-danger-bg focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-strong/50"
              >
                <Ban className="h-4 w-4" aria-hidden="true" />
                Batalkan
              </button>
            )}
          </>
        }
      />

      {t.storeReturn && (
        <Card className="p-4 flex flex-wrap items-center gap-3 text-sm text-ink-700">
          <span>{transferReturnBanner(t.storeReturn.number)}</span>
          <Button
            size="sm" variant="secondary"
            onClick={() => void navigate(storeReturnHash({ kind: 'detail', id: t.storeReturn!.id }))}
          >
            Buka Retur
          </Button>
        </Card>
      )}

      {t.suratJalanNo && <SuratJalanPanel transfer={t} />}

      <Card className="p-5">
        <div className="flex items-center gap-3 mb-4">
          <StatusBadge map={TRANSFER_STATUS} value={t.status} />
          {t.note && <span className="text-sm text-gray-500">{t.note}</span>}
        </div>
        {t.discrepancyReason && (
          <p className="text-sm text-warn-strong mb-3">Selisih: {t.discrepancyReason}</p>
        )}
        <table className="w-full">
          <thead>
            <tr className="border-b border-gray-100 bg-gray-50">
              {['Produk', 'Ukuran', 'Dikirim', 'Diterima', 'Selisih'].map((h) => (
                <th key={h} className="text-left px-4 py-2 text-xs font-black text-gray-400 uppercase tracking-wider">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-50">
            {t.items.map((it) => (
              <tr key={`${it.productId}|${it.variantSize}`}>
                <td className="px-4 py-2 text-sm font-bold text-gray-900">{it.productName}</td>
                <td className="px-4 py-2 text-sm text-gray-500">{variantLabel(it.variantSize)}</td>
                <td className="px-4 py-2 text-sm text-gray-500">{it.sentQty}</td>
                <td className="px-4 py-2 text-sm text-gray-500">{it.receivedQty ?? '—'}</td>
                <td className="px-4 py-2 text-sm">
                  {it.difference == null ? (
                    '—'
                  ) : (
                    <span className={it.difference < 0 ? 'text-danger' : it.difference > 0 ? 'text-warn-strong' : 'text-ink-500'}>
                      {it.difference > 0 ? `+${it.difference}` : it.difference}
                    </span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>

      {receiving && (
        <ReceiveModal
          transfer={t}
          onClose={() => setReceiving(false)}
          onDone={() => q.refetch()}
        />
      )}

      <ConfirmDialog
        open={copy !== null}
        title={copy?.title ?? ''}
        consequence={copy?.consequence ?? ''}
        confirmLabel={copy?.confirmLabel ?? ''}
        cancelLabel={copy?.cancelLabel}
        tone={copy?.tone}
        busy={busy}
        error={dialogError}
        onConfirm={() => void confirm()}
        onCancel={dismiss}
      />
    </div>
  )
}
