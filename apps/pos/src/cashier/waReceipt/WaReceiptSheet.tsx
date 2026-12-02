import { useEffect, useRef, useState } from 'react'
import type { Api, ReceiptLink } from '@mandalika/api'
import { api as realApi } from '../../api'
import { Sheet } from '../../components/ui/Sheet'
import { Button } from '../../components/ui/Button'
import { WA_NOT_SYNCED, WA_OFFLINE, createWaLink, openWhatsApp, waRecipientArgs, type WaRecipientMode, type WaTarget } from './sendWaReceipt'

interface Props {
  open: boolean
  onClose: () => void
  target: WaTarget
  /** Phone prefilled from the customer (editable); '' for a Riwayat order. */
  initialPhone: string
  /** Name shown under "Nomor pelanggan (tersimpan)" (Riwayat order). */
  customerName?: string | null
  /** The order has a customer: a blank phone is allowed and the server uses the stored number (Riwayat). */
  allowEmptyPhone: boolean
  isOnline: boolean
  /** The server has this sale. A just-made sale is synced only after the engine flushed it. */
  isSynced: boolean
  /** The engine's public flush (useOfflineData.flush); asked for when the sale is not synced yet. */
  flush: () => void
  deviceId?: string
  /** Test seam; defaults to the app's api client. */
  api?: Pick<Api, 'createReceiptLink'>
}

/** Online-only: the server builds the WhatsApp link, the cashier presses "Buka WhatsApp", then Kirim inside WhatsApp. */
export function WaReceiptSheet({ open, onClose, target, initialPhone, customerName, allowEmptyPhone, isOnline, isSynced, flush, deviceId, api = realApi }: Props) {
  const [phone, setPhone] = useState(initialPhone)
  // Riwayat order with a customer: send to the stored number unless the cashier picks "Nomor lain".
  const hasStoredOption = allowEmptyPhone && !initialPhone.trim()
  const [mode, setMode] = useState<WaRecipientMode>(hasStoredOption ? 'stored' : 'typed')
  const phoneRef = useRef<HTMLInputElement>(null)
  const focusPhone = useRef(false)
  const [link, setLink] = useState<ReceiptLink | null>(null)
  const [opened, setOpened] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [retryable, setRetryable] = useState(false)

  useEffect(() => {
    if (mode === 'typed' && focusPhone.current) phoneRef.current?.focus()
  }, [mode])

  const chooseMode = (next: WaRecipientMode) => {
    if (next === mode) return
    focusPhone.current = true
    setMode(next)
    setLink(null)
    setOpened(false)
    setError(null)
    setRetryable(false)
  }

  const create = async () => {
    if (busy) return
    setError(null)
    setRetryable(false)
    if (isOnline && !isSynced) {
      flush()
      setError(WA_NOT_SYNCED)
      setRetryable(true)
      return
    }
    setBusy(true)
    const r = await createWaLink(api, target, { isOnline, ...waRecipientArgs(mode, phone), deviceId })
    setBusy(false)
    if (r.ok) {
      setLink(r.link)
      setOpened(false)
      return
    }
    if (r.storedRefused) {
      // A refused Kirim ulang must not leave the old link and its "Dikirim ke" row beside the empty number field.
      focusPhone.current = true
      setMode('typed')
      setLink(null)
      setOpened(false)
    }
    if (r.notSynced) flush()
    setError(r.error)
    setRetryable(r.notSynced)
  }

  const showError = !isOnline ? WA_OFFLINE : error
  return (
    <Sheet open={open} onClose={onClose} variant="center" z={70} title="Kirim struk via WhatsApp" testId="wa-receipt-sheet">
      <div className="px-5 pb-5 pt-3 space-y-3">
        {hasStoredOption && (
          <fieldset className={`space-y-2 ${!isOnline || busy ? 'opacity-50' : ''}`} disabled={!isOnline || busy}>
            <legend className="block text-xs text-ink-700 font-semibold mb-1">Kirim ke</legend>
            <label className={`press min-h-11 rounded-control border px-3 py-2 flex items-start gap-3 cursor-pointer focus-within:ring-2 focus-within:ring-brand-strong focus-within:ring-offset-2 ${mode === 'stored' ? 'bg-brand-strong text-on-brand border-brand-strong' : 'surface-card text-ink-700'}`}>
              <input type="radio" name="wa-recipient" value="stored" checked={mode === 'stored'} onChange={() => chooseMode('stored')} className="mt-0.5 size-4 accent-current" />
              <span className="text-sm font-semibold">
                Nomor pelanggan (tersimpan)
                {customerName && <span className="block text-xs font-normal opacity-80">{customerName}</span>}
              </span>
            </label>
            <label className={`press min-h-11 rounded-control border px-3 py-2 flex items-start gap-3 cursor-pointer focus-within:ring-2 focus-within:ring-brand-strong focus-within:ring-offset-2 ${mode === 'typed' ? 'bg-brand-strong text-on-brand border-brand-strong' : 'surface-card text-ink-700'}`}>
              <input type="radio" name="wa-recipient" value="typed" checked={mode === 'typed'} onChange={() => chooseMode('typed')} className="mt-0.5 size-4 accent-current" />
              <span className="text-sm font-semibold">
                Nomor lain
              </span>
            </label>
          </fieldset>
        )}
        {mode === 'typed' && (
          <div>
            <label htmlFor="wa-phone" className="block text-xs text-ink-700 font-semibold mb-1">Nomor WhatsApp</label>
            <input id="wa-phone" ref={phoneRef} type="text" inputMode="tel" autoComplete="off" value={phone} disabled={!isOnline || busy}
              placeholder="0812 3456 7890"
              onChange={(e) => { setPhone(e.target.value); setLink(null); setOpened(false); setError(null) }}
              className="w-full min-h-11 surface-card rounded-control px-3 text-sm text-ink-900 focus:outline-none focus:ring-2 focus:ring-brand-strong disabled:opacity-50" />
          </div>
        )}

        {showError && <p className="text-sm font-semibold text-warn-strong bg-warn-bg rounded-control px-3 py-2" role="alert">{showError}</p>}

        {!link ? (
          <Button fullWidth disabled={!isOnline || busy} onClick={() => void create()}>
            {busy ? 'Membuat…' : retryable ? 'Coba lagi' : 'Buat pesan'}
          </Button>
        ) : (
          <div className="space-y-3">
            <p className="text-xs text-ink-700 font-semibold" data-testid="wa-sent-to">Dikirim ke {link.phoneMasked}</p>
            <p className="whitespace-pre-wrap break-words text-sm text-ink-900 surface-card rounded-control p-3 max-h-48 overflow-y-auto" data-testid="wa-message">{link.message}</p>
            <Button fullWidth disabled={!isOnline} onClick={() => { openWhatsApp(link); setOpened(true) }}>Buka WhatsApp</Button>
            <p className="text-xs text-ink-500 text-center">Pesan terbuka di WhatsApp, tekan Kirim di sana.</p>
            {opened && (
              <div className="flex gap-2">
                <Button variant="secondary" fullWidth disabled={!isOnline || busy} onClick={() => void create()}>Kirim ulang</Button>
                <Button variant="ghost" fullWidth onClick={onClose}>Selesai</Button>
              </div>
            )}
          </div>
        )}
        {!link && <Button variant="ghost" fullWidth onClick={onClose}>Batal</Button>}
      </div>
    </Sheet>
  )
}
