import { useRef, useState } from 'react'
import type { FreshGuard } from './useFreshOrder'
import type { Order } from '@mandalika/api'
import { ApiError } from '@mandalika/api'
import { variantLabel } from '@mandalika/types'
import { api } from '../../api'
import { BRAND } from '../../lib/brand'
import { isSplitOrder, payoutChoices } from '../../lib/splitPayment'
import { Button } from '../../ui/Button'
import { Select, Textarea } from '../../ui/Field'
import { Modal } from '../../ui/Modal'
import { MessageStrip } from '../../ui/MessageStrip'
import { useToast } from '../../ui/Toast'
import { OrderRefundSection } from './OrderRefundSection'
import { forgetUnknownRefund, refundUuid, rememberUnknownRefund, unknownRefund } from './refundAttempts'
import {
  EMPTY_SELECTION, REASON_PRESETS, currentSelection, buildReason, canPartialRefundStatus, estimateRefund, isUncertainRefundStatus, lineLockReason,
  orderRefundSignature, refundErrorMessage, remainingQty, remainingRefundable, selectionToItems, setLineQty, type Selection,
} from './refundSelection'

const money = (n: number) => BRAND.currency.format(n)

interface Props {
  order: Order
  onBack: () => void
  /** Configured payment methods, to label the payout chips. */
  methods?: ReadonlyArray<{ id: string; label: string; isCash?: boolean | null; isEnabled?: boolean }>
  /** Holds every step towards a send until the order is known to be current. */
  guard: FreshGuard
  /** Called after a successful refund, or after a 409 so the caller reloads the order and list. */
  onDone: (result?: { completed: boolean }) => Promise<void> | void
}

/** Admin per-line refund (D-47). Legacy orders (lines without lineNo) only get the whole-order refund,
 *  and only while there is no earlier refund. */
