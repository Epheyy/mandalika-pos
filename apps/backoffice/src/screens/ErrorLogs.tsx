import { useState } from 'react'
import { fetchAllPages, type ErrorLog } from '@mandalika/api'
import { AlertTriangle, ListFilter, RefreshCw } from 'lucide-react'
import { api } from '../api'
import { usePolledQuery } from '../hooks/usePolledQuery'
import { buildExportName, exportToCSV, exportToXLSX } from '../lib/csvUtils'
import { errorMessageText } from '../lib/labels/errorMessage'
import { ERROR_KIND, ERROR_SOURCE } from '../lib/labels/errorSource'
import { labelOf } from '../lib/labels/types'
import { usePastEndRedirect } from '../lib/pastEndRedirect'
import { useListState } from '../lib/router/useListState'
import { useLastKnown } from '../lib/useLastKnown'
import { useOutlet } from '../outlet'
import { Button } from '../ui/Button'
import { DataTable, type Column } from '../ui/DataTable'
import { EmptyState } from '../ui/EmptyState'
import { ExportButton, type ExportFormat } from '../ui/ExportButton'
import { Input, Select } from '../ui/Field'
import { MessageStrip } from '../ui/MessageStrip'
import { PageHeader } from '../ui/PageHeader'
import { Pagination } from '../ui/Pagination'
import { StatusBadge } from '../ui/StatusBadge'
import { Tabs } from '../ui/Tabs'
import { ErrorDetail } from './errorLogs/ErrorDetail'
import { errorLogFilters, exportLogRow, LOG_SCHEMA, logTime } from './errorLogs/errorLogView'
import './errorLogs/errorLogs.css'

const SOURCES = [
  { id: '', label: 'Semua sumber' },
  ...Object.entries(ERROR_SOURCE).map(([id, { label }]) => ({ id, label })),
]

const columns: Column<ErrorLog>[] = [
  {
    id: 'message', header: 'Pesan', hideable: false,
    cell: e => <span className="error-log-message">{errorMessageText(e.message, e.kind, e.source).summary}</span>,
  },
  { id: 'source', header: 'Sumber', hideable: false, cell: e => <StatusBadge map={ERROR_SOURCE} value={e.source} /> },
  { id: 'kind', header: 'Jenis', cell: e => e.kind ? labelOf(ERROR_KIND, e.kind).label : '—' },
  { id: 'outlet', header: 'Outlet', cell: e => e.outletName || '—' },
  { id: 'user', header: 'Pengguna', cell: e => e.userName || '—', defaultHidden: true },
  { id: 'device', header: 'Perangkat', cell: e => e.deviceId || '—', defaultHidden: true },
  { id: 'time', header: 'Tercatat (WIB)', cell: e => <time dateTime={e.createdAt}>{logTime(e.createdAt)}</time> },
]

