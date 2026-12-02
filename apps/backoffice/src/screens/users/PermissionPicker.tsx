import { Check } from 'lucide-react'

const PERMS: Record<string, { label: string; desc: string }> = {
  view_dashboard: { label: 'Lihat Dashboard', desc: 'Akses ringkasan & grafik' },
  view_transactions: { label: 'Lihat Transaksi', desc: 'Riwayat semua transaksi' },
  manage_products: { label: 'Kelola Produk', desc: 'Tambah, edit, hapus produk' },
  manage_customers: { label: 'Kelola Pelanggan', desc: 'Akses data pelanggan' },
  manage_outlets: { label: 'Kelola Outlet', desc: 'Tambah dan edit outlet' },
  process_refund: { label: 'Proses Refund', desc: 'Memproses pengembalian dana' },
  manage_promotions: { label: 'Kelola Promosi', desc: 'Buat dan edit promosi' },
  view_reports: { label: 'Lihat Laporan', desc: 'Akses laporan & export' },
  manage_settings: { label: 'Pengaturan', desc: 'Ubah konfigurasi sistem' },
  manage_stock_count: { label: 'Stock Count', desc: 'Kelola penghitungan stok' },
  manage_inventory: { label: 'Kelola Gudang', desc: 'Gudang, barang masuk & stok' },
  request_stock: { label: 'Ajukan Permintaan Barang', desc: 'Membuat dan mengirim permintaan barang dari outlet ke gudang' },
  resolve_sync_review: { label: 'Tinjauan Sinkron', desc: 'Melihat dan menyelesaikan item sinkron yang ditolak tablet (semua outlet)' },
  void_own_shift: { label: 'Batalkan Transaksi Shift Sendiri', desc: 'Membatalkan transaksi di shift yang sedang buka (POS)' },
  manage_sales_staff: { label: 'Kelola Sales', desc: 'Tambah dan atur tim sales outlet' },
  view_login_history: { label: 'Lihat Riwayat Login', desc: 'Lihat percobaan masuk di tablet outlet yang Anda pegang' },
  void_any: { label: 'Batalkan Transaksi', desc: 'Membatalkan transaksi outlet dalam batas waktu (Backoffice) dan membuat pengganti di POS' },
}

const ROLE_DEFAULT_PERMS: Record<string, readonly string[]> = { cashier: ['void_own_shift'], manager: ['manage_sales_staff', 'view_login_history'] }

/** Permissions a role starts with: an empty selection gets that role's default (cashier: own-shift void, manager: Kelola Sales and Riwayat Login).
 *  Switching role first strips the previous role's default, only while it is exactly that auto default, then applies the new role's default;
 *  a deliberate selection is never changed. */
export function permissionsForRole(role: string, current: readonly string[], prevRole?: string): string[] {
  const prevDefault = prevRole ? ROLE_DEFAULT_PERMS[prevRole] : undefined
  const isPrevDefault = prevDefault !== undefined && current.length === prevDefault.length && prevDefault.every((p) => current.includes(p))
  const kept = isPrevDefault ? [] : [...current]
  const roleDefault = ROLE_DEFAULT_PERMS[role]
  return kept.length === 0 && roleDefault ? [...roleDefault] : kept
}

interface PermissionPickerProps {
  selected: string[]
  onToggle: (perm: string) => void
  compact?: boolean
}

function PermissionPicker({ selected, onToggle, compact = false }: PermissionPickerProps) {
  if (compact) {
    return (
      <div className="space-y-1.5 max-h-48 overflow-y-auto">
        {Object.entries(PERMS).map(([p, { label }]) => (
          <button type="button" key={p} aria-pressed={selected.includes(p)} onClick={() => onToggle(p)} className={`w-full flex items-center gap-2 p-2.5 rounded-xl border-2 text-left ${selected.includes(p) ? 'border-brand-strong bg-paper-1' : 'border-paper-2'}`}>
            <div className={`w-4 h-4 rounded flex items-center justify-center flex-shrink-0 ${selected.includes(p) ? 'bg-brand-strong' : 'border-2 border-ink-500'}`}>
              {selected.includes(p) && <Check className="w-2.5 h-2.5 text-on-brand" />}
            </div>
            <span className={`text-sm font-bold ${selected.includes(p) ? 'text-brand-strong' : 'text-ink-700'}`}>{label}</span>
          </button>
        ))}
      </div>
    )
  }

  return (
    <div className="space-y-2">
      {Object.entries(PERMS).map(([p, { label, desc }]) => (
        <button type="button" key={p} aria-pressed={selected.includes(p)} onClick={() => onToggle(p)} className={`w-full flex items-center gap-3 p-3 rounded-xl border-2 text-left ${selected.includes(p) ? 'border-brand-strong bg-paper-1' : 'border-paper-2 hover:bg-paper-0'}`}>
          <div className={`w-5 h-5 rounded-md flex items-center justify-center flex-shrink-0 ${selected.includes(p) ? 'bg-brand-strong' : 'border-2 border-ink-500'}`}>
            {selected.includes(p) && <Check className="w-3 h-3 text-on-brand" />}
          </div>
          <div>
            <p className={`text-sm font-bold ${selected.includes(p) ? 'text-brand-strong' : 'text-ink-700'}`}>{label}</p>
            <p className="text-xs text-ink-500">{desc}</p>
          </div>
        </button>
      ))}
    </div>
  )
}

export { PERMS, PermissionPicker }
