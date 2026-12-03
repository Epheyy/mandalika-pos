import { useMemo, useRef, useState } from 'react'
import { fetchAllPages, type Product, type StoreReturn, type StoreReturnReasonCode } from '@mandalika/api'
import { variantLabel } from '@mandalika/types'
import { ArrowLeft, Plus, Save, Trash2 } from 'lucide-react'
import { api } from '../../api'
import { useActiveOutletId } from '../../outlet'
import { usePolledQuery } from '../../hooks/usePolledQuery'
import { STORE_RETURN_REASONS } from '../../lib/labels/storeReturn'
import { Button } from '../../ui/Button'
import { Card } from '../../ui/Card'
import { IconButton } from '../../ui/IconButton'
import { Input, Select, Textarea, fieldClass } from '../../ui/Field'
import { PageHeader } from '../../ui/PageHeader'
import { MAX_LINE_NOTE_LEN, MAX_NOTE_LEN, buildStoreReturnBody, lineError, type FormLine } from './storeReturnForm'

interface StoreReturnEditorProps {
  /** Present when editing a draft; absent when creating. */
  draft?: StoreReturn
  onCancel: () => void
  onSaved: (id: string) => void
}

const lineKey = (l: Pick<FormLine, 'productId' | 'variantSize'>) => `${l.productId}|${l.variantSize}`

const initialLines = (draft?: StoreReturn): FormLine[] =>
  (draft?.lines ?? []).map((l) => ({
    productId: l.productId, productName: l.productName, variantSize: l.variantSize,
    qty: String(l.qty), reasonCode: l.reasonCode, note: l.note ?? '',
  }))