export function AdminRefundForm({ order, methods, guard, onDone, onBack }: Props) {
  const toast = useToast()
  const [picked0, setSel] = useState<Selection>(EMPTY_SELECTION)
  const [code, setCode] = useState('')
  const [text, setText] = useState('')
  const [confirming, setConfirming] = useState(false)
  // Payout chip of a split order; null = the D-56 default (cash if the sale had cash, else the largest line).
  const [payoutPick, setPayoutPick] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  // A refund was sent and its result never arrived: it may or may not have been saved.
  const [resultUnknown, setResultUnknown] = useState(() => !!unknownRefund(order.id))
  // The quantities and status the person last worked with (see FreshGuard.ensure).
  const seen = useRef(orderRefundSignature(order))
  // Replay key: one uuid per confirmed attempt, reused when the same selection+reason is retried.
  const attempt = useRef<{ key: string; uuid: string } | null>(null)

  if (!canPartialRefundStatus(order.status)) return null

  const legacy = order.items.some((i) => i.lineNo == null)
  const hadRefund = (order.refunds ?? []).length > 0 || order.status === 'partially_refunded'
  if (legacy && hadRefund) return null

  // Single-method orders pay out in the sale's method: no choice, nothing extra is sent.
  // The chips wait for the configured methods (the default depends on which are cash). Only an explicit pick is
  // sent; an untouched form sends nothing, so the server applies its own default and records it as such.
  const choices = methods && isSplitOrder(order) ? payoutChoices(order, methods) : null
  const shown = choices && choices.options.length > 0 ? (payoutPick ?? choices.defaultId) : ''
  const payout = payoutPick ?? ''
  const payoutLabel = choices?.options.find((c) => c.id === shown)?.label ?? shown
  // Against the latest order data the picks are cut to what is still available, or dropped after an unknown result (the typed reason is untouched).
  const sel = currentSelection(order.items, picked0, resultUnknown)
  const picked = selectionToItems(sel)
  const reasonRes = buildReason(code, text)
  // A legacy order has no lines to pick: the whole order is refunded.
  const readyItems = legacy || picked.length > 0
  const rawEstimate = legacy ? order.total : estimateRefund(order.items, sel)
  const remaining = remainingRefundable(order)
  const estimate = remaining === null ? rawEstimate : Math.min(rawEstimate, remaining)

  // A copy the list no longer confirms is loaded again first; if it changed, the person looks at the new numbers.
  const checkFresh = async (): Promise<boolean> => {
    const { state, signature } = await guard.ensure(seen.current)
    seen.current = signature
    if (state === 'ok') return true
    setConfirming(false)
    if (state === 'failed') setErr('Data transaksi terbaru gagal dimuat. Tidak ada yang dikirim. Coba lagi.')
    else if (resultUnknown) {
      setSel(EMPTY_SELECTION)
      setErr('Transaksi berubah: refund sebelumnya mungkin sudah tersimpan. Pilihan item dikosongkan. Periksa daftar refund di atas, lalu pilih lagi bila perlu.')
    } else setErr('Transaksi berubah. Periksa jumlah yang tersedia, lalu lanjutkan lagi.')
    return false
  }

  const askConfirm = async () => {
    if (guard.blocked) return
    if (!(await checkFresh())) return
    if (!readyItems) { setErr('Pilih minimal satu item untuk di-refund'); return }
    if (!reasonRes.ok) { setErr(reasonRes.error); return }
    setErr(null)
    setConfirming(true)
  }

  const submit = async () => {
    if (!reasonRes.ok || guard.blocked) return
    setBusy(true)
    if (!(await checkFresh())) { setBusy(false); return }
    const key = JSON.stringify([legacy ? null : picked, reasonRes.reasonCode, reasonRes.reason, payout])
    const prior = unknownRefund(order.id)
    const sentAgainst = seen.current
    const uuid = refundUuid(prior, key, sentAgainst, () => (attempt.current?.key === key ? attempt.current.uuid : crypto.randomUUID()))
    attempt.current = { key, uuid }
    // Recorded before the request, so leaving the page and coming back while it runs finds the same key.
    rememberUnknownRefund(order.id, { uuid, key, signature: sentAgainst })
    try {
      await api.refundOrder(order.id, reasonRes.reason, {
        reasonCode: reasonRes.reasonCode,
        ...(legacy ? {} : { items: picked }),
        clientRefundUuid: uuid,
        ...(payout ? { payoutMethod: payout } : {}),
      })
      forgetUnknownRefund(order.id)
      // With the key of an unknown refund the server may have answered with that first refund and paid nothing new.
      toast(prior?.uuid === uuid
        ? { tone: 'warn', message: `Refund struk ${order.orderNumber} tercatat, mungkin dari kiriman sebelumnya. Cek jumlahnya sebelum menyerahkan uang.` }
        : { tone: 'ok', message: `Refund untuk struk ${order.orderNumber} berhasil dicatat.` })
      onBack()
      await onDone({ completed: true })
    } catch (e: unknown) {
      const status = e instanceof ApiError ? e.status : 0
      setConfirming(false)
      setErr(refundErrorMessage(status, e instanceof Error ? e.message : ''))
      // Choose again after both: what is left may already include this refund. `attempt` stays, so choosing the same
      // items with the same reason is still the same attempt and the server answers it without paying twice.
      if (status === 409 || isUncertainRefundStatus(status)) setSel(EMPTY_SELECTION)
      if (isUncertainRefundStatus(status)) setResultUnknown(true)
      else if (prior) rememberUnknownRefund(order.id, prior) // refused: an earlier unknown refund stays unknown
      else forgetUnknownRefund(order.id)
      // The order is loaded again here, so "data transaksi dimuat ulang" is true; a failed load keeps every send held.
      if (status === 409 || isUncertainRefundStatus(status)) {
        const [fresh] = await Promise.all([guard.refresh(), onDone()])
        if (fresh) seen.current = orderRefundSignature(fresh)
        else if (isUncertainRefundStatus(status)) setErr('Hasil refund belum pasti dan data transaksi belum bisa dimuat. Jangan refund ulang sebelum datanya tampil.')
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-4">
      {resultUnknown && (
        <div className="space-y-2">
          {!err && <MessageStrip tone="warning">Refund sebelumnya belum pasti tersimpan. Periksa daftar refund sebelum mengirim lagi.</MessageStrip>}
          {hadRefund ? <OrderRefundSection order={order} methods={methods} /> : <p className="text-sm text-ink-700">Belum ada refund tercatat.</p>}
        </div>
      )}
      {legacy ? (
        <p className="text-xs text-warn-strong">Transaksi lama tanpa nomor baris: hanya bisa refund seluruh transaksi ({money(order.total)}).</p>
      ) : (
        <div className="space-y-1.5">
          <p className="text-base font-semibold text-ink-900">Pilih item yang di-refund</p>
          {order.items.map((it) => {
            if (it.lineNo == null) return null
            const lineNo = it.lineNo
            const lock = lineLockReason(it, order.items)
            const max = remainingQty(it)
            const qty = sel[lineNo] ?? 0
            const label = `${it.productName}${variantLabel(it.variantSize) ? ` ${variantLabel(it.variantSize)}` : ''}`
            return (
              <div key={lineNo} className="flex flex-wrap items-center justify-between gap-2 text-sm py-2 border-b border-paper-2">
                <div className="min-w-0">
                  <p className="text-ink-900 font-medium">{label}</p>
                  <p className="text-xs text-ink-700" data-testid="refund-available">Tersedia {max} dari {it.quantity}</p>
                  {it.refundGroup && !lock && <p className="text-xs text-ink-500">Satu paket: dipilih bersama</p>}
                  {lock && <p className="text-xs text-warn-strong">{lock}</p>}
                </div>
                <div className="ml-auto flex items-center gap-1 flex-shrink-0">
                  <Button variant="secondary" size="sm" aria-label={`Kurangi ${label}`} disabled={!!lock || qty <= 0}
                    onClick={() => setSel(setLineQty(order.items, sel, lineNo, qty - 1))}>-</Button>
                  <span className="w-8 text-center font-bold" aria-label={`Jumlah ${label}`}>{qty}</span>
                  <Button variant="secondary" size="sm" aria-label={`Tambah ${label}`} disabled={!!lock || qty >= max}
                    onClick={() => setSel(setLineQty(order.items, sel, lineNo, qty + 1))}>+</Button>
                </div>
              </div>
            )
          })}
          <p className="text-xs text-ink-500">Tas hadiah tidak ikut direfund</p>
        </div>
      )}
      <div className="rounded-md bg-paper-1 p-4 text-sm space-y-1">
        <div className="flex flex-wrap justify-between gap-1 font-semibold text-brand-strong" aria-live="polite">
          <span>Estimasi refund</span><span>{money(estimate)}</span>
        </div>
        {remaining !== null && <p className="text-xs text-ink-700">Batas refund {money(remaining)}</p>}
      </div>
      <Select label="Alasan refund *" aria-required="true" value={code} onChange={(e) => setCode(e.target.value)}>
        <option value="">Pilih alasan...</option>
        {REASON_PRESETS.map((p) => <option key={p.code} value={p.code}>{p.label}</option>)}
      </Select>
      {choices && choices.options.length > 0 && (
        <div className="space-y-1.5" role="radiogroup" aria-label="Dikembalikan lewat">
          <p className="font-medium text-ink-700">Dikembalikan lewat</p>
          <div className="flex flex-wrap gap-2">
            {choices.options.map((c) => (
              <Button key={c.id} variant={c.id === shown ? 'primary' : 'secondary'} size="sm" role="radio" aria-checked={c.id === shown}
                onClick={() => setPayoutPick(c.id)}>
                {c.label}
              </Button>
            ))}
          </div>
          <p className="text-xs text-ink-500">Transaksi ini dibayar dengan beberapa metode. Pilih metode untuk mengembalikan uang; satu refund satu metode.</p>
        </div>
      )}
      {code === 'lainnya' && (
        <Textarea label="Tuliskan alasan *" aria-required="true" value={text} onChange={(e) => setText(e.target.value)} rows={2} />
      )}
      {err && <p role="alert" className="text-sm text-danger">{err}</p>}
      <div className="flex gap-2">
        <Button variant="secondary" className="flex-1" onClick={onBack}>Batal</Button>
        <Button variant="primary" className="flex-1" disabled={guard.blocked} onClick={() => void askConfirm()}>Lanjut</Button>
      </div>
      <Modal
        open={confirming}
        onClose={() => { if (!busy) setConfirming(false) }}
        title="Konfirmasi refund"
        size="sm"
        footer={
          <div className="flex gap-2 w-full">
            <Button variant="secondary" className="flex-1" disabled={busy} onClick={() => setConfirming(false)}>Batal</Button>
            <Button variant="danger" className="flex-1" loading={busy} disabled={guard.blocked} onClick={() => void submit()}>Refund</Button>
          </div>
        }
      >
        <div className="space-y-2 text-sm">
          {!legacy && <p className="font-semibold">Struk {order.orderNumber}</p>}
          {legacy ? (
            <p>Seluruh transaksi {order.orderNumber} akan di-refund.</p>
          ) : (
            <ul className="space-y-0.5">
              {picked.map((p) => {
                const it = order.items.find((i) => i.lineNo === p.lineNo)
                return <li key={p.lineNo}>{it?.productName ?? `Baris ${p.lineNo}`}{it && variantLabel(it.variantSize) ? ` ${variantLabel(it.variantSize)}` : ''} ×{p.quantity}</li>
              })}
            </ul>
          )}
          <p className="font-bold">Perkiraan jumlah refund {money(estimate)}</p>
          {reasonRes.ok && <p data-testid="refund-reason">Alasan: {reasonRes.reason}</p>}
          {shown && <p>Dikembalikan lewat {payoutLabel}</p>}
          <p className="text-xs text-ink-700">Server menghitung jumlah pastinya dan membatasinya pada sisa yang bisa direfund.</p>
        </div>
      </Modal>
    </div>
  )
}
