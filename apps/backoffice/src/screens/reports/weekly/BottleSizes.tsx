import { useEffect, useState } from 'react'
import { ArrowLeft } from 'lucide-react'
import type { BottleSize } from '@mandalika/api'
import { api } from '../../../api'
import { Button } from '../../../ui/Button'
import { ListTitle } from '../../../ui/ListTitle'
import { MessageStrip } from '../../../ui/MessageStrip'
import { PageHeader } from '../../../ui/PageHeader'
import { Switch } from '../../../ui/Switch'
import { formatCount } from '../../../lib/countLabel'
import { sizeRows, type SizeRow } from './sizeList'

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
                <tr key={r.size}>
                  <th scope="row" className="px-4 py-3 text-left font-bold text-ink-900">
                    {r.size}
                    {r.onlyInSales && <span className="ml-2 rounded-md border border-paper-2 px-1.5 py-0.5 text-[11px] font-normal text-ink-700">hanya di penjualan</span>}
                  </th>
                  <td className="px-4 py-3 text-right tabular-nums">{formatCount(r.variantCount)}</td>
                  <td className="px-4 py-2"><SizeControl row={r} busy={p.pending.includes(r.size)} onSet={(v) => p.onSet(r.size, v)} /></td>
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

/** Ukuran botol: loads the list and the month's unclassified sizes, saves each choice at once and rolls a failed one back. */
export function BottleSizes({ month, onBack }: { month: string; onBack: () => void }) {
  const [list, setList] = useState<BottleSize[] | null>(null)
  const [unclassified, setUnclassified] = useState<string[]>([])
  const [loadError, setLoadError] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [settled, setSettled] = useState<Record<string, boolean>>({})
  // The choice shown while its save is on its way; dropped (rolled back) when the save fails.
  const [optimistic, setOptimistic] = useState<Record<string, boolean>>({})
  const [message, setMessage] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    setList(null)
    setLoadError(null)
    api.listBottleSizes().then(
      (sizes) => live && setList(sizes),
      (e: unknown) => live && setLoadError(messageOf(e)),
    )
    api.getWeeklyAchievement(month).then(
      (r) => live && (setUnclassified(r.unclassifiedSizes), setNote(null)),
      () => live && setNote('Ukuran yang hanya muncul di penjualan bulan ini tidak bisa ditampilkan sekarang.'),
    )
    return () => {
      live = false
    }
  }, [month, attempt])

  const set = async (size: string, countsAsBottle: boolean) => {
    setMessage(null)
    setOptimistic((o) => ({ ...o, [size]: countsAsBottle }))
    try {
      const fresh = await api.setBottleSize({ size, countsAsBottle })
      setList(fresh)
      setSettled((s) => ({ ...s, [size]: countsAsBottle }))
    } catch (e) {
      setMessage(`Gagal menyimpan ${size}. Pengaturan dikembalikan. ${messageOf(e)}`)
    } finally {
      setOptimistic((o) => Object.fromEntries(Object.entries(o).filter(([k]) => k !== size)))
    }
  }

  const rows = sizeRows(list ?? [], unclassified, settled).map((r) => (r.size in optimistic ? { ...r, countsAsBottle: optimistic[r.size] } : r))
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
