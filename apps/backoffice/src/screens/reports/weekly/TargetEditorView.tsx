import { useId, type ReactNode } from 'react'
import { ArrowLeft, Store } from 'lucide-react'
import { Button } from '../../../ui/Button'
import { DisabledHint } from '../../../ui/DisabledHint'
import { EmptyState } from '../../../ui/EmptyState'
import { ListTitle } from '../../../ui/ListTitle'
import { MessageStrip } from '../../../ui/MessageStrip'
import { PageHeader } from '../../../ui/PageHeader'
import { SaveBar, type SaveBarStatus } from '../../../ui/SaveBar'
import { Select } from '../../../ui/Field'
import type { DayGroup } from './weeklyAchievement'
import { TargetGrid } from './TargetGrid'
import type { DraftRow } from './targetDraft'
import { monthLabel } from './weeklyView'

export interface TargetEditorViewProps {
  month: string
  monthOptions: readonly { value: string; label: string }[]
  state: 'loading' | 'error' | 'ready'
  loadError: string | null
  rows: readonly DraftRow[]
  errors: Readonly<Record<string, string>>
  lastEdit: string | null
  /** Names of the rows with unsaved changes. */
  changed: readonly string[]
  status: SaveBarStatus
  message?: string
  /** Why Simpan is off, or null. */
  blockedReason: string | null
  /** The server's refusal after someone else saved, with "Muat ulang". */
  conflict: string | null
  /** Result of "Salin dari bulan lalu". */
  copyInfo: string | null
  copying: boolean
  /** A save or a copy is on its way: the grid, month, copy and discard are off meanwhile. */
  busy: boolean
  /** Leaving is waiting for the running save to finish. */
  waitingToLeave: boolean
  onMonth: (month: string) => void
  onValue: (outletId: string, group: DayGroup, text: string) => void
  onOpenOverrides: (outletId: string) => void
  onCopy: () => void
  onSave: () => void
  onDiscard: () => void
  onReload: () => void
  onRetry: () => void
  onBack: () => void
  /** The exceptions dialog, rendered by the container. */
  dialog?: ReactNode
}

/** Simpan and Batalkan, with one line saying why Simpan is off. */
function EditorSaveBar({ p }: { p: TargetEditorViewProps }) {
  const hintId = useId()
  const blocked = p.blockedReason !== null
  return (
    <SaveBar
      count={p.changed.length}
      items={p.changed}
      status={p.status}
      message={p.message}
      onSave={p.onSave}
      onDiscard={p.onDiscard}
      saveDisabled={blocked || p.busy}
      savingLabel={p.waitingToLeave ? 'Menunggu simpan selesai sebelum keluar…' : undefined}
      saveDescribedBy={p.conflict || (blocked && p.changed.length > 0) ? hintId : undefined}
      discardDisabled={p.busy}
      notice={
        // One line says why Simpan is off: the server's refusal with "Muat ulang", or what to fix.
        p.conflict ? (
          <div className="mb-2 flex flex-wrap items-center gap-3">
            <p id={hintId} role="alert" className="text-sm font-bold text-danger">{p.conflict}</p>
            <Button size="sm" variant="secondary" onClick={p.onReload}>Muat ulang</Button>
          </div>
        ) : (
          blocked && p.changed.length > 0 && <DisabledHint id={hintId} className="mb-2">{p.blockedReason}</DisabledHint>
        )
      }
    />
  )
}

/** Atur target: back link, month, info strip, the grid and the save bar. Presentational. */
export function TargetEditorView(p: TargetEditorViewProps) {
  const ready = p.state === 'ready'
  return (
    <div className="space-y-5">
      <PageHeader
        title="Atur target"
        meta={`${monthLabel(p.month)} · botol per hari`}
        actions={
          <>
            <Button variant="secondary" disabled={!ready || p.busy || p.conflict !== null} onClick={p.onCopy}>Salin dari bulan lalu</Button>
            <Button variant="secondary" icon={<ArrowLeft className="h-4 w-4" aria-hidden="true" />} onClick={p.onBack}>Kembali ke Pencapaian Mingguan</Button>
          </>
        }
      />
      <div className="max-w-56">
        <Select label="Bulan" value={p.month} disabled={p.busy} onChange={(e) => p.onMonth(e.target.value)}>
          {p.monthOptions.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </Select>
      </div>
      <MessageStrip tone="info">
        Isi target <strong>per hari</strong>. Contoh: S-K 12 berarti 12 botol setiap hari Senin sampai Kamis. Kosong = belum diatur, 0 = tidak ada target.
      </MessageStrip>
      {p.copyInfo && <MessageStrip tone="info" role="status">{p.copyInfo}</MessageStrip>}
      {p.state === 'loading' && <p role="status" aria-busy="true" className="text-sm text-ink-700">Memuat…</p>}
      {p.state === 'error' && (
        <p role="alert" className="text-sm font-bold text-danger">
          Gagal memuat data. {p.loadError} <button type="button" className="underline" onClick={p.onRetry}>Coba lagi</button>
        </p>
      )}
      {ready && (
        <section aria-label="Target per outlet" className="surface-card overflow-clip rounded-2xl">
          <ListTitle className="border-b border-paper-2" title="Target per outlet" count={p.rows.length} description={p.lastEdit ?? undefined} />
          {p.rows.length === 0 ? (
            <EmptyState icon={<Store />} title="Belum ada outlet aktif" subtitle="Tambahkan outlet di Pengaturan > Outlet & Gudang, lalu kembali ke sini untuk mengatur targetnya." />
          ) : (
            <TargetGrid rows={p.rows} month={p.month} errors={p.errors} onValue={p.onValue} onOpenOverrides={p.onOpenOverrides} disabled={p.busy} />
          )}
        </section>
      )}
      <EditorSaveBar p={p} />
      {p.dialog}
    </div>
  )
}
