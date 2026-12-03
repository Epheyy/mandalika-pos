import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { fetchAllPages, type Product, type StockIoDirection, type StockIoDocument, type StockIoReasonCode } from '@mandalika/api'
import { variantLabel } from '@mandalika/types'
import { ArrowLeft, FileUp, Plus, Save, Send, Trash2 } from 'lucide-react'
import { api } from '../../api'
import { useOutlet } from '../../outlet'
import { usePolledQuery } from '../../hooks/usePolledQuery'
import { TableSkeleton } from '../../components/Skeleton'
import { DEFAULT_TIMEZONE, dayInZone, shiftDay } from '../../lib/businessDay'
import { newIdempotencyKey } from '../../lib/inventoryApproval'
import { STOCK_IO_DIRECTION, STOCK_IO_REASON } from '../../lib/labels/stockIo'
import { Button } from '../../ui/Button'
import { Card } from '../../ui/Card'
import { useConfirm } from '../../ui/ConfirmDialog'
import { IconButton } from '../../ui/IconButton'
import { Input, Select, Textarea, fieldClass } from '../../ui/Field'
import { PageHeader } from '../../ui/PageHeader'
import { encodeSku } from '../inventory/kartuStokUrl'
import { notifyApprovalsChanged } from '../approvals/useApprovalCount'
import { outletOpts } from './outletOpts'
import { StockIoImportPanel } from './StockIoImportPanel'
import { buildScanCatalog, handleScanEnter, type LineFactory, type ScanVariant } from './stockIoScan'
import {
  MAX_NOTE_LEN,
  REASONS_BY_DIRECTION,
  approvalPreview,
  BACKDATED_HINT,
  duplicateLineError,
  isBackdated,
  isGiftHint,
  lineError,
  overStockWarning,
  resolveOutletZone,
  returnHint,
  toInput,
  totals,
  withDirection,
  type FormLine,
} from './stockIoForm'
import type { StockIoPrefill } from './stockIoRoute'
import { storeReturnHash } from '../storereturns/storeReturnRoute'

const MAX_LINES = 500
const GIFT_HINT = 'Barang yang diberikan bersama penjualan sudah dikurangi otomatis (hadiah per penjualan). Jangan dicatat lagi di sini.'
/** How long a scan message stays on screen. */
const SCAN_MESSAGE_MS = 3000
const APPROVAL_NOTICE = 'Dokumen ini akan menunggu persetujuan.'
/** The server accepts today minus this many days. */
const MAX_BACKDATE_DAYS = 7

const lineLabel = (l: Pick<FormLine, 'productName' | 'variantSize'>) => `${l.productName} · ${variantLabel(l.variantSize)}`

function draftLines(draft: StockIoDocument): FormLine[] {
  return draft.lines.map((l) => ({
    key: l.id,
    productId: l.productId,
    variantSize: l.variantSize,
    productName: l.productName ?? l.productId,
    // A saved document shows the server's live quantity.
    stockNow: l.liveQty,
    direction: l.direction,
    qty: String(l.qty),
    reasonCode: l.reasonCode,
    note: l.note ?? '',
  }))
}

interface StockIoFormProps {
  /** The outlet this document belongs to: the route's, else the active one, else the picked one; for a draft its own. */
  outletId: string
  /** Present when editing a draft. */
  draft?: StockIoDocument
  prefill?: StockIoPrefill
  onCancel: () => void
  onSaved: (id: string, outletId: string) => void
}

