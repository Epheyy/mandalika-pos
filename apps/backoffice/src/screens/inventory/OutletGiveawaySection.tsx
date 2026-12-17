import { useState } from 'react'
import { ApiError, type Product } from '@mandalika/api'
import { api } from '../../api'
import { usePolledQuery } from '../../hooks/usePolledQuery'
import { useCachedList } from '../../hooks/useCachedList'
import { productCatalogue } from '../../lib/productCatalogue'
import { Button } from '../../ui/Button'
import { Select } from '../../ui/Field'

const REFRESH_MS = 60_000

export interface GiveawayDraft {
  productId: string
  variantSize: string
  enabled: boolean
}

// "Hadiah per transaksi": one unit of this item leaves the outlet's stock with every
// completed sale (the canvas bag). It is a ledger movement only: the tablet shows nothing,
// the refund never gives it back, and the ERP receives it as a plain Rp0 sale line.
export function OutletGiveawaySection({ outletId, draft, setDraft, busy, setBusy }: {
  outletId: string
  draft: GiveawayDraft | null
  setDraft: (value: GiveawayDraft | null) => void
  busy: boolean
  setBusy: (busy: boolean) => void
}) {
  const q = usePolledQuery(
    async () => {
      // The stock read needs manage_inventory: a 403 leaves a manage_outlets-only user able to
      // configure the giveaway, with "—" for the stock.
      const [giveaway, stock] = await Promise.all([
        api.getOutletGiveaway(outletId),
        api.getTransferLocationStock('outlet', outletId).catch((e: unknown) => {
          if (e instanceof ApiError && e.status === 403) return null // no manage_inventory: stock shows "—"
          throw e // anything else is a real load error
        }),
      ])
      return { giveaway, stock }
    },
    [outletId],
    REFRESH_MS,
  )
  // The product list is the shared catalogue (not part of this 60 s poll).
  const catalogue = useCachedList(productCatalogue)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)

  if ((q.loading && !q.data) || (catalogue.loading && !catalogue.data)) return <p className="text-xs text-ink-700">Memuat hadiah per transaksi…</p>
  if (!q.data || !catalogue.data) return <p className="text-sm text-danger">{q.error ?? catalogue.error ?? 'Gagal memuat hadiah per transaksi.'}</p>

  const { giveaway, stock } = q.data
  // The configured item stays selectable even when it is no longer in the catalogue (name from the setting).
  const listed = catalogue.data
  const products =
    giveaway.productId && !listed.some((p) => p.id === giveaway.productId)
      ? [
          ...listed,
          {
            id: giveaway.productId,
            name: giveaway.productName ?? giveaway.productId,
            variants: giveaway.variantSize ? [{ size: giveaway.variantSize, sku: giveaway.sku ?? '' }] : [],
          } as Product,
        ]
      : listed
  const saved: GiveawayDraft = {
    productId: giveaway.productId ?? '',
    variantSize: giveaway.variantSize ?? '',
    enabled: giveaway.configured ? giveaway.enabled : false,
  }
  const cur = draft ?? saved
  const product = products.find((p) => p.id === cur.productId)
  const variant = product?.variants.find((v) => v.size === cur.variantSize)
  const unchanged = !draft || (draft.productId === saved.productId && draft.variantSize === saved.variantSize && draft.enabled === saved.enabled)
  const bagStock = stock?.find((s) => s.productId === cur.productId && s.variantSize === cur.variantSize)?.stock
  // The saved setting knows its mapping; a freshly picked variant is judged by the catalog row.
  const savedSame = giveaway.configured && cur.productId === saved.productId && cur.variantSize === saved.variantSize
  const mapped = savedSame ? giveaway.erpMapped === true : !!variant?.erpSlug && !!variant.sku
  const invalid = giveaway.configured && savedSame && giveaway.valid === false

  const change = (next: GiveawayDraft) => {
    setMsg(null)
    setDraft(next.productId === saved.productId && next.variantSize === saved.variantSize && next.enabled === saved.enabled ? null : next)
  }
  const save = async () => {
    if (busy || unchanged) return
    if (!cur.productId || !cur.variantSize) {
      setMsg({ ok: false, text: 'Pilih produk dan ukuran hadiah.' })
      return
    }
    setBusy(true)
    setMsg(null)
    try {
      await api.setOutletGiveaway(outletId, cur, crypto.randomUUID())
      setDraft(null)
      await q.refetch()
      setMsg({ ok: true, text: 'Tersimpan.' })
    } catch (e: unknown) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : 'Gagal menyimpan.' })
    } finally {
      setBusy(false)
    }
  }

  return (
    <section aria-label="Hadiah per transaksi" className="space-y-3">
      <div>
        <h3 className="text-sm font-bold text-ink-900">Hadiah per transaksi</h3>
        <p className="text-xs text-ink-700 mt-1">
          Satu unit item ini dikurangkan dari stok outlet pada setiap transaksi selesai (mis. tas kanvas), termasuk transaksi Rp0.
          Tidak dikembalikan saat refund, tidak tampil di kasir, dan dikirim ke ERP sebagai baris penjualan Rp0 biasa.
        </p>
      </div>
      <Select
        label="Produk hadiah"
        value={cur.productId}
        onChange={(e) => change({ ...cur, productId: e.target.value, variantSize: '' })}
      >
        <option value="">— Pilih produk —</option>
        {products.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </Select>
      <Select
        label="Ukuran"
        value={cur.variantSize}
        disabled={!product}
        onChange={(e) => change({ ...cur, variantSize: e.target.value })}
      >
        <option value="">— Pilih ukuran —</option>
        {(product?.variants ?? []).map((v) => (
          <option key={v.size} value={v.size}>
            {v.size}
          </option>
        ))}
      </Select>
      <label className="flex items-center gap-2 cursor-pointer">
        <input
          type="checkbox"
          checked={cur.enabled}
          onChange={(e) => change({ ...cur, enabled: e.target.checked })}
        />
        <span className="text-sm font-bold text-ink-700">Hadiah aktif</span>
      </label>
      {cur.productId && cur.variantSize && (
        <ul className="text-xs space-y-0.5">
          <li className={invalid ? 'text-danger font-bold' : 'text-ink-700'}>
            {invalid ? 'Varian tidak valid (sudah dihapus): hadiah dilewati.' : `Stok hadiah saat ini: ${stock ? (bagStock ?? 0) : '—'}`}
          </li>
          <li className={mapped ? 'text-ok' : 'text-danger font-bold'}>
            {mapped ? 'Sudah dipetakan ke ERP' : 'Belum dipetakan ke ERP'}
          </li>
        </ul>
      )}
      {msg && <p role={msg.ok ? 'status' : 'alert'} className={`text-xs ${msg.ok ? 'text-ok' : 'text-danger'}`}>{msg.text}</p>}
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" onClick={save} loading={busy} disabled={unchanged}>Simpan hadiah</Button>
        {draft && <Button variant="ghost" onClick={() => change(saved)}>Batalkan perubahan hadiah</Button>}
      </div>
    </section>
  )
}
