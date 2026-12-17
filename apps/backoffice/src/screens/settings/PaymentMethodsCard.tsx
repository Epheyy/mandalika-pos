import { useRef, useState, type Dispatch, type SetStateAction } from 'react'
import type { AppSettings } from '@mandalika/api'
import { isCashMethod } from '@mandalika/types'
import { Plus, Trash2 } from 'lucide-react'
import { isSplitMethodId } from '../../lib/splitPayment'
import { Button } from '../../ui/Button'
import { ConfirmDialog } from '../../ui/ConfirmDialog'
import { Field, fieldClass } from '../../ui/Field'
import { IconButton } from '../../ui/IconButton'
import { MessageStrip } from '../../ui/MessageStrip'
import { Switch } from '../../ui/Switch'
import { SettingsCard } from './SettingsCard'
import { changeAt, type Change } from './settingsDiff'

type Method = AppSettings['paymentMethods'][number]

interface Props {
  methods: Method[]
  setS: Dispatch<SetStateAction<AppSettings>>
  newPay: string
  setNewPay: (value: string) => void
  changes: readonly Change[]
  changed: boolean
}

function removable(methods: Method[], id: string) {
  return !['cash', 'card', 'qris', 'transfer'].includes(id.trim().toLowerCase()) && !isCashMethod(methods, id)
}

const methodId = (name: string) => name.trim().replace(/\s+/g, '_').toLowerCase()

function methodError(name: string, methods: Method[]) {
  const id = methodId(name)
  if (!id) return 'Isi nama metode pembayaran.'
  if (isSplitMethodId(id)) return 'Nama "split" dicadangkan untuk pembayaran terpisah dan tidak bisa dipakai sebagai metode.'
  if (methods.some(m => m.id.trim().toLowerCase() === id || methodId(m.label) === id)) {
    return 'Metode ini sudah ada. Gunakan nama lain atau aktifkan metode yang tersedia.'
  }
  return null
}

export function PaymentMethodsCard({ methods, setS, newPay, setNewPay, changes, changed }: Props) {
  const [tried, setTried] = useState(false)
  const [removing, setRemoving] = useState<Method | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const error = methodError(newPay, methods)
  const active = methods.filter(m => m.isEnabled)
  const hasCash = active.some(m => isCashMethod(methods, m.id))
  const current = methods.find(m => m.id === removing?.id)
  const canRemove = current && current.label === removing?.label && removable(methods, current.id)
  const add = () => {
    if (error) {
      setTried(true)
      input.current?.focus()
      return
    }
    const next = { id: methodId(newPay), label: newPay.trim(), isEnabled: true }
    setS(p => ({ ...p, paymentMethods: [...p.paymentMethods, next] }))
    setNewPay('')
    setTried(false)
    input.current?.focus()
  }

  return (
    <SettingsCard changed={changed} title="Metode pembayaran" className="transaction-card payment-methods">
      <p className="transaction-help">{active.length} dari {methods.length} metode aktif. Pilih “Masuk laci kas” untuk pembayaran yang menambah saldo tunai.</p>
      <table>
        <caption className="sr-only">Metode pembayaran di kasir</caption>
        <thead><tr>
          <th scope="col">Metode</th>
          <th scope="col">Masuk laci kas</th>
          <th scope="col">Aktif</th>
          <th scope="col"><span className="sr-only">Tindakan</span></th>
        </tr></thead>
        <tbody>
          {methods.map(pm => {
            const isCash = isCashMethod(methods, pm.id)
            const path = 'paymentMethods[' + pm.id + ']'
            const enabledChange = changeAt(changes, path + '.isEnabled')
            const cashChange = changeAt(changes, path + '.isCash')
            const added = changeAt(changes, path)
            return (
              <tr key={pm.id} data-changed={enabledChange || cashChange || added ? 'true' : undefined}>
                <th scope="row">
                  {pm.label}
                  {added && <span>Baru ditambahkan</span>}
                  {enabledChange && <span>Aktif sebelumnya {enabledChange.from}</span>}
                  {cashChange && <span>Masuk laci kas sebelumnya {cashChange.from}</span>}
                </th>
                <td data-label="Masuk laci kas">
                  <Switch label={'Metode ' + pm.label + ' masuk laci kas'} checked={isCash}
                    onChange={value => setS(p => ({ ...p, paymentMethods: p.paymentMethods.map(x => x.id === pm.id ? { ...x, isCash: value } : x) }))} />
                </td>
                <td data-label="Aktif">
                  <Switch label={'Aktifkan metode ' + pm.label} checked={pm.isEnabled}
                    onChange={value => setS(p => ({ ...p, paymentMethods: p.paymentMethods.map(x => x.id === pm.id ? { ...x, isEnabled: value } : x) }))} />
                </td>
                <td>
                  {removable(methods, pm.id) && (
                    <IconButton tone="danger" label={'Hapus metode ' + pm.label} onClick={() => setRemoving(pm)}>
                      <Trash2 size={16} aria-hidden="true" />
                    </IconButton>
                  )}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
      {!hasCash && <MessageStrip tone="warning">Belum ada metode tunai yang aktif. Kasir tidak bisa menerima uang tunai dan memberikan kembalian.</MessageStrip>}
      <form onSubmit={event => { event.preventDefault(); add() }}>
        <Field label="Nama metode pembayaran baru" htmlFor="new-payment">
          <div className="payment-add">
            <input ref={input} id="new-payment" className={fieldClass} type="text" aria-label="Nama metode pembayaran baru"
              placeholder="Mis. Debit BRI" value={newPay} aria-invalid={!!(tried && error)}
              aria-describedby={tried && error ? 'new-payment-error' : undefined}
              onChange={event => { setNewPay(event.target.value); setTried(false) }} />
            <Button type="submit" variant="secondary" icon={<Plus size={16} />} aria-label="Tambah metode pembayaran">Tambah</Button>
          </div>
        </Field>
        {tried && error && <p id="new-payment-error" role="alert" className="mt-2 text-danger">{error}</p>}
      </form>
      <ConfirmDialog open={!!removing} title={'Hapus metode “' + removing?.label + '”?'}
        consequence={canRemove ? 'Setelah perubahan disimpan, metode ini tidak tersedia lagi di kasir. Riwayat pembayaran tetap tersimpan.' : 'Metode telah berubah. Periksa kembali daftar pembayaran.'}
        tone="danger" confirmLabel={canRemove ? 'Hapus metode' : 'Kembali ke daftar'} onCancel={() => setRemoving(null)}
        onConfirm={() => {
          if (canRemove && current) {
            setS(p => ({ ...p, paymentMethods: p.paymentMethods.filter(x => x.id !== current.id) }))
            input.current?.focus()
          }
          setRemoving(null)
        }} />
    </SettingsCard>
  )
}
