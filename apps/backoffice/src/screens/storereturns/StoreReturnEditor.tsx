import { useMemo, useRef, useState } from 'react'
import { fetchAllPages, type Product, type StoreReturn, type StoreReturnReasonCode } from '@mandalika/api'
import { variantLabel } from '@mandalika/types'
import { ArrowLeft, Plus, Save, Trash2 } from 'lucide-react'
import { api } from '../../api'
import { useStockDocumentGuard } from '../../hooks/useStockDocumentGuard'
import { MessageStrip } from '../../ui/MessageStrip'
import { useOutlet } from '../../outlet'
import { usePolledQuery } from '../../hooks/usePolledQuery'
import { STORE_RETURN_REASONS } from '../../lib/labels/storeReturn'
import { Button } from '../../ui/Button'
import { Card } from '../../ui/Card'
import { IconButton } from '../../ui/IconButton'
import { Input, Select, Textarea } from '../../ui/Field'
import { PageHeader } from '../../ui/PageHeader'
import { MAX_LINE_NOTE_LEN, MAX_NOTE_LEN, buildStoreReturnBody, invalidField, lineError, type FormLine } from './storeReturnForm'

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
  const { activeOutletId, activeOutletName } = useOutlet()
  const [origin, setOrigin] = useState({ id: draft?.outletId ?? activeOutletId, name: draft?.outletName ?? activeOutletName })
  if (!origin.id && activeOutletId) setOrigin({ id: activeOutletId, name: activeOutletName })
  const activeOutlet = origin.id
  const switched = activeOutlet !== activeOutletId
  const blocked = !activeOutlet || switched

  const pq = usePolledQuery<Product[]>(() => blocked ? Promise.resolve([]) : fetchAllPages((page, limit) => api.listProducts(page, limit)), [activeOutlet, blocked], 600000)
  const wq = usePolledQuery(() => api.listWarehouses(), [], 600000)
  const [warehouseId, setWarehouseId] = useState(draft?.warehouseId ?? '')
  const [lines, setLines] = useState<FormLine[]>(() => initialLines(draft))
  const [note, setNote] = useState(draft?.note ?? '')
  const [search, setSearch] = useState('')
  const [pickKey, setPickKey] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [submitted, setSubmitted] = useState(false)
  const dirty = note !== (draft?.note ?? '') || warehouseId !== (draft?.warehouseId ?? '') ||
    JSON.stringify(lines) !== JSON.stringify(initialLines(draft))
  const savedRef = useStockDocumentGuard('retur', dirty, busy)
  const lock = useRef(false)
  const warehouses = (wq.data ?? []).filter(w => w.isActive !== false)
  const warehouseOk = warehouses.some(w => w.id === warehouseId)
  const total = lines.reduce((sum, line) => sum + Number(line.qty), 0)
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
      for (const v of p.variants) {
        if (q && !p.name.toLowerCase().includes(q) && !v.sku?.toLowerCase().includes(q)) continue
        const line = { productId: p.id, productName: p.name, variantSize: v.size }
        out.push({ key: lineKey(line), label: `${p.name} · ${variantLabel(v.size)}${v.sku ? ` (${v.sku})` : ''}`, line })
      }
    }
    return out
  }, [pq.data, search])

  const patch = (key: string, fn: (l: FormLine) => FormLine) => setLines((ls) => ls.map((l) => (lineKey(l) === key ? fn(l) : l)))

  const addLine = () => {
    const opt = options.find((o) => o.key === pickKey)
    if (!opt) return
    if (lines.some((l) => lineKey(l) === opt.key)) {
      setErr('SKU ini sudah ada di daftar. Ubah jumlah pada baris yang tersedia.')
      return
    }
    setErr(null)
    setLines((ls) => [...ls, { ...opt.line, qty: '1', reasonCode: '', note: '' }])
    setPickKey('')
  }

  const save = async () => {
    if (blocked || lock.current) return
    setSubmitted(true)
    setErr(null)
    if (!warehouseOk) return document.getElementById('ret-warehouse')?.focus()
    if (!lines.length) return document.getElementById('ret-product')?.focus()
    const index = lines.findIndex(l => lineError(l))
    if (index >= 0) {
      const line = lines[index]
      const field = invalidField(line)
      document.getElementById('ret-' + field + index)?.focus()
      return
    }
    const body = buildStoreReturnBody({ warehouseId, note, lines })
    const key = keyFor(JSON.stringify({ activeOutlet, draftId: draft?.id ?? null, body }))
    lock.current = true
    setBusy(true)
    try {
      const saved = draft ? await api.updateStoreReturn(draft.id, body, key) : await api.createStoreReturn(body, key)
      savedRef.current = true
      onSaved(saved.id)
    } catch (e: unknown) {
      setErr(e instanceof Error ? e.message : 'Gagal menyimpan retur.')
    } finally {
      lock.current = false
      setBusy(false)
    }
  }

  return (
    <div className="space-y-5">
      <PageHeader title={draft ? `Ubah ${draft.number}` : 'Retur ke Gudang Baru'}
        meta={origin.name ?? activeOutletName ?? 'Pilih outlet asal'}
        actions={<Button variant="secondary" disabled={busy} icon={<ArrowLeft size={16} />} onClick={onCancel}>Kembali</Button>}
      />
      {blocked && <MessageStrip tone="warning">{switched
        ? `Pilih kembali ${origin.name ?? 'outlet asal'} untuk melanjutkan. Isian masih tersimpan di halaman ini.`
        : 'Pilih satu outlet di kanan atas untuk membuat retur baru.'}</MessageStrip>}
      <fieldset disabled={busy || blocked} className="space-y-5">
        <Card className="stock-doc-section space-y-4">
          <h2>Tujuan retur</h2>
          {wq.error && <MessageStrip tone="error">Gudang gagal dimuat. <Button variant="secondary" onClick={() => void wq.refetch()}>Coba lagi</Button></MessageStrip>}
          <div className="grid gap-4 sm:grid-cols-2">
            <Select id="ret-warehouse" required label="Gudang tujuan" value={warehouseId} onChange={e => setWarehouseId(e.target.value)}
              error={!warehouseOk && !wq.loading && (submitted || warehouseId) ? 'Pilih gudang tujuan yang aktif.' : undefined}>
              <option value="">{wq.loading ? 'Memuat gudang…' : 'Pilih gudang…'}</option>
              {warehouses.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}
            </Select>
            <Textarea label="Catatan" rows={2} maxLength={MAX_NOTE_LEN} placeholder="Opsional" value={note} onChange={e => setNote(e.target.value)} />
          </div>
        </Card>
        <Card className="stock-doc-lines ret-edit">
          <div className="stock-doc-section space-y-4">
            <h2>Barang retur ({lines.length})</h2>
            {pq.error && <MessageStrip tone="error">Produk gagal dimuat. <Button variant="secondary" onClick={() => void pq.refetch()}>Coba lagi</Button></MessageStrip>}
            <div className="stock-doc-picker">
              <Input label="Cari produk / SKU" value={search} onChange={e => { setSearch(e.target.value); setPickKey('') }} placeholder="Ketik nama atau SKU" />
              <Select id="ret-product" label="Produk" value={pickKey} onChange={e => { setPickKey(e.target.value); setErr(null) }}>
                <option value="">{pq.loading ? 'Memuat produk…' : !options.length ? 'Tidak ada produk yang cocok' : 'Pilih produk…'}</option>
                {options.map(o => <option key={o.key} value={o.key}>{o.label}</option>)}
              </Select>
              <Button variant="secondary" icon={<Plus size={16} />} onClick={addLine} disabled={!pickKey}>Tambah</Button>
            </div>
            {!lines.length && <p role={submitted ? 'alert' : undefined} className={submitted ? 'text-sm text-danger' : 'text-sm text-ink-700'}>Tambahkan minimal satu barang.</p>}
          </div>
          {lines.length > 0 && <table aria-label="Barang retur">
            <thead><tr>
              <th>Produk</th><th className="stock-doc-num">Jumlah</th><th>Alasan</th><th>Catatan</th><th><span className="sr-only">Hapus</span></th>
            </tr></thead>
            <tbody>
              {lines.map((l, i) => {
                const label = `${l.productName} ${l.variantSize}`
                const key = lineKey(l)
                const field = invalidField(l)
                const error = submitted || field === 'qty' ? lineError(l) : null
                return (
                  <tr key={key} className="align-top">
                    <td><strong>{l.productName}</strong><span className="block text-ink-700">{variantLabel(l.variantSize)}</span></td>
                    <td data-col-label="Jumlah" className="stock-doc-num">
                      <Input id={'ret-qty' + i} inputMode="numeric" required value={l.qty} aria-label={`Jumlah ${label}`}
                        error={field === 'qty' && error} onChange={e => patch(key, x => ({ ...x, qty: e.target.value }))} />
                    </td>
                    <td data-col-label="Alasan">
                      <Select id={'ret-reason' + i} aria-label={`Alasan ${label}`} required value={l.reasonCode} error={field === 'reason' && error}
                        onChange={e => patch(key, x => ({ ...x, reasonCode: e.target.value as StoreReturnReasonCode | '' }))}>
                        <option value="">Pilih alasan…</option>
                        {STORE_RETURN_REASONS.map(r => <option key={r.code} value={r.code}>{r.label}</option>)}
                      </Select>
                    </td>
                    <td data-col-label="Catatan">
                      <Input id={'ret-note' + i} maxLength={MAX_LINE_NOTE_LEN} aria-label={`Catatan ${label}`} error={field === 'note' && error}
                        required={l.reasonCode === 'other'} placeholder={l.reasonCode === 'other' ? 'Wajib' : 'Opsional'} value={l.note}
                        onChange={e => patch(key, x => ({ ...x, note: e.target.value }))} />
                    </td>
                    <td className="stock-doc-remove">
                      <IconButton tone="danger" label={`Hapus ${label}`} onClick={() => { setErr(null); setLines(ls => ls.filter(x => lineKey(x) !== key)) }}>
                        <Trash2 size={16} />
                      </IconButton>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>}
        </Card>
      </fieldset>
      <div className="stock-doc-footer">
        {err && <p role="alert" className="basis-full text-sm text-danger">{err}</p>}
        <span className="mr-auto text-sm" aria-live="polite">{lines.some(l => invalidField(l) === 'qty') ? 'Periksa jumlah' : total.toLocaleString('id-ID') + ' unit'}</span>
        <Button icon={<Save size={16} />} loading={busy} disabled={blocked || wq.loading} onClick={() => void save()}>Simpan draf</Button>
      </div>
    </div>
  )
}