/** Create or edit a draft Retur ke Gudang: warehouse, one line per SKU with a quantity and a reason. */
export function StoreReturnEditor({ draft, onCancel, onSaved }: StoreReturnEditorProps) {
  const activeOutlet = useActiveOutletId()
  const pq = usePolledQuery<Product[]>(() => fetchAllPages((page, limit) => api.listProducts(page, limit)), [], 600000)
  const wq = usePolledQuery(() => api.listWarehouses(), [], 600000)
  const [warehouseId, setWarehouseId] = useState(draft?.warehouseId ?? '')
  const [lines, setLines] = useState<FormLine[]>(() => initialLines(draft))
  const [note, setNote] = useState(draft?.note ?? '')
  const [search, setSearch] = useState('')
  const [pickKey, setPickKey] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  // One Idempotency-Key per form content: a retry after a lost response replays; an edit mints a new key.
  const attempt = useRef<{ sig: string; key: string } | null>(null)
  const keyFor = (sig: string): string => {
    if (attempt.current?.sig !== sig) attempt.current = { sig, key: crypto.randomUUID() }
    return attempt.current.key
  }

  const options = useMemo(() => {
    const q = search.trim().toLowerCase()
    const out: Array<{ key: string; label: string; line: Pick<FormLine, 'productId' | 'productName' | 'variantSize'> }> = []
    for (const p of pq.data ?? []) {
      if (!p.id || !p.isActive) continue
      if (q && !p.name.toLowerCase().includes(q) && !p.variants.some((v) => v.sku?.toLowerCase().includes(q))) continue
      for (const v of p.variants) {
        const line = { productId: p.id, productName: p.name, variantSize: v.size }
        out.push({ key: lineKey(line), label: `${p.name} · ${variantLabel(v.size)}${v.sku ? ` (${v.sku})` : ''}`, line })
      }
    }
    return out.slice(0, 200)
  }, [pq.data, search])

  const patch = (key: string, fn: (l: FormLine) => FormLine) => setLines((ls) => ls.map((l) => (lineKey(l) === key ? fn(l) : l)))

  const addLine = () => {
    const opt = options.find((o) => o.key === pickKey)
    if (!opt) return
    if (lines.some((l) => lineKey(l) === opt.key)) {
      setErr('SKU ini sudah ada di daftar; ubah jumlahnya saja.')
      return
    }
    setErr(null)
    setLines((ls) => [...ls, { ...opt.line, qty: '1', reasonCode: '', note: '' }])
    setPickKey('')
  }

  const save = async () => {
    if (!warehouseId) return setErr('Gudang tujuan tidak ditemukan atau tidak aktif.')
    if (lines.length === 0) return setErr('Tambahkan minimal satu barang.')
    const bad = lines.map((l) => ({ l, e: lineError(l) })).find((x) => x.e)
    if (bad) return setErr(`${bad.l.productName} ${bad.l.variantSize}: ${bad.e}`)
    const body = buildStoreReturnBody({ warehouseId, note, lines })
    const key = keyFor(JSON.stringify({ activeOutlet, draftId: draft?.id ?? null, body }))
    setBusy(true)
    setErr(null)
    try {
      const saved = draft ? await api.updateStoreReturn(draft.id, body, key) : await api.createStoreReturn(body, key)
      onSaved(saved.id)
    } catch (e: unknown) {
      setErr(e instanceof Error ? e.message : 'Gagal menyimpan retur.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title={draft ? `Ubah ${draft.number}` : 'Retur ke Gudang Baru'}
        subtitle="Kirim balik barang dari outlet ini ke gudang"
        actions={
          <>
            <Button variant="secondary" icon={<ArrowLeft className="w-4 h-4" />} onClick={onCancel}>Kembali</Button>
            <Button icon={<Save className="w-4 h-4" />} loading={busy} onClick={() => void save()}>
              {busy ? 'Menyimpan...' : 'Simpan draf'}
            </Button>
          </>
        }
      />

      <Card className="p-5 space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Select label="Gudang tujuan" value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)}>
            <option value="">{wq.loading ? 'Memuat gudang…' : 'Pilih gudang…'}</option>
            {(wq.data ?? []).filter((w) => w.isActive !== false).map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
          </Select>
        </div>
        <Textarea label="Catatan" rows={2} maxLength={MAX_NOTE_LEN} placeholder="Opsional" value={note} onChange={(e) => setNote(e.target.value)} />
      </Card>

      <Card className="p-5 space-y-4">
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-[200px] flex-1">
            <Input label="Cari produk / SKU" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Ketik nama atau SKU" />
          </div>
          <div className="min-w-[260px] flex-[2]">
            <Select label="Produk" value={pickKey} onChange={(e) => setPickKey(e.target.value)}>
              <option value="">{pq.loading ? 'Memuat produk…' : 'Pilih produk…'}</option>
              {options.map((o) => <option key={o.key} value={o.key}>{o.label}</option>)}
            </Select>
          </div>
          <Button variant="secondary" icon={<Plus className="w-4 h-4" />} onClick={addLine} disabled={!pickKey}>Tambah</Button>
        </div>

        {lines.length === 0 ? (
          <p className="text-sm text-ink-500">Belum ada barang.</p>
        ) : (
          <table className="w-full">
            <thead>
              <tr className="border-b border-paper-2 bg-paper-1">
                {['Produk', 'Ukuran', 'Jumlah', 'Alasan', 'Catatan', ''].map((h) => (
                  <th key={h} className="text-left px-3 py-2 text-xs font-black text-ink-700 uppercase tracking-wider">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-paper-2">
              {lines.map((l) => {
                const label = `${l.productName} ${l.variantSize}`
                return (
                  <tr key={lineKey(l)} className="align-top">
                    <td className="px-3 py-2 text-sm font-bold text-ink-900">{l.productName}</td>
                    <td className="px-3 py-2 text-sm text-ink-700">{variantLabel(l.variantSize)}</td>
                    <td className="px-3 py-2 w-28">
                      <input
                        type="number" min={1} step={1} value={l.qty} className={`${fieldClass} py-1.5`} aria-label={`Jumlah ${label}`}
                        onChange={(e) => patch(lineKey(l), (x) => ({ ...x, qty: e.target.value }))}
                      />
                    </td>
                    <td className="px-3 py-2 min-w-[200px]">
                      <select
                        className={`${fieldClass} py-1.5`} aria-label={`Alasan ${label}`} value={l.reasonCode}
                        onChange={(e) => patch(lineKey(l), (x) => ({ ...x, reasonCode: e.target.value as StoreReturnReasonCode | '' }))}
                      >
                        <option value="">Pilih alasan…</option>
                        {STORE_RETURN_REASONS.map((r) => <option key={r.code} value={r.code}>{r.label}</option>)}
                      </select>
                    </td>
                    <td className="px-3 py-2 min-w-[180px]">
                      <input
                        type="text" maxLength={MAX_LINE_NOTE_LEN} className={`${fieldClass} py-1.5`} aria-label={`Catatan ${label}`}
                        placeholder={l.reasonCode === 'other' ? 'Wajib' : 'Opsional'} value={l.note}
                        onChange={(e) => patch(lineKey(l), (x) => ({ ...x, note: e.target.value }))}
                      />
                    </td>
                    <td className="px-3 py-2 text-right">
                      <IconButton tone="danger" label={`Hapus ${label}`} onClick={() => setLines((ls) => ls.filter((x) => lineKey(x) !== lineKey(l)))}>
                        <Trash2 className="w-4 h-4" />
                      </IconButton>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
        {err && <p className="text-sm text-danger">{err}</p>}
      </Card>
    </div>
  )
}
