import { ArrowRightLeft, Boxes, ChevronRight, ClipboardCheck, FlaskConical, List, PackagePlus, SlidersHorizontal } from 'lucide-react'
import type { NavUser } from '../../lib/navAccess'
import { Link } from '../../lib/router/Link'
import { Badge } from '../../ui/Badge'
import { Card } from '../../ui/Card'
import { MessageStrip } from '../../ui/MessageStrip'
import { Switch } from '../../ui/Switch'
import './recipe.css'

interface Props {
  user: NavUser | null
  enabled: boolean
  changed: boolean
  saving: boolean
  onChange: (enabled: boolean) => void
}

const inventory = [
  { icon: Boxes, label: 'Stok bahan', hint: 'Lihat persediaan bahan baku per outlet dan gudang.', to: '/inventori/bahan/ikhtisar' },
  { icon: List, label: 'Daftar bahan', hint: 'Kelola nama, kategori, dan satuan bahan.', to: '/inventori/bahan/daftar' },
  { icon: PackagePlus, label: 'Stok masuk', hint: 'Catat bahan yang diterima di lokasi tujuan.', to: '/inventori/bahan/stok-masuk' },
  { icon: SlidersHorizontal, label: 'Penyesuaian', hint: 'Koreksi jumlah stok bahan dan catat alasannya.', to: '/inventori/bahan/penyesuaian' },
  { icon: ArrowRightLeft, label: 'Transfer bahan', hint: 'Kirim dan terima bahan antarlokasi.', to: '/inventori/bahan/transfer' },
  { icon: ClipboardCheck, label: 'Opname bahan', hint: 'Cocokkan hasil hitung fisik dengan stok tercatat.', to: '/inventori/opname/bahan', permission: 'manage_stock_count' },
] as const
const product = {
  icon: FlaskConical, label: 'Resep per varian', hint: 'Buka produk, lalu pilih Resep pada varian yang sudah disimpan.',
  to: '/produk/daftar', permission: 'manage_products',
} as const

type Destination = typeof inventory[number] | typeof product

function hasPermission(user: NavUser | null, permission: string) {
  return user?.role === 'admin' || !!user?.permissions?.includes(permission)
}

function MenuGroup({ title, items, available, user }: {
  title: string
  items: readonly Destination[]
  available: boolean
  user: NavUser | null
}) {
  return (
    <Card role="group" aria-label={title} className="recipe-group">
      <h2>{title}</h2>
      <ul>
        {items.map(item => {
          const required = 'permission' in item ? item.permission : null
          const accessible = !required || hasPermission(user, required)
          const Icon = item.icon
          const label = (
            <>
              <Icon size={18} strokeWidth={1.6} aria-hidden="true" />
              <span className="recipe-name">{item.label}</span>
              <span className="recipe-hint">{item.hint}</span>
            </>
          )
          return (
            <li key={item.to}>
              {available && accessible ? (
                <Link to={item.to} className="recipe-menu">
                  {label}
                  <ChevronRight size={16} aria-hidden="true" />
                </Link>
              ) : (
                <div className="recipe-menu">
                  {label}
                  {available && !accessible && (
                    <span className="recipe-access">Perlu izin {required === 'manage_stock_count' ? 'Stock Count' : 'Kelola Produk'}</span>
                  )}
                </div>
              )}
            </li>
          )
        })}
      </ul>
    </Card>
  )
}

export function RecipeSection({ user, enabled, changed, saving, onChange }: Props) {
  // The API requires manage_inventory even for recipes under Produk and ingredient counts under Opname.
  const canInventory = hasPermission(user, 'manage_inventory')
  const available = enabled && !changed && canInventory
  return (
    <div className="recipe-settings">
      <Card className="recipe-module" data-changed={changed || undefined}>
        <div className="recipe-control">
          <div>
            <h2>Aktifkan modul Resep &amp; Bahan</h2>
            <p className="recipe-hint">Kelola stok bahan baku di Inventori dan tentukan komposisi setiap varian produk.</p>
          </div>
          <div className="recipe-state">
            {changed ? <Badge tone="warning">Belum disimpan</Badge> :
              <Badge dot tone={enabled ? 'success' : 'neutral'}>{enabled ? 'Aktif' : 'Nonaktif'}</Badge>}
            <Switch label="Aktifkan modul Resep & Bahan" checked={enabled} disabled={saving} onChange={onChange} />
          </div>
        </div>
        {changed && (
          <MessageStrip tone={enabled ? 'info' : 'warning'} role="status">
            {enabled
              ? 'Setelah disimpan, menu bahan dan resep tersedia sesuai hak akses pengguna.'
              : 'Setelah disimpan, menu bahan dan resep tidak dapat digunakan. Data yang sudah ada tetap tersimpan.'}
          </MessageStrip>
        )}
        {!changed && !enabled && (
          <MessageStrip tone="info">Aktifkan modul dan simpan perubahan untuk menggunakan fitur di bawah ini.</MessageStrip>
        )}
        {!changed && enabled && !canInventory && (
          <MessageStrip tone="info">Anda dapat mengatur modul ini. Untuk membuka menu bahan dan resep, Anda perlu izin Kelola Gudang.</MessageStrip>
        )}
      </Card>
      <MenuGroup title="Inventori" items={inventory} available={available} user={user} />
      <MenuGroup title="Produk" items={[product]} available={available} user={user} />
    </div>
  )
}
