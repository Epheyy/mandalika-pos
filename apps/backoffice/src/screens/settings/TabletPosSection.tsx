import type { ReactNode } from 'react'
import type { PosDevice, PosDeviceList } from '@mandalika/api'
import { api } from '../../api'
import { useActiveOutletId } from '../../outlet'
import { usePolledQuery } from '../../hooks/usePolledQuery'
import { Badge } from '../../ui/Badge'
import { DataTable, type Column } from '../../ui/DataTable'
import { FilterBar } from '../../ui/FilterBar'
import { agoText, appVersionText, statusLabel, summaryLines } from './tabletPosView'

type Tone = 'success' | 'warning' | 'danger' | 'neutral'

const tone = (d: PosDevice): Tone => {
  if (!d.active) return 'neutral'
  if (d.status === 'up_to_date') return 'success'
  if (d.status === 'behind') return 'warning'
  if (d.status === 'needs_apk') return 'danger'
  return 'neutral'
}

/** Inactive rows are muted cell by cell: DataTable has no row class. */
const cell = (d: PosDevice, content: ReactNode): ReactNode =>
  d.active ? content : <span data-inactive="true" className="opacity-60">{content}</span>

/** Version and APK cells of an unreported row that still shows a stored version (R1): muted so an old version is not read as current. */
const versionCell = (d: PosDevice, content: ReactNode): ReactNode =>
  d.active && d.status === 'unreported' && d.appVersion != null
    ? <span data-inactive="true" className="opacity-60">{content}</span>
    : cell(d, content)

const now = () => new Date()

const COLUMNS: Column<PosDevice>[] = [
  { id: 'outlet', header: 'Outlet', cell: (d) => cell(d, d.outletName) },
  { id: 'code', header: 'Terminal', cell: (d) => cell(d, d.code) },
  { id: 'version', header: 'Versi aplikasi', cell: (d) => versionCell(d, appVersionText(d.appVersion)) },
  { id: 'apk', header: 'APK', cell: (d) => versionCell(d, d.nativeVersionCode ?? '—') },
  { id: 'seen', header: 'Terakhir terhubung', cell: (d) => cell(d, agoText(d.lastSeenAt, now())) },
  { id: 'status', header: 'Status', cell: (d) => cell(d, <Badge tone={tone(d)} dot>{statusLabel(d)}</Badge>) },
  { id: 'user', header: 'Terakhir masuk', cell: (d) => cell(d, d.lastUserName ?? '—') },
]

/** Pengaturan > Tablet POS: read-only list of every tablet's app version. Holds no draft, so it adds no unsaved changes. */
export function TabletPosSection() {
  const outletId = useActiveOutletId()
  // The request follows the header outlet (X-Outlet-Id); a change refetches.
  const q = usePolledQuery<PosDeviceList>(() => api.listPosDevices(), [outletId])
  const lines = q.data ? summaryLines(q.data.summary) : []

  return (
    <div className="max-w-6xl space-y-4">
      <FilterBar.Scope />
      {lines.length > 0 && (
        <div className="space-y-0.5 text-sm font-bold text-ink-900">
          {lines.map((l) => <p key={l}>{l}</p>)}
        </div>
      )}
      <DataTable
        caption="Tablet POS"
        columns={COLUMNS}
        rows={q.data?.devices ?? []}
        rowKey={(d) => d.deviceId}
        loading={q.loading && !q.data}
        error={q.error && !q.data ? `Gagal memuat tablet: ${q.error}` : null}
        onRetry={() => void q.refetch()}
        empty={<p className="p-6 text-sm text-ink-700">Belum ada tablet terdaftar.</p>}
      />
    </div>
  )
}
