import { Toggle } from './Toggle'

interface DisplaySectionProps {
  layoutName: string
  blindCount: boolean
  onBlindCountChange: (v: boolean) => void
}

/** "Pengaturan Tampilan Produk": the product display is read-only here (Backoffice owns it); only Tutup Shift stays local. */
export function DisplaySection({ layoutName, blindCount, onBlindCountChange }: DisplaySectionProps) {
  return (
    <div className="space-y-4">
      <div>
        <p className="text-sm font-semibold text-ink-900">Diatur dari Backoffice: {layoutName}</p>
        <p className="mt-1 text-sm text-ink-700">
          Ukuran huruf, kolom, detail kartu, urutan dan tombol cepat diatur di Backoffice › Pengaturan › Tata Letak Kasir.
        </p>
      </div>

      <div>
        <p className="text-xs text-ink-700 font-semibold mb-1">Tutup Shift</p>
        <div className="divide-y divide-paper-2">
          <Toggle label="Tutup Shift: sembunyikan angka sistem" checked={blindCount} onChange={onBlindCountChange} />
        </div>
        <p className="mt-1 text-[11px] text-ink-700">Angka Tercatat dan Selisih baru tampil setelah semua Terhitung diisi.</p>
      </div>
    </div>
  )
}
