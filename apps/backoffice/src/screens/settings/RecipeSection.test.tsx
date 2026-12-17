import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { NavUser } from '../../lib/navAccess'
import { RecipeSection } from './RecipeSection'

const render = (user: NavUser | null, enabled = true, changed = false, saving = false) =>
  renderToStaticMarkup(<RecipeSection user={user} enabled={enabled} changed={changed} saving={saving} onChange={() => {}} />)

const admin = { role: 'admin' }
const editor = (...permissions: string[]) => ({ role: 'manager', permissions: ['manage_settings', ...permissions] })

describe('Resep & Bahan settings', () => {
  it('offers seven existing destinations after activation', () => {
    const html = render(admin)
    expect(html.match(/href=/g)).toHaveLength(7)
    expect(html).toContain('href="#/inventori/bahan/daftar"')
    expect(html).toContain('href="#/inventori/opname/bahan"')
    expect(html).toContain('href="#/produk/daftar"')
  })

  it('explains each pending state and keeps shortcuts unavailable until saved', () => {
    expect(render(admin, false)).toContain('Nonaktif')
    expect(render(admin, false)).not.toContain('href=')
    for (const enabled of [true, false]) {
      const html = render(admin, enabled, true)
      expect(html).toContain('Belum disimpan')
      expect(html).not.toContain('href=')
      expect(html).toContain(enabled ? 'sesuai hak akses' : 'tetap tersimpan')
    }
    expect(render(admin, true, true, true)).toMatch(/role="switch"[^>]*disabled/)
  })

  it('requires inventory access even if an editor can open Products or Opname', () => {
    for (const user of [null, editor(), editor('manage_stock_count', 'manage_products')]) {
      expect(render(user)).not.toContain('href=')
      expect(render(user)).toContain('izin Kelola Gudang')
    }
  })

  it('checks additional permissions for the two cross-menu links separately', () => {
    const inventory = render(editor('manage_inventory'))
    expect(inventory.match(/href=/g)).toHaveLength(5)
    expect(inventory).toContain('Perlu izin Stock Count')
    expect(inventory).toContain('Perlu izin Kelola Produk')
    const count = render(editor('manage_inventory', 'manage_stock_count'))
    expect(count).toContain('#/inventori/opname/bahan')
    expect(count).not.toContain('#/produk/daftar')
    const product = render(editor('manage_inventory', 'manage_products'))
    expect(product).toContain('#/produk/daftar')
    expect(product).not.toContain('#/inventori/opname/bahan')
  })
})
