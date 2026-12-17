import { useRef, useState, type ReactNode } from 'react'
import { ChevronDown, ChevronRight, ListFilter, RefreshCw, Tablet } from 'lucide-react'
import type { PosDevice, PosDeviceList } from '@mandalika/api'
import { api } from '../../api'
import { useActiveOutletId } from '../../outlet'
import { usePolledQuery } from '../../hooks/usePolledQuery'
import { fmtWib } from '../../lib/fmtWib'
import { Badge } from '../../ui/Badge'
import { Button } from '../../ui/Button'
import { DataTable, type Column } from '../../ui/DataTable'
import { FilterBar } from '../../ui/FilterBar'
import { MessageStrip } from '../../ui/MessageStrip'
import { Pagination } from '../../ui/Pagination'
import { SlideOver } from '../../ui/SlideOver'
import {
  agoText, appVersionText, deviceExplanation, DEVICE_FILTERS, groupDevices, statusLabel, summaryLines,
  type DeviceFilter,
} from './tabletPosView'
import './tabletPos.css'

function Status({ device }: { device: PosDevice }) {
  const tones = { up_to_date: 'success', needs_apk: 'danger', behind: 'warning', unreported: 'neutral' } as const
  return <Badge tone={device.active ? tones[device.status] : 'neutral'} dot>{statusLabel(device)}</Badge>
}

// Keep stored versions legible even when the tablet no longer reports them.
function cell(d: PosDevice, content: ReactNode, version = false) {
  const historic = version && d.status === 'unreported' && (d.appVersion != null || d.nativeVersionCode != null)
  return !d.active || historic ? <span data-inactive="true" className="text-ink-700">{content}</span> : content
}

const COLUMNS: Column<PosDevice>[] = [
  { id: 'outlet', header: 'Outlet', cell: d => <>
    {cell(d, d.outletName)}
    <span className="sr-only"> · Terminal {d.code} · Lihat detail</span>
    <ChevronRight size={15} aria-hidden="true" />
  </> },
  { id: 'code', header: 'Terminal', cell: d => cell(d, d.code) },
  { id: 'version', header: 'Versi aplikasi', align: 'right', cell: d => <>
    {cell(d, appVersionText(d.appVersion), true)}
    {d.active && d.status === 'unreported' && d.appVersion != null && <span className="block text-xs text-ink-700">Data lama</span>}
  </> },
  { id: 'apk', header: 'APK', align: 'right', cell: d => cell(d, d.nativeVersionCode ?? '—', true) },
  { id: 'seen', header: 'Terakhir terhubung', align: 'right', cell: d => cell(d, agoText(d.lastSeenAt, new Date())) },
  { id: 'status', header: 'Status', cell: d => cell(d, <Status device={d} />) },
  { id: 'user', header: 'Terakhir masuk', cell: d => cell(d, d.lastUserName ?? '—') },
]

function timestamp(value: string | null) {
  return value && Number.isFinite(Date.parse(value)) ? <time dateTime={value}>{fmtWib(value)} WIB</time> : '—'
}

function TabletDetail({ device, stale, close }: { device?: PosDevice; stale: boolean; close: () => void }) {
  return (
    <SlideOver open docked title="Detail tablet" onClose={close} dirty={false}
      footer={<SlideOver.Footer><Button variant="secondary" onClick={close}>Tutup detail</Button></SlideOver.Footer>}>
      {!device ? <MessageStrip tone="warning">Tablet ini tidak lagi ada dalam daftar outlet yang dipilih.</MessageStrip> : (
        <div className="tablet-detail space-y-5">
          {stale && <MessageStrip tone="warning">Pembaruan gagal. Data terakhir mungkin sudah berubah.</MessageStrip>}
          <div className="flex items-center gap-3">
            <Tablet aria-hidden="true" size={24} className="shrink-0 text-brand-strong" />
            <div>
              <h3>{device.outletName}</h3>
              <p className="text-ink-700">Terminal {device.code}</p>
            </div>
          </div>
          <section>
            <Status device={device} />
            <p className="mt-2 text-ink-700">{deviceExplanation(device)}</p>
          </section>
          <section>
            <h3>Versi perangkat</h3>
            <dl>
              <div><dt>Versi aplikasi</dt><dd>{appVersionText(device.appVersion)}</dd></div>
              <div><dt>Kode APK</dt><dd>{device.nativeVersionCode ?? '—'}</dd></div>
              {device.active && device.status === 'behind' && device.latestVersion &&
                <div><dt>Versi tersedia</dt><dd>{device.latestVersion}</dd></div>}
              <div><dt>Versi terakhir dilaporkan</dt><dd>{timestamp(device.versionSeenAt)}</dd></div>
            </dl>
          </section>
          <section>
            <h3>Aktivitas</h3>
            <dl>
              <div><dt>Terakhir terhubung</dt><dd>{timestamp(device.lastSeenAt)}</dd></div>
              <div><dt>Pengguna terakhir masuk</dt><dd>{device.lastUserName ?? '—'}</dd></div>
            </dl>
          </section>
        </div>
      )}
    </SlideOver>
  )
}

