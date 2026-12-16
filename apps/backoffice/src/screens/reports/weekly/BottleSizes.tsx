import { useEffect, useRef, useState } from 'react'
import { ArrowLeft } from 'lucide-react'
import type { BottleSize } from '@mandalika/api'
import { api } from '../../../api'
import { Button } from '../../../ui/Button'
import { ListTitle } from '../../../ui/ListTitle'
import { MessageStrip } from '../../../ui/MessageStrip'
import { PageHeader } from '../../../ui/PageHeader'
import { Switch } from '../../../ui/Switch'
import { formatCount } from '../../../lib/countLabel'
import { addToOrder, keepOrder, sizeRows, type SizeRow } from './sizeList'

export interface BottleSizesViewProps {
  rows: readonly SizeRow[]
  state: 'loading' | 'error' | 'ready'
  loadError: string | null
  /** Sizes whose save is on its way: their control is off meanwhile. */
  pending: readonly string[]
  /** A failed save, with what was done about it. */
  message: string | null
  /** A gap in what is shown, e.g. the month's sales could not be read. */
  note: string | null
  onSet: (size: string, countsAsBottle: boolean) => void
  onBack: () => void
  onRetry: () => void
}

const label = (size: string) => `${size}: dihitung sebagai botol`

function SizeControl({ row, busy, onSet }: { row: SizeRow; busy: boolean; onSet: (v: boolean) => void }) {
  if (row.countsAsBottle === undefined) {
    return (
      <div className="flex items-center justify-end gap-2">
        <span className="rounded-md bg-warn-bg px-2 py-0.5 text-xs font-bold text-ink-900">Belum diatur</span>
        <div role="group" aria-label={label(row.size)} className="flex gap-1.5">
          <Button size="sm" variant="secondary" disabled={busy} onClick={() => onSet(true)}>Ya</Button>
          <Button size="sm" variant="secondary" disabled={busy} onClick={() => onSet(false)}>Tidak</Button>
        </div>
      </div>
    )
  }
  return (
    <div className="flex items-center justify-end gap-2">
      <span className="text-sm text-ink-700">{row.countsAsBottle ? 'Ya' : 'Tidak'}</span>
      <Switch checked={row.countsAsBottle} label={label(row.size)} disabled={busy} onChange={onSet} />
    </div>
  )
}

