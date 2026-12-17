import { quantityError } from './requisitionInput'
import { useStockDocumentGuard } from '../../hooks/useStockDocumentGuard'
import { MessageStrip } from '../../ui/MessageStrip'
import { useToast } from '../../ui/Toast'
import { useMemo, useRef, useState } from 'react'
import { fetchAllPages, type Product, type StockRequisition, type StockRequisitionInput } from '@mandalika/api'
import { variantLabel } from '@mandalika/types'
import { ArrowLeft, Plus, Trash2 } from 'lucide-react'
import { api } from '../../api'
import { useOutlet } from '../../outlet'
import { usePolledQuery } from '../../hooks/usePolledQuery'
import { Button } from '../../ui/Button'
import { Card } from '../../ui/Card'
import { IconButton } from '../../ui/IconButton'
import { Input, Select, Textarea } from '../../ui/Field'
import { PageHeader } from '../../ui/PageHeader'

interface Line {
  productId: string
  productName: string
  variantSize: string
  sku?: string
  note?: string
  qty: string
}

interface RequisitionFormProps {
  /** Present when editing a draft; absent when creating. */
  draft?: StockRequisition
  onCancel: () => void
  onSaved: (id: string) => void
}

const lineKey = (l: Pick<Line, 'productId' | 'variantSize'>) => `${l.productId}|${l.variantSize}`

function initialLines(draft?: StockRequisition): Line[] {
  return (draft?.items ?? []).map((it) => ({
    productId: it.productId,
    productName: it.productName ?? it.productId,
    variantSize: it.variantSize,
    qty: String(it.requestedQty),
    sku: it.sku,
    note: it.note,
  }))
}

