import type { Dispatch, SetStateAction } from 'react'
import type { AppSettings } from '@mandalika/api'
import { receiptCopiesError, voidWindowError } from '../../lib/inputRules'
import { Input, Select } from '../../ui/Field'
import { Switch } from '../../ui/Switch'
import { SettingsCard } from './SettingsCard'
import { ChangedHint, SettingRow } from './SettingRow'
import { PaymentMethodsCard } from './PaymentMethodsCard'
import { SplitTenderCard } from './SplitTenderCard'
import { changeAt, ROUNDING_LABELS, taxRateError, type CardId, type Change } from './settingsDiff'
import './transaksi.css'

interface TransaksiSectionProps {
  s: AppSettings
  setS: Dispatch<SetStateAction<AppSettings>>
  newPay: string
  setNewPay: Dispatch<SetStateAction<string>>
  changed: ReadonlySet<CardId>
  changes: readonly Change[]
  openReceipts?: () => void
}

export function TransaksiSection({ s, setS, newPay, setNewPay, changed, changes, openReceipts }: TransaksiSectionProps) {
  const taxError = taxRateError(s.taxRate)
  return (
    <section className="transaction-settings" aria-label="Pengaturan transaksi">
      <h2 className="sr-only">Pengaturan transaksi</h2>
      <div className="transaction-column">
        <SettingsCard changed={changed.has('tax')} title="Pajak & pembulatan" className="transaction-card">
          <SettingRow title="Aktifkan pajak (PPN)" hint="Pajak dihitung setelah diskon." change={changeAt(changes, 'taxEnabled')}>
            <Switch label="Aktifkan pajak" checked={s.taxEnabled} onChange={taxEnabled => setS(p => ({ ...p, taxEnabled }))} />
          </SettingRow>
          {(s.taxEnabled || taxError) && (
            <div className="transaction-field">
              <Input label="Tarif pajak (%)" type="number" required min={0} step="0.0001"
                value={Number.isFinite(s.taxRate) ? s.taxRate : ''} error={taxError}
                onChange={e => setS(p => ({ ...p, taxRate: e.target.value === '' ? NaN : Number(e.target.value) }))} />
              <ChangedHint change={changeAt(changes, 'taxRate')} />
            </div>
          )}
          <SettingRow title="Pembulatan harga" hint="Bulatkan total akhir ke kelipatan terdekat." change={changeAt(changes, 'roundingEnabled')}>
            <Switch label="Aktifkan pembulatan" checked={s.roundingEnabled} onChange={roundingEnabled => setS(p => ({ ...p, roundingEnabled }))} />
          </SettingRow>
          {s.roundingEnabled && (
            <div className="transaction-field">
              <Select label="Pembulatan ke" value={s.roundingType}
                onChange={e => setS(p => ({ ...p, roundingType: e.target.value as AppSettings['roundingType'] }))}>
                {Object.entries(ROUNDING_LABELS).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
              </Select>
              <ChangedHint change={changeAt(changes, 'roundingType')} />
            </div>
          )}
        </SettingsCard>
        <SettingsCard changed={changed.has('void')} title="Pembatalan transaksi" className="transaction-card">
          <div className="transaction-field">
            <Input label="Batas waktu pembatalan (hari)" type="number" min={1} max={30} step={1} required
              value={Number.isNaN(s.voidWindowDays) ? '' : (s.voidWindowDays ?? 7)}
              hint="1–30 hari setelah hari transaksi. Bawaan 7 hari."
              error={voidWindowError(s.voidWindowDays ?? 7)}
              onChange={e => setS(p => ({ ...p, voidWindowDays: e.target.value === '' ? NaN : Number(e.target.value) }))} />
            <ChangedHint change={changeAt(changes, 'voidWindowDays')} />
          </div>
        </SettingsCard>
        <SettingsCard changed={changed.has('receipt')} title="Struk" className="transaction-card">
          <SettingRow title="Cetak struk otomatis" change={changeAt(changes, 'receipt.autoPrint')}>
            <Switch label="Cetak struk otomatis" checked={!!s.receipt.autoPrint}
              onChange={autoPrint => setS(p => ({ ...p, receipt: { ...p.receipt, autoPrint } }))} />
          </SettingRow>
          <div className="transaction-field">
            <Input label="Jumlah salinan" type="number" min={1} max={5} step={1} value={s.receipt.copies ?? ''} placeholder="1"
              hint="1–5 salinan. Kosongkan untuk mencetak satu salinan." error={receiptCopiesError(s.receipt.copies)}
              onChange={e => setS(p => ({ ...p, receipt: { ...p.receipt, copies: e.target.value === '' ? undefined : Number(e.target.value) } }))} />
            <ChangedHint change={changeAt(changes, 'receipt.copies')} />
          </div>
          {openReceipts && <button type="button" className="settings-link" onClick={openReceipts}>Atur desain struk</button>}
        </SettingsCard>
      </div>
      <div className="transaction-column">
        <PaymentMethodsCard changed={changed.has('payments')} methods={s.paymentMethods}
          setS={setS} newPay={newPay} setNewPay={setNewPay} changes={changes} />
        <SplitTenderCard changed={changed.has('split')} change={changeAt(changes, 'splitTenderEnabled')} enabled={!!s.splitTenderEnabled}
          onChange={v => setS(p => ({ ...p, splitTenderEnabled: v }))} />
      </div>
    </section>
  )
}
