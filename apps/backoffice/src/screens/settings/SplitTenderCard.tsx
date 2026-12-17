import { useState } from 'react'
import { MessageStrip } from '../../ui/MessageStrip'
import { SettingsCard } from './SettingsCard'
import { ConfirmDialog } from '../../ui/ConfirmDialog'
import { Switch } from '../../ui/Switch'
import { SettingRow } from './SettingRow'
import type { Change } from './settingsDiff'

/** D-50 warning shown on the card and again in the confirm before switching on. */
export const SPLIT_TENDER_WARNING =
  'Aktifkan hanya setelah semua tablet aktif memakai POS versi 2.5.0 atau lebih baru. Tablet versi lama tidak bisa membagi pembayaran dan salah mencatat transaksi terpisah di rekap shift-nya.'
export const SPLIT_TENDER_OFF_NOTE =
  'Mematikan hanya menyembunyikan "Bayar terpisah" di kasir. Penjualan terpisah yang sudah antre di tablet tetap diterima server.'

interface Props {
  enabled: boolean
  changed?: boolean
  change?: Change
  onChange: (next: boolean) => void
}

/** Transaksi tab: "Bayar terpisah" (split payment) switch. Switching on asks first; it still needs "Simpan perubahan". */
export function SplitTenderCard({ enabled, changed, change, onChange }: Props) {
  const [confirming, setConfirming] = useState(false)
  return (
    <SettingsCard changed={changed} title="Bayar terpisah" className="transaction-card split-settings">
      <SettingRow title="Izinkan bayar terpisah" hint="Kasir bisa memakai beberapa metode untuk satu transaksi (Split-Payment)." change={change} rule={false}>
        <Switch
          label="Bayar terpisah"
          checked={enabled}
          onChange={() => (enabled ? onChange(false) : setConfirming(true))}
        />
      </SettingRow>
      <MessageStrip tone="warning">{SPLIT_TENDER_WARNING}</MessageStrip>
      <p className="transaction-help">{SPLIT_TENDER_OFF_NOTE}</p>
      <ConfirmDialog open={confirming} title="Aktifkan Bayar terpisah?" initialFocus="cancel"
        consequence={<div className="space-y-3">
          <p>{SPLIT_TENDER_WARNING}</p>
          <p>Berlaku setelah Anda menekan Simpan perubahan. Tablet mengambilnya saat sinkron berikutnya.</p>
        </div>}
        confirmLabel="Ya, aktifkan" onCancel={() => setConfirming(false)}
        onConfirm={() => { setConfirming(false); onChange(true) }} />
    </SettingsCard>
  )
}