/** Reset the table and its open detail together before rendering a different outlet's data. */
export function TabletPosSection() {
  const outletId = useActiveOutletId()
  return <TabletList key={outletId ?? 'all'} outletId={outletId} />
}

function TabletList({ outletId }: { outletId: string | null }) {
  const q = usePolledQuery<PosDeviceList>(() => api.listPosDevices(), [outletId])
  const [filter, setFilter] = useState<DeviceFilter>('all')
  const [expanded, setExpanded] = useState(false)
  const filterButton = useRef<HTMLButtonElement>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const [page, setPage] = useState(1)
  const [size, setSize] = useState(25)
  const [refreshing, setRefreshing] = useState(false)
  const groups = groupDevices(q.data?.devices ?? [])
  const rows = groups[filter]
  const choose = (id: DeviceFilter) => {
    setFilter(id)
    setPage(1)
    setExpanded(false)
    if (expanded) filterButton.current?.focus()
  }
  const totalPages = Math.ceil(rows.length / size)
  const current = Math.min(page, Math.max(1, totalPages))
  const refresh = async () => {
    if (refreshing) return
    setRefreshing(true)
    try { await q.refetch() } finally { setRefreshing(false) }
  }

  return (
    <div className="tablet-pos">
      <div className="tablet-summary">
        <div>
          {q.data && summaryLines(q.data.summary).map(line => <p key={line} className="font-semibold">{line}</p>)}
          <FilterBar.Scope />
        </div>
        {q.data && <button className="tablet-filter-toggle" type="button" ref={filterButton}
          aria-expanded={expanded} aria-controls="tablet-status" onClick={() => setExpanded(!expanded)}>
          <ListFilter size={16} aria-hidden="true" />
          <span>Status · {DEVICE_FILTERS.find(f => f.id === filter)?.label} ({rows.length})</span>
          <ChevronDown size={16} aria-hidden="true" />
        </button>}
        <Button variant="secondary" className="tablet-reload" title="Muat ulang" aria-label="Muat ulang"
          onClick={refresh} disabled={q.loading} loading={refreshing}
          icon={<RefreshCw aria-hidden="true" size={16} />}><span>Muat ulang</span></Button>
      </div>

      {q.data && (
        <div className="tablet-filters" id="tablet-status" data-expanded={expanded} role="group" aria-label="Filter status tablet">
          {DEVICE_FILTERS.map(({ id, label }) => (
            <button key={id} type="button" data-status={id} aria-pressed={filter === id}
              onClick={() => choose(id)}>
              {label} <span>({groups[id].length})</span>
            </button>
          ))}
        </div>
      )}

      <DataTable caption="Tablet POS" title="Daftar tablet" titleCount={q.data && rows.length}
        titleDescription="Aktif jika terhubung atau baru didaftarkan dalam 7 hari terakhir."
        columns={COLUMNS} rows={rows.slice((current - 1) * size, current * size)} rowKey={d => d.deviceId}
        selectedKey={selected} onRowClick={d => setSelected(d.deviceId)} loading={q.loading && !q.data}
        error={q.error && (q.data ? 'Pembaruan gagal. Daftar masih menampilkan data terakhir. ' : 'Gagal memuat tablet. ') + q.error}
        onRetry={() => void refresh()}
        empty={<div className="p-5 text-sm text-ink-700 text-center">
          {filter === 'all' ? 'Belum ada tablet terdaftar.' : <>
            Tidak ada tablet dengan status ini. <Button variant="ghost" onClick={() => choose('all')}>Lihat semua tablet</Button>
          </>}
        </div>}
        footer={rows.length > 25 && <Pagination total={rows.length} page={current} totalPages={totalPages}
          pageSize={size} onChange={setPage} onPageSizeChange={n => { setSize(n); setPage(1) }} />}
      />

      {selected && <TabletDetail device={groups.all.find(d => d.deviceId === selected)} stale={!!q.error} close={() => setSelected(null)} />}
    </div>
  )
}