/** Ukuran botol: which size labels count as a bottle. Presentational. */
export function BottleSizesView(p: BottleSizesViewProps) {
  const unset = p.rows.filter((r) => r.countsAsBottle === undefined).length
  const pending = new Set(p.pending)
  return (
    <div className="space-y-5">
      <PageHeader
        title="Ukuran botol"
        subtitle="Menentukan produk mana yang masuk hitungan Pencapaian Mingguan"
        actions={<Button variant="secondary" icon={<ArrowLeft className="h-4 w-4" aria-hidden="true" />} onClick={p.onBack}>Kembali ke Pencapaian Mingguan</Button>}
      />
      {unset > 0 && <MessageStrip tone="warning">{unset} ukuran baru belum diatur. Penjualannya belum dihitung sampai Anda memilih.</MessageStrip>}
      {p.message && <MessageStrip tone="error">{p.message}</MessageStrip>}
      {p.note && <p className="text-xs text-ink-700">{p.note}</p>}
      {p.state === 'loading' && <p role="status" aria-busy="true" className="text-sm text-ink-700">Memuat…</p>}
      {p.state === 'error' && (
        <p role="alert" className="text-sm font-bold text-danger">
          Gagal memuat data. {p.loadError} <button type="button" className="underline" onClick={p.onRetry}>Coba lagi</button>
        </p>
      )}
      {p.state === 'ready' && (
        <section aria-label="Daftar ukuran" className="surface-card overflow-clip rounded-2xl">
          <ListTitle className="border-b border-paper-2" title="Ukuran" count={p.rows.length} description="Disimpan langsung. Berlaku juga untuk bulan yang sudah lewat." />
          <table className="w-full border-collapse text-sm">
            <caption className="sr-only">Ukuran dan apakah dihitung sebagai botol</caption>
            <thead>
              <tr className="text-[11px] font-black text-ink-700">
                <th scope="col" className="px-4 py-2 text-left">Ukuran</th>
                <th scope="col" className="px-4 py-2 text-right">Jumlah varian</th>
                <th scope="col" className="px-4 py-2 text-right">Dihitung botol</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-paper-2">
              {p.rows.map((r) => (
                <tr key={r.size} data-size-row={r.size}>
                  <th scope="row" className="px-4 py-3 text-left font-bold text-ink-900">
                    {r.size}
                    {r.onlyInSales && <span className="ml-2 rounded-md border border-paper-2 px-1.5 py-0.5 text-[11px] font-normal text-ink-700">tidak ada varian</span>}
                  </th>
                  <td className="px-4 py-3 text-right tabular-nums">{formatCount(r.variantCount)}</td>
                  <td className="px-4 py-2"><SizeControl row={r} busy={pending.has(r.size)} onSet={(v) => p.onSet(r.size, v)} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </div>
  )
}

const messageOf = (e: unknown): string => (e instanceof Error ? e.message : 'Terjadi kesalahan.')

/** The saved row of a response goes into the list; the rest of the response is not used, so an older answer cannot undo a newer choice. */
const withSaved = (list: readonly BottleSize[], saved: BottleSize): BottleSize[] =>
  list.some((r) => r.size === saved.size) ? list.map((r) => (r.size === saved.size ? saved : r)) : [...list, saved]

interface Props {
  month: string
  /** The header's outlet choice: the month's unclassified sizes depend on it, so a change reads them again. */
  outletId: string | null
  onBack: () => void
}

/** Ukuran botol: loads the list and the month's unclassified sizes, saves each choice at once and rolls a failed one back. */
export function BottleSizes({ month, outletId, onBack }: Props) {
  const [list, setList] = useState<BottleSize[] | null>(null)
  const [unclassified, setUnclassified] = useState<string[]>([])
  // The order the screen opened with: rows stay where they are while choices are made.
  const [order, setOrder] = useState<string[] | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  // The choice shown while its save is on its way; dropped (rolled back) when the save fails.
  const [optimistic, setOptimistic] = useState<Record<string, boolean>>({})
  const [message, setMessage] = useState<string | null>(null)
  // The size whose new switch should get focus once its row is drawn again; never shown, so not state.
  const focusSize = useRef<string | null>(null)

  useEffect(() => {
    let live = true
    setList(null)
    setLoadError(null)
    setNote(null)
    // The list shows as soon as it is there; the month's unclassified sizes join when they arrive, in whichever order.
    let extras: string[] = []
    let loaded = false
    api.listBottleSizes().then(
      (v) => {
        if (!live) return
        loaded = true
        setList(v)
        setOrder(sizeRows(v, extras).map((r) => r.size))
      },
      (e: unknown) => live && setLoadError(messageOf(e)),
    )
    api.getWeeklyAchievement(month).then(
      (r) => {
        if (!live) return
        extras = r.unclassifiedSizes
        setUnclassified(extras)
        // After the last unset row already shown, so no row moves under the pointer.
        if (loaded) setOrder((o) => (o ? addToOrder(o, extras, (s) => rowsRef.current.find((x) => x.size === s)?.countsAsBottle === undefined) : o))
      },
      () => live && setNote('Ukuran yang hanya muncul di penjualan bulan ini tidak bisa ditampilkan sekarang.'),
    )
    return () => {
      live = false
    }
  }, [month, outletId, attempt])

  const base = sizeRows(list ?? [], unclassified)
  const rowsRef = useRef(base)
  useEffect(() => {
    rowsRef.current = base
  })
  const set = async (size: string, countsAsBottle: boolean) => {
    const wasUnset = base.find((r) => r.size === size)?.countsAsBottle === undefined
    setMessage(null)
    setOptimistic((o) => ({ ...o, [size]: countsAsBottle }))
    try {
      const fresh = await api.setBottleSize({ size, countsAsBottle })
      const saved = fresh.find((r) => r.size === size) ?? { size, variantCount: 0, countsAsBottle }
      if (wasUnset) focusSize.current = size
      setList((prev) => (prev === null ? null : withSaved(prev, saved)))
    } catch (e) {
      setMessage(`Gagal menyimpan ${size}. Pengaturan dikembalikan. ${messageOf(e)}`)
    } finally {
      setOptimistic((o) => Object.fromEntries(Object.entries(o).filter(([k]) => k !== size)))
    }
  }

  // A size that was just set gets focus on its new switch (its Ya/Tidak buttons are gone).
  useEffect(() => {
    const size = focusSize.current
    if (!size) return
    focusSize.current = null
    // Only when focus has nowhere else to be (the pressed button is gone): never pull it away from another row.
    const active = document.activeElement
    if (!active || active === document.body) {
      const row = [...document.querySelectorAll<HTMLElement>('[data-size-row]')].find((e) => e.dataset.sizeRow === size)
      row?.querySelector<HTMLElement>('[role="switch"]')?.focus()
    }
  }, [list])

  const rows = keepOrder(base, order).map((r) => (r.size in optimistic ? { ...r, countsAsBottle: optimistic[r.size] } : r))
  return (
    <BottleSizesView
      rows={rows}
      state={loadError ? 'error' : list ? 'ready' : 'loading'}
      loadError={loadError}
      pending={Object.keys(optimistic)}
      message={message}
      note={note}
      onSet={(s, v) => void set(s, v)}
      onBack={onBack}
      onRetry={() => setAttempt((n) => n + 1)}
    />
  )
}