/** Create or edit a draft Stok Masuk/Keluar document, and optionally send it (Kirim). */
export function StockIoForm({ outletId, draft, prefill, onCancel, onSaved }: StockIoFormProps) {
  const { outlets } = useOutlet()
  const ask = useConfirm()
  const outletName = draft?.outletName ?? outlets.find((o) => o.id === outletId)?.name ?? 'Outlet'
  // The outlet's zone comes from its own list call: the switcher's outlets are empty for a user who cannot switch.
  const zoneQ = usePolledQuery(() => api.listOutlets(), [], 600000)
  const zone = resolveOutletZone(zoneQ.data, outletId, zoneQ.error !== null)
  const zoneReady = zone !== null
  // "Today" and the allowed window are the outlet's local days, as on the server.
  const today = dayInZone(new Date().toISOString(), zone ?? DEFAULT_TIMEZONE)
  const earliest = shiftDay(today, -MAX_BACKDATE_DAYS)
  const pq = usePolledQuery<Product[]>(() => fetchAllPages((page, limit) => api.listProducts(page, limit)), [], 600000)
  const stockQ = usePolledQuery(() => api.getTransferLocationStock('outlet', outletId), [outletId], 60000)
  const settingsQ = usePolledQuery(() => api.getAppSettings(), [], 600000)
  const approvalOn = settingsQ.data?.inventoryApprovalRequired === true

  const stockBySku = useMemo(() => {
    const m = new Map<string, number>()
    for (const r of stockQ.data ?? []) m.set(encodeSku(r), r.stock)
    return m
  }, [stockQ.data])

  const nextKey = useRef(0)
  const newKey = () => `n${nextKey.current++}`
  const [lines, setLines] = useState<FormLine[]>(() => (draft ? draftLines(draft) : []))
  const [note, setNote] = useState(draft?.note ?? '')
  // Only a date the user picked is state: a draft's own date wins, else today in the outlet zone once it is known.
  const [pickedDate, setPickedDate] = useState<string | null>(null)
  const transactionDate = pickedDate ?? draft?.transactionDate ?? today
  const [search, setSearch] = useState('')
  const [pickKey, setPickKey] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  // One key per user action, kept across retries: a retry after a lost response replays the same write. A save is
  // tied to the content it was minted for (an edit gets a new key); a submit is tied to the document.
  const saveKey = useRef<{ sig: string; key: string } | null>(null)
  const submitKey = useRef<{ id: string; key: string } | null>(null)
  // The document a failed Kirim already saved, so its retry only submits instead of saving again.
  const savedDoc = useRef<{ id: string; sig: string } | null>(null)

  const options = useMemo(() => {
    const q = search.trim().toLowerCase()
    const out: Array<{ key: string; label: string; productId: string; productName: string; variantSize: string }> = []
    for (const p of pq.data ?? []) {
      if (!p.id || !p.isActive) continue
      if (q && !p.name.toLowerCase().includes(q) && !p.variants.some((v) => v.sku?.toLowerCase().includes(q))) continue
      for (const v of p.variants) {
        const sku = { productId: p.id, variantSize: v.size }
        out.push({ key: encodeSku(sku), label: `${p.name} · ${variantLabel(v.size)}${v.sku ? ` (${v.sku})` : ''}`, ...sku, productName: p.name })
      }
    }
    return out.slice(0, 200)
  }, [pq.data, search])

  // One place that builds a fresh line: the picker, the scanner and the import all use it.
  const lineFor: LineFactory = (sku: ScanVariant, direction) => ({
    key: newKey(),
    ...sku,
    stockNow: stockBySku.get(encodeSku(sku)) ?? 0,
    direction,
    qty: '1',
    reasonCode: '',
    note: '',
  })

  const addLine = (sku: ScanVariant, direction: StockIoDirection = 'in') => setLines((ls) => [...ls, lineFor(sku, direction)])

  // Scanner: a keyboard-wedge scanner types the code and presses Enter in the search box.
  const scanCat = useMemo(() => buildScanCatalog(pq.data ?? []), [pq.data])
  const [scanDir, setScanDir] = useState<StockIoDirection>('in')
  const [scanMsg, setScanMsg] = useState<string | null>(null)
  const [importOpen, setImportOpen] = useState(false)
  const scanTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  useEffect(() => () => { if (scanTimer.current) clearTimeout(scanTimer.current) }, [])
  const onSearchKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return
    e.preventDefault()
    const r = handleScanEnter(search, scanCat, lines, scanDir, lineFor)
    if (r.message === null) return
    setLines(r.lines)
    if (r.clearSearch) setSearch('')
    setScanMsg(r.message)
    if (scanTimer.current) clearTimeout(scanTimer.current)
    scanTimer.current = setTimeout(() => setScanMsg(null), SCAN_MESSAGE_MS)
    // The search input stays mounted and no new row grabs focus, so the next scan lands here too.
    searchRef.current?.focus()
    // A failed scan keeps its text visible but selected: the scanner's next code replaces it.
    if (r.selectSearch) searchRef.current?.select()
  }

  // A route prefill adds its line once, when the product list and the outlet's stock are in.
  const prefilled = useRef(false)
  useEffect(() => {
    if (prefilled.current || !prefill || draft || !pq.data || !stockQ.data) return
    const p = pq.data.find((x) => x.id === prefill.productId)
    prefilled.current = true
    if (!p) return
    setLines((ls) => [
      ...ls,
      {
        key: newKey(),
        productId: prefill.productId,
        variantSize: prefill.variantSize,
        productName: p.name,
        stockNow: stockBySku.get(encodeSku(prefill)) ?? 0,
        direction: prefill.direction ?? 'in',
        qty: '1',
        reasonCode: '',
        note: '',
      },
    ])
  }, [prefill, draft, pq.data, stockQ.data, stockBySku])

  const patch = (key: string, change: (l: FormLine) => FormLine) => setLines((ls) => ls.map((l) => (l.key === key ? change(l) : l)))

  const dupError = duplicateLineError(lines)
  const noteTooLong = Array.from(note).length > MAX_NOTE_LEN
  const sums = totals(lines)
  const backdated = isBackdated(transactionDate, today)
  const blocked = dupError !== null || noteTooLong || lines.length === 0 || !zoneReady

  /** First problem in the form as a message, or null. The server re-checks all of it. */
  const problem = (): string | null => {
    if (lines.length === 0) return 'Tambahkan minimal satu barang.'
    if (lines.length > MAX_LINES) return `Maksimal ${MAX_LINES} baris per dokumen.`
    if (noteTooLong) return 'catatan terlalu panjang'
    if (transactionDate === '') return 'Tanggal transaksi wajib diisi.'
    for (const l of lines) {
      const e = lineError(l)
      if (e) return `${lineLabel(l)}: ${e}`
    }
    return duplicateLineError(lines)
  }

  /** Creates or updates the draft; returns its id. */
  const save = async (): Promise<string> => {
    const input = toInput(note, lines, transactionDate)
    const existingId = savedDoc.current?.id ?? draft?.id ?? null
    const sig = JSON.stringify({ outletId, existingId, input })
    if (savedDoc.current?.sig === sig) return savedDoc.current.id
    if (saveKey.current?.sig !== sig) saveKey.current = { sig, key: newIdempotencyKey() }
    const opts = outletOpts(outletId)
    const doc = existingId
      ? await api.updateStockIo(existingId, input, saveKey.current.key, opts)
      : await api.createStockIo(input, saveKey.current.key, opts)
    savedDoc.current = { id: doc.id, sig: JSON.stringify({ outletId, existingId: doc.id, input }) }
    saveKey.current = null
    return doc.id
  }

  const run = async (send: boolean) => {
    const bad = problem()
    if (bad) return setErr(bad)
    if (send) {
      const { confirmed } = await ask({
        title: 'Kirim dokumen ini?',
        consequence: approvalPreview(approvalOn, lines, backdated)
          ? 'Dokumen dikirim dan menunggu persetujuan. Stok berubah setelah disetujui.'
          : 'Dokumen dikirim dan langsung diposting. Stok berubah sekarang.',
        confirmLabel: 'Kirim',
      })
      if (!confirmed) return
    }
    setBusy(true)
    setErr(null)
    try {
      const id = await save()
      if (send) {
        if (submitKey.current?.id !== id) submitKey.current = { id, key: newIdempotencyKey() }
        await api.submitStockIo(id, submitKey.current.key, outletOpts(outletId))
        submitKey.current = null
        notifyApprovalsChanged()
      }
      onSaved(id, outletId)
    } catch (e: unknown) {
      setErr(e instanceof Error ? e.message : 'Gagal menyimpan dokumen.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title={draft ? `Ubah ${draft.number}` : 'Dokumen Stok Masuk/Keluar Baru'}
        subtitle={`Outlet: ${outletName}`}
        actions={
          <>
            <Button variant="secondary" icon={<ArrowLeft className="w-4 h-4" />} onClick={onCancel}>Batal</Button>
            <Button variant="secondary" icon={<Save className="w-4 h-4" />} loading={busy} disabled={blocked} onClick={() => void run(false)}>Simpan draf</Button>
            <Button icon={<Send className="w-4 h-4" />} loading={busy} disabled={blocked} onClick={() => void run(true)}>Kirim</Button>
          </>
        }
      />

      <Card className="p-5 space-y-4">
        <div className="max-w-xs">
          <Input
            type="date" label="Tanggal transaksi" value={transactionDate} min={earliest} max={today}
            onChange={(e) => setPickedDate(e.target.value)} disabled={!zoneReady}
            hint={backdated ? BACKDATED_HINT : undefined}
          />
        </div>
        <Textarea
          label="Catatan dokumen" rows={2} placeholder="Opsional" maxLength={MAX_NOTE_LEN}
          value={note} onChange={(e) => setNote(e.target.value)}
          error={noteTooLong ? 'catatan terlalu panjang' : undefined}
        />
      </Card>

      <Card className="p-5 space-y-4">
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-[200px] flex-1">
            <Input
              ref={searchRef} label="Cari produk / SKU" value={search} onChange={(e) => setSearch(e.target.value)}
              onKeyDown={onSearchKey} placeholder="Ketik nama atau SKU, atau scan barcode"
            />
          </div>
          <div role="group" aria-label="Arah scan" className="flex items-center gap-2 pb-1.5">
            <span className="text-[13px] font-bold text-ink-700">Scan:</span>
            {(['in', 'out'] as const).map((d) => (
              <Button key={d} size="sm" variant={scanDir === d ? 'primary' : 'secondary'} aria-pressed={scanDir === d} onClick={() => { setScanDir(d); searchRef.current?.focus() }}>
                {STOCK_IO_DIRECTION[d].label}
              </Button>
            ))}
          </div>
          <div className="min-w-[260px] flex-[2]">
            <Select label="Barang" value={pickKey} onChange={(e) => setPickKey(e.target.value)}>
              <option value="">{pq.loading ? 'Memuat produk…' : 'Pilih barang…'}</option>
              {options.map((o) => <option key={o.key} value={o.key}>{o.label}</option>)}
            </Select>
          </div>
          <Button
            variant="secondary" icon={<Plus className="w-4 h-4" />} disabled={!pickKey}
            onClick={() => {
              const opt = options.find((o) => o.key === pickKey)
              if (!opt) return
              addLine(opt)
              setPickKey('')
            }}
          >
            Tambah
          </Button>
          <Button variant="secondary" icon={<FileUp className="w-4 h-4" />} onClick={() => setImportOpen(true)}>Impor baris</Button>
        </div>

        <p aria-live="polite" className="min-h-5 text-sm font-bold text-ink-700">{scanMsg}</p>
        <StockIoImportPanel open={importOpen} onClose={() => setImportOpen(false)} cat={scanCat} lines={lines} newLine={lineFor} onApply={setLines} />

        {lines.length === 0 ? (
          pq.loading && prefill ? <TableSkeleton /> : <p className="text-sm text-ink-500">Belum ada barang.</p>
        ) : (
          <table className="w-full">
            <thead>
              <tr className="border-b border-paper-2 bg-paper-1">
                {['Produk', 'Stok kini', 'Arah', 'Qty', 'Alasan', 'Catatan', ''].map((h) => (
                  <th key={h} className="text-left px-3 py-2 text-xs font-black text-ink-700 uppercase tracking-wider">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-paper-2">
              {lines.map((l) => {
                const over = overStockWarning(l)
                return (
                  <tr key={l.key} className="align-top">
                    <td className="px-3 py-2 text-sm font-bold text-ink-900">{lineLabel(l)}</td>
                    <td className="px-3 py-2 text-sm text-ink-700">{l.stockNow}</td>
                    <td className="px-3 py-2 w-32">
                      <select
                        className={`${fieldClass} py-1.5`} aria-label={`Arah ${lineLabel(l)}`} value={l.direction}
                        onChange={(e) => patch(l.key, (x) => withDirection(x, e.target.value as StockIoDirection))}
                      >
                        {(['in', 'out'] as const).map((d) => <option key={d} value={d}>{STOCK_IO_DIRECTION[d].label}</option>)}
                      </select>
                    </td>
                    <td className="px-3 py-2 w-28">
                      <input
                        type="number" min={1} step={1} className={`${fieldClass} py-1.5`} aria-label={`Qty ${lineLabel(l)}`} value={l.qty}
                        onChange={(e) => patch(l.key, (x) => ({ ...x, qty: e.target.value }))}
                      />
                    </td>
                    <td className="px-3 py-2 min-w-[190px]">
                      <select
                        className={`${fieldClass} py-1.5`} aria-label={`Alasan ${lineLabel(l)}`} value={l.reasonCode}
                        onChange={(e) => patch(l.key, (x) => ({ ...x, reasonCode: e.target.value as StockIoReasonCode | '' }))}
                      >
                        <option value="">Pilih alasan…</option>
                        {REASONS_BY_DIRECTION[l.direction].map((r) => <option key={r} value={r}>{STOCK_IO_REASON[r].label}</option>)}
                      </select>
                      {isGiftHint(l) && <p className="mt-1 text-xs text-ink-700">{GIFT_HINT}</p>}
                      {returnHint(l.direction, l.reasonCode) && (
                        <p className="mt-1 text-xs text-ink-700">
                          <a className="underline" href={storeReturnHash({ kind: 'create' })}>{returnHint(l.direction, l.reasonCode)}</a>
                        </p>
                      )}
                      {over && <p className="mt-1 text-xs font-bold text-warn-strong">{over}</p>}
                    </td>
                    <td className="px-3 py-2 min-w-[180px]">
                      <input
                        type="text" maxLength={MAX_NOTE_LEN} className={`${fieldClass} py-1.5`} aria-label={`Catatan ${lineLabel(l)}`}
                        placeholder={l.reasonCode === 'other' ? 'Wajib' : 'Opsional'} value={l.note}
                        onChange={(e) => patch(l.key, (x) => ({ ...x, note: e.target.value }))}
                      />
                    </td>
                    <td className="px-3 py-2 text-right">
                      <IconButton tone="danger" label={`Hapus ${lineLabel(l)}`} onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}>
                        <Trash2 className="w-4 h-4" />
                      </IconButton>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}

        {lines.length > 0 && <p className="text-sm text-ink-700">Masuk {sums.inQty} · Keluar {sums.outQty}</p>}
        {approvalPreview(approvalOn, lines, backdated) && <p className="text-sm font-bold text-warn-strong">{APPROVAL_NOTICE}</p>}
        {dupError && <p className="text-sm text-danger">{dupError}</p>}
        {err && <p className="text-sm text-danger">{err}</p>}
      </Card>
    </div>
  )
}

interface StockIoEditProps {
  id: string
  /** The document's outlet from the link; the load names it. */
  outletId?: string
  onBack: () => void
  onSaved: (id: string, outletId: string) => void
}

/** The edit form for a draft, loaded by id so a reload or a pasted link lands on it. */
export function StockIoEdit({ id, outletId, onBack, onSaved }: StockIoEditProps) {
  // Loaded once: the form seeds its fields from the draft, and a poll must not re-seed what the user is typing.
  const q = usePolledQuery<StockIoDocument>(() => api.getStockIo(id, outletId ? outletOpts(outletId) : undefined), [id, outletId], 24 * 3600 * 1000)
  const doc = q.data
  const bounced = useRef(false)
  const mayEdit = !!doc && doc.status === 'draft'
  useEffect(() => {
    if (!doc || mayEdit || bounced.current) return
    bounced.current = true
    onBack()
  }, [doc, mayEdit, onBack])
  if (!doc || !mayEdit) {
    return (
      <div className="space-y-5">
        <PageHeader title="Stok Masuk/Keluar" actions={<Button variant="secondary" icon={<ArrowLeft className="w-4 h-4" />} onClick={onBack}>Kembali</Button>} />
        <Card className="p-8">{q.error ? <p className="text-sm text-danger">{q.error}</p> : <TableSkeleton />}</Card>
      </div>
    )
  }
  // The document keeps its own outlet, whatever outlet is active now.
  return <StockIoForm outletId={doc.outletId} draft={doc} onCancel={onBack} onSaved={onSaved} />
}