/** Create or edit a draft Permintaan Barang: pick SKUs (product + size) and a qty per line. */
export function RequisitionForm({ draft, onCancel, onSaved }: RequisitionFormProps) {
  const { activeOutletId, activeOutletName } = useOutlet()
  const [origin, setOrigin] = useState({ id: draft?.outletId ?? activeOutletId, name: draft?.outletName ?? activeOutletName })
  // A pasted create link may open before an outlet is selected. Pin the first selection.
  if (!origin.id && activeOutletId) setOrigin({ id: activeOutletId, name: activeOutletName })
  const activeOutlet = origin.id
  const outletName = origin.name ?? (origin.id === activeOutletId ? activeOutletName : null)
  const switched = !!activeOutlet && activeOutlet !== activeOutletId
  const toast = useToast()
  const pq = usePolledQuery<Product[]>(() => activeOutlet && !switched ? fetchAllPages((page, limit) => api.listProducts(page, limit)) : Promise.resolve([]), [activeOutlet, switched], 600000)
  const [lines, setLines] = useState<Line[]>(() => initialLines(draft))
  const [note, setNote] = useState(draft?.note ?? '')
  const [neededBy, setNeededBy] = useState(draft?.neededBy ?? '')
  const [search, setSearch] = useState('')
  const [pickKey, setPickKey] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const dirty = note !== (draft?.note ?? '') || neededBy !== (draft?.neededBy ?? '') ||
    JSON.stringify(lines) !== JSON.stringify(initialLines(draft))
  const savedRef = useStockDocumentGuard('permintaan', dirty, busy)
  const lock = useRef(false)
  const valid = lines.every(l => !quantityError(l.qty))
  const noteError = [...note.trim()].length > 1000 ? 'Gunakan maksimal 1.000 karakter.' : undefined
  // One Idempotency-Key per form content: a retry after a lost response replays the same write.
  // Only an edit (a different content signature) mints a new key.
  const attempt = useRef<{ sig: string; key: string } | null>(null)
  const keyFor = (sig: string): string => {
    if (attempt.current?.sig !== sig) attempt.current = { sig, key: crypto.randomUUID() }
    return attempt.current.key
  }

  const options = useMemo(() => {
    const q = search.trim().toLowerCase()
    const out: Array<{ key: string; label: string; line: Omit<Line, 'qty'> }> = []
    for (const p of pq.data ?? []) {
      if (!p.id || !p.isActive) continue
      for (const v of p.variants) {
        if (q && !p.name.toLowerCase().includes(q) && !v.sku?.toLowerCase().includes(q)) continue
        const line = { productId: p.id, productName: p.name, variantSize: v.size, sku: v.sku }
        out.push({ key: lineKey(line), label: `${p.name} · ${variantLabel(v.size)}${v.sku ? ` (${v.sku})` : ''}`, line })
      }
    }
    return out
  }, [pq.data, search])

  const addLine = () => {
    const opt = options.find((o) => o.key === pickKey)
    if (!opt || busy) return
    if (lines.some((l) => lineKey(l) === opt.key)) {
      setErr('Varian ini sudah ada. Ubah jumlah pada baris yang tersedia.')
      return
    }
    setErr(null)
    setLines((ls) => [...ls, { ...opt.line, qty: '1' }])
    setPickKey('')
  }

  const save = async () => {
    if (!activeOutlet || switched || lock.current || noteError) return
    const items = lines.map((l) => ({ productId: l.productId, variantSize: l.variantSize, requestedQty: Number(l.qty), note: l.note }))
    if (items.length === 0) return setErr('Tambahkan minimal satu barang.')
    if (!valid) {
      document.getElementById('pb-qty-' + lines.findIndex(l => quantityError(l.qty)))?.focus()
      return
    }
    const input: StockRequisitionInput = { items, note: note.trim() || undefined, neededBy: neededBy || undefined }
    const key = keyFor(JSON.stringify({ activeOutlet, draftId: draft?.id ?? null, input }))
    lock.current = true
    setBusy(true)
    setErr(null)
    try {
      const saved = draft
        ? await api.updateRequisition(draft.id, input, key)
        : await api.createRequisition(input, key)
      savedRef.current = true
      toast({ tone: 'ok', message: `Draf ${saved.number} disimpan.` })
      onSaved(saved.id)
    } catch (e: unknown) {
      setErr(e instanceof Error ? e.message : 'Gagal menyimpan permintaan.')
    } finally {
      lock.current = false
      setBusy(false)
    }
  }

  return (
    <div className="space-y-5">
      <PageHeader title={draft ? `Ubah ${draft.number}` : 'Permintaan Barang Baru'}
        subtitle={outletName ?? 'Outlet pemohon'}
        actions={<Button variant="secondary" disabled={busy} icon={<ArrowLeft size={16} />} onClick={onCancel}>Kembali</Button>} />
      {!activeOutlet ? <MessageStrip tone="info">Pilih satu outlet di kanan atas untuk membuat permintaan baru.</MessageStrip> : (
        <>
          {switched && <MessageStrip tone="warning">Outlet aktif berubah. Pilih kembali {outletName ?? 'outlet awal'} untuk melanjutkan draf ini.</MessageStrip>}
          <fieldset disabled={busy || switched} className="space-y-5" aria-busy={busy}>
            <Card className="stock-doc-section grid gap-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
              <Input label="Dibutuhkan pada" type="date" value={neededBy} onChange={e => setNeededBy(e.target.value)} />
              <Textarea label="Catatan" rows={2} placeholder="Opsional" value={note} error={noteError} onChange={e => setNote(e.target.value)} />
            </Card>
            <Card className="stock-doc-lines">
              <div className="stock-doc-section space-y-4">
                <h2>Barang diminta ({lines.length})</h2>
                {pq.error && <MessageStrip tone="error">Daftar produk gagal dimuat. <Button variant="secondary" onClick={() => void pq.refetch()}>Coba lagi</Button></MessageStrip>}
                <div className="stock-doc-picker">
                  <Input type="search" label="Cari produk atau SKU" value={search}
                    onChange={e => { setSearch(e.target.value); setPickKey(''); setErr(null) }} placeholder="Nama atau SKU" />
                  <Select label="Produk dan ukuran" value={pickKey} onChange={e => { setPickKey(e.target.value); setErr(null) }}>
                    <option value="">{pq.loading ? 'Memuat produk…' : options.length === 0 ? 'Tidak ada produk yang cocok' : 'Pilih barang'}</option>
                    {options.slice(0, 200).map(o => <option key={o.key} value={o.key}>{o.label}</option>)}
                  </Select>
                  <Button variant="secondary" icon={<Plus size={16} />} onClick={addLine} disabled={!pickKey}>Tambah</Button>
                </div>
                {options.length > 200 && <p className="text-sm text-ink-700">Menampilkan 200 dari {options.length} varian. Persempit pencarian dengan nama atau SKU.</p>}
                {lines.length === 0 && <p className="text-sm text-ink-700">Pilih produk dan ukuran, lalu tekan Tambah.</p>}
              </div>
              {lines.length > 0 && (
                <table className="stock-doc-draft" aria-label="Barang diminta">
                  <thead><tr><th>Produk / SKU</th><th className="stock-doc-num">Ukuran</th><th className="stock-doc-num">Jumlah diminta</th><th><span className="sr-only">Hapus</span></th></tr></thead>
                  <tbody>
                    {lines.map((l, i) => (
                      <tr key={lineKey(l)}>
                        <td><strong>{l.productName}</strong><span className="block text-xs text-ink-700">{l.sku}</span>{l.note && <p>{l.note}</p>}</td>
                        <td className="stock-doc-num" data-col-label="Ukuran">{variantLabel(l.variantSize)}</td>
                        <td className="stock-doc-num" data-col-label="Jumlah diminta">
                          <Input id={'pb-qty-' + i} inputMode="numeric" required value={l.qty} error={quantityError(l.qty)}
                            aria-label={`Jumlah diminta ${l.productName} ${l.variantSize}`}
                            onChange={e => { const qty = e.target.value; setLines(ls => ls.map(x => x === l ? { ...x, qty } : x)); setErr(null) }} />
                        </td>
                        <td className="stock-doc-remove text-right">
                          <IconButton tone="danger" label={`Hapus ${l.productName} ${l.variantSize}`}
                            onClick={() => { setLines(ls => ls.filter(x => x !== l)); setErr(null) }}>
                            <Trash2 size={16} />
                          </IconButton>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </Card>
          </fieldset>
          <div className="stock-doc-footer">
            {err && <p role="alert" className="basis-full text-sm text-danger">{err}</p>}
            <span className="mr-auto text-sm text-ink-700" aria-live="polite">
              {valid ? `${lines.reduce((sum, l) => sum + Number(l.qty), 0).toLocaleString('id-ID')} unit` : 'Periksa jumlah barang'}
            </span>
            <Button aria-disabled={busy} disabled={switched} onClick={save}>{busy ? 'Menyimpan…' : 'Simpan draf'}</Button>
          </div>
        </>
      )}
    </div>
  )
}