export default function ErrorLogs() {
  const [state, setState] = useListState(LOG_SCHEMA)
  const { outlets } = useOutlet()
  const { source, outletId, start, end, reversed, params, page, pageSize } = errorLogFilters(state)
  const outlet = outlets.find(o => o.id === outletId)
  const [expanded, setExpanded] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  // Keep the opened entry even when a new log pushes it off the current page during a poll.
  const [opened, setOpened] = useState<ErrorLog | null>(null)
  const q = usePolledQuery(
    async () => reversed ? undefined : api.listErrorLogs({ ...params, page, limit: pageSize }),
    [source, outletId, start, end, page, pageSize],
  )
  const rows = q.data?.data ?? []
  const total = q.data?.meta?.total ?? 0
  const shownTotal = useLastKnown(q.data ? total : undefined, [source, outletId, start, end].join('|'), q.data)
  const totalPages = Math.max(1, Math.ceil(total / pageSize))
  usePastEndRedirect(q, page, rows.length, totalPages, hal => setState({ hal }, { replace: true }))

  const refresh = async () => {
    setRefreshing(true)
    try {
      await q.refetch()
    } finally {
      setRefreshing(false)
    }
  }
  const exportErrorLogs = async (fmt: ExportFormat) => {
    const all = await fetchAllPages((page, limit) => api.listErrorLogs({ ...params, page, limit }))
    if (!all.length) throw new Error('Log sudah berubah. Muat ulang daftar sebelum mengunduh.')
    const exportRows = all.map(exportLogRow)
    const name = buildExportName('log-kesalahan', [source, outlet?.name || outletId, start, end])
    if (fmt === 'csv') exportToCSV(exportRows, name)
    else exportToXLSX(exportRows, name)
  }
  const filterSummary = [
    source && labelOf(ERROR_SOURCE, source).label, outlet?.name || outletId,
    start && `Dari ${start}`, end && `Sampai ${end}`,
  ].filter(Boolean)
  const hasFilters = filterSummary.length > 0
  const changeSource = (sumber: string) => setState({ sumber, hal: 1 })
  const reset = () => setState({ sumber: '', outlet: '', dari: '', sampai: '', hal: 1 })

  return (
    <div className="error-logs p-6 space-y-5">
      <PageHeader
        title="Log Kesalahan"
        subtitle="Telusuri kesalahan yang tercatat dalam 60 hari terakhir. Semua waktu dalam WIB."
        actions={
          <div className="error-log-actions">
            <ExportButton
              formats={['csv', 'xlsx']}
              rowCount={q.data && !reversed ? total : null}
              filterSummary={filterSummary}
              onExport={exportErrorLogs}
              disabled={reversed || total === 0 || !!q.error}
            />
            <Button className="error-log-toggle" variant="secondary" size="sm" icon={<ListFilter size={16} />}
              aria-expanded={expanded} aria-controls="log-filters" onClick={() => setExpanded(!expanded)}>
              Filter{hasFilters ? ` (${filterSummary.length})` : ''}
            </Button>
          </div>
        }
        tabs={
          <Tabs variant="underline" scope="sumber" label="Sumber kesalahan" value={source}
            onChange={changeSource} tabs={SOURCES} />
        }
      />
      {!expanded && hasFilters && <p className="error-log-active">{filterSummary.join(' · ')}</p>}
      <div id="log-filters" role="search" aria-label="Filter log kesalahan" className="error-log-filters" data-expanded={expanded}>
        <div className="error-log-picker">
          <Select label="Sumber kesalahan" value={source} onChange={e => changeSource(e.target.value)}>
            {SOURCES.map(s => <option key={s.id} value={s.id}>{s.label}</option>)}
          </Select>
        </div>
        <Select label="Outlet log" value={outletId} onChange={e => setState({ outlet: e.target.value, hal: 1 })}>
          <option value="">Semua outlet</option>
          {outlets.map(o => <option key={o.id} value={o.id}>{o.name}</option>)}
          {outletId && !outlet && <option value={outletId}>{outletId}</option>}
        </Select>
        <Input type="date" label="Dari tanggal" value={start}
          onChange={e => setState({ dari: e.target.value, hal: 1 })} />
        <Input type="date" label="Sampai tanggal" value={end} aria-invalid={reversed}
          aria-describedby={reversed ? 'log-range-error' : undefined}
          onChange={e => setState({ sampai: e.target.value, hal: 1 })} />
        <div className="error-log-tools">
          {hasFilters && <Button variant="ghost" onClick={reset}>Atur ulang</Button>}
          <Button variant="secondary" icon={<RefreshCw size={16} />} aria-label="Muat ulang daftar kesalahan"
            disabled={reversed || q.loading} loading={refreshing} onClick={refresh}>Muat ulang</Button>
        </div>
      </div>
      {reversed ? (
        <MessageStrip id="log-range-error" tone="error">Tanggal akhir harus sama dengan atau setelah tanggal awal.</MessageStrip>
      ) : (
        <DataTable
          caption="Daftar log kesalahan"
          title="Daftar log kesalahan"
          titleCount={shownTotal}
          columns={columns}
          rows={rows}
          rowKey={e => e.id}
          loading={q.loading && !rows.length}
          error={q.error ? (q.data ? 'Pembaruan gagal. Daftar masih menampilkan data terakhir.' : 'Log kesalahan gagal dimuat.') : null}
          onRetry={refresh}
          empty={
            <EmptyState icon={<AlertTriangle />} title={hasFilters ? 'Tidak ada log yang cocok' : 'Belum ada kesalahan tercatat'}
              subtitle={hasFilters ? 'Ubah filter atau pilih Atur ulang untuk melihat semua log.' : 'Kesalahan dari tablet dan server akan tampil di sini.'} />
          }
          onRowClick={setOpened}
          selectedKey={opened?.id ?? null}
          columnPrefsKey="mandalika.bo.errorLogs.columns"
          footer={total > 0 && (
            <Pagination className="error-log-pages" page={page} totalPages={totalPages} total={total}
              onChange={hal => setState({ hal })} pageSize={pageSize}
              onPageSizeChange={per => setState({ per, hal: 1 })} />
          )}
        />
      )}
      {opened && <ErrorDetail entry={opened} onClose={() => setOpened(null)} />}
    </div>
  )
}
